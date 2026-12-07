import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { promisify } from 'node:util';
import { getFfmpegPath } from '../services/ffmpegPaths.js';
import { runSequenceConversion } from '../services/ffmpegService.js';
import { probeVideoFile } from '../services/probeService.js';
import {
  buildAnimatedExpr,
  buildAppliedAudioEffectsFilters,
  buildAppliedVideoEffectsFilters,
  calculateSequenceBitratePlan,
  type MediaSourceEntry,
} from '../services/sequenceCompiler.js';
import { DEFAULT_SUBTITLE_STYLE } from '../services/subtitleUtils.js';
import type { SequenceClipPayload, SequenceExportPayload } from '../types.js';

const execFileAsync = promisify(execFile);

describe('Effect Controls FFmpeg compiler unit tests', () => {
  it('builds animated FFmpeg expressions for Linear, Ease In/Out (Hermite), and Hold', () => {
    const expr = buildAnimatedExpr(
      [
        { time: 0, value: -20, interpolation: 'ease_in_out' },
        { time: 2, value: 20, interpolation: 'hold' },
        { time: 4, value: 0, interpolation: 'linear' },
      ],
      0,
      't'
    );
    assert.ok(expr);
    assert.ok(expr.includes('3*pow(')); // Hermite smoothstep
    assert.ok(expr.includes('20.0000')); // Hold plateau
  });

  it('compiles Lumetri Color, Gaussian Blur, Ultra Key, Crop, Film Grain & Audio DSP stacks', () => {
    const vFilters = buildAppliedVideoEffectsFilters([
      {
        id: 'f1',
        type: 'lumetri_color',
        category: 'video',
        name: 'Lumetri Color',
        enabled: true,
        params: { temperature: 25, contrast: 20, saturation: 120, vignette: -30, sharpen: 25 },
      },
      {
        id: 'f2',
        type: 'gaussian_blur',
        category: 'video',
        name: 'Gaussian Blur',
        enabled: true,
        params: { blurriness: 10, dimensions: 'both' },
      },
      {
        id: 'f3',
        type: 'ultra_key',
        category: 'video',
        name: 'Ultra Key',
        enabled: true,
        params: { keyColor: '#00ff00', similarity: 0.2, blend: 0.08, spillSuppression: 50 },
      },
      {
        id: 'f4',
        type: 'film_grain',
        category: 'video',
        name: 'Film Grain',
        enabled: false, // bypassed!
        params: { amount: 25 },
      },
    ]);

    assert.ok(vFilters.some((f) => f.startsWith('colortemperature=')));
    assert.ok(vFilters.some((f) => f.startsWith('eq=')));
    assert.ok(vFilters.some((f) => f.startsWith('vignette=')));
    assert.ok(vFilters.some((f) => f.startsWith('gblur=')));
    assert.ok(vFilters.some((f) => f.startsWith('chromakey=')));
    assert.ok(vFilters.some((f) => f.startsWith('despill=')));
    // Bypassed effect must NOT be emitted
    assert.ok(!vFilters.some((f) => f.startsWith('noise=')));

    const audioClip: SequenceClipPayload = {
      id: 'a1',
      kind: 'audio',
      trackId: 'A1',
      mediaJobId: 'j1',
      timelineStart: 0,
      sourceIn: 0,
      sourceOut: 3,
      speed: 1,
      opacity: 100,
      opacityKeyframes: [],
      volumeDb: 0,
      volumeKeyframes: [],
      transform: { scale: 100, posX: 0, posY: 0, rotate: 0, flipH: false, flipV: false },
      transitionIn: { type: 'none', duration: 0 },
      transitionOut: { type: 'none', duration: 0 },
      disabled: false,
      fixedAudio: {
        volumeEnabled: true,
        channelVolumeEnabled: true,
        leftDb: 0,
        rightDb: -3,
        pannerEnabled: true,
        balance: -40,
      },
      appliedEffects: [
        {
          id: 'ae1',
          type: 'parametric_eq',
          category: 'audio',
          name: 'Parametric EQ',
          enabled: true,
          params: { lowGain: 4, midFreq: 1600, midGain: 3, highGain: 2 },
        },
        {
          id: 'ae2',
          type: 'compressor',
          category: 'audio',
          name: 'Compressor',
          enabled: true,
          params: { threshold: -18, ratio: 4, attack: 10, release: 150, makeup: 2 },
        },
        {
          id: 'ae3',
          type: 'studio_echo',
          category: 'audio',
          name: 'Studio Echo',
          enabled: true,
          params: { delayMs: 220, decay: 0.35 },
        },
      ],
    };

    const aFilters = buildAppliedAudioEffectsFilters(audioClip);
    assert.ok(aFilters.some((f) => f.startsWith('pan=stereo|')));
    assert.ok(aFilters.some((f) => f.startsWith('equalizer=f=100')));
    assert.ok(aFilters.some((f) => f.startsWith('acompressor=')));
    assert.ok(aFilters.some((f) => f.startsWith('aecho=')));
  });
});

