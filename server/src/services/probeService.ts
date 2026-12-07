import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs/promises';
import path from 'node:path';
import { getFfprobePath } from './ffmpegPaths.js';
import type { VideoMetadata } from '../types.js';

const execFileAsync = promisify(execFile);

interface FfprobeStream {
  codec_type?: string;
  codec_name?: string;
  width?: number;
  height?: number;
  avg_frame_rate?: string;
  r_frame_rate?: string;
  bit_rate?: string;
  duration?: string;
  disposition?: {
    attached_pic?: number;
  };
  tags?: {
    rotate?: string;
  };
  side_data_list?: Array<{
    side_data_type?: string;
    rotation?: number;
  }>;
}

interface FfprobeOutput {
  format?: {
    duration?: string;
    size?: string;
    bit_rate?: string;
  };
  streams?: FfprobeStream[];
}

function parseFrameRate(rateStr: string | undefined): number {
  if (!rateStr) return 30;
  const parts = rateStr.split('/');
  if (parts.length === 2) {
    const num = Number(parts[0]);
    const den = Number(parts[1]);
    if (den > 0 && Number.isFinite(num / den)) {
      return Number((num / den).toFixed(2));
    }
  }
  const single = Number(rateStr);
  return Number.isFinite(single) && single > 0 ? Number(single.toFixed(2)) : 30;
}

function extractRotation(stream: FfprobeStream): number {
  const tagRotate = Number(stream.tags?.rotate);
  if (Number.isFinite(tagRotate) && tagRotate !== 0) {
    return ((tagRotate % 360) + 360) % 360;
  }
  const displayMatrix = stream.side_data_list?.find(
    (s) => typeof s.rotation === 'number' && s.rotation !== 0
  );
  if (displayMatrix?.rotation) {
    return ((displayMatrix.rotation % 360) + 360) % 360;
  }
  return 0;
}

function isBrowserPlayable(filePath: string, videoCodec: string, audioCodec: string | null): boolean {
  const ext = path.extname(filePath).toLowerCase();
  const playableExts = new Set(['.mp4', '.m4v', '.webm', '.mov']);
  const playableVideo = new Set(['h264', 'vp8', 'vp9', 'av1']);
  const playableAudio = new Set(['aac', 'mp3', 'opus', 'vorbis', 'flac', 'pcm_s16le']);

  if (!playableExts.has(ext)) return false;
  if (!playableVideo.has(videoCodec.toLowerCase())) return false;
  if (audioCodec && !playableAudio.has(audioCodec.toLowerCase())) return false;
  return true;
}

/**
 * Inspects a media file via ffprobe and returns normalized metadata for UI & conversion planning.
 */
export async function probeVideoFile(
  filePath: string,
  jobId: string,
  originalName: string
): Promise<VideoMetadata> {
  const ffprobePath = getFfprobePath();
  const stat = await fs.stat(filePath);

  const { stdout } = await execFileAsync(ffprobePath, [
    '-v',
    'quiet',
    '-print_format',
    'json',
    '-show_format',
    '-show_streams',
    filePath,
  ]);

  const parsed = JSON.parse(stdout) as FfprobeOutput;
  const streams = parsed.streams ?? [];

  const videoStream = streams.find(
    (s) => s.codec_type === 'video' && s.disposition?.attached_pic !== 1
  );
  const audioStream = streams.find((s) => s.codec_type === 'audio') ?? null;

  if (!videoStream && !audioStream) {
    throw new Error('File tidak memiliki stream video maupun audio yang valid.');
  }

  const duration = Number(
    parsed.format?.duration ?? videoStream?.duration ?? audioStream?.duration ?? 0
  );
  if (!Number.isFinite(duration) || duration <= 0) {
    throw new Error('Durasi media tidak dapat dideteksi atau bernilai 0.');
  }

  const rawBitrate = Number(parsed.format?.bit_rate);
  const rawAudioBitrate = Number(audioStream?.bit_rate);
  const audioCodec = audioStream?.codec_name ?? null;

  // Audio-only file (e.g. MP3, WAV, M4A, OGG, FLAC for Track A2)
  if (!videoStream || !videoStream.width || !videoStream.height) {
    return {
      jobId,
      originalName,
      mediaType: 'audio',
      fileSizeBytes: stat.size,
      duration: Number(duration.toFixed(3)),
      width: 0,
      height: 0,
      displayWidth: 0,
      displayHeight: 0,
      rotation: 0,
      fps: 0,
      videoCodec: 'none',
      hasAudio: true,
      audioCodec,
      audioBitrateKbps:
        Number.isFinite(rawAudioBitrate) && rawAudioBitrate > 0
          ? Math.round(rawAudioBitrate / 1000)
          : null,
      bitrateKbps:
        Number.isFinite(rawBitrate) && rawBitrate > 0 ? Math.round(rawBitrate / 1000) : null,
      browserPlayable: true,
    };
  }

  const rotation = extractRotation(videoStream);
  const swapSides = rotation === 90 || rotation === 270;
  const displayWidth = swapSides ? videoStream.height : videoStream.width;
  const displayHeight = swapSides ? videoStream.width : videoStream.height;

  const videoCodec = videoStream.codec_name ?? 'unknown';

  return {
    jobId,
    originalName,
    mediaType: 'video',
    fileSizeBytes: stat.size,
    duration: Number(duration.toFixed(3)),
    width: videoStream.width,
    height: videoStream.height,
    displayWidth,
    displayHeight,
    rotation,
    fps: parseFrameRate(videoStream.avg_frame_rate || videoStream.r_frame_rate),
    videoCodec,
    hasAudio: audioStream !== null,
    audioCodec,
    audioBitrateKbps:
      Number.isFinite(rawAudioBitrate) && rawAudioBitrate > 0
        ? Math.round(rawAudioBitrate / 1000)
        : null,
    bitrateKbps:
      Number.isFinite(rawBitrate) && rawBitrate > 0 ? Math.round(rawBitrate / 1000) : null,
    browserPlayable: isBrowserPlayable(filePath, videoCodec, audioCodec),
  };
}
