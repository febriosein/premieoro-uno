import fs from 'node:fs';
import type {
  BitratePlan,
  SequenceAppliedEffectPayload,
  SequenceClipPayload,
  SequenceExportPayload,
  SequenceKeyframe,
  TextPosition,
  VideoMetadata,
} from '../types.js';
import {
  calculateBitratePlan,
  isAudioOnlyFormat,
  toEvenDimension,
} from './bitrateCalculator.js';
import {
  buildAtempoFilters,
  escapeDrawtext,
  escapeFfmpegFilterPath,
} from './filterGraphBuilder.js';

export interface MediaSourceEntry {
  filePath: string;
  metadata: VideoMetadata;
}

export interface CompiledSequenceGraph {
  inputArgs: string[];
  filterComplex: string;
  videoMap: string | null;
  audioMap: string | null;
  sequenceStart: number;
  sequenceEnd: number;
  sequenceDuration: number;
  hasAnyAudio: boolean;
}

function getClipOutDuration(clip: SequenceClipPayload): number {
  return Math.max(0.05, (clip.sourceOut - clip.sourceIn) / Math.max(0.25, clip.speed || 1));
}

function resolveSystemFontPath(): string | null {
  const candidates =
    process.platform === 'win32'
      ? [
          'C:/Windows/Fonts/segoeui.ttf',
          'C:/Windows/Fonts/arial.ttf',
          'C:/Windows/Fonts/calibri.ttf',
        ]
      : [
          '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
          '/System/Library/Fonts/Helvetica.ttc',
        ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return null;
}

function getTextPosExpr(pos: TextPosition): { x: string; y: string } {
  switch (pos) {
    case 'top-left':
      return { x: '28', y: '28' };
    case 'top-center':
      return { x: '(w-text_w)/2', y: '28' };
    case 'top-right':
      return { x: 'w-text_w-28', y: '28' };
    case 'center':
      return { x: '(w-text_w)/2', y: '(h-text_h)/2' };
    case 'bottom-left':
      return { x: '28', y: 'h-text_h-32' };
    case 'bottom-center':
      return { x: '(w-text_w)/2', y: 'h-text_h-32' };
    default:
      return { x: 'w-text_w-28', y: 'h-text_h-32' };
  }
}

function hexToFfmpegColor(hex: string | undefined, fallback = '000000'): string {
  const clean = (hex ?? '').replace(/^#/, '');
  return /^[0-9a-fA-F]{6}$/.test(clean) ? `0x${clean}` : `0x${fallback}`;
}

/**
 * Builds an FFmpeg mathematical expression for any keyframed property supporting
 * Linear, Ease In (cubic), Ease Out (cubic), Auto Bezier / Ease In-Out (Hermite), and Hold.
 */
export function buildAnimatedExpr(
  keyframes: SequenceKeyframe[] | undefined,
  fallbackValue: number,
  timeVar: 't' | 'T' = 't',
  timeOffset = 0,
  scaleFactor = 1
): string | null {
  if (!keyframes || keyframes.length === 0) return null;
  const sorted = [...keyframes]
    .map((k) => ({
      time: Math.max(0, k.time - timeOffset),
      value: k.value * scaleFactor,
      interpolation: k.interpolation ?? 'linear',
    }))
    .sort((a, b) => a.time - b.time);

  if (sorted.length === 1) {
    return sorted[0].value.toFixed(4);
  }

  const buildPiece = (idx: number): string => {
    if (idx >= sorted.length - 1) {
      return sorted[sorted.length - 1].value.toFixed(4);
    }
    const a = sorted[idx];
    const b = sorted[idx + 1];
    const dt = Math.max(0.01, b.time - a.time);
    const dv = b.value - a.value;
    const u = `((${timeVar}-${a.time.toFixed(3)})/${dt.toFixed(4)})`;

    let segExpr: string;
    if (a.interpolation === 'hold') {
      segExpr = a.value.toFixed(4);
    } else if (a.interpolation === 'ease_in') {
      segExpr = `(${a.value.toFixed(4)}+(${dv.toFixed(4)})*pow(${u},3))`;
    } else if (a.interpolation === 'ease_out') {
      segExpr = `(${a.value.toFixed(4)}+(${dv.toFixed(4)})*(1-pow(1-${u},3)))`;
    } else if (a.interpolation === 'ease_in_out') {
      segExpr = `(${a.value.toFixed(4)}+(${dv.toFixed(4)})*(3*pow(${u},2)-2*pow(${u},3)))`;
    } else {
      const slope = dv / dt;
      segExpr = `(${a.value.toFixed(4)}+(${slope.toFixed(4)})*(${timeVar}-${a.time.toFixed(3)}))`;
    }

    return `if(lt(${timeVar},${b.time.toFixed(3)}),${segExpr},${buildPiece(idx + 1)})`;
  };

  void fallbackValue;
  const first = sorted[0];
  return `if(lt(${timeVar},${first.time.toFixed(3)}),${first.value.toFixed(4)},${buildPiece(0)})`;
}

/**
 * Builds an FFmpeg piecewise opacity expression (0..1) from Effect Controls / Pen Tool keyframes.
 */
export function buildOpacityKeyframeExpr(
  keyframes: SequenceKeyframe[],
  fallbackPct: number,
  timeOffset = 0
): string | null {
  const expr = buildAnimatedExpr(keyframes, fallbackPct / 100, 'T', timeOffset, 0.01);
  if (!expr) return null;
  return `clip(${expr},0,1)`;
}

/**
 * Builds an FFmpeg dB volume expression from Effect Controls / Pen Tool keyframes.
 */
export function buildVolumeKeyframeExpr(
  keyframes: SequenceKeyframe[],
  fallbackDb: number,
  timeOffset = 0
): string | null {
  if (keyframes.length === 0) {
    if (Math.abs(fallbackDb) < 0.05) return null;
    return `${fallbackDb.toFixed(1)}dB`;
  }
  const sorted = [...keyframes].sort((a, b) => a.time - b.time);
  if (sorted.length === 1) {
    const db = sorted[0].value;
    return Math.abs(db) < 0.05 ? null : `${db.toFixed(1)}dB`;
  }
  const dbExpr = buildAnimatedExpr(sorted, fallbackDb, 't', timeOffset, 1);
  if (!dbExpr) return null;
  return `pow(10,(${dbExpr})/20)`;
}

function mapBlendModeToFfmpeg(mode: string | undefined): string | null {
  switch (mode) {
    case 'multiply':
      return 'multiply';
    case 'screen':
      return 'screen';
    case 'overlay':
      return 'overlay';
    case 'darken':
      return 'darken';
    case 'lighten':
      return 'lighten';
    case 'hard_light':
      return 'hardlight';
    case 'soft_light':
      return 'softlight';
    case 'difference':
      return 'difference';
    case 'exclusion':
      return 'exclusion';
    default:
      return null;
  }
}

/**
 * Compiles a clip's applied video effects stack (Lumetri Color, Gaussian Blur, Crop, Ultra Key,
 * Sharpen, Film Grain) into FFmpeg filter expressions in stack order.
 */
export function buildAppliedVideoEffectsFilters(
  effects: SequenceAppliedEffectPayload[] | undefined
): string[] {
  if (!effects || effects.length === 0) return [];
  const filters: string[] = [];

  for (const fx of effects) {
    if (!fx.enabled || fx.category !== 'video') continue;
    const num = (k: string, def = 0) => Number(fx.params[k] ?? def) || 0;

    if (fx.type === 'lumetri_color') {
      const temp = num('temperature', 0);
      const tint = num('tint', 0);
      const exposure = num('exposure', 0);
      const contrast = num('contrast', 0);
      const highlights = num('highlights', 0);
      const shadows = num('shadows', 0);
      const saturation = num('saturation', 100);
      const fadeFilm = num('fadeFilm', 0);
      const sharpen = num('sharpen', 0);
      const vignette = num('vignette', 0);

      if (Math.abs(temp) > 2) {
        // Premiere temperature (-100 cool .. +100 warm) -> colortemperature Kelvin (2500..11500)
        const kelvin = Math.round(Math.max(2000, Math.min(12000, 6500 - temp * 35)));
        filters.push(`colortemperature=temperature=${kelvin}`);
      }

      const eqBright = Math.max(-0.8, Math.min(0.8, exposure * 0.18 + fadeFilm * 0.0012));
      const eqContrast = Math.max(0.2, Math.min(2.5, 1 + contrast / 100 - fadeFilm * 0.003));
      const eqSat = Math.max(0, Math.min(3, saturation / 100));
      if (
        Math.abs(eqBright) > 0.005 ||
        Math.abs(eqContrast - 1) > 0.01 ||
        Math.abs(eqSat - 1) > 0.01
      ) {
        filters.push(
          `eq=brightness=${eqBright.toFixed(3)}:contrast=${eqContrast.toFixed(3)}:saturation=${eqSat.toFixed(3)}`
        );
      }

      if (Math.abs(tint) > 2 || Math.abs(highlights) > 2 || Math.abs(shadows) > 2) {
        const gm = Math.max(-0.5, Math.min(0.5, -tint / 220)).toFixed(3);
        const hAdj = Math.max(-0.4, Math.min(0.4, highlights / 250)).toFixed(3);
        const sAdj = Math.max(-0.4, Math.min(0.4, shadows / 250)).toFixed(3);
        filters.push(
          `colorbalance=gm=${gm}:rh=${hAdj}:gh=${hAdj}:bh=${hAdj}:rs=${sAdj}:gs=${sAdj}:bs=${sAdj}`
        );
      }

      if (sharpen > 1) {
        const lumaAmt = Math.min(2.5, (sharpen / 100) * 2.0).toFixed(2);
        filters.push(`unsharp=5:5:${lumaAmt}:5:5:0`);
      }

      if (Math.abs(vignette) > 2) {
        const angle = Math.max(0.15, Math.min(1.4, (Math.abs(vignette) / 100) * 1.1)).toFixed(3);
        const mode = vignette < 0 ? 'forward' : 'backward';
        filters.push(`vignette=angle=${angle}:mode=${mode}`);
      }
    } else if (fx.type === 'gaussian_blur') {
      const blur = Math.max(0, num('blurriness', 0));
      if (blur > 0.2) {
        const sigma = Number((blur * 0.45).toFixed(2));
        const dim = String(fx.params.dimensions ?? 'both');
        if (dim === 'horizontal') filters.push(`gblur=sigma=${sigma}:sigmaV=0`);
        else if (dim === 'vertical') filters.push(`gblur=sigma=0.01:sigmaV=${sigma}`);
        else filters.push(`gblur=sigma=${sigma}`);
      }
    } else if (fx.type === 'sharpen') {
      const amt = Math.max(0, num('amount', 0));
      if (amt > 1) {
        filters.push(`unsharp=5:5:${Math.min(3, (amt / 100) * 2.5).toFixed(2)}:5:5:0`);
      }
    } else if (fx.type === 'crop') {
      const l = Math.max(0, Math.min(0.9, num('left', 0) / 100));
      const t = Math.max(0, Math.min(0.9, num('top', 0) / 100));
      const r = Math.max(0, Math.min(0.9, num('right', 0) / 100));
      const b = Math.max(0, Math.min(0.9, num('bottom', 0) / 100));
      if (l + r < 0.96 && t + b < 0.96 && (l > 0 || t > 0 || r > 0 || b > 0)) {
        const wFrac = (1 - l - r).toFixed(4);
        const hFrac = (1 - t - b).toFixed(4);
        filters.push(`crop=iw*${wFrac}:ih*${hFrac}:iw*${l.toFixed(4)}:ih*${t.toFixed(4)}`);
      }
    } else if (fx.type === 'ultra_key') {
      const col = hexToFfmpegColor(String(fx.params.keyColor ?? '#00b140'), '00b140');
      const sim = Math.max(0.01, Math.min(0.7, num('similarity', 0.18))).toFixed(3);
      const blend = Math.max(0, Math.min(0.6, num('blend', 0.08))).toFixed(3);
      const spill = num('spillSuppression', 45);
      filters.push('format=rgba');
      filters.push(`chromakey=color=${col}:similarity=${sim}:blend=${blend}`);
      if (spill > 5) {
        // Choose green or blue despill depending on key color
        const cleanHex = String(fx.params.keyColor ?? '00b140').replace(/^#/, '');
        const gVal = parseInt(cleanHex.slice(2, 4) || 'b1', 16);
        const bVal = parseInt(cleanHex.slice(4, 6) || '40', 16);
        const despillType = bVal > gVal ? 'blue' : 'green';
        filters.push(`despill=type=${despillType}:mix=${Math.min(1, spill / 100).toFixed(2)}`);
      }
    } else if (fx.type === 'film_grain') {
      const amt = Math.max(0, Math.min(60, Math.round(num('amount', 0))));
      if (amt > 0) {
        filters.push(`noise=alls=${amt}:allf=t+u`);
      }
    }
  }

  return filters;
}

/**
 * Compiles a clip's fixed audio (Channel Volume + Panner) and applied audio FX stack
 * (Parametric EQ, Lowpass/Highpass, Compressor, DeNoise FFT, Studio Echo, Loudness Normalizer).
 */
export function buildAppliedAudioEffectsFilters(
  clip: SequenceClipPayload
): string[] {
  const filters: string[] = [];
  const fa = clip.fixedAudio;

  // Fixed Channel Volume + Stereo Panner
  const chOn = fa?.channelVolumeEnabled !== false;
  const panOn = fa?.pannerEnabled !== false;
  const leftDb = chOn ? fa?.leftDb ?? 0 : 0;
  const rightDb = chOn ? fa?.rightDb ?? 0 : 0;
  const bal = panOn ? Math.max(-100, Math.min(100, fa?.balance ?? 0)) : 0;

  if (Math.abs(leftDb) > 0.05 || Math.abs(rightDb) > 0.05 || Math.abs(bal) > 0.5) {
    const panL = bal > 0 ? 1 - bal / 100 : 1;
    const panR = bal < 0 ? 1 + bal / 100 : 1;
    const gL = (leftDb <= -47.5 ? 0 : Math.pow(10, leftDb / 20)) * panL;
    const gR = (rightDb <= -47.5 ? 0 : Math.pow(10, rightDb / 20)) * panR;
    filters.push(`pan=stereo|c0=${gL.toFixed(4)}*c0|c1=${gR.toFixed(4)}*c1`);
  }

  for (const fx of clip.appliedEffects ?? []) {
    if (!fx.enabled || fx.category !== 'audio') continue;
    const num = (k: string, def = 0) => Number(fx.params[k] ?? def) || 0;

    if (fx.type === 'parametric_eq') {
      const lowG = num('lowGain', 0);
      const midF = Math.max(200, Math.min(6000, Math.round(num('midFreq', 1200))));
      const midG = num('midGain', 0);
      const highG = num('highGain', 0);
      if (Math.abs(lowG) > 0.1) filters.push(`equalizer=f=100:t=q:w=1.0:g=${lowG.toFixed(1)}`);
      if (Math.abs(midG) > 0.1) filters.push(`equalizer=f=${midF}:t=q:w=1.2:g=${midG.toFixed(1)}`);
      if (Math.abs(highG) > 0.1) filters.push(`equalizer=f=6000:t=q:w=1.0:g=${highG.toFixed(1)}`);
    } else if (fx.type === 'lowpass_filter') {
      const cut = Math.max(100, Math.min(19000, Math.round(num('cutoff', 1200))));
      filters.push(`lowpass=f=${cut}`);
    } else if (fx.type === 'highpass_filter') {
      const cut = Math.max(30, Math.min(6000, Math.round(num('cutoff', 120))));
      filters.push(`highpass=f=${cut}`);
    } else if (fx.type === 'compressor') {
      const thrDb = Math.max(-50, Math.min(-1, num('threshold', -18)));
      const thrLin = Math.max(0.001, Math.min(1, Math.pow(10, thrDb / 20)));
      const ratio = Math.max(1, Math.min(20, num('ratio', 4)));
      const atk = Math.max(1, Math.min(200, num('attack', 10)));
      const rel = Math.max(20, Math.min(1000, num('release', 150)));
      const makeupLin = Math.max(1, Math.min(16, Math.pow(10, num('makeup', 0) / 20)));
      filters.push(
        `acompressor=threshold=${thrLin.toFixed(4)}:ratio=${ratio.toFixed(1)}:attack=${atk}:release=${rel}:makeup=${makeupLin.toFixed(3)}`
      );
    } else if (fx.type === 'denoise_fft') {
      const nf = Math.max(-50, Math.min(-15, Math.round(num('noiseFloor', -25))));
      filters.push(`afftdn=nf=${nf}`);
    } else if (fx.type === 'studio_echo') {
      const delayMs = Math.max(40, Math.min(900, Math.round(num('delayMs', 260))));
      const decay = Math.max(0.05, Math.min(0.8, num('decay', 0.35))).toFixed(2);
      filters.push(`aecho=0.8:0.88:${delayMs}:${decay}`);
    } else if (fx.type === 'loudness_normalize') {
      const lufs = Math.max(-24, Math.min(-12, Math.round(num('targetLufs', -16))));
      filters.push(`loudnorm=I=${lufs}:TP=-1.5:LRA=11`);
    }
  }

  return filters;
}

/**
 * Computes sequence window [start, end] and total duration for a SequenceExportPayload.
 */
export function computeSequenceWindow(payload: SequenceExportPayload): {
  start: number;
  end: number;
  duration: number;
} {
  let maxEnd = 0;
  for (const clip of payload.clips) {
    if (clip.disabled) continue;
    const clipEnd = clip.timelineStart + getClipOutDuration(clip);
    if (clipEnd > maxEnd) maxEnd = clipEnd;
  }

  const useInOut =
    payload.settings.output.exportRange === 'in_out' &&
    payload.workAreaIn !== null &&
    payload.workAreaOut !== null &&
    payload.workAreaOut > payload.workAreaIn + 0.1;

  const start = useInOut ? Math.max(0, payload.workAreaIn!) : 0;
  const end = useInOut ? Math.min(maxEnd, payload.workAreaOut!) : maxEnd;
  const duration = Number(Math.max(0, end - start).toFixed(3));
  return { start: Number(start.toFixed(3)), end: Number(end.toFixed(3)), duration };
}

/**
 * Computes BitratePlan for a multi-track sequence using the unified bitrateCalculator.
 */
export function calculateSequenceBitratePlan(
  payload: SequenceExportPayload,
  primaryMeta: VideoMetadata
): BitratePlan {
  const win = computeSequenceWindow(payload);
  const tracksById = new Map(payload.tracks.map((t) => [t.id, t]));
  const anySolo = payload.tracks.some((t) => t.kind === 'audio' && t.solo);
  const hasAudibleAudio = payload.clips.some((c) => {
    if (c.disabled || c.kind !== 'audio') return false;
    const tr = tracksById.get(c.trackId);
    if (!tr || tr.muted) return false;
    if (anySolo && !tr.solo) return false;
    return true;
  });

  const syntheticMeta: VideoMetadata = {
    ...primaryMeta,
    duration: Math.max(0.1, win.duration),
    displayWidth: primaryMeta.displayWidth || 1280,
    displayHeight: primaryMeta.displayHeight || 720,
    width: primaryMeta.width || 1280,
    height: primaryMeta.height || 720,
    fps: primaryMeta.fps || 30,
    hasAudio: hasAudibleAudio,
  };

  return calculateBitratePlan(syntheticMeta, {
    segments: [{ id: 'seq', start: 0, end: win.duration }],
    resolutionPreset: payload.settings.resolutionPreset,
    customWidth: payload.settings.customWidth,
    customHeight: payload.settings.customHeight,
    preventUpscale: payload.settings.preventUpscale,
    crop: payload.settings.crop,
    transform: { rotate: 0, flipH: false, flipV: false, speed: 1 },
    effects: payload.settings.effects,
    audio: payload.settings.audio,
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
      enabled: payload.settings.subtitleEnabled,
      fileName: payload.settings.subtitleFileName,
      style: payload.settings.subtitleStyle,
    },
    output: payload.settings.output,
  });
}

/**
 * Pure multi-input compiler translating a full Premiere Pro multi-track Sequence + Effect Controls
 * (Motion Keyframes, Opacity/Masks/Blend Modes, Lumetri Color, Video FX, Audio FX, Transitions, Captions)
 * into a single deterministic FFmpeg -filter_complex graph.
 */
export function compileSequenceFilterGraph(options: {
  payload: SequenceExportPayload;
  mediaMap: Map<string, MediaSourceEntry>;
  plan: BitratePlan;
  includeAudioStream: boolean;
  subtitleAssPath?: string | null;
  overrideWindow?: { start: number; end: number };
}): CompiledSequenceGraph {
  const { payload, mediaMap, plan, includeAudioStream } = options;
  const win = options.overrideWindow
    ? {
        start: options.overrideWindow.start,
        end: options.overrideWindow.end,
        duration: Number(Math.max(0.1, options.overrideWindow.end - options.overrideWindow.start).toFixed(3)),
      }
    : computeSequenceWindow(payload);

  const audioOnly = isAudioOnlyFormat(payload.settings.output.format);
  const tracksById = new Map(payload.tracks.map((t) => [t.id, t]));
  const anySolo = payload.tracks.some((t) => t.kind === 'audio' && t.solo);

  const activeClips = payload.clips.filter((c) => {
    if (c.disabled) return false;
    const cEnd = c.timelineStart + getClipOutDuration(c);
    if (cEnd <= win.start + 0.02 || c.timelineStart >= win.end - 0.02) return false;
    const tr = tracksById.get(c.trackId);
    if (!tr) return false;
    if (c.kind === 'video' || c.kind === 'text') {
      if (audioOnly || !tr.visible) return false;
    } else if (c.kind === 'audio') {
      if (!includeAudioStream || tr.muted) return false;
      if (anySolo && !tr.solo) return false;
    }
    return true;
  });

  // Collect unique media inputs
  const inputIdxByJob = new Map<string, number>();
  const inputArgs: string[] = ['-y'];
  for (const clip of activeClips) {
    if (!clip.mediaJobId) continue;
    if (!inputIdxByJob.has(clip.mediaJobId)) {
      const entry = mediaMap.get(clip.mediaJobId);
      if (!entry) continue;
      inputIdxByJob.set(clip.mediaJobId, inputIdxByJob.size);
      inputArgs.push('-i', entry.filePath);
    }
  }

  const chains: string[] = [];
  let finalVideoMap: string | null = null;
  let finalAudioMap: string | null = null;

  // 1. Video compositing pipeline (bottom-up track order: V1 -> V2 -> V3)
  if (!audioOnly) {
    const outW = plan.outputWidth || 1280;
    const outH = plan.outputHeight || 720;
    const fps = payload.settings.effects.fps || 30;
    const videoTracksBottomUp = [...payload.tracks]
      .filter((t) => t.kind === 'video')
      .reverse();
    const trackOrder = new Map(videoTracksBottomUp.map((t, i) => [t.id, i]));

    chains.push(
      `color=c=black:s=${outW}x${outH}:d=${win.duration.toFixed(3)}:r=${fps},format=rgba[vcanvas0]`
    );
    let canvasLabel = 'vcanvas0';
    let layerIdx = 0;

    const videoClips = activeClips
      .filter((c) => c.kind === 'video' && c.mediaJobId && inputIdxByJob.has(c.mediaJobId))
      .sort((a, b) => {
        const ta = trackOrder.get(a.trackId) ?? 0;
        const tb = trackOrder.get(b.trackId) ?? 0;
        return ta !== tb ? ta - tb : a.timelineStart - b.timelineStart;
      });

    for (const clip of videoClips) {
      const inIdx = inputIdxByJob.get(clip.mediaJobId!)!;
      const mediaEntry = mediaMap.get(clip.mediaJobId!)!;
      const speed = Math.max(0.25, Math.min(4, clip.speed || 1));
      const clipEnd = clip.timelineStart + getClipOutDuration(clip);

      const visStart = Math.max(win.start, clip.timelineStart);
      const visEnd = Math.min(win.end, clipEnd);
      const localStart = Number((visStart - win.start).toFixed(3));
      const localEnd = Number((visEnd - win.start).toFixed(3));
      const localDur = Number((localEnd - localStart).toFixed(3));
      if (localDur < 0.04) continue;

      const trimOffsetIn = (visStart - clip.timelineStart) * speed;
      const srcIn = Number(Math.max(0, clip.sourceIn + trimOffsetIn).toFixed(3));
      const srcOut = Number(Math.min(clip.sourceOut, srcIn + localDur * speed).toFixed(3));
      const kfOffset = Math.max(0, visStart - clip.timelineStart);

      const fv = clip.fixedVideo;
      const motionOn = fv?.motionEnabled !== false;
      const opacityOn = fv?.opacityEnabled !== false;

      const isBaseTrack = clip.trackId === 'V1';
      const vPre: string[] = [
        `trim=start=${srcIn}:end=${srcOut}`,
        `setpts=(PTS-STARTPTS)/${speed.toFixed(4)}`,
      ];

      if (fv?.reverseSpeed) {
        vPre.push('reverse');
      }

      // Sequence-level crop box on V1 clips
      if (isBaseTrack && payload.settings.crop.enabled) {
        const mW = mediaEntry.metadata.displayWidth || outW;
        const mH = mediaEntry.metadata.displayHeight || outH;
        const pxW = toEvenDimension(Math.min(mW, mW * payload.settings.crop.w));
        const pxH = toEvenDimension(Math.min(mH, mH * payload.settings.crop.h));
        const pxX = Math.max(0, Math.min(mW - pxW, Math.round(mW * payload.settings.crop.x)));
        const pxY = Math.max(0, Math.min(mH - pxH, Math.round(mH * payload.settings.crop.y)));
        vPre.push(`crop=${pxW}:${pxH}:${pxX}:${pxY}`);
      }

      // Legacy 90-degree rotation & flips
      if (motionOn) {
        if (clip.transform.rotate === 90) vPre.push('transpose=1');
        else if (clip.transform.rotate === 180) vPre.push('transpose=1', 'transpose=1');
        else if (clip.transform.rotate === 270) vPre.push('transpose=2');
        if (clip.transform.flipH) vPre.push('hflip');
        if (clip.transform.flipV) vPre.push('vflip');
      }

      // Applied Video Effects Stack (Lumetri Color, Gaussian Blur, Crop, Ultra Key, Sharpen, Film Grain)
      const appliedFxFilters = buildAppliedVideoEffectsFilters(clip.appliedEffects);
      vPre.push(...appliedFxFilters);

      const rawLabel = `vc${layerIdx}_pre`;
      chains.push(`[${inIdx}:v]${vPre.join(',')}[${rawLabel}]`);

      let sizedLabel = `vc${layerIdx}_sized`;
      const scaleH = motionOn ? Math.max(10, Math.min(400, clip.transform.scale || 100)) : 100;
      const scaleW = motionOn
        ? fv && !fv.uniformScale
          ? Math.max(10, Math.min(400, fv.scaleWidth || scaleH))
          : scaleH
        : 100;

      const needsReframe =
        isBaseTrack &&
        payload.settings.crop.targetAspect !== 'original' &&
        payload.settings.crop.targetAspect !== 'free';

      if (needsReframe && payload.settings.crop.fill === 'blur') {
        chains.push(`[${rawLabel}]split=2[bg${layerIdx}][fg${layerIdx}]`);
        chains.push(
          `[bg${layerIdx}]scale=${outW}:${outH}:force_original_aspect_ratio=increase,crop=${outW}:${outH},boxblur=20:5[bgb${layerIdx}]`
        );
        chains.push(
          `[fg${layerIdx}]scale=${outW}:${outH}:force_original_aspect_ratio=decrease[fgb${layerIdx}]`
        );
        chains.push(`[bgb${layerIdx}][fgb${layerIdx}]overlay=(W-w)/2:(H-h)/2,setsar=1[${sizedLabel}]`);
      } else if (needsReframe && payload.settings.crop.fill === 'solid') {
        const col = hexToFfmpegColor(payload.settings.crop.solidColor, '000000');
        chains.push(
          `[${rawLabel}]scale=${outW}:${outH}:force_original_aspect_ratio=decrease,pad=${outW}:${outH}:(ow-iw)/2:(oh-ih)/2:color=${col},setsar=1[${sizedLabel}]`
        );
      } else if (needsReframe) {
        chains.push(
          `[${rawLabel}]scale=${outW}:${outH}:force_original_aspect_ratio=increase,crop=${outW}:${outH},setsar=1[${sizedLabel}]`
        );
      } else if (isBaseTrack && scaleH === 100 && scaleW === 100) {
        chains.push(`[${rawLabel}]scale=${outW}:${outH},setsar=1[${sizedLabel}]`);
      } else {
        const boxW = toEvenDimension((outW * scaleW) / 100);
        const boxH = toEvenDimension((outH * scaleH) / 100);
        if (fv && !fv.uniformScale) {
          chains.push(`[${rawLabel}]scale=${boxW}:${boxH},setsar=1[${sizedLabel}]`);
        } else {
          chains.push(
            `[${rawLabel}]scale=${boxW}:${boxH}:force_original_aspect_ratio=decrease,setsar=1[${sizedLabel}]`
          );
        }
      }

      // Opacity, Mask, Continuous/Animated Rotation, Transitions & Sequence Time Alignment
      const alphaOps: string[] = ['format=rgba'];

      // Continuous or Keyframed Rotation (Effect Controls Motion -> Rotation)
      if (motionOn) {
        const rotKfs = clip.animatedProps?.['motion.rotation'];
        const rotDeg = fv?.rotation ?? 0;
        const rotExpr = buildAnimatedExpr(rotKfs, rotDeg, 't', kfOffset, 1);
        if (rotExpr) {
          alphaOps.push(`rotate='(${rotExpr})*PI/180':c=0x00000000`);
        } else if (Math.abs(rotDeg) > 0.05) {
          alphaOps.push(`rotate='${rotDeg.toFixed(2)}*PI/180':c=0x00000000`);
        }
      }

      // Opacity + Keyframes + Premiere Ellipse / Rectangle Mask
      const mask = opacityOn ? fv?.mask : undefined;
      const hasMask = Boolean(mask && mask.shape !== 'none');
      const opKfs = clip.animatedProps?.opacity ?? clip.opacityKeyframes ?? [];
      const opKfExpr = opacityOn
        ? buildOpacityKeyframeExpr(opKfs, clip.opacity ?? 100, kfOffset)
        : null;

      if (hasMask && mask) {
        const cx = mask.x.toFixed(3);
        const cy = mask.y.toFixed(3);
        const rx = Math.max(0.02, mask.w / 2).toFixed(3);
        const ry = Math.max(0.02, mask.h / 2).toFixed(3);
        const insideCond =
          mask.shape === 'ellipse'
            ? `lte(pow((X/W-${cx})/${rx},2)+pow((Y/H-${cy})/${ry},2),1)`
            : `between(X/W,${Math.max(0, mask.x - mask.w / 2).toFixed(3)},${Math.min(1, mask.x + mask.w / 2).toFixed(3)})*between(Y/H,${Math.max(0, mask.y - mask.h / 2).toFixed(3)},${Math.min(1, mask.y + mask.h / 2).toFixed(3)})`;
        const maskMul = mask.inverted ? `if(${insideCond},0,1)` : `if(${insideCond},1,0)`;
        const opMul = opKfExpr ?? Math.max(0, Math.min(1, (clip.opacity ?? 100) / 100)).toFixed(3);
        alphaOps.push(`geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='alpha(X,Y)*(${opMul})*(${maskMul})'`);
      } else if (opKfExpr) {
        alphaOps.push(`geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='alpha(X,Y)*(${opKfExpr})'`);
      } else if (opacityOn) {
        const opacityFactor = Math.max(0, Math.min(1, (clip.opacity ?? 100) / 100));
        if (opacityFactor < 0.995) {
          alphaOps.push(`colorchannelmixer=aa=${opacityFactor.toFixed(3)}`);
        }
      }

      if (clip.transitionIn.type !== 'none' && clip.transitionIn.duration > 0) {
        const td = Math.min(clip.transitionIn.duration, localDur / 2);
        if (clip.transitionIn.type === 'cross_dissolve') {
          alphaOps.push(`fade=t=in:st=0:d=${td.toFixed(2)}:alpha=1`);
        } else {
          const fc = clip.transitionIn.type === 'dip_to_white' ? 'white' : 'black';
          alphaOps.push(`fade=t=in:st=0:d=${td.toFixed(2)}:color=${fc}`);
        }
      }
      if (clip.transitionOut.type !== 'none' && clip.transitionOut.duration > 0) {
        const td = Math.min(clip.transitionOut.duration, localDur / 2);
        const st = Math.max(0, localDur - td);
        if (clip.transitionOut.type === 'cross_dissolve') {
          alphaOps.push(`fade=t=out:st=${st.toFixed(2)}:d=${td.toFixed(2)}:alpha=1`);
        } else {
          const fc = clip.transitionOut.type === 'dip_to_white' ? 'white' : 'black';
          alphaOps.push(`fade=t=out:st=${st.toFixed(2)}:d=${td.toFixed(2)}:color=${fc}`);
        }
      }

      alphaOps.push(`setpts=PTS+${localStart.toFixed(3)}/TB`);
      const timedLabel = `vc${layerIdx}_t`;
      chains.push(`[${sizedLabel}]${alphaOps.join(',')}[${timedLabel}]`);

      // Static or Animated Position X / Y expressions!
      const posXKfs = motionOn ? clip.animatedProps?.['motion.posX'] : undefined;
      const posYKfs = motionOn ? clip.animatedProps?.['motion.posY'] : undefined;
      const animPosX = buildAnimatedExpr(posXKfs, clip.transform.posX || 0, 't', kfOffset - localStart, 1);
      const animPosY = buildAnimatedExpr(posYKfs, clip.transform.posY || 0, 't', kfOffset - localStart, 1);

      const offX = motionOn ? Math.round(((clip.transform.posX || 0) / 100) * outW) : 0;
      const offY = motionOn ? Math.round(((clip.transform.posY || 0) / 100) * outH) : 0;
      const xExpr = animPosX
        ? `'(W-w)/2+((${animPosX})/100)*W'`
        : isBaseTrack && scaleH === 100 && scaleW === 100 && offX === 0
        ? '0'
        : `(W-w)/2+(${offX})`;
      const yExpr = animPosY
        ? `'(H-h)/2+((${animPosY})/100)*H'`
        : isBaseTrack && scaleH === 100 && scaleW === 100 && offY === 0
        ? '0'
        : `(H-h)/2+(${offY})`;

      const ffBlend = opacityOn ? mapBlendModeToFfmpeg(fv?.blendMode) : null;
      const nextCanvas = `vcanvas${layerIdx + 1}`;

      if (ffBlend && !isBaseTrack) {
        // Composite onto a full-canvas black buffer first so blend filter receives matching WxH!
        const blendPrep = `vbp${layerIdx}`;
        const blendTop = `vbt${layerIdx}`;
        chains.push(
          `color=c=black:s=${outW}x${outH}:d=${win.duration.toFixed(3)}:r=${fps},format=rgba[${blendPrep}]`
        );
        chains.push(
          `[${blendPrep}][${timedLabel}]overlay=x=${xExpr}:y=${yExpr}:enable='between(t,${localStart},${localEnd})':eof_action=pass[${blendTop}]`
        );
        chains.push(
          `[${canvasLabel}][${blendTop}]blend=all_mode=${ffBlend}:enable='between(t,${localStart},${localEnd})'[${nextCanvas}]`
        );
      } else {
        chains.push(
          `[${canvasLabel}][${timedLabel}]overlay=x=${xExpr}:y=${yExpr}:enable='between(t,${localStart},${localEnd})':eof_action=pass[${nextCanvas}]`
        );
      }
      canvasLabel = nextCanvas;
      layerIdx += 1;
    }

    // Post-composite filters: V3 Title Clips + Sequence Fades + C1 Captions + yuv420p
    const postFilters: string[] = [];
    const fontPath = resolveSystemFontPath();
    const fontPart = fontPath ? `fontfile='${escapeFfmpegFilterPath(fontPath)}':` : '';

    const textClips = activeClips.filter((c) => c.kind === 'text' && c.titleStyle?.text.trim());
    for (const tc of textClips) {
      const style = tc.titleStyle!;
      const cEnd = tc.timelineStart + getClipOutDuration(tc);
      const localStart = Math.max(0, tc.timelineStart - win.start).toFixed(3);
      const localEnd = Math.min(win.duration, cEnd - win.start).toFixed(3);
      const pos = getTextPosExpr(style.position);
      const escapedText = escapeDrawtext(style.text.trim());
      const col = hexToFfmpegColor(style.color, 'ffffff');
      const alpha = Math.max(0.05, Math.min(1, (style.opacity ?? 0.95) * ((tc.opacity ?? 100) / 100))).toFixed(2);
      const box = style.boxBg ? `:box=1:boxcolor=black@0.5:boxborderw=10` : '';
      postFilters.push(
        `drawtext=${fontPart}text='${escapedText}':fontsize=${style.fontSize}:fontcolor=${col}@${alpha}:x=${pos.x}:y=${pos.y}${box}:enable='between(t,${localStart},${localEnd})'`
      );
    }

    if (payload.settings.effects.fadeIn > 0) {
      postFilters.push(`fade=t=in:st=0:d=${payload.settings.effects.fadeIn.toFixed(2)}`);
    }
    if (payload.settings.effects.fadeOut > 0 && win.duration > payload.settings.effects.fadeOut) {
      const st = Math.max(0, win.duration - payload.settings.effects.fadeOut);
      postFilters.push(
        `fade=t=out:st=${st.toFixed(2)}:d=${payload.settings.effects.fadeOut.toFixed(2)}`
      );
    }

    if (payload.settings.subtitleEnabled && options.subtitleAssPath) {
      postFilters.push(`subtitles='${escapeFfmpegFilterPath(options.subtitleAssPath)}'`);
    }

    postFilters.push('format=yuv420p');
    chains.push(`[${canvasLabel}]${postFilters.join(',')}[vout]`);
    finalVideoMap = '[vout]';
  }

  // 2. Multi-Track Audio Mixing Pipeline (A1 + A2 + Effect Controls DSP + Pen Keyframes + Crossfades)
  const audioClips = activeClips.filter(
    (c) => c.kind === 'audio' && c.mediaJobId && inputIdxByJob.has(c.mediaJobId)
  );
  const hasAnyAudio = includeAudioStream && audioClips.length > 0;

  if (hasAnyAudio) {
    chains.push(`anullsrc=r=48000:cl=stereo,atrim=duration=${win.duration.toFixed(3)}[abase]`);
    const mixInputs: string[] = ['[abase]'];
    let aIdx = 0;

    for (const clip of audioClips) {
      const inIdx = inputIdxByJob.get(clip.mediaJobId!)!;
      const speed = Math.max(0.25, Math.min(4, clip.speed || 1));
      const clipEnd = clip.timelineStart + getClipOutDuration(clip);

      const visStart = Math.max(win.start, clip.timelineStart);
      const visEnd = Math.min(win.end, clipEnd);
      const localStart = Number((visStart - win.start).toFixed(3));
      const localDur = Number((visEnd - visStart).toFixed(3));
      if (localDur < 0.04) continue;

      const trimOffsetIn = (visStart - clip.timelineStart) * speed;
      const srcIn = Number(Math.max(0, clip.sourceIn + trimOffsetIn).toFixed(3));
      const srcOut = Number(Math.min(clip.sourceOut, srcIn + localDur * speed).toFixed(3));

      const aOps: string[] = [
        `atrim=start=${srcIn}:end=${srcOut}`,
        'asetpts=PTS-STARTPTS',
        'aresample=48000',
        'aformat=channel_layouts=stereo',
      ];

      if (Math.abs(speed - 1) > 0.001) {
        aOps.push(...buildAtempoFilters(speed));
      }

      // Volume dB / Keyframe expression (respecting volumeEnabled)
      if (clip.fixedAudio?.volumeEnabled !== false) {
        const kfOffset = Math.max(0, visStart - clip.timelineStart);
        const volKfs = clip.animatedProps?.volume ?? clip.volumeKeyframes ?? [];
        const volExpr = buildVolumeKeyframeExpr(volKfs, clip.volumeDb, kfOffset);
        if (volExpr) {
          if (volExpr.endsWith('dB')) aOps.push(`volume=${volExpr}`);
          else aOps.push(`volume='${volExpr}':eval=frame`);
        }
      }

      // Fixed Audio (Channel Volume + Panner) & Applied Audio Effects (EQ, Compressor, Filters, Echo, DeNoise)
      aOps.push(...buildAppliedAudioEffectsFilters(clip));

      if (clip.transitionIn.type !== 'none' && clip.transitionIn.duration > 0) {
        const td = Math.min(clip.transitionIn.duration, localDur / 2);
        aOps.push(`afade=t=in:st=0:d=${td.toFixed(2)}`);
      }
      if (clip.transitionOut.type !== 'none' && clip.transitionOut.duration > 0) {
        const td = Math.min(clip.transitionOut.duration, localDur / 2);
        const st = Math.max(0, localDur - td);
        aOps.push(`afade=t=out:st=${st.toFixed(2)}:d=${td.toFixed(2)}`);
      }

      const delayMs = Math.max(0, Math.round(localStart * 1000));
      if (delayMs > 0) {
        aOps.push(`adelay=${delayMs}|${delayMs}`);
      }

      const aLabel = `ac${aIdx}`;
      chains.push(`[${inIdx}:a]${aOps.join(',')}[${aLabel}]`);
      mixInputs.push(`[${aLabel}]`);
      aIdx += 1;
    }

    const postAudio: string[] = [];
    if (payload.settings.audio.denoise) postAudio.push('afftdn=nf=-25');
    if (payload.settings.audio.normalize) postAudio.push('loudnorm=I=-16:TP=-1.5:LRA=11');
    if (payload.settings.effects.fadeIn > 0) {
      postAudio.push(`afade=t=in:st=0:d=${payload.settings.effects.fadeIn.toFixed(2)}`);
    }
    if (payload.settings.effects.fadeOut > 0 && win.duration > payload.settings.effects.fadeOut) {
      const st = Math.max(0, win.duration - payload.settings.effects.fadeOut);
      postAudio.push(
        `afade=t=out:st=${st.toFixed(2)}:d=${payload.settings.effects.fadeOut.toFixed(2)}`
      );
    }

    const postChain = postAudio.length > 0 ? `,${postAudio.join(',')}` : '';
    chains.push(
      `${mixInputs.join('')}amix=inputs=${mixInputs.length}:duration=first:normalize=0:dropout_transition=0${postChain}[aout]`
    );
    finalAudioMap = '[aout]';
  }

  return {
    inputArgs,
    filterComplex: chains.join(';'),
    videoMap: finalVideoMap,
    audioMap: finalAudioMap,
    sequenceStart: win.start,
    sequenceEnd: win.end,
    sequenceDuration: win.duration,
    hasAnyAudio,
  };
}
