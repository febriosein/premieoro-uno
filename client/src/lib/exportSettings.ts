import type {
  AdvancedExportSettings,
  BitratePlan,
  ExportFormat,
  ExportMetadataTags,
  HardwareEncoderInfo,
} from '../types/video';

/** Same defaults as the server (server/src/services/exportEncoder.ts). */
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

/**
 * Fills defaults / clamps values exactly like the server, so old saved presets and
 * persisted sequences without `advanced` keep working.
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
      title: String(meta.title ?? ''),
      artist: String(meta.artist ?? ''),
      comment: String(meta.comment ?? ''),
      copyright: String(meta.copyright ?? ''),
    },
    fileName: String(src.fileName ?? ''),
    thumbnail: Boolean(src.thumbnail),
  };
}

/** Mirror of the server's file-name sanitizer, used to preview the output name. */
export function sanitizeExportBaseName(raw: string): string {
  return String(raw ?? '')
    .normalize('NFC')
    .trim()
    .replace(/\.(mp4|m4v|mov|mkv|webm|avi|gif|webp|mp3|m4a|aac|opus|ogg|wav|flac|zip|srt|jpe?g|png)$/i, '')
    .replace(/[^\p{L}\p{N} ._()\-[\]]+/gu, '_')
    .replace(/\s+/g, ' ')
    .replace(/_+/g, '_')
    .replace(/^[\s._]+|[\s._]+$/g, '')
    .slice(0, 80);
}

const DEFAULT_NAME_CODEC_SUFFIX: Partial<Record<ExportFormat, string>> = { hevc: '_HEVC', av1: '_AV1' };

const AUDIO_ONLY_FORMATS = new Set<ExportFormat>(['mp3', 'm4a', 'opus', 'wav', 'flac']);

/** Mirror of the server's default output name: "<source>_<W>x<H>[_HEVC|_AV1]" (audio-only: "<source>"). */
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

export type FormatGroup = 'video' | 'master' | 'image' | 'audio';

export interface FormatInfo {
  id: ExportFormat;
  label: string;
  codec: string;
  ext: string;
  group: FormatGroup;
  hint: string;
}

export const FORMAT_INFO: FormatInfo[] = [
  { id: 'mp4', label: 'MP4', codec: 'H.264', ext: '.mp4', group: 'video', hint: 'Plays everywhere' },
  { id: 'hevc', label: 'HEVC', codec: 'H.265', ext: '.mp4', group: 'video', hint: '~30% smaller than H.264' },
  { id: 'av1', label: 'AV1', codec: 'AV1', ext: '.mp4', group: 'video', hint: 'Smallest, slowest to encode' },
  { id: 'webm', label: 'WebM', codec: 'VP9', ext: '.webm', group: 'video', hint: 'Web / browsers' },
  { id: 'prores', label: 'ProRes', codec: 'ProRes 422', ext: '.mov', group: 'master', hint: 'Editing master (large)' },
  { id: 'gif', label: 'GIF', codec: 'Palette', ext: '.gif', group: 'image', hint: 'Animated image' },
  { id: 'webp', label: 'WebP', codec: 'Animated', ext: '.webp', group: 'image', hint: 'Animated image, smaller' },
  { id: 'mp3', label: 'MP3', codec: 'LAME', ext: '.mp3', group: 'audio', hint: 'Audio' },
  { id: 'm4a', label: 'M4A', codec: 'AAC', ext: '.m4a', group: 'audio', hint: 'Audio' },
  { id: 'opus', label: 'Opus', codec: 'Opus', ext: '.opus', group: 'audio', hint: 'Audio, efficient' },
  { id: 'wav', label: 'WAV', codec: 'PCM 16-bit', ext: '.wav', group: 'audio', hint: 'Uncompressed' },
  { id: 'flac', label: 'FLAC', codec: 'Lossless', ext: '.flac', group: 'audio', hint: 'Lossless, ~60% of WAV' },
];

export function getFormatInfo(format: ExportFormat): FormatInfo {
  return FORMAT_INFO.find((f) => f.id === format) ?? FORMAT_INFO[0];
}

const VIDEO_CODEC_FORMATS = new Set<ExportFormat>(['mp4', 'hevc', 'av1', 'webm', 'prores']);

/** Formats encoded by a real video codec (rate control, speed, GPU...). */
export function isVideoCodecFormat(format: ExportFormat): boolean {
  return VIDEO_CODEC_FORMATS.has(format);
}

