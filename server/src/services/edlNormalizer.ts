import type {
  ConversionRequest,
  EditDecisionList,
  SegmentRange,
  VideoMetadata,
} from '../types.js';
import { resolveAdvancedSettings } from './exportEncoder.js';

/**
 * Type guard checking if an incoming request uses the v2 EDL format.
 */
export function isEdlPayload(
  payload: ConversionRequest | EditDecisionList | Record<string, unknown>
): payload is EditDecisionList {
  return (
    typeof payload === 'object' &&
    payload !== null &&
    Array.isArray((payload as EditDecisionList).segments) &&
    typeof (payload as EditDecisionList).output === 'object'
  );
}

/**
 * Creates a clean default EDL for a newly uploaded video.
 */
export function createDefaultEdl(metadata: VideoMetadata): EditDecisionList {
  return {
    segments: [{ id: 'seg-1', start: 0, end: metadata.duration }],
    resolutionPreset: 'original',
    customWidth: metadata.displayWidth,
    customHeight: metadata.displayHeight,
    preventUpscale: true,
    crop: {
      enabled: false,
      x: 0,
      y: 0,
      w: 1,
      h: 1,
      targetAspect: 'original',
      fill: 'crop',
      solidColor: '#000000',
    },
    transform: {
      rotate: 0,
      flipH: false,
      flipV: false,
      speed: 1,
    },
    effects: {
      stabilize: false,
      fadeIn: 0,
      fadeOut: 0,
      fps: null,
    },
    audio: {
      mode: metadata.hasAudio ? 'auto' : 'mute',
      normalize: false,
      denoise: false,
    },
    overlay: {
      enabled: false,
      text: '',
      position: 'bottom-right',
      fontSize: 36,
      color: '#ffffff',
      opacity: 0.85,
      boxBg: true,
    },
    subtitle: {
      enabled: false,
      fileName: null,
      style: {
        fontSize: 34,
        primaryColor: '#ffffff',
        outlineColor: '#000000',
        position: 'bottom',
        boxBg: true,
      },
    },
    output: {
      format: 'mp4',
      sizeMode: 'target_size',
      targetSizeBytes: 10 * 1024 * 1024,
      strictMaxSize: true,
      crf: 23,
      useGpu: false,
      split: {
        enabled: false,
        mode: 'size',
        maxBytes: 16 * 1024 * 1024,
        maxDurationSec: 60,
        snapToMarkers: true,
      },
    },
    platformPresetId: null,
  };
}

function clampSegments(raw: SegmentRange[], duration: number): SegmentRange[] {
  const cleaned: SegmentRange[] = [];
  for (let i = 0; i < raw.length; i++) {
    const seg = raw[i];
    const start = Math.max(0, Math.min(duration, Number(seg.start) || 0));
    const end = Math.max(0, Math.min(duration, Number(seg.end) || duration));
    if (end - start >= 0.05) {
      cleaned.push({
        id: seg.id || `seg-${i + 1}`,
        start: Number(start.toFixed(3)),
        end: Number(end.toFixed(3)),
      });
    }
  }
  return cleaned;
}

/**
 * Normalizes either a legacy v1 ConversionRequest or a v2 EditDecisionList
 * into a complete, clamped EditDecisionList.
 */
