import { spawn, type ChildProcess } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type {
  AdvancedExportSettings,
  BitratePlan,
  ConversionRequest,
  EditDecisionList,
  SequenceExportPayload,
  SubtitleCue,
  VideoMetadata,
} from '../types.js';
import { cleanupPassLogs, safeUnlink } from '../utils/fileCleanup.js';
import {
  calculateBitratePlan,
  isAnimatedImageFormat,
  isAudioOnlyFormat,
} from './bitrateCalculator.js';
import { normalizeToEdl } from './edlNormalizer.js';
import { getCachedHardwareEncoderInfo } from './encoderDetect.js';
import {
  buildAudioEncodeArgs,
  buildChapterMetadata,
  buildContainerArgs,
  buildMetadataArgs,
  buildVideoEncodeArgs,
  getEmbeddedSubtitleCodec,
  graphPixelFormatFor,
  isCpuTwoPass,
  isVideoCodecFormat,
  resolveAdvancedSettings,
  resolveFrameRate,
  resolveHardwareEncoder,
  resolveVideoRateControl,
  supportsChapters,
  type VideoCodecFormat,
} from './exportEncoder.js';
import { getFfmpegPath } from './ffmpegPaths.js';
import { buildFilterGraph, escapeFfmpegFilterPath } from './filterGraphBuilder.js';
import {
  calculateSequenceBitratePlan,
  compileSequenceFilterGraph,
  computeSequenceWindow,
  resolveSequenceFrameRate,
  type MediaSourceEntry,
} from './sequenceCompiler.js';
import { cuesToAss, cuesToSrt, remapCuesForEdl } from './subtitleUtils.js';

export { getExtensionForFormat } from './exportEncoder.js';

export interface RunConversionOptions {
  inputPath: string;
  outputPath: string;
  passLogPrefix: string;
  request: ConversionRequest | EditDecisionList;
  metadata?: VideoMetadata;
  plan: BitratePlan;
  subtitlePath?: string | null;
  subtitleCues?: SubtitleCue[] | null;
  onProgress: (info: {
    pass: number;
    totalPasses: number;
    percent: number;
    speed: string | null;
    etaSeconds: number | null;
    message: string;
    encoderUsed?: string;
  }) => void;
  onProcessSpawned: (proc: ChildProcess) => void;
  isCancelled: () => boolean;
}

export interface RunConversionResult {
  outputSizeBytes: number;
  adjustedRetry: boolean;
  encoderUsed: string;
  /** Extra notes about what the encoder did (e.g. embedded caption / chapter counts). */
  notes?: string[];
}

function parseSpeedMultiplier(speedStr: string | null): number | null {
  if (!speedStr) return null;
  const cleaned = speedStr.replace(/x$/i, '').trim();
  const num = Number(cleaned);
  return Number.isFinite(num) && num > 0 ? num : null;
}

/** Graphs longer than this go through -filter_complex_script (Windows caps a command line at 32 767 chars). */
export const INLINE_FILTER_GRAPH_LIMIT = 6000;

/**
 * Moves an over-long `-filter_complex` graph (keyframed effects carry per-frame commands) into a
 * script file. Returns the arguments to run and the file to delete once FFmpeg exits.
 */
export function externalizeLongFilterGraph(
  args: string[],
  scriptDir: string = os.tmpdir()
): { args: string[]; scriptPath: string | null } {
  const idx = args.indexOf('-filter_complex');
  if (idx < 0 || idx + 1 >= args.length || args[idx + 1].length <= INLINE_FILTER_GRAPH_LIMIT) {
    return { args, scriptPath: null };
  }
  const scriptPath = path.join(
    scriptDir,
    `mp4studio-graph-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.txt`
  );
  writeFileSync(scriptPath, args[idx + 1], 'utf8');
  const out = [...args];
  out.splice(idx, 2, '-filter_complex_script', scriptPath);
  return { args: out, scriptPath };
}

function executeFfmpegPass(options: {
  args: string[];
  expectedDuration: number;
  onProgress: (percent: number, speed: string | null, etaSeconds: number | null) => void;
  onProcessSpawned: (proc: ChildProcess) => void;
  isCancelled: () => boolean;
}): Promise<void> {
  return new Promise((resolve, reject) => {
    const ffmpegPath = getFfmpegPath();
    let prepared: { args: string[]; scriptPath: string | null };
    try {
      prepared = externalizeLongFilterGraph(options.args);
    } catch (err) {
      reject(new Error(`Gagal menyiapkan filter graph FFmpeg: ${(err as Error).message}`));
      return;
    }
    const removeScript = () => {
      if (prepared.scriptPath) void safeUnlink(prepared.scriptPath);
    };
    const proc = spawn(ffmpegPath, [...prepared.args, '-progress', 'pipe:1', '-nostats'], {
      windowsHide: true,
    });

    options.onProcessSpawned(proc);

    let stdoutBuffer = '';
    let stderrTail = '';
    let currentSpeed: string | null = null;
    let currentOutTimeSec = 0;
    const safeDur = Math.max(0.1, options.expectedDuration);

    proc.stdout.on('data', (chunk: Buffer) => {
      stdoutBuffer += chunk.toString('utf8');
      const lines = stdoutBuffer.split(/\r?\n/);
      stdoutBuffer = lines.pop() ?? '';

      for (const line of lines) {
        const eqIdx = line.indexOf('=');
        if (eqIdx === -1) continue;
        const key = line.slice(0, eqIdx).trim();
        const val = line.slice(eqIdx + 1).trim();

        if (key === 'speed' && val !== 'N/A') {
          currentSpeed = val;
        } else if (key === 'out_time_us' && val !== 'N/A') {
          const us = Number(val);
          if (Number.isFinite(us) && us >= 0) {
            currentOutTimeSec = us / 1_000_000;
          }
        } else if (key === 'progress') {
          const rawPct =
            val === 'end'
              ? 100
              : Math.min(99.5, Math.max(0, (currentOutTimeSec / safeDur) * 100));
          const mult = parseSpeedMultiplier(currentSpeed);
          const remainingSec = Math.max(0, safeDur - currentOutTimeSec);
          const eta = mult ? Math.round(remainingSec / mult) : null;
          options.onProgress(rawPct, currentSpeed, eta);
        }
      }
    });

    proc.stderr.on('data', (chunk: Buffer) => {
      stderrTail = (stderrTail + chunk.toString('utf8')).slice(-4000);
    });

    proc.on('error', (err) => {
      removeScript();
      reject(new Error(`Gagal menjalankan FFmpeg: ${err.message}`));
    });

    proc.on('close', (code) => {
      removeScript();
      if (options.isCancelled()) {
        reject(new Error('Konversi dibatalkan oleh pengguna.'));
        return;
      }
      if (code === 0) {
        resolve();
      } else {
        const lastLines = stderrTail.trim().split(/\r?\n/).slice(-5).join(' | ');
        reject(new Error(`FFmpeg gagal (exit code ${code}): ${lastLines || 'Unknown error'}`));
      }
    });
  });
}

