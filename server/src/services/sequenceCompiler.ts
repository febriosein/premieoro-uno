import fs from 'node:fs';
import type {
  BitratePlan,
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
 * Builds an FFmpeg piecewise-linear opacity expression (0..1) from Pen Tool keyframes.
 */
export function buildOpacityKeyframeExpr(
  keyframes: SequenceKeyframe[],
  fallbackPct: number,
  timeOffset = 0
): string | null {
  if (keyframes.length === 0) return null;
  const sorted = [...keyframes]
    .map((k) => ({ time: Math.max(0, k.time - timeOffset), value: Math.max(0, Math.min(100, k.value)) / 100 }))
    .sort((a, b) => a.time - b.time);
  if (sorted.length === 1) {
    return sorted[0].value.toFixed(3);
  }
  const buildPiece = (idx: number): string => {
    if (idx >= sorted.length - 1) {
      return sorted[sorted.length - 1].value.toFixed(3);
    }
    const a = sorted[idx];
    const b = sorted[idx + 1];
    const dt = Math.max(0.01, b.time - a.time);
    const slope = (b.value - a.value) / dt;
    const interp = `(${a.value.toFixed(3)}+(${slope.toFixed(4)})*(T-${a.time.toFixed(3)}))`;
    return `if(lt(T,${b.time.toFixed(3)}),${interp},${buildPiece(idx + 1)})`;
  };
  const first = sorted[0];
  const fallbackVal = Math.max(0, Math.min(1, fallbackPct / 100)).toFixed(3);
  void fallbackVal;
  return `clip(if(lt(T,${first.time.toFixed(3)}),${first.value.toFixed(3)},${buildPiece(0)}),0,1)`;
}

/**
 * Builds an FFmpeg linear-interpolated dB volume expression from Pen Tool keyframes.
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
  const sorted = [...keyframes]
    .map((k) => ({ time: Math.max(0, k.time - timeOffset), value: k.value }))
    .sort((a, b) => a.time - b.time);
  if (sorted.length === 1) {
    const db = sorted[0].value;
    return Math.abs(db) < 0.05 ? null : `${db.toFixed(1)}dB`;
  }

  // Piecewise linear expression in dB, converted to amplitude via pow(10, db/20)
  const buildPiece = (idx: number): string => {
    if (idx >= sorted.length - 1) {
      return sorted[sorted.length - 1].value.toFixed(2);
    }
    const a = sorted[idx];
    const b = sorted[idx + 1];
    const dt = Math.max(0.01, b.time - a.time);
    const slope = (b.value - a.value) / dt;
    const interp = `(${a.value.toFixed(2)}+(${slope.toFixed(4)})*(t-${a.time.toFixed(3)}))`;
    return `if(lt(t,${b.time.toFixed(3)}),${interp},${buildPiece(idx + 1)})`;
  };

  const first = sorted[0];
  const fullDbExpr = `if(lt(t,${first.time.toFixed(3)}),${first.value.toFixed(2)},${buildPiece(0)})`;
  return `pow(10,(${fullDbExpr})/20)`;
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
 * Pure multi-input compiler translating a full Premiere Pro multi-track Sequence
 * (V1/V2/V3 + A1/A2 + Transitions + PiP + Pen Keyframes + Titles + Captions)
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

  // Filter clips active within window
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

      const isBaseTrack = clip.trackId === 'V1';
      const vPre: string[] = [
        `trim=start=${srcIn}:end=${srcOut}`,
        `setpts=(PTS-STARTPTS)/${speed.toFixed(4)}`,
      ];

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

      // Per-clip rotation & flip
      if (clip.transform.rotate === 90) vPre.push('transpose=1');
      else if (clip.transform.rotate === 180) vPre.push('transpose=1', 'transpose=1');
      else if (clip.transform.rotate === 270) vPre.push('transpose=2');
      if (clip.transform.flipH) vPre.push('hflip');
      if (clip.transform.flipV) vPre.push('vflip');

      const rawLabel = `vc${layerIdx}_pre`;
      chains.push(`[${inIdx}:v]${vPre.join(',')}[${rawLabel}]`);

      let sizedLabel = `vc${layerIdx}_sized`;
      const scalePct = Math.max(10, Math.min(300, clip.transform.scale || 100));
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
      } else if (isBaseTrack && scalePct === 100) {
        chains.push(`[${rawLabel}]scale=${outW}:${outH},setsar=1[${sizedLabel}]`);
      } else {
        // Picture-in-Picture / Scaled clip (V2 or scaled V1)
        const boxW = toEvenDimension((outW * scalePct) / 100);
        const boxH = toEvenDimension((outH * scalePct) / 100);
        chains.push(
          `[${rawLabel}]scale=${boxW}:${boxH}:force_original_aspect_ratio=decrease,setsar=1[${sizedLabel}]`
        );
      }

      // Opacity + Pen Tool Opacity Keyframes + Transitions + Sequence Time Alignment
      const alphaOps: string[] = ['format=rgba'];
      const kfOffset = Math.max(0, visStart - clip.timelineStart);
      const opKfExpr = buildOpacityKeyframeExpr(clip.opacityKeyframes ?? [], clip.opacity ?? 100, kfOffset);
      if (opKfExpr) {
        alphaOps.push(`geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='alpha(X,Y)*(${opKfExpr})'`);
      } else {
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

      const offX = Math.round(((clip.transform.posX || 0) / 100) * outW);
      const offY = Math.round(((clip.transform.posY || 0) / 100) * outH);
      const xExpr = isBaseTrack && scalePct === 100 && offX === 0 ? '0' : `(W-w)/2+(${offX})`;
      const yExpr = isBaseTrack && scalePct === 100 && offY === 0 ? '0' : `(H-h)/2+(${offY})`;

      const nextCanvas = `vcanvas${layerIdx + 1}`;
      chains.push(
        `[${canvasLabel}][${timedLabel}]overlay=x=${xExpr}:y=${yExpr}:enable='between(t,${localStart},${localEnd})':eof_action=pass[${nextCanvas}]`
      );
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

  // 2. Multi-Track Audio Mixing Pipeline (A1 + A2 + Pen Keyframes + Crossfades)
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

      // Volume dB / Pen Tool Keyframe expression
      const kfOffset = Math.max(0, visStart - clip.timelineStart);
      const volExpr = buildVolumeKeyframeExpr(clip.volumeKeyframes, clip.volumeDb, kfOffset);
      if (volExpr) {
        if (volExpr.endsWith('dB')) {
          aOps.push(`volume=${volExpr}`);
        } else {
          aOps.push(`volume='${volExpr}':eval=frame`);
        }
      }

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
