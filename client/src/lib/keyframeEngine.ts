import type {
  KeyframeInterpolation,
  PropertyKeyframe,
  TimelineClip,
} from '../types/sequence';

/**
 * Applies Premiere Pro temporal interpolation easing to normalized progress u in [0..1].
 */
export function applyEasing(u: number, interpolation: KeyframeInterpolation): number {
  const t = Math.max(0, Math.min(1, u));
  switch (interpolation) {
    case 'hold':
      return 0;
    case 'ease_in':
      // Smooth deceleration entering the next keyframe (ease-in-cubic / quad)
      return t * t * t;
    case 'ease_out': {
      const inv = 1 - t;
      return 1 - inv * inv * inv;
    }
    case 'ease_in_out':
      // Classic Auto Bezier S-curve (Hermite smoothstep)
      return t * t * (3 - 2 * t);
    case 'linear':
    default:
      return t;
  }
}

/**
 * Evaluates a keyframed numeric property at clip-local output time (seconds).
 */
export function evaluateProperty(
  baseValue: number,
  keyframes: ReadonlyArray<Pick<PropertyKeyframe, 'time' | 'value'> & { interpolation?: KeyframeInterpolation }> | undefined,
  localTime: number
): number {
  if (!keyframes || keyframes.length === 0) return baseValue;
  const sorted = [...keyframes].sort((a, b) => a.time - b.time);
  if (localTime <= sorted[0].time) return sorted[0].value;
  const last = sorted[sorted.length - 1];
  if (localTime >= last.time) return last.value;

  for (let i = 0; i < sorted.length - 1; i++) {
    const a = sorted[i];
    const b = sorted[i + 1];
    if (localTime >= a.time && localTime <= b.time) {
      const span = Math.max(0.0001, b.time - a.time);
      const u = (localTime - a.time) / span;
      const interp = a.interpolation ?? 'linear';
      if (interp === 'hold') return a.value;
      const eased = applyEasing(u, interp);
      return a.value + (b.value - a.value) * eased;
    }
  }
  return baseValue;
}

/**
 * Finds the previous, next, and exact current keyframe relative to clip-local time.
 * Powers Adobe Premiere Pro's [◄ ◆ ►] Keyframe Navigator buttons.
 */
export function findAdjacentKeyframes(
  keyframes: ReadonlyArray<PropertyKeyframe> | undefined,
  localTime: number,
  epsilon = 0.05
): {
  prev: PropertyKeyframe | null;
  next: PropertyKeyframe | null;
  atCurrent: PropertyKeyframe | null;
} {
  if (!keyframes || keyframes.length === 0) {
    return { prev: null, next: null, atCurrent: null };
  }
  const sorted = [...keyframes].sort((a, b) => a.time - b.time);
  let prev: PropertyKeyframe | null = null;
  let next: PropertyKeyframe | null = null;
  let atCurrent: PropertyKeyframe | null = null;

  for (const kf of sorted) {
    if (Math.abs(kf.time - localTime) <= epsilon) {
      atCurrent = kf;
    } else if (kf.time < localTime - epsilon) {
      prev = kf;
    } else if (kf.time > localTime + epsilon && !next) {
      next = kf;
    }
  }
  return { prev, next, atCurrent };
}

/**
 * Returns the canonical list of PropertyKeyframes for any property path on a clip,
 * seamlessly bridging legacy opacityKeyframes/volumeKeyframes with animatedProps.
 */
export function getPropertyKeyframes(
  clip: TimelineClip,
  propPath: string
): PropertyKeyframe[] {
  const fromMap = clip.animatedProps?.[propPath];
  if (fromMap && fromMap.length > 0) return fromMap;

  if (propPath === 'opacity' && clip.opacityKeyframes.length > 0) {
    return clip.opacityKeyframes.map((k, idx) => ({
      id: `op-${idx}-${k.time}`,
      time: k.time,
      value: k.value,
      interpolation: k.interpolation ?? 'linear',
    }));
  }
  if (propPath === 'volume' && clip.volumeKeyframes.length > 0) {
    return clip.volumeKeyframes.map((k, idx) => ({
      id: `vol-${idx}-${k.time}`,
      time: k.time,
      value: k.value,
      interpolation: k.interpolation ?? 'linear',
    }));
  }
  return [];
}

/**
 * Evaluates any named property on a clip at clip-local output time.
 */
export function evaluateClipProperty(
  clip: TimelineClip,
  propPath: string,
  baseValue: number,
  localTime: number
): number {
  const kfs = getPropertyKeyframes(clip, propPath);
  return evaluateProperty(baseValue, kfs, localTime);
}