export interface EncodeRunArgs {
  /** Inputs, -filter_complex and -map arguments. */
  inputArgs: string[];
  /** Output options placed after the codec args (subtitle stream codec, metadata, chapters). */
  outputArgs: string[];
  /** Whether an audio stream is mapped in this run. */
  hasAudio: boolean;
}

export interface VideoEncodeStageOptions {
  format: VideoCodecFormat;
  plan: BitratePlan;
  adv: AdvancedExportSettings;
  useGpu: boolean;
  fps: number;
  /** analysis = video-only first pass; final = muxed output with audio/extras. */
  buildRunArgs: (mode: 'analysis' | 'final') => EncodeRunArgs;
  outputPath: string;
  passLogPrefix: string;
  expectedDuration: number;
  /** Enforce file size ≤ this value (strict target-size mode) by re-encoding when exceeded. */
  strictTargetBytes: number | null;
  /** Progress already consumed by earlier stages (e.g. stabilization analysis). */
  progressOffset?: number;
  passOffset?: number;
  messages?: {
    analyze?: string;
    encode?: (encoder: string, label: string) => string;
    adjust?: string;
  };
  onProgress: RunConversionOptions['onProgress'];
  onProcessSpawned: (proc: ChildProcess) => void;
  isCancelled: () => boolean;
}

const VIDEO_FORMAT_LABEL: Record<VideoCodecFormat, string> = {
  mp4: 'H.264',
  hevc: 'HEVC',
  av1: 'AV1',
  webm: 'VP9',
  prores: 'ProRes',
};

/**
 * Shared video encode stage for every video container (MP4 H.264, HEVC, AV1, WebM VP9,
 * ProRes MOV): picks CPU vs GPU encoder, runs CRF / CBR / VBR 1-pass / VBR 2-pass /
 * target-size rate control and enforces strict size limits with a corrective re-encode.
 */
export async function runVideoEncodeStage(opts: VideoEncodeStageOptions): Promise<RunConversionResult> {
  const { format, plan, adv } = opts;
  const nullTarget = process.platform === 'win32' ? 'NUL' : '/dev/null';
  const rate = resolveVideoRateControl(plan, format);
  const hwEncoder = opts.useGpu ? resolveHardwareEncoder(format, getCachedHardwareEncoderInfo()) : null;
  const cpuTwoPass = !hwEncoder && isCpuTwoPass(rate);
  const label = VIDEO_FORMAT_LABEL[format];
  const offset = opts.progressOffset ?? 0;
  const span = 100 - offset;
  const passOffset = opts.passOffset ?? 0;
  const totalPasses = (cpuTwoPass ? 2 : 1) + passOffset;
  const baseBitrate = plan.videoBitrateKbps;
  const peak = plan.maxBitrateKbps ?? adv.maxBitrateKbps ?? null;

  const encodeMsg = (encoder: string) =>
    opts.messages?.encode?.(encoder, label) ?? `Encoding ${label} (${encoder})...`;

  const buildEnc = (pass: 1 | 2 | undefined, bitrate: number | null) =>
    buildVideoEncodeArgs({
      format,
      rateControl: rate,
      crf: plan.crf,
      videoBitrateKbps: bitrate,
      maxBitrateKbps: peak,
      adv,
      fps: opts.fps,
      hwEncoder,
      pass,
      passLogPrefix: opts.passLogPrefix,
    });

  const runFinal = async (bitrate: number | null, message: string, pctFrom: number) => {
    const run = opts.buildRunArgs('final');
    const enc = buildEnc(cpuTwoPass ? 2 : undefined, bitrate);
    const audioArgs = run.hasAudio
      ? buildAudioEncodeArgs(format, plan.audioBitrateKbps, adv)
      : ['-an'];
    await executeFfmpegPass({
      args: [
        ...run.inputArgs,
        ...enc.args,
        '-pix_fmt',
        enc.pixFmt,
        ...buildContainerArgs(format),
        ...audioArgs,
        ...run.outputArgs,
        opts.outputPath,
      ],
      expectedDuration: opts.expectedDuration,
      onProgress: (pct, speed, eta) =>
        opts.onProgress({
          pass: totalPasses,
          totalPasses,
          percent: Number(Math.min(99.5, pctFrom + (pct / 100) * (100 - pctFrom)).toFixed(1)),
          speed,
          etaSeconds: eta,
          message,
          encoderUsed: enc.encoder,
        }),
      onProcessSpawned: opts.onProcessSpawned,
      isCancelled: opts.isCancelled,
    });
    return enc.encoder;
  };

  let encoderUsed: string;
  let finalStartPct = offset;

  if (cpuTwoPass) {
    const analysis = opts.buildRunArgs('analysis');
    const enc1 = buildEnc(1, baseBitrate);
    const pass1End = offset + span * 0.5;
    await executeFfmpegPass({
      args: [...analysis.inputArgs, ...enc1.args, '-pix_fmt', enc1.pixFmt, '-an', '-f', 'null', nullTarget],
      expectedDuration: opts.expectedDuration,
      onProgress: (pct, speed, eta) =>
        opts.onProgress({
          pass: 1 + passOffset,
          totalPasses,
          percent: Number(Math.min(pass1End - 0.5, offset + (pct / 100) * span * 0.5).toFixed(1)),
          speed,
          etaSeconds: eta,
          message: opts.messages?.analyze ?? `Pass 1/2: Analyzing ${label} complexity...`,
          encoderUsed: enc1.encoder,
        }),
      onProcessSpawned: opts.onProcessSpawned,
      isCancelled: opts.isCancelled,
    });
    if (opts.isCancelled()) throw new Error('Export cancelled.');
    finalStartPct = pass1End;
    encoderUsed = await runFinal(
      baseBitrate,
      cpuTwoPass ? `Pass 2/2: ${encodeMsg(enc1.encoder)}` : encodeMsg(enc1.encoder),
      finalStartPct
    );
  } else {
    const preview = buildEnc(undefined, baseBitrate);
    encoderUsed = await runFinal(baseBitrate, encodeMsg(preview.encoder), finalStartPct);
  }

  let st = await fs.stat(opts.outputPath);
  let adjustedRetry = false;

  if (
    opts.strictTargetBytes &&
    rate === 'target_size' &&
    baseBitrate &&
    st.size > opts.strictTargetBytes
  ) {
    const ratio = (opts.strictTargetBytes * 0.94) / st.size;
    const adjusted = Math.max(25, Math.floor(baseBitrate * ratio));
    if (adjusted < baseBitrate) {
      adjustedRetry = true;
      encoderUsed = await runFinal(
        adjusted,
        opts.messages?.adjust ?? 'Adjusting bitrate to stay strictly within target size...',
        finalStartPct
      );
      st = await fs.stat(opts.outputPath);
    }
  }

  return { outputSizeBytes: st.size, adjustedRetry, encoderUsed };
}

