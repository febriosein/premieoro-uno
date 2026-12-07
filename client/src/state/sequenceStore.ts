import { useCallback, useState } from 'react';
import {
  createDefaultFixedAudio,
  createDefaultFixedVideo,
  createEffectInstance,
  getEffectCatalogEntry,
} from '../lib/effectsCatalog';
import type {
  AnimatedTrackMap,
  AppliedEffectInstance,
  AppliedEffectType,
  ClipLabelColor,
  FixedAudioEffects,
  FixedVideoEffects,
  KeyframeInterpolation,
  PasteAttributesMask,
  PropertyKeyframe,
  SequenceMarker,
  SequenceState,
  TimelineClip,
  TrackState,
  TransitionType,
} from '../types/sequence';
import type { PlatformPreset, VideoMetadata } from '../types/video';

const MAX_HISTORY = 60;
const MIN_CLIP_DUR = 0.1;
let uidSeq = 1;
function uid(prefix: string): string {
  return `${prefix}-${Date.now()}-${uidSeq++}`;
}

export function getClipDuration(clip: Pick<TimelineClip, 'sourceIn' | 'sourceOut' | 'speed'>): number {
  const raw = Math.max(0.05, clip.sourceOut - clip.sourceIn);
  return Number((raw / Math.max(0.25, clip.speed || 1)).toFixed(3));
}

export function getClipEnd(clip: Pick<TimelineClip, 'timelineStart' | 'sourceIn' | 'sourceOut' | 'speed'>): number {
  return Number((clip.timelineStart + getClipDuration(clip)).toFixed(3));
}

export function getSequenceDuration(state: SequenceState): number {
  let maxEnd = 0;
  for (const c of state.clips) {
    if (c.disabled) continue;
    const end = getClipEnd(c);
    if (end > maxEnd) maxEnd = end;
  }
  return Number(maxEnd.toFixed(3));
}

export function createDefaultTracks(): TrackState[] {
  return [
    {
      id: 'C1',
      name: 'C1',
      kind: 'captions',
      locked: false,
      visible: true,
      muted: false,
      solo: false,
      syncLock: true,
      targeted: false,
      height: 24,
    },
    {
      id: 'V3',
      name: 'V3',
      kind: 'video',
      locked: false,
      visible: true,
      muted: false,
      solo: false,
      syncLock: true,
      targeted: false,
      height: 28,
    },
    {
      id: 'V2',
      name: 'V2',
      kind: 'video',
      locked: false,
      visible: true,
      muted: false,
      solo: false,
      syncLock: true,
      targeted: false,
      height: 34,
    },
    {
      id: 'V1',
      name: 'V1',
      kind: 'video',
      locked: false,
      visible: true,
      muted: false,
      solo: false,
      syncLock: true,
      targeted: true,
      height: 44,
    },
    {
      id: 'A1',
      name: 'A1',
      kind: 'audio',
      locked: false,
      visible: true,
      muted: false,
      solo: false,
      syncLock: true,
      targeted: true,
      height: 40,
    },
    {
      id: 'A2',
      name: 'A2',
      kind: 'audio',
      locked: false,
      visible: true,
      muted: false,
      solo: false,
      syncLock: true,
      targeted: false,
      height: 32,
    },
  ];
}

export function createEmptySequenceState(): SequenceState {
  return {
    tracks: createDefaultTracks(),
    clips: [],
    markers: [],
    workAreaIn: null,
    workAreaOut: null,
    linkedSelection: true,
    snapEnabled: true,
    settings: {
      resolutionPreset: 'original',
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
      effects: {
        stabilize: false,
        fadeIn: 0,
        fadeOut: 0,
        fps: null,
      },
      audio: {
        mode: 'auto',
        normalize: false,
        denoise: false,
      },
      subtitleEnabled: false,
      subtitleFileName: null,
      subtitleStyle: {
        fontSize: 34,
        primaryColor: '#ffffff',
        outlineColor: '#000000',
        position: 'bottom',
        boxBg: true,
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
        exportRange: 'entire',
      },
      platformPresetId: null,
    },
  };
}

/**
 * Builds linked V1 (+ A1 if media has audio) clips or audio-only clip on A1/A2.
 */
export function buildClipsForMedia(
  meta: VideoMetadata,
  timelineStart: number,
  targetVideoTrack = 'V1',
  targetAudioTrack = 'A1'
): TimelineClip[] {
  const linkGroupId = meta.mediaType !== 'audio' && meta.hasAudio ? uid('link') : null;
  const dur = Number(meta.duration.toFixed(3));
  const clips: TimelineClip[] = [];

  if (meta.mediaType !== 'audio') {
    clips.push({
      id: uid('clip-v'),
      name: meta.originalName,
      kind: 'video',
      trackId: targetVideoTrack,
      mediaJobId: meta.jobId,
      mediaDuration: dur,
      linkGroupId,
      timelineStart: Number(Math.max(0, timelineStart).toFixed(3)),
      sourceIn: 0,
      sourceOut: dur,
      speed: 1,
      opacity: 100,
      opacityKeyframes: [],
      volumeDb: 0,
      volumeKeyframes: [],
      transform: {
        scale: targetVideoTrack === 'V2' ? 45 : 100,
        posX: targetVideoTrack === 'V2' ? 24 : 0,
        posY: targetVideoTrack === 'V2' ? -22 : 0,
        rotate: 0,
        flipH: false,
        flipV: false,
      },
      transitionIn: { type: 'none', duration: 0 },
      transitionOut: { type: 'none', duration: 0 },
      labelColor: targetVideoTrack === 'V2' ? 'iris' : 'cerulean',
      disabled: false,
      fixedVideo: createDefaultFixedVideo(),
      fixedAudio: createDefaultFixedAudio(),
      animatedProps: {},
      appliedEffects: [],
    });
  }

  if (meta.hasAudio) {
    clips.push({
      id: uid('clip-a'),
      name: meta.originalName,
      kind: 'audio',
      trackId: meta.mediaType === 'audio' ? targetAudioTrack : targetAudioTrack,
      mediaJobId: meta.jobId,
      mediaDuration: dur,
      linkGroupId,
      timelineStart: Number(Math.max(0, timelineStart).toFixed(3)),
      sourceIn: 0,
      sourceOut: dur,
      speed: 1,
      opacity: 100,
      opacityKeyframes: [],
      volumeDb: 0,
      volumeKeyframes: [],
      transform: { scale: 100, posX: 0, posY: 0, rotate: 0, flipH: false, flipV: false },
      transitionIn: { type: 'none', duration: 0 },
      transitionOut: { type: 'none', duration: 0 },
      labelColor: meta.mediaType === 'audio' ? 'caribbean' : 'forest',
      disabled: false,
      fixedVideo: createDefaultFixedVideo(),
      fixedAudio: createDefaultFixedAudio(),
      animatedProps: {},
      appliedEffects: [],
    });
  }

  return clips;
}

export function createSequenceForFirstMedia(meta: VideoMetadata): SequenceState {
  const base = createEmptySequenceState();
  const sizeMB = meta.fileSizeBytes / (1024 * 1024);
  let targetSizeBytes = 10 * 1024 * 1024;
  if (sizeMB < 14 && sizeMB >= 1.5) {
    targetSizeBytes = Math.round(Math.max(0.5, Number((sizeMB * 0.6).toFixed(1))) * 1024 * 1024);
  } else if (sizeMB < 1.5) {
    targetSizeBytes = Math.max(100 * 1024, Math.round(meta.fileSizeBytes * 0.6));
  }

  const initialClips = buildClipsForMedia(
    meta,
    0,
    'V1',
    meta.mediaType === 'audio' ? 'A1' : 'A1'
  );

  return {
    ...base,
    clips: initialClips,
    settings: {
      ...base.settings,
      customWidth: meta.displayWidth || 1280,
      customHeight: meta.displayHeight || 720,
      audio: {
        ...base.settings.audio,
        mode: meta.hasAudio ? 'auto' : 'mute',
      },
      output: {
        ...base.settings.output,
        targetSizeBytes,
      },
    },
  };
}

