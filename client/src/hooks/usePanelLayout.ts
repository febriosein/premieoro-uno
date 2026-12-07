import { useCallback, useEffect, useState, type PointerEvent as ReactPointerEvent } from 'react';

export interface PanelLayoutState {
  leftWidth: number;
  rightWidth: number;
  timelineHeight: number;
}

const STORAGE_KEY = 'mp4studio_pr_layout_v3';

const DEFAULT_LAYOUT: PanelLayoutState = {
  leftWidth: 370,
  rightWidth: 330,
  timelineHeight: 296,
};

function loadLayout(): PanelLayoutState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_LAYOUT;
    const parsed = JSON.parse(raw) as Partial<PanelLayoutState>;
    return {
      leftWidth: clamp(Number(parsed.leftWidth) || DEFAULT_LAYOUT.leftWidth, 230, 480),
      rightWidth: clamp(Number(parsed.rightWidth) || DEFAULT_LAYOUT.rightWidth, 270, 520),
      timelineHeight: clamp(
        Number(parsed.timelineHeight) || DEFAULT_LAYOUT.timelineHeight,
        180,
        460
      ),
    };
  } catch {
    return DEFAULT_LAYOUT;
  }
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

type ActiveDivider = 'left' | 'right' | 'timeline' | null;

/**
 * Manages Premiere Pro dock panel sizes with smooth pointer-drag splitters
 * and localStorage persistence.
 */
export function usePanelLayout() {
  const [layout, setLayout] = useState<PanelLayoutState>(loadLayout);
  const [activeDivider, setActiveDivider] = useState<ActiveDivider>(null);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(layout));
    } catch {
      // Ignore storage quota errors
    }
  }, [layout]);

  const beginResize = useCallback(
    (divider: Exclude<ActiveDivider, null>, e: ReactPointerEvent) => {
      e.preventDefault();
      const startX = e.clientX;
      const startY = e.clientY;
      const startLayout = layout;
      setActiveDivider(divider);

      const onMove = (ev: PointerEvent) => {
        if (divider === 'left') {
          const next = clamp(startLayout.leftWidth + (ev.clientX - startX), 230, 480);
          setLayout((prev) => ({ ...prev, leftWidth: Math.round(next) }));
        } else if (divider === 'right') {
          const next = clamp(startLayout.rightWidth - (ev.clientX - startX), 270, 520);
          setLayout((prev) => ({ ...prev, rightWidth: Math.round(next) }));
        } else {
          const next = clamp(startLayout.timelineHeight - (ev.clientY - startY), 180, 460);
          setLayout((prev) => ({ ...prev, timelineHeight: Math.round(next) }));
        }
      };

      const onUp = () => {
        setActiveDivider(null);
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
      };

      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
    },
    [layout]
  );

  const resetLayout = useCallback(() => {
    setLayout(DEFAULT_LAYOUT);
  }, []);

  return {
    layout,
    activeDivider,
    beginResize,
    resetLayout,
  };
}
