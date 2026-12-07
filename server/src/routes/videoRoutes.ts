import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import { PLATFORM_PRESETS } from '../config/platformPresets.js';
import { captureSnapshotImage } from '../services/analyzerService.js';
import { calculateBitratePlan } from '../services/bitrateCalculator.js';
import { normalizeToEdl } from '../services/edlNormalizer.js';
import { getCachedHardwareEncoderInfo } from '../services/encoderDetect.js';
import { jobManager } from '../services/jobManager.js';
import { probeVideoFile } from '../services/probeService.js';
import { cuesToSrt } from '../services/subtitleUtils.js';
import { downloadWhisperModel, getWhisperStatus } from '../services/whisperService.js';
import { streamZipToResponse } from '../services/zipUtils.js';
import type {
  ConversionRequest,
  EditDecisionList,
  JobProgressEvent,
  SequenceExportPayload,
  SubtitleCue,
  SubtitleStyleConfig,
  TranscribeProgressEvent,
  VideoMetadata,
  WhisperModelId,
} from '../types.js';
import { safeRemoveDir, safeUnlink } from '../utils/fileCleanup.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
export const TMP_JOBS_DIR = path.resolve(__dirname, '../../tmp/jobs');

const ALLOWED_EXTENSIONS = new Set([
  '.mp4',
  '.mov',
  '.mkv',
  '.avi',
  '.webm',
  '.m4v',
  '.flv',
  '.wmv',
  '.ts',
  '.mpeg',
  '.mpg',
  '.3gp',
  '.mp3',
  '.wav',
  '.m4a',
  '.aac',
  '.ogg',
  '.flac',
  '.opus',
]);

const SUBTITLE_EXTENSIONS = new Set(['.srt', '.ass', '.ssa', '.vtt']);

const MAX_UPLOAD_BYTES =
  (Number(process.env.MAX_UPLOAD_MB) || 2048) * 1024 * 1024;

interface RequestWithJobDir extends Request {
  uploadJobId?: string;
  uploadJobDir?: string;
}

const singleVideoStorage = multer.diskStorage({
  destination: async (req: RequestWithJobDir, _file, cb) => {
    try {
      const jobId = req.uploadJobId ?? crypto.randomUUID();
      const jobDir = path.join(TMP_JOBS_DIR, jobId);
      req.uploadJobId = jobId;
      req.uploadJobDir = jobDir;
      await fsp.mkdir(jobDir, { recursive: true });
      cb(null, jobDir);
    } catch (err) {
      cb(err as Error, '');
    }
  },
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase() || '.mp4';
    cb(null, `input${ext}`);
  },
});

const batchVideoStorage = multer.diskStorage({
  destination: async (_req, _file, cb) => {
    try {
      const jobId = crypto.randomUUID();
      const jobDir = path.join(TMP_JOBS_DIR, jobId);
      await fsp.mkdir(jobDir, { recursive: true });
      cb(null, jobDir);
    } catch (err) {
      cb(err as Error, '');
    }
  },
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase() || '.mp4';
    cb(null, `input${ext}`);
  },
});

const subtitleStorage = multer.diskStorage({
  destination: async (req, _file, cb) => {
    const job = jobManager.getJob(String(req.params.jobId));
    if (!job) {
      cb(new Error('Video job tidak ditemukan.'), '');
      return;
    }
    cb(null, job.jobDir);
  },
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase() || '.srt';
    cb(null, `subtitle${ext}`);
  },
});

const videoFileFilter: multer.Options['fileFilter'] = (_req, file, cb) => {
  const ext = path.extname(file.originalname).toLowerCase();
  if (
    file.mimetype.startsWith('video/') ||
    file.mimetype.startsWith('audio/') ||
    ALLOWED_EXTENSIONS.has(ext)
  ) {
    cb(null, true);
  } else {
    cb(new Error('Format file tidak didukung. Harap unggah file video atau audio yang valid.'));
  }
};

