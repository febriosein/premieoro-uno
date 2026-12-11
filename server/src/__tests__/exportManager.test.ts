import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { promisify } from 'node:util';
import { exportManager, TMP_EXPORTS_DIR, type ExportContext } from '../services/exportManager.js';
import { getFfmpegPath, getFfprobePath } from '../services/ffmpegPaths.js';
import { probeVideoFile } from '../services/probeService.js';
import type { MediaSourceEntry } from '../services/sequenceCompiler.js';
import { DEFAULT_SUBTITLE_STYLE } from '../services/subtitleUtils.js';
import type { ExportJobInfo, SequenceClipPayload, SequenceExportPayload } from '../types.js';

const execFileAsync = promisify(execFile);
const JOB = 'job-export-src';

type OutputSettings = SequenceExportPayload['settings']['output'];

interface ProbeStream {
  codec_type: string;
  codec_name: string;
  codec_tag_string?: string;
  profile?: string;
  pix_fmt?: string;
  r_frame_rate?: string;
  sample_rate?: string;
  channels?: number;
}

interface ProbeJson {
  streams: ProbeStream[];
  format: { duration?: string; tags?: Record<string, string> };
  chapters: Array<{ start_time: string; end_time: string; tags?: Record<string, string> }>;
}

function clip(id: string, trackId: string, kind: 'video' | 'audio'): SequenceClipPayload {
  return {
    id,
    name: id,
    trackId,
    kind,
    mediaJobId: JOB,
    timelineStart: 0,
    sourceIn: 0,
    sourceOut: 6,
    speed: 1,
    disabled: false,
    opacity: 100,
    opacityKeyframes: [],
    volumeDb: 0,
    volumeKeyframes: [],
    transform: { scale: 100, posX: 0, posY: 0, rotate: 0, flipH: false, flipV: false },
    transitionIn: { type: 'none', duration: 0 },
    transitionOut: { type: 'none', duration: 0 },
  };
}

function makePayload(
  output: Partial<OutputSettings>,
  extra: Partial<SequenceExportPayload['settings']> = {}
): SequenceExportPayload {
  return {
    primaryJobId: JOB,
    tracks: [
      { id: 'V1', kind: 'video', visible: true, muted: false, solo: false },
      { id: 'A1', kind: 'audio', visible: true, muted: false, solo: false },
    ],
    clips: [clip('v1', 'V1', 'video'), clip('a1', 'A1', 'audio')],
    workAreaIn: 1,
    workAreaOut: 3.5,
    subtitleCues: [
      { id: 'c1', start: 0.5, end: 1.8, text: 'Halo semuanya' },
      { id: 'c2', start: 2.2, end: 3.4, text: 'Selamat datang' },
      { id: 'c3', start: 4.5, end: 5.6, text: 'Sampai jumpa' },
    ],
    markers: [
      { time: 2, name: 'Intro' },
      { time: 4, name: 'Penutup' },
    ],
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
      effects: { stabilize: false, fadeIn: 0, fadeOut: 0, fps: null },
      audio: { removeAudio: false, bitrateKbps: 128, normalize: false, denoise: false },
      subtitleEnabled: false,
      subtitleFileName: null,
      subtitleStyle: DEFAULT_SUBTITLE_STYLE,
      ...extra,
      output: {
        format: 'mp4',
        sizeMode: 'crf',
        crf: 30,
        strictMaxSize: true,
        useGpu: false,
        exportRange: 'entire',
        split: { enabled: false, mode: 'duration', maxDurationSec: 60, snapToMarkers: false },
        ...output,
      },
    },
  } as SequenceExportPayload;
}

function waitForExport(exportId: string, timeoutMs = 180_000): Promise<ExportJobInfo> {
  return new Promise((resolve, reject) => {
    const check = (info: ExportJobInfo) => {
      if (info.exportId !== exportId) return;
      if (info.status === 'completed' || info.status === 'failed' || info.status === 'cancelled') {
        cleanup();
        resolve(info);
      }
    };
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error(`Export ${exportId} timed out`));
    }, timeoutMs);
    const cleanup = () => {
      clearTimeout(timer);
      exportManager.events.off('update', check);
    };
    exportManager.events.on('update', check);
    const current = exportManager.get(exportId);
    if (current) check(current);
  });
}

