import type {
  AspectPreset,
  AudioMode,
  BitratePlan,
  ConversionRequest,
  EditDecisionList,
  ExportFormat,
  ResolutionPreset,
  ResolutionRecommendation,
  VideoMetadata,
} from '../types.js';
import { normalizeToEdl } from './edlNormalizer.js';
import { resolveAdvancedSettings } from './exportEncoder.js';

const PRESET_SHORT_SIDE: Record<Exclude<ResolutionPreset, 'original' | 'custom'>, number> = {
  '2160p': 2160,
  '1440p': 1440,
  '1080p': 1080,
  '720p': 720,
  '480p': 480,
  '360p': 360,
  '240p': 240,
};

const ASPECT_RATIO_VALUES: Partial<Record<AspectPreset, number>> = {
  '16:9': 16 / 9,
  '9:16': 9 / 16,
  '1:1': 1,
  '4:5': 4 / 5,
};

const AUDIO_ONLY_FORMATS = new Set<ExportFormat>(['mp3', 'm4a', 'opus', 'wav', 'flac']);

/** Approximate ProRes 422 family data rates (Mbps) at 1920×1080 29.97 fps. */
const PRORES_MBPS_1080P30: Record<string, number> = {
  proxy: 45,
  lt: 102,
  standard: 147,
  hq: 220,
  '4444': 330,
};

/** Relative compression efficiency vs. H.264 used for quality tiers. */
function codecEfficiencyFor(format: ExportFormat): number {
  if (format === 'av1') return 1.45;
  if (format === 'hevc' || format === 'webm') return 1.3;
  return 1.0;
}

/** Uncompressed 16-bit PCM bitrate in kbps. */
export function pcmBitrateKbps(sampleRate: number, channels: number): number {
  return Math.round((sampleRate * channels * 16) / 1000);
}
const ANIMATED_IMAGE_FORMATS = new Set<ExportFormat>(['gif', 'webp']);

export function isAudioOnlyFormat(format: ExportFormat): boolean {
  return AUDIO_ONLY_FORMATS.has(format);
}

export function isAnimatedImageFormat(format: ExportFormat): boolean {
  return ANIMATED_IMAGE_FORMATS.has(format);
}

/**
 * Rounds a positive dimension to the nearest even integer >= 2,
 * as required by H.264/HEVC/VP9 yuv420p encoding.
 */
export function toEvenDimension(value: number): number {
  const clamped = Math.max(2, Math.round(value));
  return Math.max(2, Math.round(clamped / 2) * 2);
}

/**
 * Computes output dimensions from source display dimensions and requested preset/custom size.
 * Kept backwards-compatible with v1 callers.
 */
