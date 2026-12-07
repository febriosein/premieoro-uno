import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { promisify } from 'node:util';
import { getFfmpegPath } from '../services/ffmpegPaths.js';
import {
  generateSequenceComparisonSample,
  runSequenceConversion,
} from '../services/ffmpegService.js';
import { probeVideoFile } from '../services/probeService.js';
import {
  buildOpacityKeyframeExpr,
  buildVolumeKeyframeExpr,
  calculateSequenceBitratePlan,
  compileSequenceFilterGraph,
  computeSequenceWindow,
  type MediaSourceEntry,
} from '../services/sequenceCompiler.js';
import { DEFAULT_SUBTITLE_STYLE } from '../services/subtitleUtils.js';
import type { SequenceExportPayload, VideoMetadata } from '../types.js';

const execFileAsync = promisify(execFile);

function makeBasePayload(overrides?: Partial<SequenceExportPayload>): SequenceExportPayload {
  return {
    primaryJobId: 'job-v1',
    tracks: [
      { id: 'V3', kind: 'video', visible: true, muted: false, solo: false },
      { id: 'V2', kind: 'video', visible: true, muted: false, solo: false },
      { id: 'V1', kind: 'video', visible: true, muted: false, solo: false },
      { id: 'A1', kind: 'audio', visible: true, muted: false, solo: false },
      { id: 'A2', kind: 'audio', visible: true, muted: false, solo: false },
    ],
    clips: [],
    workAreaIn: null,
    workAreaOut: null,
    settings: {
      resolutionPreset: 'original',
      preventUpscale: true,
      crop: {
        enabled: false,
        x: 0,
        y: 0,
        w: 1,
        h: 1,
        targetAspect: 'original',
        fill: 'crop',
        solidColor: '#000000',
      },
      effects: { stabilize: false, fadeIn: 0, fadeOut: 0, fps: 24 },
      audio: { removeAudio: false, bitrateKbps: 96, normalize: false, denoise: false },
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
    ...overrides,
  };
}

describe('sequenceCompiler unit tests', () => {
  it('computes sequence window for entire sequence and workArea in_out range', () => {
    const payload = makeBasePayload({
      clips: [
        {
          id: 'c1',
          trackId: 'V1',
          kind: 'video',
          mediaJobId: 'job-v1',
          timelineStart: 0,
          sourceIn: 0,
          sourceOut: 4,
          speed: 1,
          disabled: false,
          opacity: 100,
          opacityKeyframes: [],
          volumeDb: 0,
          volumeKeyframes: [],
          transform: { scale: 100, posX: 0, posY: 0, rotate: 0, flipH: false, flipV: false },
          transitionIn: { type: 'none', duration: 0 },
          transitionOut: { type: 'none', duration: 0 },
        },
        {
          id: 'c2',
          trackId: 'V1',
          kind: 'video',
          mediaJobId: 'job-v1',
          timelineStart: 4,
          sourceIn: 0,
          sourceOut: 6,
          speed: 2, // 3s on timeline -> ends at 7s
          disabled: false,
          opacity: 100,
          opacityKeyframes: [],
          volumeDb: 0,
          volumeKeyframes: [],
          transform: { scale: 100, posX: 0, posY: 0, rotate: 0, flipH: false, flipV: false },
          transitionIn: { type: 'none', duration: 0 },
          transitionOut: { type: 'none', duration: 0 },
        },
      ],
      workAreaIn: 1.5,
      workAreaOut: 5.5,
    });

    const entire = computeSequenceWindow(payload);
    assert.equal(entire.start, 0);
    assert.equal(entire.end, 7);
    assert.equal(entire.duration, 7);

    const inOutPayload = makeBasePayload({
      ...payload,
      settings: {
        ...payload.settings,
        output: { ...payload.settings.output, exportRange: 'in_out' },
      },
    });
    const inOut = computeSequenceWindow(inOutPayload);
    assert.equal(inOut.start, 1.5);
    assert.equal(inOut.end, 5.5);
    assert.equal(inOut.duration, 4);
  });

  it('generates piecewise linear Pen Tool volume & opacity keyframe expressions', () => {
    assert.equal(buildVolumeKeyframeExpr([], 0), null);
    assert.equal(buildVolumeKeyframeExpr([], -6), '-6.0dB');

    const expr = buildVolumeKeyframeExpr(
      [
        { id: 'k1', time: 0, value: 0 },
        { id: 'k2', time: 2, value: -12 },
        { id: 'k3', time: 4, value: 0 },
      ],
      0
    );
    assert.ok(expr?.startsWith('pow(10,('));
    assert.ok(expr?.includes('if(lt(t,2.000)'));

    const opExpr = buildOpacityKeyframeExpr(
      [
        { id: 'o1', time: 0, value: 100 },
        { id: 'o2', time: 1, value: 50 },
      ],
      100
    );
    assert.ok(opExpr?.startsWith('clip('));
    assert.ok(opExpr?.includes('if(lt(T,1.000)'));
  });

  it('respects Track Mute/Solo and Track Visibility in compiled filter graph', () => {
    const fakeMeta: VideoMetadata = {
      jobId: 'job-v1',
      originalName: 'clip.mp4',
      mediaType: 'video',
      fileSizeBytes: 100_000,
      duration: 5,
      width: 640,
      height: 360,
      displayWidth: 640,
      displayHeight: 360,
      rotation: 0,
      fps: 24,
      videoCodec: 'h264',
      audioCodec: 'aac',
      hasAudio: true,
      bitrateKbps: 500,
      audioBitrateKbps: 96,
      containerFormat: 'mp4',
    };
    const mediaMap = new Map<string, MediaSourceEntry>([
      ['job-v1', { filePath: '/tmp/v1.mp4', metadata: fakeMeta }],
      ['job-bgm', { filePath: '/tmp/bgm.mp3', metadata: { ...fakeMeta, jobId: 'job-bgm', mediaType: 'audio' } }],
    ]);

    const payload = makeBasePayload({
      tracks: [
        { id: 'V3', kind: 'video', visible: false, muted: false, solo: false }, // hidden!
        { id: 'V2', kind: 'video', visible: true, muted: false, solo: false },
        { id: 'V1', kind: 'video', visible: true, muted: false, solo: false },
        { id: 'A1', kind: 'audio', visible: true, muted: false, solo: false }, // not soloed
        { id: 'A2', kind: 'audio', visible: true, muted: false, solo: true }, // SOLO!
      ],
      clips: [
        {
          id: 'v1-1',
          trackId: 'V1',
          kind: 'video',
          mediaJobId: 'job-v1',
          timelineStart: 0,
          sourceIn: 0,
          sourceOut: 3,
          speed: 1,
          disabled: false,
          opacity: 100,
          opacityKeyframes: [],
          volumeDb: 0,
          volumeKeyframes: [],
          transform: { scale: 100, posX: 0, posY: 0, rotate: 0, flipH: false, flipV: false },
          transitionIn: { type: 'none', duration: 0 },
          transitionOut: { type: 'none', duration: 0 },
        },
        {
          id: 't1',
          trackId: 'V3',
          kind: 'text',
          mediaJobId: null,
          timelineStart: 0,
          sourceIn: 0,
          sourceOut: 2,
          speed: 1,
          disabled: false,
          opacity: 100,
          opacityKeyframes: [],
          volumeDb: 0,
          volumeKeyframes: [],
          transform: { scale: 100, posX: 0, posY: 0, rotate: 0, flipH: false, flipV: false },
          transitionIn: { type: 'none', duration: 0 },
          transitionOut: { type: 'none', duration: 0 },
          titleStyle: {
            text: 'Hidden Title',
            position: 'center',
            fontSize: 32,
            color: '#ffffff',
            opacity: 1,
            boxBg: true,
          },
        },
        {
          id: 'a1-1',
          trackId: 'A1',
          kind: 'audio',
          mediaJobId: 'job-v1',
          timelineStart: 0,
          sourceIn: 0,
          sourceOut: 3,
          speed: 1,
          disabled: false,
          opacity: 100,
          opacityKeyframes: [],
          volumeDb: 0,
          volumeKeyframes: [],
          transform: { scale: 100, posX: 0, posY: 0, rotate: 0, flipH: false, flipV: false },
          transitionIn: { type: 'none', duration: 0 },
          transitionOut: { type: 'none', duration: 0 },
        },
        {
          id: 'a2-1',
          trackId: 'A2',
          kind: 'audio',
          mediaJobId: 'job-bgm',
          timelineStart: 0,
          sourceIn: 0,
          sourceOut: 3,
          speed: 1,
          disabled: false,
          opacity: 100,
          opacityKeyframes: [],
          volumeDb: -3,
          volumeKeyframes: [],
          transform: { scale: 100, posX: 0, posY: 0, rotate: 0, flipH: false, flipV: false },
          transitionIn: { type: 'none', duration: 0 },
          transitionOut: { type: 'none', duration: 0 },
        },
      ],
    });

    const plan = calculateSequenceBitratePlan(payload, fakeMeta);
    const compiled = compileSequenceFilterGraph({
      payload,
      mediaMap,
      plan,
      includeAudioStream: true,
    });

    // V3 is hidden so drawtext must NOT appear
    assert.ok(!compiled.filterComplex.includes('Hidden Title'));
    // Only A2 is soloed, so amix should mix abase + 1 audio clip (inputs=2), not 3
    assert.ok(compiled.filterComplex.includes('amix=inputs=2'));
    assert.ok(compiled.filterComplex.includes('volume=-3.0dB'));
  });
});

describe('Multi-track Premiere Sequence FFmpeg integration', () => {
  let tempDir = '';
  let vid1Path = '';
  let vid2Path = '';
  let bgmPath = '';

  before(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'mp4conv-seq-'));
    const ffmpegPath = getFfmpegPath();

    // Video 1: 4s 640x360 testsrc + 440Hz sine
    vid1Path = path.join(tempDir, 'vid1.mp4');
    await execFileAsync(ffmpegPath, [
      '-y',
      '-f',
      'lavfi',
      '-i',
      'testsrc2=size=640x360:rate=24:duration=4',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=440:duration=4',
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
      vid1Path,
    ]);

    // Video 2: 4s 640x360 smptebars + 880Hz sine
    vid2Path = path.join(tempDir, 'vid2.mp4');
    await execFileAsync(ffmpegPath, [
      '-y',
      '-f',
      'lavfi',
      '-i',
      'smptebars=size=640x360:rate=24:duration=4',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=880:duration=4',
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
      vid2Path,
    ]);

    // Standalone Audio MP3: 5s 220Hz sine
    bgmPath = path.join(tempDir, 'bgm.mp3');
    await execFileAsync(ffmpegPath, [
      '-y',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=220:duration=5',
      '-c:a',
      'libmp3lame',
      '-b:a',
      '128k',
      bgmPath,
    ]);
  });

  after(async () => {
    if (tempDir) {
      await fs.rm(tempDir, { recursive: true, force: true });
    }
  });

  it('probes standalone audio-only MP3 with mediaType=audio', async () => {
    const meta = await probeVideoFile(bgmPath, 'job-bgm', 'bgm.mp3');
    assert.equal(meta.mediaType, 'audio');
    assert.equal(meta.hasAudio, true);
    assert.equal(meta.width, 0);
    assert.equal(meta.height, 0);
    assert.ok(meta.duration > 4.5 && meta.duration < 5.5);
  });

  it('compiles & renders multi-track V1+V2(PiP+OpacityKF)+V3(Title)+A1+A2(VolumeKF) within strict 800KB target', async () => {
    const meta1 = await probeVideoFile(vid1Path, 'job-v1', 'vid1.mp4');
    const meta2 = await probeVideoFile(vid2Path, 'job-v2', 'vid2.mp4');
    const metaBgm = await probeVideoFile(bgmPath, 'job-bgm', 'bgm.mp3');

    const mediaMap = new Map<string, MediaSourceEntry>([
      ['job-v1', { filePath: vid1Path, metadata: meta1 }],
      ['job-v2', { filePath: vid2Path, metadata: meta2 }],
      ['job-bgm', { filePath: bgmPath, metadata: metaBgm }],
    ]);

    const targetBytes = 800 * 1024;
    const payload = makeBasePayload({
      primaryJobId: 'job-v1',
      clips: [
        // V1 Clip 1: 0..3s with cross_dissolve out
        {
          id: 'v1-a',
          trackId: 'V1',
          kind: 'video',
          mediaJobId: 'job-v1',
          timelineStart: 0,
          sourceIn: 0,
          sourceOut: 3,
          speed: 1,
          disabled: false,
          opacity: 100,
          opacityKeyframes: [],
          volumeDb: 0,
          volumeKeyframes: [],
          transform: { scale: 100, posX: 0, posY: 0, rotate: 0, flipH: false, flipV: false },
          transitionIn: { type: 'none', duration: 0 },
          transitionOut: { type: 'cross_dissolve', duration: 0.4 },
        },
        // V1 Clip 2: 3..6s with cross_dissolve in
        {
          id: 'v1-b',
          trackId: 'V1',
          kind: 'video',
          mediaJobId: 'job-v2',
          timelineStart: 3,
          sourceIn: 0,
          sourceOut: 3,
          speed: 1,
          disabled: false,
          opacity: 100,
          opacityKeyframes: [],
          volumeDb: 0,
          volumeKeyframes: [],
          transform: { scale: 100, posX: 0, posY: 0, rotate: 0, flipH: false, flipV: false },
          transitionIn: { type: 'cross_dissolve', duration: 0.4 },
          transitionOut: { type: 'none', duration: 0 },
        },
        // V2 PiP overlay: 1..3s, 40% scale, Pen Tool opacity keyframes
        {
          id: 'v2-pip',
          trackId: 'V2',
          kind: 'video',
          mediaJobId: 'job-v2',
          timelineStart: 1,
          sourceIn: 0.5,
          sourceOut: 2.5,
          speed: 1,
          disabled: false,
          opacity: 100,
          opacityKeyframes: [
            { id: 'op1', time: 0, value: 100 },
            { id: 'op2', time: 1, value: 50 },
            { id: 'op3', time: 2, value: 100 },
          ],
          volumeDb: 0,
          volumeKeyframes: [],
          transform: { scale: 40, posX: 25, posY: -20, rotate: 0, flipH: false, flipV: false },
          transitionIn: { type: 'none', duration: 0 },
          transitionOut: { type: 'none', duration: 0 },
        },
        // V3 Title clip: 0.5..2.5s
        {
          id: 'v3-title',
          trackId: 'V3',
          kind: 'text',
          mediaJobId: null,
          timelineStart: 0.5,
          sourceIn: 0,
          sourceOut: 2,
          speed: 1,
          disabled: false,
          opacity: 100,
          opacityKeyframes: [],
          volumeDb: 0,
          volumeKeyframes: [],
          transform: { scale: 100, posX: 0, posY: 0, rotate: 0, flipH: false, flipV: false },
          transitionIn: { type: 'none', duration: 0 },
          transitionOut: { type: 'none', duration: 0 },
          titleStyle: {
            text: 'Premiere Studio Pro',
            position: 'bottom-center',
            fontSize: 28,
            color: '#ffffff',
            opacity: 0.95,
            boxBg: true,
          },
        },
        // A1 main dialogue audio
        {
          id: 'a1-a',
          trackId: 'A1',
          kind: 'audio',
          mediaJobId: 'job-v1',
          timelineStart: 0,
          sourceIn: 0,
          sourceOut: 3,
          speed: 1,
          disabled: false,
          opacity: 100,
          opacityKeyframes: [],
          volumeDb: 0,
          volumeKeyframes: [],
          transform: { scale: 100, posX: 0, posY: 0, rotate: 0, flipH: false, flipV: false },
          transitionIn: { type: 'none', duration: 0 },
          transitionOut: { type: 'cross_dissolve', duration: 0.3 },
        },
        // A2 BGM audio with Pen Tool ducking keyframes
        {
          id: 'a2-bgm',
          trackId: 'A2',
          kind: 'audio',
          mediaJobId: 'job-bgm',
          timelineStart: 0.5,
          sourceIn: 0,
          sourceOut: 4.5,
          speed: 1,
          disabled: false,
          opacity: 100,
          opacityKeyframes: [],
          volumeDb: 0,
          volumeKeyframes: [
            { id: 'vk1', time: 0, value: 0 },
            { id: 'vk2', time: 1.5, value: -12 },
            { id: 'vk3', time: 3.5, value: 0 },
          ],
          transform: { scale: 100, posX: 0, posY: 0, rotate: 0, flipH: false, flipV: false },
          transitionIn: { type: 'cross_dissolve', duration: 0.3 },
          transitionOut: { type: 'cross_dissolve', duration: 0.3 },
        },
      ],
      settings: {
        ...makeBasePayload().settings,
        output: {
          format: 'mp4',
          sizeMode: 'target_size',
          targetSizeBytes: targetBytes,
          strictMaxSize: true,
          useGpu: false,
          exportRange: 'entire',
          split: { enabled: false, mode: 'duration', maxDurationSec: 60, snapToMarkers: false },
        },
      },
    });

    const plan = calculateSequenceBitratePlan(payload, meta1);
    assert.equal(plan.feasible, true);
    assert.equal(plan.twoPass, true);

    const outPath = path.join(tempDir, 'sequence_out.mp4');
    const passLog = path.join(tempDir, 'seq_passlog');

    const res = await runSequenceConversion({
      payload,
      mediaMap,
      outputPath: outPath,
      passLogPrefix: passLog,
      plan,
      onProgress: () => undefined,
      onProcessSpawned: () => undefined,
      isCancelled: () => false,
    });

    assert.ok(res.outputSizeBytes > 5_000, 'Output MP4 must be non-empty');
    assert.ok(
      res.outputSizeBytes <= targetBytes,
      `Output size (${res.outputSizeBytes}) must be <= target (${targetBytes})`
    );

    const outMeta = await probeVideoFile(outPath, 'seq-out', 'sequence_out.mp4');
    assert.equal(outMeta.videoCodec, 'h264');
    assert.equal(outMeta.hasAudio, true);
    assert.ok(
      outMeta.duration >= 5.6 && outMeta.duration <= 6.4,
      `Expected ~6.0s duration, got ${outMeta.duration}s`
    );

    // Also verify 3-second sequence comparison sample preview works
    const sample = await generateSequenceComparisonSample({
      payload,
      mediaMap,
      primaryMeta: meta1,
      jobDir: tempDir,
      sampleStartOffset: 1.0,
    });
    assert.ok(sample.sampleSizeBytes > 1000);
    assert.equal(sample.sampleDuration, 3);
  });
});
