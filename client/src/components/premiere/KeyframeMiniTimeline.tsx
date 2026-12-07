import { useEffect, useRef, useState } from 'react';
import { applyEasing } from '../../lib/keyframeEngine';
import { formatTimecode } from '../../lib/formatters';
import type {
  KeyframeInterpolation,
  PropertyKeyframe,
} from '../../types/sequence';

interface KeyframeMiniRulerProps {
  clipDuration: number;
  localTime: number;
  zoom: number;
  onSeekLocal: (localTime: number) => void;
}

export function KeyframeMiniRuler({
  clipDuration,
  localTime,
  zoom,
  onSeekLocal,
}: KeyframeMiniRulerProps) {
  const rulerRef = useRef<HTMLDivElement | null>(null);
  const safeDur = Math.max(0.1, clipDuration);
  const visibleDur = safeDur / Math.max(1, zoom);

  const clientXToLocal = (clientX: number): number => {
    const el = rulerRef.current;
    if (!el) return 0;
    const rect = el.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
    return Number((ratio * visibleDur).toFixed(3));
  };

  const handlePointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    onSeekLocal(clientXToLocal(e.clientX));
    const onMove = (ev: PointerEvent) => onSeekLocal(clientXToLocal(ev.clientX));
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const playheadPct = Math.max(0, Math.min(100, (localTime / visibleDur) * 100));
  const ticks = [0, 0.5, 1];

  return (
    <div
      ref={rulerRef}
      onPointerDown={handlePointerDown}
      title="Scrub Clip Mini Keyframe Timeline"
      className="relative h-full w-full cursor-ew-resize select-none overflow-hidden bg-[#191919]"
    >
      {ticks.map((f, idx) => (
        <div
          key={idx}
          style={{ left: `${f * 100}%` }}
          className="pointer-events-none absolute top-0 bottom-0"
        >
          <div className="absolute bottom-0 h-2 w-px bg-[#444444]" />
          {idx < ticks.length - 1 && (
            <span className="absolute top-[2px] left-1 font-mono text-[8px] text-[#7a7a7a]">
              {formatTimecode(f * visibleDur)}
            </span>
          )}
        </div>
      ))}

      {/* Mini Blue Playhead Handle */}
      <div
        style={{ left: `${playheadPct}%` }}
        className="pointer-events-none absolute top-0 bottom-0 z-20 -translate-x-1/2"
      >
        <div
          className="h-[9px] w-[9px] bg-[#2680EB]"
          style={{ clipPath: 'polygon(0 0, 100% 0, 100% 55%, 50% 100%, 0 55%)' }}
        />
        <div className="mx-auto h-full w-px bg-[#2680EB]" />
      </div>
    </div>
  );
}

interface KeyframeLaneRowProps {
  keyframes: PropertyKeyframe[];
  clipDuration: number;
  localTime: number;
  zoom: number;
  disabled?: boolean;
  onMoveKeyframe: (kfId: string, nextTime: number, commit: boolean) => void;
  onSeekLocal: (localTime: number) => void;
  onOpenContextMenu: (e: React.MouseEvent, kf: PropertyKeyframe) => void;
}