export function resolveOutputDimensions(
  metadata: Pick<VideoMetadata, 'displayWidth' | 'displayHeight'>,
  req: Pick<ConversionRequest, 'resolutionPreset' | 'customWidth' | 'customHeight' | 'preventUpscale'> & {
    targetAspect?: AspectPreset;
  }
): { width: number; height: number; upscaledPrevented: boolean; warning?: string } {
  const srcW = Math.max(2, metadata.displayWidth);
  const srcH = Math.max(2, metadata.displayHeight);
  const preventUpscale = req.preventUpscale !== false;
  const explicitAspect = req.targetAspect ? ASPECT_RATIO_VALUES[req.targetAspect] : undefined;

  if (req.resolutionPreset === 'custom') {
    const rawW = req.customWidth && req.customWidth > 0 ? req.customWidth : undefined;
    const rawH = req.customHeight && req.customHeight > 0 ? req.customHeight : undefined;
    const ratio = explicitAspect ?? srcW / srcH;

    if (rawW && rawH) {
      return {
        width: toEvenDimension(rawW),
        height: toEvenDimension(rawH),
        upscaledPrevented: false,
      };
    }
    if (rawW) {
      const targetW = preventUpscale ? Math.min(rawW, srcW) : rawW;
      return {
        width: toEvenDimension(targetW),
        height: toEvenDimension(targetW / ratio),
        upscaledPrevented: preventUpscale && rawW > srcW,
      };
    }
    if (rawH) {
      const targetH = preventUpscale ? Math.min(rawH, srcH) : rawH;
      return {
        width: toEvenDimension(targetH * ratio),
        height: toEvenDimension(targetH),
        upscaledPrevented: preventUpscale && rawH > srcH,
      };
    }

    return {
      width: toEvenDimension(srcW),
      height: toEvenDimension(srcH),
      upscaledPrevented: false,
      warning: 'Dimensi kustom belum valid, menggunakan resolusi asli.',
    };
  }

  // When reframing to an explicit target aspect (e.g. 9:16 Reels or 4:5 Feed), compute canvas directly
  if (explicitAspect) {
    const shortSide =
      req.resolutionPreset === 'original'
        ? Math.min(1080, Math.min(srcW, srcH))
        : PRESET_SHORT_SIDE[req.resolutionPreset];

    if (explicitAspect >= 1) {
      return {
        width: toEvenDimension(shortSide * explicitAspect),
        height: toEvenDimension(shortSide),
        upscaledPrevented: false,
      };
    }
    return {
      width: toEvenDimension(shortSide),
      height: toEvenDimension(shortSide / explicitAspect),
      upscaledPrevented: false,
    };
  }

  if (req.resolutionPreset === 'original') {
    return {
      width: toEvenDimension(srcW),
      height: toEvenDimension(srcH),
      upscaledPrevented: false,
    };
  }

  const targetShortSide = PRESET_SHORT_SIDE[req.resolutionPreset];
  const srcShortSide = Math.min(srcW, srcH);

  if (preventUpscale && srcShortSide <= targetShortSide) {
    return {
      width: toEvenDimension(srcW),
      height: toEvenDimension(srcH),
      upscaledPrevented: srcShortSide < targetShortSide,
      warning:
        srcShortSide < targetShortSide
          ? `Resolusi asli (${srcW}×${srcH}) sudah lebih kecil dari ${req.resolutionPreset}, ukuran asli dipertahankan.`
          : undefined,
    };
  }

  const scale = targetShortSide / srcShortSide;
  return {
    width: toEvenDimension(srcW * scale),
    height: toEvenDimension(srcH * scale),
    upscaledPrevented: false,
  };
}

/**
 * Resolves effective input dimensions after crop and rotation before final scaling.
 */
export function resolveEffectiveSourceDimensions(
  metadata: Pick<VideoMetadata, 'displayWidth' | 'displayHeight'>,
  edl: Pick<EditDecisionList, 'crop' | 'transform'>
): { displayWidth: number; displayHeight: number } {
  let w = metadata.displayWidth;
  let h = metadata.displayHeight;

  if (edl.crop.enabled) {
    w = Math.max(2, Math.round(w * edl.crop.w));
    h = Math.max(2, Math.round(h * edl.crop.h));
  }

  if (edl.transform.rotate === 90 || edl.transform.rotate === 270) {
    const tmp = w;
    w = h;
    h = tmp;
  }

  return { displayWidth: w, displayHeight: h };
}

function parseExplicitAudioKbps(audioMode: AudioMode): number {
  switch (audioMode) {
    case '320k':
      return 320;
    case '256k':
      return 256;
    case '192k':
      return 192;
    case '128k':
      return 128;
    case '96k':
      return 96;
    case '64k':
      return 64;
    case 'mute':
      return 0;
    case 'auto':
      return 128;
  }
}

function chooseAdaptiveAudioKbps(totalBitrateKbps: number): number {
  if (totalBitrateKbps >= 650) return 128;
  if (totalBitrateKbps >= 300) return 96;
  if (totalBitrateKbps >= 140) return 64;
  if (totalBitrateKbps >= 80) return 48;
  return 32;
}

/**
 * Recommends a sharper lower resolution when bits-per-pixel drops too low for target size.
 */
