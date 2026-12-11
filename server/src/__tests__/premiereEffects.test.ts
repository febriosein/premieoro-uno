import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { describe, it } from 'node:test';
import { promisify } from 'node:util';
import { getFfmpegPath } from '../services/ffmpegPaths.js';
import {
  audioFadeCurve,
  buildAppliedAudioEffectsFilters,
  buildAppliedVideoEffectsFilters,
  buildMaskTransitionFilter,
} from '../services/sequenceCompiler.js';
import type { SequenceAppliedEffectPayload, SequenceClipPayload } from '../types.js';

const execFileAsync = promisify(execFile);
const W = 64;
const H = 36;
const SRC: [number, number, number] = [0x33, 0x66, 0x99];

/** Runs `filters` on a solid SRC-coloured frame and returns the centre pixel (RGBA). */
async function pixelAfter(filters: string[], srcColor = '0x336699'): Promise<number[]> {
  const chain = [`color=c=${srcColor}:s=${W}x${H}:r=25:d=1`, 'format=rgba', ...filters, 'format=rgba'].join(',');
  const { stdout } = await execFileAsync(
    getFfmpegPath(),
    ['-hide_banner', '-loglevel', 'error', '-filter_complex', `${chain}[out]`, '-map', '[out]', '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgba', 'pipe:1'],
    { encoding: 'buffer', maxBuffer: 16 * 1024 * 1024 }
  );
  const buf = stdout as unknown as Buffer;
  const i = (Math.floor(H / 2) * W + Math.floor(W / 2)) * 4;
  return [buf[i], buf[i + 1], buf[i + 2], buf[i + 3]];
}

function fx(type: string, params: Record<string, number | string | boolean> = {}): SequenceAppliedEffectPayload {
  return { id: `fx-${type}`, type, category: 'video', name: type, enabled: true, params };
}

function close(actual: number[], expected: number[], tol = 3) {
  assert.ok(
    expected.every((v, i) => Math.abs(actual[i] - v) <= tol),
    `got ${JSON.stringify(actual.slice(0, 3))}, expected ≈ ${JSON.stringify(expected.map(Math.round))}`
  );
}

const clamp = (v: number) => Math.max(0, Math.min(255, v));