const uploadSingle = multer({
  storage: singleVideoStorage,
  limits: { fileSize: MAX_UPLOAD_BYTES },
  fileFilter: videoFileFilter,
});

const uploadBatch = multer({
  storage: batchVideoStorage,
  limits: { fileSize: MAX_UPLOAD_BYTES, files: 20 },
  fileFilter: videoFileFilter,
});

const uploadSubtitle = multer({
  storage: subtitleStorage,
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (SUBTITLE_EXTENSIONS.has(ext)) {
      cb(null, true);
    } else {
      cb(new Error('Hanya file subtitle .srt, .ass, .ssa, atau .vtt yang didukung.'));
    }
  },
});

function inferMediaContentType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  switch (ext) {
    case '.webm':
      return 'video/webm';
    case '.mov':
      return 'video/quicktime';
    case '.gif':
      return 'image/gif';
    case '.webp':
      return 'image/webp';
    case '.mp3':
      return 'audio/mpeg';
    case '.wav':
      return 'audio/wav';
    case '.m4a':
    case '.aac':
      return 'audio/mp4';
    case '.ogg':
    case '.opus':
      return 'audio/ogg';
    case '.flac':
      return 'audio/flac';
    default:
      return 'video/mp4';
  }
}

async function streamMediaWithRanges(
  filePath: string,
  req: Request,
  res: Response
): Promise<void> {
  const stat = await fsp.stat(filePath);
  const fileSize = stat.size;
  const contentType = inferMediaContentType(filePath);

  const range = req.headers.range;
  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
    if (!match) {
      res.status(416).setHeader('Content-Range', `bytes */${fileSize}`).end();
      return;
    }

    const start = match[1] ? Number(match[1]) : 0;
    const end = match[2] ? Math.min(Number(match[2]), fileSize - 1) : fileSize - 1;

    if (Number.isNaN(start) || Number.isNaN(end) || start > end || start >= fileSize) {
      res.status(416).setHeader('Content-Range', `bytes */${fileSize}`).end();
      return;
    }

    const chunkSize = end - start + 1;
    res.writeHead(206, {
      'Content-Range': `bytes ${start}-${end}/${fileSize}`,
      'Accept-Ranges': 'bytes',
      'Content-Length': chunkSize,
      'Content-Type': contentType,
    });

    const stream = fs.createReadStream(filePath, { start, end });
    res.on('close', () => stream.destroy());
    stream.on('error', () => {
      if (!res.headersSent) res.status(500).end();
    });
    stream.pipe(res);
  } else {
    res.writeHead(200, {
      'Content-Length': fileSize,
      'Accept-Ranges': 'bytes',
      'Content-Type': contentType,
    });

    const stream = fs.createReadStream(filePath);
    res.on('close', () => stream.destroy());
    stream.on('error', () => {
      if (!res.headersSent) res.status(500).end();
    });
    stream.pipe(res);
  }
}

export const videoRouter = express.Router();

videoRouter.get('/health', (_req, res) => {
  res.json({ ok: true });
});

videoRouter.get('/system/capabilities', async (_req, res) => {
  const whisper = await getWhisperStatus();
  res.json({
    presets: PLATFORM_PRESETS,
    hardware: getCachedHardwareEncoderInfo(),
    whisper,
  });
});

videoRouter.get('/whisper/status', async (_req, res) => {
  const whisper = await getWhisperStatus();
  res.json({ whisper });
});

videoRouter.post('/whisper/models/:modelId/download', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const modelId = String(req.params.modelId) as WhisperModelId;
    if (!['tiny', 'base', 'small'].includes(modelId)) {
      res.status(400).json({ error: 'Model harus berupa tiny, base, atau small.' });
      return;
    }
    await downloadWhisperModel(modelId);
    const whisper = await getWhisperStatus();
    res.json({ whisper });
  } catch (err) {
    next(err);
  }
});

videoRouter.get('/jobs', (_req, res) => {
  res.json({ jobs: jobManager.listSessionJobs() });
});

