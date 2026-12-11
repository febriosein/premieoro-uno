import { useCallback, useState } from 'react';
import {
  createDefaultFixedAudio,
  createDefaultFixedVideo,
  createEffectInstance,
  getEffectCatalogEntry,
} from '../lib/effectsCatalog';
import { DEFAULT_ADVANCED_SETTINGS, resolveAdvancedSettings } from '../lib/exportSettings';
import { isAudioTransition } from '../lib/transitionMath';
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
  ShapeKind,
  ShapeStyle,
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

function newClipId(kind: TimelineClip['kind']): string {
  return uid(kind === 'audio' ? 'clip-a' : kind === 'text' ? 'title' : 'clip-v');
}

/** `fx:<effectId>.<param>` animated-property keys follow their effect when it is re-id'd. */
function remapFxPropKey(key: string, fxIdMap: Map<string, string>): string {
  if (!key.startsWith('fx:')) return key;
  const dot = key.indexOf('.', 3);
  if (dot < 0) return key;
  const mapped = fxIdMap.get(key.slice(3, dot));
  return mapped ? `fx:${mapped}${key.slice(dot)}` : key;
}

/**
 * Copies a clip with a fresh id, fresh applied-effect ids and fresh keyframe ids.
 * Effect keyframes (`fx:<id>.<param>`) are re-keyed so they stay attached to the copied effects.
 */
