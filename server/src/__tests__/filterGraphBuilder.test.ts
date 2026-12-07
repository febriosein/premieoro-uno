import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { PLATFORM_PRESETS } from '../config/platformPresets.js';
import { calculateBitratePlan } from '../services/bitrateCalculator.js';
import { createDefaultEdl } from '../services/edlNormalizer.js';
import {
  buildAtempoFilters,
  buildFilterGraph,
  escapeDrawtext,
  escapeFfmpegFilterPath,
} from '../services/filterGraphBuilder.js';
import type { VideoMetadata } from '../types.js';

const SAMPLE_META: VideoMetadata = {
  jobId: 'fg-test',
  originalName: 'demo.mp4',
  fileSizeBytes: 30 * 1024 * 1024,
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
  bitrateKbps: 4000,
  browserPlayable: true,
};

describe('filterGraphBuilder & v2 planner', () => {
  it('escapes Windows paths and drawtext characters safely', () => {
    assert.equal(escapeFfmpegFilterPath('C:\\Users\\Renno\\sub.srt'), 'C\\:/Users/Renno/sub.srt');
    assert.equal(escapeDrawtext("100%: it's ok"), "100\\%\\: it\\'s ok");
  });

  it('chains atempo filters properly for extreme speeds', () => {
    assert.deepEqual(buildAtempoFilters(4.0), ['atempo=2.0', 'atempo=2.0']);
    assert.deepEqual(buildAtempoFilters(0.25), ['atempo=0.5', 'atempo=0.5']);
    assert.deepEqual(buildAtempoFilters(1.5), ['atempo=1.5000']);
  });

  it('builds multi-segment concat + 9:16 blur reframe + effects filtergraph', () => {
    const base = createDefaultEdl(SAMPLE_META);
    const edl = {
      ...base,
      segments: [
        { id: 's1', start: 2, end: 10 },
        { id: 's2', start: 20, end: 30 },
      ],
      resolutionPreset: '720p' as const,
      crop: { ...base.crop, targetAspect: '9:16' as const, fill: 'blur' as const },
      transform: { rotate: 0 as const, flipH: true, flipV: false, speed: 2 },
      effects: { stabilize: false, fadeIn: 1, fadeOut: 1, fps: 30 },
      audio: { mode: '128k' as const, normalize: true, denoise: true },
      overlay: { ...base.overlay, enabled: true, text: '@mp4studio' },
    };

    const plan = calculateBitratePlan(SAMPLE_META, edl);
    assert.equal(plan.trimmedDuration, 18);
    assert.equal(plan.outputDuration, 9);
    assert.equal(plan.outputWidth, 720);
    assert.equal(plan.outputHeight, 1280);

    const fg = buildFilterGraph({
      inputPath: 'C:\\tmp\\in.mp4',
      edl,
      metadata: SAMPLE_META,
      plan,
      includeAudioStream: true,
    });

    assert.ok(fg.filterComplex);
    assert.match(fg.filterComplex, /concat=n=2:v=1:a=1/);
    assert.match(fg.filterComplex, /boxblur=20:5/);
    assert.match(fg.filterComplex, /overlay=\(W-w\)\/2:\(H-h\)\/2/);
    assert.match(fg.filterComplex, /hflip/);
    assert.match(fg.filterComplex, /setpts=PTS\/2\.0000/);
    assert.match(fg.filterComplex, /afftdn=nf=-25/);
    assert.match(fg.filterComplex, /loudnorm=I=-16/);
    assert.match(fg.filterComplex, /atempo=2\.0/);
    assert.match(fg.filterComplex, /drawtext=/);
  });

  it('recommends a sharper lower resolution when BPP is too low for target size', () => {
    const base = createDefaultEdl(SAMPLE_META);
    const edl = {
      ...base,
      segments: [{ id: 's1', start: 0, end: 60 }],
      resolutionPreset: '1080p' as const,
      output: {
        ...base.output,
        sizeMode: 'target_size' as const,
        targetSizeBytes: 5 * 1024 * 1024, // ~5 MB for 60s at 1080p -> very low BPP
      },
    };

    const plan = calculateBitratePlan(SAMPLE_META, edl);
    assert.equal(plan.feasible, true);
    assert.ok(plan.recommendation, 'Expected resolution recommendation');
    assert.ok(plan.recommendation.recommendedWidth < 1920);
  });

  it('ships valid platform presets including Reels 9:16 Blur and WhatsApp', () => {
    assert.ok(PLATFORM_PRESETS.length >= 6);
    const reels = PLATFORM_PRESETS.find((p) => p.id === 'reels_tiktok_shorts');
    assert.ok(reels);
    assert.equal(reels.patch.targetAspect, '9:16');
    assert.equal(reels.patch.fill, 'blur');
  });
});