videoRouter.post(
  '/videos/upload',
  (req: RequestWithJobDir, _res: Response, next: NextFunction) => {
    req.uploadJobId = crypto.randomUUID();
    next();
  },
  uploadSingle.single('video'),
  async (req: RequestWithJobDir, res: Response, next: NextFunction) => {
    const jobId = req.uploadJobId;
    const jobDir = req.uploadJobDir;

    try {
      if (!req.file || !jobId || !jobDir) {
        res.status(400).json({ error: 'Tidak ada file video yang diunggah.' });
        return;
      }

      const originalName = Buffer.from(req.file.originalname, 'latin1').toString('utf8');
      const metadata = await probeVideoFile(req.file.path, jobId, originalName);

      jobManager.createJob({
        jobId,
        jobDir,
        inputPath: req.file.path,
        metadata,
      });

      res.status(201).json({ metadata });
    } catch (err) {
      if (jobDir) {
        await safeRemoveDir(jobDir);
      }
      next(err);
    }
  }
);

videoRouter.post(
  '/videos/upload-batch',
  uploadBatch.array('videos', 20),
  async (req: Request, res: Response) => {
    const files = (req.files as Express.Multer.File[]) ?? [];
    if (files.length === 0) {
      res.status(400).json({ error: 'Tidak ada file video yang diunggah.' });
      return;
    }

    const items: VideoMetadata[] = [];
    const errors: Array<{ fileName: string; error: string }> = [];

    for (const file of files) {
      const jobDir = path.dirname(file.path);
      const jobId = path.basename(jobDir);
      const originalName = Buffer.from(file.originalname, 'latin1').toString('utf8');
      try {
        const metadata = await probeVideoFile(file.path, jobId, originalName);
        jobManager.createJob({
          jobId,
          jobDir,
          inputPath: file.path,
          metadata,
        });
        items.push(metadata);
      } catch (err) {
        await safeRemoveDir(jobDir);
        errors.push({
          fileName: originalName,
          error: err instanceof Error ? err.message : 'Gagal membaca metadata video.',
        });
      }
    }

    res.status(201).json({ items, errors });
  }
);

videoRouter.get('/videos/:jobId/preview', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const job = jobManager.getJob(String(req.params.jobId));
    if (!job) {
      res.status(404).json({ error: 'Video job tidak ditemukan.' });
      return;
    }

    const previewPath = await jobManager.ensurePreviewProxy(job);
    await streamMediaWithRanges(previewPath, req, res);
  } catch (err) {
    next(err);
  }
});

videoRouter.post('/jobs/:jobId/analyze', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const job = jobManager.getJob(String(req.params.jobId));
    if (!job) {
      res.status(404).json({ error: 'Video job tidak ditemukan.' });
      return;
    }

    const body = (req.body ?? {}) as {
      force?: boolean;
      noiseDb?: number;
      minSilenceSec?: number;
    };
    const analysis = await jobManager.analyzeJob(job, body);
    res.json({ analysis });
  } catch (err) {
    next(err);
  }
});

videoRouter.post('/jobs/:jobId/silences', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const job = jobManager.getJob(String(req.params.jobId));
    if (!job) {
      res.status(404).json({ error: 'Video job tidak ditemukan.' });
      return;
    }
    const { noiseDb = -35, minDurationSec = 0.6 } = (req.body ?? {}) as {
      noiseDb?: number;
      minDurationSec?: number;
    };
    const silences = await jobManager.redetectSilences(job, Number(noiseDb), Number(minDurationSec));
    res.json({ silences });
  } catch (err) {
    next(err);
  }
});

videoRouter.get('/jobs/:jobId/filmstrip', (req: Request, res: Response) => {
  const job = jobManager.getJob(String(req.params.jobId));
  if (!job?.filmstripPath) {
    res.status(404).end();
    return;
  }
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.sendFile(job.filmstripPath);
});