/** Formats that take a rate-control mode (ProRes is fixed-rate intra). */
export function supportsRateControl(format: ExportFormat): boolean {
  return format === 'mp4' || format === 'hevc' || format === 'av1' || format === 'webm';
}

export function isLosslessAudioFormat(format: ExportFormat): boolean {
  return format === 'wav' || format === 'flac';
}

export function supportsChapters(format: ExportFormat): boolean {
  return ['mp4', 'hevc', 'av1', 'prores', 'webm', 'm4a', 'mp3'].includes(format);
}

export function supportsEmbeddedCaptions(format: ExportFormat): boolean {
  return ['mp4', 'hevc', 'av1', 'prores', 'webm'].includes(format);
}

export function supportsTenBit(format: ExportFormat): boolean {
  return format === 'hevc' || format === 'av1';
}

/** GPU encoder that the server would pick for this format (null = CPU only). */
export function gpuEncoderFor(format: ExportFormat, hw: HardwareEncoderInfo | null): string | null {
  if (!hw?.available) return null;
  if (format === 'mp4') return hw.h264Encoder || null;
  if (format === 'hevc') return hw.hevcEncoder ?? null;
  if (format === 'av1') return hw.av1Encoder ?? null;
  return null;
}

export function softwareEncoderFor(format: ExportFormat): string {
  switch (format) {
    case 'hevc':
      return 'libx265';
    case 'av1':
      return 'libaom-av1';
    case 'webm':
      return 'libvpx-vp9';
    case 'prores':
      return 'prores_ks';
    default:
      return 'libx264';
  }
}

/** Uncompressed 16-bit PCM bitrate in kbps. */
export function pcmBitrateKbps(sampleRate: number, channels: number): number {
  return Math.round((sampleRate * channels * 16) / 1000);
}

/** Relative compression efficiency vs. H.264 (used for quality tiers). */
export function codecEfficiencyFor(format: ExportFormat): number {
  if (format === 'av1') return 1.45;
  if (format === 'hevc' || format === 'webm') return 1.3;
  return 1.0;
}

/** Approximate ProRes data rates (Mbps) at 1920×1080 29.97 fps. */
export const PRORES_MBPS_1080P30: Record<string, number> = {
  proxy: 45,
  lt: 102,
  standard: 147,
  hq: 220,
  '4444': 330,
};

export const PRORES_PROFILE_LABEL: Record<AdvancedExportSettings['proresProfile'], string> = {
  proxy: 'ProRes 422 Proxy',
  lt: 'ProRes 422 LT',
  standard: 'ProRes 422',
  hq: 'ProRes 422 HQ',
  '4444': 'ProRes 4444',
};

export const SPEED_OPTIONS: Array<{ id: AdvancedExportSettings['encodingSpeed']; label: string }> = [
  { id: 'fastest', label: 'Fastest' },
  { id: 'fast', label: 'Fast' },
  { id: 'balanced', label: 'Balanced' },
  { id: 'quality', label: 'Quality' },
  { id: 'best', label: 'Best' },
];

export function formatKbps(kbps: number | null | undefined): string {
  if (!kbps || kbps <= 0) return '—';
  return kbps >= 1000 ? `${(kbps / 1000).toFixed(kbps >= 10_000 ? 0 : 1)} Mbps` : `${Math.round(kbps)} kbps`;
}

/** Short label for the plan's rate control, used in the summary card. */
export function describePlanRateControl(plan: BitratePlan): string {
  switch (plan.rateControl) {
    case 'crf':
      return `CRF ${plan.crf ?? ''}`.trim();
    case 'cbr':
      return `CBR ${formatKbps(plan.videoBitrateKbps)}`;
    case 'vbr1':
      return `VBR ${formatKbps(plan.videoBitrateKbps)}`;
    case 'vbr2':
      return `VBR 2-pass ${formatKbps(plan.videoBitrateKbps)}`;
    case 'target_size':
      return `${formatKbps(plan.videoBitrateKbps)} (2-pass)`;
    case 'intra':
      return `Intra ~${formatKbps((plan.totalBitrateKbps ?? 0) - plan.audioBitrateKbps)}`;
    case 'lossless':
      return 'Lossless';
    case 'none':
      return plan.audioBitrateKbps ? formatKbps(plan.audioBitrateKbps) : 'Palette';
    default:
      if (plan.twoPass) return `${formatKbps(plan.videoBitrateKbps)} (2-pass)`;
      if (plan.crf !== null) return `CRF ${plan.crf}`;
      return formatKbps(plan.audioBitrateKbps);
  }
}
