import {
  Archive,
  CheckCircle2,
  Clock,
  Download,
  Film,
  GripVertical,
  Loader2,
  Music,
  PlayCircle,
  Plus,
  PlusSquare,
  X,
  XCircle,
} from 'lucide-react';
import { formatBytes, formatTimecode } from '../../lib/formatters';
import type { BatchItem, SessionJobSummary } from '../../types/video';

interface ProjectBinPanelProps {
  items: BatchItem[];
  activeJobId: string | null;
  sessionHistory: SessionJobSummary[];
  isBusy: boolean;
  onTriggerImport: () => void;
  onFilesDropped: (files: File[]) => void;
  onSelectJob: (jobId: string) => void;
  onInsertIntoTimeline: (jobId: string) => void;
  onRemoveJob: (jobId: string) => void;
  onConvertAllBatch: () => void;
  onOpenSessionJob: (jobId: string) => void;
}

export function ProjectBinPanel({
  items,
  activeJobId,
  sessionHistory,
  isBusy,
  onTriggerImport,
  onFilesDropped,
  onSelectJob,
  onInsertIntoTimeline,
  onRemoveJob,
  onConvertAllBatch,
  onOpenSessionJob,
}: ProjectBinPanelProps) {
  const completedIds = items
    .filter((i) => i.event?.status === 'completed')
    .map((i) => i.metadata.jobId);

  const extraHistory = sessionHistory.filter(
    (h) =>
      h.latestEvent.status === 'completed' &&
      !items.some((i) => i.metadata.jobId === h.jobId)
  );

  return (
    <div
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        if (e.dataTransfer.types.includes('application/x-mp4studio-job')) return;
        e.preventDefault();
        const files = Array.from(e.dataTransfer.files);
        if (files.length > 0) onFilesDropped(files);
      }}
      className="flex flex-1 flex-col overflow-hidden text-[11px]"
    >
      {/* Bin Actions Toolbar */}
      <div className="flex flex-wrap items-center gap-1.5 border-b border-[#2b2b2b] bg-[#222222] p-2">
        <button
          type="button"
          onClick={onTriggerImport}
          className="inline-flex items-center gap-1 rounded-[2px] bg-[#2680EB] px-2 py-1 text-[10px] font-semibold text-white hover:bg-[#318bf5]"
        >
          <Plus className="h-3 w-3" /> Import Media
        </button>

        {items.length > 1 && (
          <button
            type="button"
            disabled={isBusy}
            onClick={onConvertAllBatch}
            className="inline-flex items-center gap-1 rounded-[2px] border border-[#3d3d3d] bg-[#2d2d2d] px-2 py-1 text-[10px] font-medium text-[#e0e0e0] hover:border-[#2680EB] disabled:opacity-40"
          >
            <PlayCircle className="h-3 w-3 text-[#4EA1FF]" /> Batch All ({items.length})
          </button>
        )}

        {completedIds.length > 1 && (
          <a
            href={`/api/jobs/batch-download?ids=${encodeURIComponent(completedIds.join(','))}`}
            download="mp4studio_batch.zip"
            className="inline-flex items-center gap-1 rounded-[2px] bg-emerald-600 px-2 py-1 text-[10px] font-semibold text-white hover:bg-emerald-500"
          >
            <Archive className="h-3 w-3" /> ZIP ({completedIds.length})
          </a>
        )}
      </div>

      {/* Drag Hint */}
      {items.length > 0 && (
        <div className="border-b border-[#262626] bg-[#1a1a1a] px-2.5 py-1 text-[9px] text-[#7c7c7c]">
          Drag any video or audio clip onto <span className="text-[#4EA1FF]">V1/V2/A1/A2</span> on the Timeline, or click <span className="text-[#cccccc]">+</span> to insert at playhead.
        </div>
      )}

      {/* Media Items List */}
      <div className="flex-1 space-y-1 overflow-y-auto p-2">
        {items.length === 0 ? (
          <div
            onClick={onTriggerImport}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => e.key === 'Enter' && onTriggerImport()}
            className="flex h-36 cursor-pointer flex-col items-center justify-center rounded-[3px] border border-dashed border-[#383838] bg-[#171717] p-4 text-center text-[#808080] transition hover:border-[#2680EB] hover:text-[#cccccc]"
          >
            <Film className="mb-2 h-6 w-6 opacity-50" />
            <div className="font-medium">Import video or audio media</div>
            <div className="mt-0.5 text-[10px] text-[#666]">
              MP4, MOV, MKV, MP3, WAV, M4A · Drag & drop or Ctrl+I
            </div>
          </div>
        ) : (
          items.map(({ metadata, event }) => {
            const active = metadata.jobId === activeJobId;
            const st = event?.status ?? 'uploaded';
            const isAudio = metadata.mediaType === 'audio';

            return (
              <div
                key={metadata.jobId}
                draggable
                onDragStart={(e) => {
                  e.dataTransfer.setData('application/x-mp4studio-job', metadata.jobId);
                  e.dataTransfer.effectAllowed = 'copy';
                }}
                onClick={() => onSelectJob(metadata.jobId)}
                title="Drag onto Timeline track (V1/V2/A1/A2) or click to inspect"
                className={`group flex cursor-grab items-center justify-between gap-1.5 rounded-[2px] border px-1.5 py-1.5 transition active:cursor-grabbing ${
                  active
                    ? 'border-[#2680EB] bg-[#2680EB]/20 text-white'
                    : 'border-[#2c2c2c] bg-[#181818] text-[#cccccc] hover:border-[#3e3e3e] hover:bg-[#222222]'
                }`}
              >
                <div className="flex min-w-0 flex-1 items-center gap-1.5">
                  <GripVertical className="h-3 w-3 shrink-0 text-[#555555] group-hover:text-[#999999]" />

                  <div
                    className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-[2px] ${
                      isAudio
                        ? 'bg-[#184a40] text-teal-300'
                        : 'bg-[#253e68] text-[#8ec5ff]'
                    }`}
                  >
                    {st === 'converting' ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : st === 'queued' ? (
                      <Clock className="h-3.5 w-3.5 text-amber-400" />
                    ) : st === 'completed' ? (
                      <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                    ) : st === 'failed' ? (
                      <XCircle className="h-3.5 w-3.5 text-rose-400" />
                    ) : isAudio ? (
                      <Music className="h-3.5 w-3.5" />
                    ) : (
                      <Film className="h-3.5 w-3.5" />
                    )}
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1">
                      <span className="truncate font-medium">{metadata.originalName}</span>
                      {isAudio && (
                        <span className="shrink-0 rounded-[2px] bg-teal-500/20 px-1 text-[8px] font-semibold text-teal-300">
                          AUDIO
                        </span>
                      )}
                    </div>
                    <div className="font-mono text-[10px] text-[#8a8a8a]">
                      {st === 'converting'
                        ? `Rendering ${Math.round(event?.percent ?? 0)}%`
                        : st === 'completed' && event?.outputSizeBytes
                        ? `Done · ${formatBytes(event.outputSizeBytes)}`
                        : isAudio
                        ? `Audio · ${formatTimecode(metadata.duration)} · ${formatBytes(metadata.fileSizeBytes)}`
                        : `${metadata.displayWidth}×${metadata.displayHeight} · ${formatTimecode(
                            metadata.duration
                          )} · ${formatBytes(metadata.fileSizeBytes)}`}
                    </div>
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-0.5">
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={(e) => {
                      e.stopPropagation();
                      onInsertIntoTimeline(metadata.jobId);
                    }}
                    title={
                      isAudio
                        ? 'Insert Audio onto Timeline (A2/A1 at playhead)'
                        : 'Insert Clip onto Timeline at Playhead'
                    }
                    className="rounded p-1 text-[#8c8c8c] hover:bg-[#2680EB] hover:text-white disabled:opacity-25"
                  >
                    <PlusSquare className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={st === 'converting'}
                    onClick={(e) => {
                      e.stopPropagation();
                      onRemoveJob(metadata.jobId);
                    }}
                    title="Remove from Project"
                    className="rounded p-1 text-[#707070] hover:bg-[#333] hover:text-rose-400 disabled:opacity-25"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              </div>
            );
          })
        )}

        {/* Session History Section */}
        {extraHistory.length > 0 && (
          <div className="mt-3 border-t border-[#2b2b2b] pt-2">
            <div className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-[#787878]">
              Session Exports ({extraHistory.length})
            </div>
            <div className="space-y-1">
              {extraHistory.map((h) => (
                <div
                  key={h.jobId}
                  className="flex items-center justify-between gap-1.5 rounded-[2px] border border-[#2a2a2a] bg-[#161616] px-2 py-1.5"
                >
                  <button
                    type="button"
                    onClick={() => onOpenSessionJob(h.jobId)}
                    className="min-w-0 flex-1 truncate text-left text-[10px] text-[#bdbdbd] hover:text-white"
                  >
                    {h.latestEvent.outputFileName ?? h.metadata.originalName}
                  </button>
                  <a
                    href={
                      h.latestEvent.zipFileName
                        ? `/api/jobs/${encodeURIComponent(h.jobId)}/download?zip=1`
                        : `/api/jobs/${encodeURIComponent(h.jobId)}/download`
                    }
                    className="rounded-[2px] bg-emerald-700/80 p-1 text-white hover:bg-emerald-600"
                    title="Download"
                  >
                    <Download className="h-3 w-3" />
                  </a>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