function isTrackLocked(state: SequenceState, trackId: string): boolean {
  return state.tracks.find((t) => t.id === trackId)?.locked ?? false;
}

function expandWithLinkedIds(state: SequenceState, clipIds: string[]): Set<string> {
  const result = new Set<string>();
  const linkGroups = new Set<string>();

  for (const id of clipIds) {
    const clip = state.clips.find((c) => c.id === id);
    if (!clip || isTrackLocked(state, clip.trackId)) continue;
    result.add(id);
    if (state.linkedSelection && clip.linkGroupId) {
      linkGroups.add(clip.linkGroupId);
    }
  }

  if (linkGroups.size > 0) {
    for (const c of state.clips) {
      if (c.linkGroupId && linkGroups.has(c.linkGroupId) && !isTrackLocked(state, c.trackId)) {
        result.add(c.id);
      }
    }
  }
  return result;
}

/* ==================== PURE PREMIERE PRO NLE TOOL OPERATIONS ==================== */

/** V — Selection Tool: move selected clips in sequence time & optionally across tracks */
export function opMoveClips(
  state: SequenceState,
  clipIds: string[],
  deltaTime: number,
  trackOverrides?: Record<string, string>
): SequenceState {
  const ids = expandWithLinkedIds(state, clipIds);
  if (ids.size === 0) return state;

  // Clamp deltaTime so no moved clip starts before 0
  let minStart = Infinity;
  for (const c of state.clips) {
    if (ids.has(c.id)) minStart = Math.min(minStart, c.timelineStart);
  }
  const safeDelta = Math.max(-minStart, deltaTime);

  return {
    ...state,
    clips: state.clips.map((c) => {
      if (!ids.has(c.id)) return c;
      const nextTrack = trackOverrides?.[c.id] ?? c.trackId;
      return {
        ...c,
        trackId: nextTrack,
        timelineStart: Number(Math.max(0, c.timelineStart + safeDelta).toFixed(3)),
      };
    }),
  };
}

/** A / Shift+A — Track Select Forward / Backward */
export function opSelectTrackDirection(
  state: SequenceState,
  anchorTime: number,
  direction: 'forward' | 'backward',
  singleTrackId?: string
): string[] {
  return state.clips
    .filter((c) => {
      if (isTrackLocked(state, c.trackId)) return false;
      if (singleTrackId && c.trackId !== singleTrackId) return false;
      if (direction === 'forward') return c.timelineStart >= anchorTime - 0.02;
      return getClipEnd(c) <= anchorTime + 0.02;
    })
    .map((c) => c.id);
}

/** V — Standard Trim (leaves gap, does not move neighbors) */
export function opStandardTrim(
  state: SequenceState,
  clipId: string,
  edge: 'in' | 'out',
  deltaTimelineSec: number
): SequenceState {
  const ids = expandWithLinkedIds(state, [clipId]);
  if (ids.size === 0) return state;

  return {
    ...state,
    clips: state.clips.map((c) => {
      if (!ids.has(c.id)) return c;
      const sourceDelta = deltaTimelineSec * c.speed;

      if (edge === 'in') {
        const maxSourceIn = c.sourceOut - MIN_CLIP_DUR * c.speed;
        const clampedSourceIn = Math.max(0, Math.min(maxSourceIn, c.sourceIn + sourceDelta));
        const actualTimelineShift = (clampedSourceIn - c.sourceIn) / c.speed;
        const nextStart = Math.max(0, c.timelineStart + actualTimelineShift);
        const shiftUsed = nextStart - c.timelineStart;
        return {
          ...c,
          timelineStart: Number(nextStart.toFixed(3)),
          sourceIn: Number((c.sourceIn + shiftUsed * c.speed).toFixed(3)),
        };
      } else {
        const minSourceOut = c.sourceIn + MIN_CLIP_DUR * c.speed;
        const maxOut = c.kind === 'text' ? 3600 : c.mediaDuration;
        const nextSourceOut = Math.max(minSourceOut, Math.min(maxOut, c.sourceOut + sourceDelta));
        return {
          ...c,
          sourceOut: Number(nextSourceOut.toFixed(3)),
        };
      }
    }),
  };
}

/** B — Ripple Edit Tool: trims edge AND ripples downstream clips cleanly */
export function opRippleTrim(
  state: SequenceState,
  clipId: string,
  edge: 'in' | 'out',
  deltaTimelineSec: number
): SequenceState {
  const primary = state.clips.find((c) => c.id === clipId);
  if (!primary || isTrackLocked(state, primary.trackId)) return state;

  const linkedIds = expandWithLinkedIds(state, [clipId]);
  const oldEnd = getClipEnd(primary);
  const oldDur = getClipDuration(primary);

  const trimmed = opStandardTrim(state, clipId, edge, deltaTimelineSec);
  const updatedPrimary = trimmed.clips.find((c) => c.id === clipId);
  if (!updatedPrimary) return state;

  const newDur = getClipDuration(updatedPrimary);
  const durDelta = Number((newDur - oldDur).toFixed(3));
  if (Math.abs(durDelta) < 0.001) return trimmed;

  // If trimming In edge in ripple mode, keep clip anchored at original timelineStart and shift downstream
  return {
    ...trimmed,
    clips: trimmed.clips.map((c) => {
      if (linkedIds.has(c.id)) {
        if (edge === 'in') {
          return { ...c, timelineStart: primary.timelineStart };
        }
        return c;
      }
      const track = state.tracks.find((t) => t.id === c.trackId);
      if (!track || track.locked || !track.syncLock) return c;
      if (c.timelineStart >= oldEnd - 0.03) {
        return {
          ...c,
          timelineStart: Number(Math.max(0, c.timelineStart + durDelta).toFixed(3)),
        };
      }
      return c;
    }),
  };
}

/** N — Rolling Edit Tool: moves shared cut boundary between two adjacent clips */
export function opRollingEdit(
  state: SequenceState,
  leftClipId: string,
  rightClipId: string,
  deltaTimelineSec: number
): SequenceState {
  const left = state.clips.find((c) => c.id === leftClipId);
  const right = state.clips.find((c) => c.id === rightClipId);
  if (!left || !right) return state;
  if (isTrackLocked(state, left.trackId) || isTrackLocked(state, right.trackId)) return state;

  const maxExtendLeft =
    left.kind === 'text' ? 600 : (left.mediaDuration - left.sourceOut) / left.speed;
  const maxTrimLeft = getClipDuration(left) - MIN_CLIP_DUR;
  const maxExtendRight = right.sourceIn / right.speed;
  const maxTrimRight = getClipDuration(right) - MIN_CLIP_DUR;

  const clampedDelta = Math.max(
    -Math.min(maxTrimLeft, maxExtendRight),
    Math.min(Math.min(maxExtendLeft, maxTrimRight), deltaTimelineSec)
  );
  if (Math.abs(clampedDelta) < 0.001) return state;

  const leftIds = expandWithLinkedIds(state, [leftClipId]);
  const rightIds = expandWithLinkedIds(state, [rightClipId]);

  return {
    ...state,
    clips: state.clips.map((c) => {
      if (leftIds.has(c.id)) {
        const maxOut = c.kind === 'text' ? 3600 : c.mediaDuration;
        return {
          ...c,
          sourceOut: Number(
            Math.max(
              c.sourceIn + MIN_CLIP_DUR * c.speed,
              Math.min(maxOut, c.sourceOut + clampedDelta * c.speed)
            ).toFixed(3)
          ),
        };
      }
      if (rightIds.has(c.id)) {
        const nextIn = Math.max(
          0,
          Math.min(c.sourceOut - MIN_CLIP_DUR * c.speed, c.sourceIn + clampedDelta * c.speed)
        );
        return {
          ...c,
          sourceIn: Number(nextIn.toFixed(3)),
          timelineStart: Number(Math.max(0, c.timelineStart + clampedDelta).toFixed(3)),
        };
      }
      return c;
    }),
  };
}

