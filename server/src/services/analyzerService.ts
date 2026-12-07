import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import type {
  DetectedCropBox,
  FilmstripMeta,
  TimeInterval,
  VideoMetadata,
} from '../types.js';
import { getFfmpegPath } from './ffmpegPaths.js';

const execFileAsync = promisify(execFile);

const NULL_TARGET = process.platform === 'win32' ? 'NUL' : '/dev/null';

async function runFfmpegCaptureStderr(args: string[], timeoutMs = 45000): Promise<string> {
  const ffmpegPath = getFfmpegPath();
  try {
    const { stderr } = await execFileAsync(ffmpegPath, args, {
      timeout: timeoutMs,
      maxBuffer: 10 * 1024 * 1024,
      windowsHide: true,
    });
    return stderr;
  } catch (err) {
    const e = err as { stderr?: string; message?: string };
    if (e.stderr) return e.stderr;
    throw new Error(e.message ?? 'FFmpeg analysis command failed');
  }
}

/**
 * Generates a single horizontal filmstrip JPEG strip for the smart timeline.
 */
export async function generateFilmstrip(
  inputPath: string,
  outputPath: string,
  duration: number
): Promise<FilmstripMeta> {
  const count = 12;
  const thumbWidth = 160;
  const thumbHeight = 90;
  const safeDuration = Math.max(0.5, duration);
  const fpsVal = Math.max(0.05, count / safeDuration);

  const ffmpegPath = getFfmpegPath();
  await execFileAsync(
    ffmpegPath,
    [
      '-y',
      '-i',
      inputPath,
      '-vf',
      `fps=${fpsVal.toFixed(4)},scale=${thumbWidth}:${thumbHeight}:force_original_aspect_ratio=increase,crop=${thumbWidth}:${thumbHeight},tile=${count}x1`,
      '-frames:v',
      '1',
      '-q:v',
      '6',
      outputPath,
    ],
    { timeout: 45000, windowsHide: true }
  );

  return {
    count,
    cols: count,
    rows: 1,
    thumbWidth,
    thumbHeight,
    intervalSec: Number((safeDuration / count).toFixed(3)),
  };
}

/**
 * Generates a transparent PNG audio waveform picture for the timeline track.
 */
export async function generateWaveform(
  inputPath: string,
  outputPath: string
): Promise<boolean> {
  const ffmpegPath = getFfmpegPath();
  try {
    await execFileAsync(
      ffmpegPath,
      [
        '-y',
        '-i',
        inputPath,
        '-filter_complex',
        'showwavespic=s=1200x88:colors=#818cf8|#a78bfa:split_channels=0',
        '-frames:v',
        '1',
        outputPath,
      ],
      { timeout: 30000, windowsHide: true }
    );
    await fs.access(outputPath);
    return true;
  } catch {
    return false;
  }
}

/**
 * Detects visual scene change timestamps using FFmpeg scdet filter.
 */
export async function detectSceneChanges(
  inputPath: string,
  threshold = 12
): Promise<number[]> {
  const stderr = await runFfmpegCaptureStderr([
    '-hide_banner',
    '-i',
    inputPath,
    '-vf',
    `scale=320:-2,scdet=t=${threshold}`,
    '-an',
    '-f',
    'null',
    NULL_TARGET,
  ]);

  const scenes: number[] = [];
  const regex = /lavfi\.scd\.time:\s*([0-9]+(?:\.[0-9]+)?)/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(stderr)) !== null) {
    const t = Number(match[1]);
    if (Number.isFinite(t) && t > 0.2) {
      // Avoid duplicate markers closer than 0.4s
      if (scenes.length === 0 || t - scenes[scenes.length - 1] >= 0.4) {
        scenes.push(Number(t.toFixed(2)));
      }
    }
  }
  return scenes;
}

/**
 * Detects audio silence intervals using FFmpeg silencedetect filter.
 */
