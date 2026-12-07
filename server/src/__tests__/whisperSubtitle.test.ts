import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { promisify } from 'node:util';
import { calculateBitratePlan } from '../services/bitrateCalculator.js';
import { createDefaultEdl } from '../services/edlNormalizer.js';
import { getFfmpegPath } from '../services/ffmpegPaths.js';
import { runMp4Conversion } from '../services/ffmpegService.js';
import { probeVideoFile } from '../services/probeService.js';
import {
  cuesToAss,
  cuesToSrt,
  parseSrtToCues,
  remapCuesForEdl,
} from '../services/subtitleUtils.js';
import {
  getWhisperStatus,
  transcribeVideoWithWhisper,
} from '../services/whisperService.js';

const execFileAsync = promisify(execFile);

describe('subtitleUtils & Whisper AI offline integration', () => {
  let tempDir = '';
  let speechVideoPath = '';

  before(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'mp4conv-whisper-'));
    const speechWav = path.join(tempDir, 'tts.wav');
    speechVideoPath = path.join(tempDir, 'speech_demo.mp4');
    const ffmpegPath = getFfmpegPath();

    // Generate real spoken audio via Windows SAPI SpeechSynthesizer
    const psScript = `
Add-Type -AssemblyName System.Speech
$synth = New-Object System.Speech.Synthesis.SpeechSynthesizer
$synth.SetOutputToWaveFile('${speechWav.replace(/'/g, "''")}')
$synth.Speak('Hello, welcome to MP4 Studio automatic subtitle test.')
$synth.Dispose()
`;
    await execFileAsync('powershell.exe', ['-NoProfile', '-Command', psScript], {
      windowsHide: true,
    });

    // Mux spoken WAV with synthetic video
    await execFileAsync(ffmpegPath, [
      '-y',
      '-f',
      'lavfi',
      '-i',
      'testsrc2=size=640x360:rate=24:duration=5',
      '-i',
      speechWav,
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
      '-shortest',
      speechVideoPath,
    ]);
  });

  after(async () => {
    if (tempDir) {
      await fs.rm(tempDir, { recursive: true, force: true });
    }
  });

  it('round-trips SRT parsing/serialization and remaps cues across multi-segment & speed', () => {
    const sampleSrt = [
      '1',
      '00:00:01,000 --> 00:00:03,000',
      'Halo dunia',
      '',
      '2',
      '00:00:11,000 --> 00:00:13,000',
      'Baris kedua',
      '',
    ].join('\n');

    const cues = parseSrtToCues(sampleSrt);
    assert.equal(cues.length, 2);
    assert.equal(cues[0].text, 'Halo dunia');
    assert.equal(cues[1].start, 11);

    const rebuilt = cuesToSrt(cues);
    assert.match(rebuilt, /00:00:01,000 --> 00:00:03,000/);
    assert.match(rebuilt, /Baris kedua/);

    // Segments: [0..5] (5s) + [10..15] (5s), speed 2x -> cue2 at 11..13 maps to (5+1)/2=3 .. (5+3)/2=4
    const remapped = remapCuesForEdl(
      cues,
      [
        { id: 's1', start: 0, end: 5 },
        { id: 's2', start: 10, end: 15 },
      ],
      2
    );
    assert.equal(remapped.length, 2);
    assert.equal(remapped[0].start, 0.5);
    assert.equal(remapped[0].end, 1.5);
    assert.equal(remapped[1].start, 3);
    assert.equal(remapped[1].end, 4);

    const ass = cuesToAss(
      remapped,
      { fontSize: 36, primaryColor: '#fde047', outlineColor: '#000000', position: 'top', boxBg: true },
      1280,
      720
    );
    assert.match(ass, /&H0047E0FD/);
    assert.match(ass, /Dialogue: 0,0:00:00\.50,0:00:01\.50,Default,,0,0,0,,Halo dunia/);
  });

  it('transcribes real spoken video offline with whisper.cpp and burns styled captions into MP4', async () => {
    const status = await getWhisperStatus();
    assert.equal(status.binaryInstalled, true, 'whisper-cli binary must be installed');
    const baseModel = status.models.find((m) => m.id === 'base');
    assert.equal(baseModel?.installed, true, 'ggml-base.bin model must be installed');

    const progressUpdates: number[] = [];
    const result = await transcribeVideoWithWhisper({
      inputPath: speechVideoPath,
      jobDir: tempDir,
      modelId: 'base',
      language: 'en',
      maxCharsPerLine: 42,
      onProgress: (pct) => progressUpdates.push(pct),
    });

    assert.ok(result.cues.length >= 1, 'Expected at least 1 transcribed subtitle cue');
    const combinedText = result.cues.map((c) => c.text.toLowerCase()).join(' ');
    assert.ok(
      combinedText.includes('hello') ||
        combinedText.includes('welcome') ||
        combinedText.includes('subtitle') ||
        combinedText.includes('studio'),
      `Expected recognizable speech transcription, got: "${combinedText}"`
    );
    assert.ok(progressUpdates.length >= 2);

    // Burn styled ASS captions derived from transcribed cues into MP4
    const meta = await probeVideoFile(speechVideoPath, 'wh-job', 'speech_demo.mp4');
    const baseEdl = createDefaultEdl(meta);
    const edl = {
      ...baseEdl,
      subtitle: {
        enabled: true,
        fileName: 'speech_demo.srt',
        style: {
          fontSize: 36,
          primaryColor: '#fde047',
          outlineColor: '#000000',
          position: 'bottom' as const,
          boxBg: true,
        },
      },
      output: {
        ...baseEdl.output,
        sizeMode: 'crf' as const,
        crf: 26,
      },
    };

    const plan = calculateBitratePlan(meta, edl);
    const outPath = path.join(tempDir, 'burned_captions.mp4');
    const conv = await runMp4Conversion({
      inputPath: speechVideoPath,
      outputPath: outPath,
      passLogPrefix: path.join(tempDir, 'pl_sub'),
      request: edl,
      metadata: meta,
      plan,
      subtitleCues: result.cues,
      onProgress: () => undefined,
      onProcessSpawned: () => undefined,
      isCancelled: () => false,
    });

    assert.ok(conv.outputSizeBytes > 5000);
    const outMeta = await probeVideoFile(outPath, 'wh-out', 'burned_captions.mp4');
    assert.equal(outMeta.videoCodec, 'h264');
    assert.equal(outMeta.displayWidth, 640);
    assert.equal(outMeta.displayHeight, 360);
  });
});