export function cloneClipWithNewIds(
  clip: TimelineClip,
  newId: string = newClipId(clip.kind),
  newLinkGroupId: string | null = clip.linkGroupId
): TimelineClip {
  const fxIdMap = new Map<string, string>();
  const appliedEffects = (clip.appliedEffects ?? []).map((fx) => {
    const nextId = uid(`fx-${fx.type}`);
    fxIdMap.set(fx.id, nextId);
    return { ...fx, id: nextId, params: { ...fx.params } };
  });
  const animatedProps: AnimatedTrackMap = {};
  for (const [key, list] of Object.entries(clip.animatedProps ?? {})) {
    animatedProps[remapFxPropKey(key, fxIdMap)] = list.map((pt) => ({ ...pt, id: uid('kf') }));
  }
  return { ...clip, id: newId, linkGroupId: newLinkGroupId, appliedEffects, animatedProps };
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
        advanced: resolveAdvancedSettings(DEFAULT_ADVANCED_SETTINGS),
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

/**
 * C — Razor Tool / Add Edit: splits at cutTime either the target clip(s) (+ linked partners),
 * every unlocked clip on the given tracks (Ctrl+K on targeted tracks) or on ALL tracks (Ctrl+Shift+K).
 */
export function opRazorSplit(
  state: SequenceState,
  cutTime: number,
  target: { clipId?: string; clipIds?: string[]; trackIds?: string[]; allTracks?: boolean }
): SequenceState {
  const cut = Number(cutTime.toFixed(3));
  let candidateIds: Set<string>;

  if (target.allTracks || target.trackIds) {
    const trackFilter = target.allTracks ? null : new Set(target.trackIds);
    candidateIds = new Set(
      state.clips
        .filter(
          (c) =>
            !isTrackLocked(state, c.trackId) &&
            (!trackFilter || trackFilter.has(c.trackId)) &&
            cut > c.timelineStart + 0.08 &&
            cut < getClipEnd(c) - 0.08
        )
        .map((c) => c.id)
    );
  } else if (target.clipIds || target.clipId) {
    candidateIds = expandWithLinkedIds(state, target.clipIds ?? [target.clipId as string]);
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
          .map((pt) => ({ ...pt, time: Number((pt.time - localCut).toFixed(3)) }));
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

    // Right half gets fresh clip / effect / keyframe ids; effect keyframes stay attached to the re-id'd effects.
    nextClips.push(
      cloneClipWithNewIds(
        {
          ...clip,
          timelineStart: cut,
          sourceIn: sourceCut,
          opacityKeyframes: rightOpacityKfs,
          volumeKeyframes: rightVolKfs,
          animatedProps: rightAnim,
          transitionIn: { type: 'none', duration: 0 },
        },
        newClipId(clip.kind),
        rightLinkId
      )
    );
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

export function createDefaultShapeStyle(
  shape: ShapeKind,
  rect?: { x: number; y: number; w: number; h: number }
): ShapeStyle {
  return {
    shape,
    x: rect?.x ?? (shape === 'ellipse' ? 0.36 : 0.3),
    y: rect?.y ?? (shape === 'ellipse' ? 0.25 : 0.3),
    w: rect?.w ?? (shape === 'ellipse' ? 0.28 : 0.4),
    h: rect?.h ?? (shape === 'ellipse' ? 0.5 : 0.4),
    fillEnabled: true,
    fillColor: '#2680eb',
    fillOpacity: 1,
    strokeEnabled: false,
    strokeColor: '#ffffff',
    strokeWidth: 8,
    cornerRadius: 0,
  };
}

/**
 * Track for a new graphic, as Premiere does it: the lowest unlocked video track above every clip
 * that overlaps [start, end) and is itself free there; otherwise the top unlocked video track.
 */
export function pickGraphicTrack(state: SequenceState, start: number, end: number): string {
  const bottomUp = state.tracks.filter((t) => t.kind === 'video').reverse();
  const busy = (trackId: string) =>
    state.clips.some(
      (c) => c.trackId === trackId && c.timelineStart < end - 0.002 && getClipEnd(c) > start + 0.002
    );
  let highestBusy = -1;
  bottomUp.forEach((t, i) => {
    if (busy(t.id)) highestBusy = i;
  });
  for (let i = highestBusy + 1; i < bottomUp.length; i += 1) {
    if (!bottomUp[i].locked) return bottomUp[i].id;
  }
  const free = bottomUp.find((t) => !t.locked && !busy(t.id));
  if (free) return free.id;
  return [...bottomUp].reverse().find((t) => !t.locked)?.id ?? 'V2';
}

/** Rectangle / Ellipse tool: adds a shape graphic clip (overwrites whatever it lands on). */
export function opAddShapeClip(
  state: SequenceState,
  startTime: number,
  shape: ShapeKind,
  opts: {
    rect?: { x: number; y: number; w: number; h: number };
    durationSec?: number;
    trackId?: string;
    id?: string;
  } = {}
): { state: SequenceState; clipId: string } {
  const id = opts.id ?? uid('shape');
  const duration = Math.max(0.2, opts.durationSec ?? 5);
  const start = Number(Math.max(0, startTime).toFixed(3));
  const trackId = opts.trackId ?? pickGraphicTrack(state, start, start + duration);
  const clip: TimelineClip = {
    id,
    name: shape === 'ellipse' ? 'Ellipse' : 'Rectangle',
    kind: 'text',
    trackId,
    mediaJobId: null,
    mediaDuration: 3600,
    linkGroupId: null,
    timelineStart: start,
    sourceIn: 0,
    sourceOut: duration,
    speed: 1,
    opacity: 100,
    opacityKeyframes: [],
    volumeDb: 0,
    volumeKeyframes: [],
    transform: { scale: 100, posX: 0, posY: 0, rotate: 0, flipH: false, flipV: false },
    transitionIn: { type: 'none', duration: 0 },
    transitionOut: { type: 'none', duration: 0 },
    labelColor: 'mango',
    disabled: false,
    fixedVideo: createDefaultFixedVideo(),
    fixedAudio: createDefaultFixedAudio(),
    animatedProps: {},
    appliedEffects: [],
    shapeStyle: createDefaultShapeStyle(shape, opts.rect),
  };
  const placed = { ...state, clips: [...state.clips, clip] };
  return { clipId: id, state: opOverwriteClips(placed, [id]) };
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

/* ==================== PREMIERE EDIT ENGINE ====================
 * Overwrite (default drag/drop/paste/nudge), Insert (Ctrl+drag), Duplicate (Alt+drag),
 * Lift / Extract (; and '), Ripple Trim to Playhead (Q / W) and edit-point navigation.
 */

/** Pieces shorter than this (≈1 frame at 50 fps) left over by an edit are dropped, not kept as flash frames. */
const EDIT_SLIVER = 0.02;
const EDIT_EPS = 0.002;

function round3(n: number): number {
  return Number(n.toFixed(3));
}

/** The part of `clip` that covers timeline range [from, to] (clamped to the clip itself). */
function sliceClipToRange(clip: TimelineClip, from: number, to: number): TimelineClip {
  const start = clip.timelineStart;
  const end = getClipEnd(clip);
  const a = Math.max(start, from);
  const b = Math.min(end, to);
  const localA = round3(a - start);
  const localB = round3(b - start);
  const speed = clip.speed || 1;
  const keep = <T extends { time: number }>(list: T[] | undefined): T[] =>
    (list ?? [])
      .filter((k) => k.time >= localA - 0.001 && k.time <= localB + 0.001)
      .map((k) => ({ ...k, time: round3(Math.max(0, k.time - localA)) }));
  const animatedProps: AnimatedTrackMap = {};
  for (const [key, list] of Object.entries(clip.animatedProps ?? {})) {
    const kept = keep(list);
    if (kept.length > 0) animatedProps[key] = kept;
  }
  return {
    ...clip,
    timelineStart: round3(a),
    sourceIn: round3(clip.sourceIn + localA * speed),
    sourceOut: round3(clip.sourceIn + localB * speed),
    opacityKeyframes: keep(clip.opacityKeyframes),
    volumeKeyframes: keep(clip.volumeKeyframes),
    animatedProps,
    transitionIn: a > start + EDIT_EPS ? { type: 'none', duration: 0 } : clip.transitionIn,
    transitionOut: b < end - EDIT_EPS ? { type: 'none', duration: 0 } : clip.transitionOut,
  };
}

function remapLinkGroup(linkRemap: Map<string, string>, linkGroupId: string | null): string | null {
  if (!linkGroupId) return null;
  const next = linkRemap.get(linkGroupId) ?? uid('link');
  linkRemap.set(linkGroupId, next);
  return next;
}

/**
 * Cuts timeline range [from, to] out of every clip `isAffected` accepts. A clip spanning the whole
 * range is split in two (pieces of one linked clip cut by the same edit stay linked together).
 * With `ripple`, everything after the range on those tracks closes the gap.
 */
function removeTimelineRange(
  clips: TimelineClip[],
  from: number,
  to: number,
  isAffected: (c: TimelineClip) => boolean,
  linkRemap: Map<string, string>,
  ripple: boolean
): { clips: TimelineClip[]; changed: boolean } {
  const gap = to - from;
  const out: TimelineClip[] = [];
  let changed = false;

  for (const c of clips) {
    if (!isAffected(c)) {
      out.push(c);
      continue;
    }
    const cs = c.timelineStart;
    const ce = getClipEnd(c);
    if (ce <= from + EDIT_EPS) {
      out.push(c);
      continue;
    }
    if (cs >= to - EDIT_EPS) {
      if (ripple) {
        out.push({ ...c, timelineStart: round3(Math.max(0, cs - gap)) });
        changed = true;
      } else {
        out.push(c);
      }
      continue;
    }

    changed = true;
    const keepLeft = from - cs > EDIT_SLIVER;
    const keepRight = ce - to > EDIT_SLIVER;
    if (keepLeft) out.push(sliceClipToRange(c, cs, from));
    if (keepRight) {
      let right = sliceClipToRange(c, to, ce);
      if (keepLeft) {
        right = cloneClipWithNewIds(right, newClipId(c.kind), remapLinkGroup(linkRemap, c.linkGroupId));
      }
      if (ripple) right = { ...right, timelineStart: round3(Math.max(0, right.timelineStart - gap)) };
      out.push(right);
    }
  }

  return { clips: out, changed };
}

/**
 * Overwrite edit (Premiere's default when you drop, paste or nudge clips): the given clips and their
 * linked partners cut away whatever lies underneath them on their own tracks, so clips never stack.
 */
export function opOverwriteClips(state: SequenceState, clipIds: string[]): SequenceState {
  const ids = expandWithLinkedIds(state, clipIds);
  if (ids.size === 0) return state;
  const movers = state.clips.filter((c) => ids.has(c.id));
  const linkRemap = new Map<string, string>();
  let clips = state.clips;
  let changed = false;

  for (const m of movers) {
    const res = removeTimelineRange(
      clips,
      m.timelineStart,
      getClipEnd(m),
      (c) => c.trackId === m.trackId && !ids.has(c.id),
      linkRemap,
      false
    );
    if (res.changed) {
      clips = res.clips;
      changed = true;
    }
  }

  return changed ? { ...state, clips } : state;
}

/**
 * Insert edit (Ctrl+drag): everything at or after the clips' start is pushed right by their total
 * length on their own tracks and on every sync-locked track; a clip under the insert point is split.
 */
export function opInsertClips(state: SequenceState, clipIds: string[]): SequenceState {
  const ids = expandWithLinkedIds(state, clipIds);
  if (ids.size === 0) return state;
  const movers = state.clips.filter((c) => ids.has(c.id));
  const insertAt = Math.min(...movers.map((c) => c.timelineStart));
  const shift = round3(Math.max(...movers.map((c) => getClipEnd(c))) - insertAt);
  if (shift <= EDIT_EPS) return state;

  const moverTracks = new Set(movers.map((c) => c.trackId));
  const affected = new Set(
    state.tracks
      .filter((t) => !t.locked && (t.syncLock || moverTracks.has(t.id)))
      .map((t) => t.id)
  );
  const linkRemap = new Map<string, string>();
  const out: TimelineClip[] = [];
  let changed = false;

  for (const c of state.clips) {
    if (ids.has(c.id) || !affected.has(c.trackId)) {
      out.push(c);
      continue;
    }
    const cs = c.timelineStart;
    const ce = getClipEnd(c);
    if (ce <= insertAt + EDIT_SLIVER) {
      out.push(c);
      continue;
    }
    changed = true;
    if (cs >= insertAt - EDIT_SLIVER) {
      out.push({ ...c, timelineStart: round3(cs + shift) });
      continue;
    }
    out.push(sliceClipToRange(c, cs, insertAt));
    const right = cloneClipWithNewIds(
      sliceClipToRange(c, insertAt, ce),
      newClipId(c.kind),
      remapLinkGroup(linkRemap, c.linkGroupId)
    );
    out.push({ ...right, timelineStart: round3(right.timelineStart + shift) });
  }

  return changed ? { ...state, clips: out } : state;
}

/**
 * Alt+drag duplicate: copies of the clips (plus linked partners) offset by `deltaTime`, originals untouched.
 * `idMap` (original id → copy id) keeps the copies' ids stable across the pointer moves of one drag.
 */
export function opDuplicateClips(
  state: SequenceState,
  clipIds: string[],
  deltaTime: number,
  idMap: Map<string, string>,
  trackOverrides?: Record<string, string>
): SequenceState {
  const ids = expandWithLinkedIds(state, clipIds);
  if (ids.size === 0) return state;
  const sources = state.clips.filter((c) => ids.has(c.id));
  const minStart = Math.min(...sources.map((c) => c.timelineStart));
  const delta = Math.max(-minStart, deltaTime);

  const copies = sources.map((c) => {
    let copyId = idMap.get(c.id);
    if (!copyId) {
      copyId = newClipId(c.kind);
      idMap.set(c.id, copyId);
    }
    let link: string | null = null;
    if (c.linkGroupId) {
      const key = `link:${c.linkGroupId}`;
      link = idMap.get(key) ?? uid('link');
      idMap.set(key, link);
    }
    return {
      ...cloneClipWithNewIds(c, copyId, link),
      trackId: trackOverrides?.[c.id] ?? c.trackId,
      timelineStart: round3(Math.max(0, c.timelineStart + delta)),
    };
  });

  return { ...state, clips: [...state.clips, ...copies] };
}

/** Alt+← / Alt+→ — nudge clips by `deltaSec` (one frame), overwriting what they land on. */
export function opNudgeClips(state: SequenceState, clipIds: string[], deltaSec: number): SequenceState {
  const ids = expandWithLinkedIds(state, clipIds);
  if (ids.size === 0) return state;
  const minStart = Math.min(...state.clips.filter((c) => ids.has(c.id)).map((c) => c.timelineStart));
  const delta = Math.max(-minStart, deltaSec);
  if (Math.abs(delta) < 0.0005) return state;
  return opOverwriteClips(opMoveClips(state, clipIds, delta), clipIds);
}

/** Tracks the targeted-track commands act on: the targeted ones, or every unlocked track when none is. */
export function getTargetTrackIds(state: SequenceState): string[] {
  const usable = state.tracks.filter((t) => !t.locked && t.kind !== 'captions');
  const targeted = usable.filter((t) => t.targeted);
  return (targeted.length > 0 ? targeted : usable).map((t) => t.id);
}

/** Clips under `time` (optionally only on the given tracks). */
export function getClipsAtTime(
  state: SequenceState,
  time: number,
  trackIds?: Iterable<string> | null
): TimelineClip[] {
  const filter = trackIds ? new Set(trackIds) : null;
  return state.clips.filter(
    (c) =>
      (!filter || filter.has(c.trackId)) &&
      time >= c.timelineStart - EDIT_EPS &&
      time < getClipEnd(c) - EDIT_EPS
  );
}

/** Sorted, de-duplicated clip boundaries (plus 0) on the given tracks — all tracks when omitted. */
export function getEditPoints(state: SequenceState, trackIds?: Iterable<string> | null): number[] {
  const filter = trackIds ? new Set(trackIds) : null;
  const points = new Set<number>([0]);
  for (const c of state.clips) {
    if (filter && !filter.has(c.trackId)) continue;
    points.add(round3(c.timelineStart));
    points.add(round3(getClipEnd(c)));
  }
  return [...points].sort((a, b) => a - b);
}

/** ↑ / ↓ — previous / next edit point from `time`, or null when there is none. */
export function findAdjacentEditPoint(
  state: SequenceState,
  time: number,
  direction: 'previous' | 'next',
  trackIds?: Iterable<string> | null
): number | null {
  const points = getEditPoints(state, trackIds);
  if (direction === 'next') return points.find((p) => p > time + 0.01) ?? null;
  for (let i = points.length - 1; i >= 0; i -= 1) {
    if (points[i] < time - 0.01) return points[i];
  }
  return null;
}

/**
 * ; Lift / ' Extract — removes [from, to] from the given tracks. Extract (ripple) also cuts the
 * range out of every sync-locked track and closes the gap, so nothing drifts out of sync.
 */
export function opLiftExtractRange(
  state: SequenceState,
  from: number,
  to: number,
  opts: { ripple: boolean; trackIds: string[] }
): SequenceState {
  const a = round3(Math.max(0, Math.min(from, to)));
  const b = round3(Math.max(from, to));
  if (b - a < EDIT_SLIVER) return state;

  const unlocked = new Set(state.tracks.filter((t) => !t.locked).map((t) => t.id));
  const affected = new Set(opts.trackIds.filter((id) => unlocked.has(id)));
  if (opts.ripple) {
    for (const t of state.tracks) {
      if (!t.locked && t.syncLock && t.kind !== 'captions') affected.add(t.id);
    }
  }
  if (affected.size === 0) return state;

  const res = removeTimelineRange(
    state.clips,
    a,
    b,
    (c) => affected.has(c.trackId),
    new Map(),
    opts.ripple
  );
  return res.changed ? { ...state, clips: res.clips } : state;
}

/**
 * Q / W — Ripple Trim Previous / Next Edit to Playhead on the target tracks.
 * Returns the edited sequence and where the playhead belongs afterwards.
 */
export function opRippleTrimToPlayhead(
  state: SequenceState,
  time: number,
  which: 'previous' | 'next',
  trackIds: string[]
): { state: SequenceState; playhead: number } {
  const under = getClipsAtTime(state, time, trackIds).filter((c) => !isTrackLocked(state, c.trackId));
  if (under.length === 0) return { state, playhead: time };

  if (which === 'previous') {
    const edit = Math.max(...under.map((c) => c.timelineStart));
    if (time - edit < EDIT_SLIVER) return { state, playhead: time };
    return {
      state: opLiftExtractRange(state, edit, time, { ripple: true, trackIds }),
      playhead: round3(edit),
    };
  }

  const edit = Math.min(...under.map((c) => getClipEnd(c)));
  if (edit - time < EDIT_SLIVER) return { state, playhead: time };
  return {
    state: opLiftExtractRange(state, time, edit, { ripple: true, trackIds }),
    playhead: round3(time),
  };
}

/** X — Mark Clip: In/Out around the clip(s) under the playhead on the target tracks. */
export function getMarkClipRange(
  state: SequenceState,
  time: number,
  trackIds: string[]
): { in: number; out: number } | null {
  let under = getClipsAtTime(state, time, trackIds);
  if (under.length === 0) under = getClipsAtTime(state, time);
  if (under.length === 0) return null;
  return {
    in: round3(Math.min(...under.map((c) => c.timelineStart))),
    out: round3(Math.max(...under.map((c) => getClipEnd(c)))),
  };
}

/** Shift+= / Shift+- — expand or minimize every track's height. */
export function opSetAllTrackHeights(state: SequenceState, mode: 'expand' | 'minimize' | 'reset'): SequenceState {
  const defaults = new Map(createDefaultTracks().map((t) => [t.id, t.height]));
  return {
    ...state,
    tracks: state.tracks.map((t) => {
      if (t.kind === 'captions') return t;
      const height =
        mode === 'expand'
          ? t.kind === 'audio'
            ? 72
            : 64
          : mode === 'minimize'
          ? 26
          : defaults.get(t.id) ?? (t.kind === 'audio' ? 40 : 44);
      return t.height === height ? t : { ...t, height };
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
      // An audio crossfade means nothing on a picture; video types on audio still fade the sound.
      if (isAudioTransition(type) && c.kind !== 'audio') return c;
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

/**
 * Final index for an effect dragged from `from` and dropped before (or after) the effect at `overIndex`
 * — the index opReorderAppliedEffect expects.
 */
export function reorderTargetIndex(from: number, overIndex: number, placeAfter: boolean): number {
  let to = overIndex + (placeAfter ? 1 : 0);
  if (from < to) to -= 1;
  return to;
}

/** Collapse or expand every applied effect of a clip (Effect Controls "Collapse all"). */
export function opSetAppliedEffectsCollapsed(
  state: SequenceState,
  clipId: string,
  collapsed: boolean
): SequenceState {
  return {
    ...state,
    clips: state.clips.map((c) =>
      c.id !== clipId || !c.appliedEffects?.length
        ? c
        : {
            ...c,
            appliedEffects: c.appliedEffects.map((f) => (f.collapsed === collapsed ? f : { ...f, collapsed })),
          }
    ),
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

export interface SequenceHistory {
  past: SequenceState[];
  present: SequenceState;
  future: SequenceState[];
  /**
   * State before the first un-committed (silent) live update — e.g. while a value is being
   * scrubbed. The next commit records this as the undo step, so Ctrl+Z reverts the whole drag.
   */
  silentBase?: SequenceState | null;
}

/** History step for a commit (pure — React may call state updaters twice). */
export function historyCommit(
  h: SequenceHistory,
  updater: (prev: SequenceState) => SequenceState,
  maxHistory = MAX_HISTORY
): SequenceHistory {
  const next = updater(h.present);
  const base = h.silentBase ?? h.present;
  if (next === base) {
    return next === h.present && !h.silentBase ? h : { ...h, present: next, silentBase: null };
  }
  return { past: [...h.past, base].slice(-maxHistory), present: next, future: [], silentBase: null };
}

/** Live update that is not an undo step of its own (it joins the next commit). */
export function historyReplaceSilent(
  h: SequenceHistory,
  updater: (prev: SequenceState) => SequenceState
): SequenceHistory {
  const next = updater(h.present);
  if (next === h.present) return h;
  return { ...h, present: next, silentBase: h.silentBase ?? h.present };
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
    setHistory((h) => historyCommit(h, updater));
  }, []);

  const replaceSilent = useCallback((updater: (prev: SequenceState) => SequenceState) => {
    setHistory((h) => historyReplaceSilent(h, updater));
  }, []);

  const undo = useCallback(() => {
    setHistory((h) => {
      if (h.past.length === 0) return h;
      const previous = h.past[h.past.length - 1];
      return {
        past: h.past.slice(0, -1),
        present: previous,
        future: [h.present, ...h.future].slice(0, MAX_HISTORY),
        silentBase: null,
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
        silentBase: null,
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
    (playheadTime: number, mode: 'overwrite' | 'insert' = 'overwrite'): string[] => {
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
        return cloneClipWithNewIds(
          {
            ...c,
            timelineStart: Number(Math.max(0, playheadTime + (c.timelineStart - minStart)).toFixed(3)),
          },
          newId,
          newLink
        );
      });

      // Like Premiere: Ctrl+V overwrites what is underneath, Ctrl+Shift+V inserts and pushes clips right.
      commit((prev) => {
        const placed = { ...prev, clips: [...prev.clips, ...clones] };
        return mode === 'insert' ? opInsertClips(placed, newIds) : opOverwriteClips(placed, newIds);
      });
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
