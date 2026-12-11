import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { tintMatrix, toFeColorMatrixValues } from '../lib/colorMatrix';
import { evaluateClipProperty } from '../lib/keyframeEngine';
import {
  audioFadeGain,
  edgeTransitionProgress,
  slideOffsetPercent,
  transitionClipPath,
} from '../lib/transitionMath';
import {
  getClipDuration,
  getClipEnd,
  getClipFixedAudio,
  getClipFixedVideo,
  getSequenceDuration,
} from '../state/sequenceStore';
import type {
  BlendMode,
  OpacityMaskConfig,
  SequenceState,
  TimelineClip,
} from '../types/sequence';
import type { AudioMeterLevels } from './useAudioMeter';

export interface EvaluatedVisualFx {
  posX: number;
  posY: number;
  scale: number;
  scaleWidth: number;
  rotation: number;
  anchorX: number;
  anchorY: number;
  flipH: boolean;
  flipV: boolean;
  blendMode: BlendMode;
  mask: OpacityMaskConfig;
  cssFilter: string;
  clipPath: string | undefined;
  vignetteAmount: number;
  filmGrainAmount: number;
  ultraKey: { keyColor: string; similarity: number; blend: number } | null;
  /** SVG colour-matrix filters referenced from cssFilter as url(#id) (e.g. Tint). */
  svgFilters: Array<{ id: string; values: string }>;
}

export interface ActiveVideoLayer {
  clip: TimelineClip;
  mediaUrl: string;
  sourceTime: number;
  opacity: number; // 0..1
  dipColor: 'black' | 'white' | null;
  dipOpacity: number; // 0..1
  fx: EvaluatedVisualFx;
}

export interface ActiveTitleLayer {
  clip: TimelineClip;
  opacity: number; // 0..1
  fx: EvaluatedVisualFx;
}

export interface EvaluatedAudioDsp {
  gain: number;
  pan: number; // -1..+1
  eqLowDb: number;
  eqMidFreq: number;
  eqMidDb: number;
  eqHighDb: number;
  lowpassHz: number | null;
  highpassHz: number | null;
  compThreshold: number | null;
  compRatio: number;
  compAttack: number;
  compRelease: number;
  compMakeupGain: number;
  echoDelaySec: number;
  echoDecay: number;
}

export interface ActiveAudioLayer {
  clip: TimelineClip;
  mediaUrl: string;
  sourceTime: number;
  dsp: EvaluatedAudioDsp;
}

const MAX_AUDIO_SLOTS = 4;

interface AudioSlotNode {
  audioEl: HTMLAudioElement;
  sourceNode: MediaElementAudioSourceNode;
  gainNode: GainNode;
  pannerNode: StereoPannerNode;
  eqLow: BiquadFilterNode;
  eqMid: BiquadFilterNode;
  eqHigh: BiquadFilterNode;
  lowpass: BiquadFilterNode;
  highpass: BiquadFilterNode;
  compressor: DynamicsCompressorNode;
  makeupGain: GainNode;
  delayNode: DelayNode;
  delayFeedback: GainNode;
  delayWet: GainNode;
}

