import type { ChildProcess } from 'node:child_process';
import { EventEmitter } from 'node:events';
import fs from 'node:fs/promises';
import path from 'node:path';
import type {
  ConversionRequest,
  EditDecisionList,
  JobProgressEvent,
  OutputPartInfo,
  SamplePreviewResult,
  SequenceExportPayload,
  SubtitleCue,
  SubtitleStyleConfig,
  TranscribeProgressEvent,
  VideoAnalysis,
  VideoMetadata,
  WhisperModelId,
} from '../types.js';
import { safeRemoveDir, safeUnlink } from '../utils/fileCleanup.js';
import {
  detectAutoCrop,
  detectBlacksAndFreezes,
  detectSceneChanges,
  detectSilences,
  generateFilmstrip,
  generateWaveform,
} from './analyzerService.js';
import { calculateBitratePlan, isAudioOnlyFormat } from './bitrateCalculator.js';
import { normalizeToEdl } from './edlNormalizer.js';
import {
  generateBrowserPreviewProxy,
  generateComparisonSample,
  generateSequenceComparisonSample,
  getExtensionForFormat,
  runMp4Conversion,
  runSequenceConversion,
} from './ffmpegService.js';
import { conversionQueue } from './jobQueue.js';
import {
  calculateSequenceBitratePlan,
  computeSequenceWindow,
  type MediaSourceEntry,
} from './sequenceCompiler.js';
import { planAutoSplits, sliceSegmentsForWindow } from './splitPlanner.js';
import {
  cuesToSrt,
  DEFAULT_SUBTITLE_STYLE,
  parseSrtToCues,
} from './subtitleUtils.js';
import { transcribeVideoWithWhisper } from './whisperService.js';
import { createZipArchive, type ZipEntryItem } from './zipUtils.js';

export interface StoredOutputPart extends OutputPartInfo {
  filePath: string;
}

export interface VideoJob {
  jobId: string;
  jobDir: string;
  inputPath: string;
  previewPath: string | null;
  filmstripPath: string | null;
  waveformPath: string | null;
  analysis: VideoAnalysis | null;
  subtitlePath: string | null;
  subtitleFileName: string | null;
  subtitleCues: SubtitleCue[];
  subtitleStyle: SubtitleStyleConfig;
  transcribeEvent: TranscribeProgressEvent;
  transcribeEmitter: EventEmitter;
  transcribeProcess: ChildProcess | null;
  transcribeCancelled: boolean;
  sampleEncodedPath: string | null;
  sampleOriginalPath: string | null;
  outputPath: string | null;
  outputFileName: string | null;
  outputParts: StoredOutputPart[];
  zipPath: string | null;
  zipFileName: string | null;
  metadata: VideoMetadata;
  latestEvent: JobProgressEvent;
  emitter: EventEmitter;
  activeProcess: ChildProcess | null;
  cancelled: boolean;
  createdAt: number;
  lastTouchedAt: number;
}

const JOB_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours session retention

class JobManager {
  private jobs = new Map<string, VideoJob>();
  private cleanupTimer: NodeJS.Timeout | null = null;

  startCleanupLoop(): void {
    if (this.cleanupTimer) return;
    this.cleanupTimer = setInterval(() => {
      const now = Date.now();
      for (const [jobId, job] of this.jobs.entries()) {
        const isBusy =
          job.latestEvent.status === 'converting' || job.latestEvent.status === 'queued';
        if (!isBusy && now - job.lastTouchedAt > JOB_TTL_MS) {
          void this.deleteJob(jobId);
        }
      }
    }, 5 * 60 * 1000);
    this.cleanupTimer.unref();
  }

  createJob(params: {
    jobId: string;
    jobDir: string;
    inputPath: string;
    metadata: VideoMetadata;
  }): VideoJob {
    const now = Date.now();
    const initialEvent: JobProgressEvent = {
      jobId: params.jobId,
      status: 'uploaded',
      pass: 0,
      totalPasses: 0,
      percent: 0,
      speed: null,
      etaSeconds: null,
      message: 'Video siap untuk diatur dan dikonversi.',
    };

    const job: VideoJob = {
      jobId: params.jobId,
      jobDir: params.jobDir,
      inputPath: params.inputPath,
      previewPath: null,
      filmstripPath: null,
      waveformPath: null,
      analysis: null,
      subtitlePath: null,
      subtitleFileName: null,
      subtitleCues: [],
      subtitleStyle: { ...DEFAULT_SUBTITLE_STYLE },
      transcribeEvent: {
        jobId: params.jobId,
        status: 'idle',
        percent: 0,
        message: 'Belum ada transkripsi AI.',
      },
      transcribeEmitter: new EventEmitter(),
      transcribeProcess: null,
      transcribeCancelled: false,
      sampleEncodedPath: null,
      sampleOriginalPath: null,
      outputPath: null,
      outputFileName: null,
      outputParts: [],
      zipPath: null,
      zipFileName: null,
      metadata: params.metadata,
      latestEvent: initialEvent,
      emitter: new EventEmitter(),
      activeProcess: null,
      cancelled: false,
      createdAt: now,
      lastTouchedAt: now,
    };

    this.jobs.set(params.jobId, job);
    return job;
  }

