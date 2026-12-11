import type { TransitionType } from '../types/sequence';

/** Audio crossfades; every other type except 'none' is a video transition. */
export const AUDIO_TRANSITIONS = new Set<TransitionType>(['constant_power', 'constant_gain', 'exponential_fade']);

export function isAudioTransition(type: TransitionType): boolean {
  return AUDIO_TRANSITIONS.has(type);
}

/** Video transitions that reveal the clip through a moving edge / shape (the rest fade or dip). */
export const SHAPE_TRANSITIONS = new Set<TransitionType>(['wipe', 'iris_round', 'barn_doors', 'slide']);

/**
 * Transition progress at a clip edge: 0 = clip fully hidden, 1 = fully shown.
 * Out-transitions are the time-reversed in-transitions, as in the export.
 * Returns null outside the transition.
 */
export function edgeTransitionProgress(
  edge: 'in' | 'out',
  localTime: number,
  clipDur: number,
  duration: number
): number | null {
  const td = Math.min(duration, clipDur / 2);
  if (td <= 0) return null;
  if (edge === 'in') return localTime < td ? Math.max(0, Math.min(1, localTime / td)) : null;
  const rem = clipDur - localTime;
  return rem < td ? Math.max(0, Math.min(1, rem / td)) : null;
}

/** CSS clip-path for the shape transitions at progress p (matches the FFmpeg alpha masks). */
export function transitionClipPath(type: TransitionType, p: number): string | undefined {
  const q = Math.max(0, Math.min(1, p));
  if (type === 'wipe') return `inset(0 ${((1 - q) * 100).toFixed(2)}% 0 0)`;
  if (type === 'barn_doors') {
    const side = ((1 - q) * 50).toFixed(2);
    return `inset(0 ${side}% 0 ${side}%)`;
  }
  // circle(%) is relative to the box diagonal / √2, so 70.72% reaches the corners
  if (type === 'iris_round') return `circle(${(q * 70.72).toFixed(2)}% at 50% 50%)`;
  return undefined;
}

/** Horizontal offset (percent of the frame) for the Slide transition at progress p. */
export function slideOffsetPercent(p: number): number {
  return -(1 - Math.max(0, Math.min(1, p))) * 100;
}

/**
 * Audio fade gain for progress p (0 → silent, 1 → full), using FFmpeg afade's curves so the
 * preview sounds like the export: Constant Power = qsin, Exponential = exp, Constant Gain = linear.
 */
export function audioFadeGain(type: TransitionType, p: number): number {
  const x = Math.max(0, Math.min(1, p));
  if (type === 'constant_power') return Math.sin((x * Math.PI) / 2);
  if (type === 'exponential_fade') return x <= 0 ? 0 : Math.exp(-11.512925464970227 * (1 - x));
  return x;
}

/** FFmpeg afade curve name for an audio transition type. */
export function audioFadeCurve(type: TransitionType): 'qsin' | 'exp' | 'tri' {
  if (type === 'constant_power') return 'qsin';
  if (type === 'exponential_fade') return 'exp';
  return 'tri';
}
