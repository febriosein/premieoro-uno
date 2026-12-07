import fs from 'node:fs';
import type {
  BitratePlan,
  EditDecisionList,
  TextPosition,
  VideoMetadata,
} from '../types.js';
import { isAudioOnlyFormat, toEvenDimension } from './bitrateCalculator.js';

export interface FilterGraphOptions {
  inputPath: string;
  edl: EditDecisionList;
  metadata: VideoMetadata;
  plan: BitratePlan;
  includeAudioStream: boolean;
  vidstabTrfPath?: string | null;
  subtitlePath?: string | null;
  overrideOutputWidth?: number;
  overrideOutputHeight?: number;
}

export interface BuiltFilterGraph {
  inputArgs: string[];
  filterComplex: string | null;
  videoMap: string | null;
  audioMap: string | null;
}

/**
 * Escapes file paths for FFmpeg filter arguments (drawtext fontfile, subtitles, vidstab).
 * Converts backslashes to forward slashes and escapes drive colons & quotes.
 */
export function escapeFfmpegFilterPath(filePath: string): string {
  return filePath
    .replace(/\\/g, '/')
    .replace(/:/g, '\\:')
    .replace(/'/g, "\\'");
}

/**
 * Escapes user text for FFmpeg drawtext filter.
 */
export function escapeDrawtext(text: string): string {
  return text
    .replace(/\\/g, '\\\\')
    .replace(/:/g, '\\:')
    .replace(/'/g, "\\'")
    .replace(/%/g, '\\%')
    .replace(/[\r\n]+/g, ' ');
}

/**
 * Builds chained FFmpeg atempo filters for speeds outside [0.5, 2.0].
 */
export function buildAtempoFilters(speed: number): string[] {
  const filters: string[] = [];
  let remaining = Math.min(4, Math.max(0.25, speed));

  while (remaining > 2.0 + 1e-6) {
    filters.push('atempo=2.0');
    remaining /= 2.0;
  }
  while (remaining < 0.5 - 1e-6) {
    filters.push('atempo=0.5');
    remaining /= 0.5;
  }
  if (Math.abs(remaining - 1.0) > 0.001) {
    const formatted =
      Math.abs(remaining - 2.0) < 0.001
        ? '2.0'
        : Math.abs(remaining - 0.5) < 0.001
        ? '0.5'
        : remaining.toFixed(4);
    filters.push(`atempo=${formatted}`);
  }
  return filters;
}

function resolveSystemFontPath(): string | null {
  const candidates =
    process.platform === 'win32'
      ? [
          'C:/Windows/Fonts/segoeui.ttf',
          'C:/Windows/Fonts/arial.ttf',
          'C:/Windows/Fonts/calibri.ttf',
        ]
      : [
          '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
          '/System/Library/Fonts/Helvetica.ttc',
        ];

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
}

function getTextPositionExpr(position: TextPosition): { x: string; y: string } {
  switch (position) {
    case 'top-left':
      return { x: '24', y: '24' };
    case 'top-center':
      return { x: '(w-text_w)/2', y: '24' };
    case 'top-right':
      return { x: 'w-text_w-24', y: '24' };
    case 'center':
      return { x: '(w-text_w)/2', y: '(h-text_h)/2' };
    case 'bottom-left':
      return { x: '24', y: 'h-text_h-24' };
    case 'bottom-center':
      return { x: '(w-text_w)/2', y: 'h-text_h-24' };
    case 'bottom-right':
    default:
      return { x: 'w-text_w-24', y: 'h-text_h-24' };
  }
}

function normalizeHexForFfmpeg(hex: string | undefined, fallback = '000000'): string {
  const clean = (hex ?? '').replace(/^#/, '');
  return /^[0-9a-fA-F]{6}$/.test(clean) ? `0x${clean}` : `0x${fallback}`;
}

/**
 * Pure builder translating an EditDecisionList into FFmpeg input args,
 * -filter_complex graph, and output stream maps.
 */
export function buildFilterGraph(opts: FilterGraphOptions): BuiltFilterGraph {
  const { edl, metadata, plan, inputPath, includeAudioStream } = opts;
  const audioOnly = isAudioOnlyFormat(edl.output.format);
  const hasAudio = includeAudioStream && metadata.hasAudio;
  const segments = edl.segments;
  const multiSegment = segments.length > 1;

  const inputArgs: string[] = ['-y'];
  const chains: string[] = [];

  let currentVideoLabel = '0:v';
  let currentAudioLabel = '0:a';

  // 1. Input seeking vs multi-segment trim/concat
  if (!multiSegment && segments.length === 1) {
    const seg = segments[0];
    if (seg.start > 0) {
      inputArgs.push('-ss', seg.start.toFixed(3));
    }
    inputArgs.push('-i', inputPath);
    inputArgs.push('-t', (seg.end - seg.start).toFixed(3));
  } else {
    inputArgs.push('-i', inputPath);

    const concatInputs: string[] = [];
    segments.forEach((seg, idx) => {
      if (!audioOnly) {
        chains.push(
          `[0:v]trim=start=${seg.start.toFixed(3)}:end=${seg.end.toFixed(3)},setpts=PTS-STARTPTS[vseg${idx}]`
        );
        concatInputs.push(`[vseg${idx}]`);
      }
      if (hasAudio) {
        chains.push(
          `[0:a]atrim=start=${seg.start.toFixed(3)}:end=${seg.end.toFixed(3)},asetpts=PTS-STARTPTS[aseg${idx}]`
        );
        concatInputs.push(`[aseg${idx}]`);
      }
    });

    if (audioOnly) {
      chains.push(`${concatInputs.join('')}concat=n=${segments.length}:v=0:a=1[acat]`);
      currentAudioLabel = 'acat';
    } else if (hasAudio) {
      chains.push(`${concatInputs.join('')}concat=n=${segments.length}:v=1:a=1[vcat][acat]`);
      currentVideoLabel = 'vcat';
      currentAudioLabel = 'acat';
    } else {
      chains.push(`${concatInputs.join('')}concat=n=${segments.length}:v=1:a=0[vcat]`);
      currentVideoLabel = 'vcat';
    }
  }

  // 2. Video processing chain
  let finalVideoMap: string | null = null;
  if (!audioOnly) {
    const outW = opts.overrideOutputWidth ?? plan.outputWidth;
    const outH = opts.overrideOutputHeight ?? plan.outputHeight;

    const preReframeFilters: string[] = [];

    // Stabilization transform (Stage 2 when trf file was generated)
    if (edl.effects.stabilize && opts.vidstabTrfPath) {
      const escapedTrf = escapeFfmpegFilterPath(opts.vidstabTrfPath);
      preReframeFilters.push(
        `vidstabtransform=input='${escapedTrf}':smoothing=10:zoom=0:optzoom=1`
      );
    }

    // Explicit crop box (normalized -> source display pixels)
    if (edl.crop.enabled) {
      const pxW = toEvenDimension(Math.min(metadata.displayWidth, metadata.displayWidth * edl.crop.w));
      const pxH = toEvenDimension(Math.min(metadata.displayHeight, metadata.displayHeight * edl.crop.h));
      const pxX = Math.max(
        0,
        Math.min(metadata.displayWidth - pxW, Math.round(metadata.displayWidth * edl.crop.x))
      );
      const pxY = Math.max(
        0,
        Math.min(metadata.displayHeight - pxH, Math.round(metadata.displayHeight * edl.crop.y))
      );
      preReframeFilters.push(`crop=${pxW}:${pxH}:${pxX}:${pxY}`);
    }

    // Rotation & flip
    if (edl.transform.rotate === 90) {
      preReframeFilters.push('transpose=1');
    } else if (edl.transform.rotate === 180) {
      preReframeFilters.push('transpose=1', 'transpose=1');
    } else if (edl.transform.rotate === 270) {
      preReframeFilters.push('transpose=2');
    }
    if (edl.transform.flipH) preReframeFilters.push('hflip');
    if (edl.transform.flipV) preReframeFilters.push('vflip');

    let workingLabel = currentVideoLabel;
    if (preReframeFilters.length > 0) {
      chains.push(`[${workingLabel}]${preReframeFilters.join(',')}[vpre]`);
      workingLabel = 'vpre';
    }

    // Reframe / scale to target output dimensions
    const needsReframe =
      edl.crop.targetAspect !== 'original' && edl.crop.targetAspect !== 'free';

    if (needsReframe && edl.crop.fill === 'blur') {
      chains.push(`[${workingLabel}]split=2[bg_in][fg_in]`);
      chains.push(
        `[bg_in]scale=${outW}:${outH}:force_original_aspect_ratio=increase,crop=${outW}:${outH},boxblur=20:5[bg]`
      );
      chains.push(
        `[fg_in]scale=${outW}:${outH}:force_original_aspect_ratio=decrease[fg]`
      );
      chains.push(`[bg][fg]overlay=(W-w)/2:(H-h)/2,setsar=1[vscaled]`);
      workingLabel = 'vscaled';
    } else if (needsReframe && edl.crop.fill === 'solid') {
      const hexColor = normalizeHexForFfmpeg(edl.crop.solidColor, '000000');
      chains.push(
        `[${workingLabel}]scale=${outW}:${outH}:force_original_aspect_ratio=decrease,pad=${outW}:${outH}:(ow-iw)/2:(oh-ih)/2:color=${hexColor},setsar=1[vscaled]`
      );
      workingLabel = 'vscaled';
    } else if (needsReframe) {
      // Fill mode 'crop': fill canvas proportionally then center crop
      chains.push(
        `[${workingLabel}]scale=${outW}:${outH}:force_original_aspect_ratio=increase,crop=${outW}:${outH},setsar=1[vscaled]`
      );
      workingLabel = 'vscaled';
    } else {
      chains.push(`[${workingLabel}]scale=${outW}:${outH},setsar=1[vscaled]`);
      workingLabel = 'vscaled';
    }

    const postScaleFilters: string[] = [];

    // Speed adjustment
    const speed = edl.transform.speed || 1;
    if (Math.abs(speed - 1) > 0.001) {
      postScaleFilters.push(`setpts=PTS/${speed.toFixed(4)}`);
    }

    // FPS target
    if (edl.effects.fps && edl.effects.fps > 0) {
      postScaleFilters.push(`fps=${edl.effects.fps}`);
    }

    // Video fade in / fade out
    if (edl.effects.fadeIn > 0) {
      postScaleFilters.push(`fade=t=in:st=0:d=${edl.effects.fadeIn.toFixed(2)}`);
    }
    if (edl.effects.fadeOut > 0 && plan.outputDuration > edl.effects.fadeOut) {
      const fadeOutStart = Math.max(0, plan.outputDuration - edl.effects.fadeOut);
      postScaleFilters.push(
        `fade=t=out:st=${fadeOutStart.toFixed(2)}:d=${edl.effects.fadeOut.toFixed(2)}`
      );
    }

    // Subtitle burn-in (libass)
    if (edl.subtitle.enabled && opts.subtitlePath) {
      const escapedSub = escapeFfmpegFilterPath(opts.subtitlePath);
      postScaleFilters.push(`subtitles='${escapedSub}'`);
    }

    // Text watermark overlay
    if (edl.overlay.enabled && edl.overlay.text.trim().length > 0) {
      const pos = getTextPositionExpr(edl.overlay.position);
      const escapedText = escapeDrawtext(edl.overlay.text.trim());
      const color = normalizeHexForFfmpeg(edl.overlay.color, 'ffffff');
      const alpha = edl.overlay.opacity.toFixed(2);
      const fontPath = resolveSystemFontPath();
      const fontPart = fontPath ? `fontfile='${escapeFfmpegFilterPath(fontPath)}':` : '';
      const boxPart = edl.overlay.boxBg
        ? `:box=1:boxcolor=black@0.45:boxborderw=10`
        : '';

      postScaleFilters.push(
        `drawtext=${fontPart}text='${escapedText}':fontsize=${edl.overlay.fontSize}:fontcolor=${color}@${alpha}:x=${pos.x}:y=${pos.y}${boxPart}`
      );
    }

    if (postScaleFilters.length > 0) {
      chains.push(`[${workingLabel}]${postScaleFilters.join(',')}[vout]`);
      finalVideoMap = '[vout]';
    } else {
      finalVideoMap = `[${workingLabel}]`;
    }
  }

  // 3. Audio processing chain
  let finalAudioMap: string | null = null;
  if (hasAudio) {
    const audioFilters: string[] = [];

    if (edl.audio.denoise) {
      audioFilters.push('afftdn=nf=-25');
    }
    if (edl.audio.normalize) {
      audioFilters.push('loudnorm=I=-16:TP=-1.5:LRA=11');
    }

    const speed = edl.transform.speed || 1;
    if (Math.abs(speed - 1) > 0.001) {
      audioFilters.push(...buildAtempoFilters(speed));
    }

    if (edl.effects.fadeIn > 0) {
      audioFilters.push(`afade=t=in:st=0:d=${edl.effects.fadeIn.toFixed(2)}`);
    }
    if (edl.effects.fadeOut > 0 && plan.outputDuration > edl.effects.fadeOut) {
      const fadeOutStart = Math.max(0, plan.outputDuration - edl.effects.fadeOut);
      audioFilters.push(
        `afade=t=out:st=${fadeOutStart.toFixed(2)}:d=${edl.effects.fadeOut.toFixed(2)}`
      );
    }

    if (audioFilters.length > 0) {
      chains.push(`[${currentAudioLabel}]${audioFilters.join(',')}[aout]`);
      finalAudioMap = '[aout]';
    } else if (multiSegment) {
      finalAudioMap = `[${currentAudioLabel}]`;
    } else {
      finalAudioMap = '0:a:0';
    }
  }

  return {
    inputArgs,
    filterComplex: chains.length > 0 ? chains.join(';') : null,
    videoMap: finalVideoMap,
    audioMap: finalAudioMap,
  };
}