/** R — Rate Stretch Tool: stretches clip duration by modifying playback speed */
export function opRateStretch(
  state: SequenceState,
  clipId: string,
  edge: 'in' | 'out',
  deltaTimelineSec: number
): SequenceState {
  const ids = expandWithLinkedIds(state, [clipId]);
  if (ids.size === 0) return state;

  return {
    ...state,
    clips: state.clips.map((c) => {
      if (!ids.has(c.id)) return c;
      const rawDur = Math.max(0.05, c.sourceOut - c.sourceIn);
      const curDur = getClipDuration(c);
      const targetDur = edge === 'out' ? curDur + deltaTimelineSec : curDur - deltaTimelineSec;
      const clampedDur = Math.max(rawDur / 4.0, Math.min(rawDur / 0.25, Math.max(0.15, targetDur)));
      const nextSpeed = Number(Math.max(0.25, Math.min(4.0, rawDur / clampedDur)).toFixed(3));
      const actualNewDur = rawDur / nextSpeed;
      const nextStart =
        edge === 'in'
          ? Math.max(0, getClipEnd(c) - actualNewDur)
          : c.timelineStart;

      return {
        ...c,
        speed: nextSpeed,
        timelineStart: Number(nextStart.toFixed(3)),
      };
    }),
  };
}

/** C — Razor Tool: splits target clip (+ linked partner) or ALL unlocked clips at cutTime */
export function opRazorSplit(
  state: SequenceState,
  cutTime: number,
  target: { clipId?: string; allTracks?: boolean }
): SequenceState {
  const cut = Number(cutTime.toFixed(3));
  let candidateIds: Set<string>;

  if (target.allTracks) {
    candidateIds = new Set(
      state.clips
        .filter(
          (c) =>
            !isTrackLocked(state, c.trackId) &&
            cut > c.timelineStart + 0.08 &&
            cut < getClipEnd(c) - 0.08
        )
        .map((c) => c.id)
    );
  } else if (target.clipId) {
    candidateIds = expandWithLinkedIds(state, [target.clipId]);
  } else {
    return state;
  }

  const linkRemapRight = new Map<string, string>();
  const nextClips: TimelineClip[] = [];
  let changed = false;

  for (const clip of state.clips) {
    if (
      !candidateIds.has(clip.id) ||
      cut <= clip.timelineStart + 0.08 ||
      cut >= getClipEnd(clip) - 0.08
    ) {
      nextClips.push(clip);
      continue;
    }

    changed = true;
    const localCut = Number((cut - clip.timelineStart).toFixed(3));
    const sourceCut = Number((clip.sourceIn + localCut * clip.speed).toFixed(3));

    let rightLinkId: string | null = null;
    if (clip.linkGroupId) {
      rightLinkId = linkRemapRight.get(clip.linkGroupId) ?? uid('link');
      linkRemapRight.set(clip.linkGroupId, rightLinkId);
    }

    const leftOpacityKfs = clip.opacityKeyframes.filter((k) => k.time <= localCut);
    const rightOpacityKfs = clip.opacityKeyframes
      .filter((k) => k.time >= localCut)
      .map((k) => ({ ...k, time: Number((k.time - localCut).toFixed(3)) }));

    const leftVolKfs = clip.volumeKeyframes.filter((k) => k.time <= localCut);
    const rightVolKfs = clip.volumeKeyframes
      .filter((k) => k.time >= localCut)
      .map((k) => ({ ...k, time: Number((k.time - localCut).toFixed(3)) }));

    const leftAnim: AnimatedTrackMap = {};
    const rightAnim: AnimatedTrackMap = {};
    if (clip.animatedProps) {
      for (const [k, list] of Object.entries(clip.animatedProps)) {
        const l = list.filter((pt) => pt.time <= localCut);
        const r = list
          .filter((pt) => pt.time >= localCut)
          .map((pt) => ({ ...pt, id: uid('kf'), time: Number((pt.time - localCut).toFixed(3)) }));
        if (l.length > 0) leftAnim[k] = l;
        if (r.length > 0) rightAnim[k] = r;
      }
    }

    nextClips.push({
      ...clip,
      sourceOut: sourceCut,
      opacityKeyframes: leftOpacityKfs,
      volumeKeyframes: leftVolKfs,
      animatedProps: leftAnim,
      transitionOut: { type: 'none', duration: 0 },
    });

    nextClips.push({
      ...clip,
      id: uid(`${clip.id}_r`),
      linkGroupId: rightLinkId,
      timelineStart: cut,
      sourceIn: sourceCut,
      opacityKeyframes: rightOpacityKfs,
      volumeKeyframes: rightVolKfs,
      animatedProps: rightAnim,
      appliedEffects: (clip.appliedEffects ?? []).map((fx) => ({
        ...fx,
        id: uid(`fx-${fx.type}`),
        params: { ...fx.params },
      })),
      transitionIn: { type: 'none', duration: 0 },
    });
  }

  return changed ? { ...state, clips: nextClips } : state;
}

/** Y — Slip Tool: shifts sourceIn & sourceOut together without moving clip on timeline */
export function opSlipClip(
  state: SequenceState,
  clipId: string,
  deltaSourceSec: number
): SequenceState {
  const ids = expandWithLinkedIds(state, [clipId]);
  if (ids.size === 0) return state;

  return {
    ...state,
    clips: state.clips.map((c) => {
      if (!ids.has(c.id) || c.kind === 'text') return c;
      const minDelta = -c.sourceIn;
      const maxDelta = c.mediaDuration - c.sourceOut;
      const clamped = Math.max(minDelta, Math.min(maxDelta, deltaSourceSec));
      return {
        ...c,
        sourceIn: Number((c.sourceIn + clamped).toFixed(3)),
        sourceOut: Number((c.sourceOut + clamped).toFixed(3)),
      };
    }),
  };
}

