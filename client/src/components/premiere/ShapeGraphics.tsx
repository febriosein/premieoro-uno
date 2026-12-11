import { useEffect, useRef, useState, type CSSProperties } from 'react';
import type { ShapeKind, ShapeStyle } from '../../types/sequence';

export interface FrameBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

/**
 * The letterboxed video frame inside `el` (same fit as `object-contain`), in container pixels.
 * Takes the element itself (from a callback ref) so it re-measures when the stage mounts later.
 */
export function useContainedFrame(el: HTMLElement | null, aspect: number): FrameBox | null {
  const [box, setBox] = useState<FrameBox | null>(null);
  useEffect(() => {
    if (!el) {
      setBox(null);
      return;
    }
    const update = () => {
      const cw = el.clientWidth;
      const ch = el.clientHeight;
      if (cw <= 0 || ch <= 0) return;
      const a = aspect > 0 ? aspect : 16 / 9;
      const width = cw / ch > a ? ch * a : cw;
      const height = width / a;
      setBox({ left: (cw - width) / 2, top: (ch - height) / 2, width, height });
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [el, aspect]);
  return box;
}

/** SVG for one shape in a 1080-tall reference space (stroke / radius are "px at 1080p", like the export). */
export function ShapeSvg({ shape, aspect }: { shape: ShapeStyle; aspect: number }) {
  const RW = 1080 * (aspect > 0 ? aspect : 16 / 9);
  const RH = 1080;
  const x = shape.x * RW;
  const y = shape.y * RH;
  const w = Math.max(1, shape.w * RW);
  const h = Math.max(1, shape.h * RH);
  const sw = shape.strokeEnabled ? Math.max(0, Math.min(Math.min(w, h) / 2, shape.strokeWidth)) : 0;
  const rr = shape.shape === 'rectangle' ? Math.max(0, Math.min(Math.min(w, h) / 2, shape.cornerRadius)) : 0;

  const fillProps = {
    fill: shape.fillEnabled ? shape.fillColor : 'none',
    fillOpacity: shape.fillEnabled ? shape.fillOpacity : 0,
  };
  const strokeProps = { fill: 'none', stroke: shape.strokeColor, strokeWidth: sw };

  return (
    <svg viewBox={`0 0 ${RW} ${RH}`} preserveAspectRatio="none" className="absolute inset-0 h-full w-full overflow-visible">
      {shape.shape === 'ellipse' ? (
        <>
          <ellipse cx={x + w / 2} cy={y + h / 2} rx={w / 2} ry={h / 2} {...fillProps} />
          {sw > 0 && (
            <ellipse cx={x + w / 2} cy={y + h / 2} rx={Math.max(0, w / 2 - sw / 2)} ry={Math.max(0, h / 2 - sw / 2)} {...strokeProps} />
          )}
        </>
      ) : (
        <>
          <rect x={x} y={y} width={w} height={h} rx={rr} ry={rr} {...fillProps} />
          {sw > 0 && (
            <rect
              x={x + sw / 2}
              y={y + sw / 2}
              width={Math.max(0, w - sw)}
              height={Math.max(0, h - sw)}
              rx={Math.max(0, rr - sw / 2)}
              ry={Math.max(0, rr - sw / 2)}
              {...strokeProps}
            />
          )}
        </>
      )}
    </svg>
  );
}

/** A shape graphic placed over the frame; `style` carries the clip's Motion transform, opacity and effects. */
export function ShapeGraphicLayer({
  frame,
  aspect,
  shape,
  style,
  zIndex,
}: {
  frame: FrameBox;
  aspect: number;
  shape: ShapeStyle;
  style: CSSProperties;
  zIndex: number;
}) {
  return (
    <div
      className="pointer-events-none absolute"
      style={{ left: frame.left, top: frame.top, width: frame.width, height: frame.height, zIndex, ...style }}
    >
      <ShapeSvg shape={shape} aspect={aspect} />
    </div>
  );
}

/**
 * Rectangle / Ellipse tool surface over the Program Monitor frame: drag to draw
 * (Shift = square / circle), click to drop a default-size shape centred there.
 */
export function ShapeDrawOverlay({
  frame,
  aspect,
  shape,
  onDraw,
}: {
  frame: FrameBox;
  aspect: number;
  shape: ShapeKind;
  onDraw: (rect: { x: number; y: number; w: number; h: number }) => void;
}) {
  const startRef = useRef<{ x: number; y: number } | null>(null);
  const [draft, setDraft] = useState<{ x: number; y: number; w: number; h: number } | null>(null);

  const toNorm = (e: React.PointerEvent) => {
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)),
      y: Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height)),
    };
  };

  const rectFrom = (a: { x: number; y: number }, b: { x: number; y: number }, square: boolean) => {
    let w = Math.abs(b.x - a.x);
    let h = Math.abs(b.y - a.y);
    if (square) {
      // equal sides in pixels: w * aspect == h
      const side = Math.max(w * aspect, h);
      w = side / aspect;
      h = side;
    }
    return { x: b.x < a.x ? a.x - w : a.x, y: b.y < a.y ? a.y - h : a.y, w, h };
  };

  return (
    <div
      role="presentation"
      title={`${shape === 'ellipse' ? 'Ellipse' : 'Rectangle'} Tool — drag to draw (Shift = ${shape === 'ellipse' ? 'circle' : 'square'}), click for a default shape`}
      onClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.stopPropagation();
        e.currentTarget.setPointerCapture(e.pointerId);
        const p = toNorm(e);
        startRef.current = p;
        setDraft({ x: p.x, y: p.y, w: 0, h: 0 });
      }}
      onPointerMove={(e) => {
        if (!startRef.current) return;
        setDraft(rectFrom(startRef.current, toNorm(e), e.shiftKey));
      }}
      onPointerUp={(e) => {
        const start = startRef.current;
        startRef.current = null;
        setDraft(null);
        if (!start) return;
        const r = rectFrom(start, toNorm(e), e.shiftKey);
        if (r.w < 0.015 && r.h < 0.015) {
          // A click: default size, centred on the click point
          const h = 0.3;
          const w = shape === 'ellipse' ? h / aspect : 0.4;
          onDraw({ x: Math.max(0, start.x - w / 2), y: Math.max(0, start.y - h / 2), w, h });
          return;
        }
        onDraw({ x: r.x, y: r.y, w: Math.max(0.01, r.w), h: Math.max(0.01, r.h) });
      }}
      className="absolute z-40 cursor-crosshair"
      style={{ left: frame.left, top: frame.top, width: frame.width, height: frame.height }}
    >
      {draft && (draft.w > 0 || draft.h > 0) && (
        <div
          className={`pointer-events-none absolute border border-dashed border-[#4EA1FF] bg-[#2680EB]/25 ${
            shape === 'ellipse' ? 'rounded-[50%]' : ''
          }`}
          style={{
            left: `${draft.x * 100}%`,
            top: `${draft.y * 100}%`,
            width: `${draft.w * 100}%`,
            height: `${draft.h * 100}%`,
          }}
        />
      )}
    </div>
  );
}