export async function detectSilences(
  inputPath: string,
  duration: number,
  noiseDb = -35,
  minDurationSec = 0.6
): Promise<TimeInterval[]> {
  const safeNoise = Math.min(-10, Math.max(-70, Math.round(noiseDb)));
  const safeMinDur = Math.min(10, Math.max(0.15, Number(minDurationSec) || 0.6));

  const stderr = await runFfmpegCaptureStderr([
    '-hide_banner',
    '-i',
    inputPath,
    '-af',
    `silencedetect=noise=${safeNoise}dB:d=${safeMinDur.toFixed(2)}`,
    '-vn',
    '-f',
    'null',
    NULL_TARGET,
  ]);

  const intervals: TimeInterval[] = [];
  let pendingStart: number | null = null;
  const lineRegex = /silence_(start|end):\s*([0-9]+(?:\.[0-9]+)?)/g;
  let match: RegExpExecArray | null;

  while ((match = lineRegex.exec(stderr)) !== null) {
    const kind = match[1];
    const t = Number(match[2]);
    if (!Number.isFinite(t)) continue;

    if (kind === 'start') {
      pendingStart = t;
    } else if (kind === 'end' && pendingStart !== null) {
      const start = Math.max(0, pendingStart);
      const end = Math.min(duration, t);
      if (end > start) {
        intervals.push({
          start: Number(start.toFixed(2)),
          end: Number(end.toFixed(2)),
          duration: Number((end - start).toFixed(2)),
        });
      }
      pendingStart = null;
    }
  }

  // Handle silence running until end of video
  if (pendingStart !== null && duration - pendingStart >= safeMinDur) {
    intervals.push({
      start: Number(pendingStart.toFixed(2)),
      end: Number(duration.toFixed(2)),
      duration: Number((duration - pendingStart).toFixed(2)),
    });
  }

  return intervals;
}

/**
 * Detects black screen intervals and frozen frame intervals in a single pass.
 */
export async function detectBlacksAndFreezes(
  inputPath: string,
  duration: number
): Promise<{ blacks: TimeInterval[]; freezes: TimeInterval[] }> {
  const stderr = await runFfmpegCaptureStderr([
    '-hide_banner',
    '-i',
    inputPath,
    '-vf',
    'scale=320:-2,blackdetect=d=0.4:pix_th=0.10,freezedetect=n=0.003:d=1.5',
    '-an',
    '-f',
    'null',
    NULL_TARGET,
  ]);

  const blacks: TimeInterval[] = [];
  const blackRegex =
    /black_start:([0-9.]+)\s+black_end:([0-9.]+)\s+black_duration:([0-9.]+)/g;
  let bMatch: RegExpExecArray | null;
  while ((bMatch = blackRegex.exec(stderr)) !== null) {
    const start = Number(bMatch[1]);
    const end = Math.min(duration, Number(bMatch[2]));
    if (Number.isFinite(start) && Number.isFinite(end) && end > start) {
      blacks.push({
        start: Number(start.toFixed(2)),
        end: Number(end.toFixed(2)),
        duration: Number((end - start).toFixed(2)),
      });
    }
  }

  const freezes: TimeInterval[] = [];
  let freezeStart: number | null = null;
  const freezeRegex = /freeze_(start|end):\s*([0-9.]+)/g;
  let fMatch: RegExpExecArray | null;
  while ((fMatch = freezeRegex.exec(stderr)) !== null) {
    const kind = fMatch[1];
    const t = Number(fMatch[2]);
    if (!Number.isFinite(t)) continue;
    if (kind === 'start') {
      freezeStart = t;
    } else if (kind === 'end' && freezeStart !== null) {
      const end = Math.min(duration, t);
      if (end > freezeStart) {
        freezes.push({
          start: Number(freezeStart.toFixed(2)),
          end: Number(end.toFixed(2)),
          duration: Number((end - freezeStart).toFixed(2)),
        });
      }
      freezeStart = null;
    }
  }

  return { blacks, freezes };
}

/**
 * Detects letterbox/pillarbox black bars using FFmpeg cropdetect.
 * Returns null if no meaningful black bars exist.
 */