/** U — Slide Tool: slides middle clip while adjusting neighboring clip edges */
export function opSlideClip(
  state: SequenceState,
  clipId: string,
  deltaTimelineSec: number
): SequenceState {
  const target = state.clips.find((c) => c.id === clipId);
  if (!target || isTrackLocked(state, target.trackId)) return state;

  const sameTrack = state.clips
    .filter((c) => c.trackId === target.trackId && c.id !== target.id)
    .sort((a, b) => a.timelineStart - b.timelineStart);

  const targetStart = target.timelineStart;
  const targetEnd = getClipEnd(target);

  const prevClip = [...sameTrack]
    .reverse()
    .find((c) => Math.abs(getClipEnd(c) - targetStart) <= 0.08);
  const nextClip = sameTrack.find((c) => Math.abs(c.timelineStart - targetEnd) <= 0.08);

  let minDelta = -targetStart;
  let maxDelta = 600;

  if (prevClip) {
    minDelta = Math.max(minDelta, -(getClipDuration(prevClip) - MIN_CLIP_DUR));
    if (prevClip.kind !== 'text') {
      maxDelta = Math.min(maxDelta, (prevClip.mediaDuration - prevClip.sourceOut) / prevClip.speed);
    }
  }
  if (nextClip) {
    minDelta = Math.max(minDelta, -(nextClip.sourceIn / nextClip.speed));
    maxDelta = Math.min(maxDelta, getClipDuration(nextClip) - MIN_CLIP_DUR);
  }

  const safeDelta = Math.max(minDelta, Math.min(maxDelta, deltaTimelineSec));
  if (Math.abs(safeDelta) < 0.001) return state;

  const targetIds = expandWithLinkedIds(state, [clipId]);
  const prevIds = prevClip ? expandWithLinkedIds(state, [prevClip.id]) : new Set<string>();
  const nextIds = nextClip ? expandWithLinkedIds(state, [nextClip.id]) : new Set<string>();

  return {
    ...state,
    clips: state.clips.map((c) => {
      if (targetIds.has(c.id)) {
        return { ...c, timelineStart: Number(Math.max(0, c.timelineStart + safeDelta).toFixed(3)) };
      }
      if (prevIds.has(c.id)) {
        return { ...c, sourceOut: Number((c.sourceOut + safeDelta * c.speed).toFixed(3)) };
      }
      if (nextIds.has(c.id)) {
        return {
          ...c,
          sourceIn: Number(Math.max(0, c.sourceIn + safeDelta * c.speed).toFixed(3)),
          timelineStart: Number(Math.max(0, c.timelineStart + safeDelta).toFixed(3)),
        };
      }
      return c;
    }),
  };
}

/** P — Pen Tool: upsert or remove Volume/Opacity keyframe */
export function opUpsertKeyframe(
  state: SequenceState,
  clipId: string,
  property: 'volume' | 'opacity',
  localTime: number,
  value: number
): SequenceState {
  return {
    ...state,
    clips: state.clips.map((c) => {
      if (c.id !== clipId) return c;
      const dur = getClipDuration(c);
      const t = Number(Math.max(0, Math.min(dur, localTime)).toFixed(3));
      const clampedVal =
        property === 'opacity'
          ? Math.max(0, Math.min(100, Math.round(value)))
          : Math.max(-48, Math.min(12, Number(value.toFixed(1))));

      const field = property === 'opacity' ? 'opacityKeyframes' : 'volumeKeyframes';
      const existing = [...c[field]];
      const nearIdx = existing.findIndex((k) => Math.abs(k.time - t) < 0.08);
      if (nearIdx >= 0) {
        existing[nearIdx] = { time: t, value: clampedVal };
      } else {
        existing.push({ time: t, value: clampedVal });
      }
      existing.sort((a, b) => a.time - b.time);
      const nextAnim: AnimatedTrackMap = {
        ...(c.animatedProps ?? {}),
        [property]: existing.map((pt, idx) => ({
          id: `${property}-${idx}-${pt.time}`,
          time: pt.time,
          value: pt.value,
          interpolation: pt.interpolation ?? 'linear',
        })),
      };
      return { ...c, [field]: existing, animatedProps: nextAnim };
    }),
  };
}

export function opDeleteKeyframe(
  state: SequenceState,
  clipId: string,
  property: 'volume' | 'opacity',
  index: number
): SequenceState {
  return {
    ...state,
    clips: state.clips.map((c) => {
      if (c.id !== clipId) return c;
      const field = property === 'opacity' ? 'opacityKeyframes' : 'volumeKeyframes';
      const remaining = c[field].filter((_, i) => i !== index);
      const nextAnim: AnimatedTrackMap = { ...(c.animatedProps ?? {}) };
      if (remaining.length > 0) {
        nextAnim[property] = remaining.map((pt, idx) => ({
          id: `${property}-${idx}-${pt.time}`,
          time: pt.time,
          value: pt.value,
          interpolation: pt.interpolation ?? 'linear',
        }));
      } else {
        delete nextAnim[property];
      }
      return { ...c, [field]: remaining, animatedProps: nextAnim };
    }),
  };
}

/** T — Type Tool: insert independent movable Title / Graphic clip on V3 */
export function opAddTitleClip(
  state: SequenceState,
  startTime: number,
  text = 'Title Text',
  durationSec = 4,
  explicitId?: string
): { state: SequenceState; clipId: string } {
  const id = explicitId ?? uid('title');
  const clip: TimelineClip = {
    id,
    name: text.slice(0, 24) || 'Graphic Title',
    kind: 'text',
    trackId: 'V3',
    mediaJobId: null,
    mediaDuration: 3600,
    linkGroupId: null,
    timelineStart: Number(Math.max(0, startTime).toFixed(3)),
    sourceIn: 0,
    sourceOut: durationSec,
    speed: 1,
    opacity: 100,
    opacityKeyframes: [],
    volumeDb: 0,
    volumeKeyframes: [],
    transform: { scale: 100, posX: 0, posY: 0, rotate: 0, flipH: false, flipV: false },
    transitionIn: { type: 'cross_dissolve', duration: 0.25 },
    transitionOut: { type: 'cross_dissolve', duration: 0.25 },
    labelColor: 'rose',
    disabled: false,
    fixedVideo: createDefaultFixedVideo(),
    fixedAudio: createDefaultFixedAudio(),
    animatedProps: {},
    appliedEffects: [],
    titleStyle: {
      text,
      position: 'bottom-center',
      fontSize: 42,
      color: '#ffffff',
      opacity: 0.95,
      boxBg: true,
      fontFamily: 'Segoe UI',
      fontWeight: 700,
      letterSpacing: 0,
      lineHeight: 1.25,
      align: 'center',
      strokeEnabled: false,
      strokeColor: '#000000',
      strokeWidth: 2,
      shadowEnabled: false,
      shadowColor: '#000000',
      shadowBlur: 8,
      shadowOffsetX: 2,
      shadowOffsetY: 3,
      boxColor: '#000000',
      boxOpacity: 0.55,
      boxPadding: 10,
    },
  };

  return {
    clipId: id,
    state: { ...state, clips: [...state.clips, clip] },
  };
}

/** Delete (Lift) or Ripple Delete (Shift+Delete) */
export function opDeleteClips(
  state: SequenceState,
  clipIds: string[],
  ripple: boolean
): SequenceState {
  const ids = expandWithLinkedIds(state, clipIds);
  if (ids.size === 0) return state;

  const removed = state.clips.filter((c) => ids.has(c.id));
  let remaining = state.clips.filter((c) => !ids.has(c.id));

  if (ripple && removed.length > 0) {
    const earliestStart = Math.min(...removed.map((c) => c.timelineStart));
    const latestEnd = Math.max(...removed.map((c) => getClipEnd(c)));
    const gapDur = latestEnd - earliestStart;

    remaining = remaining.map((c) => {
      const track = state.tracks.find((t) => t.id === c.trackId);
      if (!track || track.locked || !track.syncLock) return c;
      if (c.timelineStart >= latestEnd - 0.03) {
        return {
          ...c,
          timelineStart: Number(Math.max(0, c.timelineStart - gapDur).toFixed(3)),
        };
      }
      return c;
    });
  }

  return { ...state, clips: remaining };
}

/** Ripple Delete empty gap on a track */
export function opRippleDeleteGap(
  state: SequenceState,
  gapStart: number,
  gapEnd: number
): SequenceState {
  const gapDur = gapEnd - gapStart;
  if (gapDur < 0.05) return state;
  return {
    ...state,
    clips: state.clips.map((c) => {
      const track = state.tracks.find((t) => t.id === c.trackId);
      if (!track || track.locked || !track.syncLock) return c;
      if (c.timelineStart >= gapEnd - 0.03) {
        return {
          ...c,
          timelineStart: Number(Math.max(0, c.timelineStart - gapDur).toFixed(3)),
        };
      }
      return c;
    }),
  };
}