videoRouter.get('/jobs/:jobId/waveform', (req: Request, res: Response) => {
  const job = jobManager.getJob(String(req.params.jobId));
  if (!job?.waveformPath) {
    res.status(404).end();
    return;
  }
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.sendFile(job.waveformPath);
});

videoRouter.post(
  '/jobs/:jobId/subtitle',
  uploadSubtitle.single('subtitle'),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const job = jobManager.getJob(String(req.params.jobId));
      if (!job || !req.file) {
        res.status(400).json({ error: 'File subtitle tidak valid atau job tidak ditemukan.' });
        return;
      }
      const originalName = Buffer.from(req.file.originalname, 'latin1').toString('utf8');
      const attached = await jobManager.attachUploadedSubtitle(job, req.file.path, originalName);
      res.json({
        fileName: attached.fileName,
        cues: attached.cues,
        style: job.subtitleStyle,
      });
    } catch (err) {
      next(err);
    }
  }
);

videoRouter.delete('/jobs/:jobId/subtitle', async (req: Request, res: Response) => {
  const job = jobManager.getJob(String(req.params.jobId));
  if (!job) {
    res.status(404).json({ error: 'Video job tidak ditemukan.' });
    return;
  }
  await jobManager.clearSubtitle(job);
  res.json({ ok: true });
});

videoRouter.get('/jobs/:jobId/subtitle/cues', (req: Request, res: Response) => {
  const job = jobManager.getJob(String(req.params.jobId));
  if (!job) {
    res.status(404).json({ error: 'Video job tidak ditemukan.' });
    return;
  }
  res.json({
    cues: job.subtitleCues,
    fileName: job.subtitleFileName,
    style: job.subtitleStyle,
  });
});

videoRouter.put('/jobs/:jobId/subtitle/cues', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const job = jobManager.getJob(String(req.params.jobId));
    if (!job) {
      res.status(404).json({ error: 'Video job tidak ditemukan.' });
      return;
    }
    const { cues, style, fileName } = (req.body ?? {}) as {
      cues?: SubtitleCue[];
      style?: Partial<SubtitleStyleConfig>;
      fileName?: string;
    };
    if (!Array.isArray(cues)) {
      res.status(400).json({ error: 'Daftar cues subtitle tidak valid.' });
      return;
    }
    const saved = await jobManager.saveSubtitleCues(job, cues, style, fileName);
    res.json(saved);
  } catch (err) {
    next(err);
  }
});