/**
 * Extracts a single JPEG poster frame from an exported video.
 */
export async function extractThumbnail(
  videoPath: string,
  outputPath: string,
  atSec: number
): Promise<void> {
  await executeFfmpegPass({
    args: [
      '-y',
      '-ss',
      Math.max(0, atSec).toFixed(3),
      '-i',
      videoPath,
      '-frames:v',
      '1',
      '-vf',
      "scale='min(1920,iw)':-2",
      '-q:v',
      '3',
      outputPath,
    ],
    expectedDuration: 1,
    onProgress: () => undefined,
    onProcessSpawned: () => undefined,
    isCancelled: () => false,
  });
}

function synthesizeMetadataFallback(plan: BitratePlan, req: ConversionRequest): VideoMetadata {
  const dur = Math.max(plan.trimmedDuration, Number(req.endTime) || plan.trimmedDuration);
  return {
    jobId: 'legacy',
    originalName: 'video.mp4',
    fileSizeBytes: 0,
    duration: dur,
    width: plan.outputWidth || 1280,
    height: plan.outputHeight || 720,
    displayWidth: plan.outputWidth || 1280,
    displayHeight: plan.outputHeight || 720,
    rotation: 0,
    fps: 30,
    videoCodec: 'h264',
    hasAudio: plan.includeAudio,
    audioCodec: plan.includeAudio ? 'aac' : null,
    audioBitrateKbps: plan.audioBitrateKbps || null,
    bitrateKbps: null,
    browserPlayable: true,
  };
}

/**
 * Runs media conversion for any supported ExportFormat (MP4 H.264, HEVC, WebM,
 * GIF, animated WebP, MP3, M4A, Opus) with EDL filtergraphs, optional stabilization,
 * GPU acceleration, and 2-pass strict target-size accuracy.
 */