export function opToggleLinkClips(state: SequenceState, clipIds: string[]): SequenceState {
  const selected = state.clips.filter((c) => clipIds.includes(c.id));
  const anyLinked = selected.some((c) => c.linkGroupId !== null);
  const newLinkId = anyLinked ? null : uid('link');
  const idSet = new Set(clipIds);

  // If unlinking, also clear partners sharing the same linkGroupId
  const groupsToUnlink = new Set(
    selected.map((c) => c.linkGroupId).filter((g): g is string => Boolean(g))
  );

  return {
    ...state,
    clips: state.clips.map((c) => {
      if (anyLinked && c.linkGroupId && groupsToUnlink.has(c.linkGroupId)) {
        return { ...c, linkGroupId: null };
      }
      if (!anyLinked && idSet.has(c.id)) {
        return { ...c, linkGroupId: newLinkId };
      }
      return c;
    }),
  };
}

export function opApplyTransition(
  state: SequenceState,
  clipIds: string[],
  edge: 'in' | 'out' | 'both',
  type: TransitionType,
  duration = 0.5
): SequenceState {
  const idSet = new Set(clipIds);
  return {
    ...state,
    clips: state.clips.map((c) => {
      if (!idSet.has(c.id)) return c;
      const maxTrans = Math.min(duration, getClipDuration(c) / 2);
      const trans = { type, duration: Number(maxTrans.toFixed(2)) };
      return {
        ...c,
        ...(edge === 'in' || edge === 'both' ? { transitionIn: trans } : {}),
        ...(edge === 'out' || edge === 'both' ? { transitionOut: trans } : {}),
      };
    }),
  };
}

/* ==================== PREMIERE PRO EFFECT CONTROLS OPERATIONS ==================== */

function syncLegacyKeyframeMirrors(
  clip: TimelineClip,
  propPath: string,
  list: PropertyKeyframe[]
): TimelineClip {
  const nextAnim: AnimatedTrackMap = { ...(clip.animatedProps ?? {}) };
  if (list.length > 0) {
    nextAnim[propPath] = [...list].sort((a, b) => a.time - b.time);
  } else {
    delete nextAnim[propPath];
  }

  let nextOpacityKfs = clip.opacityKeyframes;
  let nextVolumeKfs = clip.volumeKeyframes;
  if (propPath === 'opacity') {
    nextOpacityKfs = (nextAnim.opacity ?? []).map((k) => ({
      time: k.time,
      value: k.value,
      interpolation: k.interpolation,
    }));
  } else if (propPath === 'volume') {
    nextVolumeKfs = (nextAnim.volume ?? []).map((k) => ({
      time: k.time,
      value: k.value,
      interpolation: k.interpolation,
    }));
  }

  return {
    ...clip,
    animatedProps: nextAnim,
    opacityKeyframes: nextOpacityKfs,
    volumeKeyframes: nextVolumeKfs,
  };
}

export function getClipFixedVideo(clip: TimelineClip): FixedVideoEffects {
  return { ...createDefaultFixedVideo(), ...(clip.fixedVideo ?? {}) };
}

export function getClipFixedAudio(clip: TimelineClip): FixedAudioEffects {
  return { ...createDefaultFixedAudio(), ...(clip.fixedAudio ?? {}) };
}

/** Toggle Animation Stopwatch (⏱): enables keyframes at current time, or clears all keyframes */
export function opToggleStopwatch(
  state: SequenceState,
  clipId: string,
  propPath: string,
  localTime: number,
  currentValue: number
): SequenceState {
  return {
    ...state,
    clips: state.clips.map((c) => {
      if (c.id !== clipId) return c;
      const existing =
        c.animatedProps?.[propPath] ??
        (propPath === 'opacity' && c.opacityKeyframes.length > 0
          ? c.opacityKeyframes.map((k, i) => ({
              id: `op-${i}`,
              time: k.time,
              value: k.value,
              interpolation: k.interpolation ?? ('linear' as KeyframeInterpolation),
            }))
          : propPath === 'volume' && c.volumeKeyframes.length > 0
          ? c.volumeKeyframes.map((k, i) => ({
              id: `vol-${i}`,
              time: k.time,
              value: k.value,
              interpolation: k.interpolation ?? ('linear' as KeyframeInterpolation),
            }))
          : []);

      if (existing.length > 0) {
        return syncLegacyKeyframeMirrors(c, propPath, []);
      }
      const dur = getClipDuration(c);
      const t = Number(Math.max(0, Math.min(dur, localTime)).toFixed(3));
      const pt: PropertyKeyframe = {
        id: uid('kf'),
        time: t,
        value: Number(currentValue.toFixed(3)),
        interpolation: 'linear',
      };
      return syncLegacyKeyframeMirrors(c, propPath, [pt]);
    }),
  };
}

export function opUpsertPropertyKeyframe(
  state: SequenceState,
  clipId: string,
  propPath: string,
  localTime: number,
  value: number,
  interpolation?: KeyframeInterpolation
): SequenceState {
  return {
    ...state,
    clips: state.clips.map((c) => {
      if (c.id !== clipId) return c;
      const dur = getClipDuration(c);
      const t = Number(Math.max(0, Math.min(dur, localTime)).toFixed(3));
      const existing = [...(c.animatedProps?.[propPath] ?? [])];
      const nearIdx = existing.findIndex((k) => Math.abs(k.time - t) < 0.05);
      if (nearIdx >= 0) {
        existing[nearIdx] = {
          ...existing[nearIdx],
          time: t,
          value: Number(value.toFixed(3)),
          ...(interpolation ? { interpolation } : {}),
        };
      } else {
        existing.push({
          id: uid('kf'),
          time: t,
          value: Number(value.toFixed(3)),
          interpolation: interpolation ?? 'linear',
        });
      }
      return syncLegacyKeyframeMirrors(c, propPath, existing);
    }),
  };
}

export function opDeletePropertyKeyframe(
  state: SequenceState,
  clipId: string,
  propPath: string,
  keyframeId: string
): SequenceState {
  return {
    ...state,
    clips: state.clips.map((c) => {
      if (c.id !== clipId) return c;
      const existing = c.animatedProps?.[propPath] ?? [];
      return syncLegacyKeyframeMirrors(
        c,
        propPath,
        existing.filter((k) => k.id !== keyframeId)
      );
    }),
  };
}

export function opSetKeyframeInterpolation(
  state: SequenceState,
  clipId: string,
  propPath: string,
  keyframeId: string,
  interpolation: KeyframeInterpolation
): SequenceState {
  return {
    ...state,
    clips: state.clips.map((c) => {
      if (c.id !== clipId) return c;
      const existing = c.animatedProps?.[propPath] ?? [];
      return syncLegacyKeyframeMirrors(
        c,
        propPath,
        existing.map((k) => (k.id === keyframeId ? { ...k, interpolation } : k))
      );
    }),
  };
}

export function opMovePropertyKeyframe(
  state: SequenceState,
  clipId: string,
  propPath: string,
  keyframeId: string,
  newTime: number,
  newValue?: number
): SequenceState {
  return {
    ...state,
    clips: state.clips.map((c) => {
      if (c.id !== clipId) return c;
      const dur = getClipDuration(c);
      const t = Number(Math.max(0, Math.min(dur, newTime)).toFixed(3));
      const existing = c.animatedProps?.[propPath] ?? [];
      return syncLegacyKeyframeMirrors(
        c,
        propPath,
        existing.map((k) =>
          k.id === keyframeId
            ? {
                ...k,
                time: t,
                value: newValue !== undefined ? Number(newValue.toFixed(3)) : k.value,
              }
            : k
        )
      );
    }),
  };
}

