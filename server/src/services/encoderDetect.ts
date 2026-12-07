import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { HardwareEncoderInfo } from '../types.js';
import { getFfmpegPath } from './ffmpegPaths.js';

const execFileAsync = promisify(execFile);

let cachedHwInfo: HardwareEncoderInfo | null = null;

async function probeEncoderWorks(ffmpegPath: string, encoderName: string): Promise<boolean> {
  const nullTarget = process.platform === 'win32' ? 'NUL' : '/dev/null';
  try {
    await execFileAsync(
      ffmpegPath,
      [
        '-hide_banner',
        '-loglevel',
        'error',
        '-f',
        'lavfi',
        '-i',
        'color=c=black:s=256x256:d=0.1:r=10',
        '-frames:v',
        '2',
        '-c:v',
        encoderName,
        '-f',
        'null',
        nullTarget,
      ],
      { timeout: 6000, windowsHide: true }
    );
    return true;
  } catch {
    return false;
  }
}

/**
 * Probes hardware-accelerated H.264 / HEVC encoders at startup by running
 * a tiny synthetic 2-frame test encode so only genuinely usable GPUs are reported.
 */
export async function detectHardwareEncoders(): Promise<HardwareEncoderInfo> {
  if (cachedHwInfo) return cachedHwInfo;

  const ffmpegPath = getFfmpegPath();
  const h264Candidates: Array<{ name: string; label: string; hevc: string }> = [
    { name: 'h264_nvenc', label: 'NVIDIA NVENC', hevc: 'hevc_nvenc' },
    { name: 'h264_amf', label: 'AMD AMF', hevc: 'hevc_amf' },
    { name: 'h264_qsv', label: 'Intel QuickSync', hevc: 'hevc_qsv' },
  ];

  const detectedEncoders: string[] = [];
  let chosenH264 = 'libx264';
  let chosenHevc: string | null = null;
  let chosenLabel = 'CPU (libx264)';

  for (const candidate of h264Candidates) {
    const ok = await probeEncoderWorks(ffmpegPath, candidate.name);
    if (ok) {
      detectedEncoders.push(candidate.name);
      if (chosenH264 === 'libx264') {
        chosenH264 = candidate.name;
        chosenLabel = candidate.label;
        const hevcOk = await probeEncoderWorks(ffmpegPath, candidate.hevc);
        if (hevcOk) {
          chosenHevc = candidate.hevc;
          detectedEncoders.push(candidate.hevc);
        }
      }
    }
  }

  cachedHwInfo = {
    available: chosenH264 !== 'libx264',
    h264Encoder: chosenH264,
    hevcEncoder: chosenHevc,
    label: chosenLabel,
    detectedEncoders,
  };

  return cachedHwInfo;
}

export function getCachedHardwareEncoderInfo(): HardwareEncoderInfo {
  return (
    cachedHwInfo ?? {
      available: false,
      h264Encoder: 'libx264',
      hevcEncoder: null,
      label: 'CPU (libx264)',
      detectedEncoders: [],
    }
  );
}