describe('New Premiere effects export the same colours as the CSS preview', () => {
  it('Brightness & Contrast = CSS brightness() then contrast()', async () => {
    const px = await pixelAfter(buildAppliedVideoEffectsFilters([fx('brightness_contrast', { brightness: 20, contrast: 30 })]));
    close(px, SRC.map((v) => clamp((clamp(v * 1.2) - 127.5) * 1.3 + 127.5)));
  });

  it('ProcAmp hue / saturation = CSS hue-rotate() then saturate()', async () => {
    const px = await pixelAfter(buildAppliedVideoEffectsFilters([fx('procamp', { brightness: 0, contrast: 100, hue: 90, saturation: 150 })]));
    const r = Math.PI / 2;
    const c = Math.cos(r);
    const s = Math.sin(r);
    const hueM = [
      [0.213 + c * 0.787 - s * 0.213, 0.715 - c * 0.715 - s * 0.715, 0.072 - c * 0.072 + s * 0.928],
      [0.213 - c * 0.213 + s * 0.143, 0.715 + c * 0.285 + s * 0.14, 0.072 - c * 0.072 - s * 0.283],
      [0.213 - c * 0.213 - s * 0.787, 0.715 - c * 0.715 + s * 0.715, 0.072 + c * 0.928 + s * 0.072],
    ];
    const v = 1.5;
    const satM = [
      [0.213 + 0.787 * v, 0.715 - 0.715 * v, 0.072 - 0.072 * v],
      [0.213 - 0.213 * v, 0.715 + 0.285 * v, 0.072 - 0.072 * v],
      [0.213 - 0.213 * v, 0.715 - 0.715 * v, 0.072 + 0.928 * v],
    ];
    const apply = (m: number[][], p: number[]) => m.map((row) => row[0] * p[0] + row[1] * p[1] + row[2] * p[2]);
    close(px, apply(satM, apply(hueM, SRC)).map(clamp), 4);
  });

  it('Black & White uses CSS grayscale() luminance', async () => {
    const px = await pixelAfter(buildAppliedVideoEffectsFilters([fx('black_white')]));
    const l = 0.2126 * SRC[0] + 0.7152 * SRC[1] + 0.0722 * SRC[2];
    close(px, [l, l, l]);
  });

  it('Invert blends with the original by Amount like CSS invert()', async () => {
    const full = await pixelAfter(buildAppliedVideoEffectsFilters([fx('invert', { amount: 100 })]));
    close(full, SRC.map((v) => 255 - v));
    const half = await pixelAfter(buildAppliedVideoEffectsFilters([fx('invert', { amount: 25 })]));
    close(half, SRC.map((v) => v * 0.5 + 255 * 0.25));
  });

  it('Tint maps black / white by luminance (positive and offset paths)', async () => {
    const l = (0.2126 * SRC[0] + 0.7152 * SRC[1] + 0.0722 * SRC[2]) / 255;
    const sepia = await pixelAfter(buildAppliedVideoEffectsFilters([fx('tint', { mapBlack: '#000000', mapWhite: '#ffd9a0', amount: 100 })]));
    close(sepia, [0xff * l, 0xd9 * l, 0xa0 * l]);

    const duo = await pixelAfter(buildAppliedVideoEffectsFilters([fx('tint', { mapBlack: '#202060', mapWhite: '#ffffff', amount: 50 })]));
    const black = [0x20, 0x20, 0x60];
    close(duo, SRC.map((v, c) => 0.5 * v + 0.5 * (black[c] + (255 - black[c]) * l)));

    // White darker than black on a channel → exact geq fallback
    const inverted = await pixelAfter(buildAppliedVideoEffectsFilters([fx('tint', { mapBlack: '#ffffff', mapWhite: '#000000', amount: 100 })]));
    close(inverted, [255 * (1 - l), 255 * (1 - l), 255 * (1 - l)]);
  });

  it('Horizontal / Vertical Flip and audio Amplify / Bass / Treble build the expected filters', () => {
    assert.deepEqual(buildAppliedVideoEffectsFilters([fx('horizontal_flip'), fx('vertical_flip')]), ['hflip', 'vflip']);
    const clip = {
      appliedEffects: [
        { ...fx('amplify', { gain: 6 }), category: 'audio' },
        { ...fx('bass', { boost: -3 }), category: 'audio' },
        { ...fx('treble', { boost: 4.5 }), category: 'audio' },
      ],
    } as unknown as SequenceClipPayload;
    assert.deepEqual(buildAppliedAudioEffectsFilters(clip), ['volume=6.0dB', 'bass=g=-3.0:f=100', 'treble=g=4.5:f=6000']);
  });
});

describe('New transitions', () => {
  it('Wipe reveals from the left: halfway in, the left side is shown and the right side is not', async () => {
    const mask = buildMaskTransitionFilter('wipe', 'in', 0.48, 4)!;
    // frame 6 @25 fps = 0.24 s = 50 % of the wipe
    const chain = [`color=c=red:s=${W}x${H}:r=25:d=1`, 'format=rgba', mask, 'format=rgba'].join(',');
    const { stdout } = await execFileAsync(
      getFfmpegPath(),
      ['-hide_banner', '-loglevel', 'error', '-filter_complex', `${chain},select=eq(n\\,6)[out]`, '-map', '[out]', '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgba', 'pipe:1'],
      { encoding: 'buffer', maxBuffer: 16 * 1024 * 1024 }
    );
    const buf = stdout as unknown as Buffer;
    const alphaAt = (x: number) => buf[(Math.floor(H / 2) * W + x) * 4 + 3];
    assert.equal(alphaAt(4), 255);
    assert.equal(alphaAt(W - 4), 0);
  });

  it('only runs the mask during the transition and reverses it on the way out', () => {
    const inMask = buildMaskTransitionFilter('iris_round', 'in', 0.5, 3)!;
    assert.match(inMask, /enable='lte\(t,0\.5\)'/);
    const outMask = buildMaskTransitionFilter('barn_doors', 'out', 0.5, 3)!;
    assert.match(outMask, /enable='gte\(t,2\.5\)'/);
    assert.match(outMask, /\(\(3-T\)\/0\.5\)/);
    assert.equal(buildMaskTransitionFilter('cross_dissolve', 'in', 0.5, 3), null);
  });

  it('maps audio transitions to the FFmpeg afade curves the preview uses', () => {
    assert.equal(audioFadeCurve('constant_power'), 'qsin');
    assert.equal(audioFadeCurve('exponential_fade'), 'exp');
    assert.equal(audioFadeCurve('constant_gain'), 'tri');
  });
});