describe('Effect Controls real FFmpeg render integration', () => {
  let tempDir = '';
  let bgPath = '';
  let greenPath = '';

  before(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'mp4conv-ec-'));
    const ffmpegPath = getFfmpegPath();

    bgPath = path.join(tempDir, 'bg.mp4');
    await execFileAsync(ffmpegPath, [
      '-y',
      '-f',
      'lavfi',
      '-i',
      'testsrc2=size=640x360:rate=24:duration=3',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=440:duration=3',
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-b:a',
      '96k',
      bgPath,
    ]);

    // Green screen overlay clip (green background + moving testbox)
    greenPath = path.join(tempDir, 'green.mp4');
    await execFileAsync(ffmpegPath, [
      '-y',
      '-f',
      'lavfi',
      '-i',
      'color=c=0x00ff00:s=320x180:r=24:d=3',
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
      '-pix_fmt',
      'yuv420p',
      greenPath,
    ]);
  });

  after(async () => {
    if (tempDir) await fs.rm(tempDir, { recursive: true, force: true });
  });

  it('renders animated Motion keyframes, Lumetri Color, Mask, Ultra Key, Blend Mode, EQ, Panner & Echo via FFmpeg', async () => {
    const bgMeta = await probeVideoFile(bgPath, 'job-bg', 'bg.mp4');
    const greenMeta = await probeVideoFile(greenPath, 'job-green', 'green.mp4');

    const mediaMap = new Map<string, MediaSourceEntry>([
      ['job-bg', { filePath: bgPath, metadata: bgMeta }],
      ['job-green', { filePath: greenPath, metadata: greenMeta }],
    ]);

    const payload: SequenceExportPayload = {
      primaryJobId: 'job-bg',
      tracks: [
        { id: 'V2', kind: 'video', visible: true, muted: false, solo: false },
        { id: 'V1', kind: 'video', visible: true, muted: false, solo: false },
        { id: 'A1', kind: 'audio', visible: true, muted: false, solo: false },
      ],
      clips: [
        {
          id: 'v1-graded',
          kind: 'video',
          trackId: 'V1',
          mediaJobId: 'job-bg',
          timelineStart: 0,
          sourceIn: 0,
          sourceOut: 3,
          speed: 1,
          opacity: 100,
          opacityKeyframes: [],
          volumeDb: 0,
          volumeKeyframes: [],
          transform: { scale: 100, posX: 0, posY: 0, rotate: 0, flipH: false, flipV: false },
          transitionIn: { type: 'none', duration: 0 },
          transitionOut: { type: 'none', duration: 0 },
          disabled: false,
          fixedVideo: {
            motionEnabled: true,
            uniformScale: true,
            scaleWidth: 100,
            rotation: 0,
            anchorX: 0,
            anchorY: 0,
            opacityEnabled: true,
            blendMode: 'normal',
            mask: {
              shape: 'ellipse',
              x: 0.5,
              y: 0.5,
              w: 0.85,
              h: 0.85,
              feather: 8,
              expansion: 0,
              opacity: 100,
              inverted: false,
            },
            reverseSpeed: false,
          },
          appliedEffects: [
            {
              id: 'lum-1',
              type: 'lumetri_color',
              category: 'video',
              name: 'Lumetri Color',
              enabled: true,
              params: { temperature: 20, contrast: 18, saturation: 120, vignette: -25, sharpen: 15 },
            },
            {
              id: 'blur-1',
              type: 'gaussian_blur',
              category: 'video',
              name: 'Gaussian Blur',
              enabled: true,
              params: { blurriness: 4, dimensions: 'both' },
            },
          ],
        },
        {
          id: 'v2-keyed',
          kind: 'video',
          trackId: 'V2',
          mediaJobId: 'job-green',
          timelineStart: 0.3,
          sourceIn: 0,
          sourceOut: 2.2,
          speed: 1,
          opacity: 90,
          opacityKeyframes: [],
          volumeDb: 0,
          volumeKeyframes: [],
          transform: { scale: 45, posX: 0, posY: 0, rotate: 0, flipH: false, flipV: false },
          transitionIn: { type: 'none', duration: 0 },
          transitionOut: { type: 'none', duration: 0 },
          disabled: false,
          fixedVideo: {
            motionEnabled: true,
            uniformScale: true,
            scaleWidth: 45,
            rotation: 12,
            anchorX: 0,
            anchorY: 0,
            opacityEnabled: true,
            blendMode: 'screen',
            mask: { shape: 'none', x: 0.5, y: 0.5, w: 0.6, h: 0.6, feather: 0, expansion: 0, opacity: 100, inverted: false },
            reverseSpeed: false,
          },
          animatedProps: {
            'motion.posX': [
              { time: 0, value: -20, interpolation: 'ease_in_out' },
              { time: 2, value: 20, interpolation: 'linear' },
            ],
          },
          appliedEffects: [
            {
              id: 'uk-1',
              type: 'ultra_key',
              category: 'video',
              name: 'Ultra Key',
              enabled: true,
              params: { keyColor: '#00ff00', similarity: 0.2, blend: 0.08, spillSuppression: 40 },
            },
          ],
        },
        {
          id: 'a1-dsp',
          kind: 'audio',
          trackId: 'A1',
          mediaJobId: 'job-bg',
          timelineStart: 0,
          sourceIn: 0,
          sourceOut: 3,
          speed: 1,
          opacity: 100,
          opacityKeyframes: [],
          volumeDb: 0,
          volumeKeyframes: [],
          transform: { scale: 100, posX: 0, posY: 0, rotate: 0, flipH: false, flipV: false },
          transitionIn: { type: 'none', duration: 0 },
          transitionOut: { type: 'none', duration: 0 },
          disabled: false,
          fixedAudio: {
            volumeEnabled: true,
            channelVolumeEnabled: true,
            leftDb: 0,
            rightDb: -2,
            pannerEnabled: true,
            balance: -35,
          },
          animatedProps: {
            volume: [
              { time: 0, value: 0, interpolation: 'ease_in_out' },
              { time: 1.5, value: -8, interpolation: 'ease_in_out' },
              { time: 3, value: 0, interpolation: 'linear' },
            ],
          },
          appliedEffects: [
            {
              id: 'eq-1',
              type: 'parametric_eq',
              category: 'audio',
              name: 'Parametric EQ',
              enabled: true,
              params: { lowGain: 4, midFreq: 1400, midGain: 3, highGain: 2 },
            },
            {
              id: 'cmp-1',
              type: 'compressor',
              category: 'audio',
              name: 'Compressor',
              enabled: true,
              params: { threshold: -18, ratio: 4, attack: 10, release: 150, makeup: 2 },
            },
            {
              id: 'echo-1',
              type: 'studio_echo',
              category: 'audio',
              name: 'Studio Echo',
              enabled: true,
              params: { delayMs: 200, decay: 0.3 },
            },
          ],
        },
      ],
      workAreaIn: null,
      workAreaOut: null,
      settings: {
        resolutionPreset: 'original',
        preventUpscale: true,
        crop: { enabled: false, x: 0, y: 0, w: 1, h: 1, targetAspect: 'original', fill: 'crop', solidColor: '#000000' },
        effects: { stabilize: false, fadeIn: 0, fadeOut: 0, fps: 24 },
        audio: { mode: '128k', normalize: false, denoise: false },
        subtitleEnabled: false,
        subtitleFileName: null,
        subtitleStyle: DEFAULT_SUBTITLE_STYLE,
        output: {
          format: 'mp4',
          sizeMode: 'crf',
          crf: 26,
          strictMaxSize: true,
          useGpu: false,
          exportRange: 'entire',
          split: { enabled: false, mode: 'duration', maxDurationSec: 60, snapToMarkers: false },
        },
      },
    };

    const plan = calculateSequenceBitratePlan(payload, bgMeta);
    assert.equal(plan.feasible, true);

    const outPath = path.join(tempDir, 'ec_rendered.mp4');
    const res = await runSequenceConversion({
      payload,
      mediaMap,
      outputPath: outPath,
      passLogPrefix: path.join(tempDir, 'ec_pass'),
      plan,
      onProgress: () => undefined,
      onProcessSpawned: () => undefined,
      isCancelled: () => false,
    });

    assert.ok(res.outputSizeBytes > 4000, 'Rendered MP4 with Effect Controls must be valid');
    const outMeta = await probeVideoFile(outPath, 'ec-out', 'ec_rendered.mp4');
    assert.equal(outMeta.videoCodec, 'h264');
    assert.equal(outMeta.hasAudio, true);
    assert.ok(outMeta.duration >= 2.7 && outMeta.duration <= 3.3);
  });
});
