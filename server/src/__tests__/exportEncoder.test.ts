import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { calculateBitratePlan } from '../services/bitrateCalculator.js';
import { createDefaultEdl } from '../services/edlNormalizer.js';
import {
  buildAudioEncodeArgs,
  buildChapterMetadata,
  buildMetadataArgs,
  buildVideoEncodeArgs,
  defaultExportBaseName,
  getEmbeddedSubtitleCodec,
  getExtensionForFormat,
  graphPixelFormatFor,
  resolveAdvancedSettings,
  resolveFrameRate,
  resolveHardwareEncoder,
  sanitizeExportBaseName,
  type VideoEncodeRequest,
} from '../services/exportEncoder.js';
import type { EditDecisionList, VideoMetadata } from '../types.js';

const META: VideoMetadata = {
  jobId: 'job-unit',
  originalName: 'clip.mp4',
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
  bitrateKbps: 6000,
  browserPlayable: true,
};

function req(partial: Partial<VideoEncodeRequest>): VideoEncodeRequest {
  return {
    format: 'mp4',
    rateControl: 'crf',
    crf: 23,
    videoBitrateKbps: null,
    maxBitrateKbps: null,
    adv: resolveAdvancedSettings(),
    fps: 30,
    hwEncoder: null,
    ...partial,
  };
}

function edlWith(output: Partial<EditDecisionList['output']>): EditDecisionList {
  const base = createDefaultEdl(META);
  return { ...base, output: { ...base.output, ...output } };
}

function valueAfter(args: string[], flag: string): string | undefined {
  const idx = args.indexOf(flag);
  return idx === -1 ? undefined : args[idx + 1];
}

describe('exportEncoder: advanced settings', () => {
  it('fills defaults and clamps out-of-range values', () => {
    const adv = resolveAdvancedSettings({
      encodingSpeed: 'warp' as never,
      targetBitrateKbps: 5,
      keyframeIntervalSec: 99,
      audioSampleRate: 22050 as never,
      bitDepth: 12 as never,
    });
    assert.equal(adv.encodingSpeed, 'balanced');
    assert.equal(adv.targetBitrateKbps, 50);
    assert.equal(adv.keyframeIntervalSec, 20);
    assert.equal(adv.audioSampleRate, 48000);
    assert.equal(adv.bitDepth, 8);
    assert.equal(adv.stripSourceMetadata, true);
    assert.equal(adv.captionsMode, 'burn_in');
  });

  it('sanitizes custom output names so they cannot escape the export folder', () => {
    assert.equal(sanitizeExportBaseName('../../etc/passwd'), 'etc_passwd');
    assert.equal(sanitizeExportBaseName('  Liburan Bali 2026 (final).mp4 '), 'Liburan Bali 2026 (final)');
    assert.equal(sanitizeExportBaseName('Vidéo café'), 'Vidéo café');
    assert.equal(sanitizeExportBaseName('a<b>c:d|e?*'), 'a_b_c_d_e');
    assert.equal(sanitizeExportBaseName('...'), '');
  });

  it('matches source frame rates, snapping NTSC rates to exact rationals', () => {
    assert.deepEqual(resolveFrameRate(null, 29.97002997), { value: 29.97, expr: '30000/1001' });
    assert.deepEqual(resolveFrameRate(null, 25), { value: 25, expr: '25' });
    assert.deepEqual(resolveFrameRate(23.976, 60), { value: 23.976, expr: '24000/1001' });
    assert.deepEqual(resolveFrameRate(null, 0), { value: 30, expr: '30' });
    assert.deepEqual(resolveFrameRate(null, 14.5), { value: 14.5, expr: '14.5' });
  });

  it('maps formats to containers and soft-subtitle codecs', () => {
    assert.equal(getExtensionForFormat('prores'), '.mov');
    assert.equal(getExtensionForFormat('av1'), '.mp4');
    assert.equal(getExtensionForFormat('flac'), '.flac');
    assert.equal(getEmbeddedSubtitleCodec('mp4'), 'mov_text');
    assert.equal(getEmbeddedSubtitleCodec('webm'), 'webvtt');
    assert.equal(getEmbeddedSubtitleCodec('gif'), null);
    assert.equal(graphPixelFormatFor('prores', resolveAdvancedSettings()), 'yuv422p10le');
    assert.equal(graphPixelFormatFor('hevc', resolveAdvancedSettings({ bitDepth: 10 })), 'yuv420p10le');
    assert.equal(graphPixelFormatFor('mp4', resolveAdvancedSettings({ bitDepth: 10 })), 'yuv420p');
  });
});

