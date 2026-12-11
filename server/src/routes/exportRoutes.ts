import express, { type NextFunction, type Request, type Response } from 'express';
import { exportManager, type ExportContext } from '../services/exportManager.js';
import { jobManager } from '../services/jobManager.js';
import type { ExportJobInfo, SequenceExportPayload } from '../types.js';
import { streamMediaWithRanges } from '../utils/mediaStream.js';

/**
 * Resolves the server-side media + analysis context needed to render a sequence payload.
 */
export function buildExportContext(payload: SequenceExportPayload): ExportContext | null {
  const primary = jobManager.getJob(payload.primaryJobId);
  if (!primary) return null;
  return {
    primaryMeta: primary.metadata,
    analysis: primary.analysis,
    fallbackCues: primary.subtitleCues,
    mediaMap: jobManager.collectSequenceMediaMap(payload),
  };
}

function isValidPayload(payload: unknown): payload is SequenceExportPayload {
  const p = payload as SequenceExportPayload | undefined;
  return Boolean(
    p &&
      typeof p.primaryJobId === 'string' &&
      Array.isArray(p.clips) &&
      Array.isArray(p.tracks) &&
      p.settings &&
      p.settings.output
  );
}

export const exportRouter = express.Router();

/** Export queue + history (newest first). */
exportRouter.get('/exports', (_req, res) => {
  res.json({ exports: exportManager.list() });
});

/**
 * Server-Sent Events stream for the whole export queue: one snapshot, then incremental
 * `update` / `removed` messages for every export.
 */
exportRouter.get('/exports/stream', (req: Request, res: Response) => {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });

  const send = (data: unknown) => res.write(`data: ${JSON.stringify(data)}\n\n`);
  send({ type: 'snapshot', exports: exportManager.list() });

  const onUpdate = (info: ExportJobInfo) => send({ type: 'update', export: info });
  const onRemoved = (exportId: string) => send({ type: 'removed', exportId });
  exportManager.events.on('update', onUpdate);
  exportManager.events.on('removed', onRemoved);

  const ping = setInterval(() => res.write(': ping\n\n'), 25_000);
  req.on('close', () => {
    clearInterval(ping);
    exportManager.events.off('update', onUpdate);
    exportManager.events.off('removed', onRemoved);
  });
});

/** Adds a sequence render to the export queue. */
exportRouter.post('/exports', (req: Request, res: Response) => {
  const payload = req.body as unknown;
  if (!isValidPayload(payload)) {
    res.status(400).json({ error: 'Sequence payload tidak valid.' });
    return;
  }
  const context = buildExportContext(payload);
  if (!context) {
    res.status(404).json({
      error:
        'The sequence media is no longer on the server (the server may have restarted). Re-import it into the Project Bin and export again.',
    });
    return;
  }
  try {
    const info = exportManager.create(payload, context);
    res.status(202).json({ export: info });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Gagal menambahkan ekspor.' });
  }
});

/** Removes every finished / failed / cancelled export (and its files). */
exportRouter.post('/exports/clear', async (_req, res: Response) => {
  const removed = await exportManager.clearFinished();
  res.json({ removed });
});

exportRouter.post('/exports/:exportId/cancel', (req: Request, res: Response) => {
  const cancelled = exportManager.cancel(String(req.params.exportId));
  res.json({ cancelled });
});

/** Re-queues an export with exactly the same sequence snapshot and settings. */
exportRouter.post('/exports/:exportId/retry', (req: Request, res: Response) => {
  const payload = exportManager.getPayload(String(req.params.exportId));
  if (!payload) {
    res.status(404).json({ error: 'Ekspor tidak ditemukan.' });
    return;
  }
  const context = buildExportContext(payload);
  if (!context) {
    res.status(404).json({ error: 'Media sumber untuk ekspor ini sudah tidak tersedia.' });
    return;
  }
  try {
    const info = exportManager.create(payload, context);
    res.status(202).json({ export: info });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Gagal mengulang ekspor.' });
  }
});

exportRouter.delete('/exports/:exportId', async (req: Request, res: Response) => {
  const deleted = await exportManager.delete(String(req.params.exportId));
  res.json({ deleted });
});

/** Downloads (or streams with ?inline=1 for in-browser preview) one output file. */
exportRouter.get(
  '/exports/:exportId/files/:fileId',
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const file = exportManager.getFile(String(req.params.exportId), String(req.params.fileId));
      if (!file) {
        res.status(404).json({ error: 'File ekspor tidak ditemukan atau belum selesai.' });
        return;
      }
      if (req.query.inline === '1') {
        await streamMediaWithRanges(file.path, req, res);
        return;
      }
      res.download(file.path, file.info.name);
    } catch (err) {
      next(err);
    }
  }
);
