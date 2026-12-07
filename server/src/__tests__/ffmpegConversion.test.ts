import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { promisify } from 'node:util';
import { calculateBitratePlan } from '../services/bitrateCalculator.js';
import { getFfmpegPath } from '../services/ffmpegPaths.js';
import { runMp4Conversion } from '../services/ffmpegService.js';
import { probeVideoFile } from '../services/probeService.js';
import type { ConversionRequest } from '../types.js';

const execFileAsync = promisify(execFile);

describe('FFmpeg end-to-end MP4 conversion', () => {
  let tempDir = '';
  let sampleVideoPath = '';

  before(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'mp4conv-test-'));
    sampleVideoPath = path.join(tempDir, 'sample_1280x720_10s.mp4');
    const ffmpegPath = getFfmpegPath();

    // Generate synthetic 10s 1280x720 video with sine audio
    await execFileAsync(ffmpegPath, [
      '-y',
      '-f',
      'lavfi',
      '-i',
      'testsrc2=size=1280x720:rate=30:duration=10',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=440:duration=10',
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
      '-crf',
      '20',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-b:a',
      '128k',
      sampleVideoPath,
    ]);
  });

  after(async () => {
    if (tempDir) {
      await fs.rm(tempDir, { recursive: true, force: true });
    }
  });

  it('trims video, scales to 480p, and hits strict target size under 600 KB', async () => {
    const meta = await probeVideoFile(sampleVideoPath, 'job-int-1', 'sample.mp4');
    assert.equal(meta.displayWidth, 1280);
    assert.equal(meta.displayHeight, 720);
    assert.ok(meta.duration >= 9.5 && meta.duration <= 10.5);
    assert.equal(meta.hasAudio, true);

    const targetSizeBytes = 600 * 1024;
    const req: ConversionRequest = {
      startTime: 2,
      endTime: 7,
      resolutionPreset: '480p',
      preventUpscale: true,
      sizeMode: 'target_size',
      targetSizeBytes,
      strictMaxSize: true,
      audioMode: 'auto',
    };

    const plan = calculateBitratePlan(meta, req);
    assert.equal(plan.feasible, true);
    assert.equal(plan.outputHeight, 480);

    const outputPath = path.join(tempDir, 'trimmed_480p_600kb.mp4');
    const passLogPrefix = path.join(tempDir, 'passlog_1');

    const result = await runMp4Conversion({
      inputPath: sampleVideoPath,
      outputPath,
      passLogPrefix,
      request: req,
      plan,
      onProgress: () => undefined,
      onProcessSpawned: () => undefined,
      isCancelled: () => false,
    });

    assert.ok(result.outputSizeBytes > 0);
    assert.ok(
      result.outputSizeBytes <= targetSizeBytes,
      `Expected <= ${targetSizeBytes}, got ${result.outputSizeBytes}`
    );

    const outMeta = await probeVideoFile(outputPath, 'job-int-1-out', 'trimmed_480p_600kb.mp4');
    assert.equal(outMeta.videoCodec, 'h264');
    assert.equal(outMeta.audioCodec, 'aac');
    assert.equal(outMeta.displayHeight, 480);
    assert.ok(
      outMeta.duration >= 4.7 && outMeta.duration <= 5.3,
      `Expected ~5s trimmed duration, got ${outMeta.duration}`
    );
  });

  it('supports CRF mode with mute audio and custom resolution', async () => {
    const meta = await probeVideoFile(sampleVideoPath, 'job-int-2', 'sample.mp4');
    const req: ConversionRequest = {
      startTime: 1,
      endTime: 4,
      resolutionPreset: 'custom',
      customWidth: 641, // odd to test even rounding
      customHeight: 361,
      sizeMode: 'crf',
      crf: 26,
      audioMode: 'mute',
    };

    const plan = calculateBitratePlan(meta, req);
    assert.equal(plan.outputWidth, 642);
    assert.equal(plan.outputHeight, 362);
    assert.equal(plan.includeAudio, false);

    const outputPath = path.join(tempDir, 'custom_crf_mute.mp4');
    await runMp4Conversion({
      inputPath: sampleVideoPath,
      outputPath,
      passLogPrefix: path.join(tempDir, 'passlog_2'),
      request: req,
      plan,
      onProgress: () => undefined,
      onProcessSpawned: () => undefined,
      isCancelled: () => false,
    });

    const outMeta = await probeVideoFile(outputPath, 'job-int-2-out', 'custom_crf_mute.mp4');
    assert.equal(outMeta.displayWidth, 642);
    assert.equal(outMeta.displayHeight, 362);
    assert.equal(outMeta.hasAudio, false);
    assert.ok(outMeta.duration >= 2.7 && outMeta.duration <= 3.3);
  });
});