export function recommendResolutionForBitrate(params: {
  effectiveSource: { displayWidth: number; displayHeight: number };
  targetAspect: AspectPreset;
  currentWidth: number;
  currentHeight: number;
  videoBitrateKbps: number;
  fps: number;
  targetSizeBytes: number;
  outputDuration: number;
}): ResolutionRecommendation | null {
  const {
    effectiveSource,
    targetAspect,
    currentWidth,
    currentHeight,
    videoBitrateKbps,
    fps,
    targetSizeBytes,
    outputDuration,
  } = params;

  const safeFps = Math.max(10, Math.min(60, fps || 30));
  const currentPixels = currentWidth * currentHeight;
  const currentBpp = (videoBitrateKbps * 1000) / (currentPixels * safeFps);

  // Above 0.055 bpp is already visually comfortable for H.264/HEVC
  if (currentBpp >= 0.055) return null;

  const candidates: Array<Exclude<ResolutionPreset, 'original' | 'custom'>> = [
    '1080p',
    '720p',
    '480p',
    '360p',
    '240p',
  ];

  let best: ResolutionRecommendation | null = null;
  for (const preset of candidates) {
    const dim = resolveOutputDimensions(effectiveSource, {
      resolutionPreset: preset,
      preventUpscale: true,
      targetAspect,
    });
    const candPixels = dim.width * dim.height;
    if (candPixels >= currentPixels * 0.92) continue;

    const candBpp = (videoBitrateKbps * 1000) / (candPixels * safeFps);
    const sizeMB = (targetSizeBytes / (1024 * 1024)).toFixed(1);
    const candidateRec: ResolutionRecommendation = {
      recommendedPreset: preset,
      recommendedWidth: dim.width,
      recommendedHeight: dim.height,
      currentBpp: Number(currentBpp.toFixed(4)),
      recommendedBpp: Number(candBpp.toFixed(4)),
      reason: `Untuk ${sizeMB} MB (${outputDuration.toFixed(1)} dtk), ${preset} (${dim.width}×${dim.height}) akan terlihat lebih tajam daripada ${currentWidth}×${currentHeight} yang terlalu terkompresi.`,
    };

    best = candidateRec;
    if (candBpp >= 0.068) {
      return candidateRec;
    }
  }

  return best;
}

/**
 * Calculates bitrate allocation, output dimensions, feasibility, resolution advice,
 * and warnings for both legacy ConversionRequest and v2 EditDecisionList.
 */