videoRouter.get('/jobs/:jobId/subtitle/download', (req: Request, res: Response) => {
  const job = jobManager.getJob(String(req.params.jobId));
  if (!job || (job.subtitleCues.length === 0 && !job.subtitlePath)) {
    res.status(404).json({ error: 'Subtitle belum tersedia untuk diunduh.' });
    return;
  }
  const fileName = job.subtitleFileName || 'subtitle.srt';
  res.setHeader('Content-Type', 'application/x-subrip; charset=utf-8');
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="${encodeURIComponent(fileName)}"`
  );
  res.send(cuesToSrt(job.subtitleCues));
});

videoRouter.post('/jobs/:jobId/transcribe', (req: Request, res: Response) => {
  const job = jobManager.getJob(String(req.params.jobId));
  if (!job) {
    res.status(404).json({ error: 'Video job tidak ditemukan.' });
    return;
  }
  const {
    modelId = 'base',
    language = 'id',
    translateToEnglish = false,
    maxCharsPerLine = 42,
  } = (req.body ?? {}) as {
    modelId?: WhisperModelId;
    language?: string;
    translateToEnglish?: boolean;
    maxCharsPerLine?: number;
  };

  jobManager.startTranscription(job, {
    modelId,
    language,
    translateToEnglish: Boolean(translateToEnglish),
    maxCharsPerLine: Number(maxCharsPerLine) || 42,
  });

  res.status(202).json({ jobId: job.jobId, status: 'transcribing' });
});

videoRouter.get('/jobs/:jobId/transcribe-events', (req: Request, res: Response) => {
  const job = jobManager.getJob(String(req.params.jobId));
  if (!job) {
    res.status(404).json({ error: 'Video job tidak ditemukan.' });
    return;
  }

  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });

  const sendEvent = (event: TranscribeProgressEvent) => {
    res.write(`data: ${JSON.stringify(event)}\n\n`);
  };

  sendEvent(job.transcribeEvent);

  const onEvent = (event: TranscribeProgressEvent) => {
    sendEvent(event);
    if (event.status === 'completed' || event.status === 'failed' || event.status === 'cancelled') {
      cleanup();
      res.end();
    }
  };

  const cleanup = () => {
    job.transcribeEmitter.off('transcribe', onEvent);
  };

  if (
    job.transcribeEvent.status === 'completed' ||
    job.transcribeEvent.status === 'failed' ||
    job.transcribeEvent.status === 'cancelled'
  ) {
    res.end();
    return;
  }

  job.transcribeEmitter.on('transcribe', onEvent);
  req.on('close', cleanup);
});

videoRouter.post('/jobs/:jobId/transcribe/cancel', (req: Request, res: Response) => {
  const job = jobManager.getJob(String(req.params.jobId));
  if (!job) {
    res.status(404).json({ error: 'Video job tidak ditemukan.' });
    return;
  }
  const cancelled = jobManager.cancelTranscription(job);
  res.json({ cancelled });
});

videoRouter.post(
  '/jobs/:jobId/sample-preview',
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const job = jobManager.getJob(String(req.params.jobId));
      if (!job) {
        res.status(404).json({ error: 'Video job tidak ditemukan.' });
        return;
      }
      const { edl, sampleStartOffset } = req.body as {
        edl: ConversionRequest | EditDecisionList;
        sampleStartOffset?: number;
      };
      const result = await jobManager.createComparisonSample(job, edl, sampleStartOffset);
      res.json(result);
    } catch (err) {
      next(err);
    }
  }
);

videoRouter.get(
  '/jobs/:jobId/sample-media/:kind',
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const job = jobManager.getJob(String(req.params.jobId));
      const kind = String(req.params.kind);
      const filePath = kind === 'original' ? job?.sampleOriginalPath : job?.sampleEncodedPath;
      if (!filePath) {
        res.status(404).json({ error: 'Sampel preview belum dibuat.' });
        return;
      }
      await streamMediaWithRanges(filePath, req, res);
    } catch (err) {
      next(err);
    }
  }
);

videoRouter.post(
  '/jobs/:jobId/snapshot',
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const job = jobManager.getJob(String(req.params.jobId));
      if (!job) {
        res.status(404).json({ error: 'Video job tidak ditemukan.' });
        return;
      }
      const { mode = 'frame', timestampSec = 0 } = (req.body ?? {}) as {
        mode?: 'frame' | 'best_thumbnail' | 'contact_sheet';
        timestampSec?: number;
      };

      const snap = await captureSnapshotImage({
        inputPath: job.inputPath,
        outputDir: job.jobDir,
        mode,
        timestampSec: Number(timestampSec),
        duration: job.metadata.duration,
        baseName: path.parse(job.metadata.originalName).name,
      });

      res.setHeader('Content-Type', snap.contentType);
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${encodeURIComponent(snap.fileName)}"`
      );
      const stream = fs.createReadStream(snap.filePath);
      stream.on('close', () => {
        void safeUnlink(snap.filePath);
      });
      stream.pipe(res);
    } catch (err) {
      next(err);
    }
  }
);

videoRouter.post('/jobs/:jobId/estimate', (req: Request, res: Response) => {
  const job = jobManager.getJob(String(req.params.jobId));
  if (!job) {
    res.status(404).json({ error: 'Video job tidak ditemukan.' });
    return;
  }

  const body = req.body as ConversionRequest | EditDecisionList;
  const plan = calculateBitratePlan(job.metadata, body);
  res.json({ plan });
});

