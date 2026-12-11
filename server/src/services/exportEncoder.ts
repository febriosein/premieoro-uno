import type {
  AdvancedExportSettings,
  BitratePlan,
  EncodingSpeed,
  ExportFormat,
  ExportMetadataTags,
  HardwareEncoderInfo,
  ProResProfile,
  SequenceMarkerPayload,
} from '../types.js';

/**
 * Pure, side-effect free helpers that translate export settings into FFmpeg
 * codec / container / metadata arguments. Kept separate from process spawning
 * so every combination can be unit tested without running FFmpeg.
 */

export type VideoCodecFormat = 'mp4' | 'hevc' | 'av1' | 'webm' | 'prores';

const VIDEO_CODEC_FORMATS = new Set<ExportFormat>(['mp4', 'hevc', 'av1', 'webm', 'prores']);

export function isVideoCodecFormat(format: ExportFormat): format is VideoCodecFormat {
  return VIDEO_CODEC_FORMATS.has(format);
}

/** Formats whose audio is stored uncompressed / lossless (bitrate selector does not apply). */
export function isLosslessAudioFormat(format: ExportFormat): boolean {
  return format === 'wav' || format === 'flac' || format === 'prores';
}

export function getExtensionForFormat(format: ExportFormat): string {
  switch (format) {
    case 'mp4':
    case 'hevc':
    case 'av1':
      return '.mp4';
    case 'prores':
      return '.mov';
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
    case 'wav':
      return '.wav';
    case 'flac':
      return '.flac';
  }
}

export const DEFAULT_ADVANCED_SETTINGS: AdvancedExportSettings = {
  encodingSpeed: 'balanced',
  bitrateEncoding: 'vbr1',
  targetBitrateKbps: 8000,
  maxBitrateKbps: null,
  h264Profile: 'auto',
  h264Level: 'auto',
  tune: 'auto',
  bitDepth: 8,
  proresProfile: 'hq',
  keyframeIntervalSec: null,
  audioSampleRate: 48000,
  audioChannels: 2,
  captionsMode: 'burn_in',
  chapters: true,
  stripSourceMetadata: true,
  metadata: { title: '', artist: '', comment: '', copyright: '' },
  fileName: '',
  thumbnail: false,
};

function pick<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value)
    ? (value as T)
    : fallback;
}

/** Codec suffix for formats that share the .mp4 extension with H.264. */
const DEFAULT_NAME_CODEC_SUFFIX: Partial<Record<ExportFormat, string>> = { hevc: '_HEVC', av1: '_AV1' };

const AUDIO_ONLY_FORMATS = new Set<ExportFormat>(['mp3', 'm4a', 'opus', 'wav', 'flac']);

/**
 * Default output name when the user did not type one: "<source>_<W>x<H>[_HEVC|_AV1]"
 * (audio-only formats: just "<source>"). Mirrored by the client's export panel preview.
 */
export function defaultExportBaseName(
  originalName: string,
  outputWidth: number,
  outputHeight: number,
  format: ExportFormat
): string {
  const base = sanitizeExportBaseName(originalName.replace(/\.[^.]+$/, '')).replace(/\s+/g, '_') || 'sequence';
  // A picture size means nothing in an audio file name (MP3 / M4A / Opus / WAV / FLAC)
  const sized = outputWidth > 0 && !AUDIO_ONLY_FORMATS.has(format) ? `${base}_${outputWidth}x${outputHeight}` : base;
  return `${sized}${DEFAULT_NAME_CODEC_SUFFIX[format] ?? ''}`;
}

function cleanTag(value: unknown, max = 200): string {
  return String(value ?? '')
    .replace(/[\r\n\t]+/g, ' ')
    .trim()
    .slice(0, max);
}

/**
 * Fills defaults and clamps every advanced export field coming from the client.
 */
