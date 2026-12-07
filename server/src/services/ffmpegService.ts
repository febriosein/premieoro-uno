import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import type {
  BitratePlan,
  ConversionRequest,
  EditDecisionList,
  ExportFormat,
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
import { getFfmpegPath } from './ffmpegPaths.js';
import { buildFilterGraph, escapeFfmpegFilterPath } from './filterGraphBuilder.js';
import {
  calculateSequenceBitratePlan,
  compileSequenceFilterGraph,
  computeSequenceWindow,
  type MediaSourceEntry,
} from './sequenceCompiler.js';
import { cuesToAss, remapCuesForEdl } from './subtitleUtils.js';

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
}

export function getExtensionForFormat(format: ExportFormat): string {
  switch (format) {
    case 'hevc':
    case 'mp4':
      return '.mp4';
    case 'webm':
      return '.webm';
    case 'gif':
      return '.gif';
    case 'webp':
      return '.webp';
    case 'mp3':
      return '.mp3';
    case 'm4a':
      return '.m4a';
    case 'opus':
      return '.opus';
  }
}

function parseSpeedMultiplier(speedStr: string | null): number | null {
  if (!speedStr) return null;
  const cleaned = speedStr.replace(/x$/i, '').trim();
  const num = Number(cleaned);
  return Number.isFinite(num) && num > 0 ? num : null;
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
    const proc = spawn(ffmpegPath, [...options.args, '-progress', 'pipe:1', '-nostats'], {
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
      reject(new Error(`Gagal menjalankan FFmpeg: ${err.message}`));
    });

    proc.on('close', (code) => {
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

function buildGpuCrfArgs(
  format: 'mp4' | 'hevc',
  crf: number
): { encoder: string; args: string[] } | null {
  const hw = getCachedHardwareEncoderInfo();
  if (!hw.available) return null;

  if (format === 'mp4') {
    if (hw.h264Encoder === 'h264_nvenc') {
      return {
        encoder: 'h264_nvenc',
        args: ['-c:v', 'h264_nvenc', '-preset', 'p4', '-rc', 'vbr', '-cq', String(crf), '-b:v', '0'],
      };
    }
    if (hw.h264Encoder === 'h264_amf') {
      return {
        encoder: 'h264_amf',
        args: ['-c:v', 'h264_amf', '-rc', 'cqp', '-qp_i', String(crf), '-qp_p', String(crf)],
      };
    }
    if (hw.h264Encoder === 'h264_qsv') {
      return {
        encoder: 'h264_qsv',
        args: ['-c:v', 'h264_qsv', '-global_quality', String(crf)],
      };
    }
  } else if (format === 'hevc' && hw.hevcEncoder) {
    if (hw.hevcEncoder === 'hevc_nvenc') {
      return {
        encoder: 'hevc_nvenc',
        args: [
          '-c:v',
          'hevc_nvenc',
          '-preset',
          'p4',
          '-rc',
          'vbr',
          '-cq',
          String(crf),
          '-b:v',
          '0',
          '-tag:v',
          'hvc1',
        ],
      };
    }
    if (hw.hevcEncoder === 'hevc_amf') {
      return {
        encoder: 'hevc_amf',
        args: [
          '-c:v',
          'hevc_amf',
          '-rc',
          'cqp',
          '-qp_i',
          String(crf),
          '-qp_p',
          String(crf),
          '-tag:v',
          'hvc1',
        ],
      };
    }
    if (hw.hevcEncoder === 'hevc_qsv') {
      return {
        encoder: 'hevc_qsv',
        args: ['-c:v', 'hevc_qsv', '-global_quality', String(crf), '-tag:v', 'hvc1'],
      };
    }
  }
  return null;
}

function buildAudioEncodeArgs(format: ExportFormat, bitrateKbps: number): string[] {
  if (format === 'webm' || format === 'opus') {
    return ['-c:a', 'libopus', '-b:a', `${bitrateKbps}k`, '-ac', '2'];
  }
  if (format === 'mp3') {
    return ['-c:a', 'libmp3lame', '-b:a', `${bitrateKbps}k`, '-ac', '2'];
  }
  return ['-c:a', 'aac', '-b:a', `${bitrateKbps}k`, '-ac', '2'];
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
      args.push('-vn', ...buildAudioEncodeArgs(format, plan.audioBitrateKbps));
      if (format === 'm4a') {
        args.push('-movflags', '+faststart');
      }
      args.push(outputPath);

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

    // Video exports: mp4 (H.264), hevc (H.265), webm (VP9)
    const videoFormat = format as 'mp4' | 'hevc' | 'webm';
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

    const audioArgs = plan.includeAudio
      ? buildAudioEncodeArgs(videoFormat, plan.audioBitrateKbps)
      : ['-an'];

    // 4. Single-pass CRF mode (with optional GPU acceleration)
    if (!plan.twoPass) {
      const crf = plan.crf ?? 23;
      let encoderUsed =
        videoFormat === 'hevc' ? 'libx265' : videoFormat === 'webm' ? 'libvpx-vp9' : 'libx264';
      let videoCodecArgs: string[];

      const gpuAttempt =
        edl.output.useGpu && (videoFormat === 'mp4' || videoFormat === 'hevc')
          ? buildGpuCrfArgs(videoFormat, crf)
          : null;

      if (gpuAttempt) {
        encoderUsed = gpuAttempt.encoder;
        videoCodecArgs = gpuAttempt.args;
      } else if (videoFormat === 'hevc') {
        videoCodecArgs = ['-c:v', 'libx265', '-preset', 'medium', '-crf', String(crf), '-tag:v', 'hvc1'];
      } else if (videoFormat === 'webm') {
        videoCodecArgs = [
          '-c:v',
          'libvpx-vp9',
          '-crf',
          String(crf),
          '-b:v',
          '0',
          '-deadline',
          'good',
          '-cpu-used',
          '4',
        ];
      } else {
        videoCodecArgs = ['-c:v', 'libx264', '-preset', 'medium', '-crf', String(crf)];
      }

      const args = [
        ...assembleMappedArgs(plan.includeAudio),
        ...videoCodecArgs,
        '-pix_fmt',
        'yuv420p',
        ...(videoFormat !== 'webm' ? ['-movflags', '+faststart'] : []),
        ...audioArgs,
        outputPath,
      ];

      const offsetPct = vidstabTrfPath ? 25 : 0;
      const scalePct = vidstabTrfPath ? 0.75 : 1;

      await executeFfmpegPass({
        args,
        expectedDuration,
        onProgress: (pct, speed, eta) => {
          opts.onProgress({
            pass: vidstabTrfPath ? 2 : 1,
            totalPasses: vidstabTrfPath ? 2 : 1,
            percent: Number((offsetPct + pct * scalePct).toFixed(1)),
            speed,
            etaSeconds: eta,
            message: `Mengonversi ke ${videoFormat.toUpperCase()} (${encoderUsed})...`,
            encoderUsed,
          });
        },
        onProcessSpawned: opts.onProcessSpawned,
        isCancelled: opts.isCancelled,
      });

      const stat = await fs.stat(outputPath);
      return { outputSizeBytes: stat.size, adjustedRetry: false, encoderUsed };
    }

    // 5. Two-pass Target-Size mode (exact bitrate accuracy)
    const videoBitrateKbps = plan.videoBitrateKbps ?? 500;
    const encoderUsed =
      videoFormat === 'hevc' ? 'libx265' : videoFormat === 'webm' ? 'libvpx-vp9' : 'libx264';
    const x265StatsPath = `${passLogPrefix}_x265.log`;

    const buildTwoPassVideoArgs = (passNum: 1 | 2, bitrateKbps: number): string[] => {
      if (videoFormat === 'hevc') {
        const escapedStats = x265StatsPath.replace(/\\/g, '/').replace(/:/g, '\\:');
        return [
          '-c:v',
          'libx265',
          '-preset',
          'medium',
          '-b:v',
          `${bitrateKbps}k`,
          '-x265-params',
          `pass=${passNum}:stats=${escapedStats}`,
          '-tag:v',
          'hvc1',
        ];
      }
      if (videoFormat === 'webm') {
        return [
          '-c:v',
          'libvpx-vp9',
          '-b:v',
          `${bitrateKbps}k`,
          '-pass',
          String(passNum),
          '-passlogfile',
          passLogPrefix,
          '-deadline',
          'good',
          '-cpu-used',
          passNum === 1 ? '5' : '3',
        ];
      }
      return [
        '-c:v',
        'libx264',
        '-preset',
        'medium',
        '-b:v',
        `${bitrateKbps}k`,
        '-pass',
        String(passNum),
        '-passlogfile',
        passLogPrefix,
      ];
    };

    const stabOffset = vidstabTrfPath ? 20 : 0;
    const passWeight = vidstabTrfPath ? 40 : 50;

    // Pass 1
    const pass1Args = [
      ...assembleMappedArgs(false),
      ...buildTwoPassVideoArgs(1, videoBitrateKbps),
      '-pix_fmt',
      'yuv420p',
      '-an',
      '-f',
      'null',
      nullTarget,
    ];

    await executeFfmpegPass({
      args: pass1Args,
      expectedDuration,
      onProgress: (pct, speed, eta) => {
        const overall = Math.min(stabOffset + passWeight - 0.5, stabOffset + (pct / 100) * passWeight);
        opts.onProgress({
          pass: 1,
          totalPasses: 2,
          percent: Number(overall.toFixed(1)),
          speed,
          etaSeconds: eta,
          message: 'Pass 1/2: Menganalisis kompleksitas video...',
          encoderUsed,
        });
      },
      onProcessSpawned: opts.onProcessSpawned,
      isCancelled: opts.isCancelled,
    });

    if (opts.isCancelled()) {
      throw new Error('Konversi dibatalkan oleh pengguna.');
    }

    const runPass2 = async (bitrateKbps: number, passMsg: string) => {
      const pass2Args = [
        ...assembleMappedArgs(plan.includeAudio),
        ...buildTwoPassVideoArgs(2, bitrateKbps),
        '-pix_fmt',
        'yuv420p',
        ...(videoFormat !== 'webm' ? ['-movflags', '+faststart'] : []),
        ...audioArgs,
        outputPath,
      ];

      await executeFfmpegPass({
        args: pass2Args,
        expectedDuration,
        onProgress: (pct, speed, eta) => {
          const base = stabOffset + passWeight;
          const overall = Math.min(99.5, base + (pct / 100) * (100 - base));
          opts.onProgress({
            pass: 2,
            totalPasses: 2,
            percent: Number(overall.toFixed(1)),
            speed,
            etaSeconds: eta,
            message: passMsg,
            encoderUsed,
          });
        },
        onProcessSpawned: opts.onProcessSpawned,
        isCancelled: opts.isCancelled,
      });
    };

    await runPass2(videoBitrateKbps, `Pass 2/2: Mengemas ${videoFormat.toUpperCase()} sesuai target ukuran...`);

    let stat = await fs.stat(outputPath);
    let adjustedRetry = false;

    if (
      edl.output.strictMaxSize !== false &&
      edl.output.targetSizeBytes &&
      stat.size > edl.output.targetSizeBytes
    ) {
      const ratio = (edl.output.targetSizeBytes * 0.94) / stat.size;
      const adjustedVideoKbps = Math.max(25, Math.floor(videoBitrateKbps * ratio));
      if (adjustedVideoKbps < videoBitrateKbps) {
        adjustedRetry = true;
        await runPass2(
          adjustedVideoKbps,
          'Menyesuaikan bitrate agar ukuran tidak melebihi batas target...'
        );
        stat = await fs.stat(outputPath);
      }
    }

    return { outputSizeBytes: stat.size, adjustedRetry, encoderUsed };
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
  const nullTarget = process.platform === 'win32' ? 'NUL' : '/dev/null';
  let generatedAssPath: string | null = null;
  let palettePath: string | null = null;

  try {
    // Prepare C1 caption burn-in .ass aligned to sequence window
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

    if (
      payload.settings.subtitleEnabled &&
      !isAudioOnlyFormat(format) &&
      opts.subtitleCues &&
      opts.subtitleCues.length > 0
    ) {
      const shiftedCues: SubtitleCue[] = opts.subtitleCues
        .filter((c) => c.end > seqStart + 0.05 && c.start < seqEnd - 0.05)
        .map((c, idx) => ({
          id: `seqc-${idx}`,
          start: Number(Math.max(0, c.start - seqStart).toFixed(3)),
          end: Number(Math.min(expectedDuration, c.end - seqStart).toFixed(3)),
          text: c.text,
        }));

      if (shiftedCues.length > 0) {
        generatedAssPath = `${passLogPrefix}_seq_captions.ass`;
        await fs.writeFile(
          generatedAssPath,
          cuesToAss(
            shiftedCues,
            payload.settings.subtitleStyle,
            plan.outputWidth,
            plan.outputHeight
          ),
          'utf8'
        );
      }
    }

    const buildMapped = (includeAudio: boolean) => {
      const compiled = compileSequenceFilterGraph({
        payload,
        mediaMap,
        plan,
        includeAudioStream: includeAudio,
        subtitleAssPath: generatedAssPath,
        overrideWindow: opts.overrideWindow,
      });
      const args = [...compiled.inputArgs, '-filter_complex', compiled.filterComplex];
      if (compiled.videoMap) args.push('-map', compiled.videoMap);
      if (includeAudio && compiled.audioMap) args.push('-map', compiled.audioMap);
      return { args, hasAudio: compiled.hasAnyAudio };
    };

    // 1. Audio-only export
    if (isAudioOnlyFormat(format)) {
      const { args, hasAudio } = buildMapped(true);
      if (!hasAudio) throw new Error('Sequence has no active audio clips to export.');
      args.push('-vn', ...buildAudioEncodeArgs(format, plan.audioBitrateKbps));
      if (format === 'm4a') args.push('-movflags', '+faststart');
      args.push(outputPath);

      await executeFfmpegPass({
        args,
        expectedDuration,
        onProgress: (pct, speed, eta) =>
          opts.onProgress({
            pass: 1,
            totalPasses: 1,
            percent: Number(pct.toFixed(1)),
            speed,
            etaSeconds: eta,
            message: `Exporting sequence audio (${format.toUpperCase()})...`,
            encoderUsed: format,
          }),
        onProcessSpawned: opts.onProcessSpawned,
        isCancelled: opts.isCancelled,
      });
      const st = await fs.stat(outputPath);
      return { outputSizeBytes: st.size, adjustedRetry: false, encoderUsed: format };
    }

    // 2. GIF export
    if (format === 'gif') {
      const gifFps = payload.settings.effects.fps ?? 12;
      palettePath = `${passLogPrefix}_seq_pal.png`;
      const baseComp = compileSequenceFilterGraph({
        payload,
        mediaMap,
        plan,
        includeAudioStream: false,
        subtitleAssPath: generatedAssPath,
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

      const palInputIdx = baseComp.inputArgs.filter((a) => a === '-i').length;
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
      return { outputSizeBytes: st.size, adjustedRetry: false, encoderUsed: 'gif-palette' };
    }

    // 3. WebP export
    if (isAnimatedImageFormat(format) && format === 'webp') {
      const webpFps = payload.settings.effects.fps ?? 15;
      const baseComp = compileSequenceFilterGraph({
        payload,
        mediaMap,
        plan,
        includeAudioStream: false,
        subtitleAssPath: generatedAssPath,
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
      return { outputSizeBytes: st.size, adjustedRetry: false, encoderUsed: 'libwebp' };
    }

    // 4. Video export (mp4 / hevc / webm)
    const videoFormat = format as 'mp4' | 'hevc' | 'webm';
    const mappedFull = buildMapped(plan.includeAudio);
    const audioArgs = mappedFull.hasAudio
      ? buildAudioEncodeArgs(videoFormat, plan.audioBitrateKbps)
      : ['-an'];

    if (!plan.twoPass) {
      const crf = plan.crf ?? 23;
      let encoderUsed =
        videoFormat === 'hevc' ? 'libx265' : videoFormat === 'webm' ? 'libvpx-vp9' : 'libx264';
      let videoCodecArgs: string[];

      const gpuAttempt =
        payload.settings.output.useGpu && (videoFormat === 'mp4' || videoFormat === 'hevc')
          ? buildGpuCrfArgs(videoFormat, crf)
          : null;

      if (gpuAttempt) {
        encoderUsed = gpuAttempt.encoder;
        videoCodecArgs = gpuAttempt.args;
      } else if (videoFormat === 'hevc') {
        videoCodecArgs = ['-c:v', 'libx265', '-preset', 'medium', '-crf', String(crf), '-tag:v', 'hvc1'];
      } else if (videoFormat === 'webm') {
        videoCodecArgs = ['-c:v', 'libvpx-vp9', '-crf', String(crf), '-b:v', '0', '-deadline', 'good', '-cpu-used', '4'];
      } else {
        videoCodecArgs = ['-c:v', 'libx264', '-preset', 'medium', '-crf', String(crf)];
      }

      await executeFfmpegPass({
        args: [
          ...mappedFull.args,
          ...videoCodecArgs,
          '-pix_fmt',
          'yuv420p',
          ...(videoFormat !== 'webm' ? ['-movflags', '+faststart'] : []),
          ...audioArgs,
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
            message: `Rendering Sequence (${encoderUsed})...`,
            encoderUsed,
          }),
        onProcessSpawned: opts.onProcessSpawned,
        isCancelled: opts.isCancelled,
      });

      const st = await fs.stat(outputPath);
      return { outputSizeBytes: st.size, adjustedRetry: false, encoderUsed };
    }

    // 5. Two-Pass Target Size Sequence Export
    const videoBitrateKbps = plan.videoBitrateKbps ?? 500;
    const encoderUsed =
      videoFormat === 'hevc' ? 'libx265' : videoFormat === 'webm' ? 'libvpx-vp9' : 'libx264';
    const x265StatsPath = `${passLogPrefix}_seq_x265.log`;

    const buildTwoPassArgs = (passNum: 1 | 2, br: number): string[] => {
      if (videoFormat === 'hevc') {
        const esc = x265StatsPath.replace(/\\/g, '/').replace(/:/g, '\\:');
        return ['-c:v', 'libx265', '-preset', 'medium', '-b:v', `${br}k`, '-x265-params', `pass=${passNum}:stats=${esc}`, '-tag:v', 'hvc1'];
      }
      if (videoFormat === 'webm') {
        return ['-c:v', 'libvpx-vp9', '-b:v', `${br}k`, '-pass', String(passNum), '-passlogfile', passLogPrefix, '-deadline', 'good', '-cpu-used', passNum === 1 ? '5' : '3'];
      }
      return ['-c:v', 'libx264', '-preset', 'medium', '-b:v', `${br}k`, '-pass', String(passNum), '-passlogfile', passLogPrefix];
    };

    const mappedPass1 = buildMapped(false);
    await executeFfmpegPass({
      args: [
        ...mappedPass1.args,
        ...buildTwoPassArgs(1, videoBitrateKbps),
        '-pix_fmt',
        'yuv420p',
        '-an',
        '-f',
        'null',
        nullTarget,
      ],
      expectedDuration,
      onProgress: (pct, speed, eta) =>
        opts.onProgress({
          pass: 1,
          totalPasses: 2,
          percent: Number(Math.min(49.5, pct * 0.5).toFixed(1)),
          speed,
          etaSeconds: eta,
          message: 'Pass 1/2: Analyzing multi-track sequence...',
          encoderUsed,
        }),
      onProcessSpawned: opts.onProcessSpawned,
      isCancelled: opts.isCancelled,
    });

    if (opts.isCancelled()) throw new Error('Export cancelled.');

    const runPass2 = async (br: number, msg: string) => {
      await executeFfmpegPass({
        args: [
          ...mappedFull.args,
          ...buildTwoPassArgs(2, br),
          '-pix_fmt',
          'yuv420p',
          ...(videoFormat !== 'webm' ? ['-movflags', '+faststart'] : []),
          ...audioArgs,
          outputPath,
        ],
        expectedDuration,
        onProgress: (pct, speed, eta) =>
          opts.onProgress({
            pass: 2,
            totalPasses: 2,
            percent: Number(Math.min(99.5, 50 + pct * 0.5).toFixed(1)),
            speed,
            etaSeconds: eta,
            message: msg,
            encoderUsed,
          }),
        onProcessSpawned: opts.onProcessSpawned,
        isCancelled: opts.isCancelled,
      });
    };

    await runPass2(videoBitrateKbps, `Pass 2/2: Encoding ${videoFormat.toUpperCase()}...`);
    let st = await fs.stat(outputPath);
    let adjustedRetry = false;

    if (
      payload.settings.output.strictMaxSize !== false &&
      payload.settings.output.targetSizeBytes &&
      st.size > payload.settings.output.targetSizeBytes
    ) {
      const ratio = (payload.settings.output.targetSizeBytes * 0.94) / st.size;
      const adjusted = Math.max(25, Math.floor(videoBitrateKbps * ratio));
      if (adjusted < videoBitrateKbps) {
        adjustedRetry = true;
        await runPass2(adjusted, 'Adjusting bitrate to stay strictly within target size...');
        st = await fs.stat(outputPath);
      }
    }

    return { outputSizeBytes: st.size, adjustedRetry, encoderUsed };
  } finally {
    await cleanupPassLogs(passLogPrefix);
    if (generatedAssPath) await safeUnlink(generatedAssPath);
    if (palettePath) await safeUnlink(palettePath);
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