videoRouter.post('/jobs/batch-convert', (req: Request, res: Response) => {
  const { jobIds, templateEdl } = (req.body ?? {}) as {
    jobIds?: string[];
    templateEdl?: EditDecisionList;
  };
  if (!Array.isArray(jobIds) || jobIds.length === 0 || !templateEdl) {
    res.status(400).json({ error: 'Daftar jobIds dan templateEdl diperlukan.' });
    return;
  }

  const queued: Array<{ jobId: string; position: number }> = [];
  const failed: Array<{ jobId: string; error: string }> = [];

  for (const id of jobIds) {
    const job = jobManager.getJob(id);
    if (!job) {
      failed.push({ jobId: id, error: 'Job tidak ditemukan.' });
      continue;
    }

    try {
      // Apply template settings to each batch video's full duration
      const adaptedEdl = normalizeToEdl(
        {
          ...templateEdl,
          segments: [{ id: 'seg-1', start: 0, end: job.metadata.duration }],
          subtitle: { enabled: false, fileName: null },
        },
        job.metadata
      );
      const { position } = jobManager.enqueueConversion(job, adaptedEdl);
      queued.push({ jobId: id, position });
    } catch (err) {
      failed.push({
        jobId: id,
        error: err instanceof Error ? err.message : 'Gagal menjadwalkan konversi.',
      });
    }
  }

  res.status(202).json({ queued, failed });
});

videoRouter.get('/jobs/batch-download', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const rawIds = String(req.query.ids ?? '');
    const ids = rawIds
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const entries = jobManager.getBatchZipEntries(ids);

    if (entries.length === 0) {
      res.status(404).json({ error: 'Tidak ada file selesai yang bisa diunduh dalam ZIP.' });
      return;
    }

    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', 'attachment; filename="mp4studio_batch.zip"');
    await streamZipToResponse(entries, res);
  } catch (err) {
    next(err);
  }
});

videoRouter.post('/sequence/convert', (req: Request, res: Response) => {
  const payload = req.body as SequenceExportPayload;
  if (!payload || !payload.primaryJobId || !Array.isArray(payload.clips)) {
    res.status(400).json({ error: 'Sequence payload tidak valid.' });
    return;
  }

  const primaryJob = jobManager.getJob(payload.primaryJobId);
  if (!primaryJob) {
    res.status(404).json({ error: 'Primary sequence media tidak ditemukan.' });
    return;
  }

  try {
    const { position, plan } = jobManager.enqueueSequenceConversion(primaryJob, payload);
    res.status(202).json({ jobId: primaryJob.jobId, plan, queuePosition: position });
  } catch (err) {
    res.status(400).json({
      error: err instanceof Error ? err.message : 'Gagal memulai render sequence.',
    });
  }
});

videoRouter.post(
  '/sequence/sample-preview',
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const { sequence, sampleStartOffset } = (req.body ?? {}) as {
        sequence?: SequenceExportPayload;
        sampleStartOffset?: number;
      };
      if (!sequence || !sequence.primaryJobId || !Array.isArray(sequence.clips)) {
        res.status(400).json({ error: 'Sequence payload tidak valid.' });
        return;
      }
      const primaryJob = jobManager.getJob(sequence.primaryJobId);
      if (!primaryJob) {
        res.status(404).json({ error: 'Primary sequence media tidak ditemukan.' });
        return;
      }
      const result = await jobManager.createSequenceComparisonSample(
        primaryJob,
        sequence,
        sampleStartOffset
      );
      res.json(result);
    } catch (err) {
      next(err);
    }
  }
);