function evaluateVisualEffects(
  clip: TimelineClip,
  localTime: number,
  globalFxMuted: boolean
): EvaluatedVisualFx {
  const fv = getClipFixedVideo(clip);
  const motionOn = fv.motionEnabled && !globalFxMuted;

  const posX = motionOn
    ? evaluateClipProperty(clip, 'motion.posX', clip.transform.posX, localTime)
    : 0;
  const posY = motionOn
    ? evaluateClipProperty(clip, 'motion.posY', clip.transform.posY, localTime)
    : 0;
  const scale = motionOn
    ? evaluateClipProperty(clip, 'motion.scale', clip.transform.scale, localTime)
    : 100;
  const scaleWidth = motionOn
    ? fv.uniformScale
      ? scale
      : evaluateClipProperty(clip, 'motion.scaleWidth', fv.scaleWidth, localTime)
    : 100;
  const rotation = motionOn
    ? evaluateClipProperty(clip, 'motion.rotation', fv.rotation + clip.transform.rotate, localTime)
    : 0;
  const anchorX = motionOn
    ? evaluateClipProperty(clip, 'motion.anchorX', fv.anchorX, localTime)
    : 0;
  const anchorY = motionOn
    ? evaluateClipProperty(clip, 'motion.anchorY', fv.anchorY, localTime)
    : 0;

  const filterParts: string[] = [];
  const svgFilters: Array<{ id: string; values: string }> = [];
  let effectFlipH = false;
  let effectFlipV = false;
  let clipPath: string | undefined;
  let vignetteAmount = 0;
  let filmGrainAmount = 0;
  let ultraKey: EvaluatedVisualFx['ultraKey'] = null;

  if (!globalFxMuted) {
    // Opacity Mask clip-path
    if (fv.opacityEnabled && fv.mask.shape !== 'none' && !fv.mask.inverted) {
      const rx = Math.max(1, (fv.mask.w * 50) + fv.mask.expansion / 2);
      const ry = Math.max(1, (fv.mask.h * 50) + fv.mask.expansion / 2);
      const cx = fv.mask.x * 100;
      const cy = fv.mask.y * 100;
      if (fv.mask.shape === 'ellipse') {
        clipPath = `ellipse(${rx.toFixed(1)}% ${ry.toFixed(1)}% at ${cx.toFixed(1)}% ${cy.toFixed(1)}%)`;
      } else {
        const top = Math.max(0, cy - ry);
        const bottom = Math.max(0, 100 - (cy + ry));
        const left = Math.max(0, cx - rx);
        const right = Math.max(0, 100 - (cx + rx));
        clipPath = `inset(${top.toFixed(1)}% ${right.toFixed(1)}% ${bottom.toFixed(1)}% ${left.toFixed(1)}%)`;
      }
    }

    for (const fx of clip.appliedEffects ?? []) {
      if (!fx.enabled || fx.category !== 'video') continue;
      const num = (k: string, def = 0) =>
        evaluateClipProperty(clip, `fx:${fx.id}.${k}`, Number(fx.params[k] ?? def) || 0, localTime);

      if (fx.type === 'lumetri_color') {
        const temp = num('temperature', 0);
        const tint = num('tint', 0);
        const exposure = num('exposure', 0);
        const contrast = num('contrast', 0);
        const saturation = num('saturation', 100);
        const fade = num('fadeFilm', 0);
        vignetteAmount = num('vignette', 0);

        const brightness = Math.max(0.15, Math.min(3, Math.pow(2, exposure * 0.45) + fade * 0.002));
        const contrastPct = Math.max(20, Math.min(250, 100 + contrast * 0.85 - fade * 0.25));
        const satPct = Math.max(0, Math.min(260, saturation));
        if (Math.abs(brightness - 1) > 0.01) filterParts.push(`brightness(${brightness.toFixed(3)})`);
        if (Math.abs(contrastPct - 100) > 0.5) filterParts.push(`contrast(${contrastPct.toFixed(0)}%)`);
        if (Math.abs(satPct - 100) > 0.5) filterParts.push(`saturate(${satPct.toFixed(0)}%)`);
        if (temp > 2) filterParts.push(`sepia(${Math.min(0.65, temp / 140).toFixed(2)})`);
        if (temp < -2 || Math.abs(tint) > 2) {
          const deg = Math.round(temp * -0.25 + tint * 0.45);
          if (deg !== 0) filterParts.push(`hue-rotate(${deg}deg)`);
        }
      } else if (fx.type === 'gaussian_blur') {
        const blur = Math.max(0, num('blurriness', 0));
        if (blur > 0.1) filterParts.push(`blur(${(blur * 0.35).toFixed(1)}px)`);
      } else if (fx.type === 'crop') {
        const l = Math.max(0, Math.min(95, num('left', 0)));
        const t = Math.max(0, Math.min(95, num('top', 0)));
        const r = Math.max(0, Math.min(95, num('right', 0)));
        const b = Math.max(0, Math.min(95, num('bottom', 0)));
        if (l > 0 || t > 0 || r > 0 || b > 0) {
          clipPath = `inset(${t.toFixed(1)}% ${r.toFixed(1)}% ${b.toFixed(1)}% ${l.toFixed(1)}%)`;
        }
      } else if (fx.type === 'drop_shadow') {
        const color = String(fx.params.color ?? '#000000');
        const op = Math.max(0, Math.min(1, Number(fx.params.opacity ?? 65) / 100));
        const dirRad = ((Number(fx.params.direction ?? 135) || 0) * Math.PI) / 180;
        const dist = Number(fx.params.distance ?? 12) || 0;
        const soft = Number(fx.params.softness ?? 14) || 0;
        const dx = Math.round(Math.cos(dirRad) * dist);
        const dy = Math.round(Math.sin(dirRad) * dist);
        const hex = color.replace(/^#/, '');
        const rC = parseInt(hex.slice(0, 2) || '00', 16);
        const gC = parseInt(hex.slice(2, 4) || '00', 16);
        const bC = parseInt(hex.slice(4, 6) || '00', 16);
        filterParts.push(`drop-shadow(${dx}px ${dy}px ${soft}px rgba(${rC},${gC},${bC},${op.toFixed(2)}))`);
      } else if (fx.type === 'film_grain') {
        filmGrainAmount = Math.max(filmGrainAmount, num('amount', 0));
      } else if (fx.type === 'brightness_contrast' || fx.type === 'procamp') {
        const isProc = fx.type === 'procamp';
        const bright = 1 + num('brightness', 0) / 100;
        const contrast = isProc ? num('contrast', 100) / 100 : 1 + num('contrast', 0) / 100;
        if (Math.abs(bright - 1) > 0.005) filterParts.push(`brightness(${Math.max(0, bright).toFixed(3)})`);
        if (Math.abs(contrast - 1) > 0.005) filterParts.push(`contrast(${Math.max(0, contrast).toFixed(3)})`);
        if (isProc) {
          const hue = num('hue', 0);
          const sat = num('saturation', 100) / 100;
          if (Math.abs(hue) > 0.05) filterParts.push(`hue-rotate(${hue.toFixed(1)}deg)`);
          if (Math.abs(sat - 1) > 0.005) filterParts.push(`saturate(${Math.max(0, sat).toFixed(3)})`);
        }
      } else if (fx.type === 'black_white') {
        filterParts.push('grayscale(1)');
      } else if (fx.type === 'invert') {
        const amt = Math.max(0, Math.min(1, num('amount', 100) / 100));
        if (amt > 0.005) filterParts.push(`invert(${amt.toFixed(3)})`);
      } else if (fx.type === 'tint') {
        const amt = Math.max(0, Math.min(1, num('amount', 100) / 100));
        if (amt > 0.005) {
          const id = `fxm-${fx.id}`;
          const m = tintMatrix(String(fx.params.mapBlack ?? '#000000'), String(fx.params.mapWhite ?? '#ffffff'), amt);
          svgFilters.push({ id, values: toFeColorMatrixValues(m) });
          filterParts.push(`url(#${id})`);
        }
      } else if (fx.type === 'horizontal_flip') {
        effectFlipH = !effectFlipH;
      } else if (fx.type === 'vertical_flip') {
        effectFlipV = !effectFlipV;
      } else if (fx.type === 'ultra_key') {
        ultraKey = {
          keyColor: String(fx.params.keyColor ?? '#00b140'),
          similarity: Number(fx.params.similarity ?? 0.18),
          blend: Number(fx.params.blend ?? 0.08),
        };
      }
    }
  }

  return {
    posX,
    posY,
    scale,
    scaleWidth,
    rotation,
    anchorX,
    anchorY,
    flipH: (motionOn ? clip.transform.flipH : false) !== effectFlipH,
    flipV: (motionOn ? clip.transform.flipV : false) !== effectFlipV,
    blendMode: fv.opacityEnabled && !globalFxMuted ? fv.blendMode : 'normal',
    mask: fv.mask,
    cssFilter: filterParts.join(' '),
    clipPath,
    vignetteAmount,
    filmGrainAmount,
    ultraKey,
    svgFilters,
  };
}

function evaluateClipVisualEnvelope(
  clip: TimelineClip,
  localTime: number,
  clipDur: number,
  globalFxMuted: boolean
): {
  opacity: number;
  dipColor: 'black' | 'white' | null;
  dipOpacity: number;
  /** Wipe / Barn Doors / Iris reveal mask while a shape transition runs. */
  clipPath?: string;
  /** Slide transition offset (percent of frame width). */
  slideX?: number;
} {
  const fv = getClipFixedVideo(clip);
  const basePct =
    fv.opacityEnabled && !globalFxMuted
      ? evaluateClipProperty(clip, 'opacity', clip.opacity ?? 100, localTime)
      : 100;
  let opacity = Math.max(0, Math.min(1, basePct / 100));
  let dipColor: 'black' | 'white' | null = null;
  let dipOpacity = 0;

  if (clip.transitionIn.type !== 'none' && clip.transitionIn.duration > 0) {
    const td = Math.min(clip.transitionIn.duration, clipDur / 2);
    if (localTime < td) {
      const progress = Math.max(0, Math.min(1, localTime / Math.max(0.01, td)));
      if (clip.transitionIn.type === 'cross_dissolve') {
        opacity *= progress;
      } else if (
        clip.transitionIn.type === 'dip_to_black' ||
        clip.transitionIn.type === 'dip_to_white'
      ) {
        dipColor = clip.transitionIn.type === 'dip_to_white' ? 'white' : 'black';
        dipOpacity = Math.max(dipOpacity, 1 - progress);
      }
    }
  }

  if (clip.transitionOut.type !== 'none' && clip.transitionOut.duration > 0) {
    const td = Math.min(clip.transitionOut.duration, clipDur / 2);
    const rem = clipDur - localTime;
    if (rem < td) {
      const progress = Math.max(0, Math.min(1, rem / Math.max(0.01, td)));
      if (clip.transitionOut.type === 'cross_dissolve') {
        opacity *= progress;
      } else if (
        clip.transitionOut.type === 'dip_to_black' ||
        clip.transitionOut.type === 'dip_to_white'
      ) {
        dipColor = clip.transitionOut.type === 'dip_to_white' ? 'white' : 'black';
        dipOpacity = Math.max(dipOpacity, 1 - progress);
      }
    }
  }

  let clipPath: string | undefined;
  let slideX = 0;
  if (!globalFxMuted) {
    for (const edge of ['in', 'out'] as const) {
      const tr = edge === 'in' ? clip.transitionIn : clip.transitionOut;
      if (tr.type === 'none' || tr.duration <= 0) continue;
      const p = edgeTransitionProgress(edge, localTime, clipDur, tr.duration);
      if (p === null) continue;
      if (tr.type === 'slide') slideX += slideOffsetPercent(p);
      else clipPath = transitionClipPath(tr.type, p) ?? clipPath;
    }
  }

  return { opacity, dipColor, dipOpacity, clipPath, slideX: slideX || undefined };
}

function evaluateClipAudioDsp(
  clip: TimelineClip,
  localTime: number,
  clipDur: number,
  globalFxMuted: boolean
): EvaluatedAudioDsp {
  const fa = getClipFixedAudio(clip);
  const db =
    fa.volumeEnabled && !globalFxMuted
      ? evaluateClipProperty(clip, 'volume', clip.volumeDb ?? 0, localTime)
      : 0;
  const leftDb =
    fa.channelVolumeEnabled && !globalFxMuted
      ? evaluateClipProperty(clip, 'audio.leftDb', fa.leftDb, localTime)
      : 0;
  const rightDb =
    fa.channelVolumeEnabled && !globalFxMuted
      ? evaluateClipProperty(clip, 'audio.rightDb', fa.rightDb, localTime)
      : 0;
  const avgChDb = (leftDb + rightDb) / 2;
  const combinedDb = db + avgChDb;
  let gain = combinedDb <= -47.5 ? 0 : Math.pow(10, combinedDb / 20);

  // Fade curves match FFmpeg afade (Constant Power = qsin, Exponential = exp, else linear)
  for (const edge of ['in', 'out'] as const) {
    const tr = edge === 'in' ? clip.transitionIn : clip.transitionOut;
    if (tr.type === 'none' || tr.duration <= 0) continue;
    const p = edgeTransitionProgress(edge, localTime, clipDur, tr.duration);
    if (p !== null) gain *= audioFadeGain(tr.type, p);
  }

  let balance =
    fa.pannerEnabled && !globalFxMuted
      ? evaluateClipProperty(clip, 'audio.balance', fa.balance, localTime)
      : 0;
  // Reflect channel imbalance into stereo panner preview as well
  balance = Math.max(-100, Math.min(100, balance + (rightDb - leftDb) * 2.5));

  if (!globalFxMuted) {
    for (const fx of clip.appliedEffects ?? []) {
      if (fx.enabled && fx.type === 'amplify') gain *= Math.pow(10, (Number(fx.params.gain ?? 0) || 0) / 20);
    }
  }

  const dsp: EvaluatedAudioDsp = {
    gain: Math.max(0, Math.min(8, gain)),
    pan: Math.max(-1, Math.min(1, balance / 100)),
    eqLowDb: 0,
    eqMidFreq: 1200,
    eqMidDb: 0,
    eqHighDb: 0,
    lowpassHz: null,
    highpassHz: null,
    compThreshold: null,
    compRatio: 4,
    compAttack: 0.01,
    compRelease: 0.15,
    compMakeupGain: 1,
    echoDelaySec: 0,
    echoDecay: 0,
  };

  if (!globalFxMuted) {
    for (const fx of clip.appliedEffects ?? []) {
      if (!fx.enabled || fx.category !== 'audio') continue;
      const num = (k: string, def = 0) =>
        evaluateClipProperty(clip, `fx:${fx.id}.${k}`, Number(fx.params[k] ?? def) || 0, localTime);

      if (fx.type === 'parametric_eq') {
        dsp.eqLowDb += num('lowGain', 0);
        dsp.eqMidFreq = Math.max(200, Math.min(6000, num('midFreq', 1200)));
        dsp.eqMidDb += num('midGain', 0);
        dsp.eqHighDb += num('highGain', 0);
      } else if (fx.type === 'bass') {
        dsp.eqLowDb += num('boost', 0);
      } else if (fx.type === 'treble') {
        dsp.eqHighDb += num('boost', 0);
      } else if (fx.type === 'lowpass_filter') {
        dsp.lowpassHz = Math.max(100, Math.min(20000, num('cutoff', 1200)));
      } else if (fx.type === 'highpass_filter') {
        dsp.highpassHz = Math.max(30, Math.min(8000, num('cutoff', 120)));
      } else if (fx.type === 'compressor') {
        dsp.compThreshold = Math.max(-50, Math.min(0, num('threshold', -18)));
        dsp.compRatio = Math.max(1, Math.min(20, num('ratio', 4)));
        dsp.compAttack = Math.max(0.001, num('attack', 10) / 1000);
        dsp.compRelease = Math.max(0.02, num('release', 150) / 1000);
        dsp.compMakeupGain = Math.pow(10, num('makeup', 0) / 20);
      } else if (fx.type === 'studio_echo') {
        dsp.echoDelaySec = Math.max(0.04, Math.min(0.95, num('delayMs', 260) / 1000));
        dsp.echoDecay = Math.max(0, Math.min(0.8, num('decay', 0.35)));
      }
    }
  }

  return dsp;
}

function computeActiveLayers(
  sequence: SequenceState,
  time: number,
  globalFxMuted: boolean
): {
  v1Layer: ActiveVideoLayer | null;
  v2Layer: ActiveVideoLayer | null;
  activeTitles: ActiveTitleLayer[];
  activeAudioLayers: ActiveAudioLayer[];
} {
  const tracksById = new Map(sequence.tracks.map((t) => [t.id, t]));
  const videoTracksBottomUp = [...sequence.tracks]
    .filter((t) => t.kind === 'video' && t.visible)
    .reverse();
  const trackRank = new Map(videoTracksBottomUp.map((t, i) => [t.id, i]));

  const activeVideos: Array<{ rank: number; layer: ActiveVideoLayer }> = [];
  const activeTitles: ActiveTitleLayer[] = [];

  for (const clip of sequence.clips) {
    if (clip.disabled) continue;
    const clipDur = getClipDuration(clip);
    const clipEnd = clip.timelineStart + clipDur;
    if (time < clip.timelineStart - 0.01 || time > clipEnd + 0.01) continue;

    const tr = tracksById.get(clip.trackId);
    if (!tr || !tr.visible) continue;

    const localTime = Math.max(0, Math.min(clipDur, time - clip.timelineStart));
    const env = evaluateClipVisualEnvelope(clip, localTime, clipDur, globalFxMuted);
    const rawFx = evaluateVisualEffects(clip, localTime, globalFxMuted);
    const fx =
      env.clipPath || env.slideX
        ? { ...rawFx, clipPath: env.clipPath ?? rawFx.clipPath, posX: rawFx.posX + (env.slideX ?? 0) }
        : rawFx;

    if (clip.kind === 'text' && (clip.titleStyle?.text.trim() || clip.shapeStyle)) {
      activeTitles.push({ clip, opacity: env.opacity, fx });
    } else if (clip.kind === 'video' && clip.mediaJobId) {
      const fv = getClipFixedVideo(clip);
      const rawOffset = localTime * (clip.speed || 1);
      const sourceTime = fv.reverseSpeed
        ? Math.max(clip.sourceIn, Math.min(clip.sourceOut, clip.sourceOut - rawOffset))
        : Math.max(clip.sourceIn, Math.min(clip.sourceOut, clip.sourceIn + rawOffset));

      activeVideos.push({
        rank: trackRank.get(clip.trackId) ?? 0,
        layer: {
          clip,
          mediaUrl: `/api/videos/${encodeURIComponent(clip.mediaJobId)}/preview`,
          sourceTime,
          opacity: env.opacity,
          dipColor: env.dipColor,
          dipOpacity: env.dipOpacity,
          fx,
        },
      });
    }
  }

  activeVideos.sort((a, b) => a.rank - b.rank);
  const v1Layer = activeVideos[0]?.layer ?? null;
  const v2Layer = activeVideos[1]?.layer ?? null;

  // Audio tracks (respecting Mute / Solo & master mute)
  const anySolo = sequence.tracks.some((t) => t.kind === 'audio' && t.solo);
  const masterMute = sequence.settings.audio.mode === 'mute';
  const activeAudioLayers: ActiveAudioLayer[] = [];

  if (!masterMute) {
    for (const clip of sequence.clips) {
      if (clip.disabled || clip.kind !== 'audio' || !clip.mediaJobId) continue;
      const tr = tracksById.get(clip.trackId);
      if (!tr || tr.muted) continue;
      if (anySolo && !tr.solo) continue;

      const clipDur = getClipDuration(clip);
      const clipEnd = clip.timelineStart + clipDur;
      if (time < clip.timelineStart - 0.01 || time > clipEnd + 0.01) continue;

      const localTime = Math.max(0, Math.min(clipDur, time - clip.timelineStart));
      const sourceTime = Math.max(
        clip.sourceIn,
        Math.min(clip.sourceOut, clip.sourceIn + localTime * (clip.speed || 1))
      );
      const dsp = evaluateClipAudioDsp(clip, localTime, clipDur, globalFxMuted);
      activeAudioLayers.push({
        clip,
        mediaUrl: `/api/videos/${encodeURIComponent(clip.mediaJobId)}/preview`,
        sourceTime,
        dsp,
      });
    }
  }

  return { v1Layer, v2Layer, activeTitles, activeAudioLayers };
}

/**
 * Multi-track Premiere Pro real-time playback engine with live Visual FX evaluation
 * and full per-slot Web Audio DSP chain (Volume, Panner, 3-Band EQ, Filters, Compressor, Echo, Stereo VU).
 */
export function useSequencePlayback(sequence: SequenceState, globalFxMuted = false) {
  const v1VideoRef = useRef<HTMLVideoElement | null>(null);
  const v2VideoRef = useRef<HTMLVideoElement | null>(null);

  const [currentTime, setCurrentTime] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [loopPlayback, setLoopPlayback] = useState(true);
  const [playWithinWorkArea, setPlayWithinWorkArea] = useState(false);
  const [audioLevels, setAudioLevels] = useState<AudioMeterLevels>({
    left: 0,
    right: 0,
    peakL: 0,
    peakR: 0,
  });

  const timeRef = useRef(0);
  const isPlayingRef = useRef(false);
  const rateRef = useRef(1);
  const loopRef = useRef(true);
  const workAreaModeRef = useRef(false);
  const fxMutedRef = useRef(globalFxMuted);
  const seqRef = useRef(sequence);
  seqRef.current = sequence;
  isPlayingRef.current = isPlaying;
  rateRef.current = playbackRate;
  loopRef.current = loopPlayback;
  workAreaModeRef.current = playWithinWorkArea;
  fxMutedRef.current = globalFxMuted;

  const audioCtxRef = useRef<AudioContext | null>(null);
  const audioSlotsRef = useRef<AudioSlotNode[]>([]);
  const analyserLRef = useRef<AnalyserNode | null>(null);
  const analyserRRef = useRef<AnalyserNode | null>(null);
  const peakLRef = useRef(0);
  const peakRRef = useRef(0);

  const ensureAudioGraph = useCallback(() => {
    if (audioCtxRef.current) {
      if (audioCtxRef.current.state === 'suspended') {
        void audioCtxRef.current.resume().catch(() => undefined);
      }
      return;
    }
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx();
      const masterGain = ctx.createGain();
      masterGain.gain.value = 1;

      const splitter = ctx.createChannelSplitter(2);
      const analyserL = ctx.createAnalyser();
      const analyserR = ctx.createAnalyser();
      analyserL.fftSize = 256;
      analyserR.fftSize = 256;
      analyserL.smoothingTimeConstant = 0.72;
      analyserR.smoothingTimeConstant = 0.72;

      masterGain.connect(splitter);
      splitter.connect(analyserL, 0);
      splitter.connect(analyserR, 1);
      masterGain.connect(ctx.destination);

      const slots: AudioSlotNode[] = [];
      for (let i = 0; i < MAX_AUDIO_SLOTS; i++) {
        const audioEl = document.createElement('audio');
        audioEl.crossOrigin = 'anonymous';
        audioEl.preload = 'auto';
        const sourceNode = ctx.createMediaElementSource(audioEl);
        const gainNode = ctx.createGain();
        gainNode.gain.value = 0;

        const eqLow = ctx.createBiquadFilter();
        eqLow.type = 'lowshelf';
        eqLow.frequency.value = 100;

        const eqMid = ctx.createBiquadFilter();
        eqMid.type = 'peaking';
        eqMid.frequency.value = 1200;
        eqMid.Q.value = 1.1;

        const eqHigh = ctx.createBiquadFilter();
        eqHigh.type = 'highshelf';
        eqHigh.frequency.value = 6000;

        const lowpass = ctx.createBiquadFilter();
        lowpass.type = 'lowpass';
        lowpass.frequency.value = 22000;

        const highpass = ctx.createBiquadFilter();
        highpass.type = 'highpass';
        highpass.frequency.value = 10;

        const compressor = ctx.createDynamicsCompressor();
        compressor.threshold.value = 0;
        compressor.ratio.value = 1;

        const makeupGain = ctx.createGain();
        makeupGain.gain.value = 1;

        const pannerNode = ctx.createStereoPanner();
        pannerNode.pan.value = 0;

        const delayNode = ctx.createDelay(1.0);
        delayNode.delayTime.value = 0.25;
        const delayFeedback = ctx.createGain();
        delayFeedback.gain.value = 0;
        const delayWet = ctx.createGain();
        delayWet.gain.value = 0;

        // Main serial DSP chain
        sourceNode.connect(gainNode);
        gainNode.connect(eqLow);
        eqLow.connect(eqMid);
        eqMid.connect(eqHigh);
        eqHigh.connect(lowpass);
        lowpass.connect(highpass);
        highpass.connect(compressor);
        compressor.connect(makeupGain);
        makeupGain.connect(pannerNode);
        pannerNode.connect(masterGain);

        // Parallel Echo/Delay bus
        pannerNode.connect(delayNode);
        delayNode.connect(delayFeedback);
        delayFeedback.connect(delayNode);
        delayNode.connect(delayWet);
        delayWet.connect(masterGain);

        slots.push({
          audioEl,
          sourceNode,
          gainNode,
          pannerNode,
          eqLow,
          eqMid,
          eqHigh,
          lowpass,
          highpass,
          compressor,
          makeupGain,
          delayNode,
          delayFeedback,
          delayWet,
        });
      }

      audioCtxRef.current = ctx;
      audioSlotsRef.current = slots;
      analyserLRef.current = analyserL;
      analyserRRef.current = analyserR;
    } catch {
      // AudioContext unavailable
    }
  }, []);

  useEffect(() => {
    return () => {
      for (const slot of audioSlotsRef.current) {
        slot.audioEl.pause();
        slot.audioEl.src = '';
      }
      audioSlotsRef.current = [];
      if (audioCtxRef.current) {
        void audioCtxRef.current.close().catch(() => undefined);
        audioCtxRef.current = null;
      }
    };
  }, []);

  const syncMediaElements = useCallback(
    (time: number, playing: boolean, shuttleRate: number, forceSeek = false) => {
      const { v1Layer, v2Layer, activeAudioLayers } = computeActiveLayers(
        seqRef.current,
        time,
        fxMutedRef.current
      );

      const syncVideo = (el: HTMLVideoElement | null, layer: ActiveVideoLayer | null) => {
        if (!el) return;
        if (!layer) {
          if (!el.paused) el.pause();
          return;
        }
        const targetSrc = new URL(layer.mediaUrl, window.location.origin).href;
        if (el.src !== targetSrc) el.src = layer.mediaUrl;
        const desiredRate = Math.max(0.25, Math.min(4, (layer.clip.speed || 1) * Math.abs(shuttleRate)));
        if (Math.abs(el.playbackRate - desiredRate) > 0.02) el.playbackRate = desiredRate;
        const drift = Math.abs(el.currentTime - layer.sourceTime);
        if (forceSeek || drift > (playing ? 0.22 : 0.04)) {
          if (el.readyState >= 1) {
            try {
              el.currentTime = layer.sourceTime;
            } catch {
              // ignore seek while loading
            }
          }
        }
        if (playing && shuttleRate > 0) {
          if (el.paused && el.readyState >= 2) void el.play().catch(() => undefined);
        } else if (!el.paused) {
          el.pause();
        }
      };

      syncVideo(v1VideoRef.current, v1Layer);
      syncVideo(v2VideoRef.current, v2Layer);

      // Sync Web Audio DSP slots
      const slots = audioSlotsRef.current;
      for (let i = 0; i < slots.length; i++) {
        const slot = slots[i];
        const layer = activeAudioLayers[i] ?? null;
        if (!layer || !playing || shuttleRate <= 0) {
          slot.gainNode.gain.value = 0;
          slot.delayWet.gain.value = 0;
          if (!slot.audioEl.paused) slot.audioEl.pause();
          continue;
        }

        const targetSrc = new URL(layer.mediaUrl, window.location.origin).href;
        if (slot.audioEl.src !== targetSrc) slot.audioEl.src = layer.mediaUrl;
        const desiredRate = Math.max(0.25, Math.min(4, (layer.clip.speed || 1) * shuttleRate));
        if (Math.abs(slot.audioEl.playbackRate - desiredRate) > 0.02) {
          slot.audioEl.playbackRate = desiredRate;
        }

        const d = layer.dsp;
        slot.gainNode.gain.value = d.gain;
        slot.pannerNode.pan.value = d.pan;
        slot.eqLow.gain.value = d.eqLowDb;
        slot.eqMid.frequency.value = d.eqMidFreq;
        slot.eqMid.gain.value = d.eqMidDb;
        slot.eqHigh.gain.value = d.eqHighDb;
        slot.lowpass.frequency.value = d.lowpassHz ?? 22000;
        slot.highpass.frequency.value = d.highpassHz ?? 10;

        if (d.compThreshold !== null) {
          slot.compressor.threshold.value = d.compThreshold;
          slot.compressor.ratio.value = d.compRatio;
          slot.compressor.attack.value = d.compAttack;
          slot.compressor.release.value = d.compRelease;
          slot.makeupGain.gain.value = d.compMakeupGain;
        } else {
          slot.compressor.threshold.value = 0;
          slot.compressor.ratio.value = 1;
          slot.makeupGain.gain.value = 1;
        }

        if (d.echoDelaySec > 0 && d.echoDecay > 0) {
          slot.delayNode.delayTime.value = d.echoDelaySec;
          slot.delayFeedback.gain.value = Math.min(0.7, d.echoDecay * 0.7);
          slot.delayWet.gain.value = Math.min(0.6, d.echoDecay);
        } else {
          slot.delayFeedback.gain.value = 0;
          slot.delayWet.gain.value = 0;
        }

        const drift = Math.abs(slot.audioEl.currentTime - layer.sourceTime);
        if (forceSeek || drift > 0.24) {
          if (slot.audioEl.readyState >= 1) {
            try {
              slot.audioEl.currentTime = layer.sourceTime;
            } catch {
              // ignore
            }
          }
        }
        if (slot.audioEl.paused && slot.audioEl.readyState >= 2) {
          void slot.audioEl.play().catch(() => undefined);
        }
      }
    },
    []
  );

  useEffect(() => {
    let rafId = 0;
    let lastTs = performance.now();
    const bufL = new Uint8Array(256);
    const bufR = new Uint8Array(256);

    const tick = (now: number) => {
      const dt = Math.min(0.1, (now - lastTs) / 1000);
      lastTs = now;

      const seq = seqRef.current;
      const totalDur = getSequenceDuration(seq);
      const startBound =
        workAreaModeRef.current && seq.workAreaIn !== null ? seq.workAreaIn : 0;
      const endBound =
        workAreaModeRef.current && seq.workAreaOut !== null && seq.workAreaOut > startBound + 0.1
          ? seq.workAreaOut
          : totalDur;

      if (isPlayingRef.current && endBound > 0) {
        let next = timeRef.current + dt * rateRef.current;
        if (next >= endBound) {
          if (loopRef.current) {
            next = startBound;
          } else {
            next = endBound;
            isPlayingRef.current = false;
            setIsPlaying(false);
          }
        } else if (next < startBound) {
          next = startBound;
          isPlayingRef.current = false;
          setIsPlaying(false);
        }
        timeRef.current = Number(next.toFixed(3));
        setCurrentTime(timeRef.current);
        syncMediaElements(timeRef.current, isPlayingRef.current, rateRef.current, false);

        const aL = analyserLRef.current;
        const aR = analyserRRef.current;
        if (aL && aR) {
          aL.getByteTimeDomainData(bufL);
          aR.getByteTimeDomainData(bufR);
          let sumL = 0;
          let sumR = 0;
          for (let i = 0; i < bufL.length; i++) {
            const vL = (bufL[i] - 128) / 128;
            const vR = (bufR[i] - 128) / 128;
            sumL += vL * vL;
            sumR += vR * vR;
          }
          const rmsL = Math.min(1, Math.sqrt(sumL / bufL.length) * 2.8);
          const rmsR = Math.min(1, Math.sqrt(sumR / bufR.length) * 2.8);
          peakLRef.current = Math.max(rmsL, peakLRef.current * 0.982);
          peakRRef.current = Math.max(rmsR, peakRRef.current * 0.982);
          setAudioLevels({ left: rmsL, right: rmsR, peakL: peakLRef.current, peakR: peakRRef.current });
        }
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [syncMediaElements]);

  useEffect(() => {
    if (!isPlaying) {
      peakLRef.current = 0;
      peakRRef.current = 0;
      setAudioLevels({ left: 0, right: 0, peakL: 0, peakR: 0 });
      syncMediaElements(timeRef.current, false, 1, false);
    }
  }, [isPlaying, syncMediaElements]);

  useEffect(() => {
    if (!isPlayingRef.current) {
      syncMediaElements(timeRef.current, false, 1, true);
    }
  }, [sequence, globalFxMuted, syncMediaElements]);

  const seek = useCallback(
    (seconds: number) => {
      const totalDur = Math.max(0, getSequenceDuration(seqRef.current));
      const clamped = Number(Math.max(0, Math.min(totalDur || 3600, seconds)).toFixed(3));
      timeRef.current = clamped;
      setCurrentTime(clamped);
      syncMediaElements(clamped, isPlayingRef.current, rateRef.current, true);
    },
    [syncMediaElements]
  );

  const play = useCallback(
    (rate = 1, withinWorkArea = false) => {
      ensureAudioGraph();
      const totalDur = getSequenceDuration(seqRef.current);
      if (totalDur <= 0) return;
      setPlayWithinWorkArea(withinWorkArea);
      workAreaModeRef.current = withinWorkArea;
      setPlaybackRate(rate);
      rateRef.current = rate;
      if (withinWorkArea && seqRef.current.workAreaIn !== null) {
        timeRef.current = seqRef.current.workAreaIn;
        setCurrentTime(seqRef.current.workAreaIn);
      } else if (timeRef.current >= totalDur - 0.05 && rate > 0) {
        timeRef.current = 0;
        setCurrentTime(0);
      }
      isPlayingRef.current = true;
      setIsPlaying(true);
      syncMediaElements(timeRef.current, true, rate, true);
    },
    [ensureAudioGraph, syncMediaElements]
  );

  const pause = useCallback(() => {
    isPlayingRef.current = false;
    setIsPlaying(false);
    setPlaybackRate(1);
    rateRef.current = 1;
    syncMediaElements(timeRef.current, false, 1, false);
  }, [syncMediaElements]);

  const togglePlayPause = useCallback(() => {
    if (isPlayingRef.current) pause();
    else play(1, false);
  }, [pause, play]);

  const playInToOut = useCallback(() => {
    const seq = seqRef.current;
    if (seq.workAreaIn !== null || seq.workAreaOut !== null) play(1, true);
    else play(1, false);
  }, [play]);

  const shuttleForward = useCallback(() => {
    const nextRate = isPlayingRef.current
      ? Math.min(4, rateRef.current >= 1 ? rateRef.current + 0.5 : 1)
      : 1;
    play(nextRate, workAreaModeRef.current);
  }, [play]);

  const shuttleReverse = useCallback(() => {
    seek(Math.max(0, timeRef.current - 2));
  }, [seek]);

  const activeLayers = useMemo(
    () => computeActiveLayers(sequence, currentTime, globalFxMuted),
    [sequence, currentTime, globalFxMuted]
  );

  const sequenceDuration = useMemo(() => {
    let maxEnd = 0;
    for (const c of sequence.clips) {
      if (!c.disabled) maxEnd = Math.max(maxEnd, getClipEnd(c));
    }
    return Number(maxEnd.toFixed(3));
  }, [sequence.clips]);

  return {
    v1VideoRef,
    v2VideoRef,
    currentTime,
    sequenceDuration,
    isPlaying,
    playbackRate,
    loopPlayback,
    setLoopPlayback,
    audioLevels,
    activeLayers,
    seek,
    play,
    pause,
    togglePlayPause,
    playInToOut,
    shuttleForward,
    shuttleReverse,
  };
}
