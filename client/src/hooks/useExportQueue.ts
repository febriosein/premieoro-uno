import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { fetchExports, subscribeToExports } from '../lib/api';
import type { ExportJobInfo, ExportStatus } from '../types/video';

const ACTIVE: ReadonlySet<ExportStatus> = new Set(['queued', 'rendering']);

function rank(e: ExportJobInfo): number {
  if (e.status === 'rendering') return 0;
  if (e.status === 'queued') return 1;
  return 2;
}

/** Rendering first, then the waiting queue in order, then history (newest first). */
function compareExports(a: ExportJobInfo, b: ExportJobInfo): number {
  const r = rank(a) - rank(b);
  if (r !== 0) return r;
  if (a.status === 'queued') {
    return (a.queuePosition ?? Number.MAX_SAFE_INTEGER) - (b.queuePosition ?? Number.MAX_SAFE_INTEGER) ||
      a.createdAt - b.createdAt;
  }
  if (a.status === 'rendering') return (a.startedAt ?? 0) - (b.startedAt ?? 0);
  return (b.finishedAt ?? b.createdAt) - (a.finishedAt ?? a.createdAt);
}

export interface ExportQueueState {
  exports: ExportJobInfo[];
  rendering: ExportJobInfo[];
  queued: ExportJobInfo[];
  /** queued + rendering */
  activeCount: number;
  latestFinished: ExportJobInfo | null;
  connected: boolean;
  refresh: () => Promise<void>;
}

/**
 * Live view of the server export queue (SSE). `onFinished` fires once per export when it
 * leaves queued/rendering; `queueIdle` is true when nothing else is waiting or rendering.
 */
export function useExportQueue(
  onFinished?: (info: ExportJobInfo, queueIdle: boolean) => void
): ExportQueueState {
  const [items, setItems] = useState<ExportJobInfo[]>([]);
  const [connected, setConnected] = useState(true);
  const statusRef = useRef<Map<string, ExportStatus>>(new Map());
  const onFinishedRef = useRef(onFinished);

  useEffect(() => {
    onFinishedRef.current = onFinished;
  }, [onFinished]);

  const applySnapshot = useCallback((list: ExportJobInfo[]) => {
    const finished: ExportJobInfo[] = [];
    const nextStatus = new Map<string, ExportStatus>();
    for (const e of list) {
      const prev = statusRef.current.get(e.exportId);
      if (prev && ACTIVE.has(prev) && !ACTIVE.has(e.status)) finished.push(e);
      nextStatus.set(e.exportId, e.status);
    }
    statusRef.current = nextStatus;
    setItems(list);
    const idle = !list.some((e) => ACTIVE.has(e.status));
    for (const e of finished) onFinishedRef.current?.(e, idle);
  }, []);

  useEffect(() => {
    return subscribeToExports((msg) => {
      if (msg.type === 'snapshot') {
        applySnapshot(msg.exports);
        return;
      }
      if (msg.type === 'removed') {
        statusRef.current.delete(msg.exportId);
        setItems((prev) => prev.filter((e) => e.exportId !== msg.exportId));
        return;
      }
      const info = msg.export;
      const prevStatus = statusRef.current.get(info.exportId);
      statusRef.current.set(info.exportId, info.status);
      setItems((prev) => {
        const idx = prev.findIndex((e) => e.exportId === info.exportId);
        if (idx === -1) return [info, ...prev];
        const next = prev.slice();
        next[idx] = info;
        return next;
      });
      if (prevStatus && ACTIVE.has(prevStatus) && !ACTIVE.has(info.status)) {
        const idle = ![...statusRef.current.values()].some((s) => ACTIVE.has(s));
        onFinishedRef.current?.(info, idle);
      }
    }, setConnected);
  }, [applySnapshot]);

  const refresh = useCallback(async () => {
    applySnapshot(await fetchExports());
  }, [applySnapshot]);

  return useMemo(() => {
    const exports = [...items].sort(compareExports);
    const rendering = exports.filter((e) => e.status === 'rendering');
    const queued = exports.filter((e) => e.status === 'queued');
    const latestFinished =
      exports
        .filter((e) => e.finishedAt !== null && e.status !== 'cancelled')
        .sort((a, b) => (b.finishedAt ?? 0) - (a.finishedAt ?? 0))[0] ?? null;
    return {
      exports,
      rendering,
      queued,
      activeCount: rendering.length + queued.length,
      latestFinished,
      connected,
      refresh,
    };
  }, [items, connected, refresh]);
}
