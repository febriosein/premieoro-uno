import type { TransitionType } from '../types/sequence';
import { TRANSITIONS_CATALOG } from './effectsCatalog';

/** Drag & drop payload types shared by the Effects panel and the Timeline. */
export const EFFECT_DRAG_MIME = {
  effect: 'application/x-mp4studio-effect',
  transition: 'application/x-mp4studio-transition',
  /** `look:<key>` (Lumetri look) or `eq:<key>` (Parametric EQ preset). */
  builtInPreset: 'application/x-mp4studio-builtin-preset',
  /** Transition duration in seconds chosen in the Effects panel. */
  transitionDuration: 'application/x-mp4studio-transition-duration',
  /** Marker types (empty data) so a drop target can tell video from audio items during dragover. */
  categoryVideo: 'application/x-mp4studio-cat-video',
  categoryAudio: 'application/x-mp4studio-cat-audio',
} as const;

const FAVORITES_KEY = 'mp4studio.effects.favorites.v1';
const RECENT_KEY = 'mp4studio.effects.recent.v1';
const DEFAULT_TRANSITIONS_KEY = 'mp4studio.effects.defaultTransitions.v1';
export const MAX_RECENT_EFFECTS = 8;

export interface DefaultTransitions {
  video: TransitionType;
  audio: TransitionType;
}

/** Premiere's factory defaults: Cross Dissolve for video, Constant Power for audio. */
export const FACTORY_DEFAULT_TRANSITIONS: DefaultTransitions = {
  video: 'cross_dissolve',
  audio: 'constant_power',
};

function readJson(key: string): unknown {
  try {
    const raw = globalThis.localStorage?.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function writeJson(key: string, value: unknown) {
  try {
    globalThis.localStorage?.setItem(key, JSON.stringify(value));
  } catch {
    // storage unavailable (private mode / quota) — the setting just won't persist
  }
}

function readStringList(key: string): string[] {
  const v = readJson(key);
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
}

export const loadFavoriteEffects = () => readStringList(FAVORITES_KEY);
export const saveFavoriteEffects = (keys: string[]) => writeJson(FAVORITES_KEY, keys);
export const loadRecentEffects = () => readStringList(RECENT_KEY).slice(0, MAX_RECENT_EFFECTS);
export const saveRecentEffects = (keys: string[]) => writeJson(RECENT_KEY, keys);

/** Moves `key` to the front of the recently-used list (no duplicates, capped). */
export function pushRecentEffect(list: string[], key: string): string[] {
  return [key, ...list.filter((k) => k !== key)].slice(0, MAX_RECENT_EFFECTS);
}

export function toggleFavoriteKey(list: string[], key: string): string[] {
  return list.includes(key) ? list.filter((k) => k !== key) : [...list, key];
}

function isTransitionOf(type: unknown, category: 'video' | 'audio'): type is TransitionType {
  return TRANSITIONS_CATALOG.some((t) => t.type === type && t.category === category);
}

export function loadDefaultTransitions(): DefaultTransitions {
  const v = readJson(DEFAULT_TRANSITIONS_KEY) as Partial<DefaultTransitions> | null;
  return {
    video: isTransitionOf(v?.video, 'video') ? v.video : FACTORY_DEFAULT_TRANSITIONS.video,
    audio: isTransitionOf(v?.audio, 'audio') ? v.audio : FACTORY_DEFAULT_TRANSITIONS.audio,
  };
}

export const saveDefaultTransitions = (d: DefaultTransitions) => writeJson(DEFAULT_TRANSITIONS_KEY, d);

/** Catalog default duration for a transition (seconds). */
export function transitionDefaultDuration(type: TransitionType): number {
  return TRANSITIONS_CATALOG.find((t) => t.type === type)?.defaultDuration ?? 0.5;
}

export function transitionName(type: TransitionType): string {
  return TRANSITIONS_CATALOG.find((t) => t.type === type)?.name ?? type.replace(/_/g, ' ');
}

/**
 * Which clip edge a transition dropped on a clip goes to, from where it was dropped
 * (0 = left edge of the clip, 1 = right edge): start third → In, end third → Out, middle → both.
 */
export function transitionEdgeAtDrop(fraction: number): 'in' | 'out' | 'both' {
  if (fraction < 0.3) return 'in';
  if (fraction > 0.7) return 'out';
  return 'both';
}
