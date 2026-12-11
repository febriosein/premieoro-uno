import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { describe, it } from 'node:test';
import { promisify } from 'node:util';
import { getFfmpegPath } from '../services/ffmpegPaths.js';
import {
  buildShapeSourceFilter,
  calculateSequenceBitratePlan,
  compileSequenceFilterGraph,
  type MediaSourceEntry,
} from '../services/sequenceCompiler.js';
import { DEFAULT_SUBTITLE_STYLE } from '../services/subtitleUtils.js';
import type { SequenceClipPayload, SequenceExportPayload, ShapeStylePayload, VideoMetadata } from '../types.js';

const execFileAsync = promisify(execFile);
const W = 640;
const H = 360;

/** Renders the first frame of a filter graph ending in [out] and returns its raw RGBA bytes. */
async function renderRgba(graph: string, map = '[out]'): Promise<Buffer> {
  const { stdout } = await execFileAsync(
    getFfmpegPath(),
    ['-hide_banner', '-loglevel', 'error', '-filter_complex', graph, '-map', map, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgba', 'pipe:1'],
    { encoding: 'buffer', maxBuffer: 64 * 1024 * 1024 }
  );
  return stdout as unknown as Buffer;
}

function px(buf: Buffer, x: number, y: number): [number, number, number, number] {
  const i = (y * W + x) * 4;
  return [buf[i], buf[i + 1], buf[i + 2], buf[i + 3]];
}

function near(actual: number[], expected: number[], tol = 6) {
  assert.ok(
    actual.every((v, i) => Math.abs(v - expected[i]) <= tol),
    `pixel ${JSON.stringify(actual)} is not close to ${JSON.stringify(expected)}`
  );
}

const baseShape: ShapeStylePayload = {
  shape: 'rectangle',
  x: 0.25,
  y: 0.25,
  w: 0.5,
  h: 0.5,
  fillEnabled: true,
  fillColor: '#ff0000',
  fillOpacity: 1,
  strokeEnabled: true,
  strokeColor: '#ffffff',
  strokeWidth: 30, // 30 px at 1080p → 10 px at 360p
  cornerRadius: 0,
};

describe('Shape graphics (Rectangle / Ellipse tools)', () => {
  it('draws a filled rectangle with an inner stroke and a transparent outside', async () => {
    const buf = await renderRgba(`${buildShapeSourceFilter(baseShape, W, H, '25', 1)}[out]`);
    near(px(buf, 320, 180), [255, 0, 0, 255]); // centre = fill
    near(px(buf, 163, 180), [255, 255, 255, 255]); // 3 px inside the left edge = stroke
    near(px(buf, 175, 180), [255, 0, 0, 255]); // past the 10 px stroke = fill
    assert.equal(px(buf, 20, 20)[3], 0); // outside = transparent
    assert.equal(px(buf, 157, 180)[3], 0);
  });

  it('draws an ellipse (corners of its box stay transparent) and honours fill opacity', async () => {
    const buf = await renderRgba(
      `${buildShapeSourceFilter(
        { ...baseShape, shape: 'ellipse', strokeEnabled: false, fillColor: '#00ff00', fillOpacity: 0.5 },
        W,
        H,
        '25',
        1
      )}[out]`
    );
    near(px(buf, 320, 180), [0, 255, 0, 128]);
    assert.equal(px(buf, 165, 95)[3], 0); // inside the bounding box, outside the ellipse
  });

  it('rounds rectangle corners', async () => {
    const buf = await renderRgba(
      `${buildShapeSourceFilter({ ...baseShape, strokeEnabled: false, cornerRadius: 120 }, W, H, '25', 1)}[out]`
    );
    assert.equal(px(buf, 161, 91)[3], 0); // the very corner is cut away
    near(px(buf, 200, 180), [255, 0, 0, 255]);
  });

  it('composites a shape clip through the layer pipeline (motion + opacity) in a real export graph', async () => {
    const meta: VideoMetadata = {
      jobId: 'job-v1',
      originalName: 'clip.mp4',
      mediaType: 'video',
      fileSizeBytes: 100_000,
      duration: 5,
      width: W,
      height: H,
      displayWidth: W,
      displayHeight: H,
      rotation: 0,
      fps: 25,
      videoCodec: 'h264',
      audioCodec: 'aac',
      hasAudio: false,
      bitrateKbps: 500,
      audioBitrateKbps: 0,
      containerFormat: 'mp4',
    };
    const shapeClip: SequenceClipPayload = {
      id: 'shape-1',
      trackId: 'V2',
      kind: 'text',
      mediaJobId: null,
      timelineStart: 0,
      sourceIn: 0,
      sourceOut: 2,
      speed: 1,
      disabled: false,
      opacity: 50,
      opacityKeyframes: [],
      volumeDb: 0,
      volumeKeyframes: [],
      // Motion: moved 25% of the frame to the right
      transform: { scale: 100, posX: 25, posY: 0, rotate: 0, flipH: false, flipV: false },
      transitionIn: { type: 'none', duration: 0 },
      transitionOut: { type: 'none', duration: 0 },
      shapeStyle: { ...baseShape, strokeEnabled: false, fillColor: '#0000ff' },
    };
    const payload: SequenceExportPayload = {
      primaryJobId: 'job-v1',
      tracks: [
        { id: 'V2', kind: 'video', visible: true, muted: false, solo: false },
        { id: 'V1', kind: 'video', visible: true, muted: false, solo: false },
      ],
      clips: [shapeClip],
      workAreaIn: null,
      workAreaOut: null,
      settings: {
        resolutionPreset: 'original',
        preventUpscale: true,
        crop: { enabled: false, x: 0, y: 0, w: 1, h: 1, targetAspect: 'original', fill: 'crop', solidColor: '#000000' },
        effects: { stabilize: false, fadeIn: 0, fadeOut: 0, fps: 25 },
        audio: { removeAudio: true, bitrateKbps: 96, normalize: false, denoise: false },
        subtitleEnabled: false,
        subtitleFileName: null,
        subtitleStyle: DEFAULT_SUBTITLE_STYLE,
        output: {
          format: 'mp4',
          sizeMode: 'quality',
          crf: 26,
          strictMaxSize: true,
          useGpu: false,
          exportRange: 'entire',
          split: { enabled: false, mode: 'duration', maxDurationSec: 60, snapToMarkers: false },
        },
      },
    };
    const mediaMap = new Map<string, MediaSourceEntry>([['job-v1', { filePath: 'unused.mp4', metadata: meta }]]);
    const plan = calculateSequenceBitratePlan(payload, meta);
    const compiled = compileSequenceFilterGraph({ payload, mediaMap, plan, includeAudioStream: false, outputPixFmt: 'rgba' });

    assert.ok(compiled.filterComplex.includes('geq=r='), 'shape is generated with geq');
    assert.equal(compiled.inputCount, 0, 'a shape needs no media input');

    const buf = await renderRgba(compiled.filterComplex, compiled.videoMap ?? '[vout]');
    // The 320 px wide box (160..480) moved right by 160 px → 320..640, at 50% over black.
    near(px(buf, 400, 180), [0, 0, 128, 255], 8);
    near(px(buf, 240, 180), [0, 0, 0, 255], 8); // where the box was before the move
  });
});
