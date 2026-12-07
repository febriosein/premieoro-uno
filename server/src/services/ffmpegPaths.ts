import { createRequire } from 'node:module';
import fs from 'node:fs';

const require = createRequire(import.meta.url);

let cachedFfmpegPath: string | null = null;
let cachedFfprobePath: string | null = null;

/**
 * Resolves the FFmpeg binary path, preferring bundled ffmpeg-static (with libx264)
 * and falling back to system PATH `ffmpeg` if unavailable.
 */
export function getFfmpegPath(): string {
  if (cachedFfmpegPath) return cachedFfmpegPath;

  try {
    const staticPath = require('ffmpeg-static') as string | null;
    if (staticPath && fs.existsSync(staticPath)) {
      cachedFfmpegPath = staticPath;
      return cachedFfmpegPath;
    }
  } catch {
    // Fallback to PATH
  }

  cachedFfmpegPath = 'ffmpeg';
  return cachedFfmpegPath;
}

/**
 * Resolves the FFprobe binary path, preferring bundled ffprobe-static
 * and falling back to system PATH `ffprobe` if unavailable.
 */
export function getFfprobePath(): string {
  if (cachedFfprobePath) return cachedFfprobePath;

  try {
    const mod = require('ffprobe-static') as { path?: string };
    if (mod?.path && fs.existsSync(mod.path)) {
      cachedFfprobePath = mod.path;
      return cachedFfprobePath;
    }
  } catch {
    // Fallback to PATH
  }

  cachedFfprobePath = 'ffprobe';
  return cachedFfprobePath;
}