async function ffprobe(file: string): Promise<ProbeJson> {
  const { stdout } = await execFileAsync(getFfprobePath(), [
    '-v',
    'error',
    '-show_streams',
    '-show_format',
    '-show_chapters',
    '-of',
    'json',
    file,
  ]);
  return JSON.parse(stdout) as ProbeJson;
}

function stream(probe: ProbeJson, type: string): ProbeStream | undefined {
  return probe.streams.find((s) => s.codec_type === type);
}

function tag(tags: Record<string, string> | undefined, key: string): string | undefined {
  if (!tags) return undefined;
  const hit = Object.keys(tags).find((k) => k.toLowerCase() === key);
  return hit ? tags[hit] : undefined;
}

function outputFile(info: ExportJobInfo, fileId: string): { path: string; name: string } {
  const file = exportManager.getFile(info.exportId, fileId);
  assert.ok(file, `export ${info.exportId} has no file "${fileId}"`);
  return { path: file!.path, name: file!.info.name };
}

async function exportAndWait(payload: SequenceExportPayload, ctx: ExportContext) {
  const created = exportManager.create(payload, ctx);
  const done = await waitForExport(created.exportId);
  assert.equal(done.status, 'completed', done.error ?? done.progress.message);
  return done;
}

describe('Export queue (exportManager) real FFmpeg renders', () => {
  let tempDir = '';
  let ctx: ExportContext;

  before(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'mp4conv-export-'));
    const srcPath = path.join(tempDir, 'source.mp4');
    // 6s, 25 fps source with a source-level tag that must be stripped on export
    await execFileAsync(getFfmpegPath(), [
      '-y',
      '-f',
      'lavfi',
      '-i',
      'testsrc2=size=640x360:rate=25:duration=6',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=440:duration=6',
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
      '-metadata',
      'album=SourceAlbum',
      srcPath,
    ]);
    const meta = await probeVideoFile(srcPath, JOB, 'Sumber Video.mp4');
    ctx = {
      primaryMeta: meta,
      analysis: null,
      fallbackCues: [],
      mediaMap: new Map<string, MediaSourceEntry>([[JOB, { filePath: srcPath, metadata: meta }]]),
    };
  });

  after(async () => {
    await exportManager.clearFinished();
    if (tempDir) await fs.rm(tempDir, { recursive: true, force: true });
  });

  it('renders H.264 at the source frame rate with VBR bitrate, soft captions, chapters, tags and a poster frame', async () => {
    const done = await exportAndWait(
      makePayload(
        {
          sizeMode: 'bitrate',
          advanced: {
            bitrateEncoding: 'vbr1',
            targetBitrateKbps: 600,
            maxBitrateKbps: 1200,
            encodingSpeed: 'fastest',
            h264Profile: 'high',
            keyframeIntervalSec: 1,
            captionsMode: 'embedded',
            chapters: true,
            metadata: { title: 'Judul Ekspor', artist: 'Studio Saya', comment: '', copyright: '' },
            fileName: 'Hasil Akhir',
            thumbnail: true,
            audioSampleRate: 44100,
          },
        },
        { subtitleEnabled: true }
      ),
      ctx
    );

    assert.equal(done.spec.fps, 25);
    assert.equal(done.primaryFileId, 'main');
    const main = outputFile(done, 'main');
    assert.equal(main.name, 'Hasil Akhir.mp4');

    const probe = await ffprobe(main.path);
    const v = stream(probe, 'video')!;
    assert.equal(v.codec_name, 'h264');
    assert.equal(v.profile, 'High');
    assert.equal(v.r_frame_rate, '25/1');
    assert.equal(stream(probe, 'subtitle')?.codec_name, 'mov_text');
    assert.equal(stream(probe, 'audio')?.sample_rate, '44100');
    assert.ok(Math.abs(Number(probe.format.duration) - 6) < 0.3);

    assert.deepEqual(
      probe.chapters.map((c) => tag(c.tags, 'title')),
      ['Start', 'Intro', 'Penutup']
    );
    assert.equal(tag(probe.format.tags, 'title'), 'Judul Ekspor');
    assert.equal(tag(probe.format.tags, 'artist'), 'Studio Saya');
    assert.equal(tag(probe.format.tags, 'album'), undefined, 'source metadata must be stripped');

    const thumb = outputFile(done, 'thumbnail');
    assert.equal(thumb.name, 'Hasil Akhir_thumbnail.jpg');
    assert.ok((await fs.stat(thumb.path)).size > 1000);
  });

  it('renders a ProRes LT MOV of the In/Out range with PCM audio', async () => {
    const done = await exportAndWait(
      makePayload({ format: 'prores', exportRange: 'in_out', advanced: { proresProfile: 'lt' } }),
      ctx
    );
    const main = outputFile(done, 'main');
    assert.ok(main.name.endsWith('.mov'));
    const probe = await ffprobe(main.path);
    const v = stream(probe, 'video')!;
    assert.equal(v.codec_name, 'prores');
    assert.equal(v.codec_tag_string, 'apcs', 'apcs = ProRes 422 LT');
    assert.equal(v.pix_fmt, 'yuv422p10le');
    assert.equal(stream(probe, 'audio')?.codec_name, 'pcm_s16le');
    assert.ok(Math.abs(Number(probe.format.duration) - 2.5) < 0.2);
  });

  it('renders 10-bit HEVC with CPU two-pass VBR and AV1 at fastest speed', async () => {
    const hevc = await exportAndWait(
      makePayload({
        format: 'hevc',
        sizeMode: 'bitrate',
        exportRange: 'in_out',
        advanced: { bitrateEncoding: 'vbr2', targetBitrateKbps: 400, bitDepth: 10, encodingSpeed: 'fastest' },
      }),
      ctx
    );
    const hv = stream(await ffprobe(outputFile(hevc, 'main').path), 'video')!;
    assert.equal(hv.codec_name, 'hevc');
    assert.equal(hv.pix_fmt, 'yuv420p10le');
    assert.equal(hv.codec_tag_string, 'hvc1');
    assert.equal(hevc.progress.totalPasses, 2);

    const av1 = await exportAndWait(
      makePayload({
        format: 'av1',
        exportRange: 'in_out',
        crf: 34,
        advanced: { encodingSpeed: 'fastest' },
      }),
      ctx
    );
    const av = stream(await ffprobe(outputFile(av1, 'main').path), 'video')!;
    assert.equal(av.codec_name, 'av1');
  });

  it('exports lossless WAV and FLAC with the chosen sample rate and channels', async () => {
    const wav = await exportAndWait(makePayload({ format: 'wav' }), ctx);
    const wavFile = outputFile(wav, 'main');
    assert.ok(wavFile.name.endsWith('.wav'));
    const wp = await ffprobe(wavFile.path);
    assert.equal(stream(wp, 'video'), undefined);
    assert.equal(stream(wp, 'audio')?.codec_name, 'pcm_s16le');
    assert.equal(stream(wp, 'audio')?.sample_rate, '48000');
    assert.equal(stream(wp, 'audio')?.channels, 2);

    const flac = await exportAndWait(
      makePayload({
        format: 'flac',
        advanced: {
          audioSampleRate: 44100,
          audioChannels: 1,
          metadata: { title: 'Lagu Tema', artist: '', comment: '', copyright: '' },
        },
      }),
      ctx
    );
    const fp = await ffprobe(outputFile(flac, 'main').path);
    const fa = stream(fp, 'audio')!;
    assert.equal(fa.codec_name, 'flac');
    assert.equal(fa.sample_rate, '44100');
    assert.equal(fa.channels, 1);
    assert.equal(tag(fp.format.tags, 'title'), 'Lagu Tema');
  });

  it('splits by duration into parts with sidecar captions and a ZIP', async () => {
    const done = await exportAndWait(
      makePayload(
        {
          split: { enabled: true, mode: 'duration', maxDurationSec: 2, snapToMarkers: false },
          advanced: { captionsMode: 'sidecar', encodingSpeed: 'fastest', fileName: 'Klip' },
        },
        { subtitleEnabled: true }
      ),
      ctx
    );

    const parts = done.files.filter((f) => f.kind === 'part');
    const srts = done.files.filter((f) => f.kind === 'captions');
    assert.equal(parts.length, 3);
    assert.deepEqual(
      parts.map((p) => p.name),
      ['Klip_part01.mp4', 'Klip_part02.mp4', 'Klip_part03.mp4']
    );
    assert.equal(srts.length, 3);
    assert.equal(done.primaryFileId, 'zip');
    assert.equal(outputFile(done, 'zip').name, 'Klip_parts.zip');

    // Part 2 covers 2s..4s, so the 2.2s cue must start at 0.2s inside its own SRT
    const srt2 = await fs.readFile(outputFile(done, 'captions-02').path, 'utf8');
    assert.match(srt2, /00:00:00,200 --> 00:00:01,400/);
    assert.match(srt2, /Selamat datang/);

    // Sidecar mode must not also burn in or embed a track
    const p1 = await ffprobe(outputFile(done, 'part-01').path);
    assert.equal(stream(p1, 'subtitle'), undefined);
  });

  it('keeps every export separate, queues them, and cancels a waiting one', async () => {
    const a = exportManager.create(
      makePayload({ advanced: { encodingSpeed: 'fastest', fileName: 'Antrian A' } }),
      ctx
    );
    const b = exportManager.create(
      makePayload({ format: 'webm', crf: 40, advanced: { encodingSpeed: 'fastest', fileName: 'Antrian B' } }),
      ctx
    );
    const c = exportManager.create(makePayload({ advanced: { fileName: 'Antrian C' } }), ctx);
    assert.equal(exportManager.isMediaInUse(JOB), true);

    assert.equal(exportManager.cancel(c.exportId), true);
    const dc = await waitForExport(c.exportId);
    assert.equal(dc.status, 'cancelled');
    assert.equal(dc.files.length, 0);

    const [da, db] = await Promise.all([waitForExport(a.exportId), waitForExport(b.exportId)]);
    assert.equal(da.status, 'completed', da.error);
    assert.equal(db.status, 'completed', db.error);
    const fa = outputFile(da, 'main');
    const fb = outputFile(db, 'main');
    assert.notEqual(path.dirname(fa.path), path.dirname(fb.path));
    assert.equal(fb.name, 'Antrian B.webm');
    assert.equal(stream(await ffprobe(fb.path), 'video')?.codec_name, 'vp9');
    assert.equal(exportManager.isMediaInUse(JOB), false);

    // Deleting an export removes its folder
    const dir = path.dirname(fa.path);
    assert.equal(await exportManager.delete(da.exportId), true);
    await assert.rejects(fs.access(dir));
    assert.equal(exportManager.get(da.exportId), undefined);
  });

  it('cancels a rendering export and removes everything it wrote', async () => {
    const info = exportManager.create(
      makePayload({
        format: 'av1',
        sizeMode: 'bitrate',
        advanced: { bitrateEncoding: 'vbr2', targetBitrateKbps: 800, encodingSpeed: 'best', fileName: 'Dibatalkan' },
      }),
      ctx
    );
    const dir = path.join(TMP_EXPORTS_DIR, info.exportId);
    // Wait until FFmpeg has written into the export folder (pass log / partial output)
    const deadline = Date.now() + 60_000;
    while (Date.now() < deadline) {
      const entries = await fs.readdir(dir).catch(() => [] as string[]);
      if (exportManager.get(info.exportId)?.status === 'rendering' && entries.length > 0) break;
      await new Promise((r) => setTimeout(r, 100));
    }
    assert.equal(exportManager.cancel(info.exportId), true);
    const done = await waitForExport(info.exportId);
    assert.equal(done.status, 'cancelled');
    assert.equal(done.error, undefined);
    assert.equal(done.files.length, 0);
    await assert.rejects(fs.access(dir));
  });

  it('rejects exports whose media is gone or whose settings are impossible', () => {
    const payload = makePayload({});
    payload.clips.push({ ...clip('ghost', 'V1', 'video'), mediaJobId: 'job-deleted', timelineStart: 6 });
    assert.throws(() => exportManager.create(payload, ctx), /no longer on the server/);

    assert.throws(
      () =>
        exportManager.create(
          makePayload({ sizeMode: 'target_size', targetSizeBytes: 1024 }),
          ctx
        ),
      Error
    );
  });
});
