import {
  Archive,
  CheckCircle2,
  Cpu,
  Download,
  FileText,
  Film,
  Image as ImageIcon,
  Music,
  RotateCcw,
  X,
} from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { exportFileUrl } from '../lib/api';
import { isAnimatedImageFormat, isAudioOnlyFormat } from '../lib/bitratePreview';
import { getFormatInfo } from '../lib/exportSettings';
import { formatBytes, formatTimecode } from '../lib/formatters';
import type { ExportFileInfo, ExportJobInfo } from '../types/video';

interface ExportResultModalProps {
  info: ExportJobInfo;
  sourceSizeBytes: number | null;
  onClose: () => void;
  onRetry: () => void;
}

const KIND_LABEL: Record<ExportFileInfo['kind'], string> = {
  main: 'Video',
  part: 'Part',
  zip: 'ZIP',
  captions: 'Captions',
  thumbnail: 'Thumbnail',
};

function FileKindIcon({ file, audio }: { file: ExportFileInfo; audio: boolean }) {
  if (file.kind === 'zip') return <Archive className="h-3.5 w-3.5 text-amber-300" />;
  if (file.kind === 'captions') return <FileText className="h-3.5 w-3.5 text-[#bdbdbd]" />;
  if (file.kind === 'thumbnail') return <ImageIcon className="h-3.5 w-3.5 text-[#bdbdbd]" />;
  if (audio) return <Music className="h-3.5 w-3.5 text-[#4EA1FF]" />;
  return <Film className="h-3.5 w-3.5 text-[#4EA1FF]" />;
}

/** Browsers cannot decode ProRes; HEVC only where the OS / GPU provides a decoder. */
function browserMayPlay(format: ExportJobInfo['format']): boolean {
  if (format === 'prores') return false;
  if (format === 'hevc') {
    const v = document.createElement('video');
    return v.canPlayType('video/mp4; codecs="hvc1"') !== '';
  }
  return true;
}

