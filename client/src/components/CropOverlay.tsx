import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import type { CropConfig } from '../types/video';

interface CropOverlayProps {
  crop: CropConfig;
  displayWidth: number;
  displayHeight: number;
  disabled?: boolean;
  onChangeCrop: (next: Partial<CropConfig>, commit?: boolean) => void;
}

type DragMode = 'move' | 'nw' | 'ne' | 'sw' | 'se' | null;

export function CropOverlay({
  crop,
  displayWidth,
  displayHeight,
  disabled = false,
  onChangeCrop,
}: CropOverlayProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [dragMode, setDragMode] = useState<DragMode>(null);
  const startStateRef = useRef<{
    clientX: number;
    clientY: number;
    x: number;
    y: number;
    w: number;
    h: number;
  } | null>(null);

  useEffect(() => {
    if (!dragMode || !startStateRef.current) return;

    const handleMove = (e: PointerEvent) => {
      const box = containerRef.current?.getBoundingClientRect();
      const s = startStateRef.current;
      if (!box || !s) return;

      const dx = (e.clientX - s.clientX) / box.width;
      const dy = (e.clientY - s.clientY) / box.height;

      let nx = s.x;
      let ny = s.y;
      let nw = s.w;
      let nh = s.h;

      const minSize = 0.08;

      if (dragMode === 'move') {
        nx = Math.max(0, Math.min(1 - s.w, s.x + dx));
        ny = Math.max(0, Math.min(1 - s.h, s.y + dy));
      } else if (dragMode === 'se') {
        nw = Math.max(minSize, Math.min(1 - s.x, s.w + dx));
        nh = Math.max(minSize, Math.min(1 - s.y, s.h + dy));
      } else if (dragMode === 'nw') {
        const clampedDx = Math.max(-s.x, Math.min(s.w - minSize, dx));
        const clampedDy = Math.max(-s.y, Math.min(s.h - minSize, dy));
        nx = s.x + clampedDx;
        ny = s.y + clampedDy;
        nw = s.w - clampedDx;
        nh = s.h - clampedDy;
      } else if (dragMode === 'ne') {
        const clampedDy = Math.max(-s.y, Math.min(s.h - minSize, dy));
        ny = s.y + clampedDy;
        nh = s.h - clampedDy;
        nw = Math.max(minSize, Math.min(1 - s.x, s.w + dx));
      } else if (dragMode === 'sw') {
        const clampedDx = Math.max(-s.x, Math.min(s.w - minSize, dx));
        nx = s.x + clampedDx;
        nw = s.w - clampedDx;
        nh = Math.max(minSize, Math.min(1 - s.y, s.h + dy));
      }

      onChangeCrop(
        {
          x: Number(nx.toFixed(4)),
          y: Number(ny.toFixed(4)),
          w: Number(nw.toFixed(4)),
          h: Number(nh.toFixed(4)),
        },
        false
      );
    };

    const handleUp = () => {
      setDragMode(null);
      startStateRef.current = null;
      onChangeCrop({}, true);
    };

    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    return () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
    };
  }, [dragMode, onChangeCrop]);

  if (!crop.enabled) return null;

  const beginDrag = (mode: DragMode, e: ReactPointerEvent) => {
    if (disabled) return;
    e.stopPropagation();
    e.preventDefault();
    startStateRef.current = {
      clientX: e.clientX,
      clientY: e.clientY,
      x: crop.x,
      y: crop.y,
      w: crop.w,
      h: crop.h,
    };
    setDragMode(mode);
  };

  const pxW = Math.round(displayWidth * crop.w);
  const pxH = Math.round(displayHeight * crop.h);

  return (
    <div
      ref={containerRef}
      className="pointer-events-auto absolute inset-0 z-20 select-none touch-none"
    >
      {/* Dimmed regions around crop box */}
      <div
        className="pointer-events-none absolute top-0 left-0 right-0 bg-black/55"
        style={{ height: `${crop.y * 100}%` }}
      />
      <div
        className="pointer-events-none absolute bottom-0 left-0 right-0 bg-black/55"
        style={{ height: `${Math.max(0, (1 - crop.y - crop.h) * 100)}%` }}
      />
      <div
        className="pointer-events-none absolute bg-black/55"
        style={{
          top: `${crop.y * 100}%`,
          height: `${crop.h * 100}%`,
          left: 0,
          width: `${crop.x * 100}%`,
        }}
      />
      <div
        className="pointer-events-none absolute bg-black/55"
        style={{
          top: `${crop.y * 100}%`,
          height: `${crop.h * 100}%`,
          right: 0,
          width: `${Math.max(0, (1 - crop.x - crop.w) * 100)}%`,
        }}
      />

      {/* Interactive Crop Frame */}
      <div
        onPointerDown={(e) => beginDrag('move', e)}
        className="absolute cursor-move border-2 border-amber-400 shadow-[0_0_0_1px_rgba(0,0,0,0.6)]"
        style={{
          left: `${crop.x * 100}%`,
          top: `${crop.y * 100}%`,
          width: `${crop.w * 100}%`,
          height: `${crop.h * 100}%`,
        }}
      >
        {/* Rule-of-thirds grid */}
        <div className="pointer-events-none absolute inset-0 grid grid-cols-3 grid-rows-3">
          {Array.from({ length: 9 }).map((_, i) => (
            <div key={i} className="border border-white/15" />
          ))}
        </div>

        {/* Size readout pill */}
        <div className="pointer-events-none absolute top-1.5 left-1.5 rounded bg-black/75 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-amber-300">
          {pxW}×{pxH}
        </div>

        {/* Corner resize handles */}
        <div
          onPointerDown={(e) => beginDrag('nw', e)}
          className="absolute -top-1.5 -left-1.5 h-3.5 w-3.5 cursor-nwse-resize rounded-sm bg-amber-400 ring-2 ring-slate-950"
        />
        <div
          onPointerDown={(e) => beginDrag('ne', e)}
          className="absolute -top-1.5 -right-1.5 h-3.5 w-3.5 cursor-nesw-resize rounded-sm bg-amber-400 ring-2 ring-slate-950"
        />
        <div
          onPointerDown={(e) => beginDrag('sw', e)}
          className="absolute -bottom-1.5 -left-1.5 h-3.5 w-3.5 cursor-nesw-resize rounded-sm bg-amber-400 ring-2 ring-slate-950"
        />
        <div
          onPointerDown={(e) => beginDrag('se', e)}
          className="absolute -bottom-1.5 -right-1.5 h-3.5 w-3.5 cursor-nwse-resize rounded-sm bg-amber-400 ring-2 ring-slate-950"
        />
      </div>
    </div>
  );
}