videoRouter.post('/jobs/:jobId/convert', (req: Request, res: Response) => {
  const job = jobManager.getJob(String(req.params.jobId));
  if (!job) {
    res.status(404).json({ error: 'Video job tidak ditemukan.' });
    return;
  }

  if (job.latestEvent.status === 'converting' || job.latestEvent.status === 'queued') {
    res.status(409).json({ error: 'Konversi sedang berlangsung atau dalam antrean.' });
    return;
  }

  const conversionPayload = req.body as ConversionRequest | EditDecisionList;
  const plan = calculateBitratePlan(job.metadata, conversionPayload);
  if (!plan.feasible) {
    res.status(400).json({ error: plan.errorReason ?? 'Pengaturan konversi tidak valid.', plan });
    return;
  }

  const { position } = jobManager.enqueueConversion(job, conversionPayload);
  res.status(202).json({ jobId: job.jobId, plan, queuePosition: position });
});

videoRouter.get('/jobs/:jobId/events', (req: Request, res: Response) => {
  const job = jobManager.getJob(String(req.params.jobId));
  if (!job) {
    res.status(404).json({ error: 'Video job tidak ditemukan.' });
    return;
  }

  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });

  const sendEvent = (event: JobProgressEvent) => {
    res.write(`data: ${JSON.stringify(event)}\n\n`);
  };

  sendEvent(job.latestEvent);

  const onProgress = (event: JobProgressEvent) => {
    sendEvent(event);
    if (event.status === 'completed' || event.status === 'failed' || event.status === 'cancelled') {
      cleanup();
      res.end();
    }
  };

  const cleanup = () => {
    job.emitter.off('progress', onProgress);
  };

  if (
    job.latestEvent.status === 'completed' ||
    job.latestEvent.status === 'failed' ||
    job.latestEvent.status === 'cancelled'
  ) {
    res.end();
    return;
  }

  job.emitter.on('progress', onProgress);
  req.on('close', cleanup);
});

videoRouter.get('/jobs/:jobId/output-preview', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const job = jobManager.getJob(String(req.params.jobId));
    if (!job || job.latestEvent.status !== 'completed') {
      res.status(404).json({ error: 'Hasil konversi belum tersedia.' });
      return;
    }

    const partIdx = Number(req.query.part);
    const targetPath =
      Number.isFinite(partIdx) && partIdx > 0
        ? job.outputParts.find((p) => p.index === partIdx)?.filePath
        : job.outputPath;

    if (!targetPath) {
      res.status(404).json({ error: 'File preview tidak ditemukan.' });
      return;
    }

    await streamMediaWithRanges(targetPath, req, res);
  } catch (err) {
    next(err);
  }
});

videoRouter.get('/jobs/:jobId/download', (req: Request, res: Response) => {
  const job = jobManager.getJob(String(req.params.jobId));
  if (!job || job.latestEvent.status !== 'completed') {
    res.status(404).json({ error: 'File hasil konversi belum tersedia.' });
    return;
  }

  if (req.query.zip === '1' && job.zipPath && job.zipFileName) {
    res.download(job.zipPath, job.zipFileName);
    return;
  }

  const partIdx = Number(req.query.part);
  if (Number.isFinite(partIdx) && partIdx > 0) {
    const part = job.outputParts.find((p) => p.index === partIdx);
    if (!part) {
      res.status(404).json({ error: 'Bagian file tidak ditemukan.' });
      return;
    }
    res.download(part.filePath, part.fileName);
    return;
  }

  if (!job.outputPath || !job.outputFileName) {
    res.status(404).json({ error: 'File hasil konversi tidak ditemukan.' });
    return;
  }

  res.download(job.outputPath, job.outputFileName);
});

videoRouter.post('/jobs/:jobId/cancel', (req: Request, res: Response) => {
  const job = jobManager.getJob(String(req.params.jobId));
  if (!job) {
    res.status(404).json({ error: 'Video job tidak ditemukan.' });
    return;
  }

  const cancelled = jobManager.cancelConversion(job);
  res.json({ cancelled });
});

videoRouter.delete('/jobs/:jobId', async (req: Request, res: Response) => {
  const deleted = await jobManager.deleteJob(String(req.params.jobId));
  res.json({ deleted });
});