export function normalizeToEdl(
  input: ConversionRequest | EditDecisionList,
  metadata: VideoMetadata
): EditDecisionList {
  const defaults = createDefaultEdl(metadata);

  if (!isEdlPayload(input)) {
    const start = Math.max(0, Math.min(metadata.duration, Number(input.startTime) || 0));
    const end = Math.max(
      0,
      Math.min(metadata.duration, Number(input.endTime) || metadata.duration)
    );
    return {
      ...defaults,
      segments: end > start ? [{ id: 'seg-1', start, end }] : [],
      resolutionPreset: input.resolutionPreset ?? 'original',
      customWidth: input.customWidth,
      customHeight: input.customHeight,
      preventUpscale: input.preventUpscale !== false,
      audio: {
        ...defaults.audio,
        mode: input.audioMode ?? 'auto',
      },
      output: {
        ...defaults.output,
        sizeMode: input.sizeMode ?? 'target_size',
        targetSizeBytes: input.targetSizeBytes,
        strictMaxSize: input.strictMaxSize !== false,
        crf: input.crf ?? 23,
      },
    };
  }

  const speed = Math.min(4, Math.max(0.25, Number(input.transform?.speed) || 1));
  const rotateRaw = Number(input.transform?.rotate) || 0;
  const rotate: 0 | 90 | 180 | 270 =
    rotateRaw === 90 || rotateRaw === 180 || rotateRaw === 270 ? rotateRaw : 0;

  const cropX = Math.max(0, Math.min(0.95, Number(input.crop?.x) || 0));
  const cropY = Math.max(0, Math.min(0.95, Number(input.crop?.y) || 0));
  const cropW = Math.max(0.05, Math.min(1 - cropX, Number(input.crop?.w) || 1));
  const cropH = Math.max(0.05, Math.min(1 - cropY, Number(input.crop?.h) || 1));

  return {
    segments: clampSegments(input.segments, metadata.duration),
    resolutionPreset: input.resolutionPreset ?? 'original',
    customWidth: input.customWidth,
    customHeight: input.customHeight,
    preventUpscale: input.preventUpscale !== false,
    crop: {
      enabled: Boolean(input.crop?.enabled),
      x: cropX,
      y: cropY,
      w: cropW,
      h: cropH,
      targetAspect: input.crop?.targetAspect ?? 'original',
      fill: input.crop?.fill ?? 'crop',
      solidColor: input.crop?.solidColor ?? '#000000',
    },
    transform: {
      rotate,
      flipH: Boolean(input.transform?.flipH),
      flipV: Boolean(input.transform?.flipV),
      speed: Number(speed.toFixed(2)),
    },
    effects: {
      stabilize: Boolean(input.effects?.stabilize),
      fadeIn: Math.max(0, Math.min(10, Number(input.effects?.fadeIn) || 0)),
      fadeOut: Math.max(0, Math.min(10, Number(input.effects?.fadeOut) || 0)),
      fps:
        input.effects?.fps && Number(input.effects.fps) > 0
          ? Number(Math.min(120, Math.max(5, Number(input.effects.fps))).toFixed(3))
          : null,
    },
    audio: {
      mode: input.audio?.mode ?? (metadata.hasAudio ? 'auto' : 'mute'),
      normalize: Boolean(input.audio?.normalize),
      denoise: Boolean(input.audio?.denoise),
      loudnessTarget: clampLoudnessTarget(input.audio?.loudnessTarget),
    },
    overlay: {
      enabled: Boolean(input.overlay?.enabled),
      text: String(input.overlay?.text ?? '').slice(0, 120),
      position: input.overlay?.position ?? 'bottom-right',
      fontSize: Math.min(96, Math.max(12, Math.round(Number(input.overlay?.fontSize) || 36))),
      color: /^#[0-9a-fA-F]{6}$/.test(input.overlay?.color ?? '')
        ? input.overlay.color
        : '#ffffff',
      opacity: Math.min(1, Math.max(0.1, Number(input.overlay?.opacity) || 0.85)),
      boxBg: input.overlay?.boxBg !== false,
    },
    subtitle: {
      enabled: Boolean(input.subtitle?.enabled),
      fileName: input.subtitle?.fileName ?? null,
      style: {
        fontSize: Math.min(72, Math.max(16, Number(input.subtitle?.style?.fontSize) || 34)),
        primaryColor: /^#[0-9a-fA-F]{6}$/.test(input.subtitle?.style?.primaryColor ?? '')
          ? input.subtitle!.style!.primaryColor
          : '#ffffff',
        outlineColor: /^#[0-9a-fA-F]{6}$/.test(input.subtitle?.style?.outlineColor ?? '')
          ? input.subtitle!.style!.outlineColor
          : '#000000',
        position:
          input.subtitle?.style?.position === 'top' || input.subtitle?.style?.position === 'middle'
            ? input.subtitle.style.position
            : 'bottom',
        boxBg: input.subtitle?.style?.boxBg !== false,
      },
    },
    output: {
      format: input.output?.format ?? 'mp4',
      sizeMode: input.output?.sizeMode ?? 'target_size',
      targetSizeBytes: input.output?.targetSizeBytes,
      strictMaxSize: input.output?.strictMaxSize !== false,
      crf: Math.min(40, Math.max(14, Math.round(Number(input.output?.crf) || 23))),
      useGpu: Boolean(input.output?.useGpu),
      split: {
        enabled: Boolean(input.output?.split?.enabled),
        mode: input.output?.split?.mode === 'duration' ? 'duration' : 'size',
        maxBytes: input.output?.split?.maxBytes,
        maxDurationSec: input.output?.split?.maxDurationSec,
        snapToMarkers: input.output?.split?.snapToMarkers !== false,
      },
      advanced: resolveAdvancedSettings(input.output?.advanced),
    },
    platformPresetId: input.platformPresetId ?? null,
  };
}

/** Integrated loudness target (LUFS) clamped to a sane broadcast/streaming range. */
export function clampLoudnessTarget(value: unknown): number {
  const n = Number(value);
  if (!Number.isFinite(n) || n === 0) return -16;
  return Math.min(-5, Math.max(-31, Math.round(n)));
}
