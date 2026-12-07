import { useEffect, useRef, useState } from 'react';

interface HotTextScrubberProps {
  value: number;
  min?: number;
  max?: number;
  step?: number;
  decimals?: number;
  unit?: string;
  disabled?: boolean;
  className?: string;
  onChange: (nextVal: number, commit: boolean) => void;
}

/**
 * Authentic Adobe Premiere Pro Blue Hot-Text numeric scrubber:
 * - Drag horizontally to scrub smoothly (Shift = 10x coarse, Ctrl/Alt = 0.1x fine)
 * - Click once to type an exact value and press Enter
 */
export function HotTextScrubber({
  value,
  min = -99999,
  max = 99999,
  step = 1,
  decimals,
  unit = '',
  disabled = false,
  className = '',
  onChange,
}: HotTextScrubberProps) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const inputRef = useRef<HTMLInputElement | null>(null);

  const inferredDecimals =
    decimals !== undefined ? decimals : step < 0.1 ? 2 : step < 1 ? 1 : 0;

  const clampAndRound = (raw: number): number => {
    const clamped = Math.max(min, Math.min(max, raw));
    const factor = Math.pow(10, inferredDecimals);
    return Math.round(clamped * factor) / factor;
  };

  useEffect(() => {
    if (editing && inputRef.current) {
      inputRef.current.focus();
      inputRef.current.select();
    }
  }, [editing]);

  const handlePointerDown = (e: React.PointerEvent) => {
    if (disabled || editing || e.button !== 0) return;
    e.preventDefault();
    const startX = e.clientX;
    const startVal = value;
    let moved = false;
    let lastVal = startVal;

    const onMove = (ev: PointerEvent) => {
      const dx = ev.clientX - startX;
      if (!moved && Math.abs(dx) < 3) return;
      moved = true;
      const mult = ev.shiftKey ? 5 : ev.ctrlKey || ev.altKey ? 0.1 : 1;
      const sensitivity = step * mult * 0.5;
      const next = clampAndRound(startVal + dx * sensitivity);
      if (next !== lastVal) {
        lastVal = next;
        onChange(next, false);
      }
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      if (!moved) {
        setDraft(value.toFixed(inferredDecimals));
        setEditing(true);
      } else {
        onChange(lastVal, true);
      }
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const commitDraft = () => {
    const parsed = Number(draft.replace(',', '.'));
    if (Number.isFinite(parsed)) {
      onChange(clampAndRound(parsed), true);
    }
    setEditing(false);
  };

  if (editing) {
    return (
      <input
        ref={inputRef}
        type="text"
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commitDraft}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            commitDraft();
          } else if (e.key === 'Escape') {
            e.preventDefault();
            setEditing(false);
          }
        }}
        className={`w-[58px] rounded-[2px] border border-[#2680EB] bg-[#121212] px-1 py-[1px] text-right font-mono text-[10px] text-white outline-none ${className}`}
      />
    );
  }

  return (
    <button
      type="button"
      disabled={disabled}
      onPointerDown={handlePointerDown}
      title="Drag left/right to scrub (Shift = fast, Ctrl = fine) · Click to type exact value"
      className={`inline-flex min-w-[38px] cursor-ew-resize items-center justify-end rounded-[2px] px-1 py-[1px] font-mono text-[10px] font-medium text-[#4EA1FF] transition hover:bg-[#2680EB]/15 hover:underline disabled:cursor-not-allowed disabled:opacity-40 ${className}`}
    >
      {value.toFixed(inferredDecimals)}
      {unit}
    </button>
  );
}
