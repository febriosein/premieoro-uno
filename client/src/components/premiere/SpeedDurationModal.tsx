import { X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { formatTimecode } from '../../lib/formatters';
import { getClipDuration } from '../../state/sequenceStore';
import type { TimelineClip } from '../../types/sequence';

interface SpeedDurationModalProps {
  clip: TimelineClip | null;
  onClose: () => void;
  onApply: (speed: number, ripple: boolean) => void;
}

export function SpeedDurationModal({ clip, onClose, onApply }: SpeedDurationModalProps) {
  const [speedPct, setSpeedPct] = useState(100);
  const [ripple, setRipple] = useState(false);

  useEffect(() => {
    if (clip) {
      setSpeedPct(Math.round((clip.speed || 1) * 100));
    }
  }, [clip]);

  if (!clip) return null;

  const rawDur = Math.max(0.05, clip.sourceOut - clip.sourceIn);
  const safeSpeed = Math.max(0.25, Math.min(4, speedPct / 100));
  const projectedDur = rawDur / safeSpeed;
  const origDur = getClipDuration(clip);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
      <div className="w-full max-w-[340px] rounded-[4px] border border-[#3a3a3a] bg-[#232323] text-[12px] text-[#dddddd] shadow-2xl">
        <div className="flex items-center justify-between border-b border-[#333333] bg-[#1e1e1e] px-3 py-2">
          <span className="font-semibold text-[#e6e6e6]">Clip Speed / Duration</span>
          <button
            type="button"
            onClick={onClose}
            className="text-[#8c8c8c] hover:text-white"
            aria-label="Close"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-3 p-3.5">
          <div className="truncate text-[11px] text-[#9b9b9b]">Clip: {clip.name}</div>

          <div className="grid grid-cols-[90px_1fr] items-center gap-2">
            <label className="text-right text-[11px] text-[#b4b4b4]">Speed:</label>
            <div className="flex items-center gap-1.5">
              <input
                type="number"
                min={25}
                max={400}
                step={5}
                value={speedPct}
                onChange={(e) => setSpeedPct(Math.max(25, Math.min(400, Number(e.target.value) || 100)))}
                className="w-24 rounded-[2px] border border-[#3c3c3c] bg-[#161616] px-2 py-1 font-mono text-[11px] text-[#4EA1FF] outline-none focus:border-[#2680EB]"
              />
              <span className="text-[11px] text-[#8c8c8c]">%</span>
              <button
                type="button"
                onClick={() => setSpeedPct(100)}
                className="ml-auto rounded-[2px] border border-[#3a3a3a] bg-[#2c2c2c] px-1.5 py-0.5 text-[10px] text-[#bbbbbb] hover:text-white"
              >
                Reset
              </button>
            </div>
          </div>

          <div className="flex items-center justify-between gap-1 pl-[98px]">
            {[50, 75, 100, 150, 200, 300].map((v) => (
              <button
                key={v}
                type="button"
                onClick={() => setSpeedPct(v)}
                className={`rounded-[2px] px-1.5 py-0.5 font-mono text-[9px] transition ${
                  speedPct === v
                    ? 'bg-[#2680EB] text-white'
                    : 'bg-[#2d2d2d] text-[#a8a8a8] hover:text-white'
                }`}
              >
                {v}%
              </button>
            ))}
          </div>

          <div className="grid grid-cols-[90px_1fr] items-center gap-2">
            <span className="text-right text-[11px] text-[#b4b4b4]">Duration:</span>
            <div className="font-mono text-[11px] text-[#e0e0e0]">
              {formatTimecode(projectedDur)}
              <span className="ml-2 text-[10px] text-[#7c7c7c]">
                (was {formatTimecode(origDur)})
              </span>
            </div>
          </div>

          <label className="flex cursor-pointer items-center gap-2 pt-1 text-[11px] text-[#c8c8c8]">
            <input
              type="checkbox"
              checked={ripple}
              onChange={(e) => setRipple(e.target.checked)}
              className="accent-[#2680EB]"
            />
            <span>Ripple Edit, Shifting Trailing Clips</span>
          </label>
        </div>

        <div className="flex justify-end gap-2 border-t border-[#333333] bg-[#1e1e1e] px-3 py-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-[2px] border border-[#3c3c3c] bg-[#2a2a2a] px-3 py-1 text-[11px] text-[#cccccc] hover:bg-[#353535]"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => {
              onApply(Number(safeSpeed.toFixed(3)), ripple);
              onClose();
            }}
            className="rounded-[2px] bg-[#2680EB] px-3 py-1 text-[11px] font-medium text-white hover:bg-[#1f6fd1]"
          >
            OK
          </button>
        </div>
      </div>
    </div>
  );
}