export function resolveAdvancedSettings(
  input?: Partial<AdvancedExportSettings> | null
): AdvancedExportSettings {
  const src = (input ?? {}) as Partial<AdvancedExportSettings>;
  const d = DEFAULT_ADVANCED_SETTINGS;

  const targetBitrate = Number(src.targetBitrateKbps);
  const maxBitrate = Number(src.maxBitrateKbps);
  const keyint = Number(src.keyframeIntervalSec);
  const meta = (src.metadata ?? {}) as Partial<ExportMetadataTags>;

  return {
    encodingSpeed: pick(src.encodingSpeed, ['fastest', 'fast', 'balanced', 'quality', 'best'], d.encodingSpeed),
    bitrateEncoding: pick(src.bitrateEncoding, ['cbr', 'vbr1', 'vbr2'], d.bitrateEncoding),
    targetBitrateKbps:
      Number.isFinite(targetBitrate) && targetBitrate > 0
        ? Math.round(Math.min(400_000, Math.max(50, targetBitrate)))
        : d.targetBitrateKbps,
    maxBitrateKbps:
      Number.isFinite(maxBitrate) && maxBitrate > 0
        ? Math.round(Math.min(600_000, Math.max(50, maxBitrate)))
        : null,
    h264Profile: pick(src.h264Profile, ['auto', 'baseline', 'main', 'high'], d.h264Profile),
    h264Level: pick(src.h264Level, ['auto', '3.1', '4.0', '4.1', '4.2', '5.1', '5.2'], d.h264Level),
    tune: pick(src.tune, ['auto', 'film', 'animation', 'grain', 'screen'], d.tune),
    bitDepth: Number(src.bitDepth) === 10 ? 10 : 8,
    proresProfile: pick(src.proresProfile, ['proxy', 'lt', 'standard', 'hq', '4444'], d.proresProfile),
    keyframeIntervalSec:
      Number.isFinite(keyint) && keyint > 0 ? Number(Math.min(20, Math.max(0.2, keyint)).toFixed(2)) : null,
    audioSampleRate: Number(src.audioSampleRate) === 44100 ? 44100 : 48000,
    audioChannels: Number(src.audioChannels) === 1 ? 1 : 2,
    captionsMode: pick(src.captionsMode, ['burn_in', 'embedded', 'sidecar'], d.captionsMode),
    chapters: src.chapters !== undefined ? Boolean(src.chapters) : d.chapters,
    stripSourceMetadata:
      src.stripSourceMetadata !== undefined ? Boolean(src.stripSourceMetadata) : d.stripSourceMetadata,
    metadata: {
      title: cleanTag(meta.title),
      artist: cleanTag(meta.artist),
      comment: cleanTag(meta.comment, 500),
      copyright: cleanTag(meta.copyright),
    },
    fileName: sanitizeExportBaseName(src.fileName ?? ''),
    thumbnail: Boolean(src.thumbnail),
  };
}

/**
 * Sanitizes a user-provided output base name (without extension) so it is safe
 * as a file name on Windows/macOS/Linux and cannot escape the export folder.
 */
export function sanitizeExportBaseName(raw: string): string {
  return String(raw ?? '')
    .normalize('NFC')
    .trim()
    .replace(
      /\.(mp4|m4v|mov|mkv|webm|avi|gif|webp|mp3|m4a|aac|opus|ogg|wav|flac|zip|srt|jpe?g|png)$/i,
      ''
    )
    .replace(/[^\p{L}\p{N} ._()\-[\]]+/gu, '_')
    .replace(/\s+/g, ' ')
    .replace(/_+/g, '_')
    .replace(/^[\s._]+|[\s._]+$/g, '')
    .slice(0, 80);
}

// ---------------------------------------------------------------------------
// Frame rate
// ---------------------------------------------------------------------------

const COMMON_FRAME_RATES: Array<{ value: number; expr: string }> = [
  { value: 23.976, expr: '24000/1001' },
  { value: 24, expr: '24' },
  { value: 25, expr: '25' },
  { value: 29.97, expr: '30000/1001' },
  { value: 30, expr: '30' },
  { value: 48, expr: '48' },
  { value: 50, expr: '50' },
  { value: 59.94, expr: '60000/1001' },
  { value: 60, expr: '60' },
  { value: 120, expr: '120' },
];