describe('exportEncoder: video encoder arguments', () => {
  it('builds libx264 CRF with speed preset, tune, profile, level and keyframe interval', () => {
    const adv = resolveAdvancedSettings({
      encodingSpeed: 'quality',
      tune: 'animation',
      h264Profile: 'high',
      h264Level: '4.1',
      keyframeIntervalSec: 2,
    });
    const out = buildVideoEncodeArgs(req({ adv, crf: 20, fps: 25 }));
    assert.equal(out.encoder, 'libx264');
    assert.equal(valueAfter(out.args, '-preset'), 'slow');
    assert.equal(valueAfter(out.args, '-tune'), 'animation');
    assert.equal(valueAfter(out.args, '-profile:v'), 'high');
    assert.equal(valueAfter(out.args, '-level:v'), '4.1');
    assert.equal(valueAfter(out.args, '-crf'), '20');
    assert.equal(valueAfter(out.args, '-g'), '50');
    assert.equal(out.pixFmt, 'yuv420p');
  });

  it('builds libx264 CBR with HRD signalling and VBR 1-pass with a peak cap', () => {
    const cbr = buildVideoEncodeArgs(req({ rateControl: 'cbr', videoBitrateKbps: 6000 }));
    assert.equal(valueAfter(cbr.args, '-b:v'), '6000k');
    assert.equal(valueAfter(cbr.args, '-minrate'), '6000k');
    assert.equal(valueAfter(cbr.args, '-maxrate'), '6000k');
    assert.equal(valueAfter(cbr.args, '-x264-params'), 'nal-hrd=cbr');

    const vbr = buildVideoEncodeArgs(req({ rateControl: 'vbr1', videoBitrateKbps: 4000, maxBitrateKbps: 9000 }));
    assert.equal(valueAfter(vbr.args, '-b:v'), '4000k');
    assert.equal(valueAfter(vbr.args, '-maxrate'), '9000k');
    assert.equal(vbr.args.includes('-pass'), false);
  });

  it('builds CPU two-pass args for x264 and x265 (10-bit)', () => {
    const p1 = buildVideoEncodeArgs(
      req({ rateControl: 'target_size', videoBitrateKbps: 1500, pass: 1, passLogPrefix: 'C:\\tmp\\log' })
    );
    assert.equal(valueAfter(p1.args, '-pass'), '1');
    assert.equal(valueAfter(p1.args, '-passlogfile'), 'C:\\tmp\\log');

    const hevc = buildVideoEncodeArgs(
      req({
        format: 'hevc',
        rateControl: 'vbr2',
        videoBitrateKbps: 3000,
        pass: 2,
        passLogPrefix: 'C:\\tmp\\log',
        adv: resolveAdvancedSettings({ bitDepth: 10 }),
      })
    );
    assert.equal(hevc.encoder, 'libx265');
    assert.equal(hevc.pixFmt, 'yuv420p10le');
    assert.match(valueAfter(hevc.args, '-x265-params') ?? '', /pass=2:stats=C\\:\/tmp\/log_x265\.log/);
    assert.equal(valueAfter(hevc.args, '-tag:v'), 'hvc1');
  });

  it('uses NVENC multipass VBR for target size on GPU and nv12 for QuickSync', () => {
    const nv = buildVideoEncodeArgs(
      req({ format: 'hevc', rateControl: 'target_size', videoBitrateKbps: 2000, hwEncoder: 'hevc_nvenc' })
    );
    assert.equal(nv.hardware, true);
    assert.equal(valueAfter(nv.args, '-rc'), 'vbr');
    assert.equal(valueAfter(nv.args, '-multipass'), 'fullres');
    assert.equal(valueAfter(nv.args, '-maxrate'), '3000k');
    assert.equal(valueAfter(nv.args, '-preset'), 'p4');

    const nvCrf = buildVideoEncodeArgs(req({ rateControl: 'crf', crf: 21, hwEncoder: 'h264_nvenc' }));
    assert.equal(valueAfter(nvCrf.args, '-cq'), '21');

    const qsv = buildVideoEncodeArgs(req({ rateControl: 'cbr', videoBitrateKbps: 5000, hwEncoder: 'h264_qsv' }));
    assert.equal(qsv.pixFmt, 'nv12');
    assert.equal(valueAfter(qsv.args, '-maxrate'), '5000k');
  });

  it('builds ProRes, AV1 and VP9 arguments', () => {
    const prores = buildVideoEncodeArgs(
      req({ format: 'prores', rateControl: 'intra', adv: resolveAdvancedSettings({ proresProfile: 'lt' }) })
    );
    assert.equal(prores.encoder, 'prores_ks');
    assert.equal(valueAfter(prores.args, '-profile:v'), '1');
    assert.equal(prores.pixFmt, 'yuv422p10le');

    const av1 = buildVideoEncodeArgs(req({ format: 'av1', crf: 23 }));
    assert.equal(av1.encoder, 'libaom-av1');
    assert.equal(valueAfter(av1.args, '-crf'), '31');
    assert.equal(valueAfter(av1.args, '-b:v'), '0');

    const vp9 = buildVideoEncodeArgs(
      req({ format: 'webm', rateControl: 'vbr2', videoBitrateKbps: 1200, pass: 1, passLogPrefix: 'p' })
    );
    assert.equal(valueAfter(vp9.args, '-cpu-used'), '5');
    assert.equal(valueAfter(vp9.args, '-pass'), '1');
  });

  it('only offers GPU encoders that were detected', () => {
    const hw = {
      available: true,
      h264Encoder: 'h264_nvenc',
      hevcEncoder: 'hevc_nvenc',
      av1Encoder: null,
      label: 'NVIDIA NVENC',
      detectedEncoders: ['h264_nvenc', 'hevc_nvenc'],
    };
    assert.equal(resolveHardwareEncoder('mp4', hw), 'h264_nvenc');
    assert.equal(resolveHardwareEncoder('av1', hw), null);
    assert.equal(resolveHardwareEncoder('webm', hw), null);
    assert.equal(resolveHardwareEncoder('mp4', { ...hw, available: false }), null);
  });
});