export async function detectAutoCrop(
  inputPath: string,
  metadata: Pick<VideoMetadata, 'displayWidth' | 'displayHeight' | 'duration'>
): Promise<DetectedCropBox | null> {
  const sampleStart = Math.min(Math.max(0, metadata.duration * 0.15), Math.max(0, metadata.duration - 2));
  const sampleDur = Math.min(6, metadata.duration);

  const stderr = await runFfmpegCaptureStderr([
    '-hide_banner',
    '-ss',
    sampleStart.toFixed(2),
    '-i',
    inputPath,
    '-t',
    sampleDur.toFixed(2),
    '-vf',
    'cropdetect=24:2:0',
    '-an',
    '-f',
    'null',
    NULL_TARGET,
  ]);

  const counts = new Map<string, { count: number; w: number; h: number; x: number; y: number }>();
  const cropRegex = /crop=(\d+):(\d+):(\d+):(\d+)/g;
  let match: RegExpExecArray | null;

  while ((match = cropRegex.exec(stderr)) !== null) {
    const w = Number(match[1]);
    const h = Number(match[2]);
    const x = Number(match[3]);
    const y = Number(match[4]);
    if (w < 32 || h < 32) continue;
    const key = `${w}:${h}:${x}:${y}`;
    const existing = counts.get(key);
    if (existing) existing.count += 1;
    else counts.set(key, { count: 1, w, h, x, y });
  }

  let best: { count: number; w: number; h: number; x: number; y: number } | null = null;
  for (const entry of counts.values()) {
    if (!best || entry.count > best.count) {
      best = entry;
    }
  }

  if (!best) return null;

  const srcW = metadata.displayWidth;
  const srcH = metadata.displayHeight;
  const widthDiff = srcW - best.w;
  const heightDiff = srcH - best.h;

  // Ignore trivial 2-6px noise when there are no real black bars
  if (widthDiff <= srcW * 0.02 && heightDiff <= srcH * 0.02) {
    return null;
  }

  return {
    pixelX: best.x,
    pixelY: best.y,
    pixelW: best.w,
    pixelH: best.h,
    x: Number((best.x / srcW).toFixed(4)),
    y: Number((best.y / srcH).toFixed(4)),
    w: Number((best.w / srcW).toFixed(4)),
    h: Number((best.h / srcH).toFixed(4)),
  };
}

/**
 * Captures a single frame, auto-selected best thumbnail, or 3x3 contact sheet image.
 */
export async function captureSnapshotImage(params: {
  inputPath: string;
  outputDir: string;
  mode: 'frame' | 'best_thumbnail' | 'contact_sheet';
  timestampSec?: number;
  duration: number;
  baseName: string;
}): Promise<{ filePath: string; fileName: string; contentType: string }> {
  const ffmpegPath = getFfmpegPath();
  const safeBase = params.baseName.replace(/[^a-zA-Z0-9._-]+/g, '_').slice(0, 50) || 'video';

  if (params.mode === 'frame') {
    const ts = Math.max(0, Math.min(params.duration, Number(params.timestampSec) || 0));
    const fileName = `${safeBase}_frame_${ts.toFixed(1)}s.png`;
    const filePath = path.join(params.outputDir, fileName);
    await execFileAsync(
      ffmpegPath,
      ['-y', '-ss', ts.toFixed(3), '-i', params.inputPath, '-frames:v', '1', filePath],
      { timeout: 20000, windowsHide: true }
    );
    return { filePath, fileName, contentType: 'image/png' };
  }

  if (params.mode === 'best_thumbnail') {
    const fileName = `${safeBase}_thumbnail.jpg`;
    const filePath = path.join(params.outputDir, fileName);
    await execFileAsync(
      ffmpegPath,
      [
        '-y',
        '-i',
        params.inputPath,
        '-vf',
        'thumbnail=n=100,scale=1280:-2',
        '-frames:v',
        '1',
        '-q:v',
        '2',
        filePath,
      ],
      { timeout: 30000, windowsHide: true }
    );
    return { filePath, fileName, contentType: 'image/jpeg' };
  }

  // Contact sheet 3x3 grid
  const fileName = `${safeBase}_contact_sheet.jpg`;
  const filePath = path.join(params.outputDir, fileName);
  const fpsVal = Math.max(0.05, 9 / Math.max(0.5, params.duration));
  await execFileAsync(
    ffmpegPath,
    [
      '-y',
      '-i',
      params.inputPath,
      '-vf',
      `fps=${fpsVal.toFixed(4)},scale=426:240:force_original_aspect_ratio=decrease,pad=426:240:(ow-iw)/2:(oh-ih)/2:color=#0f172a,tile=3x3:padding=8:margin=8:color=#0f172a`,
      '-frames:v',
      '1',
      '-q:v',
      '3',
      filePath,
    ],
    { timeout: 45000, windowsHide: true }
  );
  return { filePath, fileName, contentType: 'image/jpeg' };
}