/**
 * Resolves the export frame rate: an explicit rate wins, otherwise the primary
 * source rate is matched (snapped to NTSC rationals such as 30000/1001).
 */
export function resolveFrameRate(
  explicitFps: number | null | undefined,
  sourceFps: number | null | undefined
): { value: number; expr: string } {
  const pickRate = (fps: number, tolerance: number) => {
    const snapped = COMMON_FRAME_RATES.find((r) => Math.abs(r.value - fps) <= tolerance);
    if (snapped) return snapped;
    const clamped = Number(Math.min(120, Math.max(1, fps)).toFixed(3));
    return { value: clamped, expr: String(clamped) };
  };

  const explicit = Number(explicitFps);
  if (Number.isFinite(explicit) && explicit > 0) return pickRate(explicit, 0.02);

  const source = Number(sourceFps);
  if (Number.isFinite(source) && source >= 1 && source <= 240) return pickRate(source, 0.06);

  return { value: 30, expr: '30' };
}

// ---------------------------------------------------------------------------
// Video encoders
// ---------------------------------------------------------------------------

export type VideoRateControl = 'crf' | 'target_size' | 'cbr' | 'vbr1' | 'vbr2' | 'intra';

export function resolveVideoRateControl(plan: BitratePlan, format: ExportFormat): VideoRateControl {
  if (format === 'prores') return 'intra';
  if (plan.rateControl === 'cbr' || plan.rateControl === 'vbr1' || plan.rateControl === 'vbr2') {
    return plan.rateControl;
  }
  if (plan.crf !== null && plan.crf !== undefined) return 'crf';
  if (plan.twoPass) return 'target_size';
  return plan.videoBitrateKbps ? 'vbr1' : 'crf';
}

/** True when this rate control runs a separate CPU analysis pass. */
export function isCpuTwoPass(rate: VideoRateControl): boolean {
  return rate === 'target_size' || rate === 'vbr2';
}

const X264_PRESETS: Record<EncodingSpeed, string> = {
  fastest: 'veryfast',
  fast: 'faster',
  balanced: 'medium',
  quality: 'slow',
  best: 'slower',
};

const X265_PRESETS: Record<EncodingSpeed, string> = {
  fastest: 'ultrafast',
  fast: 'veryfast',
  balanced: 'medium',
  quality: 'slow',
  best: 'slower',
};

const NVENC_PRESETS: Record<EncodingSpeed, string> = {
  fastest: 'p1',
  fast: 'p2',
  balanced: 'p4',
  quality: 'p6',
  best: 'p7',
};

const QSV_PRESETS: Record<EncodingSpeed, string> = {
  fastest: 'veryfast',
  fast: 'faster',
  balanced: 'medium',
  quality: 'slow',
  best: 'veryslow',
};

const AMF_QUALITY: Record<EncodingSpeed, string> = {
  fastest: 'speed',
  fast: 'speed',
  balanced: 'balanced',
  quality: 'quality',
  best: 'quality',
};

const VP9_CPU_USED: Record<EncodingSpeed, number> = {
  fastest: 8,
  fast: 6,
  balanced: 4,
  quality: 2,
  best: 1,
};

const AOM_CPU_USED: Record<EncodingSpeed, number> = {
  fastest: 8,
  fast: 7,
  balanced: 6,
  quality: 5,
  best: 4,
};

const PRORES_PROFILE_IDS: Record<ProResProfile, number> = {
  proxy: 0,
  lt: 1,
  standard: 2,
  hq: 3,
  '4444': 4,
};

/**
 * Picks the hardware encoder that matches an export format, or null when the
 * format has no usable GPU encoder on this machine.
 */
