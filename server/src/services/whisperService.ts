import { execFile, spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import type {
  SubtitleCue,
  WhisperModelId,
  WhisperModelInfo,
  WhisperStatus,
} from '../types.js';
import { safeUnlink } from '../utils/fileCleanup.js';
import { getFfmpegPath } from './ffmpegPaths.js';
import { parseSrtToCues } from './subtitleUtils.js';

const execFileAsync = promisify(execFile);

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const WHISPER_BIN_DIR = path.resolve(__dirname, '../../bin/whisper');
export const WHISPER_MODELS_DIR = path.resolve(__dirname, '../../models/whisper');

interface ModelCatalogEntry {
  id: WhisperModelId;
  name: string;
  fileName: string;
  sizeLabel: string;
  description: string;
  downloadUrl: string;
}

const MODEL_CATALOG: ModelCatalogEntry[] = [
  {
    id: 'tiny',
    name: 'Whisper Tiny',
    fileName: 'ggml-tiny.bin',
    sizeLabel: '~75 MB',
    description: 'Sangat cepat, cocok untuk draft cepat atau video panjang.',
    downloadUrl: 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-tiny.bin',
  },
  {
    id: 'base',
    name: 'Whisper Base',
    fileName: 'ggml-base.bin',
    sizeLabel: '~148 MB',
    description: 'Seimbang cepat & akurat — direkomendasikan untuk Bahasa Indonesia.',
    downloadUrl: 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.bin',
  },
  {
    id: 'small',
    name: 'Whisper Small',
    fileName: 'ggml-small.bin',
    sizeLabel: '~488 MB',
    description: 'Akurasi tinggi untuk Bahasa Indonesia, campuran istilah, & audio ramai.',
    downloadUrl: 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small.bin',
  },
];

let activeDownloadState: { modelId: WhisperModelId; percent: number } | null = null;

/**
 * Resolves the bundled whisper-cli binary path.
 */
export function getWhisperBinaryPath(): string | null {
  const candidates =
    process.platform === 'win32'
      ? [
          path.join(WHISPER_BIN_DIR, 'Release', 'whisper-cli.exe'),
          path.join(WHISPER_BIN_DIR, 'whisper-cli.exe'),
          path.join(WHISPER_BIN_DIR, 'Release', 'main.exe'),
        ]
      : [
          path.join(WHISPER_BIN_DIR, 'whisper-cli'),
          path.join(WHISPER_BIN_DIR, 'main'),
        ];

  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}

export function getWhisperModelPath(modelId: WhisperModelId): string {
  const entry = MODEL_CATALOG.find((m) => m.id === modelId) ?? MODEL_CATALOG[1];
  return path.join(WHISPER_MODELS_DIR, entry.fileName);
}

/**
 * Reports whether whisper-cli and each GGML model are currently installed locally.
 */
export async function getWhisperStatus(): Promise<WhisperStatus> {
  const binaryPath = getWhisperBinaryPath();
  const models: WhisperModelInfo[] = [];

  for (const entry of MODEL_CATALOG) {
    const fullPath = path.join(WHISPER_MODELS_DIR, entry.fileName);
    let installed = false;
    let fileSizeBytes: number | undefined;
    try {
      const st = await fsp.stat(fullPath);
      if (st.size > 10 * 1024 * 1024) {
        installed = true;
        fileSizeBytes = st.size;
      }
    } catch {
      installed = false;
    }

    models.push({
      id: entry.id,
      name: entry.name,
      sizeLabel: entry.sizeLabel,
      description: entry.description,
      installed,
      fileSizeBytes,
    });
  }

  return {
    binaryInstalled: binaryPath !== null,
    binaryPath,
    models,
    activeDownload: activeDownloadState,
  };
}

/**
 * Downloads a GGML Whisper model cleanly into server/models/whisper with atomic rename.
 */
export async function downloadWhisperModel(modelId: WhisperModelId): Promise<string> {
  const entry = MODEL_CATALOG.find((m) => m.id === modelId);
  if (!entry) {
    throw new Error(`Model Whisper tidak dikenal: ${modelId}`);
  }

  await fsp.mkdir(WHISPER_MODELS_DIR, { recursive: true });
  const targetPath = path.join(WHISPER_MODELS_DIR, entry.fileName);

  try {
    const st = await fsp.stat(targetPath);
    if (st.size > 10 * 1024 * 1024) return targetPath;
  } catch {
    // Needs download
  }

  if (activeDownloadState) {
    throw new Error(`Sedang mengunduh model ${activeDownloadState.modelId}. Harap tunggu selesai.`);
  }

  const tmpPath = `${targetPath}.download`;
  activeDownloadState = { modelId, percent: 0 };

  try {
    const response = await fetch(entry.downloadUrl, { redirect: 'follow' });
    if (!response.ok || !response.body) {
      throw new Error(`Gagal mengunduh model (${response.status} ${response.statusText}).`);
    }

    const totalBytes = Number(response.headers.get('content-length')) || 0;
    const fileStream = fs.createWriteStream(tmpPath);
    const reader = response.body.getReader();
    let received = 0;

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        received += value.byteLength;
        await new Promise<void>((resolve, reject) => {
          if (!fileStream.write(value)) {
            fileStream.once('drain', resolve);
            fileStream.once('error', reject);
          } else {
            resolve();
          }
        });
        if (totalBytes > 0) {
          activeDownloadState = {
            modelId,
            percent: Math.min(99, Math.round((received / totalBytes) * 100)),
          };
        }
      }
    }

    await new Promise<void>((resolve, reject) => {
      fileStream.end(() => resolve());
      fileStream.on('error', reject);
    });

    await fsp.rename(tmpPath, targetPath);
    return targetPath;
  } catch (err) {
    await safeUnlink(tmpPath);
    throw err;
  } finally {
    activeDownloadState = null;
  }
}