export function opUpdateFixedVideo(
  state: SequenceState,
  clipId: string,
  patch: Partial<FixedVideoEffects>
): SequenceState {
  return {
    ...state,
    clips: state.clips.map((c) => {
      if (c.id !== clipId) return c;
      return { ...c, fixedVideo: { ...getClipFixedVideo(c), ...patch } };
    }),
  };
}

export function opUpdateFixedAudio(
  state: SequenceState,
  clipId: string,
  patch: Partial<FixedAudioEffects>
): SequenceState {
  return {
    ...state,
    clips: state.clips.map((c) => {
      if (c.id !== clipId) return c;
      return { ...c, fixedAudio: { ...getClipFixedAudio(c), ...patch } };
    }),
  };
}

export function opResetFixedEffect(
  state: SequenceState,
  clipId: string,
  section: 'motion' | 'opacity' | 'time' | 'volume' | 'channelVolume' | 'panner'
): SequenceState {
  return {
    ...state,
    clips: state.clips.map((c) => {
      if (c.id !== clipId) return c;
      const nextAnim: AnimatedTrackMap = { ...(c.animatedProps ?? {}) };
      const fv = getClipFixedVideo(c);
      const fa = getClipFixedAudio(c);
      const defV = createDefaultFixedVideo();
      const defA = createDefaultFixedAudio();

      if (section === 'motion') {
        for (const k of ['motion.posX', 'motion.posY', 'motion.scale', 'motion.scaleWidth', 'motion.rotation', 'motion.anchorX', 'motion.anchorY']) {
          delete nextAnim[k];
        }
        return {
          ...c,
          transform: { scale: 100, posX: 0, posY: 0, rotate: 0, flipH: false, flipV: false },
          fixedVideo: {
            ...fv,
            motionEnabled: true,
            uniformScale: true,
            scaleWidth: 100,
            rotation: 0,
            anchorX: 0,
            anchorY: 0,
          },
          animatedProps: nextAnim,
        };
      }
      if (section === 'opacity') {
        delete nextAnim.opacity;
        return {
          ...c,
          opacity: 100,
          opacityKeyframes: [],
          fixedVideo: {
            ...fv,
            opacityEnabled: true,
            blendMode: 'normal',
            mask: defV.mask,
          },
          animatedProps: nextAnim,
        };
      }
      if (section === 'time') {
        return { ...c, speed: 1, fixedVideo: { ...fv, reverseSpeed: false } };
      }
      if (section === 'volume') {
        delete nextAnim.volume;
        return {
          ...c,
          volumeDb: 0,
          volumeKeyframes: [],
          fixedAudio: { ...fa, volumeEnabled: true },
          animatedProps: nextAnim,
        };
      }
      if (section === 'channelVolume') {
        delete nextAnim['audio.leftDb'];
        delete nextAnim['audio.rightDb'];
        return {
          ...c,
          fixedAudio: {
            ...fa,
            channelVolumeEnabled: true,
            leftDb: defA.leftDb,
            rightDb: defA.rightDb,
          },
          animatedProps: nextAnim,
        };
      }
      delete nextAnim['audio.balance'];
      return {
        ...c,
        fixedAudio: { ...fa, pannerEnabled: true, balance: 0 },
        animatedProps: nextAnim,
      };
    }),
  };
}

/**
 * Sets a fixed clip parameter smartly: updates/inserts keyframe at localTime if Stopwatch is ON,
 * otherwise updates the clip's base value directly.
 */
export function opSetClipParamSmart(
  state: SequenceState,
  clipId: string,
  propPath: string,
  localTime: number,
  value: number
): SequenceState {
  const target = state.clips.find((c) => c.id === clipId);
  if (!target) return state;

  const hasKeyframes =
    (target.animatedProps?.[propPath]?.length ?? 0) > 0 ||
    (propPath === 'opacity' && target.opacityKeyframes.length > 0) ||
    (propPath === 'volume' && target.volumeKeyframes.length > 0);

  // Always update base value too when no keyframes exist, OR update keyframe when stopwatch is active
  let nextState = state;
  if (hasKeyframes) {
    nextState = opUpsertPropertyKeyframe(state, clipId, propPath, localTime, value);
  }

  return {
    ...nextState,
    clips: nextState.clips.map((c) => {
      if (c.id !== clipId) return c;
      if (hasKeyframes) return c;
      const fv = getClipFixedVideo(c);
      const fa = getClipFixedAudio(c);
      switch (propPath) {
        case 'motion.posX':
          return { ...c, transform: { ...c.transform, posX: value } };
        case 'motion.posY':
          return { ...c, transform: { ...c.transform, posY: value } };
        case 'motion.scale':
          return {
            ...c,
            transform: { ...c.transform, scale: value },
            fixedVideo: fv.uniformScale ? { ...fv, scaleWidth: value } : fv,
          };
        case 'motion.scaleWidth':
          return { ...c, fixedVideo: { ...fv, scaleWidth: value } };
        case 'motion.rotation':
          return { ...c, fixedVideo: { ...fv, rotation: value } };
        case 'motion.anchorX':
          return { ...c, fixedVideo: { ...fv, anchorX: value } };
        case 'motion.anchorY':
          return { ...c, fixedVideo: { ...fv, anchorY: value } };
        case 'opacity':
          return { ...c, opacity: Math.max(0, Math.min(100, value)) };
        case 'volume':
          return { ...c, volumeDb: Math.max(-48, Math.min(12, value)) };
        case 'audio.leftDb':
          return { ...c, fixedAudio: { ...fa, leftDb: Math.max(-48, Math.min(12, value)) } };
        case 'audio.rightDb':
          return { ...c, fixedAudio: { ...fa, rightDb: Math.max(-48, Math.min(12, value)) } };
        case 'audio.balance':
          return { ...c, fixedAudio: { ...fa, balance: Math.max(-100, Math.min(100, value)) } };
        default:
          return c;
      }
    }),
  };
}

export function opAddAppliedEffect(
  state: SequenceState,
  clipId: string,
  effectOrType: AppliedEffectType | AppliedEffectInstance
): SequenceState {
  const inst =
    typeof effectOrType === 'string'
      ? createEffectInstance(effectOrType)
      : { ...effectOrType, id: uid(`fx-${effectOrType.type}`), params: { ...effectOrType.params } };

  return {
    ...state,
    clips: state.clips.map((c) => {
      if (c.id !== clipId) return c;
      // Only allow video FX on video/text clips and audio FX on audio clips
      if (inst.category === 'video' && c.kind === 'audio') return c;
      if (inst.category === 'audio' && c.kind !== 'audio') return c;
      return {
        ...c,
        appliedEffects: [...(c.appliedEffects ?? []), inst],
      };
    }),
  };
}

export function opUpdateAppliedEffectParam(
  state: SequenceState,
  clipId: string,
  instanceId: string,
  paramKey: string,
  value: number | string | boolean,
  localTime?: number
): SequenceState {
  const propPath = `fx:${instanceId}.${paramKey}`;
  const target = state.clips.find((c) => c.id === clipId);
  const isAnimated =
    typeof value === 'number' &&
    localTime !== undefined &&
    (target?.animatedProps?.[propPath]?.length ?? 0) > 0;

  if (isAnimated && typeof value === 'number' && localTime !== undefined) {
    return opUpsertPropertyKeyframe(state, clipId, propPath, localTime, value);
  }

  return {
    ...state,
    clips: state.clips.map((c) => {
      if (c.id !== clipId) return c;
      return {
        ...c,
        appliedEffects: (c.appliedEffects ?? []).map((fx) =>
          fx.id === instanceId ? { ...fx, params: { ...fx.params, [paramKey]: value } } : fx
        ),
      };
    }),
  };
}