  getJob(jobId: string): VideoJob | undefined {
    const job = this.jobs.get(jobId);
    if (job) {
      job.lastTouchedAt = Date.now();
    }
    return job;
  }

  listSessionJobs(): Array<{
    jobId: string;
    metadata: VideoMetadata;
    latestEvent: JobProgressEvent;
    createdAt: number;
  }> {
    return Array.from(this.jobs.values())
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, 30)
      .map((j) => ({
        jobId: j.jobId,
        metadata: j.metadata,
        latestEvent: j.latestEvent,
        createdAt: j.createdAt,
      }));
  }

  async ensurePreviewProxy(job: VideoJob): Promise<string> {
    if (job.metadata.browserPlayable) {
      return job.inputPath;
    }
    if (job.previewPath) {
      try {
        await fs.access(job.previewPath);
        return job.previewPath;
      } catch {
        // Regenerate if missing
      }
    }
    const previewFile = path.join(job.jobDir, 'preview_proxy.mp4');
    await generateBrowserPreviewProxy(job.inputPath, previewFile);
    job.previewPath = previewFile;
    return previewFile;
  }

  /**
   * Runs and caches visual/audio timeline analysis: filmstrip, waveform,
   * scene changes, silence intervals, black/frozen segments, and auto black-bar crop.
   */
  async analyzeJob(
    job: VideoJob,
    options?: { force?: boolean; noiseDb?: number; minSilenceSec?: number }
  ): Promise<VideoAnalysis> {
    if (job.analysis && !options?.force) {
      return job.analysis;
    }

    const filmstripFile = path.join(job.jobDir, 'filmstrip.jpg');
    const waveformFile = path.join(job.jobDir, 'waveform.png');
    const noiseDb = options?.noiseDb ?? -35;
    const minSilenceSec = options?.minSilenceSec ?? 0.6;

    const [filmstripMeta, waveformOk, scenes, silences, bfResult, detectedCrop] =
      await Promise.all([
        job.metadata.mediaType === 'audio'
          ? Promise.resolve(null)
          : generateFilmstrip(job.inputPath, filmstripFile, job.metadata.duration).catch(() => null),
        job.metadata.hasAudio
          ? generateWaveform(job.inputPath, waveformFile).catch(() => false)
          : Promise.resolve(false),
        job.metadata.mediaType === 'audio'
          ? Promise.resolve([])
          : detectSceneChanges(job.inputPath).catch(() => []),
        job.metadata.hasAudio
          ? detectSilences(job.inputPath, job.metadata.duration, noiseDb, minSilenceSec).catch(
              () => []
            )
          : Promise.resolve([]),
        job.metadata.mediaType === 'audio'
          ? Promise.resolve({ blacks: [], freezes: [] })
          : detectBlacksAndFreezes(job.inputPath, job.metadata.duration).catch(() => ({
              blacks: [],
              freezes: [],
            })),
        job.metadata.mediaType === 'audio'
          ? Promise.resolve(null)
          : detectAutoCrop(job.inputPath, job.metadata).catch(() => null),
      ]);

    job.filmstripPath = filmstripMeta ? filmstripFile : null;
    job.waveformPath = waveformOk ? waveformFile : null;

    job.analysis = {
      filmstripUrl: filmstripMeta
        ? `/api/jobs/${encodeURIComponent(job.jobId)}/filmstrip`
        : null,
      filmstripMeta,
      waveformUrl: waveformOk
        ? `/api/jobs/${encodeURIComponent(job.jobId)}/waveform`
        : null,
      scenes,
      silences,
      blacks: bfResult.blacks,
      freezes: bfResult.freezes,
      detectedCrop,
    };

    return job.analysis;
  }

  async redetectSilences(
    job: VideoJob,
    noiseDb: number,
    minDurationSec: number
  ): Promise<VideoAnalysis['silences']> {
    if (!job.metadata.hasAudio) return [];
    const silences = await detectSilences(
      job.inputPath,
      job.metadata.duration,
      noiseDb,
      minDurationSec
    );
    if (job.analysis) {
      job.analysis = { ...job.analysis, silences };
    }
    return silences;
  }

  async createComparisonSample(
    job: VideoJob,
    payload: ConversionRequest | EditDecisionList,
    sampleStartOffset?: number
  ): Promise<SamplePreviewResult> {
    const edl = normalizeToEdl(payload, job.metadata);
    const result = await generateComparisonSample({
      inputPath: job.inputPath,
      jobDir: job.jobDir,
      edl,
      metadata: job.metadata,
      subtitlePath: job.subtitlePath,
      subtitleCues: job.subtitleCues,
      sampleStartOffset,
    });

    job.sampleEncodedPath = result.encodedPath;
    job.sampleOriginalPath = result.originalPath;

    const stamp = Date.now();
    return {
      sampleUrl: `/api/jobs/${encodeURIComponent(job.jobId)}/sample-media/encoded?t=${stamp}`,
      originalSampleUrl: `/api/jobs/${encodeURIComponent(job.jobId)}/sample-media/original?t=${stamp}`,
      sampleStart: result.sampleStart,
      sampleDuration: result.sampleDuration,
      sampleSizeBytes: result.sampleSizeBytes,
      projectedFullSizeBytes: result.projectedFullSizeBytes,
      outputWidth: result.outputWidth,
      outputHeight: result.outputHeight,
    };
  }

  private emitTranscribeProgress(job: VideoJob, event: TranscribeProgressEvent): void {
    job.transcribeEvent = event;
    job.lastTouchedAt = Date.now();
    job.transcribeEmitter.emit('transcribe', event);
  }

  /**
   * Saves user-edited subtitle cues and syncs subtitle.srt on disk.
   */
  async saveSubtitleCues(
    job: VideoJob,
    cues: SubtitleCue[],
    style?: Partial<SubtitleStyleConfig>,
    fileName?: string
  ): Promise<{ cues: SubtitleCue[]; fileName: string; style: SubtitleStyleConfig }> {
    const cleaned: SubtitleCue[] = cues
      .map((c, idx) => ({
        id: c.id || `cue-${idx + 1}`,
        start: Math.max(0, Number(c.start) || 0),
        end: Math.max(0.05, Number(c.end) || 0.05),
        text: String(c.text ?? '').trim(),
      }))
      .filter((c) => c.text.length > 0 && c.end > c.start)
      .sort((a, b) => a.start - b.start);

    if (style) {
      job.subtitleStyle = { ...job.subtitleStyle, ...style };
    }

    const baseName =
      path
        .parse(job.metadata.originalName)
        .name.replace(/[^a-zA-Z0-9._-]+/g, '_')
        .slice(0, 55) || 'subtitle';
    const nextFileName = fileName ?? job.subtitleFileName ?? `${baseName}.srt`;
    const srtPath = path.join(job.jobDir, 'subtitle.srt');

    await fs.writeFile(srtPath, cuesToSrt(cleaned), 'utf8');
    job.subtitlePath = srtPath;
    job.subtitleFileName = nextFileName;
    job.subtitleCues = cleaned;

    return {
      cues: cleaned,
      fileName: nextFileName,
      style: job.subtitleStyle,
    };
  }

  async attachUploadedSubtitle(
    job: VideoJob,
    filePath: string,
    originalName: string
  ): Promise<{ cues: SubtitleCue[]; fileName: string }> {
    if (job.subtitlePath && job.subtitlePath !== filePath) {
      await safeUnlink(job.subtitlePath);
    }
    job.subtitlePath = filePath;
    job.subtitleFileName = originalName;
    const ext = path.extname(filePath).toLowerCase();
    if (ext === '.srt' || ext === '.vtt') {
      const content = await fs.readFile(filePath, 'utf8').catch(() => '');
      job.subtitleCues = parseSrtToCues(content);
    } else {
      job.subtitleCues = [];
    }
    return { cues: job.subtitleCues, fileName: originalName };
  }

  async clearSubtitle(job: VideoJob): Promise<void> {
    if (job.subtitlePath) {
      await safeUnlink(job.subtitlePath);
    }
    job.subtitlePath = null;
    job.subtitleFileName = null;
    job.subtitleCues = [];
  }

  startTranscription(
    job: VideoJob,
    options: {
      modelId: WhisperModelId;
      language: string;
      translateToEnglish?: boolean;
      maxCharsPerLine?: number;
    }
  ): void {
    if (!job.metadata.hasAudio) {
      throw new Error('Video tidak memiliki track audio untuk ditranskripsi.');
    }
    if (job.transcribeEvent.status === 'transcribing') {
      throw new Error('Transkripsi AI sedang berjalan untuk video ini.');
    }

    job.transcribeCancelled = false;
    this.emitTranscribeProgress(job, {
      jobId: job.jobId,
      status: 'transcribing',
      percent: 2,
      message: 'Memulai transkripsi AI offline (whisper.cpp)...',
    });

    void (async () => {
      try {
        const res = await transcribeVideoWithWhisper({
          inputPath: job.inputPath,
          jobDir: job.jobDir,
          modelId: options.modelId,
          language: options.language,
          translateToEnglish: options.translateToEnglish,
          maxCharsPerLine: options.maxCharsPerLine,
          onProgress: (percent, message) => {
            this.emitTranscribeProgress(job, {
              jobId: job.jobId,
              status: 'transcribing',
              percent,
              message,
            });
          },
          onProcessSpawned: (proc) => {
            job.transcribeProcess = proc;
          },
          isCancelled: () => job.transcribeCancelled,
        });

        job.transcribeProcess = null;

        const baseName =
          path
            .parse(job.metadata.originalName)
            .name.replace(/[^a-zA-Z0-9._-]+/g, '_')
            .slice(0, 55) || 'video';
        const langTag = res.detectedLanguage ?? options.language ?? 'ai';
        const fileName = `${baseName}_${langTag}.srt`;

        const saved = await this.saveSubtitleCues(job, res.cues, undefined, fileName);

        this.emitTranscribeProgress(job, {
          jobId: job.jobId,
          status: 'completed',
          percent: 100,
          message:
            saved.cues.length > 0
              ? `Transkripsi selesai (${saved.cues.length} baris subtitle).`
              : 'Transkripsi selesai, namun tidak ada ucapan yang terdeteksi.',
          cues: saved.cues,
          fileName: saved.fileName,
          detectedLanguage: res.detectedLanguage,
        });
      } catch (err) {
        job.transcribeProcess = null;
        const message = err instanceof Error ? err.message : 'Gagal menjalankan transkripsi AI.';
        this.emitTranscribeProgress(job, {
          jobId: job.jobId,
          status: job.transcribeCancelled ? 'cancelled' : 'failed',
          percent: job.transcribeEvent.percent,
          message,
          error: job.transcribeCancelled ? undefined : message,
        });
      }
    })();
  }

  cancelTranscription(job: VideoJob): boolean {
    if (job.transcribeEvent.status !== 'transcribing' || !job.transcribeProcess) {
      return false;
    }
    job.transcribeCancelled = true;
    job.transcribeProcess.kill('SIGTERM');
    return true;
  }

  private emitProgress(job: VideoJob, event: JobProgressEvent): void {
    job.latestEvent = event;
    job.lastTouchedAt = Date.now();
    job.emitter.emit('progress', event);
  }

  private async cleanupPreviousOutputs(job: VideoJob): Promise<void> {
    if (job.outputPath) {
      await safeUnlink(job.outputPath);
      job.outputPath = null;
      job.outputFileName = null;
    }
    for (const part of job.outputParts) {
      await safeUnlink(part.filePath);
    }
    job.outputParts = [];
    if (job.zipPath) {
      await safeUnlink(job.zipPath);
      job.zipPath = null;
      job.zipFileName = null;
    }
  }

  /**
   * Resolves all media files referenced by clips in a multi-track sequence.
   */
  collectSequenceMediaMap(payload: SequenceExportPayload): Map<string, MediaSourceEntry> {
    const map = new Map<string, MediaSourceEntry>();
    const primary = this.jobs.get(payload.primaryJobId);
    if (primary) {
      map.set(primary.jobId, { filePath: primary.inputPath, metadata: primary.metadata });
    }
    for (const clip of payload.clips) {
      if (!clip.mediaJobId || map.has(clip.mediaJobId)) continue;
      const j = this.jobs.get(clip.mediaJobId);
      if (j) {
        map.set(j.jobId, { filePath: j.inputPath, metadata: j.metadata });
      }
    }
    return map;
  }

  async createSequenceComparisonSample(
    primaryJob: VideoJob,
    payload: SequenceExportPayload,
    sampleStartOffset?: number
  ): Promise<SamplePreviewResult> {
    const mediaMap = this.collectSequenceMediaMap(payload);
    const result = await generateSequenceComparisonSample({
      payload,
      mediaMap,
      primaryMeta: primaryJob.metadata,
      jobDir: primaryJob.jobDir,
      subtitleCues: payload.subtitleCues ?? primaryJob.subtitleCues,
      sampleStartOffset,
    });

    primaryJob.sampleEncodedPath = result.encodedPath;
    primaryJob.sampleOriginalPath = result.originalPath;

    const stamp = Date.now();
    return {
      sampleUrl: `/api/jobs/${encodeURIComponent(primaryJob.jobId)}/sample-media/encoded?t=${stamp}`,
      originalSampleUrl: `/api/jobs/${encodeURIComponent(primaryJob.jobId)}/sample-media/original?t=${stamp}`,
      sampleStart: result.sampleStart,
      sampleDuration: result.sampleDuration,
      sampleSizeBytes: result.sampleSizeBytes,
      projectedFullSizeBytes: result.projectedFullSizeBytes,
      outputWidth: result.outputWidth,
      outputHeight: result.outputHeight,
    };
  }

  /**
   * Enqueues a multi-track Premiere Sequence export job (single or Auto Split + ZIP).
   */
  enqueueSequenceConversion(
    primaryJob: VideoJob,
    payload: SequenceExportPayload
  ): { position: number; plan: ReturnType<typeof calculateSequenceBitratePlan> } {
    if (
      primaryJob.latestEvent.status === 'converting' ||
      primaryJob.latestEvent.status === 'queued'
    ) {
      throw new Error('Export is already running or queued for this sequence.');
    }

    const plan = calculateSequenceBitratePlan(payload, primaryJob.metadata);
    if (!plan.feasible) {
      throw new Error(plan.errorReason ?? 'Sequence export settings are invalid.');
    }

    primaryJob.cancelled = false;
    this.emitProgress(primaryJob, {
      jobId: primaryJob.jobId,
      status: 'queued',
      pass: 0,
      totalPasses: 0,
      percent: 0,
      speed: null,
      etaSeconds: null,
      message: 'Queued sequence export...',
      format: payload.settings.output.format,
    });

    const position = conversionQueue.enqueue({
      jobId: primaryJob.jobId,
      onQueuePosition: (pos) => {
        if (primaryJob.latestEvent.status === 'queued') {
          this.emitProgress(primaryJob, {
            ...primaryJob.latestEvent,
            queuePosition: pos,
            message: `Queued (#${pos})...`,
          });
        }
      },
      run: async () => {
        if (primaryJob.cancelled) return;
        await this.executeSequenceExport(primaryJob, payload);
      },
    });

    return { position, plan };
  }

  private async executeSequenceExport(
    job: VideoJob,
    payload: SequenceExportPayload
  ): Promise<void> {
    const plan = calculateSequenceBitratePlan(payload, job.metadata);
    const mediaMap = this.collectSequenceMediaMap(payload);
    const cues = payload.subtitleCues ?? job.subtitleCues;
    await this.cleanupPreviousOutputs(job);

    const format = payload.settings.output.format;
    const ext = getExtensionForFormat(format);
    const baseName =
      path
        .parse(job.metadata.originalName)
        .name.replace(/[^a-zA-Z0-9._-]+/g, '_')
        .slice(0, 55) || 'sequence';

    const splitCfg = payload.settings.output.split;
    const splitEnabled = splitCfg.enabled && !isAudioOnlyFormat(format);

    if (splitEnabled) {
      const win = computeSequenceWindow(payload);
      const estimatedTotal =
        plan.estimatedOutputBytes ?? Math.max(job.metadata.fileSizeBytes, 2 * 1024 * 1024);
      const partPlans = planAutoSplits({
        totalDuration: win.duration,
        mode: splitCfg.mode,
        maxDurationSec: splitCfg.maxDurationSec ?? 60,
        maxBytes: splitCfg.maxBytes,
        estimatedTotalBytes: estimatedTotal,
        snapToMarkers: splitCfg.snapToMarkers,
        sceneTimestamps: job.analysis?.scenes ?? [],
        silences: job.analysis?.silences ?? [],
      });

      const completedParts: StoredOutputPart[] = [];
      let totalBytes = 0;
      let lastEncoder = 'libx264';

      try {
        for (let i = 0; i < partPlans.length; i++) {
          if (job.cancelled) throw new Error('Export cancelled.');
          const p = partPlans[i];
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
          const partWin = { start: win.start + p.startTime, end: win.start + p.endTime };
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
            job.metadata
          );

          const partNum = String(p.index).padStart(2, '0');
          const partName = `${baseName}_part${partNum}${ext}`;
          const partPath = path.join(job.jobDir, partName);
          const passLog = path.join(job.jobDir, `passlog_${job.jobId}_sp${partNum}`);

          const res = await runSequenceConversion({
            payload: partPayload,
            mediaMap,
            outputPath: partPath,
            passLogPrefix: passLog,
            plan: partPlan,
            subtitleCues: cues,
            overrideWindow: partWin,
            onProgress: (info) => {
              const overall = ((i + info.percent / 100) / partPlans.length) * 96;
              this.emitProgress(job, {
                jobId: job.jobId,
                status: 'converting',
                pass: i + 1,
                totalPasses: partPlans.length,
                percent: Number(overall.toFixed(1)),
                speed: info.speed,
                etaSeconds: info.etaSeconds,
                format,
                encoderUsed: info.encoderUsed,
                message: `Part ${i + 1}/${partPlans.length}: ${info.message}`,
              });
            },
            onProcessSpawned: (proc) => {
              job.activeProcess = proc;
            },
            isCancelled: () => job.cancelled,
          });

          lastEncoder = res.encoderUsed;
          totalBytes += res.outputSizeBytes;
          completedParts.push({
            index: p.index,
            fileName: partName,
            filePath: partPath,
            sizeBytes: res.outputSizeBytes,
            duration: p.duration,
            startTime: p.startTime,
            endTime: p.endTime,
          });
        }

        job.activeProcess = null;
        job.outputParts = completedParts;
        if (completedParts[0]) {
          job.outputPath = completedParts[0].filePath;
          job.outputFileName = completedParts[0].fileName;
        }

        const zipName = `${baseName}_parts.zip`;
        const zipPath = path.join(job.jobDir, zipName);
        await createZipArchive(
          completedParts.map((c) => ({ filePath: c.filePath, archiveName: c.fileName })),
          zipPath
        );
        job.zipPath = zipPath;
        job.zipFileName = zipName;

        this.emitProgress(job, {
          jobId: job.jobId,
          status: 'completed',
          pass: partPlans.length,
          totalPasses: partPlans.length,
          percent: 100,
          speed: null,
          etaSeconds: 0,
          format,
          encoderUsed: lastEncoder,
          message: `Sequence split complete (${completedParts.length} parts ready)!`,
          outputFileName: completedParts[0]?.fileName,
          outputSizeBytes: totalBytes,
          outputDuration: plan.outputDuration,
          outputWidth: plan.outputWidth,
          outputHeight: plan.outputHeight,
          outputParts: completedParts.map(({ filePath: _fp, ...pub }) => pub),
          zipFileName: zipName,
        });
      } catch (err) {
        job.activeProcess = null;
        for (const p of completedParts) await safeUnlink(p.filePath);
        job.outputParts = [];
        const msg = err instanceof Error ? err.message : 'Split sequence export failed.';
        this.emitProgress(job, {
          jobId: job.jobId,
          status: job.cancelled ? 'cancelled' : 'failed',
          pass: job.latestEvent.pass,
          totalPasses: job.latestEvent.totalPasses,
          percent: job.latestEvent.percent,
          speed: null,
          etaSeconds: null,
          format,
          message: msg,
          error: job.cancelled ? undefined : msg,
        });
      }
      return;
    }

    // Single Sequence Export
    const dimSuffix = plan.outputWidth > 0 ? `_${plan.outputWidth}x${plan.outputHeight}` : '';
    const outputFileName = `${baseName}_seq${dimSuffix}${ext}`;
    const outputPath = path.join(job.jobDir, outputFileName);
    const passLogPrefix = path.join(job.jobDir, `passlog_seq_${job.jobId}`);

    job.outputPath = outputPath;
    job.outputFileName = outputFileName;

    this.emitProgress(job, {
      jobId: job.jobId,
      status: 'converting',
      pass: 1,
      totalPasses: plan.twoPass ? 2 : 1,
      percent: 0,
      speed: null,
      etaSeconds: null,
      format,
      message: 'Starting multi-track sequence render...',
    });

    try {
      const res = await runSequenceConversion({
        payload,
        mediaMap,
        outputPath,
        passLogPrefix,
        plan,
        subtitleCues: cues,
        onProgress: (info) =>
          this.emitProgress(job, {
            jobId: job.jobId,
            status: 'converting',
            format,
            ...info,
          }),
        onProcessSpawned: (proc) => {
          job.activeProcess = proc;
        },
        isCancelled: () => job.cancelled,
      });

      job.activeProcess = null;
      this.emitProgress(job, {
        jobId: job.jobId,
        status: 'completed',
        pass: plan.twoPass ? 2 : 1,
        totalPasses: plan.twoPass ? 2 : 1,
        percent: 100,
        speed: null,
        etaSeconds: 0,
        format,
        encoderUsed: res.encoderUsed,
        message: res.adjustedRetry
          ? 'Sequence exported within strict target size!'
          : `Sequence export (${format.toUpperCase()}) complete!`,
        outputFileName,
        outputSizeBytes: res.outputSizeBytes,
        outputDuration: plan.outputDuration,
        outputWidth: plan.outputWidth,
        outputHeight: plan.outputHeight,
      });
    } catch (err) {
      job.activeProcess = null;
      await safeUnlink(outputPath);
      job.outputPath = null;
      job.outputFileName = null;
      const msg = err instanceof Error ? err.message : 'Sequence export failed.';
      this.emitProgress(job, {
        jobId: job.jobId,
        status: job.cancelled ? 'cancelled' : 'failed',
        pass: job.latestEvent.pass,
        totalPasses: job.latestEvent.totalPasses,
        percent: job.latestEvent.percent,
        speed: null,
        etaSeconds: null,
        format,
        message: msg,
        error: job.cancelled ? undefined : msg,
      });
    }
  }

  /**
   * Enqueues a conversion job in the concurrency-bounded FIFO queue.
   */
  enqueueConversion(
    job: VideoJob,
    payload: ConversionRequest | EditDecisionList
  ): { position: number } {
    if (job.latestEvent.status === 'converting' || job.latestEvent.status === 'queued') {
      throw new Error('Job sudah berada dalam antrean atau sedang diproses.');
    }

    const edl = normalizeToEdl(payload, job.metadata);
    const plan = calculateBitratePlan(job.metadata, edl);
    if (!plan.feasible) {
      throw new Error(plan.errorReason ?? 'Parameter konversi tidak valid.');
    }

    job.cancelled = false;
    this.emitProgress(job, {
      jobId: job.jobId,
      status: 'queued',
      pass: 0,
      totalPasses: 0,
      percent: 0,
      speed: null,
      etaSeconds: null,
      message: 'Menunggu giliran di antrean...',
      format: edl.output.format,
    });

    const position = conversionQueue.enqueue({
      jobId: job.jobId,
      onQueuePosition: (pos) => {
        if (job.latestEvent.status === 'queued') {
          this.emitProgress(job, {
            ...job.latestEvent,
            queuePosition: pos,
            message: `Menunggu di antrean (posisi #${pos})...`,
          });
        }
      },
      run: async () => {
        if (job.cancelled) return;
        await this.executeConversion(job, edl);
      },
    });

    return { position };
  }

  private async executeConversion(job: VideoJob, edl: EditDecisionList): Promise<void> {
    const plan = calculateBitratePlan(job.metadata, edl);
    await this.cleanupPreviousOutputs(job);

    const ext = getExtensionForFormat(edl.output.format);
    const baseName =
      path
        .parse(job.metadata.originalName)
        .name.replace(/[^a-zA-Z0-9._-]+/g, '_')
        .slice(0, 55) || 'video';

    const splitEnabled =
      edl.output.split.enabled && !isAudioOnlyFormat(edl.output.format);

    if (splitEnabled) {
      await this.executeAutoSplitConversion(job, edl, plan, baseName, ext);
      return;
    }

    const dimSuffix =
      plan.outputWidth > 0 ? `_${plan.outputWidth}x${plan.outputHeight}` : '';
    const outputFileName = `${baseName}${dimSuffix}${ext}`;
    const outputPath = path.join(job.jobDir, outputFileName);
    const passLogPrefix = path.join(job.jobDir, `passlog_${job.jobId}`);

    job.outputPath = outputPath;
    job.outputFileName = outputFileName;

    this.emitProgress(job, {
      jobId: job.jobId,
      status: 'converting',
      pass: 1,
      totalPasses: plan.twoPass ? 2 : 1,
      percent: 0,
      speed: null,
      etaSeconds: null,
      format: edl.output.format,
      message: plan.twoPass
        ? 'Memulai Pass 1/2...'
        : `Memulai ekspor ${edl.output.format.toUpperCase()}...`,
    });

    try {
      const result = await runMp4Conversion({
        inputPath: job.inputPath,
        outputPath,
        passLogPrefix,
        request: edl,
        metadata: job.metadata,
        plan,
        subtitlePath: job.subtitlePath,
        subtitleCues: job.subtitleCues,
        onProgress: (info) => {
          this.emitProgress(job, {
            jobId: job.jobId,
            status: 'converting',
            format: edl.output.format,
            ...info,
          });
        },
        onProcessSpawned: (proc) => {
          job.activeProcess = proc;
        },
        isCancelled: () => job.cancelled,
      });

      job.activeProcess = null;

      this.emitProgress(job, {
        jobId: job.jobId,
        status: 'completed',
        pass: plan.twoPass ? 2 : 1,
        totalPasses: plan.twoPass ? 2 : 1,
        percent: 100,
        speed: null,
        etaSeconds: 0,
        format: edl.output.format,
        encoderUsed: result.encoderUsed,
        message: result.adjustedRetry
          ? 'Konversi selesai dengan penyesuaian target ukuran ketat!'
          : `Ekspor ${edl.output.format.toUpperCase()} selesai!`,
        outputFileName,
        outputSizeBytes: result.outputSizeBytes,
        outputDuration: plan.outputDuration,
        outputWidth: plan.outputWidth,
        outputHeight: plan.outputHeight,
      });
    } catch (err) {
      job.activeProcess = null;
      await safeUnlink(outputPath);
      job.outputPath = null;
      job.outputFileName = null;

      const message = err instanceof Error ? err.message : 'Terjadi kesalahan saat konversi.';
      this.emitProgress(job, {
        jobId: job.jobId,
        status: job.cancelled ? 'cancelled' : 'failed',
        pass: job.latestEvent.pass,
        totalPasses: job.latestEvent.totalPasses,
        percent: job.latestEvent.percent,
        speed: null,
        etaSeconds: null,
        format: edl.output.format,
        message,
        error: job.cancelled ? undefined : message,
      });
    }
  }

  private async executeAutoSplitConversion(
    job: VideoJob,
    edl: EditDecisionList,
    fullPlan: ReturnType<typeof calculateBitratePlan>,
    baseName: string,
    ext: string
  ): Promise<void> {
    const splitCfg = edl.output.split;
    const speed = edl.transform.speed || 1;

    // Estimate total encoded size when splitting by max bytes
    const estimatedTotalBytes =
      fullPlan.estimatedOutputBytes ??
      Math.max(job.metadata.fileSizeBytes * (fullPlan.trimmedDuration / job.metadata.duration), 2 * 1024 * 1024);

    const partPlans = planAutoSplits({
      totalDuration: fullPlan.trimmedDuration,
      mode: splitCfg.mode,
      maxDurationSec: splitCfg.maxDurationSec ? splitCfg.maxDurationSec * speed : 60 * speed,
      maxBytes: splitCfg.maxBytes,
      estimatedTotalBytes,
      snapToMarkers: splitCfg.snapToMarkers,
      sceneTimestamps: job.analysis?.scenes ?? [],
      silences: job.analysis?.silences ?? [],
    });

    const totalParts = partPlans.length;
    const completedParts: StoredOutputPart[] = [];
    let totalOutputBytes = 0;
    let lastEncoder = 'libx264';

    try {
      for (let i = 0; i < totalParts; i++) {
        if (job.cancelled) throw new Error('Konversi dibatalkan oleh pengguna.');

        const p = partPlans[i];
        const partSegments = sliceSegmentsForWindow(edl.segments, p.startTime, p.endTime);
        if (partSegments.length === 0) continue;

        const partEdl: EditDecisionList = {
          ...edl,
          segments: partSegments,
          output: {
            ...edl.output,
            split: { ...splitCfg, enabled: false },
            ...(splitCfg.mode === 'size' && splitCfg.maxBytes
              ? {
                  sizeMode: 'target_size' as const,
                  targetSizeBytes: splitCfg.maxBytes,
                  strictMaxSize: true,
                }
              : {}),
          },
        };

        const partPlan = calculateBitratePlan(job.metadata, partEdl);
        if (!partPlan.feasible) {
          throw new Error(
            partPlan.errorReason ?? `Bagian #${p.index} tidak dapat diproses dengan batas ukuran tersebut.`
          );
        }

        const partNum = String(p.index).padStart(2, '0');
        const partFileName = `${baseName}_part${partNum}${ext}`;
        const partFilePath = path.join(job.jobDir, partFileName);
        const passLogPrefix = path.join(job.jobDir, `passlog_${job.jobId}_p${partNum}`);

        const result = await runMp4Conversion({
          inputPath: job.inputPath,
          outputPath: partFilePath,
          passLogPrefix,
          request: partEdl,
          metadata: job.metadata,
          plan: partPlan,
          subtitlePath: job.subtitlePath,
          subtitleCues: job.subtitleCues,
          onProgress: (info) => {
            const overall = ((i + info.percent / 100) / totalParts) * 96;
            this.emitProgress(job, {
              jobId: job.jobId,
              status: 'converting',
              pass: i + 1,
              totalPasses: totalParts,
              percent: Number(overall.toFixed(1)),
              speed: info.speed,
              etaSeconds: info.etaSeconds,
              format: edl.output.format,
              encoderUsed: info.encoderUsed,
              message: `Bagian ${i + 1}/${totalParts}: ${info.message}`,
            });
          },
          onProcessSpawned: (proc) => {
            job.activeProcess = proc;
          },
          isCancelled: () => job.cancelled,
        });

        lastEncoder = result.encoderUsed;
        totalOutputBytes += result.outputSizeBytes;
        completedParts.push({
          index: p.index,
          fileName: partFileName,
          filePath: partFilePath,
          sizeBytes: result.outputSizeBytes,
          duration: partPlan.outputDuration,
          startTime: Number((p.startTime / speed).toFixed(2)),
          endTime: Number((p.endTime / speed).toFixed(2)),
        });
      }

      job.activeProcess = null;
      job.outputParts = completedParts;

      if (completedParts.length > 0) {
        job.outputPath = completedParts[0].filePath;
        job.outputFileName = completedParts[0].fileName;
      }

      // Pack all parts into a ZIP file
      this.emitProgress(job, {
        jobId: job.jobId,
        status: 'converting',
        pass: totalParts,
        totalPasses: totalParts,
        percent: 98,
        speed: null,
        etaSeconds: 1,
        format: edl.output.format,
        message: 'Mengemas seluruh bagian ke dalam file ZIP...',
      });

      const zipFileName = `${baseName}_parts.zip`;
      const zipPath = path.join(job.jobDir, zipFileName);
      await createZipArchive(
        completedParts.map((c) => ({ filePath: c.filePath, archiveName: c.fileName })),
        zipPath
      );
      job.zipPath = zipPath;
      job.zipFileName = zipFileName;

      this.emitProgress(job, {
        jobId: job.jobId,
        status: 'completed',
        pass: totalParts,
        totalPasses: totalParts,
        percent: 100,
        speed: null,
        etaSeconds: 0,
        format: edl.output.format,
        encoderUsed: lastEncoder,
        message: `Pecah otomatis selesai (${completedParts.length} bagian siap diunduh)!`,
        outputFileName: completedParts[0]?.fileName,
        outputSizeBytes: totalOutputBytes,
        outputDuration: fullPlan.outputDuration,
        outputWidth: fullPlan.outputWidth,
        outputHeight: fullPlan.outputHeight,
        outputParts: completedParts.map(({ filePath: _fp, ...pub }) => pub),
        zipFileName,
      });
    } catch (err) {
      job.activeProcess = null;
      for (const p of completedParts) {
        await safeUnlink(p.filePath);
      }
      job.outputParts = [];
      const message = err instanceof Error ? err.message : 'Gagal memecah video.';
      this.emitProgress(job, {
        jobId: job.jobId,
        status: job.cancelled ? 'cancelled' : 'failed',
        pass: job.latestEvent.pass,
        totalPasses: job.latestEvent.totalPasses,
        percent: job.latestEvent.percent,
        speed: null,
        etaSeconds: null,
        format: edl.output.format,
        message,
        error: job.cancelled ? undefined : message,
      });
    }
  }

  getBatchZipEntries(jobIds: string[]): ZipEntryItem[] {
    const entries: ZipEntryItem[] = [];
    const usedNames = new Set<string>();

    const uniqueName = (name: string): string => {
      if (!usedNames.has(name)) {
        usedNames.add(name);
        return name;
      }
      const parsed = path.parse(name);
      let n = 2;
      while (usedNames.has(`${parsed.name}_${n}${parsed.ext}`)) n++;
      const finalName = `${parsed.name}_${n}${parsed.ext}`;
      usedNames.add(finalName);
      return finalName;
    };

    for (const id of jobIds) {
      const job = this.jobs.get(id);
      if (!job || job.latestEvent.status !== 'completed') continue;

      if (job.outputParts.length > 0) {
        for (const p of job.outputParts) {
          entries.push({ filePath: p.filePath, archiveName: uniqueName(p.fileName) });
        }
      } else if (job.outputPath && job.outputFileName) {
        entries.push({ filePath: job.outputPath, archiveName: uniqueName(job.outputFileName) });
      }
    }

    return entries;
  }

  cancelConversion(job: VideoJob): boolean {
    if (job.latestEvent.status === 'queued') {
      conversionQueue.remove(job.jobId);
      job.cancelled = true;
      this.emitProgress(job, {
        ...job.latestEvent,
        status: 'cancelled',
        message: 'Dibatalkan dari antrean.',
      });
      return true;
    }

    if (job.latestEvent.status !== 'converting' || !job.activeProcess) {
      return false;
    }
    job.cancelled = true;
    job.activeProcess.kill('SIGTERM');
    return true;
  }

  async deleteJob(jobId: string): Promise<boolean> {
    const job = this.jobs.get(jobId);
    if (!job) return false;

    conversionQueue.remove(jobId);
    if (job.activeProcess) {
      job.cancelled = true;
      job.activeProcess.kill('SIGTERM');
      job.activeProcess = null;
    }

    if (job.transcribeProcess) {
      job.transcribeCancelled = true;
      job.transcribeProcess.kill('SIGTERM');
      job.transcribeProcess = null;
    }
    job.transcribeEmitter.removeAllListeners();
    job.emitter.removeAllListeners();
    this.jobs.delete(jobId);
    await safeRemoveDir(job.jobDir);
    return true;
  }
}

export const jobManager = new JobManager();
