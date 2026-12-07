import type { SavedEffectPreset } from '../types/sequence';

const STORAGE_KEY = 'mp4studio_pr_effect_presets_v1';

export function loadEffectPresets(): SavedEffectPreset[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as SavedEffectPreset[]) : [];
  } catch {
    return [];
  }
}

export function saveEffectPreset(
  preset: Omit<SavedEffectPreset, 'id' | 'createdAt'>
): SavedEffectPreset[] {
  const existing = loadEffectPresets();
  const nextItem: SavedEffectPreset = {
    ...preset,
    id: `efxp-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    createdAt: Date.now(),
  };
  const updated = [nextItem, ...existing].slice(0, 40);
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(updated));
  } catch {
    // ignore storage quota errors
  }
  return updated;
}

export function deleteEffectPreset(id: string): SavedEffectPreset[] {
  const updated = loadEffectPresets().filter((p) => p.id !== id);
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(updated));
  } catch {
    // ignore
  }
  return updated;
}