export function resolveHardwareEncoder(
  format: ExportFormat,
  hw: HardwareEncoderInfo
): string | null {
  if (!hw.available) return null;
  if (format === 'mp4') return hw.h264Encoder !== 'libx264' ? hw.h264Encoder : null;
  if (format === 'hevc') return hw.hevcEncoder ?? null;
  if (format === 'av1') return hw.av1Encoder ?? null;
  return null;
}

export function getSoftwareEncoderName(format: VideoCodecFormat): string {
  switch (format) {
    case 'mp4':
      return 'libx264';
    case 'hevc':
      return 'libx265';
    case 'av1':
      return 'libaom-av1';
    case 'webm':
      return 'libvpx-vp9';
    case 'prores':
      return 'prores_ks';
  }
}

export interface VideoEncodeRequest {
  format: VideoCodecFormat;
  rateControl: VideoRateControl;
  crf: number | null;
  videoBitrateKbps: number | null;
  maxBitrateKbps: number | null;
  adv: AdvancedExportSettings;
  fps: number;
  /** Hardware encoder to use (from resolveHardwareEncoder) or null for CPU. */
  hwEncoder: string | null;
  /** CPU two-pass stage (ignored for single-pass modes and GPU). */
  pass?: 1 | 2;
  passLogPrefix?: string;
}

export interface VideoEncodeArgs {
  encoder: string;
  args: string[];
  pixFmt: string;
  hardware: boolean;
}

function kbps(value: number): string {
  return `${Math.max(1, Math.round(value))}k`;
}

function resolvePeakKbps(req: VideoEncodeRequest, bitrate: number): number {
  if (req.rateControl === 'cbr') return bitrate;
  if (req.maxBitrateKbps && req.maxBitrateKbps >= bitrate) return req.maxBitrateKbps;
  return Math.round(bitrate * (req.rateControl === 'target_size' ? 1.5 : 1.6));
}

function escapeX265StatsPath(p: string): string {
  return p.replace(/\\/g, '/').replace(/:/g, '\\:');
}

function gopArgs(req: VideoEncodeRequest): string[] {
  if (!req.adv.keyframeIntervalSec || req.format === 'prores') return [];
  const frames = Math.max(1, Math.round(req.adv.keyframeIntervalSec * Math.max(1, req.fps)));
  return ['-g', String(frames)];
}

/**
 * Builds `-c:v ...` encoder arguments (codec, speed preset, rate control,
 * profile/level, tune, GOP, pixel format) for one encode run.
 */