export function KeyframeLaneRow({
  keyframes,
  clipDuration,
  localTime,
  zoom,
  disabled = false,
  onMoveKeyframe,
  onSeekLocal,
  onOpenContextMenu,
}: KeyframeLaneRowProps) {
  const laneRef = useRef<HTMLDivElement | null>(null);
  const safeDur = Math.max(0.1, clipDuration);
  const visibleDur = safeDur / Math.max(1, zoom);
  const playheadPct = Math.max(0, Math.min(100, (localTime / visibleDur) * 100));

  const startDragKf = (e: React.PointerEvent, kf: PropertyKeyframe) => {
    if (disabled || e.button !== 0) return;
    e.stopPropagation();
    const el = laneRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    let lastT = kf.time;

    const onMove = (ev: PointerEvent) => {
      const ratio = Math.max(0, Math.min(1, (ev.clientX - rect.left) / Math.max(1, rect.width)));
      lastT = Number(Math.max(0, Math.min(safeDur, ratio * visibleDur)).toFixed(3));
      onMoveKeyframe(kf.id, lastT, false);
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      onMoveKeyframe(kf.id, lastT, true);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  return (
    <div
      ref={laneRef}
      onPointerDown={(e) => {
        if (e.button !== 0 || !laneRef.current) return;
        const rect = laneRef.current.getBoundingClientRect();
        const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
        onSeekLocal(Number((ratio * visibleDur).toFixed(3)));
      }}
      className="relative h-full w-full overflow-hidden bg-[#151515]"
    >
      {/* Subtle horizontal center guide */}
      <div className="pointer-events-none absolute top-1/2 right-0 left-0 h-px bg-[#232323]" />

      {/* Synced Playhead Line */}
      <div
        style={{ left: `${playheadPct}%` }}
        className="pointer-events-none absolute top-0 bottom-0 z-10 w-px bg-[#2680EB]/75"
      />

      {/* Keyframe Diamond / Easing Nodes */}
      {keyframes.map((kf) => {
        const pct = (kf.time / visibleDur) * 100;
        if (pct < -4 || pct > 104) return null;
        const isAtPlayhead = Math.abs(kf.time - localTime) < 0.05;
        return (
          <button
            key={kf.id}
            type="button"
            style={{ left: `${pct}%` }}
            onPointerDown={(e) => startDragKf(e, kf)}
            onContextMenu={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onOpenContextMenu(e, kf);
            }}
            title={`Time: ${formatTimecode(kf.time)} · Value: ${kf.value} · ${kf.interpolation}\nDrag to move · Right-click for Temporal Interpolation`}
            className="absolute top-1/2 z-20 -translate-x-1/2 -translate-y-1/2 cursor-ew-resize p-0.5 transition hover:scale-125"
          >
            <KeyframeGlyph
              interpolation={kf.interpolation}
              active={isAtPlayhead}
            />
          </button>
        );
      })}
    </div>
  );
}

/**
 * Expandable Premiere Pro Value Graph (SVG) rendered directly below an animated parameter row.
 */
export function KeyframeValueGraph({
  keyframes,
  baseValue,
  min,
  max,
  clipDuration,
  localTime,
  zoom,
  disabled = false,
  onMoveKeyframe,
  onOpenContextMenu,
}: {
  keyframes: PropertyKeyframe[];
  baseValue: number;
  min: number;
  max: number;
  clipDuration: number;
  localTime: number;
  zoom: number;
  disabled?: boolean;
  onMoveKeyframe: (kfId: string, nextTime: number, nextValue: number, commit: boolean) => void;
  onOpenContextMenu: (e: React.MouseEvent, kf: PropertyKeyframe) => void;
}) {
  const boxRef = useRef<HTMLDivElement | null>(null);
  const safeDur = Math.max(0.1, clipDuration);
  const visibleDur = safeDur / Math.max(1, zoom);
  const spanVal = Math.max(0.01, max - min);

  const valToY = (v: number) => 52 - ((Math.max(min, Math.min(max, v)) - min) / spanVal) * 44;
  const sorted = [...keyframes].sort((a, b) => a.time - b.time);

  // Sample curve smoothly across 60 SVG segments so cubic ease curves look authentic!
  const curvePts: string[] = [];
  const samples = 64;
  for (let i = 0; i <= samples; i++) {
    const xPct = (i / samples) * 100;
    const t = (i / samples) * visibleDur;
    let val = baseValue;
    if (sorted.length > 0) {
      if (t <= sorted[0].time) val = sorted[0].value;
      else if (t >= sorted[sorted.length - 1].time) val = sorted[sorted.length - 1].value;
      else {
        for (let k = 0; k < sorted.length - 1; k++) {
          const a = sorted[k];
          const b = sorted[k + 1];
          if (t >= a.time && t <= b.time) {
            const u = (t - a.time) / Math.max(0.0001, b.time - a.time);
            val = a.value + (b.value - a.value) * applyEasing(u, a.interpolation);
            break;
          }
        }
      }
    }
    curvePts.push(`${xPct.toFixed(2)},${valToY(val).toFixed(2)}`);
  }

  const playheadPct = Math.max(0, Math.min(100, (localTime / visibleDur) * 100));

  const startDrag = (e: React.PointerEvent, kf: PropertyKeyframe) => {
    if (disabled || e.button !== 0 || !boxRef.current) return;
    e.stopPropagation();
    const rect = boxRef.current.getBoundingClientRect();
    let lastT = kf.time;
    let lastV = kf.value;

    const onMove = (ev: PointerEvent) => {
      const rx = Math.max(0, Math.min(1, (ev.clientX - rect.left) / Math.max(1, rect.width)));
      const ry = Math.max(0, Math.min(1, (ev.clientY - rect.top) / Math.max(1, rect.height)));
      lastT = Number(Math.max(0, Math.min(safeDur, rx * visibleDur)).toFixed(3));
      lastV = Number((max - ry * spanVal).toFixed(2));
      onMoveKeyframe(kf.id, lastT, lastV, false);
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      onMoveKeyframe(kf.id, lastT, lastV, true);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  return (
    <div
      ref={boxRef}
      className="relative h-[60px] w-full overflow-hidden border-t border-[#222222] bg-[#111111]"
    >
      <svg
        viewBox="0 0 100 60"
        preserveAspectRatio="none"
        className="pointer-events-none h-full w-full"
      >
        <line x1="0" y1="8" x2="100" y2="8" stroke="#1f1f1f" strokeWidth="0.4" />
        <line x1="0" y1="30" x2="100" y2="30" stroke="#242424" strokeWidth="0.5" />
        <line x1="0" y1="52" x2="100" y2="52" stroke="#1f1f1f" strokeWidth="0.4" />
        <polyline
          fill="none"
          stroke="#4EA1FF"
          strokeWidth="1.2"
          vectorEffect="non-scaling-stroke"
          points={curvePts.join(' ')}
        />
      </svg>

      {/* Playhead Line */}
      <div
        style={{ left: `${playheadPct}%` }}
        className="pointer-events-none absolute top-0 bottom-0 w-px bg-[#2680EB]/70"
      />

      {/* Interactive Value Graph Keyframe Nodes */}
      {sorted.map((kf) => {
        const leftPct = (kf.time / visibleDur) * 100;
        const topPct = (valToY(kf.value) / 60) * 100;
        if (leftPct < -2 || leftPct > 102) return null;
        return (
          <button
            key={kf.id}
            type="button"
            style={{ left: `${leftPct}%`, top: `${topPct}%` }}
            onPointerDown={(e) => startDrag(e, kf)}
            onContextMenu={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onOpenContextMenu(e, kf);
            }}
            title={`Time ${formatTimecode(kf.time)} · Val ${kf.value} (${kf.interpolation})`}
            className="absolute z-20 -translate-x-1/2 -translate-y-1/2 cursor-move p-0.5 hover:scale-125"
          >
            <KeyframeGlyph
              interpolation={kf.interpolation}
              active={Math.abs(kf.time - localTime) < 0.05}
            />
          </button>
        );
      })}
    </div>
  );
}

export function KeyframeGlyph({
  interpolation,
  active,
}: {
  interpolation: KeyframeInterpolation;
  active: boolean;
}) {
  const fill = active ? '#2680EB' : '#b8c4d4';
  const stroke = active ? '#ffffff' : '#111111';

  if (interpolation === 'hold') {
    return (
      <svg width="9" height="9" viewBox="0 0 10 10">
        <rect x="2" y="2" width="6" height="6" fill={fill} stroke={stroke} strokeWidth="1" />
      </svg>
    );
  }
  if (interpolation === 'ease_in_out') {
    return (
      <svg width="9" height="9" viewBox="0 0 10 10">
        <circle cx="5" cy="5" r="3.6" fill={fill} stroke={stroke} strokeWidth="1" />
      </svg>
    );
  }
  if (interpolation === 'ease_in') {
    return (
      <svg width="9" height="9" viewBox="0 0 10 10">
        <polygon points="1.5,5 8.5,1.5 8.5,8.5" fill={fill} stroke={stroke} strokeWidth="1" />
      </svg>
    );
  }
  if (interpolation === 'ease_out') {
    return (
      <svg width="9" height="9" viewBox="0 0 10 10">
        <polygon points="8.5,5 1.5,1.5 1.5,8.5" fill={fill} stroke={stroke} strokeWidth="1" />
      </svg>
    );
  }
  return (
    <svg width="9" height="9" viewBox="0 0 10 10">
      <polygon points="5,1 9,5 5,9 1,5" fill={fill} stroke={stroke} strokeWidth="1" />
    </svg>
  );
}

export interface KeyframeMenuState {
  x: number;
  y: number;
  propPath: string;
  kf: PropertyKeyframe;
}

export function KeyframeInterpolationMenu({
  menu,
  onClose,
  onSelectInterpolation,
  onDelete,
}: {
  menu: KeyframeMenuState | null;
  onClose: () => void;
  onSelectInterpolation: (interp: KeyframeInterpolation) => void;
  onDelete: () => void;
}) {
  const [pos, setPos] = useState({ left: 0, top: 0 });
  const ref = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!menu) return;
    setPos({
      left: Math.max(8, Math.min(menu.x, window.innerWidth - 196)),
      top: Math.max(8, Math.min(menu.y, window.innerHeight - 200)),
    });
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [menu, onClose]);

  if (!menu) return null;

  const options: Array<{ id: KeyframeInterpolation; label: string }> = [
    { id: 'linear', label: 'Linear' },
    { id: 'ease_in_out', label: 'Auto Bezier (Ease In/Out)' },
    { id: 'ease_in', label: 'Ease In' },
    { id: 'ease_out', label: 'Ease Out' },
    { id: 'hold', label: 'Hold (Step)' },
  ];

  return (
    <div
      ref={ref}
      style={{ left: pos.left, top: pos.top }}
      className="fixed z-50 w-[188px] rounded-[3px] border border-[#3d3d3d] bg-[#252525] py-1 text-[11px] text-[#dddddd] shadow-2xl"
    >
      <div className="border-b border-[#333333] px-2.5 py-1 text-[9px] font-semibold uppercase tracking-wider text-[#8c8c8c]">
        Temporal Interpolation
      </div>
      {options.map((opt) => (
        <button
          key={opt.id}
          type="button"
          onClick={() => {
            onSelectInterpolation(opt.id);
            onClose();
          }}
          className={`flex w-full items-center gap-2 px-2.5 py-1 text-left transition hover:bg-[#2680EB] hover:text-white ${
            menu.kf.interpolation === opt.id ? 'font-semibold text-[#4EA1FF]' : ''
          }`}
        >
          <KeyframeGlyph interpolation={opt.id} active={menu.kf.interpolation === opt.id} />
          <span>{opt.label}</span>
        </button>
      ))}
      <div className="my-1 border-t border-[#363636]" />
      <button
        type="button"
        onClick={() => {
          onDelete();
          onClose();
        }}
        className="w-full px-2.5 py-1 text-left text-rose-300 hover:bg-rose-500/20"
      >
        Delete Keyframe
      </button>
    </div>
  );
}
