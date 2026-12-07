import type { EditDecisionList, SavedCustomPreset } from '../types/video';

const STORAGE_KEY = 'mp4studio_custom_presets_v2';

export function loadCustomPresets(): SavedCustomPreset[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as SavedCustomPreset[]) : [];
  } catch {
    return [];
  }
}

export function saveCustomPreset(name: string, edl: EditDecisionList): SavedCustomPreset[] {
  const existing = loadCustomPresets();
  const { segments: _s, subtitle: _sub, ...template } = edl;
  const entry: SavedCustomPreset = {
    id: `custom_${Date.now()}`,
    name: name.trim().slice(0, 40) || 'Preset Kustom',
    createdAt: Date.now(),
    edlTemplate: template,
  };
  const next = [entry, ...existing].slice(0, 20);
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Storage quota exceeded
  }
  return next;
}

export function deleteCustomPreset(id: string): SavedCustomPreset[] {
  const next = loadCustomPresets().filter((p) => p.id !== id);
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore
  }
  return next;
}