export function buildVideoEncodeArgs(req: VideoEncodeRequest): VideoEncodeArgs {
  const { format, adv } = req;
  const speed = adv.encodingSpeed;
  const tenBit = adv.bitDepth === 10 && (format === 'hevc' || format === 'av1');
  const bitrate = req.videoBitrateKbps ?? 2000;
  const crf = req.crf ?? 23;

  // Apple ProRes (intra-frame, fixed quality per profile)
  if (format === 'prores') {
    const is4444 = adv.proresProfile === '4444';
    return {
      encoder: 'prores_ks',
      args: [
        '-c:v',
        'prores_ks',
        '-profile:v',
        String(PRORES_PROFILE_IDS[adv.proresProfile]),
        '-vendor',
        'apl0',
      ],
      pixFmt: is4444 ? 'yuv444p10le' : 'yuv422p10le',
      hardware: false,
    };
  }

  // ---------------- Hardware encoders ----------------
  if (req.hwEncoder) {
    const enc = req.hwEncoder;
    const args: string[] = ['-c:v', enc];
    let pixFmt = tenBit ? 'p010le' : 'yuv420p';

    if (enc.endsWith('_nvenc')) {
      args.push('-preset', NVENC_PRESETS[speed], '-tune', 'hq');
      if (req.rateControl === 'crf') {
        args.push('-rc', 'vbr', '-cq', String(crf), '-b:v', '0');
      } else if (req.rateControl === 'cbr') {
        args.push('-rc', 'cbr', '-b:v', kbps(bitrate), '-maxrate', kbps(bitrate), '-bufsize', kbps(bitrate * 2));
      } else {
        const peak = resolvePeakKbps(req, bitrate);
        args.push('-rc', 'vbr', '-b:v', kbps(bitrate), '-maxrate', kbps(peak), '-bufsize', kbps(bitrate * 2));
        if (req.rateControl === 'vbr2' || req.rateControl === 'target_size') {
          args.push('-multipass', 'fullres');
        }
      }
    } else if (enc.endsWith('_qsv')) {
      pixFmt = tenBit ? 'p010le' : 'nv12';
      args.push('-preset', QSV_PRESETS[speed]);
      if (req.rateControl === 'crf') {
        args.push('-global_quality', String(crf));
      } else if (req.rateControl === 'cbr') {
        args.push('-b:v', kbps(bitrate), '-maxrate', kbps(bitrate), '-bufsize', kbps(bitrate * 2));
      } else {
        args.push('-b:v', kbps(bitrate), '-maxrate', kbps(resolvePeakKbps(req, bitrate)));
      }
    } else if (enc.endsWith('_amf')) {
      args.push('-quality', AMF_QUALITY[speed]);
      if (req.rateControl === 'crf') {
        args.push('-rc', 'cqp', '-qp_i', String(crf), '-qp_p', String(crf));
        if (enc === 'h264_amf') args.push('-qp_b', String(crf));
      } else if (req.rateControl === 'cbr') {
        args.push('-rc', 'cbr', '-b:v', kbps(bitrate), '-maxrate', kbps(bitrate));
      } else {
        args.push('-rc', 'vbr_peak', '-b:v', kbps(bitrate), '-maxrate', kbps(resolvePeakKbps(req, bitrate)));
      }
    }

    if (format === 'mp4') {
      if (adv.h264Profile !== 'auto') args.push('-profile:v', adv.h264Profile);
      if (adv.h264Level !== 'auto') args.push('-level:v', adv.h264Level);
    }
    if (format === 'hevc') args.push('-tag:v', 'hvc1');
    args.push(...gopArgs(req));
    return { encoder: enc, args, pixFmt, hardware: true };
  }

  // ---------------- Software encoders ----------------
  const pass = req.pass;
  const twoPass = isCpuTwoPass(req.rateControl) && (pass === 1 || pass === 2);

  if (format === 'mp4') {
    const args = ['-c:v', 'libx264', '-preset', X264_PRESETS[speed]];
    if (adv.tune === 'film' || adv.tune === 'animation' || adv.tune === 'grain') {
      args.push('-tune', adv.tune);
    } else if (adv.tune === 'screen') {
      args.push('-tune', 'stillimage');
    }
    if (adv.h264Profile !== 'auto') args.push('-profile:v', adv.h264Profile);
    if (adv.h264Level !== 'auto') args.push('-level:v', adv.h264Level);

    if (req.rateControl === 'crf') {
      args.push('-crf', String(crf));
    } else if (req.rateControl === 'cbr') {
      args.push(
        '-b:v',
        kbps(bitrate),
        '-minrate',
        kbps(bitrate),
        '-maxrate',
        kbps(bitrate),
        '-bufsize',
        kbps(bitrate * 2),
        '-x264-params',
        'nal-hrd=cbr'
      );
    } else if (req.rateControl === 'vbr1') {
      const peak = resolvePeakKbps(req, bitrate);
      args.push('-b:v', kbps(bitrate), '-maxrate', kbps(peak), '-bufsize', kbps(peak * 2));
    } else {
      args.push('-b:v', kbps(bitrate));
      if (req.rateControl === 'vbr2' && req.maxBitrateKbps) {
        args.push('-maxrate', kbps(req.maxBitrateKbps), '-bufsize', kbps(req.maxBitrateKbps * 2));
      }
      if (twoPass && req.passLogPrefix) {
        args.push('-pass', String(pass), '-passlogfile', req.passLogPrefix);
      }
    }
    args.push(...gopArgs(req));
    return { encoder: 'libx264', args, pixFmt: 'yuv420p', hardware: false };
  }

  if (format === 'hevc') {
    const args = ['-c:v', 'libx265', '-preset', X265_PRESETS[speed]];
    if (adv.tune === 'animation' || adv.tune === 'grain') args.push('-tune', adv.tune);
    const x265Params: string[] = ['log-level=error'];

    if (req.rateControl === 'crf') {
      args.push('-crf', String(crf));
    } else if (req.rateControl === 'cbr') {
      args.push('-b:v', kbps(bitrate), '-maxrate', kbps(bitrate), '-bufsize', kbps(bitrate * 2));
    } else if (req.rateControl === 'vbr1') {
      const peak = resolvePeakKbps(req, bitrate);
      args.push('-b:v', kbps(bitrate), '-maxrate', kbps(peak), '-bufsize', kbps(peak * 2));
    } else {
      args.push('-b:v', kbps(bitrate));
      if (req.rateControl === 'vbr2' && req.maxBitrateKbps) {
        args.push('-maxrate', kbps(req.maxBitrateKbps), '-bufsize', kbps(req.maxBitrateKbps * 2));
      }
      if (twoPass && req.passLogPrefix) {
        x265Params.push(`pass=${pass}`, `stats=${escapeX265StatsPath(`${req.passLogPrefix}_x265.log`)}`);
      }
    }
    args.push('-x265-params', x265Params.join(':'), '-tag:v', 'hvc1', ...gopArgs(req));
    return {
      encoder: 'libx265',
      args,
      pixFmt: tenBit ? 'yuv420p10le' : 'yuv420p',
      hardware: false,
    };
  }

  if (format === 'av1') {
    const args = [
      '-c:v',
      'libaom-av1',
      '-cpu-used',
      String(AOM_CPU_USED[speed]),
      '-row-mt',
      '1',
      '-tiles',
      '2x2',
    ];
    if (req.rateControl === 'crf') {
      args.push('-crf', String(Math.min(63, Math.max(0, crf + 8))), '-b:v', '0');
    } else if (req.rateControl === 'cbr') {
      args.push('-b:v', kbps(bitrate), '-minrate', kbps(bitrate), '-maxrate', kbps(bitrate));
    } else if (req.rateControl === 'vbr1') {
      args.push('-b:v', kbps(bitrate), '-maxrate', kbps(resolvePeakKbps(req, bitrate)));
    } else {
      args.push('-b:v', kbps(bitrate));
      if (twoPass && req.passLogPrefix) {
        args.push('-pass', String(pass), '-passlogfile', req.passLogPrefix);
      }
    }
    args.push(...gopArgs(req));
    return {
      encoder: 'libaom-av1',
      args,
      pixFmt: tenBit ? 'yuv420p10le' : 'yuv420p',
      hardware: false,
    };
  }

  // WebM (VP9)
  const cpuUsed = VP9_CPU_USED[speed];
  const args = [
    '-c:v',
    'libvpx-vp9',
    '-deadline',
    'good',
    '-cpu-used',
    String(twoPass && pass === 1 ? Math.min(8, cpuUsed + 1) : cpuUsed),
    '-row-mt',
    '1',
  ];
  if (adv.tune === 'screen') args.push('-tune-content', 'screen');
  else if (adv.tune === 'film') args.push('-tune-content', 'film');

  if (req.rateControl === 'crf') {
    args.push('-crf', String(crf), '-b:v', '0');
  } else if (req.rateControl === 'cbr') {
    args.push('-b:v', kbps(bitrate), '-minrate', kbps(bitrate), '-maxrate', kbps(bitrate));
  } else if (req.rateControl === 'vbr1') {
    args.push('-b:v', kbps(bitrate), '-maxrate', kbps(resolvePeakKbps(req, bitrate)));
  } else {
    args.push('-b:v', kbps(bitrate));
    if (twoPass && req.passLogPrefix) {
      args.push('-pass', String(pass), '-passlogfile', req.passLogPrefix);
    }
  }
  args.push(...gopArgs(req));
  return { encoder: 'libvpx-vp9', args, pixFmt: 'yuv420p', hardware: false };
}