export interface TranscribeOptions {
  inputPath: string;
  jobDir: string;
  modelId: WhisperModelId;
  language: string;
  translateToEnglish?: boolean;
  maxCharsPerLine?: number;
  onProgress?: (percent: number, message: string) => void;
  onProcessSpawned?: (proc: ChildProcess) => void;
  isCancelled?: () => boolean;
}

export interface TranscribeResult {
  cues: SubtitleCue[];
  srtContent: string;
  detectedLanguage: string | null;
}

/**
 * Extracts 16kHz mono PCM WAV and runs offline whisper.cpp transcription,
 * returning structured subtitle cues and SRT text.
 */
export async function transcribeVideoWithWhisper(
  opts: TranscribeOptions
): Promise<TranscribeResult> {
  const whisperBin = getWhisperBinaryPath();
  if (!whisperBin) {
    throw new Error('Binary whisper-cli belum terpasang di server/bin/whisper.');
  }

  const modelPath = getWhisperModelPath(opts.modelId);
  if (!fs.existsSync(modelPath)) {
    throw new Error(
      `Model Whisper "${opts.modelId}" belum diunduh. Unduh model terlebih dahulu dari panel Subtitle AI.`
    );
  }

  const wavPath = path.join(opts.jobDir, `whisper_in_${Date.now()}.wav`);
  const outPrefix = path.join(opts.jobDir, `whisper_out_${Date.now()}`);
  const outSrtPath = `${outPrefix}.srt`;

  try {
    opts.onProgress?.(5, 'Mengekstrak audio 16kHz untuk transkripsi AI...');
    const ffmpegPath = getFfmpegPath();
    await execFileAsync(
      ffmpegPath,
      ['-y', '-i', opts.inputPath, '-vn', '-ar', '16000', '-ac', '1', '-c:a', 'pcm_s16le', wavPath],
      { timeout: 120000, windowsHide: true }
    );

    if (opts.isCancelled?.()) {
      throw new Error('Transkripsi dibatalkan.');
    }

    const threads = Math.min(8, Math.max(2, os.cpus().length - 2));
    const safeLang = /^[a-z]{2,4}$/.test(opts.language) ? opts.language : 'auto';
    const maxLen =
      opts.maxCharsPerLine && opts.maxCharsPerLine >= 16
        ? Math.min(84, Math.round(opts.maxCharsPerLine))
        : 42;

    const args = [
      '-m',
      modelPath,
      '-f',
      wavPath,
      '-l',
      safeLang,
      '-t',
      String(threads),
      '-osrt',
      '-of',
      outPrefix,
      '-pp',
      '-sns',
      '-ml',
      String(maxLen),
      '-sow',
    ];
    if (opts.translateToEnglish) {
      args.push('-tr');
    }

    opts.onProgress?.(10, `Menjalankan Whisper (${opts.modelId}) · Bahasa: ${safeLang}...`);

    let detectedLanguage: string | null = safeLang === 'auto' ? null : safeLang;

    await new Promise<void>((resolve, reject) => {
      const proc = spawn(whisperBin, args, {
        cwd: path.dirname(whisperBin),
        windowsHide: true,
      });

      opts.onProcessSpawned?.(proc);

      let stderrTail = '';

      const handleChunk = (chunk: Buffer) => {
        const text = chunk.toString('utf8');
        stderrTail = (stderrTail + text).slice(-4000);

        const langMatch = /auto-detected language:\s*([a-z]+)/i.exec(text);
        if (langMatch) {
          detectedLanguage = langMatch[1].toLowerCase();
        }

        const progMatches = [...text.matchAll(/progress\s*=\s*(\d+)%/gi)];
        if (progMatches.length > 0) {
          const rawPct = Number(progMatches[progMatches.length - 1][1]);
          if (Number.isFinite(rawPct)) {
            const mapped = Math.min(98, 10 + Math.round(rawPct * 0.88));
            opts.onProgress?.(
              mapped,
              `Mentranskripsi suara (${rawPct}%)${
                detectedLanguage ? ` · Bahasa: ${detectedLanguage.toUpperCase()}` : ''
              }...`
            );
          }
        }
      };

      proc.stderr.on('data', handleChunk);
      proc.stdout.on('data', handleChunk);

      proc.on('error', (err) => {
        reject(new Error(`Gagal menjalankan whisper-cli: ${err.message}`));
      });

      proc.on('close', (code) => {
        if (opts.isCancelled?.()) {
          reject(new Error('Transkripsi dibatalkan oleh pengguna.'));
          return;
        }
        if (code === 0) {
          resolve();
        } else {
          const tail = stderrTail.trim().split(/\r?\n/).slice(-5).join(' | ');
          reject(new Error(`Whisper gagal (exit code ${code}): ${tail || 'Unknown error'}`));
        }
      });
    });

    const srtContent = await fsp.readFile(outSrtPath, 'utf8').catch(() => '');
    const cues = parseSrtToCues(srtContent);
    opts.onProgress?.(100, `Transkripsi selesai (${cues.length} baris subtitle).`);

    return { cues, srtContent, detectedLanguage };
  } finally {
    await safeUnlink(wavPath);
    await safeUnlink(outSrtPath);
  }
}