export function calculateBitratePlan(
  metadata: VideoMetadata,
  input: ConversionRequest | EditDecisionList
): BitratePlan {
  const edl = normalizeToEdl(input, metadata);
  const warnings: string[] = [];

  const trimmedDuration = Number(
    edl.segments.reduce((acc, s) => acc + Math.max(0, s.end - s.start), 0).toFixed(3)
  );
  const speed = edl.transform.speed || 1;
  const outputDuration = Number((trimmedDuration / speed).toFixed(3));

  const effectiveSource = resolveEffectiveSourceDimensions(metadata, edl);
  const dim = resolveOutputDimensions(effectiveSource, {
    resolutionPreset: edl.resolutionPreset,
    customWidth: edl.customWidth,
    customHeight: edl.customHeight,
    preventUpscale: edl.preventUpscale,
    targetAspect: edl.crop.targetAspect,
  });

  if (dim.warning) {
    warnings.push(dim.warning);
  }

  if (trimmedDuration < 0.1 || outputDuration < 0.1) {
    return {
      trimmedDuration: Math.max(0, trimmedDuration),
      outputDuration: Math.max(0, outputDuration),
      outputWidth: dim.width,
      outputHeight: dim.height,
      totalBitrateKbps: null,
      videoBitrateKbps: null,
      audioBitrateKbps: 0,
      includeAudio: false,
      twoPass: false,
      crf: null,
      estimatedOutputBytes: null,
      qualityTier: 'critical',
      recommendation: null,
      warnings,
      feasible: false,
      errorReason: 'Durasi potongan minimal adalah 0.1 detik.',
    };
  }

  const format = edl.output.format;
  const adv = resolveAdvancedSettings(edl.output.advanced);

  // Audio-only exports (MP3, M4A, Opus, WAV, FLAC)
  if (isAudioOnlyFormat(format)) {
    if (!metadata.hasAudio) {
      return {
        trimmedDuration,
        outputDuration,
        outputWidth: 0,
        outputHeight: 0,
        totalBitrateKbps: null,
        videoBitrateKbps: null,
        audioBitrateKbps: 0,
        includeAudio: false,
        twoPass: false,
        crf: null,
        estimatedOutputBytes: null,
        qualityTier: 'critical',
        recommendation: null,
        warnings,
        feasible: false,
        errorReason: 'Video sumber tidak memiliki track audio untuk diekstrak.',
      };
    }

    const lossless = format === 'wav' || format === 'flac';
    const pcmKbps = pcmBitrateKbps(adv.audioSampleRate, adv.audioChannels);
    let audioBitrateKbps = lossless
      ? pcmKbps
      : edl.audio.mode === 'mute' || edl.audio.mode === 'auto'
      ? 128
      : parseExplicitAudioKbps(edl.audio.mode);
    if (format === 'mp3') audioBitrateKbps = Math.min(320, audioBitrateKbps);
    // FLAC typically lands around 55-65% of raw PCM
    const effectiveKbps = format === 'flac' ? Math.round(pcmKbps * 0.6) : audioBitrateKbps;
    const estBytes = Math.round((effectiveKbps * 1000 * outputDuration) / 8 + 8192);

    return {
      trimmedDuration,
      outputDuration,
      outputWidth: 0,
      outputHeight: 0,
      totalBitrateKbps: effectiveKbps,
      videoBitrateKbps: null,
      audioBitrateKbps,
      includeAudio: true,
      twoPass: false,
      crf: null,
      estimatedOutputBytes: estBytes,
      qualityTier: lossless || audioBitrateKbps >= 128 ? 'high' : 'balanced',
      recommendation: null,
      warnings,
      feasible: true,
      rateControl: lossless ? 'lossless' : 'none',
      maxBitrateKbps: null,
    };
  }

  // Animated image exports (GIF, WebP)
  if (isAnimatedImageFormat(format)) {
    if (Math.max(dim.width, dim.height) > 720) {
      warnings.push(
        `Ekspor ${format.toUpperCase()} pada resolusi ${dim.width}×${dim.height} dapat menghasilkan file besar. Disarankan 480p atau 360p.`
      );
    }
    if (outputDuration > 20) {
      warnings.push(
        `Durasi ${outputDuration.toFixed(1)} detik cukup panjang untuk ${format.toUpperCase()}; pertimbangkan memotong lebih singkat.`
      );
    }

    return {
      trimmedDuration,
      outputDuration,
      outputWidth: dim.width,
      outputHeight: dim.height,
      totalBitrateKbps: null,
      videoBitrateKbps: null,
      audioBitrateKbps: 0,
      includeAudio: false,
      twoPass: false,
      crf: null,
      estimatedOutputBytes: null,
      qualityTier: 'balanced',
      recommendation: null,
      warnings,
      feasible: true,
      rateControl: 'none',
      maxBitrateKbps: null,
    };
  }

  const fpsForRate = Math.max(1, Math.min(120, edl.effects.fps ?? metadata.fps ?? 30));

  // Apple ProRes (MOV, intra-frame, fixed data rate per profile + PCM audio)
  if (format === 'prores') {
    const includeAudio = metadata.hasAudio && edl.audio.mode !== 'mute';
    const audioBitrateKbps = includeAudio ? pcmBitrateKbps(adv.audioSampleRate, adv.audioChannels) : 0;
    const pixelFactor = (dim.width * dim.height * fpsForRate) / (1920 * 1080 * 29.97);
    const videoKbps = Math.round(
      (PRORES_MBPS_1080P30[adv.proresProfile] ?? 220) * 1000 * Math.max(0.05, pixelFactor)
    );
    if (edl.output.split.enabled && edl.output.split.mode === 'size') {
      warnings.push('ProRes memakai data rate tetap; pecah berdasarkan ukuran hanya perkiraan.');
    }
    return {
      trimmedDuration,
      outputDuration,
      outputWidth: dim.width,
      outputHeight: dim.height,
      totalBitrateKbps: videoKbps + audioBitrateKbps,
      videoBitrateKbps: null,
      audioBitrateKbps,
      includeAudio,
      twoPass: false,
      crf: null,
      estimatedOutputBytes: Math.round(((videoKbps + audioBitrateKbps) * 1000 * outputDuration) / 8),
      qualityTier: 'high',
      recommendation: null,
      warnings,
      feasible: true,
      rateControl: 'intra',
      maxBitrateKbps: null,
    };
  }

  // CRF video export (mp4, hevc, av1, webm)
  if (edl.output.sizeMode === 'crf') {
    const crf = Math.min(40, Math.max(14, Math.round(edl.output.crf ?? 23)));
    const includeAudio = metadata.hasAudio && edl.audio.mode !== 'mute';
    const audioBitrateKbps = includeAudio ? parseExplicitAudioKbps(edl.audio.mode) : 0;

    return {
      trimmedDuration,
      outputDuration,
      outputWidth: dim.width,
      outputHeight: dim.height,
      totalBitrateKbps: null,
      videoBitrateKbps: null,
      audioBitrateKbps,
      includeAudio,
      twoPass: false,
      crf,
      estimatedOutputBytes: null,
      qualityTier: crf <= 20 ? 'high' : crf <= 25 ? 'balanced' : 'compressed',
      recommendation: null,
      warnings,
      feasible: true,
      rateControl: 'crf',
      maxBitrateKbps: null,
    };
  }

  // Explicit bitrate export (CBR / VBR 1-pass / VBR 2-pass)
  if (edl.output.sizeMode === 'bitrate') {
    const includeAudio = metadata.hasAudio && edl.audio.mode !== 'mute';
    const audioBitrateKbps = includeAudio ? parseExplicitAudioKbps(edl.audio.mode) : 0;
    const videoBitrateKbps = adv.targetBitrateKbps;
    const rate = adv.bitrateEncoding;
    const maxBitrateKbps =
      rate === 'cbr'
        ? videoBitrateKbps
        : adv.maxBitrateKbps && adv.maxBitrateKbps >= videoBitrateKbps
        ? adv.maxBitrateKbps
        : null;
    if (adv.maxBitrateKbps && adv.maxBitrateKbps < videoBitrateKbps && rate !== 'cbr') {
      warnings.push('Bitrate maksimum lebih kecil dari target; batas puncak diabaikan.');
    }

    const efficiency = codecEfficiencyFor(format);
    const pixelRatio720p = (dim.width * dim.height) / (1280 * 720);
    const normalizedKbps = (videoBitrateKbps * efficiency) / Math.max(pixelRatio720p, 0.15);
    const qualityTier: BitratePlan['qualityTier'] =
      normalizedKbps >= 1800
        ? 'high'
        : normalizedKbps >= 700
        ? 'balanced'
        : normalizedKbps >= 250
        ? 'compressed'
        : 'critical';
    if (qualityTier === 'critical') {
      warnings.push(
        `Bitrate ${videoBitrateKbps} kbps sangat rendah untuk ${dim.width}×${dim.height}; naikkan bitrate atau turunkan resolusi.`
      );
    }

    const overhead = 24 * 1024;
    return {
      trimmedDuration,
      outputDuration,
      outputWidth: dim.width,
      outputHeight: dim.height,
      totalBitrateKbps: videoBitrateKbps + audioBitrateKbps,
      videoBitrateKbps,
      audioBitrateKbps,
      includeAudio,
      twoPass: rate === 'vbr2',
      crf: null,
      estimatedOutputBytes: Math.round(
        ((videoBitrateKbps + audioBitrateKbps) * 1000 * outputDuration) / 8 + overhead
      ),
      qualityTier,
      recommendation: null,
      warnings,
      feasible: true,
      rateControl: rate,
      maxBitrateKbps,
    };
  }

  // Target-size video export (2-pass)
  const targetSizeBytes = Number(edl.output.targetSizeBytes) || 0;
  if (targetSizeBytes < 20 * 1024) {
    return {
      trimmedDuration,
      outputDuration,
      outputWidth: dim.width,
      outputHeight: dim.height,
      totalBitrateKbps: null,
      videoBitrateKbps: null,
      audioBitrateKbps: 0,
      includeAudio: false,
      twoPass: true,
      crf: null,
      estimatedOutputBytes: null,
      qualityTier: 'critical',
      recommendation: null,
      warnings,
      feasible: false,
      errorReason: 'Target ukuran file minimal adalah 20 KB.',
    };
  }

  // Reserve container muxing overhead (moov/mdat atoms + VBR margin)
  const safetyFactor = edl.output.strictMaxSize !== false ? 0.93 : 0.96;
  const fixedContainerOverhead = Math.min(targetSizeBytes * 0.03, 24 * 1024);
  const usableBytes = Math.max(0, targetSizeBytes * safetyFactor - fixedContainerOverhead);

  // FFmpeg bitrate units use decimal kilobits/sec (1k = 1000 bits/s)
  const totalBitrateKbps = Math.floor((usableBytes * 8) / (outputDuration * 1000));

  const includeAudio = metadata.hasAudio && edl.audio.mode !== 'mute';
  let audioBitrateKbps = 0;

  if (includeAudio) {
    if (edl.audio.mode === 'auto') {
      audioBitrateKbps = chooseAdaptiveAudioKbps(totalBitrateKbps);
      if (audioBitrateKbps <= 48) {
        warnings.push(
          `Budget ukuran sangat ketat; bitrate audio otomatis diturunkan ke ${audioBitrateKbps} kbps agar video tetap terbaca.`
        );
      }
    } else {
      audioBitrateKbps = parseExplicitAudioKbps(edl.audio.mode);
    }
  }

  const videoBitrateKbps = totalBitrateKbps - audioBitrateKbps;

  if (videoBitrateKbps < 25) {
    const minNeededBytes = Math.ceil(
      (((25 + audioBitrateKbps) * outputDuration * 1000) / 8 + fixedContainerOverhead) / safetyFactor
    );
    const minNeededMB = (minNeededBytes / (1024 * 1024)).toFixed(2);
    return {
      trimmedDuration,
      outputDuration,
      outputWidth: dim.width,
      outputHeight: dim.height,
      totalBitrateKbps,
      videoBitrateKbps: Math.max(0, videoBitrateKbps),
      audioBitrateKbps,
      includeAudio,
      twoPass: true,
      crf: null,
      estimatedOutputBytes: null,
      qualityTier: 'critical',
      recommendation: null,
      warnings,
      feasible: false,
      errorReason: `Target ukuran terlalu kecil untuk durasi ${outputDuration.toFixed(
        1
      )} detik. Minimal sekitar ${minNeededMB} MB (atau perpendek durasi / matikan audio).`,
      rateControl: 'target_size',
      maxBitrateKbps: null,
    };
  }

  // Evaluate visual quality relative to 720p pixel area (HEVC/VP9 ~30%, AV1 ~45% more efficient)
  const codecEfficiency = codecEfficiencyFor(format);
  const pixelRatio720p = (dim.width * dim.height) / (1280 * 720);
  const normalizedKbps = (videoBitrateKbps * codecEfficiency) / Math.max(pixelRatio720p, 0.15);

  let qualityTier: BitratePlan['qualityTier'];
  if (normalizedKbps >= 1800) {
    qualityTier = 'high';
  } else if (normalizedKbps >= 700) {
    qualityTier = 'balanced';
  } else if (normalizedKbps >= 250) {
    qualityTier = 'compressed';
  } else {
    qualityTier = 'critical';
    warnings.push(
      `Bitrate video (${videoBitrateKbps} kbps) sangat rendah untuk resolusi ${dim.width}×${dim.height}. Disarankan menurunkan resolusi (mis. 480p/360p) atau menaikkan target ukuran.`
    );
  }

  const recommendation = recommendResolutionForBitrate({
    effectiveSource,
    targetAspect: edl.crop.targetAspect,
    currentWidth: dim.width,
    currentHeight: dim.height,
    videoBitrateKbps: Math.round(videoBitrateKbps * codecEfficiency),
    fps: edl.effects.fps ?? metadata.fps,
    targetSizeBytes,
    outputDuration,
  });

  const estimatedOutputBytes = Math.round(
    ((videoBitrateKbps + audioBitrateKbps) * 1000 * outputDuration) / 8 + fixedContainerOverhead
  );

  return {
    trimmedDuration,
    outputDuration,
    outputWidth: dim.width,
    outputHeight: dim.height,
    totalBitrateKbps,
    videoBitrateKbps,
    audioBitrateKbps,
    includeAudio,
    twoPass: true,
    crf: null,
    estimatedOutputBytes,
    qualityTier,
    recommendation,
    warnings,
    feasible: true,
    rateControl: 'target_size',
    maxBitrateKbps: null,
  };
}