/**
 * Pixel format the composition graph should end in before encoding, so 10-bit and
 * 4:2:2 / 4:4:4 encoders do not receive an already-subsampled 8-bit 4:2:0 picture.
 */
export function graphPixelFormatFor(
  format: ExportFormat,
  adv: Pick<AdvancedExportSettings, 'bitDepth' | 'proresProfile'>
): string {
  if (format === 'prores') return adv.proresProfile === '4444' ? 'yuv444p10le' : 'yuv422p10le';
  if ((format === 'hevc' || format === 'av1') && adv.bitDepth === 10) return 'yuv420p10le';
  return 'yuv420p';
}

// ---------------------------------------------------------------------------
// Audio encoders
// ---------------------------------------------------------------------------

export function getAudioCodecLabel(format: ExportFormat): string {
  switch (format) {
    case 'webm':
    case 'opus':
      return 'Opus';
    case 'mp3':
      return 'MP3';
    case 'prores':
    case 'wav':
      return 'PCM 16-bit';
    case 'flac':
      return 'FLAC';
    default:
      return 'AAC';
  }
}

/**
 * Builds `-c:a ...` arguments for the container's audio codec, sample rate and channels.
 */
export function buildAudioEncodeArgs(
  format: ExportFormat,
  bitrateKbps: number,
  adv: Pick<AdvancedExportSettings, 'audioSampleRate' | 'audioChannels'> = DEFAULT_ADVANCED_SETTINGS
): string[] {
  const opus = format === 'webm' || format === 'opus';
  // libopus only accepts 48 kHz (and lower telephony rates)
  const sampleRate = opus ? 48000 : adv.audioSampleRate;
  const tail = ['-ar', String(sampleRate), '-ac', String(adv.audioChannels)];
  const br = `${Math.max(16, Math.round(bitrateKbps || 128))}k`;

  if (opus) return ['-c:a', 'libopus', '-b:a', br, ...tail];
  if (format === 'mp3') {
    return ['-c:a', 'libmp3lame', '-b:a', `${Math.min(320, Math.max(16, Math.round(bitrateKbps || 128)))}k`, ...tail];
  }
  if (format === 'prores' || format === 'wav') return ['-c:a', 'pcm_s16le', ...tail];
  if (format === 'flac') return ['-c:a', 'flac', ...tail];
  return ['-c:a', 'aac', '-b:a', br, ...tail];
}

