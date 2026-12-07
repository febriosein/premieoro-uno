import {
  AlertCircle,
  ClipboardPaste,
  Clock,
  Download,
  Film,
  Layers,
  UploadCloud,
} from 'lucide-react';
import { useRef, useState, type DragEvent } from 'react';
import { formatBytes } from '../lib/formatters';
import type { SessionJobSummary } from '../types/video';

interface DropZoneProps {
  isUploading: boolean;
  uploadPercent: number;
  error: string | null;
  sessionHistory: SessionJobSummary[];
  onFilesSelected: (files: File[]) => void;
  onSelectSessionJob?: (jobId: string) => void;
}

const SUPPORTED_FORMATS = ['MP4', 'MOV', 'MKV', 'AVI', 'WEBM', 'MP3', 'WAV', 'M4A', 'FLAC'];

export function DropZone({
  isUploading,
  uploadPercent,
  error,
  sessionHistory,
  onFilesSelected,
  onSelectSessionJob,
}: DropZoneProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const handleFiles = (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0 || isUploading) return;
    onFilesSelected(Array.from(fileList));
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    handleFiles(e.dataTransfer.files);
  };

  const completedHistory = sessionHistory.filter(
    (h) => h.latestEvent.status === 'completed'
  );

  return (
    <div className="mx-auto max-w-3xl space-y-4 p-6">
      <div
        onDragOver={(e) => {
          e.preventDefault();
          if (!isUploading) setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={handleDrop}
        onClick={() => !isUploading && inputRef.current?.click()}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if ((e.key === 'Enter' || e.key === ' ') && !isUploading) {
            e.preventDefault();
            inputRef.current?.click();
          }
        }}
        className={`flex cursor-pointer flex-col items-center justify-center rounded-[4px] border border-dashed px-6 py-14 text-center transition ${
          isDragging
            ? 'border-[#2680EB] bg-[#2680EB]/10'
            : 'border-[#3d3d3d] bg-[#1c1c1c] hover:border-[#2680EB]'
        } ${isUploading ? 'pointer-events-none opacity-90' : ''}`}
      >
        <input
          ref={inputRef}
          type="file"
          multiple
          accept="video/*,audio/*,.mkv,.avi,.flv,.wmv,.mov,.mp4,.webm,.m4v,.ts,.3gp,.mp3,.wav,.m4a,.aac,.ogg,.flac,.opus"
          className="hidden"
          onChange={(e) => handleFiles(e.target.files)}
        />

        <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-[4px] border border-[#3a3a3a] bg-[#252525] text-[#4EA1FF]">
          {isUploading ? (
            <Film className="h-7 w-7 animate-pulse" />
          ) : (
            <UploadCloud className="h-7 w-7" />
          )}
        </div>

        {isUploading ? (
          <div className="w-full max-w-sm space-y-2.5">
            <h2 className="text-sm font-semibold text-white">
              Importing & probing media ({uploadPercent}%)...
            </h2>
            <div className="h-2 w-full overflow-hidden rounded-[2px] bg-[#2d2d2d]">
              <div
                className="h-full bg-[#2680EB] transition-all duration-150"
                style={{ width: `${uploadPercent}%` }}
              />
            </div>
          </div>
        ) : (
          <>
            <h2 className="text-base font-semibold text-white">
              Import Media — Drop one or multiple video files
            </h2>
            <p className="mt-1.5 max-w-md text-xs text-[#9a9a9a]">
              Files open directly in the Premiere NLE Editing workspace with automatic filmstrip, waveform, scene cuts, and silence analysis.
            </p>

            <div className="mt-4 flex flex-wrap justify-center gap-2 text-[11px]">
              <span className="inline-flex items-center gap-1 rounded-[2px] border border-[#2680EB]/40 bg-[#2680EB]/15 px-2.5 py-1 text-[#7ab8ff]">
                <Layers className="h-3 w-3" /> Batch Multi-File Import
              </span>
              <span className="inline-flex items-center gap-1 rounded-[2px] border border-[#383838] bg-[#242424] px-2.5 py-1 text-[#cccccc]">
                <ClipboardPaste className="h-3 w-3" /> Paste with Ctrl+V
              </span>
            </div>

            <div className="mt-4 flex flex-wrap justify-center gap-1.5">
              {SUPPORTED_FORMATS.map((fmt) => (
                <span
                  key={fmt}
                  className="rounded-[2px] border border-[#333] bg-[#161616] px-2 py-0.5 font-mono text-[10px] text-[#8c8c8c]"
                >
                  {fmt}
                </span>
              ))}
            </div>
          </>
        )}
      </div>

      {error && (
        <div className="flex items-start gap-2 rounded-[3px] border border-rose-500/40 bg-rose-950/35 px-3 py-2 text-xs text-rose-200">
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-400" />
          <span>{error}</span>
        </div>
      )}

      {completedHistory.length > 0 && (
        <section className="rounded-[3px] border border-[#2f2f2f] bg-[#1c1c1c] p-3">
          <div className="mb-2 flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-[#8c8c8c]">
            <Clock className="h-3 w-3 text-[#4EA1FF]" /> Recent Session Exports
          </div>
          <div className="space-y-1.5">
            {completedHistory.map((item) => (
              <div
                key={item.jobId}
                className="flex flex-wrap items-center justify-between gap-2 rounded-[2px] border border-[#2d2d2d] bg-[#161616] px-3 py-2"
              >
                <div className="min-w-0">
                  <div className="truncate text-xs font-medium text-[#e0e0e0]">
                    {item.latestEvent.outputFileName ?? item.metadata.originalName}
                  </div>
                  <div className="font-mono text-[10px] text-[#808080]">
                    {item.latestEvent.outputSizeBytes
                      ? formatBytes(item.latestEvent.outputSizeBytes)
                      : '—'}
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  {onSelectSessionJob && (
                    <button
                      type="button"
                      onClick={() => onSelectSessionJob(item.jobId)}
                      className="rounded-[2px] border border-[#3a3a3a] bg-[#252525] px-2.5 py-1 text-[10px] text-[#dcdcdc] hover:border-[#2680EB]"
                    >
                      Open in Editor
                    </button>
                  )}
                  <a
                    href={
                      item.latestEvent.zipFileName
                        ? `/api/jobs/${encodeURIComponent(item.jobId)}/download?zip=1`
                        : `/api/jobs/${encodeURIComponent(item.jobId)}/download`
                    }
                    className="inline-flex items-center gap-1 rounded-[2px] bg-emerald-600 px-2.5 py-1 text-[10px] font-semibold text-white hover:bg-emerald-500"
                  >
                    <Download className="h-3 w-3" />
                    {item.latestEvent.zipFileName ? 'ZIP' : 'Download'}
                  </a>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
