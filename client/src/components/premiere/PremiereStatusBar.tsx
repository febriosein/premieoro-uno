import {
  CheckCircle2,
  Download,
  Loader2,
  XCircle,
  XOctagon,
} from 'lucide-react';
import { formatBytes, formatEta } from '../../lib/formatters';
import type {
  BitratePlan,
  JobProgressEvent,
  TranscribeProgressEvent,
  VideoMetadata,
} from '../../types/video';

interface PremiereStatusBarProps {
  metadata: VideoMetadata | null;
  plan: BitratePlan | null;
  jobEvent: JobProgressEvent | null;
  transcribeEvent: TranscribeProgressEvent | null;
  onCancelRender: () => void;
  onOpenResultModal: () => void;
}

export function PremiereStatusBar({
  metadata,
  plan,
  jobEvent,
  transcribeEvent,
  onCancelRender,
  onOpenResultModal,
}: PremiereStatusBarProps) {
  const isRendering = jobEvent?.status === 'converting' || jobEvent?.status === 'queued';
  const isTranscribing = transcribeEvent?.status === 'transcribing';

  return (
    <footer className="flex h-[26px] shrink-0 select-none items-center justify-between gap-3 border-t border-[#2c2c2c] bg-[#1a1a1a] px-3 text-[11px] text-[#9e9e9e]">
      {/* Left: Sequence / Status Readout */}
      <div className="flex min-w-0 items-center gap-2.5 truncate">
        {isRendering && jobEvent ? (
          <div className="flex items-center gap-2 text-[#e0e0e0]">
            <Loader2 className="h-3 w-3 animate-spin text-[#4EA1FF]" />
            <span className="truncate">{jobEvent.message}</span>
            <div className="h-1.5 w-28 overflow-hidden rounded-sm bg-[#2e2e2e]">
              <div
                className="h-full bg-[#2680EB] transition-all duration-150"
                style={{ width: `${Math.min(100, Math.max(0, jobEvent.percent))}%` }}
              />
            </div>
            <span className="pr-timecode text-[10px] font-semibold">
              {jobEvent.percent.toFixed(1)}%
            </span>
            {jobEvent.speed && <span className="text-[10px] text-[#9e9e9e]">{jobEvent.speed}</span>}
            {jobEvent.etaSeconds !== null && (
              <span className="hidden text-[10px] text-[#9e9e9e] sm:inline">
                ETA {formatEta(jobEvent.etaSeconds)}
              </span>
            )}
            <button
              type="button"
              onClick={onCancelRender}
              className="inline-flex items-center gap-1 rounded-[2px] border border-rose-500/40 bg-rose-950/40 px-1.5 py-0.5 text-[10px] text-rose-300 hover:bg-rose-900/60"
            >
              <XOctagon className="h-2.5 w-2.5" /> Cancel
            </button>
          </div>
        ) : isTranscribing && transcribeEvent ? (
          <div className="flex items-center gap-2 text-emerald-300">
            <Loader2 className="h-3 w-3 animate-spin" />
            <span className="truncate">{transcribeEvent.message}</span>
            <span className="font-mono text-[10px]">{transcribeEvent.percent}%</span>
          </div>
        ) : jobEvent?.status === 'completed' ? (
          <button
            type="button"
            onClick={onOpenResultModal}
            className="flex items-center gap-1.5 text-emerald-400 hover:underline"
          >
            <CheckCircle2 className="h-3 w-3" />
            <span>
              Export Complete: {jobEvent.zipFileName ?? jobEvent.outputFileName} (
              {formatBytes(jobEvent.outputSizeBytes ?? 0)})
            </span>
            <span className="ml-1 inline-flex items-center gap-1 rounded-[2px] bg-emerald-600/25 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-300">
              <Download className="h-2.5 w-2.5" /> View / Download
            </span>
          </button>
        ) : jobEvent?.status === 'failed' ? (
          <span className="flex items-center gap-1.5 text-rose-400">
            <XCircle className="h-3 w-3" /> {jobEvent.message}
          </span>
        ) : metadata && plan ? (
          <span className="truncate">
            Ready · Sequence: <strong className="text-[#cccccc]">{metadata.originalName}</strong> ·{' '}
            <span className="font-mono">
              {metadata.displayWidth}×{metadata.displayHeight} →{' '}
              {plan.outputWidth > 0 ? `${plan.outputWidth}×${plan.outputHeight}` : 'Audio'}
            </span>{' '}
            · {plan.outputDuration.toFixed(1)}s
          </span>
        ) : (
          <span>Ready — Drop media into Project Bin or Program Monitor to start</span>
        )}
      </div>

      {/* Right: Technical Engine Summary */}
      <div className="hidden shrink-0 items-center gap-3 font-mono text-[10px] text-[#808080] md:flex">
        {plan?.videoBitrateKbps && <span>VBR {plan.videoBitrateKbps} kbps (2-Pass)</span>}
        {plan?.crf !== null && plan?.crf !== undefined && <span>CRF {plan.crf}</span>}
        {metadata && <span>{metadata.fps} fps</span>}
      </div>
    </footer>
  );
}
