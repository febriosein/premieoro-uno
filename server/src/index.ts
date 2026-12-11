import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import cors from 'cors';
import express, { type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import { exportRouter } from './routes/exportRoutes.js';
import { TMP_JOBS_DIR, videoRouter } from './routes/videoRoutes.js';
import { detectHardwareEncoders } from './services/encoderDetect.js';
import { exportManager, TMP_EXPORTS_DIR } from './services/exportManager.js';
import { jobManager } from './services/jobManager.js';
import { safeRemoveDir } from './utils/fileCleanup.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3001;

async function bootstrap() {
  // Clean orphaned temp jobs from prior runs
  await safeRemoveDir(TMP_JOBS_DIR);
  await fsp.mkdir(TMP_JOBS_DIR, { recursive: true });
  await safeRemoveDir(TMP_EXPORTS_DIR);
  await fsp.mkdir(TMP_EXPORTS_DIR, { recursive: true });
  // Never TTL-delete source media that a queued/rendering export still needs
  jobManager.setInUseChecker((jobId) => exportManager.isMediaInUse(jobId));
  jobManager.startCleanupLoop();
  exportManager.startCleanupLoop();

  // Detect usable GPU encoders once at startup
  const hwInfo = await detectHardwareEncoders();
  console.log(
    `[mp4converter-server] Encoder detected: ${hwInfo.label} (${
      hwInfo.available ? hwInfo.detectedEncoders.join(', ') : 'CPU fallback libx264'
    })`
  );

  const app = express();
  app.use(cors());
  app.use(express.json({ limit: '5mb' }));

  app.use('/api', exportRouter);
  app.use('/api', videoRouter);

  // Serve built client assets when running in production (`npm start`)
  const clientDistDir = path.resolve(__dirname, '../../client/dist');
  if (fs.existsSync(clientDistDir)) {
    app.use(express.static(clientDistDir));
    app.get('/{*splat}', (_req, res) => {
      res.sendFile(path.join(clientDistDir, 'index.html'));
    });
  }

  // Global error handler
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        res.status(413).json({ error: 'Ukuran file melebihi batas maksimal unggahan.' });
        return;
      }
      res.status(400).json({ error: `Kesalahan upload: ${err.message}` });
      return;
    }

    const message = err instanceof Error ? err.message : 'Terjadi kesalahan internal server.';
    res.status(400).json({ error: message });
  });

  app.listen(PORT, () => {
    console.log(`[mp4converter-server] Listening on http://localhost:${PORT}`);
  });
}

bootstrap().catch((err) => {
  console.error('[mp4converter-server] Fatal startup error:', err);
  process.exit(1);
});