describe('exportEncoder: audio, chapters and metadata', () => {
  it('builds audio codec args per container', () => {
    const adv = resolveAdvancedSettings({ audioSampleRate: 44100, audioChannels: 1 });
    assert.deepEqual(buildAudioEncodeArgs('opus', 96, adv).slice(-4), ['-ar', '48000', '-ac', '1']);
    assert.equal(valueAfter(buildAudioEncodeArgs('mp3', 999, adv), '-b:a'), '320k');
    assert.equal(valueAfter(buildAudioEncodeArgs('wav', 0, adv), '-c:a'), 'pcm_s16le');
    assert.equal(valueAfter(buildAudioEncodeArgs('flac', 0, adv), '-c:a'), 'flac');
    assert.equal(valueAfter(buildAudioEncodeArgs('mp4', 128, adv), '-ar'), '44100');
  });

  it('turns markers inside the export window into ordered chapters', () => {
    const text = buildChapterMetadata(
      [
        { time: 12, name: 'Outro; bye' },
        { time: 5, name: 'Intro' },
        { time: 5.2, name: 'Too close' },
        { time: 40, name: 'Outside window' },
      ],
      { start: 2, end: 20 }
    );
    assert.ok(text);
    const lines = text!.split('\n');
    assert.equal(lines[0], ';FFMETADATA1');
    assert.equal((text!.match(/\[CHAPTER\]/g) ?? []).length, 3);
    assert.ok(text!.includes('title=Start'));
    assert.ok(text!.includes('START=3000'));
    assert.ok(text!.includes('title=Outro\\; bye'));
    assert.ok(text!.includes('END=18000'));
    assert.equal(buildChapterMetadata([], { start: 0, end: 10 }), null);

    // Default "Marker" names (M key) become numbered chapters
    const generic = buildChapterMetadata(
      [
        { time: 4, name: 'Marker' },
        { time: 8, name: 'marker' },
        { time: 10, name: '' },
      ],
      { start: 0, end: 12 }
    )!;
    const titles = [...generic.matchAll(/^title=(.*)$/gm)].map((m) => m[1]);
    assert.deepEqual(titles, ['Start', 'Chapter 2', 'Chapter 3', 'Chapter 4']);
  });

  it('builds default output names with a codec suffix for shared .mp4 formats', () => {
    assert.equal(defaultExportBaseName('Liburan Bali 2026.mp4', 1280, 720, 'mp4'), 'Liburan_Bali_2026_1280x720');
    assert.equal(defaultExportBaseName('Liburan Bali 2026.mp4', 1280, 720, 'hevc'), 'Liburan_Bali_2026_1280x720_HEVC');
    assert.equal(defaultExportBaseName('clip.mov', 1920, 1080, 'av1'), 'clip_1920x1080_AV1');
    assert.equal(defaultExportBaseName('podcast.wav', 0, 0, 'mp3'), 'podcast');
    // audio-only exports of a video sequence carry no picture size
    assert.equal(defaultExportBaseName('Liburan Bali 2026.mp4', 1280, 720, 'mp3'), 'Liburan_Bali_2026');
    assert.equal(defaultExportBaseName('Liburan Bali 2026.mp4', 1920, 1080, 'wav'), 'Liburan_Bali_2026');
    assert.equal(defaultExportBaseName('???.mp4', 0, 0, 'flac'), 'sequence');
  });

  it('strips source metadata and writes tags', () => {
    const adv = resolveAdvancedSettings({ metadata: { title: 'Judul', artist: '', comment: 'x', copyright: '' } });
    const args = buildMetadataArgs(adv, 3);
    assert.deepEqual(args.slice(0, 6), [
      '-map_metadata:g',
      '-1',
      '-map_metadata:s',
      '-1',
      '-map_chapters',
      '3',
    ]);
    assert.ok(args.includes('title=Judul'));
    assert.ok(args.includes('comment=x'));
    assert.equal(args.includes('artist='), false);
    assert.deepEqual(buildMetadataArgs(resolveAdvancedSettings({ stripSourceMetadata: true }), null).slice(4), [
      '-map_chapters',
      '-1',
    ]);
    assert.deepEqual(buildMetadataArgs(resolveAdvancedSettings({ stripSourceMetadata: false }), null), []);
  });
});