export function opUpdateAppliedEffectParamsBatch(
  state: SequenceState,
  clipId: string,
  instanceId: string,
  patch: Record<string, number | string | boolean>
): SequenceState {
  return {
    ...state,
    clips: state.clips.map((c) => {
      if (c.id !== clipId) return c;
      return {
        ...c,
        appliedEffects: (c.appliedEffects ?? []).map((fx) =>
          fx.id === instanceId ? { ...fx, params: { ...fx.params, ...patch } } : fx
        ),
      };
    }),
  };
}

export function opToggleAppliedEffectBypass(
  state: SequenceState,
  clipId: string,
  instanceId: string
): SequenceState {
  return {
    ...state,
    clips: state.clips.map((c) => {
      if (c.id !== clipId) return c;
      return {
        ...c,
        appliedEffects: (c.appliedEffects ?? []).map((fx) =>
          fx.id === instanceId ? { ...fx, enabled: !fx.enabled } : fx
        ),
      };
    }),
  };
}

export function opToggleAppliedEffectCollapsed(
  state: SequenceState,
  clipId: string,
  instanceId: string
): SequenceState {
  return {
    ...state,
    clips: state.clips.map((c) => {
      if (c.id !== clipId) return c;
      return {
        ...c,
        appliedEffects: (c.appliedEffects ?? []).map((fx) =>
          fx.id === instanceId ? { ...fx, collapsed: !fx.collapsed } : fx
        ),
      };
    }),
  };
}

export function opReorderAppliedEffect(
  state: SequenceState,
  clipId: string,
  instanceId: string,
  targetIndex: number
): SequenceState {
  return {
    ...state,
    clips: state.clips.map((c) => {
      if (c.id !== clipId) return c;
      const list = [...(c.appliedEffects ?? [])];
      const fromIdx = list.findIndex((fx) => fx.id === instanceId);
      if (fromIdx < 0 || fromIdx === targetIndex) return c;
      const clampedTarget = Math.max(0, Math.min(list.length - 1, targetIndex));
      const [item] = list.splice(fromIdx, 1);
      list.splice(clampedTarget, 0, item);
      return { ...c, appliedEffects: list };
    }),
  };
}

export function opDuplicateAppliedEffect(
  state: SequenceState,
  clipId: string,
  instanceId: string
): SequenceState {
  return {
    ...state,
    clips: state.clips.map((c) => {
      if (c.id !== clipId) return c;
      const list = [...(c.appliedEffects ?? [])];
      const idx = list.findIndex((fx) => fx.id === instanceId);
      if (idx < 0) return c;
      const orig = list[idx];
      const clone: AppliedEffectInstance = {
        ...orig,
        id: uid(`fx-${orig.type}`),
        params: { ...orig.params },
      };
      list.splice(idx + 1, 0, clone);
      return { ...c, appliedEffects: list };
    }),
  };
}

export function opResetAppliedEffect(
  state: SequenceState,
  clipId: string,
  instanceId: string
): SequenceState {
  return {
    ...state,
    clips: state.clips.map((c) => {
      if (c.id !== clipId) return c;
      const nextAnim: AnimatedTrackMap = { ...(c.animatedProps ?? {}) };
      for (const k of Object.keys(nextAnim)) {
        if (k.startsWith(`fx:${instanceId}.`)) delete nextAnim[k];
      }
      return {
        ...c,
        animatedProps: nextAnim,
        appliedEffects: (c.appliedEffects ?? []).map((fx) => {
          if (fx.id !== instanceId) return fx;
          const def = getEffectCatalogEntry(fx.type).defaults;
          return { ...fx, enabled: true, params: { ...def } };
        }),
      };
    }),
  };
}

export function opRemoveAppliedEffect(
  state: SequenceState,
  clipId: string,
  instanceId: string
): SequenceState {
  return {
    ...state,
    clips: state.clips.map((c) => {
      if (c.id !== clipId) return c;
      const nextAnim: AnimatedTrackMap = { ...(c.animatedProps ?? {}) };
      for (const k of Object.keys(nextAnim)) {
        if (k.startsWith(`fx:${instanceId}.`)) delete nextAnim[k];
      }
      return {
        ...c,
        animatedProps: nextAnim,
        appliedEffects: (c.appliedEffects ?? []).filter((fx) => fx.id !== instanceId),
      };
    }),
  };
}

/** Paste Attributes (Ctrl+Alt+V) from sourceClip onto one or more target clips */
export function opPasteClipAttributes(
  state: SequenceState,
  targetClipIds: string[],
  sourceClip: TimelineClip,
  mask: PasteAttributesMask
): SequenceState {
  const idSet = new Set(targetClipIds);
  const srcDur = Math.max(0.05, getClipDuration(sourceClip));
  const srcFv = getClipFixedVideo(sourceClip);
  const srcFa = getClipFixedAudio(sourceClip);

  return {
    ...state,
    clips: state.clips.map((c) => {
      if (!idSet.has(c.id)) return c;
      const dstDur = Math.max(0.05, getClipDuration(c));
      const timeScale = mask.scaleAttributeTimes ? dstDur / srcDur : 1;
      const remapKfs = (kfs: PropertyKeyframe[] | undefined) =>
        (kfs ?? []).map((k) => ({
          ...k,
          id: uid('kf'),
          time: Number(Math.max(0, Math.min(dstDur, k.time * timeScale)).toFixed(3)),
        }));

      let next = { ...c };
      const nextAnim: AnimatedTrackMap = { ...(c.animatedProps ?? {}) };
      const nextFv = getClipFixedVideo(c);
      const nextFa = getClipFixedAudio(c);

      if (mask.motion && c.kind !== 'audio') {
        next.transform = { ...sourceClip.transform };
        next.fixedVideo = {
          ...nextFv,
          motionEnabled: srcFv.motionEnabled,
          uniformScale: srcFv.uniformScale,
          scaleWidth: srcFv.scaleWidth,
          rotation: srcFv.rotation,
          anchorX: srcFv.anchorX,
          anchorY: srcFv.anchorY,
        };
        for (const k of ['motion.posX', 'motion.posY', 'motion.scale', 'motion.scaleWidth', 'motion.rotation', 'motion.anchorX', 'motion.anchorY']) {
          if (sourceClip.animatedProps?.[k]) nextAnim[k] = remapKfs(sourceClip.animatedProps[k]);
        }
      }

      if (mask.opacity && c.kind !== 'audio') {
        next.opacity = sourceClip.opacity;
        next.fixedVideo = {
          ...(next.fixedVideo ?? nextFv),
          opacityEnabled: srcFv.opacityEnabled,
          blendMode: srcFv.blendMode,
          mask: { ...srcFv.mask },
        };
        const opList = remapKfs(sourceClip.animatedProps?.opacity);
        if (opList.length > 0) {
          nextAnim.opacity = opList;
          next.opacityKeyframes = opList.map((k) => ({
            time: k.time,
            value: k.value,
            interpolation: k.interpolation,
          }));
        }
      }

      if (mask.speed) {
        next.speed = sourceClip.speed;
      }

      if (mask.volumeAndPanner && c.kind === 'audio') {
        next.volumeDb = sourceClip.volumeDb;
        next.fixedAudio = { ...nextFa, ...srcFa };
        const volList = remapKfs(sourceClip.animatedProps?.volume);
        if (volList.length > 0) {
          nextAnim.volume = volList;
          next.volumeKeyframes = volList.map((k) => ({
            time: k.time,
            value: k.value,
            interpolation: k.interpolation,
          }));
        }
        for (const k of ['audio.leftDb', 'audio.rightDb', 'audio.balance']) {
          if (sourceClip.animatedProps?.[k]) nextAnim[k] = remapKfs(sourceClip.animatedProps[k]);
        }
      }

      const existingFx = [...(c.appliedEffects ?? [])];
      if (mask.videoEffects && c.kind !== 'audio') {
        for (const fx of sourceClip.appliedEffects ?? []) {
          if (fx.category !== 'video') continue;
          const newFxId = uid(`fx-${fx.type}`);
          existingFx.push({ ...fx, id: newFxId, params: { ...fx.params } });
          for (const [ak, aList] of Object.entries(sourceClip.animatedProps ?? {})) {
            if (ak.startsWith(`fx:${fx.id}.`)) {
              const suffix = ak.slice(`fx:${fx.id}.`.length);
              nextAnim[`fx:${newFxId}.${suffix}`] = remapKfs(aList);
            }
          }
        }
      }
      if (mask.audioEffects && c.kind === 'audio') {
        for (const fx of sourceClip.appliedEffects ?? []) {
          if (fx.category !== 'audio') continue;
          const newFxId = uid(`fx-${fx.type}`);
          existingFx.push({ ...fx, id: newFxId, params: { ...fx.params } });
          for (const [ak, aList] of Object.entries(sourceClip.animatedProps ?? {})) {
            if (ak.startsWith(`fx:${fx.id}.`)) {
              const suffix = ak.slice(`fx:${fx.id}.`.length);
              nextAnim[`fx:${newFxId}.${suffix}`] = remapKfs(aList);
            }
          }
        }
      }

      next.appliedEffects = existingFx;
      next.animatedProps = nextAnim;
      return next;
    }),
  };
}