export async function runMp4Conversion(opts: RunConversionOptions): Promise<RunConversionResult> {
  const { inputPath, outputPath, passLogPrefix, plan } = opts;
  const fallbackMeta =
    opts.metadata ?? synthesizeMetadataFallback(plan, opts.request as ConversionRequest);
  const edl = normalizeToEdl(opts.request, fallbackMeta);
  const format = edl.output.format;
  const adv = resolveAdvancedSettings(edl.output.advanced);
  const expectedDuration = plan.outputDuration || plan.trimmedDuration;
  const nullTarget = process.platform === 'win32' ? 'NUL' : '/dev/null';

  let vidstabTrfPath: string | null = null;
  let palettePath: string | null = null;
  let generatedAssPath: string | null = null;

  try {
    // If structured subtitle cues exist and subtitle burn-in is enabled,
    // remap timestamps for trimmed/multi-segment/speed-adjusted timeline and render styled .ass
    let effectiveSubtitlePath = opts.subtitlePath ?? null;
    if (
      edl.subtitle.enabled &&
      !isAudioOnlyFormat(format) &&
      opts.subtitleCues &&
      opts.subtitleCues.length > 0
    ) {
      const remapped = remapCuesForEdl(opts.subtitleCues, edl.segments, edl.transform.speed);
      if (remapped.length > 0) {
        generatedAssPath = `${passLogPrefix}_captions.ass`;
        const assText = cuesToAss(
          remapped,
          edl.subtitle.style,
          plan.outputWidth,
          plan.outputHeight
        );
        await fs.writeFile(generatedAssPath, assText, 'utf8');
        effectiveSubtitlePath = generatedAssPath;
      } else {
        effectiveSubtitlePath = null;
      }
    }
    // Optional stabilization analysis pass (vidstabdetect)
    if (edl.effects.stabilize && !isAudioOnlyFormat(format)) {
      vidstabTrfPath = `${passLogPrefix}_vidstab.trf`;
      const detectGraph = buildFilterGraph({
        inputPath,
        edl: {
          ...edl,
          effects: { ...edl.effects, stabilize: false, fadeIn: 0, fadeOut: 0 },
          overlay: { ...edl.overlay, enabled: false },
          subtitle: { ...edl.subtitle, enabled: false },
        },
        metadata: fallbackMeta,
        plan,
        includeAudioStream: false,
      });

      const detectArgs = [...detectGraph.inputArgs];
      const escapedTrf = escapeFfmpegFilterPath(vidstabTrfPath);
      if (detectGraph.filterComplex && detectGraph.videoMap) {
        const cleanMap = detectGraph.videoMap.replace(/^\[|\]$/g, '');
        detectArgs.push(
          '-filter_complex',
          `${detectGraph.filterComplex};[${cleanMap}]vidstabdetect=shakiness=5:accuracy=10:result='${escapedTrf}'[vstab]`,
          '-map',
          '[vstab]'
        );
      } else {
        detectArgs.push(
          '-vf',
          `vidstabdetect=shakiness=5:accuracy=10:result='${escapedTrf}'`
        );
      }
      detectArgs.push('-an', '-f', 'null', nullTarget);

      await executeFfmpegPass({
        args: detectArgs,
        expectedDuration,
        onProgress: (pct, speed, eta) => {
          opts.onProgress({
            pass: 1,
            totalPasses: plan.twoPass ? 3 : 2,
            percent: Number((pct * 0.25).toFixed(1)),
            speed,
            etaSeconds: eta,
            message: 'Menganalisis guncangan video (Stabilisasi)...',
          });
        },
        onProcessSpawned: opts.onProcessSpawned,
        isCancelled: opts.isCancelled,
      });
    }

    // Build unified filtergraph for final export
    const graph = buildFilterGraph({
      inputPath,
      edl,
      metadata: fallbackMeta,
      plan,
      includeAudioStream: plan.includeAudio,
      vidstabTrfPath,
      subtitlePath: effectiveSubtitlePath,
    });

    // 1. Audio-only export (MP3 / M4A / Opus)
    if (isAudioOnlyFormat(format)) {
      const args: string[] = [...graph.inputArgs];
      if (graph.filterComplex) {
        args.push('-filter_complex', graph.filterComplex);
      }
      if (graph.audioMap) {
        args.push('-map', graph.audioMap);
      }
      args.push(
        '-vn',
        ...buildAudioEncodeArgs(format, plan.audioBitrateKbps, adv),
        ...buildContainerArgs(format),
        ...buildMetadataArgs(adv, null),
        outputPath
      );

      await executeFfmpegPass({
        args,
        expectedDuration,
        onProgress: (pct, speed, eta) => {
          opts.onProgress({
            pass: 1,
            totalPasses: 1,
            percent: Number(pct.toFixed(1)),
            speed,
            etaSeconds: eta,
            message: `Mengekstrak audio (${format.toUpperCase()})...`,
            encoderUsed: format,
          });
        },
        onProcessSpawned: opts.onProcessSpawned,
        isCancelled: opts.isCancelled,
      });

      const stat = await fs.stat(outputPath);
      return { outputSizeBytes: stat.size, adjustedRetry: false, encoderUsed: format };
    }

    // 2. GIF export (2-stage palettegen + paletteuse)
    if (format === 'gif') {
      const gifFps = edl.effects.fps ?? 12;
      palettePath = `${passLogPrefix}_palette.png`;
      const baseChain = graph.filterComplex ?? '';
      const vLabel = (graph.videoMap ?? '[0:v]').replace(/^\[|\]$/g, '');

      const p1Args = [
        ...graph.inputArgs,
        '-filter_complex',
        `${baseChain};[${vLabel}]fps=${gifFps},palettegen=stats_mode=diff[pal]`,
        '-map',
        '[pal]',
        '-frames:v',
        '1',
        palettePath,
      ];

      await executeFfmpegPass({
        args: p1Args,
        expectedDuration,
        onProgress: (pct, speed, eta) => {
          opts.onProgress({
            pass: 1,
            totalPasses: 2,
            percent: Number((pct * 0.45).toFixed(1)),
            speed,
            etaSeconds: eta,
            message: 'GIF Tahap 1/2: Membuat palet warna optimal...',
            encoderUsed: 'gif-palette',
          });
        },
        onProcessSpawned: opts.onProcessSpawned,
        isCancelled: opts.isCancelled,
      });

      const p2Args = [
        ...graph.inputArgs,
        '-i',
        palettePath,
        '-filter_complex',
        `${baseChain};[${vLabel}]fps=${gifFps}[vgif];[vgif][1:v]paletteuse=dither=bayer:bayer_scale=5[gifout]`,
        '-map',
        '[gifout]',
        '-loop',
        '0',
        outputPath,
      ];

      await executeFfmpegPass({
        args: p2Args,
        expectedDuration,
        onProgress: (pct, speed, eta) => {
          opts.onProgress({
            pass: 2,
            totalPasses: 2,
            percent: Number((45 + pct * 0.55).toFixed(1)),
            speed,
            etaSeconds: eta,
            message: 'GIF Tahap 2/2: Merender GIF animasi...',
            encoderUsed: 'gif-palette',
          });
        },
        onProcessSpawned: opts.onProcessSpawned,
        isCancelled: opts.isCancelled,
      });

      const stat = await fs.stat(outputPath);
      return { outputSizeBytes: stat.size, adjustedRetry: false, encoderUsed: 'gif-palette' };
    }

    // 3. Animated WebP export
    if (isAnimatedImageFormat(format) && format === 'webp') {
      const webpFps = edl.effects.fps ?? 15;
      const baseChain = graph.filterComplex ?? '';
      const vLabel = (graph.videoMap ?? '[0:v]').replace(/^\[|\]$/g, '');
      const args = [
        ...graph.inputArgs,
        '-filter_complex',
        `${baseChain};[${vLabel}]fps=${webpFps}[vwebp]`,
        '-map',
        '[vwebp]',
        '-vcodec',
        'libwebp',
        '-lossless',
        '0',
        '-q:v',
        '75',
        '-preset',
        'default',
        '-loop',
        '0',
        '-an',
        outputPath,
      ];

      await executeFfmpegPass({
        args,
        expectedDuration,
        onProgress: (pct, speed, eta) => {
          opts.onProgress({
            pass: 1,
            totalPasses: 1,
            percent: Number(pct.toFixed(1)),
            speed,
            etaSeconds: eta,
            message: 'Merender WebP animasi...',
            encoderUsed: 'libwebp',
          });
        },
        onProcessSpawned: opts.onProcessSpawned,
        isCancelled: opts.isCancelled,
      });

      const stat = await fs.stat(outputPath);
      return { outputSizeBytes: stat.size, adjustedRetry: false, encoderUsed: 'libwebp' };
    }

    // Video exports: MP4 H.264, HEVC, AV1, WebM VP9, ProRes MOV
    if (!isVideoCodecFormat(format)) {
      throw new Error(`Format ekspor ${format} tidak didukung.`);
    }
    const assembleMappedArgs = (includeAudioInPass: boolean): string[] => {
      const passGraph = includeAudioInPass
        ? graph
        : buildFilterGraph({
            inputPath,
            edl,
            metadata: fallbackMeta,
            plan,
            includeAudioStream: false,
            vidstabTrfPath,
            subtitlePath: effectiveSubtitlePath,
          });

      const args = [...passGraph.inputArgs];
      if (passGraph.filterComplex) {
        args.push('-filter_complex', passGraph.filterComplex);
      }
      if (passGraph.videoMap) {
        args.push('-map', passGraph.videoMap);
      }
      if (includeAudioInPass && passGraph.audioMap) {
        args.push('-map', passGraph.audioMap);
      }
      return args;
    };

    return await runVideoEncodeStage({
      format,
      plan,
      adv,
      useGpu: edl.output.useGpu,
      fps: resolveFrameRate(edl.effects.fps, fallbackMeta.fps).value,
      buildRunArgs: (mode) => ({
        inputArgs: assembleMappedArgs(mode === 'final' && plan.includeAudio),
        outputArgs: mode === 'final' ? buildMetadataArgs(adv, null) : [],
        hasAudio: mode === 'final' && plan.includeAudio,
      }),
      outputPath,
      passLogPrefix,
      expectedDuration,
      strictTargetBytes:
        edl.output.strictMaxSize !== false && edl.output.targetSizeBytes
          ? edl.output.targetSizeBytes
          : null,
      progressOffset: vidstabTrfPath ? 25 : 0,
      passOffset: vidstabTrfPath ? 1 : 0,
      messages: {
        analyze: 'Pass 1/2: Menganalisis kompleksitas video...',
        encode: (encoder, label) => `Mengonversi ke ${label} (${encoder})...`,
        adjust: 'Menyesuaikan bitrate agar ukuran tidak melebihi batas target...',
      },
      onProgress: opts.onProgress,
      onProcessSpawned: opts.onProcessSpawned,
      isCancelled: opts.isCancelled,
    });
  } finally {
    await cleanupPassLogs(passLogPrefix);
    if (vidstabTrfPath) await safeUnlink(vidstabTrfPath);
    if (palettePath) await safeUnlink(palettePath);
    if (generatedAssPath) await safeUnlink(generatedAssPath);
  }
}

/**
 * Generates a fast 3-second before/after comparison sample pair so users
 * can inspect actual visual quality and projected file size before full conversion.
 */