/** Container-level flags (fast-start moov atom for MP4 / MOV / M4A). */
export function buildContainerArgs(format: ExportFormat): string[] {
  if (format === 'mp4' || format === 'hevc' || format === 'av1' || format === 'prores' || format === 'm4a') {
    return ['-movflags', '+faststart'];
  }
  return [];
}

// ---------------------------------------------------------------------------
// Captions, chapters and metadata
// ---------------------------------------------------------------------------

/** Soft subtitle codec for "embedded captions" or null when the container cannot hold one. */
export function getEmbeddedSubtitleCodec(format: ExportFormat): string | null {
  if (format === 'mp4' || format === 'hevc' || format === 'av1' || format === 'prores') {
    return 'mov_text';
  }
  if (format === 'webm') return 'webvtt';
  return null;
}

export function supportsChapters(format: ExportFormat): boolean {
  return ['mp4', 'hevc', 'av1', 'prores', 'webm', 'm4a', 'mp3'].includes(format);
}

function escapeFfMetadataValue(value: string): string {
  return value.replace(/([=;#\\\n])/g, '\\$1');
}

/**
 * Converts sequence markers inside the export window into an FFMETADATA1 chapter file.
 * Returns null when there are no usable markers.
 */
export function buildChapterMetadata(
  markers: SequenceMarkerPayload[] | undefined,
  window: { start: number; end: number }
): string | null {
  const duration = window.end - window.start;
  if (!markers || markers.length === 0 || duration <= 1) return null;

  const points = markers
    .filter((m) => Number.isFinite(m.time) && m.time >= window.start - 0.01 && m.time < window.end - 0.5)
    .map((m) => ({
      t: Math.max(0, m.time - window.start),
      title: cleanTag(m.name, 120),
    }))
    .sort((a, b) => a.t - b.t)
    .filter((p, idx, arr) => idx === 0 || p.t - arr[idx - 1].t >= 0.5);

  if (points.length === 0) return null;
  if (points[0].t > 0.5) points.unshift({ t: 0, title: 'Start' });
  else points[0].t = 0;
  // Markers dropped with "M" are all called "Marker": number them so players show a useful list
  points.forEach((p, idx) => {
    if (!p.title || /^(marker|chapter)$/i.test(p.title)) p.title = `Chapter ${idx + 1}`;
  });

  const lines = [';FFMETADATA1'];
  points.forEach((p, idx) => {
    const next = points[idx + 1];
    const startMs = Math.round(p.t * 1000);
    const endMs = Math.round((next ? next.t : duration) * 1000);
    lines.push('[CHAPTER]', 'TIMEBASE=1/1000', `START=${startMs}`, `END=${endMs}`, `title=${escapeFfMetadataValue(p.title)}`);
  });
  return `${lines.join('\n')}\n`;
}

/**
 * Output metadata arguments: source metadata stripping, chapter mapping and tags.
 */
export function buildMetadataArgs(
  adv: Pick<AdvancedExportSettings, 'stripSourceMetadata' | 'metadata'>,
  chaptersInputIndex: number | null
): string[] {
  const args: string[] = [];
  // Global + per-stream only: a bare `-map_metadata -1` would also blank chapter titles
  if (adv.stripSourceMetadata) args.push('-map_metadata:g', '-1', '-map_metadata:s', '-1');
  if (chaptersInputIndex !== null) args.push('-map_chapters', String(chaptersInputIndex));
  else if (adv.stripSourceMetadata) args.push('-map_chapters', '-1');

  const tags: Array<[keyof ExportMetadataTags, string]> = [
    ['title', 'title'],
    ['artist', 'artist'],
    ['comment', 'comment'],
    ['copyright', 'copyright'],
  ];
  for (const [field, key] of tags) {
    const value = adv.metadata[field];
    if (value) args.push('-metadata', `${key}=${value}`);
  }
  return args;
}

// ---------------------------------------------------------------------------
// Human readable labels
// ---------------------------------------------------------------------------

export function describeVideoCodec(format: ExportFormat, encoder: string | null): string {
  const enc = encoder ? ` (${encoder})` : '';
  switch (format) {
    case 'mp4':
      return `H.264${enc}`;
    case 'hevc':
      return `HEVC / H.265${enc}`;
    case 'av1':
      return `AV1${enc}`;
    case 'webm':
      return `VP9 WebM${enc}`;
    case 'prores':
      return `Apple ProRes${enc}`;
    case 'gif':
      return 'Animated GIF (palette)';
    case 'webp':
      return 'Animated WebP';
    default:
      return 'Audio only';
  }
}

export function describeRateControl(rate: VideoRateControl, plan: BitratePlan, adv: AdvancedExportSettings): string {
  switch (rate) {
    case 'crf':
      return `Constant quality CRF ${plan.crf ?? 23}`;
    case 'target_size':
      return `Target size · VBR 2-pass ${plan.videoBitrateKbps ?? 0} kbps`;
    case 'cbr':
      return `CBR ${plan.videoBitrateKbps ?? adv.targetBitrateKbps} kbps`;
    case 'vbr1':
      return `VBR 1-pass ${plan.videoBitrateKbps ?? adv.targetBitrateKbps} kbps`;
    case 'vbr2':
      return `VBR 2-pass ${plan.videoBitrateKbps ?? adv.targetBitrateKbps} kbps`;
    case 'intra':
      return `ProRes ${adv.proresProfile.toUpperCase()} (intra-frame)`;
  }
}
