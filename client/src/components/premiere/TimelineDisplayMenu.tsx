import { Check, Wrench } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

export interface TimelineDisplaySettings {
  /** Filmstrip thumbnails inside video clips. */
  showThumbnails: boolean;
  /** Waveforms inside audio clips. */
  showWaveforms: boolean;
  /** Opacity / volume keyframe lines on clips (always shown while the Pen tool is active). */
  showKeyframes: boolean;
  /** fx / speed / disabled badges in the clip header. */
  showClipBadges: boolean;
}

const STORAGE_KEY = 'mp4studio.timeline.display.v1';

export const DEFAULT_TIMELINE_DISPLAY: TimelineDisplaySettings = {
  showThumbnails: true,
  showWaveforms: true,
  showKeyframes: true,
  showClipBadges: true,
};

export function loadTimelineDisplaySettings(): TimelineDisplaySettings {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_TIMELINE_DISPLAY;
    const parsed = JSON.parse(raw) as Partial<TimelineDisplaySettings>;
    return { ...DEFAULT_TIMELINE_DISPLAY, ...parsed };
  } catch {
    return DEFAULT_TIMELINE_DISPLAY;
  }
}

export function saveTimelineDisplaySettings(settings: TimelineDisplaySettings): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Storage full or blocked — the setting just won't persist.
  }
}

interface TimelineDisplayMenuProps {
  settings: TimelineDisplaySettings;
  onChange: (next: TimelineDisplaySettings) => void;
  onTrackHeights: (mode: 'expand' | 'minimize' | 'reset') => void;
}

/** Premiere's wrench menu ("Timeline Display Settings") in the timeline header. */
export function TimelineDisplayMenu({ settings, onChange, onTrackHeights }: TimelineDisplayMenuProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const toggle = (key: keyof TimelineDisplaySettings) => onChange({ ...settings, [key]: !settings[key] });

  const items: Array<{ key: keyof TimelineDisplaySettings; label: string }> = [
    { key: 'showThumbnails', label: 'Show Video Thumbnails' },
    { key: 'showWaveforms', label: 'Show Audio Waveforms' },
    { key: 'showKeyframes', label: 'Show Clip Keyframes' },
    { key: 'showClipBadges', label: 'Show fx / Speed Badges' },
  ];

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        title="Timeline Display Settings"
        aria-label="Timeline Display Settings"
        aria-expanded={open}
        className={`inline-flex items-center rounded-[2px] px-1.5 py-0.5 text-[10px] transition ${
          open ? 'bg-[#2680EB]/25 text-[#4EA1FF]' : 'text-[#8c8c8c] hover:bg-[#333333] hover:text-white'
        }`}
      >
        <Wrench className="h-3 w-3" />
      </button>
      {open && (
        <div
          role="menu"
          className="absolute top-full left-0 z-50 mt-1 w-64 rounded-[3px] border border-[#3d3d3d] bg-[#252525] py-1 text-[11px] text-[#dcdcdc] shadow-2xl"
        >
          {items.map((it) => (
            <button
              key={it.key}
              type="button"
              role="menuitemcheckbox"
              aria-checked={settings[it.key]}
              onClick={() => toggle(it.key)}
              className="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-[#2680EB] hover:text-white"
            >
              <span className="flex h-3.5 w-3.5 items-center justify-center">
                {settings[it.key] && <Check className="h-3.5 w-3.5" />}
              </span>
              {it.label}
            </button>
          ))}
          <div className="my-1 border-t border-[#343434]" />
          {(
            [
              ['expand', 'Expand All Tracks', 'Shift+='],
              ['minimize', 'Minimize All Tracks', 'Shift+-'],
              ['reset', 'Reset Track Heights', ''],
            ] as const
          ).map(([mode, label, keys]) => (
            <button
              key={mode}
              type="button"
              role="menuitem"
              onClick={() => {
                onTrackHeights(mode);
                setOpen(false);
              }}
              className="flex w-full items-center justify-between gap-2 py-1.5 pr-3 pl-[34px] text-left hover:bg-[#2680EB] hover:text-white"
            >
              <span className="whitespace-nowrap">{label}</span>
              {keys && <span className="font-mono text-[10px] opacity-65">{keys}</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
