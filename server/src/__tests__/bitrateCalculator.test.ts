import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  calculateBitratePlan,
  resolveOutputDimensions,
  toEvenDimension,
} from '../services/bitrateCalculator.js';
import type { VideoMetadata } from '../types.js';

const BASE_LANDSCAPE: VideoMetadata = {
  jobId: 'test-job',
  originalName: 'sample.mp4',
  fileSizeBytes: 50 * 1024 * 1024,
  duration: 60,
  width: 1920,
  height: 1080,
  displayWidth: 1920,
  displayHeight: 1080,
  rotation: 0,
  fps: 30,
  videoCodec: 'h264',
  hasAudio: true,
  audioCodec: 'aac',
  audioBitrateKbps: 128,
  bitrateKbps: 6500,
  browserPlayable: true,
};

describe('bitrateCalculator', () => {
  it('rounds odd dimensions to even numbers >= 2', () => {
    assert.equal(toEvenDimension(1), 2);
    assert.equal(toEvenDimension(720), 720);
    assert.equal(toEvenDimension(853.4) % 2, 0);
    assert.equal(toEvenDimension(854.4), 854);
  });

  it('scales landscape and portrait videos properly by short side', () => {
    const landscape720 = resolveOutputDimensions(BASE_LANDSCAPE, {
      resolutionPreset: '720p',
    });
    assert.deepEqual(
      { w: landscape720.width, h: landscape720.height },
      { w: 1280, h: 720 }
    );

    const portrait720 = resolveOutputDimensions(
      { displayWidth: 1080, displayHeight: 1920 },
      { resolutionPreset: '720p' }
    );
    assert.deepEqual(
      { w: portrait720.width, h: portrait720.height },
      { w: 720, h: 1280 }
    );
  });

  it('prevents upscaling when preventUpscale is true and allows when false', () => {
    const smallSrc = { displayWidth: 1280, displayHeight: 720 };
    const prevented = resolveOutputDimensions(smallSrc, {
      resolutionPreset: '1080p',
      preventUpscale: true,
    });
    assert.equal(prevented.width, 1280);
    assert.equal(prevented.height, 720);
    assert.equal(prevented.upscaledPrevented, true);

    const allowed = resolveOutputDimensions(smallSrc, {
      resolutionPreset: '1080p',
      preventUpscale: false,
    });
    assert.equal(allowed.width, 1920);
    assert.equal(allowed.height, 1080);
    assert.equal(allowed.upscaledPrevented, false);
  });

  it('calculates 2-pass target-size bitrate based on trimmed duration', () => {
    const plan = calculateBitratePlan(BASE_LANDSCAPE, {
      startTime: 10,
      endTime: 25, // 15s trimmed
      resolutionPreset: '720p',
      sizeMode: 'target_size',
      targetSizeBytes: 5 * 1024 * 1024,
      strictMaxSize: true,
      audioMode: 'auto',
    });

    assert.equal(plan.feasible, true);
    assert.equal(plan.twoPass, true);
    assert.equal(plan.trimmedDuration, 15);
    assert.equal(plan.outputWidth, 1280);
    assert.equal(plan.outputHeight, 720);
    assert.equal(plan.audioBitrateKbps, 128);
    assert.ok((plan.videoBitrateKbps ?? 0) > 2000);
    assert.ok((plan.estimatedOutputBytes ?? 0) <= 5 * 1024 * 1024);
  });

  it('rejects impossibly small target size for long duration', () => {
    const plan = calculateBitratePlan(BASE_LANDSCAPE, {
      startTime: 0,
      endTime: 60,
      resolutionPreset: '480p',
      sizeMode: 'target_size',
      targetSizeBytes: 100 * 1024, // 100 KB for 60s
      strictMaxSize: true,
      audioMode: 'auto',
    });

    assert.equal(plan.feasible, false);
    assert.ok(plan.errorReason);
  });

  it('allocates full budget to video when source has no audio', () => {
    const silentVideo: VideoMetadata = {
      ...BASE_LANDSCAPE,
      hasAudio: false,
      audioCodec: null,
      audioBitrateKbps: null,
    };

    const plan = calculateBitratePlan(silentVideo, {
      startTime: 0,
      endTime: 10,
      resolutionPreset: '480p',
      sizeMode: 'target_size',
      targetSizeBytes: 2 * 1024 * 1024,
      audioMode: 'auto',
    });

    assert.equal(plan.feasible, true);
    assert.equal(plan.includeAudio, false);
    assert.equal(plan.audioBitrateKbps, 0);
    assert.equal(plan.videoBitrateKbps, plan.totalBitrateKbps);
  });
});
