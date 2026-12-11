import { useEffect, useRef, useState } from 'react';
import { formatTimecode } from '../../lib/formatters';
import { parseTimecodeInput } from '../../lib/timecodeInput';

interface TimecodeFieldProps {
  time: number;
  fps: number;
  useHours: boolean;
  onCommit: (seconds: number) => void;
  className?: string;
}

/**
 * Premiere-style playhead timecode: click it, type a time (1:23.5, 00:00:05:12, 512, +25 …)
 * and press Enter to jump there. Esc or clicking away cancels.
 */
export function TimecodeField({ time, fps, useHours, onCommit, className = '' }: TimecodeFieldProps) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [invalid, setInvalid] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (editing) inputRef.current?.select();
  }, [editing]);

  const display = formatTimecode(time, useHours);

  if (!editing) {
    return (
      <button
        type="button"
        onClick={() => {
          setDraft(display);
          setInvalid(false);
          setEditing(true);
        }}
        title="Click to type a time and jump there (e.g. 1:23.5 · 00:00:05:12 · 512 = 5s 12f · +25 frames)"
        className={`rounded-[2px] px-1 font-mono font-semibold text-[#4EA1FF] hover:bg-[#2680EB]/15 ${className}`}
      >
        {display}
      </button>
    );
  }

  const commit = () => {
    const next = parseTimecodeInput(draft, fps, time);
    if (next === null) {
      setInvalid(true);
      inputRef.current?.select();
      return;
    }
    setEditing(false);
    onCommit(next);
  };

  return (
    <input
      ref={inputRef}
      value={draft}
      onChange={(e) => {
        setDraft(e.target.value);
        setInvalid(false);
      }}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter') {
          e.preventDefault();
          commit();
        } else if (e.key === 'Escape') {
          e.preventDefault();
          setEditing(false);
        }
      }}
      onBlur={() => setEditing(false)}
      aria-label="Go to time"
      aria-invalid={invalid}
      spellCheck={false}
      className={`w-[92px] rounded-[2px] border bg-[#161616] px-1 font-mono font-semibold text-[#4EA1FF] outline-none ${
        invalid ? 'border-rose-500' : 'border-[#2680EB]'
      } ${className}`}
    />
  );
}