export async function generateComparisonSample(params: {
  inputPath: string;
  jobDir: string;
  edl: EditDecisionList;
  metadata: VideoMetadata;
  subtitlePath?: string | null;
  subtitleCues?: SubtitleCue[] | null;
  sampleStartOffset?: number;
}): Promise<{
  encodedPath: string;
  originalPath: string;
  sampleStart: number;
  sampleDuration: number;
  sampleSizeBytes: number;
  projectedFullSizeBytes: number;
  outputWidth: number;
  outputHeight: number;
}> {
  const { inputPath, jobDir, edl, metadata } = params;
  const fullPlan = calculateBitratePlan(metadata, edl);
  if (!fullPlan.feasible) {
    throw new Error(fullPlan.errorReason ?? 'Pengaturan tidak valid untuk preview.');
  }
  if (isAudioOnlyFormat(edl.output.format)) {
    throw new Error('Preview visual tidak tersedia untuk format audio saja.');
  }

  const firstSeg = edl.segments[0] ?? { id: 'seg-1', start: 0, end: metadata.duration };
  const segDur = Math.max(0.2, firstSeg.end - firstSeg.start);
  const sampleRawDur = Math.min(3.0, segDur);
  const maxOffset = Math.max(0, segDur - sampleRawDur);
  const chosenOffset =
    params.sampleStartOffset !== undefined
      ? Math.max(0, Math.min(maxOffset, params.sampleStartOffset))
      : maxOffset * 0.25;
  const sampleStart = Number((firstSeg.start + chosenOffset).toFixed(3));
  const sampleEnd = Number((sampleStart + sampleRawDur).toFixed(3));

  const previewDir = path.join(jobDir, 'compare_sample');
  await fs.mkdir(previewDir, { recursive: true });

  const encodedPath = path.join(previewDir, 'sample_encoded.mp4');
  const originalPath = path.join(previewDir, 'sample_original.mp4');

  const sampleEdl: EditDecisionList = {
    ...edl,
    segments: [{ id: 'sample', start: sampleStart, end: sampleEnd }],
    effects: { ...edl.effects, stabilize: false, fadeIn: 0, fadeOut: 0 },
    output: {
      ...edl.output,
      format: 'mp4',
      split: { ...edl.output.split, enabled: false },
    },
  };

  // Preserve the exact bitrate that the FULL video will receive
  const sampleOutputDur = sampleRawDur / (edl.transform.speed || 1);
  const samplePlan: BitratePlan = {
    ...fullPlan,
    trimmedDuration: sampleRawDur,
    outputDuration: sampleOutputDur,
    twoPass: false, // Single-pass ABR/CRF for snappy 3s preview
  };

  // Encode simulated output clip
  let sampleAssPath: string | null = null;
  let effectiveSampleSub = params.subtitlePath ?? null;
  if (edl.subtitle.enabled && params.subtitleCues && params.subtitleCues.length > 0) {
    const remappedSampleCues = remapCuesForEdl(
      params.subtitleCues,
      sampleEdl.segments,
      edl.transform.speed
    );
    if (remappedSampleCues.length > 0) {
      sampleAssPath = path.join(previewDir, 'sample_captions.ass');
      await fs.writeFile(
        sampleAssPath,
        cuesToAss(remappedSampleCues, edl.subtitle.style, samplePlan.outputWidth, samplePlan.outputHeight),
        'utf8'
      );
      effectiveSampleSub = sampleAssPath;
    } else {
      effectiveSampleSub = null;
    }
  }

  const sampleGraph = buildFilterGraph({
    inputPath,
    edl: sampleEdl,
    metadata,
    plan: samplePlan,
    includeAudioStream: samplePlan.includeAudio,
    subtitlePath: effectiveSampleSub,
  });

  const encodedArgs = [...sampleGraph.inputArgs];
  if (sampleGraph.filterComplex) encodedArgs.push('-filter_complex', sampleGraph.filterComplex);
  if (sampleGraph.videoMap) encodedArgs.push('-map', sampleGraph.videoMap);
  if (samplePlan.includeAudio && sampleGraph.audioMap) encodedArgs.push('-map', sampleGraph.audioMap);

  encodedArgs.push('-c:v', 'libx264', '-preset', 'veryfast');
  if (fullPlan.videoBitrateKbps) {
    encodedArgs.push(
      '-b:v',
      `${fullPlan.videoBitrateKbps}k`,
      '-maxrate',
      `${Math.round(fullPlan.videoBitrateKbps * 1.15)}k`,
      '-bufsize',
      `${Math.round(fullPlan.videoBitrateKbps * 2)}k`
    );
  } else {
    encodedArgs.push('-crf', String(fullPlan.crf ?? 23));
  }
  encodedArgs.push('-pix_fmt', 'yuv420p', '-movflags', '+faststart');
  if (samplePlan.includeAudio) {
    encodedArgs.push('-c:a', 'aac', '-b:a', `${samplePlan.audioBitrateKbps}k`, '-ac', '2');
  } else {
    encodedArgs.push('-an');
  }
  encodedArgs.push(encodedPath);

  await executeFfmpegPass({
    args: encodedArgs,
    expectedDuration: sampleOutputDur,
    onProgress: () => undefined,
    onProcessSpawned: () => undefined,
    isCancelled: () => false,
  });

  // Encode visually pristine reference clip matching the same canvas & speed for crisp before/after slider
  const refEdl: EditDecisionList = {
    ...sampleEdl,
    overlay: { ...sampleEdl.overlay, enabled: false },
    subtitle: { ...sampleEdl.subtitle, enabled: false },
  };
  const refGraph = buildFilterGraph({
    inputPath,
    edl: refEdl,
    metadata,
    plan: samplePlan,
    includeAudioStream: false,
  });
  const refArgs = [...refGraph.inputArgs];
  if (refGraph.filterComplex) refArgs.push('-filter_complex', refGraph.filterComplex);
  if (refGraph.videoMap) refArgs.push('-map', refGraph.videoMap);
  refArgs.push(
    '-c:v',
    'libx264',
    '-preset',
    'ultrafast',
    '-crf',
    '14',
    '-pix_fmt',
    'yuv420p',
    '-an',
    '-movflags',
    '+faststart',
    originalPath
  );

  await executeFfmpegPass({
    args: refArgs,
    expectedDuration: sampleOutputDur,
    onProgress: () => undefined,
    onProcessSpawned: () => undefined,
    isCancelled: () => false,
  });

  const encStat = await fs.stat(encodedPath);
  const projectedFullSizeBytes = Math.round(
    (encStat.size / Math.max(0.2, sampleOutputDur)) * fullPlan.outputDuration
  );

  return {
    encodedPath,
    originalPath,
    sampleStart,
    sampleDuration: Number(sampleOutputDur.toFixed(2)),
    sampleSizeBytes: encStat.size,
    projectedFullSizeBytes,
    outputWidth: fullPlan.outputWidth,
    outputHeight: fullPlan.outputHeight,
  };
}