describe('bitrate planner: new rate controls and formats', () => {
  it('plans explicit VBR 2-pass bitrate with size estimate and peak', () => {
    const plan = calculateBitratePlan(
      META,
      edlWith({
        sizeMode: 'bitrate',
        advanced: { bitrateEncoding: 'vbr2', targetBitrateKbps: 5000, maxBitrateKbps: 8000 },
      })
    );
    assert.equal(plan.feasible, true);
    assert.equal(plan.rateControl, 'vbr2');
    assert.equal(plan.twoPass, true);
    assert.equal(plan.videoBitrateKbps, 5000);
    assert.equal(plan.maxBitrateKbps, 8000);
    const expected = ((5000 + 128) * 1000 * 60) / 8;
    assert.ok(Math.abs((plan.estimatedOutputBytes ?? 0) - expected) < 64 * 1024);
  });

  it('plans CBR as single pass with peak = target', () => {
    const plan = calculateBitratePlan(
      META,
      edlWith({ sizeMode: 'bitrate', advanced: { bitrateEncoding: 'cbr', targetBitrateKbps: 3000 } })
    );
    assert.equal(plan.twoPass, false);
    assert.equal(plan.maxBitrateKbps, 3000);
  });

  it('estimates ProRes HQ and lossless audio sizes', () => {
    const prores = calculateBitratePlan(META, edlWith({ format: 'prores', advanced: { proresProfile: 'hq' } }));
    assert.equal(prores.rateControl, 'intra');
    assert.equal(prores.audioBitrateKbps, 1536);
    const mbps = ((prores.totalBitrateKbps ?? 0) - 1536) / 1000;
    assert.ok(mbps > 200 && mbps < 240, `ProRes HQ 1080p30 ≈ 220 Mbps, got ${mbps}`);

    const wav = calculateBitratePlan(META, edlWith({ format: 'wav' }));
    assert.equal(wav.rateControl, 'lossless');
    assert.ok(Math.abs((wav.estimatedOutputBytes ?? 0) - (1536 * 1000 * 60) / 8) < 16 * 1024);

    const flac = calculateBitratePlan(META, edlWith({ format: 'flac' }));
    assert.ok((flac.estimatedOutputBytes ?? 0) < (wav.estimatedOutputBytes ?? 0));
  });

  it('accepts 320 kbps MP3 and treats AV1 as more efficient than H.264', () => {
    const base = createDefaultEdl(META);
    const mp3 = calculateBitratePlan(META, {
      ...base,
      audio: { ...base.audio, mode: '320k' },
      output: { ...base.output, format: 'mp3' },
    });
    assert.equal(mp3.audioBitrateKbps, 320);

    const tight = { sizeMode: 'target_size' as const, targetSizeBytes: 8 * 1024 * 1024 };
    const h264 = calculateBitratePlan(META, edlWith({ ...tight, format: 'mp4' }));
    const av1 = calculateBitratePlan(META, edlWith({ ...tight, format: 'av1' }));
    const rank = { critical: 0, compressed: 1, balanced: 2, high: 3 };
    assert.ok(rank[av1.qualityTier] >= rank[h264.qualityTier]);
  });
});