export function applyPlatformPresetToSequence(
  state: SequenceState,
  preset: PlatformPreset,
  hasAudio: boolean
): SequenceState {
  const p = preset.patch;
  return {
    ...state,
    settings: {
      ...state.settings,
      platformPresetId: preset.id,
      resolutionPreset: p.resolutionPreset,
      customWidth: p.customWidth ?? state.settings.customWidth,
      customHeight: p.customHeight ?? state.settings.customHeight,
      preventUpscale: p.preventUpscale ?? true,
      crop: {
        ...state.settings.crop,
        targetAspect: p.targetAspect ?? 'original',
        fill: p.fill ?? 'crop',
      },
      effects: {
        ...state.settings.effects,
        fps: p.fps ?? null,
      },
      audio: {
        ...state.settings.audio,
        mode: hasAudio ? p.audioMode : 'mute',
        normalize: p.normalizeAudio ?? state.settings.audio.normalize,
      },
      output: {
        ...state.settings.output,
        format: p.format,
        sizeMode: p.sizeMode,
        targetSizeBytes: p.targetSizeBytes ?? state.settings.output.targetSizeBytes,
        strictMaxSize: p.strictMaxSize ?? true,
        crf: p.crf ?? state.settings.output.crf,
        split: {
          ...state.settings.output.split,
          enabled: false,
          maxDurationSec: p.suggestSplitDurationSec ?? state.settings.output.split.maxDurationSec,
          maxBytes: preset.maxSizeBytes ?? state.settings.output.split.maxBytes,
        },
      },
    },
  };
}

interface SequenceHistory {
  past: SequenceState[];
  present: SequenceState;
  future: SequenceState[];
}

/**
 * Centralized Adobe Premiere Pro Sequence NLE store with 60-step Undo/Redo,
 * clipboard Copy/Cut/Paste, and Marker/Track helpers.
 */
export function useSequenceStore() {
  const [history, setHistory] = useState<SequenceHistory>(() => ({
    past: [],
    present: createEmptySequenceState(),
    future: [],
  }));
  const [clipboard, setClipboard] = useState<TimelineClip[]>([]);

  const resetSequence = useCallback((next: SequenceState) => {
    setHistory({ past: [], present: next, future: [] });
  }, []);

  const commit = useCallback((updater: (prev: SequenceState) => SequenceState) => {
    setHistory((h) => {
      const next = updater(h.present);
      if (next === h.present) return h;
      return {
        past: [...h.past, h.present].slice(-MAX_HISTORY),
        present: next,
        future: [],
      };
    });
  }, []);

  const replaceSilent = useCallback((updater: (prev: SequenceState) => SequenceState) => {
    setHistory((h) => ({ ...h, present: updater(h.present) }));
  }, []);

  const undo = useCallback(() => {
    setHistory((h) => {
      if (h.past.length === 0) return h;
      const previous = h.past[h.past.length - 1];
      return {
        past: h.past.slice(0, -1),
        present: previous,
        future: [h.present, ...h.future].slice(0, MAX_HISTORY),
      };
    });
  }, []);

  const redo = useCallback(() => {
    setHistory((h) => {
      if (h.future.length === 0) return h;
      const next = h.future[0];
      return {
        past: [...h.past, h.present].slice(-MAX_HISTORY),
        present: next,
        future: h.future.slice(1),
      };
    });
  }, []);

  const copyClips = useCallback(
    (clipIds: string[]) => {
      const expanded = expandWithLinkedIds(history.present, clipIds);
      const copied = history.present.clips.filter((c) => expanded.has(c.id));
      if (copied.length > 0) setClipboard(copied);
    },
    [history.present]
  );

  const pasteClipsAt = useCallback(
    (playheadTime: number): string[] => {
      if (clipboard.length === 0) return [];
      const minStart = Math.min(...clipboard.map((c) => c.timelineStart));
      const ts = Date.now();
      const linkMap = new Map<string, string>();
      const newIds: string[] = [];

      const clones = clipboard.map((c, idx) => {
        const newId = `paste-${ts}-${idx}`;
        newIds.push(newId);
        let newLink: string | null = null;
        if (c.linkGroupId) {
          newLink = linkMap.get(c.linkGroupId) ?? `link-p-${ts}-${idx}`;
          linkMap.set(c.linkGroupId, newLink);
        }
        return {
          ...c,
          id: newId,
          linkGroupId: newLink,
          timelineStart: Number(Math.max(0, playheadTime + (c.timelineStart - minStart)).toFixed(3)),
        };
      });

      commit((prev) => ({ ...prev, clips: [...prev.clips, ...clones] }));
      return newIds;
    },
    [clipboard, commit]
  );

  const addMarker = useCallback(
    (time: number, name = '', color: SequenceMarker['color'] = 'green') => {
      const m: SequenceMarker = {
        id: `mk-${Date.now()}`,
        time: Number(Math.max(0, time).toFixed(2)),
        name: name || `Marker`,
        comment: '',
        color,
      };
      commit((prev) => ({
        ...prev,
        markers: [...prev.markers, m].sort((a, b) => a.time - b.time),
      }));
    },
    [commit]
  );

  const setClipLabelColor = useCallback(
    (clipIds: string[], color: ClipLabelColor) => {
      const ids = expandWithLinkedIds(history.present, clipIds);
      commit((prev) => ({
        ...prev,
        clips: prev.clips.map((c) => (ids.has(c.id) ? { ...c, labelColor: color } : c)),
      }));
    },
    [commit, history.present]
  );

  return {
    sequence: history.present,
    resetSequence,
    commit,
    replaceSilent,
    undo,
    redo,
    canUndo: history.past.length > 0,
    canRedo: history.future.length > 0,
    hasClipboard: clipboard.length > 0,
    copyClips,
    pasteClipsAt,
    addMarker,
    setClipLabelColor,
  };
}