/**
 * Runs full multi-track Premiere Sequence conversion (V1/V2/V3 + A1/A2 + C1)
 * across all export formats, 2-pass target size, GPU CRF, and optional sub-window slicing.
 */
/**
 * Rebases subtitle cues that overlap [start, end) onto a 0-based export timeline.
 */
export function shiftCuesToWindow(
  cues: SubtitleCue[],
  start: number,
  end: number
): SubtitleCue[] {
  const duration = Math.max(0, end - start);
  return cues
    .filter((c) => c.end > start + 0.05 && c.start < end - 0.05)
    .map((c, idx) => ({
      id: `seqc-${idx}`,
      start: Number(Math.max(0, c.start - start).toFixed(3)),
      end: Number(Math.min(duration, c.end - start).toFixed(3)),
      text: c.text,
    }))
    .filter((c) => c.end > c.start);
}

/**
 * Renders a multi-track sequence window to any export format. Handles caption burn-in or
 * soft (embedded) caption tracks, marker chapters, metadata tags/stripping, and delegates
 * video encoding (CPU/GPU, CRF / CBR / VBR / target size, ProRes) to runVideoEncodeStage.
 */
export async function runSequenceConversion(opts: {
  payload: SequenceExportPayload;
  mediaMap: Map<string, MediaSourceEntry>;
  outputPath: string;
  passLogPrefix: string;
  plan: BitratePlan;
  subtitleCues?: SubtitleCue[] | null;
  overrideWindow?: { start: number; end: number };
  onProgress: RunConversionOptions['onProgress'];
  onProcessSpawned: (proc: ChildProcess) => void;
  isCancelled: () => boolean;
}): Promise<RunConversionResult> {
  const { payload, mediaMap, outputPath, passLogPrefix, plan } = opts;
  const format = payload.settings.output.format;
  const adv = resolveAdvancedSettings(payload.settings.output.advanced);
  const graphPixFmt = graphPixelFormatFor(format, adv);
  const tempFiles: string[] = [];
  const notes: string[] = [];

  try {
    const previewWin = compileSequenceFilterGraph({
      payload,
      mediaMap,
      plan,
      includeAudioStream: false,
      overrideWindow: opts.overrideWindow,
    });
    const seqStart = previewWin.sequenceStart;
    const seqEnd = previewWin.sequenceEnd;
    const expectedDuration = previewWin.sequenceDuration;

    // Captions inside the export window, rebased to t=0
    const windowCues =
      payload.settings.subtitleEnabled && opts.subtitleCues && opts.subtitleCues.length > 0
        ? shiftCuesToWindow(opts.subtitleCues, seqStart, seqEnd)
        : [];
    const subtitleCodec = getEmbeddedSubtitleCodec(format);
    let assPath: string | null = null;
    let srtInputPath: string | null = null;

    if (windowCues.length > 0 && !isAudioOnlyFormat(format)) {
      const burnIn =
        adv.captionsMode === 'burn_in' || (adv.captionsMode === 'embedded' && !subtitleCodec);
      if (burnIn) {
        assPath = `${passLogPrefix}_seq_captions.ass`;
        await fs.writeFile(
          assPath,
          cuesToAss(windowCues, payload.settings.subtitleStyle, plan.outputWidth, plan.outputHeight),
          'utf8'
        );
        tempFiles.push(assPath);
        notes.push(`${windowCues.length} captions burned in`);
      } else if (adv.captionsMode === 'embedded' && subtitleCodec) {
        srtInputPath = `${passLogPrefix}_seq_captions.srt`;
        await fs.writeFile(srtInputPath, cuesToSrt(windowCues), 'utf8');
        tempFiles.push(srtInputPath);
        notes.push(`${windowCues.length} captions embedded (${subtitleCodec})`);
      }
    }

    // Sequence markers -> chapters
    let chaptersPath: string | null = null;
    if (adv.chapters && supportsChapters(format)) {
      const chapterText = buildChapterMetadata(payload.markers, { start: seqStart, end: seqEnd });
      if (chapterText) {
        chaptersPath = `${passLogPrefix}_chapters.txt`;
        await fs.writeFile(chaptersPath, chapterText, 'utf8');
        tempFiles.push(chaptersPath);
        const count = (chapterText.match(/\[CHAPTER\]/g) ?? []).length;
        notes.push(`${count} chapters`);
      }
    }

    const buildRunArgs = (mode: 'analysis' | 'final', includeAudio: boolean): EncodeRunArgs => {
      const compiled = compileSequenceFilterGraph({
        payload,
        mediaMap,
        plan,
        includeAudioStream: includeAudio,
        subtitleAssPath: assPath,
        overrideWindow: opts.overrideWindow,
        outputPixFmt: graphPixFmt,
      });
      const inputArgs = [...compiled.inputArgs];
      const outputArgs: string[] = [];
      let nextInput = compiled.inputCount;
      let srtIdx: number | null = null;
      let chapterIdx: number | null = null;

      if (mode === 'final') {
        if (srtInputPath && subtitleCodec) {
          inputArgs.push('-i', srtInputPath);
          srtIdx = nextInput++;
        }
        if (chaptersPath) {
          inputArgs.push('-f', 'ffmetadata', '-i', chaptersPath);
          chapterIdx = nextInput++;
        }
      }

      inputArgs.push('-filter_complex', compiled.filterComplex);
      if (compiled.videoMap) inputArgs.push('-map', compiled.videoMap);
      const hasAudio = includeAudio && compiled.hasAnyAudio && Boolean(compiled.audioMap);
      if (hasAudio && compiled.audioMap) inputArgs.push('-map', compiled.audioMap);

      if (mode === 'final') {
        if (srtIdx !== null && subtitleCodec) {
          outputArgs.push('-map', `${srtIdx}:s`, '-c:s', subtitleCodec, '-metadata:s:s:0', 'language=und');
        }
        outputArgs.push(...buildMetadataArgs(adv, chapterIdx));
      }
      return { inputArgs, outputArgs, hasAudio };
    };

    // 1. Audio-only export (MP3 / M4A / Opus / WAV / FLAC)
    if (isAudioOnlyFormat(format)) {
      const run = buildRunArgs('final', true);
      if (!run.hasAudio) throw new Error('Sequence has no active audio clips to export.');
      const audioArgs = buildAudioEncodeArgs(format, plan.audioBitrateKbps, adv);
      const codecName = audioArgs[audioArgs.indexOf('-c:a') + 1] ?? format;

      await executeFfmpegPass({
        args: [...run.inputArgs, '-vn', ...audioArgs, ...buildContainerArgs(format), ...run.outputArgs, outputPath],
        expectedDuration,
        onProgress: (pct, speed, eta) =>
          opts.onProgress({
            pass: 1,
            totalPasses: 1,
            percent: Number(pct.toFixed(1)),
            speed,
            etaSeconds: eta,
            message: `Exporting sequence audio (${format.toUpperCase()})...`,
            encoderUsed: codecName,
          }),
        onProcessSpawned: opts.onProcessSpawned,
        isCancelled: opts.isCancelled,
      });
      const st = await fs.stat(outputPath);
      return { outputSizeBytes: st.size, adjustedRetry: false, encoderUsed: codecName, notes };
    }

    // 2. GIF export (palettegen + paletteuse)
    if (format === 'gif') {
      const gifFps = payload.settings.effects.fps ?? 12;
      const palettePath = `${passLogPrefix}_seq_pal.png`;
      tempFiles.push(palettePath);
      const baseComp = compileSequenceFilterGraph({
        payload,
        mediaMap,
        plan,
        includeAudioStream: false,
        subtitleAssPath: assPath,
        overrideWindow: opts.overrideWindow,
      });

      await executeFfmpegPass({
        args: [
          ...baseComp.inputArgs,
          '-filter_complex',
          `${baseComp.filterComplex};[vout]fps=${gifFps},palettegen=stats_mode=diff[pal]`,
          '-map',
          '[pal]',
          '-frames:v',
          '1',
          palettePath,
        ],
        expectedDuration,
        onProgress: (pct, speed, eta) =>
          opts.onProgress({
            pass: 1,
            totalPasses: 2,
            percent: Number((pct * 0.45).toFixed(1)),
            speed,
            etaSeconds: eta,
            message: 'GIF Pass 1/2: Generating palette...',
            encoderUsed: 'gif-palette',
          }),
        onProcessSpawned: opts.onProcessSpawned,
        isCancelled: opts.isCancelled,
      });

      const palInputIdx = baseComp.inputCount;
      await executeFfmpegPass({
        args: [
          ...baseComp.inputArgs,
          '-i',
          palettePath,
          '-filter_complex',
          `${baseComp.filterComplex};[vout]fps=${gifFps}[vgif];[vgif][${palInputIdx}:v]paletteuse=dither=bayer:bayer_scale=5[gifout]`,
          '-map',
          '[gifout]',
          '-loop',
          '0',
          outputPath,
        ],
        expectedDuration,
        onProgress: (pct, speed, eta) =>
          opts.onProgress({
            pass: 2,
            totalPasses: 2,
            percent: Number((45 + pct * 0.55).toFixed(1)),
            speed,
            etaSeconds: eta,
            message: 'GIF Pass 2/2: Rendering animated GIF...',
            encoderUsed: 'gif-palette',
          }),
        onProcessSpawned: opts.onProcessSpawned,
        isCancelled: opts.isCancelled,
      });

      const st = await fs.stat(outputPath);
      return { outputSizeBytes: st.size, adjustedRetry: false, encoderUsed: 'gif-palette', notes };
    }

    // 3. Animated WebP export
    if (isAnimatedImageFormat(format) && format === 'webp') {
      const webpFps = payload.settings.effects.fps ?? 15;
      const baseComp = compileSequenceFilterGraph({
        payload,
        mediaMap,
        plan,
        includeAudioStream: false,
        subtitleAssPath: assPath,
        overrideWindow: opts.overrideWindow,
      });
      await executeFfmpegPass({
        args: [
          ...baseComp.inputArgs,
          '-filter_complex',
          `${baseComp.filterComplex};[vout]fps=${webpFps}[vwebp]`,
          '-map',
          '[vwebp]',
          '-vcodec',
          'libwebp',
          '-lossless',
          '0',
          '-q:v',
          '75',
          '-loop',
          '0',
          '-an',
          outputPath,
        ],
        expectedDuration,
        onProgress: (pct, speed, eta) =>
          opts.onProgress({
            pass: 1,
            totalPasses: 1,
            percent: Number(pct.toFixed(1)),
            speed,
            etaSeconds: eta,
            message: 'Rendering animated WebP...',
            encoderUsed: 'libwebp',
          }),
        onProcessSpawned: opts.onProcessSpawned,
        isCancelled: opts.isCancelled,
      });
      const st = await fs.stat(outputPath);
      return { outputSizeBytes: st.size, adjustedRetry: false, encoderUsed: 'libwebp', notes };
    }

    // 4. Video export (MP4 H.264 / HEVC / AV1 / WebM VP9 / ProRes MOV)
    if (!isVideoCodecFormat(format)) {
      throw new Error(`Unsupported export format: ${format}`);
    }

    const result = await runVideoEncodeStage({
      format,
      plan,
      adv,
      useGpu: payload.settings.output.useGpu,
      fps: resolveSequenceFrameRate(payload, mediaMap).value,
      buildRunArgs: (mode) => buildRunArgs(mode, mode === 'final' && plan.includeAudio),
      outputPath,
      passLogPrefix,
      expectedDuration,
      strictTargetBytes:
        payload.settings.output.strictMaxSize !== false && payload.settings.output.targetSizeBytes
          ? payload.settings.output.targetSizeBytes
          : null,
      messages: {
        analyze: 'Pass 1/2: Analyzing multi-track sequence...',
        encode: (encoder, label) => `Rendering sequence ${label} (${encoder})...`,
        adjust: 'Adjusting bitrate to stay strictly within target size...',
      },
      onProgress: opts.onProgress,
      onProcessSpawned: opts.onProcessSpawned,
      isCancelled: opts.isCancelled,
    });
    return { ...result, notes };
  } finally {
    await cleanupPassLogs(passLogPrefix);
    for (const f of tempFiles) await safeUnlink(f);
  }
}