export function ExportResultModal({ info, sourceSizeBytes, onClose, onRetry }: ExportResultModalProps) {
  const [previewFailed, setPreviewFailed] = useState(false);
  const formatInfo = getFormatInfo(info.format);
  const audio = isAudioOnlyFormat(info.format);
  const animated = isAnimatedImageFormat(info.format);
  const parts = info.files.filter((f) => f.kind === 'part');
  const primary = info.files.find((f) => f.id === info.primaryFileId) ?? null;
  const previewFile = info.files.find((f) => f.kind === 'main') ?? parts[0] ?? null;
  const thumb = info.files.find((f) => f.kind === 'thumbnail') ?? null;
  const canPreview = previewFile !== null && browserMayPlay(info.format) && !previewFailed;
  const withinTarget = info.targetBytes !== null && info.totalBytes <= info.targetBytes;
  const savedPct =
    sourceSizeBytes && sourceSizeBytes > 0
      ? Math.round(((sourceSizeBytes - info.totalBytes) / sourceSizeBytes) * 100)
      : null;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const previewUrl = previewFile ? exportFileUrl(info.exportId, previewFile.id, true) : '';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-label="Export result"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-[4px] border border-[#3d3d3d] bg-[#1e1e1e] shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[#2f2f2f] bg-[#252525] px-3.5 py-2.5">
          <div className="flex min-w-0 items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
            <div className="min-w-0">
              <div className="truncate text-xs font-semibold text-emerald-300">{info.progress.message}</div>
              <div className="flex items-center gap-2 text-[10px] text-[#9a9a9a]">
                <span className="truncate">{primary?.name ?? info.label}</span>
                {info.encoderUsed && (
                  <span className="inline-flex shrink-0 items-center gap-0.5 rounded-[2px] bg-[#161616] px-1.5 py-0.5 font-mono text-[9px] text-[#bdbdbd]">
                    <Cpu className="h-2.5 w-2.5 text-[#4EA1FF]" /> {info.encoderUsed}
                  </span>
                )}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            title="Close (Esc)"
            className="rounded-[2px] p-1 text-[#9e9e9e] hover:bg-[#333] hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-3 overflow-y-auto p-3.5 text-[11px]">
          {/* Stats */}
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <Stat label="Source size" value={sourceSizeBytes ? formatBytes(sourceSizeBytes) : '—'} />
            <Stat
              label={parts.length > 0 ? `Total (${parts.length} parts)` : `${formatInfo.label} size`}
              value={formatBytes(info.totalBytes)}
              tone="green"
            />
            <Stat
              label={info.targetBytes !== null ? 'Target size' : 'Change'}
              value={
                info.targetBytes !== null ? (
                  <span className={withinTarget ? 'text-emerald-400' : 'text-amber-400'}>
                    {formatBytes(info.targetBytes)} {withinTarget ? '✓' : '!'}
                  </span>
                ) : savedPct === null ? (
                  '—'
                ) : savedPct >= 0 ? (
                  `−${savedPct}%`
                ) : (
                  `+${Math.abs(savedPct)}%`
                )
              }
            />
            <Stat
              label="Output"
              tone="blue"
              value={
                audio
                  ? formatTimecode(info.spec.duration)
                  : `${info.spec.width}×${info.spec.height}${info.spec.fps ? ` · ${info.spec.fps}fps` : ''}`
              }
            />
          </div>

          {info.settingsSummary.length > 0 && (
            <div className="flex flex-wrap gap-1">
              {info.settingsSummary.map((s) => (
                <span
                  key={s}
                  className="rounded-[2px] border border-[#2f2f2f] bg-[#141414] px-1.5 py-0.5 font-mono text-[9.5px] text-[#a9a9a9]"
                >
                  {s}
                </span>
              ))}
            </div>
          )}

          {/* Preview */}
          <div className="overflow-hidden rounded-[2px] border border-[#2d2d2d] bg-black p-1">
            {!previewFile ? null : canPreview ? (
              audio ? (
                <audio src={previewUrl} controls className="w-full" onError={() => setPreviewFailed(true)} />
              ) : animated ? (
                <img
                  src={previewUrl}
                  alt={previewFile.name}
                  className="mx-auto max-h-64 object-contain"
                  onError={() => setPreviewFailed(true)}
                />
              ) : (
                <video
                  src={previewUrl}
                  poster={thumb ? exportFileUrl(info.exportId, thumb.id, true) : undefined}
                  controls
                  playsInline
                  className="max-h-64 w-full"
                  onError={() => setPreviewFailed(true)}
                />
              )
            ) : (
              <div className="flex flex-col items-center gap-2 p-4 text-center text-[10.5px] text-[#9a9a9a]">
                {thumb && (
                  <img
                    src={exportFileUrl(info.exportId, thumb.id, true)}
                    alt="Thumbnail"
                    className="max-h-40 rounded-[2px] object-contain"
                  />
                )}
                <span>
                  This browser can’t preview {formatInfo.label} ({formatInfo.codec}). Download the file to play it
                  in a desktop player or NLE.
                </span>
              </div>
            )}
            {parts.length > 0 && canPreview && (
              <div className="px-1 pt-1 text-[9.5px] text-[#7a7a7a]">Previewing part 1 of {parts.length}</div>
            )}
          </div>

          {/* Files */}
          <div className="space-y-1 rounded-[2px] border border-[#2c2c2c] bg-[#151515] p-2">
            <div className="text-[9.5px] font-semibold uppercase tracking-wider text-[#7a7a7a]">Files</div>
            <ul className="max-h-44 space-y-1 overflow-y-auto">
              {info.files.map((f) => (
                <li
                  key={f.id}
                  className="flex items-center justify-between gap-2 rounded-[2px] bg-[#1f1f1f] px-2 py-1.5"
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <FileKindIcon file={f} audio={audio} />
                    <span className="shrink-0 rounded-[2px] bg-[#2680EB]/20 px-1.5 py-0.5 font-mono text-[9px] font-bold text-[#7ab8ff]">
                      {f.kind === 'part' ? `${KIND_LABEL.part} ${f.partIndex}` : KIND_LABEL[f.kind]}
                    </span>
                    <span className="truncate text-[#dcdcdc]" title={f.name}>
                      {f.name}
                    </span>
                    <span className="shrink-0 font-mono text-[10px] text-[#8c8c8c]">
                      {formatBytes(f.sizeBytes)}
                      {f.duration ? ` · ${f.duration.toFixed(1)}s` : ''}
                    </span>
                  </div>
                  <a
                    href={exportFileUrl(info.exportId, f.id)}
                    download={f.name}
                    className="inline-flex shrink-0 items-center gap-1 rounded-[2px] bg-[#2b2b2b] px-2 py-0.5 text-[10px] text-emerald-400 hover:bg-[#363636]"
                  >
                    <Download className="h-3 w-3" /> Save
                  </a>
                </li>
              ))}
            </ul>
          </div>

          <div className="flex flex-wrap justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onRetry}
              className="inline-flex items-center gap-1.5 rounded-[2px] border border-[#3d3d3d] bg-[#282828] px-3 py-1.5 text-xs text-[#d4d4d4] hover:bg-[#333]"
            >
              <RotateCcw className="h-3.5 w-3.5" /> Re-export
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-[2px] border border-[#3d3d3d] bg-[#282828] px-3 py-1.5 text-xs text-[#d4d4d4] hover:bg-[#333]"
            >
              Back to Timeline
            </button>
            {primary && (
              <a
                href={exportFileUrl(info.exportId, primary.id)}
                download={primary.name}
                className="inline-flex items-center gap-1.5 rounded-[2px] bg-emerald-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500"
              >
                {primary.kind === 'zip' ? <Archive className="h-3.5 w-3.5" /> : <Download className="h-3.5 w-3.5" />}
                {primary.kind === 'zip'
                  ? `Download All (${parts.length} parts · ZIP)`
                  : `Download ${formatInfo.label}`}
              </a>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function Stat({
  label,
  value,
  tone,
}: {
  label: string;
  value: ReactNode;
  tone?: 'green' | 'blue';
}) {
  return (
    <div className="rounded-[2px] border border-[#2c2c2c] bg-[#161616] p-2">
      <div className="text-[9px] text-[#808080]">{label}</div>
      <div
        className={`mt-0.5 truncate font-mono text-xs font-semibold ${
          tone === 'green' ? 'text-emerald-400' : tone === 'blue' ? 'text-[#4EA1FF]' : 'text-[#dcdcdc]'
        }`}
      >
        {value}
      </div>
    </div>
  );
}
