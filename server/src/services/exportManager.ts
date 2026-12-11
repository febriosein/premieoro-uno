import type { ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type {
  BitratePlan,
  ExportFileInfo,
  ExportJobInfo,
  ExportProgressInfo,
  SequenceExportPayload,
  SubtitleCue,
  VideoAnalysis,
  VideoMetadata,
} from '../types.js';
import { safeRemoveDir, safeUnlink } from '../utils/fileCleanup.js';
import { isAnimatedImageFormat, isAudioOnlyFormat } from './bitrateCalculator.js';
import { getCachedHardwareEncoderInfo } from './encoderDetect.js';
import {
  describeRateControl,
  describeVideoCodec,
  getAudioCodecLabel,
  getExtensionForFormat,
  getSoftwareEncoderName,
  isLosslessAudioFormat,
  isVideoCodecFormat,
  resolveAdvancedSettings,
  resolveHardwareEncoder,
  resolveVideoRateControl,
  defaultExportBaseName,
} from './exportEncoder.js';
import { extractThumbnail, runSequenceConversion, shiftCuesToWindow } from './ffmpegService.js';
import { conversionQueue } from './jobQueue.js';
import {
  calculateSequenceBitratePlan,
  computeSequenceWindow,
  resolveSequenceFrameRate,
  type MediaSourceEntry,
} from './sequenceCompiler.js';
import { planAutoSplits } from './splitPlanner.js';
import { cuesToSrt } from './subtitleUtils.js';
import { createZipArchive } from './zipUtils.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const TMP_EXPORTS_DIR = path.resolve(__dirname, '../../tmp/exports');

/** Finished exports are kept (downloadable) for this long. */
const EXPORT_TTL_MS = 2 * 60 * 60 * 1000;
const MAX_HISTORY = 60;

export interface ExportContext {
  primaryMeta: VideoMetadata;
  analysis: VideoAnalysis | null;
  /** Server-side cues used when the payload carries none. */
  fallbackCues: SubtitleCue[];
  mediaMap: Map<string, MediaSourceEntry>;
}

interface ExportRecord {
  info: ExportJobInfo;
  dir: string;
  payload: SequenceExportPayload;
  context: ExportContext;
  filePaths: Map<string, string>;
  process: ChildProcess | null;
  cancelled: boolean;
}

const FORMAT_LABEL: Record<string, string> = {
  mp4: 'H.264 MP4',
  hevc: 'HEVC MP4',
  av1: 'AV1 MP4',
  webm: 'VP9 WebM',
  prores: 'ProRes MOV',
  gif: 'GIF',
  webp: 'WebP',
  mp3: 'MP3',
  m4a: 'AAC M4A',
  opus: 'Opus',
  wav: 'WAV',
  flac: 'FLAC',
};

const SPEED_LABEL: Record<string, string> = {
  fastest: 'Fastest',
  fast: 'Fast',
  balanced: 'Balanced',
  quality: 'High quality',
  best: 'Best quality',
};

function formatMb(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(bytes >= 100 * 1024 * 1024 ? 0 : 1)} MB`;
}

function formatClock(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  const m = Math.floor(s / 60);
  return `${String(m).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

class ExportManager {
  private records = new Map<string, ExportRecord>();
  private cleanupTimer: NodeJS.Timeout | null = null;
  readonly events = new EventEmitter();

  constructor() {
    this.events.setMaxListeners(200);
  }

  startCleanupLoop(): void {
    if (this.cleanupTimer) return;
    this.cleanupTimer = setInterval(() => {
      const now = Date.now();
      for (const rec of this.records.values()) {
        if (rec.info.finishedAt && now - rec.info.finishedAt > EXPORT_TTL_MS) {
          void this.delete(rec.info.exportId);
        }
      }
    }, 5 * 60 * 1000);
    this.cleanupTimer.unref();
  }

  list(): ExportJobInfo[] {
    return Array.from(this.records.values())
      .map((r) => r.info)
      .sort((a, b) => b.createdAt - a.createdAt);
  }

  get(exportId: string): ExportJobInfo | undefined {
    return this.records.get(exportId)?.info;
  }

  getPayload(exportId: string): SequenceExportPayload | undefined {
    return this.records.get(exportId)?.payload;
  }

  getFile(exportId: string, fileId: string): { path: string; info: ExportFileInfo } | null {
    const rec = this.records.get(exportId);
    if (!rec || rec.info.status !== 'completed') return null;
    const filePath = rec.filePaths.get(fileId);
    const info = rec.info.files.find((f) => f.id === fileId);
    return filePath && info ? { path: filePath, info } : null;
  }

  /** True while a queued / rendering export still needs this media job's source file. */
  isMediaInUse(jobId: string): boolean {
    for (const rec of this.records.values()) {
      if (rec.info.status !== 'queued' && rec.info.status !== 'rendering') continue;
      if (rec.context.mediaMap.has(jobId)) return true;
    }
    return false;
  }

  private emit(rec: ExportRecord): void {
    this.events.emit('update', { ...rec.info });
  }

  private setProgress(rec: ExportRecord, patch: Partial<ExportProgressInfo>): void {
    rec.info.progress = { ...rec.info.progress, ...patch };
    this.emit(rec);
  }

  /**
   * Validates, describes and enqueues a sequence export. Each export gets its own folder,
   * so several renders of the same sequence (different formats/settings) can coexist.
   */
  create(payload: SequenceExportPayload, context: ExportContext): ExportJobInfo {
    const plan = calculateSequenceBitratePlan(payload, context.primaryMeta);
    if (!plan.feasible) {
      throw new Error(plan.errorReason ?? 'Sequence export settings are invalid.');
    }

    const missing = payload.clips.find(
      (c) => !c.disabled && c.mediaJobId && !context.mediaMap.has(c.mediaJobId)
    );
    if (missing) {
      throw new Error(
        `Media for clip "${missing.name ?? missing.id}" is no longer on the server. Re-import it and try again.`
      );
    }

    const exportId = crypto.randomUUID();
    const format = payload.settings.output.format;
    const adv = resolveAdvancedSettings(payload.settings.output.advanced);
    const fps = resolveSequenceFrameRate(payload, context.mediaMap);
    const win = computeSequenceWindow(payload);
    const audioOnly = isAudioOnlyFormat(format);
    const animated = isAnimatedImageFormat(format);

    let encoderGuess: string | null = null;
    if (isVideoCodecFormat(format)) {
      encoderGuess =
        (payload.settings.output.useGpu
          ? resolveHardwareEncoder(format, getCachedHardwareEncoderInfo())
          : null) ?? getSoftwareEncoderName(format);
    }

    const rateLabel = audioOnly
      ? isLosslessAudioFormat(format)
        ? 'Lossless'
        : `${plan.audioBitrateKbps} kbps`
      : animated
      ? `${payload.settings.effects.fps ?? (format === 'gif' ? 12 : 15)} fps palette`
      : describeRateControl(resolveVideoRateControl(plan, format), plan, adv);

    const audioLabel = !plan.includeAudio
      ? 'No audio'
      : `${getAudioCodecLabel(format)}${
          isLosslessAudioFormat(format) ? '' : ` ${plan.audioBitrateKbps} kbps`
        } · ${format === 'webm' || format === 'opus' ? 48 : adv.audioSampleRate / 1000} kHz · ${
          adv.audioChannels === 1 ? 'Mono' : 'Stereo'
        }`;

    const summary: string[] = [];
    if (!audioOnly) {
      summary.push(`${describeVideoCodec(format, encoderGuess)}`);
      summary.push(
        `${plan.outputWidth}×${plan.outputHeight} · ${
          animated ? payload.settings.effects.fps ?? (format === 'gif' ? 12 : 15) : fps.value
        } fps${isVideoCodecFormat(format) && format !== 'prores' ? ` · ${SPEED_LABEL[adv.encodingSpeed]}` : ''}`
      );
    }
    summary.push(rateLabel);
    summary.push(audioLabel);
    if (payload.settings.audio.normalize && plan.includeAudio) {
      summary.push(`Loudness ${payload.settings.audio.loudnessTarget ?? -16} LUFS`);
    }
    summary.push(
      payload.settings.output.exportRange === 'in_out'
        ? `Range In/Out ${formatClock(win.start)}–${formatClock(win.end)}`
        : 'Entire sequence'
    );
    if (payload.settings.subtitleEnabled && !audioOnly) {
      summary.push(
        adv.captionsMode === 'embedded'
          ? 'Captions: embedded track'
          : adv.captionsMode === 'sidecar'
          ? 'Captions: sidecar .srt'
          : 'Captions: burned in'
      );
    }
    if (payload.settings.output.split.enabled && !audioOnly) {
      summary.push(
        payload.settings.output.split.mode === 'size'
          ? `Split ≤ ${formatMb(payload.settings.output.split.maxBytes ?? 16 * 1024 * 1024)} + ZIP`
          : `Split every ${payload.settings.output.split.maxDurationSec ?? 60}s + ZIP`
      );
    }
    if (adv.stripSourceMetadata) summary.push('Source metadata stripped');

    const sizeHint =
      payload.settings.output.sizeMode === 'target_size' && plan.twoPass && payload.settings.output.targetSizeBytes
        ? ` · ≤ ${formatMb(payload.settings.output.targetSizeBytes)}`
        : '';
    const dimHint = audioOnly ? rateLabel : `${plan.outputWidth}×${plan.outputHeight}`;

    const info: ExportJobInfo = {
      exportId,
      primaryJobId: payload.primaryJobId,
      sourceName: context.primaryMeta.originalName,
      label: `${FORMAT_LABEL[format] ?? format.toUpperCase()} · ${dimHint}${sizeHint}`,
      format,
      status: 'queued',
      createdAt: Date.now(),
      startedAt: null,
      finishedAt: null,
      queuePosition: null,
      progress: {
        pass: 0,
        totalPasses: 0,
        percent: 0,
        speed: null,
        etaSeconds: null,
        message: 'Waiting in export queue...',
      },
      spec: {
        width: plan.outputWidth,
        height: plan.outputHeight,
        duration: plan.outputDuration,
        fps: audioOnly ? null : animated ? payload.settings.effects.fps ?? (format === 'gif' ? 12 : 15) : fps.value,
        rateControl: rateLabel,
        audio: audioLabel,
        estimatedBytes: plan.estimatedOutputBytes,
      },
      settingsSummary: summary,
      files: [],
      primaryFileId: null,
      totalBytes: 0,
      targetBytes:
        payload.settings.output.sizeMode === 'target_size' &&
        isVideoCodecFormat(format) &&
        format !== 'prores' &&
        !(payload.settings.output.split.enabled && !audioOnly)
          ? payload.settings.output.targetSizeBytes ?? null
          : null,
      encoderUsed: null,
      adjustedRetry: false,
    };

    const rec: ExportRecord = {
      info,
      dir: path.join(TMP_EXPORTS_DIR, exportId),
      payload,
      context,
      filePaths: new Map(),
      process: null,
      cancelled: false,
    };
    this.records.set(exportId, rec);
    this.trimHistory();

    const position = conversionQueue.enqueue({
      jobId: `export:${exportId}`,
      onQueuePosition: (pos) => {
        if (rec.info.status === 'queued') {
          rec.info.queuePosition = pos;
          rec.info.progress = { ...rec.info.progress, message: `Queued (#${pos})...` };
          this.emit(rec);
        }
      },
      run: async () => {
        if (rec.cancelled) return;
        await this.execute(rec);
      },
    });
    if (rec.info.status === 'queued') rec.info.queuePosition = position;
    this.emit(rec);
    return info;
  }

  cancel(exportId: string): boolean {
    const rec = this.records.get(exportId);
    if (!rec) return false;
    if (rec.info.status === 'queued') {
      conversionQueue.remove(`export:${exportId}`);
      rec.cancelled = true;
      rec.info.status = 'cancelled';
      rec.info.finishedAt = Date.now();
      rec.info.queuePosition = null;
      rec.info.progress = { ...rec.info.progress, message: 'Removed from queue.' };
      this.emit(rec);
      return true;
    }
    if (rec.info.status === 'rendering') {
      rec.cancelled = true;
      rec.process?.kill('SIGTERM');
      return true;
    }
    return false;
  }

  async delete(exportId: string): Promise<boolean> {
    const rec = this.records.get(exportId);
    if (!rec) return false;
    if (rec.info.status === 'queued' || rec.info.status === 'rendering') {
      this.cancel(exportId);
    }
    this.records.delete(exportId);
    this.events.emit('removed', exportId);
    await safeRemoveDir(rec.dir);
    return true;
  }

  async clearFinished(): Promise<number> {
    const done = Array.from(this.records.values()).filter(
      (r) => r.info.status === 'completed' || r.info.status === 'failed' || r.info.status === 'cancelled'
    );
    for (const r of done) await this.delete(r.info.exportId);
    return done.length;
  }

  private trimHistory(): void {
    const finished = this.list().filter((i) => i.finishedAt !== null);
    const overflow = this.records.size - MAX_HISTORY;
    for (let i = 0; i < overflow && i < finished.length; i++) {
      void this.delete(finished[finished.length - 1 - i].exportId);
    }
  }

  private addFile(
    rec: ExportRecord,
    filePath: string,
    file: Omit<ExportFileInfo, 'name' | 'sizeBytes'> & { sizeBytes?: number }
  ): Promise<ExportFileInfo> {
    return fs.stat(filePath).then((st) => {
      const entry: ExportFileInfo = { ...file, name: path.basename(filePath), sizeBytes: st.size };
      rec.filePaths.set(entry.id, filePath);
      rec.info.files.push(entry);
      return entry;
    });
  }

  private async writeSidecarCaptions(
    rec: ExportRecord,
    cues: SubtitleCue[],
    window: { start: number; end: number },
    baseName: string,
    id: string,
    partIndex?: number
  ): Promise<ExportFileInfo | null> {
    const shifted = shiftCuesToWindow(cues, window.start, window.end);
    if (shifted.length === 0) return null;
    const srtPath = path.join(rec.dir, `${baseName}.srt`);
    await fs.writeFile(srtPath, cuesToSrt(shifted), 'utf8');
    return this.addFile(rec, srtPath, { id, kind: 'captions', partIndex });
  }

  private async execute(rec: ExportRecord): Promise<void> {
    const { payload, context } = rec;
    const format = payload.settings.output.format;
    const adv = resolveAdvancedSettings(payload.settings.output.advanced);
    const ext = getExtensionForFormat(format);
    const plan = calculateSequenceBitratePlan(payload, context.primaryMeta);
    const baseName =
      adv.fileName ||
      defaultExportBaseName(context.primaryMeta.originalName, plan.outputWidth, plan.outputHeight, format);
    const cues = payload.subtitleCues ?? context.fallbackCues;
    const wantsSidecar =
      payload.settings.subtitleEnabled &&
      adv.captionsMode === 'sidecar' &&
      cues.length > 0 &&
      !isAudioOnlyFormat(format);
    const win = computeSequenceWindow(payload);

    rec.info.status = 'rendering';
    rec.info.startedAt = Date.now();
    rec.info.queuePosition = null;
    rec.info.progress = {
      pass: 1,
      totalPasses: plan.twoPass ? 2 : 1,
      percent: 0,
      speed: null,
      etaSeconds: null,
      message: 'Preparing sequence render...',
    };
    this.emit(rec);

    const onProcessSpawned = (proc: ChildProcess) => {
      rec.process = proc;
    };
    const isCancelled = () => rec.cancelled;

    try {
      await fs.mkdir(rec.dir, { recursive: true });
      for (const [jobId, entry] of context.mediaMap.entries()) {
        try {
          await fs.access(entry.filePath);
        } catch {
          throw new Error(
            `Source media "${entry.metadata.originalName ?? jobId}" was removed before the export started.`
          );
        }
      }

      const splitCfg = payload.settings.output.split;
      const splitEnabled = splitCfg.enabled && !isAudioOnlyFormat(format);

      if (splitEnabled) {
        const estimatedTotal =
          plan.estimatedOutputBytes ?? Math.max(context.primaryMeta.fileSizeBytes, 2 * 1024 * 1024);
        const partPlans = planAutoSplits({
          totalDuration: win.duration,
          mode: splitCfg.mode,
          maxDurationSec: splitCfg.maxDurationSec ?? 60,
          maxBytes: splitCfg.maxBytes,
          estimatedTotalBytes: estimatedTotal,
          snapToMarkers: splitCfg.snapToMarkers,
          sceneTimestamps: context.analysis?.scenes ?? [],
          silences: context.analysis?.silences ?? [],
        });

        const partFiles: ExportFileInfo[] = [];
        const zipEntries: Array<{ filePath: string; archiveName: string }> = [];

        for (let i = 0; i < partPlans.length; i++) {
          if (rec.cancelled) throw new Error('Export cancelled.');
          const p = partPlans[i];
          const partWin = { start: win.start + p.startTime, end: win.start + p.endTime };
          const partPayload: SequenceExportPayload = {
            ...payload,
            settings: {
              ...payload.settings,
              output: {
                ...payload.settings.output,
                split: { ...splitCfg, enabled: false },
                ...(splitCfg.mode === 'size' && splitCfg.maxBytes
                  ? {
                      sizeMode: 'target_size' as const,
                      targetSizeBytes: splitCfg.maxBytes,
                      strictMaxSize: true,
                    }
                  : {}),
              },
            },
          };
          const partPlan = calculateSequenceBitratePlan(
            {
              ...partPayload,
              workAreaIn: partWin.start,
              workAreaOut: partWin.end,
              settings: {
                ...partPayload.settings,
                output: { ...partPayload.settings.output, exportRange: 'in_out' },
              },
            },
            context.primaryMeta
          );

          const partNum = String(p.index).padStart(2, '0');
          const partBase = `${baseName}_part${partNum}`;
          const partPath = path.join(rec.dir, `${partBase}${ext}`);

          const res = await runSequenceConversion({
            payload: partPayload,
            mediaMap: context.mediaMap,
            outputPath: partPath,
            passLogPrefix: path.join(rec.dir, `passlog_p${partNum}`),
            plan: partPlan,
            subtitleCues: cues,
            overrideWindow: partWin,
            onProgress: (info) => {
              const overall = ((i + info.percent / 100) / partPlans.length) * 96;
              this.setProgress(rec, {
                pass: i + 1,
                totalPasses: partPlans.length,
                percent: Number(overall.toFixed(1)),
                speed: info.speed,
                etaSeconds: info.etaSeconds,
                encoderUsed: info.encoderUsed,
                message: `Part ${i + 1}/${partPlans.length}: ${info.message}`,
              });
            },
            onProcessSpawned,
            isCancelled,
          });

          rec.info.encoderUsed = res.encoderUsed;
          rec.info.adjustedRetry = rec.info.adjustedRetry || res.adjustedRetry;
          const partFile = await this.addFile(rec, partPath, {
            id: `part-${partNum}`,
            kind: 'part',
            partIndex: p.index,
            duration: p.duration,
            startTime: p.startTime,
            endTime: p.endTime,
          });
          partFiles.push(partFile);
          zipEntries.push({ filePath: partPath, archiveName: partFile.name });

          if (wantsSidecar) {
            const srt = await this.writeSidecarCaptions(rec, cues, partWin, partBase, `captions-${partNum}`, p.index);
            if (srt) zipEntries.push({ filePath: rec.filePaths.get(srt.id)!, archiveName: srt.name });
          }
        }

        if (adv.thumbnail && isVideoCodecFormat(format) && partFiles[0]) {
          await this.makeThumbnail(rec, rec.filePaths.get(partFiles[0].id)!, partFiles[0].duration ?? 1, baseName);
        }

        this.setProgress(rec, { percent: 98, message: 'Packing parts into ZIP...', etaSeconds: 1 });
        const zipPath = path.join(rec.dir, `${baseName}_parts.zip`);
        await createZipArchive(zipEntries, zipPath);
        const zipFile = await this.addFile(rec, zipPath, { id: 'zip', kind: 'zip' });

        rec.info.primaryFileId = zipFile.id;
        rec.info.totalBytes = partFiles.reduce((acc, f) => acc + f.sizeBytes, 0);
        this.finish(rec, `Split export complete (${partFiles.length} parts).`);
        return;
      }

      // Single file export
      const outputPath = path.join(rec.dir, `${baseName}${ext}`);
      const res = await runSequenceConversion({
        payload,
        mediaMap: context.mediaMap,
        outputPath,
        passLogPrefix: path.join(rec.dir, 'passlog'),
        plan,
        subtitleCues: cues,
        onProgress: (info) => this.setProgress(rec, info),
        onProcessSpawned,
        isCancelled,
      });
      rec.process = null;
      rec.info.encoderUsed = res.encoderUsed;
      rec.info.adjustedRetry = res.adjustedRetry;

      const main = await this.addFile(rec, outputPath, {
        id: 'main',
        kind: 'main',
        duration: plan.outputDuration,
      });
      rec.info.primaryFileId = main.id;
      rec.info.totalBytes = main.sizeBytes;

      if (wantsSidecar) {
        await this.writeSidecarCaptions(rec, cues, win, baseName, 'captions');
      }
      if (adv.thumbnail && isVideoCodecFormat(format)) {
        await this.makeThumbnail(rec, outputPath, plan.outputDuration, baseName);
      }

      const notes = res.notes && res.notes.length > 0 ? ` (${res.notes.join(', ')})` : '';
      this.finish(
        rec,
        res.adjustedRetry
          ? `Export complete within strict target size${notes}.`
          : `Export complete${notes}.`
      );
    } catch (err) {
      rec.process = null;
      const message = err instanceof Error ? err.message : 'Export failed.';
      // Retry always creates a new export, so drop everything this one wrote:
      // partial outputs, pass logs, temp captions / chapter files.
      await safeRemoveDir(rec.dir);
      rec.filePaths.clear();
      rec.info.files = [];
      rec.info.primaryFileId = null;
      rec.info.status = rec.cancelled ? 'cancelled' : 'failed';
      rec.info.finishedAt = Date.now();
      rec.info.error = rec.cancelled ? undefined : message;
      rec.info.progress = {
        ...rec.info.progress,
        speed: null,
        etaSeconds: null,
        message: rec.cancelled ? 'Export cancelled.' : message,
      };
      this.emit(rec);
    }
  }

  private async makeThumbnail(
    rec: ExportRecord,
    videoPath: string,
    duration: number,
    baseName: string
  ): Promise<void> {
    const thumbPath = path.join(rec.dir, `${baseName}_thumbnail.jpg`);
    try {
      const at = Math.max(0, Math.min(Math.max(0, duration - 0.1), duration * 0.2));
      await extractThumbnail(videoPath, thumbPath, at);
      await this.addFile(rec, thumbPath, { id: 'thumbnail', kind: 'thumbnail' });
    } catch {
      // A missing poster frame must never fail the export itself
      await safeUnlink(thumbPath);
    }
  }

  private finish(rec: ExportRecord, message: string): void {
    rec.process = null;
    rec.info.status = 'completed';
    rec.info.finishedAt = Date.now();
    rec.info.progress = {
      ...rec.info.progress,
      percent: 100,
      speed: null,
      etaSeconds: 0,
      message,
      encoderUsed: rec.info.encoderUsed ?? undefined,
    };
    this.emit(rec);
  }
}

export const exportManager = new ExportManager();