/**
 * Generates a fast 3-second before/after comparison sample for a multi-track Premiere Sequence.
 */
export async function generateSequenceComparisonSample(params: {
  payload: SequenceExportPayload;
  mediaMap: Map<string, MediaSourceEntry>;
  primaryMeta: VideoMetadata;
  jobDir: string;
  subtitleCues?: SubtitleCue[] | null;
  sampleStartOffset?: number;
}): Promise<{
  encodedPath: string;
  originalPath: string;
  sampleStart: number;
  sampleDuration: number;
  sampleSizeBytes: number;
  projectedFullSizeBytes: number;
  outputWidth: number;
  outputHeight: number;
}> {
  const { payload, mediaMap, primaryMeta, jobDir } = params;
  const fullPlan = calculateSequenceBitratePlan(payload, primaryMeta);
  if (!fullPlan.feasible) {
    throw new Error(fullPlan.errorReason ?? 'Sequence export settings are invalid for preview.');
  }
  if (isAudioOnlyFormat(payload.settings.output.format)) {
    throw new Error('Visual preview is not available for audio-only export format.');
  }

  const win = computeSequenceWindow(payload);
  const sampleDur = Math.min(3.0, Math.max(0.25, win.duration));
  const maxOffset = Math.max(0, win.duration - sampleDur);
  const chosenOffset =
    params.sampleStartOffset !== undefined
      ? Math.max(0, Math.min(maxOffset, params.sampleStartOffset))
      : maxOffset * 0.25;
  const sampleStart = Number((win.start + chosenOffset).toFixed(3));
  const sampleEnd = Number((sampleStart + sampleDur).toFixed(3));

  const previewDir = path.join(jobDir, 'compare_sample');
  await fs.mkdir(previewDir, { recursive: true });

  const encodedPath = path.join(previewDir, 'sample_encoded.mp4');
  const originalPath = path.join(previewDir, 'sample_original.mp4');
  let sampleAssPath: string | null = null;

  try {
    if (
      payload.settings.subtitleEnabled &&
      params.subtitleCues &&
      params.subtitleCues.length > 0
    ) {
      const shiftedCues: SubtitleCue[] = params.subtitleCues
        .filter((c) => c.end > sampleStart + 0.05 && c.start < sampleEnd - 0.05)
        .map((c, idx) => ({
          id: `smp-${idx}`,
          start: Number(Math.max(0, c.start - sampleStart).toFixed(3)),
          end: Number(Math.min(sampleDur, c.end - sampleStart).toFixed(3)),
          text: c.text,
        }));
      if (shiftedCues.length > 0) {
        sampleAssPath = path.join(previewDir, 'seq_sample_captions.ass');
        await fs.writeFile(
          sampleAssPath,
          cuesToAss(
            shiftedCues,
            payload.settings.subtitleStyle,
            fullPlan.outputWidth,
            fullPlan.outputHeight
          ),
          'utf8'
        );
      }
    }

    const samplePayload: SequenceExportPayload = {
      ...payload,
      settings: {
        ...payload.settings,
        effects: { ...payload.settings.effects, fadeIn: 0, fadeOut: 0 },
        output: {
          ...payload.settings.output,
          format: 'mp4',
          split: { ...payload.settings.output.split, enabled: false },
        },
      },
    };

    const sampleGraph = compileSequenceFilterGraph({
      payload: samplePayload,
      mediaMap,
      plan: fullPlan,
      includeAudioStream: fullPlan.includeAudio,
      subtitleAssPath: sampleAssPath,
      overrideWindow: { start: sampleStart, end: sampleEnd },
    });

    const encodedArgs = [
      ...sampleGraph.inputArgs,
      '-filter_complex',
      sampleGraph.filterComplex,
    ];
    if (sampleGraph.videoMap) encodedArgs.push('-map', sampleGraph.videoMap);
    if (fullPlan.includeAudio && sampleGraph.audioMap) {
      encodedArgs.push('-map', sampleGraph.audioMap);
    }

    encodedArgs.push('-c:v', 'libx264', '-preset', 'veryfast');
    if (fullPlan.videoBitrateKbps) {
      encodedArgs.push(
        '-b:v',
        `${fullPlan.videoBitrateKbps}k`,
        '-maxrate',
        `${Math.round(fullPlan.videoBitrateKbps * 1.15)}k`,
        '-bufsize',
        `${Math.round(fullPlan.videoBitrateKbps * 2)}k`
      );
    } else {
      encodedArgs.push('-crf', String(fullPlan.crf ?? 23));
    }
    encodedArgs.push('-pix_fmt', 'yuv420p', '-movflags', '+faststart');
    if (fullPlan.includeAudio && sampleGraph.audioMap) {
      encodedArgs.push('-c:a', 'aac', '-b:a', `${fullPlan.audioBitrateKbps}k`, '-ac', '2');
    } else {
      encodedArgs.push('-an');
    }
    encodedArgs.push(encodedPath);

    await executeFfmpegPass({
      args: encodedArgs,
      expectedDuration: sampleDur,
      onProgress: () => undefined,
      onProcessSpawned: () => undefined,
      isCancelled: () => false,
    });

    // High-quality reference render of the same sequence window for side-by-side comparison
    const refPayload: SequenceExportPayload = {
      ...samplePayload,
      clips: samplePayload.clips.filter((c) => c.kind !== 'text'),
      settings: {
        ...samplePayload.settings,
        subtitleEnabled: false,
      },
    };
    const refGraph = compileSequenceFilterGraph({
      payload: refPayload,
      mediaMap,
      plan: fullPlan,
      includeAudioStream: false,
      overrideWindow: { start: sampleStart, end: sampleEnd },
    });
    const refArgs = [
      ...refGraph.inputArgs,
      '-filter_complex',
      refGraph.filterComplex,
    ];
    if (refGraph.videoMap) refArgs.push('-map', refGraph.videoMap);
    refArgs.push(
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
      '-crf',
      '14',
      '-pix_fmt',
      'yuv420p',
      '-an',
      '-movflags',
      '+faststart',
      originalPath
    );

    await executeFfmpegPass({
      args: refArgs,
      expectedDuration: sampleDur,
      onProgress: () => undefined,
      onProcessSpawned: () => undefined,
      isCancelled: () => false,
    });

    const encStat = await fs.stat(encodedPath);
    const projectedFullSizeBytes = Math.round(
      (encStat.size / Math.max(0.2, sampleDur)) * fullPlan.outputDuration
    );

    return {
      encodedPath,
      originalPath,
      sampleStart,
      sampleDuration: Number(sampleDur.toFixed(2)),
      sampleSizeBytes: encStat.size,
      projectedFullSizeBytes,
      outputWidth: fullPlan.outputWidth,
      outputHeight: fullPlan.outputHeight,
    };
  } finally {
    if (sampleAssPath) await safeUnlink(sampleAssPath);
  }
}

/**
 * Generates a lightweight browser-compatible H.264/AAC MP4 preview proxy
 * for formats that browsers cannot natively play (e.g., MKV, AVI, HEVC).
 */
export async function generateBrowserPreviewProxy(
  inputPath: string,
  previewPath: string
): Promise<void> {
  const ffmpegPath = getFfmpegPath();
  await new Promise<void>((resolve, reject) => {
    const proc = spawn(
      ffmpegPath,
      [
        '-y',
        '-i',
        inputPath,
        '-vf',
        'scale=640:-2,setsar=1',
        '-c:v',
        'libx264',
        '-preset',
        'ultrafast',
        '-crf',
        '28',
        '-pix_fmt',
        'yuv420p',
        '-c:a',
        'aac',
        '-b:a',
        '96k',
        '-movflags',
        '+faststart',
        previewPath,
      ],
      { windowsHide: true }
    );

    let errTail = '';
    proc.stderr.on('data', (chunk: Buffer) => {
      errTail = (errTail + chunk.toString('utf8')).slice(-2000);
    });
    proc.on('error', (err) => reject(err));
    proc.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`Gagal membuat preview proxy (${code}): ${errTail}`));
    });
  });
}
