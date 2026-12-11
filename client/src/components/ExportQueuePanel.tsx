import {
  Ban,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Cpu,
  Download,
  Eye,
  ListVideo,
  Loader2,
  RotateCcw,
  Trash2,
  WifiOff,
  XCircle,
  XOctagon,
} from 'lucide-react';
import { useState } from 'react';
import { exportFileUrl } from '../lib/api';
import { formatBytes, formatEta } from '../lib/formatters';
import type { ExportQueueState } from '../hooks/useExportQueue';
import type { ExportJobInfo } from '../types/video';

interface ExportQueuePanelProps {
  queue: ExportQueueState;
  onCancel: (exportId: string) => void;
  onRetry: (exportId: string) => void;
  onRemove: (exportId: string) => void;
  onClearFinished: () => void;
  onOpenResult: (exportId: string) => void;
}

function clock(ts: number): string {
  return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function elapsed(info: ExportJobInfo): string | null {
  if (!info.startedAt || !info.finishedAt) return null;
  const sec = Math.max(0, Math.round((info.finishedAt - info.startedAt) / 1000));
  return sec >= 60 ? `${Math.floor(sec / 60)}m ${sec % 60}s` : `${sec}s`;
}

function primaryFileName(info: ExportJobInfo): string | null {
  return info.files.find((f) => f.id === info.primaryFileId)?.name ?? null;
}

function StatusIcon({ status }: { status: ExportJobInfo['status'] }) {
  switch (status) {
    case 'rendering':
      return <Loader2 className="h-4 w-4 shrink-0 animate-spin text-[#4EA1FF]" />;
    case 'queued':
      return <Clock className="h-4 w-4 shrink-0 text-amber-400" />;
    case 'completed':
      return <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />;
    case 'failed':
      return <XCircle className="h-4 w-4 shrink-0 text-rose-400" />;
    default:
      return <Ban className="h-4 w-4 shrink-0 text-[#7a7a7a]" />;
  }
}

const ICON_BTN =
  'inline-flex items-center gap-1 rounded-[2px] border border-[#363636] bg-[#232323] px-1.5 py-0.5 text-[10px] text-[#cfcfcf] hover:border-[#4a4a4a] hover:text-white';

function ExportCard({
  info,
  onCancel,
  onRetry,
  onRemove,
  onOpenResult,
}: {
  info: ExportJobInfo;
  onCancel: () => void;
  onRetry: () => void;
  onRemove: () => void;
  onOpenResult: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const p = info.progress;
  const fileName = primaryFileName(info);
  const active = info.status === 'rendering' || info.status === 'queued';

  return (
    <li
      className={`rounded-[3px] border p-2 ${
        info.status === 'rendering'
          ? 'border-[#2680EB]/55 bg-[#16202c]'
          : info.status === 'failed'
          ? 'border-rose-500/35 bg-rose-950/20'
          : 'border-[#2e2e2e] bg-[#1a1a1a]'
      }`}
    >
      <div className="flex items-start gap-2">
        <StatusIcon status={info.status} />
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-2">
            <span className="truncate text-[11px] font-semibold text-[#e6e6e6]" title={info.label}>
              {info.label}
            </span>
            <span className="shrink-0 font-mono text-[9.5px] text-[#6f6f6f]">{clock(info.createdAt)}</span>
          </div>
          <div className="truncate text-[10px] text-[#8c8c8c]" title={fileName ?? info.sourceName}>
            {fileName ?? `from ${info.sourceName}`}
          </div>
        </div>
      </div>

      {info.status === 'rendering' && (
        <div className="mt-1.5 space-y-1">
          <div className="h-1.5 w-full overflow-hidden rounded-[2px] bg-[#0f0f0f]">
            <div
              className="h-full bg-[#2680EB] transition-all duration-150"
              style={{ width: `${Math.min(100, Math.max(0, p.percent))}%` }}
            />
          </div>
          <div className="flex items-center justify-between gap-2 text-[9.5px] text-[#9a9a9a]">
            <span className="truncate" title={p.message}>
              {p.message}
            </span>
            <span className="pr-timecode shrink-0 font-semibold">{p.percent.toFixed(1)}%</span>
          </div>
          <div className="flex flex-wrap items-center gap-x-2 text-[9.5px] text-[#7d7d7d]">
            {p.totalPasses > 1 && (
              <span>
                {p.message.startsWith('Part') ? 'Part' : 'Pass'} {p.pass}/{p.totalPasses}
              </span>
            )}
            {p.encoderUsed && (
              <span className="inline-flex items-center gap-0.5 font-mono">
                <Cpu className="h-2.5 w-2.5" /> {p.encoderUsed}
              </span>
            )}
            {p.speed && <span className="font-mono">{p.speed}</span>}
            {p.etaSeconds !== null && <span>ETA {formatEta(p.etaSeconds)}</span>}
          </div>
        </div>
      )}

      {info.status === 'queued' && (
        <div className="mt-1 text-[10px] text-amber-200/90">
          Waiting{info.queuePosition ? ` · #${info.queuePosition} in queue` : ''}
        </div>
      )}

      {info.status === 'completed' && (
        <div className="mt-1 flex flex-wrap items-center gap-x-2 text-[10px] text-[#9a9a9a]">
          <span className="font-mono text-emerald-400">{formatBytes(info.totalBytes)}</span>
          {info.targetBytes !== null && (
            <span className={info.totalBytes <= info.targetBytes ? 'text-emerald-400' : 'text-amber-300'}>
              ≤ {formatBytes(info.targetBytes)} {info.totalBytes <= info.targetBytes ? '✓' : '!'}
            </span>
          )}
          {info.files.filter((f) => f.kind === 'part').length > 0 && (
            <span>{info.files.filter((f) => f.kind === 'part').length} parts + ZIP</span>
          )}
          {info.encoderUsed && <span className="font-mono">{info.encoderUsed}</span>}
          {elapsed(info) && <span>in {elapsed(info)}</span>}
        </div>
      )}

      {(info.status === 'failed' || info.status === 'cancelled') && (
        <div className={`mt-1 text-[10px] ${info.status === 'failed' ? 'text-rose-300' : 'text-[#8c8c8c]'}`}>
          {info.status === 'failed' ? info.error ?? p.message : 'Cancelled'}
        </div>
      )}

      {info.settingsSummary.length > 0 && (
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          aria-expanded={expanded}
          className="mt-1 flex items-center gap-0.5 text-[9.5px] text-[#7a7a7a] hover:text-[#bdbdbd]"
        >
          {expanded ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
          Settings
        </button>
      )}
      {expanded && (
        <div className="mt-1 flex flex-wrap gap-1">
          {info.settingsSummary.map((s) => (
            <span
              key={s}
              className="rounded-[2px] border border-[#2f2f2f] bg-[#141414] px-1.5 py-0.5 font-mono text-[9px] text-[#a9a9a9]"
            >
              {s}
            </span>
          ))}
        </div>
      )}

      <div className="mt-1.5 flex flex-wrap justify-end gap-1">
        {active && (
          <button type="button" onClick={onCancel} className={`${ICON_BTN} border-rose-500/40 text-rose-300`}>
            <XOctagon className="h-3 w-3" /> {info.status === 'queued' ? 'Remove from queue' : 'Cancel'}
          </button>
        )}
        {info.status === 'completed' && info.primaryFileId && (
          <>
            <button type="button" onClick={onOpenResult} className={ICON_BTN}>
              <Eye className="h-3 w-3 text-[#4EA1FF]" /> Preview
            </button>
            <a
              href={exportFileUrl(info.exportId, info.primaryFileId)}
              download={fileName ?? undefined}
              className={`${ICON_BTN} border-emerald-600/50 text-emerald-300`}
            >
              <Download className="h-3 w-3" /> Download
            </a>
          </>
        )}
        {!active && (
          <button type="button" onClick={onRetry} className={ICON_BTN} title="Render again with the same settings">
            <RotateCcw className="h-3 w-3" /> {info.status === 'completed' ? 'Re-export' : 'Retry'}
          </button>
        )}
        {!active && (
          <button type="button" onClick={onRemove} className={ICON_BTN} title="Remove from list and delete files">
            <Trash2 className="h-3 w-3" />
          </button>
        )}
      </div>
    </li>
  );
}

/**
 * Media Encoder style queue: every render keeps its own files, so several exports
 * (different formats / settings) can wait, render and be downloaded independently.
 */
export function ExportQueuePanel({
  queue,
  onCancel,
  onRetry,
  onRemove,
  onClearFinished,
  onOpenResult,
}: ExportQueuePanelProps) {
  const finishedCount = queue.exports.length - queue.activeCount;

  return (
    <div className="space-y-2 p-2.5 text-[11px]">
      <div className="flex items-center justify-between gap-2">
        <div>
          <div className="text-[10px] font-semibold uppercase tracking-wider text-[#8c8c8c]">Export Queue</div>
          <div className="text-[10px] text-[#727272]">
            {queue.rendering.length} rendering · {queue.queued.length} waiting · {finishedCount} finished
          </div>
        </div>
        <button
          type="button"
          disabled={finishedCount === 0}
          onClick={onClearFinished}
          className="rounded-[2px] border border-[#363636] bg-[#232323] px-2 py-1 text-[10px] text-[#cfcfcf] hover:border-[#4a4a4a] disabled:opacity-35"
        >
          Clear finished
        </button>
      </div>

      {!queue.connected && (
        <div className="flex items-center gap-1.5 rounded-[2px] border border-amber-500/35 bg-amber-950/25 px-2 py-1 text-[10px] text-amber-200">
          <WifiOff className="h-3 w-3" /> Reconnecting to the export server…
        </div>
      )}

      {queue.exports.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-[3px] border border-dashed border-[#333] p-5 text-center text-[10.5px] text-[#7a7a7a]">
          <ListVideo className="h-6 w-6 text-[#4a4a4a]" />
          <div>No exports yet.</div>
          <div>
            Configure the Export tab and press <span className="font-semibold text-[#bdbdbd]">Export</span>{' '}
            (Ctrl+M). Queue several formats at once — each render keeps its own files.
          </div>
        </div>
      ) : (
        <ul className="space-y-1.5">
          {queue.exports.map((e) => (
            <ExportCard
              key={e.exportId}
              info={e}
              onCancel={() => onCancel(e.exportId)}
              onRetry={() => onRetry(e.exportId)}
              onRemove={() => onRemove(e.exportId)}
              onOpenResult={() => onOpenResult(e.exportId)}
            />
          ))}
        </ul>
      )}

      <div className="text-[9.5px] text-[#666]">Finished exports are kept for 2 hours.</div>
    </div>
  );
}
