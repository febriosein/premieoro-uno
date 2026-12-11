import { getSequenceDuration } from '../state/sequenceStore';
import type { SequenceState } from '../types/sequence';
import {
  codecEfficiencyFor,
  pcmBitrateKbps,
  PRORES_MBPS_1080P30,
  resolveAdvancedSettings,
} from './exportSettings';
import type {
  AspectPreset,
  AudioMode,
  BitratePlan,
  EditDecisionList,
  ExportFormat,
  ResolutionPreset,
  ResolutionRecommendation,
  VideoMetadata,
} from '../types/video';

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
const ANIMATED_IMAGE_FORMATS = new Set<ExportFormat>(['gif', 'webp']);

export function isAudioOnlyFormat(format: ExportFormat): boolean {
  return AUDIO_ONLY_FORMATS.has(format);
}

export function isAnimatedImageFormat(format: ExportFormat): boolean {
  return ANIMATED_IMAGE_FORMATS.has(format);
}

export function toEvenDimension(value: number): number {
  const clamped = Math.max(2, Math.round(value));
  return Math.max(2, Math.round(clamped / 2) * 2);
}

export function resolveOutputDimensions(
  metadata: Pick<VideoMetadata, 'displayWidth' | 'displayHeight'>,
  req: {
    resolutionPreset: ResolutionPreset;
    customWidth?: number;
    customHeight?: number;
    preventUpscale?: boolean;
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
      return { width: toEvenDimension(rawW), height: toEvenDimension(rawH), upscaledPrevented: false };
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
    return { width: toEvenDimension(srcW), height: toEvenDimension(srcH), upscaledPrevented: false };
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
 * Mirrors server EDL bitrate calculation + resolution recommendation in real time.
 */
export function computeBitratePreview(
  metadata: VideoMetadata,
  edl: EditDecisionList
): BitratePlan {
  const warnings: string[] = [];

  const trimmedDuration = Number(
    edl.segments.reduce((acc, s) => acc + Math.max(0, s.end - s.start), 0).toFixed(3)
  );
  const speed = edl.transform.speed || 1;
  const outputDuration = Number((trimmedDuration / speed).toFixed(3));

  let effW = metadata.displayWidth;
  let effH = metadata.displayHeight;
  if (edl.crop.enabled) {
    effW = Math.max(2, Math.round(effW * edl.crop.w));
    effH = Math.max(2, Math.round(effH * edl.crop.h));
  }
  if (edl.transform.rotate === 90 || edl.transform.rotate === 270) {
    const tmp = effW;
    effW = effH;
    effH = tmp;
  }

  const effectiveSource = { displayWidth: effW, displayHeight: effH };
  const dim = resolveOutputDimensions(effectiveSource, {
    resolutionPreset: edl.resolutionPreset,
    customWidth: edl.customWidth,
    customHeight: edl.customHeight,
    preventUpscale: edl.preventUpscale,
    targetAspect: edl.crop.targetAspect,
  });

  if (dim.warning) warnings.push(dim.warning);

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

  if (isAnimatedImageFormat(format)) {
    if (Math.max(dim.width, dim.height) > 720) {
      warnings.push(
        `Ekspor ${format.toUpperCase()} pada ${dim.width}×${dim.height} bisa menghasilkan file besar. Disarankan 480p/360p.`
      );
    }
    if (outputDuration > 20) {
      warnings.push(
        `Durasi ${outputDuration.toFixed(1)} dtk cukup panjang untuk ${format.toUpperCase()}; pertimbangkan memotong lebih singkat.`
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

  // Apple ProRes (intra-frame, fixed data rate per profile + PCM audio)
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

  // Explicit bitrate (CBR / VBR 1-pass / VBR 2-pass)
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
    const pixelRatio = (dim.width * dim.height) / (1280 * 720);
    const normalized = (videoBitrateKbps * efficiency) / Math.max(pixelRatio, 0.15);
    const qualityTier: BitratePlan['qualityTier'] =
      normalized >= 1800 ? 'high' : normalized >= 700 ? 'balanced' : normalized >= 250 ? 'compressed' : 'critical';
    if (qualityTier === 'critical') {
      warnings.push(
        `Bitrate ${videoBitrateKbps} kbps sangat rendah untuk ${dim.width}×${dim.height}; naikkan bitrate atau turunkan resolusi.`
      );
    }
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
        ((videoBitrateKbps + audioBitrateKbps) * 1000 * outputDuration) / 8 + 24 * 1024
      ),
      qualityTier,
      recommendation: null,
      warnings,
      feasible: true,
      rateControl: rate,
      maxBitrateKbps,
    };
  }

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

  const safetyFactor = edl.output.strictMaxSize !== false ? 0.93 : 0.96;
  const fixedContainerOverhead = Math.min(targetSizeBytes * 0.03, 24 * 1024);
  const usableBytes = Math.max(0, targetSizeBytes * safetyFactor - fixedContainerOverhead);
  const totalBitrateKbps = Math.floor((usableBytes * 8) / (outputDuration * 1000));

  const includeAudio = metadata.hasAudio && edl.audio.mode !== 'mute';
  let audioBitrateKbps = 0;

  if (includeAudio) {
    if (edl.audio.mode === 'auto') {
      audioBitrateKbps = chooseAdaptiveAudioKbps(totalBitrateKbps);
      if (audioBitrateKbps <= 48) {
        warnings.push(
          `Budget ukuran sangat ketat; bitrate audio otomatis diturunkan ke ${audioBitrateKbps} kbps.`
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
      )} detik. Minimal sekitar ${minNeededMB} MB (atau perpendek durasi / matikan audio / aktifkan Pecah Otomatis).`,
    };
  }

  const codecEfficiency = codecEfficiencyFor(format);
  const pixelRatio720p = (dim.width * dim.height) / (1280 * 720);
  const normalizedKbps = (videoBitrateKbps * codecEfficiency) / Math.max(pixelRatio720p, 0.15);

  let qualityTier: BitratePlan['qualityTier'];
  if (normalizedKbps >= 1800) qualityTier = 'high';
  else if (normalizedKbps >= 700) qualityTier = 'balanced';
  else if (normalizedKbps >= 250) qualityTier = 'compressed';
  else {
    qualityTier = 'critical';
    warnings.push(
      `Bitrate video (${videoBitrateKbps} kbps) sangat rendah untuk ${dim.width}×${dim.height}.`
    );
  }

  // Resolution advisor
  const safeFps = Math.max(10, Math.min(60, edl.effects.fps ?? metadata.fps ?? 30));
  const currentPixels = dim.width * dim.height;
  const currentBpp = (videoBitrateKbps * codecEfficiency * 1000) / (currentPixels * safeFps);
  let recommendation: ResolutionRecommendation | null = null;

  if (currentBpp < 0.055) {
    const candidates: Array<Exclude<ResolutionPreset, 'original' | 'custom'>> = [
      '1080p',
      '720p',
      '480p',
      '360p',
      '240p',
    ];
    for (const preset of candidates) {
      const cDim = resolveOutputDimensions(effectiveSource, {
        resolutionPreset: preset,
        preventUpscale: true,
        targetAspect: edl.crop.targetAspect,
      });
      const cPixels = cDim.width * cDim.height;
      if (cPixels >= currentPixels * 0.92) continue;
      const cBpp = (videoBitrateKbps * codecEfficiency * 1000) / (cPixels * safeFps);
      const sizeMB = (targetSizeBytes / (1024 * 1024)).toFixed(1);
      recommendation = {
        recommendedPreset: preset,
        recommendedWidth: cDim.width,
        recommendedHeight: cDim.height,
        currentBpp: Number(currentBpp.toFixed(4)),
        recommendedBpp: Number(cBpp.toFixed(4)),
        reason: `Untuk ${sizeMB} MB (${outputDuration.toFixed(1)} dtk), ${preset} (${cDim.width}×${cDim.height}) akan terlihat lebih tajam daripada ${dim.width}×${dim.height} yang terlalu terkompresi.`,
      };
      if (cBpp >= 0.068) break;
    }
  }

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

/**
 * Projects a multi-track SequenceState into a compatible EditDecisionList
 * for panels like ExportPanel, DestinationWizard, and batch templates.
 */
export function sequenceToCompatEdl(
  sequence: SequenceState,
  primaryMeta: VideoMetadata
): EditDecisionList {
  const totalDur = getSequenceDuration(sequence);
  const useInOut =
    sequence.settings.output.exportRange === 'in_out' &&
    sequence.workAreaIn !== null &&
    sequence.workAreaOut !== null &&
    sequence.workAreaOut > sequence.workAreaIn + 0.1;

  const start = useInOut ? Math.max(0, sequence.workAreaIn!) : 0;
  const end = useInOut ? Math.min(totalDur, sequence.workAreaOut!) : totalDur;
  const windowDur = Math.max(0.1, Number((end - start).toFixed(3)));

  return {
    segments: [{ id: 'seq-win', start: 0, end: windowDur }],
    resolutionPreset: sequence.settings.resolutionPreset,
    customWidth: sequence.settings.customWidth ?? primaryMeta.displayWidth,
    customHeight: sequence.settings.customHeight ?? primaryMeta.displayHeight,
    preventUpscale: sequence.settings.preventUpscale,
    crop: sequence.settings.crop,
    transform: { rotate: 0, flipH: false, flipV: false, speed: 1 },
    effects: sequence.settings.effects,
    audio: sequence.settings.audio,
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
      enabled: sequence.settings.subtitleEnabled,
      fileName: sequence.settings.subtitleFileName,
      style: sequence.settings.subtitleStyle,
    },
    output: {
      format: sequence.settings.output.format,
      sizeMode: sequence.settings.output.sizeMode,
      targetSizeBytes: sequence.settings.output.targetSizeBytes,
      strictMaxSize: sequence.settings.output.strictMaxSize,
      crf: sequence.settings.output.crf,
      useGpu: sequence.settings.output.useGpu,
      split: sequence.settings.output.split,
      advanced: sequence.settings.output.advanced,
    },
    platformPresetId: sequence.settings.platformPresetId,
  };
}

/**
 * Computes real-time BitratePlan for a multi-track Premiere Sequence.
 */
export function computeSequenceBitratePreview(
  sequence: SequenceState,
  primaryMeta: VideoMetadata
): BitratePlan {
  const tracksById = new Map(sequence.tracks.map((t) => [t.id, t]));
  const anySolo = sequence.tracks.some((t) => t.kind === 'audio' && t.solo);
  const hasAudibleAudio = sequence.clips.some((c) => {
    if (c.disabled || c.kind !== 'audio') return false;
    const tr = tracksById.get(c.trackId);
    if (!tr || tr.muted) return false;
    if (anySolo && !tr.solo) return false;
    return true;
  });

  const compatEdl = sequenceToCompatEdl(sequence, primaryMeta);
  const syntheticMeta: VideoMetadata = {
    ...primaryMeta,
    duration: Math.max(0.1, compatEdl.segments[0].end),
    displayWidth: primaryMeta.displayWidth || 1280,
    displayHeight: primaryMeta.displayHeight || 720,
    width: primaryMeta.width || 1280,
    height: primaryMeta.height || 720,
    fps: primaryMeta.fps || 30,
    hasAudio: hasAudibleAudio,
  };

  return computeBitratePreview(syntheticMeta, compatEdl);
}
