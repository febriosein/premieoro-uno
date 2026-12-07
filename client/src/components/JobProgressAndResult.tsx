import {
  Archive,
  CheckCircle2,
  Clock,
  Cpu,
  Download,
  Loader2,
  X,
  XOctagon,
} from 'lucide-react';
import { isAnimatedImageFormat, isAudioOnlyFormat } from '../lib/bitratePreview';
import { formatBytes, formatEta, formatTimecode } from '../lib/formatters';
import type { JobProgressEvent } from '../types/video';

interface JobProgressAndResultProps {
  jobEvent: JobProgressEvent | null;
  originalSizeBytes: number;
  targetSizeBytes: number | null;
  asModal?: boolean;
  onCancel: () => void;
  onResetResult: () => void;
}

export function JobProgressAndResult({
  jobEvent,
  originalSizeBytes,
  targetSizeBytes,
  asModal = false,
  onCancel,
  onResetResult,
}: JobProgressAndResultProps) {
  if (!jobEvent || jobEvent.status === 'uploaded') {
    return null;
  }

  const wrap = (content: React.ReactNode) =>
    asModal ? (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-[2px]">
        <div className="w-full max-w-2xl overflow-hidden rounded-[4px] border border-[#3d3d3d] bg-[#1e1e1e] shadow-2xl">
          {content}
        </div>
      </div>
    ) : (
      <div className="overflow-hidden rounded-[3px] border border-[#333] bg-[#1a1a1a]">
        {content}
      </div>
    );

  if (jobEvent.status === 'queued') {
    return wrap(
      <div className="flex items-center justify-between gap-3 p-4">
        <div className="flex items-center gap-2.5">
          <Clock className="h-4 w-4 animate-pulse text-amber-400" />
          <div>
            <div className="text-xs font-semibold text-amber-200">{jobEvent.message}</div>
            <div className="text-[10px] text-[#8c8c8c]">Waiting in Media Encoder queue...</div>
          </div>
        </div>
        <button
          type="button"
          onClick={onCancel}
          className="inline-flex items-center gap-1 rounded-[2px] border border-rose-500/40 bg-rose-950/40 px-2.5 py-1 text-[10px] text-rose-300 hover:bg-rose-900/50"
        >
          <XOctagon className="h-3 w-3" /> Cancel
        </button>
      </div>
    );
  }

  if (jobEvent.status === 'converting') {
    return wrap(
      <div className="space-y-3 p-4">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Loader2 className="h-4 w-4 animate-spin text-[#4EA1FF]" />
            <div>
              <div className="text-xs font-semibold text-white">{jobEvent.message}</div>
              <div className="text-[10px] text-[#9a9a9a]">
                {jobEvent.totalPasses > 1
                  ? `Pass ${jobEvent.pass}/${jobEvent.totalPasses}`
                  : 'Single-pass encode'}
                {jobEvent.encoderUsed ? ` · ${jobEvent.encoderUsed}` : ''}
                {jobEvent.speed ? ` · ${jobEvent.speed}` : ''}
                {jobEvent.etaSeconds !== null ? ` · ETA ${formatEta(jobEvent.etaSeconds)}` : ''}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onCancel}
            className="inline-flex items-center gap-1 rounded-[2px] border border-rose-500/40 bg-rose-950/40 px-2.5 py-1 text-[10px] text-rose-300"
          >
            <XOctagon className="h-3 w-3" /> Cancel
          </button>
        </div>

        <div className="h-2 w-full overflow-hidden rounded-[2px] bg-[#121212]">
          <div
            className="h-full bg-[#2680EB] transition-all duration-150"
            style={{ width: `${Math.min(100, Math.max(0, jobEvent.percent))}%` }}
          />
        </div>
        <div className="flex justify-end pr-timecode text-[11px] font-semibold">
          {jobEvent.percent.toFixed(1)}%
        </div>
      </div>
    );
  }

  if (jobEvent.status === 'failed' || jobEvent.status === 'cancelled') {
    return wrap(
      <div className="flex items-center justify-between gap-3 bg-rose-950/30 p-4 text-xs text-rose-200">
        <div>
          <div className="font-semibold">
            {jobEvent.status === 'cancelled' ? 'Export Cancelled' : 'Export Failed'}
          </div>
          <div className="mt-0.5 text-[11px] text-rose-300/90">{jobEvent.message}</div>
        </div>
        <button
          type="button"
          onClick={onResetResult}
          className="rounded-[2px] border border-rose-500/40 px-2.5 py-1 text-[10px] hover:bg-rose-900/50"
        >
          Dismiss
        </button>
      </div>
    );
  }

  // Completed
  const outputSize = jobEvent.outputSizeBytes ?? 0;
  const savedPct =
    originalSizeBytes > 0
      ? Math.round(((originalSizeBytes - outputSize) / originalSizeBytes) * 100)
      : 0;
  const withinTarget = targetSizeBytes !== null && outputSize <= targetSizeBytes;
  const format = jobEvent.format ?? 'mp4';
  const audioOnly = isAudioOnlyFormat(format);
  const animatedImg = isAnimatedImageFormat(format);
  const hasSplitParts = Boolean(jobEvent.outputParts && jobEvent.outputParts.length > 0);

  return wrap(
    <div>
      <div className="flex items-center justify-between border-b border-[#2f2f2f] bg-[#252525] px-3.5 py-2.5">
        <div className="flex items-center gap-2">
          <CheckCircle2 className="h-4 w-4 text-emerald-400" />
          <div>
            <div className="text-xs font-semibold text-emerald-300">{jobEvent.message}</div>
            <div className="flex items-center gap-2 text-[10px] text-[#9a9a9a]">
              <span>{jobEvent.zipFileName ?? jobEvent.outputFileName}</span>
              {jobEvent.encoderUsed && (
                <span className="inline-flex items-center gap-0.5 rounded-[2px] bg-[#161616] px-1.5 py-0.5 font-mono text-[9px] text-[#bdbdbd]">
                  <Cpu className="h-2.5 w-2.5 text-[#4EA1FF]" /> {jobEvent.encoderUsed}
                </span>
              )}
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={onResetResult}
          title="Close"
          className="rounded-[2px] p-1 text-[#9e9e9e] hover:bg-[#333] hover:text-white"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="space-y-3 p-3.5 text-[11px]">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <div className="rounded-[2px] border border-[#2c2c2c] bg-[#161616] p-2">
            <div className="text-[9px] text-[#808080]">Source Size</div>
            <div className="mt-0.5 font-mono text-xs font-semibold text-[#dcdcdc]">
              {formatBytes(originalSizeBytes)}
            </div>
          </div>
          <div className="rounded-[2px] border border-[#2c2c2c] bg-[#161616] p-2">
            <div className="text-[9px] text-[#808080]">
              {hasSplitParts ? 'Total Export' : `${format.toUpperCase()} Size`}
            </div>
            <div className="mt-0.5 font-mono text-xs font-semibold text-emerald-400">
              {formatBytes(outputSize)}
            </div>
          </div>
          <div className="rounded-[2px] border border-[#2c2c2c] bg-[#161616] p-2">
            <div className="text-[9px] text-[#808080]">
              {targetSizeBytes && !hasSplitParts ? 'Target Size' : 'Savings'}
            </div>
            <div className="mt-0.5 font-mono text-xs font-semibold text-[#dcdcdc]">
              {targetSizeBytes && !hasSplitParts ? (
                <span className={withinTarget ? 'text-emerald-400' : 'text-amber-400'}>
                  {formatBytes(targetSizeBytes)} {withinTarget ? '✓' : ''}
                </span>
              ) : (
                `${savedPct >= 0 ? `-${savedPct}%` : `+${Math.abs(savedPct)}%`}`
              )}
            </div>
          </div>
          <div className="rounded-[2px] border border-[#2c2c2c] bg-[#161616] p-2">
            <div className="text-[9px] text-[#808080]">Output Spec</div>
            <div className="mt-0.5 font-mono text-xs font-semibold text-[#4EA1FF]">
              {audioOnly
                ? formatTimecode(jobEvent.outputDuration ?? 0)
                : `${jobEvent.outputWidth}×${jobEvent.outputHeight} · ${formatTimecode(
                    jobEvent.outputDuration ?? 0
                  )}`}
            </div>
          </div>
        </div>

        {hasSplitParts && jobEvent.outputParts && (
          <div className="max-h-40 space-y-1 overflow-y-auto rounded-[2px] border border-[#2c2c2c] bg-[#151515] p-2">
            {jobEvent.outputParts.map((part) => (
              <div
                key={part.index}
                className="flex items-center justify-between gap-2 rounded-[2px] bg-[#1f1f1f] px-2.5 py-1.5 text-[11px]"
              >
                <div className="flex items-center gap-2 truncate">
                  <span className="rounded-[2px] bg-[#2680EB]/25 px-1.5 py-0.5 font-mono text-[9px] font-bold text-[#7ab8ff]">
                    Part {part.index}
                  </span>
                  <span className="truncate text-[#dcdcdc]">{part.fileName}</span>
                  <span className="font-mono text-[10px] text-[#8c8c8c]">
                    {formatBytes(part.sizeBytes)} · {part.duration.toFixed(1)}s
                  </span>
                </div>
                <a
                  href={`/api/jobs/${encodeURIComponent(jobEvent.jobId)}/download?part=${part.index}`}
                  download={part.fileName}
                  className="inline-flex shrink-0 items-center gap-1 rounded-[2px] bg-[#2b2b2b] px-2 py-0.5 text-[10px] text-emerald-400 hover:bg-[#363636]"
                >
                  <Download className="h-3 w-3" /> Save
                </a>
              </div>
            ))}
          </div>
        )}

        <div className="overflow-hidden rounded-[2px] border border-[#2d2d2d] bg-black p-1">
          {audioOnly ? (
            <audio
              src={`/api/jobs/${encodeURIComponent(jobEvent.jobId)}/output-preview?t=${outputSize}`}
              controls
              className="w-full"
            />
          ) : animatedImg ? (
            <img
              src={`/api/jobs/${encodeURIComponent(jobEvent.jobId)}/output-preview?t=${outputSize}`}
              alt={jobEvent.outputFileName ?? 'Output preview'}
              className="mx-auto max-h-64 object-contain"
            />
          ) : (
            <video
              src={`/api/jobs/${encodeURIComponent(jobEvent.jobId)}/output-preview?t=${outputSize}`}
              controls
              playsInline
              className="max-h-64 w-full"
            />
          )}
        </div>

        <div className="flex justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={onResetResult}
            className="rounded-[2px] border border-[#3d3d3d] bg-[#282828] px-3 py-1.5 text-xs text-[#d4d4d4] hover:bg-[#333]"
          >
            Back to Timeline
          </button>
          {jobEvent.zipFileName ? (
            <a
              href={`/api/jobs/${encodeURIComponent(jobEvent.jobId)}/download?zip=1`}
              download={jobEvent.zipFileName}
              className="inline-flex items-center gap-1.5 rounded-[2px] bg-emerald-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500"
            >
              <Archive className="h-3.5 w-3.5" />
              Download All ({jobEvent.outputParts?.length} Parts · ZIP)
            </a>
          ) : (
            <a
              href={`/api/jobs/${encodeURIComponent(jobEvent.jobId)}/download`}
              download={jobEvent.outputFileName}
              className="inline-flex items-center gap-1.5 rounded-[2px] bg-emerald-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500"
            >
              <Download className="h-3.5 w-3.5" />
              Download {format.toUpperCase()}
            </a>
          )}
        </div>
      </div>
    </div>
  );
}
