import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { promisify } from 'node:util';
import {
  captureSnapshotImage,
  detectAutoCrop,
  detectSilences,
  generateFilmstrip,
  generateWaveform,
} from '../services/analyzerService.js';
import { calculateBitratePlan } from '../services/bitrateCalculator.js';
import { createDefaultEdl } from '../services/edlNormalizer.js';
import { getFfmpegPath } from '../services/ffmpegPaths.js';
import { generateComparisonSample, runMp4Conversion } from '../services/ffmpegService.js';
import { probeVideoFile } from '../services/probeService.js';
import { createZipArchive } from '../services/zipUtils.js';

const execFileAsync = promisify(execFile);

describe('MP4 Studio v2 FFmpeg integration', () => {
  let tempDir = '';
  let silenceVideoPath = '';
  let letterboxVideoPath = '';

  before(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'mp4conv-v2-'));
    const ffmpegPath = getFfmpegPath();

    // 1. 6s video: 2s tone + 2s silence + 2s tone
    silenceVideoPath = path.join(tempDir, 'with_silence.mp4');
    await execFileAsync(ffmpegPath, [
      '-y',
      '-f',
      'lavfi',
      '-i',
      'testsrc2=size=640x360:rate=24:duration=6',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=440:duration=2',
      '-f',
      'lavfi',
      '-i',
      'anullsrc=r=44100:cl=stereo:d=2',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=520:duration=2',
      '-filter_complex',
      '[1:a][2:a][3:a]concat=n=3:v=0:a=1[aout]',
      '-map',
      '0:v',
      '-map',
      '[aout]',
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-b:a',
      '128k',
      silenceVideoPath,
    ]);

    // 2. 3s video with top/bottom black letterbox bars (640x360 padded to 640x520)
    letterboxVideoPath = path.join(tempDir, 'letterbox.mp4');
    await execFileAsync(ffmpegPath, [
      '-y',
      '-f',
      'lavfi',
      '-i',
      'testsrc2=size=640x360:rate=24:duration=3',
      '-vf',
      'pad=640:520:0:80:black',
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
      '-pix_fmt',
      'yuv420p',
      letterboxVideoPath,
    ]);
  });

  after(async () => {
    if (tempDir) {
      await fs.rm(tempDir, { recursive: true, force: true });
    }
  });

  it('detects inserted silence interval, filmstrip, waveform, and letterbox crop', async () => {
    const silences = await detectSilences(silenceVideoPath, 6, -35, 0.8);
    assert.ok(silences.length >= 1, 'Expected at least 1 silence interval');
    assert.ok(silences[0].start >= 1.5 && silences[0].end <= 4.6);

    const filmstripPath = path.join(tempDir, 'strip.jpg');
    const fsMeta = await generateFilmstrip(silenceVideoPath, filmstripPath, 6);
    assert.equal(fsMeta.count, 12);
    assert.ok((await fs.stat(filmstripPath)).size > 1000);

    const wavePath = path.join(tempDir, 'wave.png');
    const waveOk = await generateWaveform(silenceVideoPath, wavePath);
    assert.equal(waveOk, true);
    assert.ok((await fs.stat(wavePath)).size > 500);

    const lbMeta = await probeVideoFile(letterboxVideoPath, 'lb', 'letterbox.mp4');
    const detected = await detectAutoCrop(letterboxVideoPath, lbMeta);
    assert.ok(detected, 'Expected black bars to be detected');
    assert.ok(Math.abs(detected.pixelH - 360) <= 16, `Expected ~360px content height, got ${detected.pixelH}`);
  });

  it('exports multi-segment 9:16 portrait with blur background, watermark, and loudnorm', async () => {
    const meta = await probeVideoFile(silenceVideoPath, 'v2-blur', 'with_silence.mp4');
    const base = createDefaultEdl(meta);
    const edl = {
      ...base,
      segments: [
        { id: 's1', start: 0, end: 2 },
        { id: 's2', start: 4, end: 6 },
      ],
      resolutionPreset: '480p' as const,
      crop: { ...base.crop, targetAspect: '9:16' as const, fill: 'blur' as const },
      audio: { mode: '128k' as const, normalize: true, denoise: false },
      overlay: { ...base.overlay, enabled: true, text: 'MP4 Studio' },
      output: { ...base.output, sizeMode: 'crf' as const, crf: 26 },
    };

    const plan = calculateBitratePlan(meta, edl);
    const outPath = path.join(tempDir, 'reels_blur.mp4');
    await runMp4Conversion({
      inputPath: silenceVideoPath,
      outputPath: outPath,
      passLogPrefix: path.join(tempDir, 'pl_blur'),
      request: edl,
      metadata: meta,
      plan,
      onProgress: () => undefined,
      onProcessSpawned: () => undefined,
      isCancelled: () => false,
    });

    const outMeta = await probeVideoFile(outPath, 'out-blur', 'reels_blur.mp4');
    assert.equal(outMeta.displayWidth, 480);
    assert.equal(outMeta.displayHeight, 854);
    assert.ok(outMeta.duration >= 3.6 && outMeta.duration <= 4.4, `Expected ~4s, got ${outMeta.duration}`);
  });

  it('exports GIF (2-stage palette), animated WebP, MP3 audio, 3s sample, snapshot, and ZIP', async () => {
    const meta = await probeVideoFile(silenceVideoPath, 'v2-fmt', 'with_silence.mp4');
    const base = createDefaultEdl(meta);

    // GIF
    const gifEdl = {
      ...base,
      segments: [{ id: 's1', start: 0, end: 1.5 }],
      resolutionPreset: '240p' as const,
      effects: { ...base.effects, fps: 10 },
      output: { ...base.output, format: 'gif' as const },
    };
    const gifOut = path.join(tempDir, 'clip.gif');
    const gifRes = await runMp4Conversion({
      inputPath: silenceVideoPath,
      outputPath: gifOut,
      passLogPrefix: path.join(tempDir, 'pl_gif'),
      request: gifEdl,
      metadata: meta,
      plan: calculateBitratePlan(meta, gifEdl),
      onProgress: () => undefined,
      onProcessSpawned: () => undefined,
      isCancelled: () => false,
    });
    assert.ok(gifRes.outputSizeBytes > 1000);

    // WebP
    const webpEdl = {
      ...gifEdl,
      output: { ...base.output, format: 'webp' as const },
    };
    const webpOut = path.join(tempDir, 'clip.webp');
    const webpRes = await runMp4Conversion({
      inputPath: silenceVideoPath,
      outputPath: webpOut,
      passLogPrefix: path.join(tempDir, 'pl_webp'),
      request: webpEdl,
      metadata: meta,
      plan: calculateBitratePlan(meta, webpEdl),
      onProgress: () => undefined,
      onProcessSpawned: () => undefined,
      isCancelled: () => false,
    });
    assert.ok(webpRes.outputSizeBytes > 500);

    // MP3
    const mp3Edl = {
      ...base,
      segments: [{ id: 's1', start: 0, end: 2 }],
      output: { ...base.output, format: 'mp3' as const },
    };
    const mp3Out = path.join(tempDir, 'audio.mp3');
    const mp3Res = await runMp4Conversion({
      inputPath: silenceVideoPath,
      outputPath: mp3Out,
      passLogPrefix: path.join(tempDir, 'pl_mp3'),
      request: mp3Edl,
      metadata: meta,
      plan: calculateBitratePlan(meta, mp3Edl),
      onProgress: () => undefined,
      onProcessSpawned: () => undefined,
      isCancelled: () => false,
    });
    assert.ok(mp3Res.outputSizeBytes > 5000);

    // 3s Comparison Sample
    const sample = await generateComparisonSample({
      inputPath: silenceVideoPath,
      jobDir: tempDir,
      edl: base,
      metadata: meta,
    });
    assert.ok(sample.sampleSizeBytes > 1000);
    assert.ok(sample.projectedFullSizeBytes >= sample.sampleSizeBytes);

    // Snapshot contact sheet + ZIP bundle
    const snap = await captureSnapshotImage({
      inputPath: silenceVideoPath,
      outputDir: tempDir,
      mode: 'contact_sheet',
      duration: 6,
      baseName: 'demo',
    });
    assert.ok((await fs.stat(snap.filePath)).size > 2000);

    const zipPath = path.join(tempDir, 'bundle.zip');
    const zipBytes = await createZipArchive(
      [
        { filePath: gifOut, archiveName: 'clip.gif' },
        { filePath: mp3Out, archiveName: 'audio.mp3' },
      ],
      zipPath
    );
    assert.ok(zipBytes > gifRes.outputSizeBytes);
  });
});
