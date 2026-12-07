import { Pause, Play, SlidersHorizontal, X } from 'lucide-react';
import { useRef, useState } from 'react';
import { formatBytes } from '../lib/formatters';
import type { SamplePreviewResult } from '../types/video';

interface CompareSliderProps {
  sample: SamplePreviewResult;
  onClose: () => void;
}

export function CompareSlider({ sample, onClose }: CompareSliderProps) {
  const origRef = useRef<HTMLVideoElement | null>(null);
  const encRef = useRef<HTMLVideoElement | null>(null);
  const [splitPct, setSplitPct] = useState(50);
  const [playing, setPlaying] = useState(true);

  const togglePlay = () => {
    const a = origRef.current;
    const b = encRef.current;
    if (!a || !b) return;
    if (a.paused) {
      b.currentTime = a.currentTime;
      void a.play();
      void b.play();
      setPlaying(true);
    } else {
      a.pause();
      b.pause();
      setPlaying(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-[2px]">
      <div className="w-full max-w-3xl overflow-hidden rounded-[4px] border border-[#3d3d3d] bg-[#1e1e1e] shadow-2xl">
        <div className="flex items-center justify-between border-b border-[#2f2f2f] bg-[#252525] px-3.5 py-2.5">
          <div className="flex items-center gap-2">
            <SlidersHorizontal className="h-4 w-4 text-[#4EA1FF]" />
            <div>
              <h3 className="text-xs font-semibold text-white">
                Comparison View — 3-Second Quality Sample
              </h3>
              <p className="text-[10px] text-[#9a9a9a]">
                Drag divider to compare Source Reference (Left) vs Encoded Output (Right)
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-[2px] p-1 text-[#9e9e9e] hover:bg-[#333] hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="relative aspect-video w-full select-none overflow-hidden bg-black">
          <video
            ref={encRef}
            src={sample.sampleUrl}
            autoPlay
            loop
            muted
            playsInline
            className="absolute inset-0 h-full w-full object-contain"
          />

          <div
            className="pointer-events-none absolute inset-0 overflow-hidden"
            style={{ clipPath: `inset(0 ${100 - splitPct}% 0 0)` }}
          >
            <video
              ref={origRef}
              src={sample.originalSampleUrl}
              autoPlay
              loop
              muted
              playsInline
              onTimeUpdate={() => {
                if (origRef.current && encRef.current) {
                  const drift = Math.abs(origRef.current.currentTime - encRef.current.currentTime);
                  if (drift > 0.12) {
                    encRef.current.currentTime = origRef.current.currentTime;
                  }
                }
              }}
              className="h-full w-full object-contain"
            />
          </div>

          <div
            className="pointer-events-none absolute inset-y-0 z-10 w-px bg-[#2680EB] shadow-[0_0_8px_rgba(38,128,235,0.9)]"
            style={{ left: `${splitPct}%` }}
          >
            <div className="absolute top-1/2 left-1/2 flex h-7 w-7 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-[#2680EB] text-xs font-bold text-white shadow ring-2 ring-white">
              ⇄
            </div>
          </div>

          <span className="pointer-events-none absolute top-2.5 left-2.5 z-10 rounded-[2px] bg-black/80 px-2 py-0.5 text-[10px] font-semibold text-[#dcdcdc]">
            Source Reference
          </span>
          <span className="pointer-events-none absolute top-2.5 right-2.5 z-10 rounded-[2px] bg-[#2680EB]/90 px-2 py-0.5 text-[10px] font-semibold text-white">
            Output ({sample.outputWidth}×{sample.outputHeight})
          </span>

          <input
            type="range"
            min={0}
            max={100}
            value={splitPct}
            onChange={(e) => setSplitPct(Number(e.target.value))}
            aria-label="Compare before and after"
            className="absolute inset-0 z-20 h-full w-full cursor-ew-resize opacity-0"
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#2f2f2f] bg-[#222222] px-3.5 py-2.5 text-[11px]">
          <div className="flex flex-wrap items-center gap-4">
            <button
              type="button"
              onClick={togglePlay}
              className="inline-flex items-center gap-1 rounded-[2px] border border-[#3d3d3d] bg-[#2d2d2d] px-2.5 py-1 text-[#e0e0e0] hover:border-[#2680EB]"
            >
              {playing ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
              {playing ? 'Pause' : 'Play'}
            </button>
            <div>
              <span className="text-[#8c8c8c]">Sample ({sample.sampleDuration}s): </span>
              <strong className="font-mono text-[#e0e0e0]">
                {formatBytes(sample.sampleSizeBytes)}
              </strong>
            </div>
            <div>
              <span className="text-[#8c8c8c]">Projected Full Size: </span>
              <strong className="font-mono text-emerald-400">
                ~{formatBytes(sample.projectedFullSizeBytes)}
              </strong>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="rounded-[2px] bg-[#2680EB] px-3.5 py-1 font-semibold text-white hover:bg-[#318bf5]"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
