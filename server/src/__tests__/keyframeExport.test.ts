import assert from 'node:assert/strict';
import { execFile, spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { promisify } from 'node:util';
import { evaluateProperty } from '../../../client/src/lib/keyframeEngine.js';
import { getFfmpegPath } from '../services/ffmpegPaths.js';
import { externalizeLongFilterGraph, INLINE_FILTER_GRAPH_LIMIT, runSequenceConversion } from '../services/ffmpegService.js';
import { buildKeyframeExpr, evaluateKeyframes, resolveAnimatedParam } from '../services/keyframeAnimation.js';
import {
  buildAnimatedExpr,
  buildAppliedAudioEffectsFilters,
  buildAppliedVideoEffectsFilters,
  calculateSequenceBitratePlan,
  compileSequenceFilterGraph,
  type EffectAnimationContext,
  type MediaSourceEntry,
} from '../services/sequenceCompiler.js';
import { DEFAULT_SUBTITLE_STYLE } from '../services/subtitleUtils.js';
import type {
  KeyframeInterpolation,
  SequenceAppliedEffectPayload,
  SequenceClipPayload,
  SequenceExportPayload,
  SequenceKeyframe,
  VideoMetadata,
} from '../types.js';

const execFileAsync = promisify(execFile);
const FPS = 25;
const INTERPOLATIONS: KeyframeInterpolation[] = ['linear', 'ease_in', 'ease_out', 'ease_in_out', 'hold'];

/** Tiny deterministic PRNG so the random keyframe sets are the same on every run. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

/** Evaluates an FFmpeg expression (the subset the compiler emits) in JavaScript. */
function evalFfmpegExpr(expr: string, vars: Record<string, number>): number {
  const regs = new Array(10).fill(0);
  const fns: Record<string, unknown> = {
    __if: (c: number, a: number, b: number) => (c ? a : b),
    __lt: (a: number, b: number) => (a < b ? 1 : 0),
    __lte: (a: number, b: number) => (a <= b ? 1 : 0),
    __gt: (a: number, b: number) => (a > b ? 1 : 0),
    __gte: (a: number, b: number) => (a >= b ? 1 : 0),
    __pow: Math.pow,
    __clip: (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v)),
    __abs: Math.abs,
    __round: (v: number) => Math.sign(v) * Math.round(Math.abs(v)),
    __max: Math.max,
    __min: Math.min,
    __cos: Math.cos,
    __sin: Math.sin,
    __trunc: Math.trunc,
    __st: (i: number, v: number) => (regs[i] = v),
    __ld: (i: number) => regs[i],
    PI: Math.PI,
  };
  const js = expr
    .replace(/\b(if|lt|lte|gt|gte|pow|clip|abs|round|max|min|cos|sin|trunc|st|ld)\(/g, '__$1(')
    .replace(/;/g, ',');
  // eslint-disable-next-line no-new-func
  const fn = new Function('fns', 'vars', `with (fns) { with (vars) { return (${js}); } }`);
  return fn(fns, vars) as number;
}

function randomKeyframes(next: () => number, count: number): SequenceKeyframe[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `k${i}`,
    time: Number((next() * 6).toFixed(3)),
    value: Number((next() * 200 - 100).toFixed(2)),
    interpolation: INTERPOLATIONS[Math.floor(next() * INTERPOLATIONS.length)],
  }));
}

describe('Keyframe engine: server port matches the preview', () => {
  it('evaluateKeyframes equals the client evaluateProperty for every interpolation', () => {
    const next = rng(7);
    for (let round = 0; round < 40; round += 1) {
      const kfs = randomKeyframes(next, 1 + Math.floor(next() * 5));
      for (let t = -1; t <= 7; t += 0.037) {
        const a = evaluateKeyframes(12, kfs, t);
        const b = evaluateProperty(12, kfs, t);
        assert.ok(Math.abs(a - b) < 1e-9, `t=${t.toFixed(3)} server ${a} vs client ${b}`);
      }
    }
  });

  it('the FFmpeg expression reproduces the curve, also when the clock starts mid-clip', () => {
    const next = rng(99);
    for (let round = 0; round < 40; round += 1) {
      const kfs = randomKeyframes(next, 2 + Math.floor(next() * 4));
      const shift = round % 2 === 0 ? 0 : Number((next() * 3).toFixed(3));
      const expr = buildKeyframeExpr(kfs, 'T', shift);
      for (let t = -0.5; t <= 7; t += 0.041) {
        const want = evaluateProperty(0, kfs, t + shift);
        const got = evalFfmpegExpr(expr, { T: t });
        // Times are written with 3 decimals and values with 4
        assert.ok(Math.abs(got - want) < 0.05, `shift ${shift} t=${t.toFixed(3)}: ${got} vs ${want} in ${expr}`);
      }
    }
  });

  it('buildAnimatedExpr no longer clamps keyframes that sit before an In point', () => {
    const kfs = [
      { time: 0, value: 0 },
      { time: 2, value: 100 },
    ];
    // Export window starts 1 s into the clip: the value at the first exported frame is 50, not 0.
    const expr = buildAnimatedExpr(kfs, 0, 't', 1)!;
    assert.ok(Math.abs(evalFfmpegExpr(expr, { t: 0 }) - 50) < 0.01, expr);
    assert.ok(Math.abs(evalFfmpegExpr(expr, { t: 1 }) - 100) < 0.01, expr);
  });

  it('resolveAnimatedParam treats a single keyframe as the value, like the preview', () => {
    const one = resolveAnimatedParam(40, [{ time: 3, value: 75 }], 0, 5);
    assert.equal(one.constant, 75);
    const flat = resolveAnimatedParam(40, [{ time: 0, value: 10 }, { time: 2, value: 10 }], 0, 5);
    assert.equal(flat.constant, 10);
    const outside = resolveAnimatedParam(0, [{ time: 0, value: 0 }, { time: 1, value: 90 }], 2, 3);
    assert.equal(outside.constant, 90, 'the animation ends before this window');
    const moving = resolveAnimatedParam(0, [{ time: 0, value: 0 }, { time: 4, value: 80 }], 0, 5);
    assert.equal(moving.constant, null);
    assert.equal(moving.min, 0);
    assert.equal(moving.max, 80);
  });
});

// ---------------------------------------------------------------------------------------------
// Effects: an animated export frame at time t must equal the static export of the value at t.
// ---------------------------------------------------------------------------------------------

const FW = 96;
const FH = 54;

async function frameAt(filters: string[], t: number, source = `smptehdbars=s=${FW}x${FH}:r=${FPS}:d=4`): Promise<Buffer> {
  const { stdout } = await execFileAsync(
    getFfmpegPath(),
    [
      '-hide_banner', '-loglevel', 'error',
      '-f', 'lavfi', '-i', source,
      '-filter_complex', `[0:v]format=rgba${filters.length ? `,${filters.join(',')}` : ''},format=rgba[out]`,
      '-map', '[out]', '-ss', t.toFixed(3), '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgba', 'pipe:1',
    ],
    { encoding: 'buffer', maxBuffer: 16 * 1024 * 1024 }
  );
  return stdout as unknown as Buffer;
}

function diff(a: Buffer, b: Buffer): { max: number; mean: number } {
  assert.equal(a.length, b.length);
  let max = 0;
  let sum = 0;
  for (let i = 0; i < a.length; i += 1) {
    if (i % 4 === 3) continue; // alpha checked separately where it matters
    const d = Math.abs(a[i] - b[i]);
    max = Math.max(max, d);
    sum += d;
  }
  return { max, mean: sum / ((a.length / 4) * 3) };
}

function fxOf(type: string, params: Record<string, number | string | boolean>, id = `fx-${type}`): SequenceAppliedEffectPayload {
  return { id, type, category: 'video', name: type, enabled: true, params };
}

const ctxFor = (animatedProps: Record<string, SequenceKeyframe[]>, duration = 4): EffectAnimationContext => ({
  animatedProps,
  timeOffset: 0,
  duration,
  fps: FPS,
  uid: 't0',
});

/** fx keyframe list helper: value a at 0.4 s → value b at 2.4 s with the given easing. */
const ramp = (a: number, b: number, interpolation: KeyframeInterpolation = 'linear'): SequenceKeyframe[] => [
  { id: 'a', time: 0.4, value: a, interpolation },
  { id: 'b', time: 2.4, value: b, interpolation: 'linear' },
];

interface AnimatedCase {
  name: string;
  fx: SequenceAppliedEffectPayload;
  keyframes: Record<string, SequenceKeyframe[]>;
  tolMax: number;
  tolMean?: number;
  source?: string;
}

const CASES: AnimatedCase[] = [
  { name: 'Invert amount', fx: fxOf('invert', { amount: 100 }), keyframes: { amount: ramp(0, 100) }, tolMax: 1 },
  {
    name: 'Brightness & Contrast',
    fx: fxOf('brightness_contrast', { brightness: 0, contrast: 0 }),
    keyframes: { brightness: ramp(-30, 45, 'ease_in_out'), contrast: ramp(40, -35) },
    tolMax: 1,
  },
  {
    name: 'ProcAmp (all four)',
    fx: fxOf('procamp', { brightness: 0, contrast: 100, hue: 0, saturation: 100 }),
    keyframes: { brightness: ramp(0, 25), contrast: ramp(100, 140), hue: ramp(-90, 150, 'ease_out'), saturation: ramp(30, 220) },
    tolMax: 2,
  },
  {
    name: 'Tint amount (sepia)',
    fx: fxOf('tint', { mapBlack: '#000000', mapWhite: '#ffd9a0', amount: 100 }),
    keyframes: { amount: ramp(0, 100, 'ease_in') },
    tolMax: 2,
  },
  {
    name: 'Tint amount (duotone with an offset)',
    fx: fxOf('tint', { mapBlack: '#202060', mapWhite: '#ffffff', amount: 100 }),
    keyframes: { amount: ramp(10, 90) },
    tolMax: 2,
  },
  {
    name: 'Tint amount (inverted map, geq path)',
    fx: fxOf('tint', { mapBlack: '#ffffff', mapWhite: '#000000', amount: 100 }),
    keyframes: { amount: ramp(0, 100) },
    tolMax: 2,
  },
  {
    name: 'Lumetri Color (temperature, tint, exposure, contrast, saturation)',
    fx: fxOf('lumetri_color', { temperature: 0, tint: 0, exposure: 0, contrast: 0, saturation: 100, highlights: 0, shadows: 0 }),
    keyframes: {
      temperature: ramp(-60, 70),
      tint: ramp(-50, 40),
      exposure: ramp(-1, 1.5),
      contrast: ramp(-40, 60),
      saturation: ramp(40, 180),
    },
    tolMax: 3,
  },
  {
    name: 'Gaussian Blur blurriness',
    fx: fxOf('gaussian_blur', { blurriness: 0, dimensions: 'both' }),
    keyframes: { blurriness: ramp(0, 20) },
    tolMax: 3,
  },
  {
    name: 'Gaussian Blur blurriness (horizontal only)',
    fx: fxOf('gaussian_blur', { blurriness: 0, dimensions: 'horizontal' }),
    keyframes: { blurriness: ramp(2, 25) },
    tolMax: 3,
  },
  {
    name: 'Crop (all edges)',
    fx: fxOf('crop', { left: 0, top: 0, right: 0, bottom: 0 }),
    keyframes: { left: ramp(0, 30), top: ramp(5, 20), right: ramp(40, 0), bottom: ramp(0, 45) },
    tolMax: 0,
  },
  {
    name: 'Sharpen amount',
    fx: fxOf('sharpen', { amount: 0 }),
    keyframes: { amount: ramp(0, 90) },
    // unsharp is linear apart from clipping, so the faded copy differs only on clipped edges
    tolMax: 60,
    tolMean: 1.5,
  },
];

describe('Keyframed video effects export the value of the curve at every frame', () => {
  for (const c of CASES) {
    it(c.name, async () => {
      const animatedProps: Record<string, SequenceKeyframe[]> = {};
      for (const [k, list] of Object.entries(c.keyframes)) animatedProps[`fx:${c.fx.id}.${k}`] = list;
      const animated = buildAppliedVideoEffectsFilters([c.fx], ctxFor(animatedProps));
      assert.ok(
        animated.some((f) => f.startsWith('sendcmd=') || f.includes('eval=frame') || f.includes('blend=all_expr') || f.startsWith('geq=')),
        `animated chain expected, got ${animated.join(' , ').slice(0, 200)}`
      );
      for (const t of [0.2, 0.92, 1.4, 1.96, 3.0]) {
        const params = { ...c.fx.params };
        for (const [k, list] of Object.entries(c.keyframes)) params[k] = evaluateKeyframes(0, list, t);
        const reference = buildAppliedVideoEffectsFilters([{ ...c.fx, params }]);
        const [got, want] = await Promise.all([frameAt(animated, t, c.source), frameAt(reference, t, c.source)]);
        const d = diff(got, want);
        assert.ok(d.max <= c.tolMax, `t=${t}: max diff ${d.max} > ${c.tolMax}`);
        if (c.tolMean !== undefined) assert.ok(d.mean <= c.tolMean, `t=${t}: mean diff ${d.mean.toFixed(2)}`);
        if (c.fx.type === 'crop') {
          for (let i = 3; i < got.length; i += 4) assert.equal(got[i], want[i], 'crop alpha must match');
        }
      }
    });
  }

  it('Film Grain amount grows like the static noise strength', async () => {
    const fx = fxOf('film_grain', { amount: 0 });
    const animated = buildAppliedVideoEffectsFilters([fx], ctxFor({ [`fx:${fx.id}.amount`]: ramp(0, 40) }));
    const flat = `color=c=0x808080:s=${FW}x${FH}:r=${FPS}:d=4`;
    const clean = await frameAt([], 0, flat);
    const noiseStd = (buf: Buffer) => {
      let s = 0;
      for (let i = 0; i < buf.length; i += 4) s += (buf[i] - clean[i]) ** 2;
      return Math.sqrt(s / (buf.length / 4));
    };
    assert.ok(noiseStd(await frameAt(animated, 0.2, flat)) < 0.5, 'no grain before the first keyframe');
    const t = 1.96;
    const amount = evaluateKeyframes(0, ramp(0, 40), t);
    const got = noiseStd(await frameAt(animated, t, flat));
    const want = noiseStd(await frameAt(buildAppliedVideoEffectsFilters([fxOf('film_grain', { amount })]), t, flat));
    assert.ok(Math.abs(got - want) / want < 0.25, `grain std ${got.toFixed(2)} vs static ${want.toFixed(2)}`);
  });

  it('ProcAmp beyond the mixer range (300% saturation) hands 8-bit frames to the next effect', async () => {
    const bc = fxOf('brightness_contrast', { brightness: 20, contrast: 10 });
    const statik = fxOf('procamp', { brightness: 0, contrast: 100, hue: 40, saturation: 300 });
    const keyed = fxOf('procamp', { brightness: 0, contrast: 100, hue: 40, saturation: 100 }, 'pa');
    const keyedCtx = ctxFor({ [`fx:${keyed.id}.saturation`]: ramp(100, 300) });
    for (const [first, ctx] of [[statik, undefined], [keyed, keyedCtx]] as const) {
      const chained = buildAppliedVideoEffectsFilters([first, bc], ctx);
      assert.ok(chained.includes('format=rgba64le'), 'the 16-bit path is used');
      // Reference: the two effects with an explicit 8-bit hand-over between them
      const reference = [...buildAppliedVideoEffectsFilters([first], ctx), 'format=rgba', ...buildAppliedVideoEffectsFilters([bc])];
      const d = diff(await frameAt(chained, 2.8), await frameAt(reference, 2.8));
      assert.equal(d.max, 0, `${first.id}: max diff ${d.max}`);
    }
  });

  it('effects exported from an In point mid-animation continue from the curve value there', async () => {
    const inv = fxOf('invert', { amount: 0 }, 'inv-off');
    const blur = fxOf('gaussian_blur', { blurriness: 0, dimensions: 'both' }, 'blur-off');
    const amountKfs = [{ id: 'a', time: 0, value: 0 }, { id: 'b', time: 4, value: 100 }];
    const blurKfs = [{ id: 'c', time: 0, value: 0 }, { id: 'd', time: 4, value: 20 }];
    // The export window starts 1.5 s into the clip, so the chain's clock 0 is clip time 1.5.
    const ctx: EffectAnimationContext = {
      animatedProps: { 'fx:inv-off.amount': amountKfs, 'fx:blur-off.blurriness': blurKfs },
      timeOffset: 1.5,
      duration: 2.5,
      fps: FPS,
      uid: 'off',
    };
    const animated = buildAppliedVideoEffectsFilters([inv, blur], ctx);
    for (const t of [0.2, 1.2, 2.2]) {
      const clipT = t + 1.5;
      const reference = buildAppliedVideoEffectsFilters([
        fxOf('invert', { amount: evaluateKeyframes(0, amountKfs, clipT) }, 'inv-off'),
        fxOf('gaussian_blur', { blurriness: evaluateKeyframes(0, blurKfs, clipT), dimensions: 'both' }, 'blur-off'),
      ]);
      const d = diff(await frameAt(animated, t), await frameAt(reference, t));
      assert.ok(d.max <= 3, `t=${t}: max diff ${d.max}`);
    }
  });

  it('static parameters still compile to the exact same filters as before', () => {
    const fx = fxOf('invert', { amount: 25 });
    assert.deepEqual(buildAppliedVideoEffectsFilters([fx], ctxFor({})), buildAppliedVideoEffectsFilters([fx]));
    assert.deepEqual(buildAppliedVideoEffectsFilters([fxOf('horizontal_flip', {})], ctxFor({})), ['hflip']);
    // A single keyframe overrides the base value (the preview does the same)
    const single = buildAppliedVideoEffectsFilters([fx], ctxFor({ [`fx:${fx.id}.amount`]: [{ id: 'k', time: 1, value: 100 }] }));
    assert.deepEqual(single, buildAppliedVideoEffectsFilters([fxOf('invert', { amount: 100 })]));
  });
});

// ---------------------------------------------------------------------------------------------
// Audio: keyframed cutoff and channel volume / balance.
// ---------------------------------------------------------------------------------------------

/** RMS level (dB) per channel of `filters` applied to `source`, measured over [from, from + 0.4). */
function levels(source: string, filters: string[], from: number): number[] {
  const graph = `[0:a]aformat=channel_layouts=stereo${filters.length ? `,${filters.join(',')}` : ''},atrim=start=${from}:duration=0.4,astats=metadata=0[o]`;
  const r = spawnSync(getFfmpegPath(), ['-hide_banner', '-f', 'lavfi', '-i', source, '-filter_complex', graph, '-map', '[o]', '-f', 'null', '-'], {
    encoding: 'utf8',
  });
  const out = r.stderr;
  const perChannel = [...out.matchAll(/Channel: \d+[\s\S]*?RMS level dB: (-?[\d.]+|-inf)/g)].map((m) =>
    m[1] === '-inf' ? -200 : Number(m[1])
  );
  assert.ok(perChannel.length >= 2, `astats failed: ${out.slice(-400)}`);
  return perChannel.slice(0, 2);
}

function audioClip(partial: Partial<SequenceClipPayload>): SequenceClipPayload {
  return {
    id: 'a1',
    kind: 'audio',
    trackId: 'A1',
    mediaJobId: 'j1',
    timelineStart: 0,
    sourceIn: 0,
    sourceOut: 4,
    speed: 1,
    opacity: 100,
    opacityKeyframes: [],
    volumeDb: 0,
    volumeKeyframes: [],
    transform: { scale: 100, posX: 0, posY: 0, rotate: 0, flipH: false, flipV: false },
    transitionIn: { type: 'none', duration: 0 },
    transitionOut: { type: 'none', duration: 0 },
    disabled: false,
    fixedAudio: { volumeEnabled: true, channelVolumeEnabled: true, leftDb: 0, rightDb: 0, pannerEnabled: true, balance: 0 },
    appliedEffects: [],
    ...partial,
  };
}

describe('Keyframed audio parameters export', () => {
  it('Lowpass cutoff sweeps over time (asendcmd)', () => {
    const fx: SequenceAppliedEffectPayload = { id: 'lp', type: 'lowpass_filter', category: 'audio', name: 'Lowpass', enabled: true, params: { cutoff: 18000 } };
    const clip = audioClip({
      appliedEffects: [fx],
      animatedProps: { 'fx:lp.cutoff': [{ id: 'a', time: 1, value: 18000 }, { id: 'b', time: 2, value: 400 }] },
    });
    const filters = buildAppliedAudioEffectsFilters(clip, { timeOffset: 0, duration: 4, uid: 'ta' });
    assert.ok(filters[0].startsWith('asendcmd='), filters[0]);
    const noise = 'anoisesrc=d=4:c=white:r=48000:a=0.5';
    const hf = [...filters, 'highpass=f=4000'];
    const early = levels(noise, hf, 0.2)[0];
    const late = levels(noise, hf, 3.0)[0];
    const staticLate = levels(noise, ['lowpass=f=400', 'highpass=f=4000'], 3.0)[0];
    assert.ok(early > -25, `high frequencies pass before the sweep (${early} dB)`);
    assert.ok(Math.abs(late - staticLate) < 1.5, `after the sweep it equals a 400 Hz lowpass (${late} vs ${staticLate} dB)`);
  });

  it('Channel Volume and Balance keyframes become a per-sample gain (aeval)', () => {
    const clip = audioClip({
      animatedProps: {
        'audio.leftDb': [{ id: 'a', time: 1, value: 0 }, { id: 'b', time: 2, value: -20 }],
        'audio.balance': [{ id: 'c', time: 1, value: 0 }, { id: 'd', time: 2, value: -50 }],
      },
    });
    const filters = buildAppliedAudioEffectsFilters(clip, { timeOffset: 0, duration: 4, uid: 'tb' });
    assert.ok(filters[0].startsWith('aeval='), filters[0]);
    const tone = 'sine=f=440:r=48000:d=4';
    const [l0, r0] = levels(tone, [], 0.2);
    const [l1, r1] = levels(tone, filters, 3.0);
    // After 2 s: left −20 dB; balance −50 makes the right channel ×0.5 (−6 dB)
    assert.ok(Math.abs(l1 - (l0 - 20)) < 0.3, `left ${l1} vs ${l0 - 20}`);
    assert.ok(Math.abs(r1 - (r0 - 6.02)) < 0.3, `right ${r1} vs ${r0 - 6.02}`);
    const [le, re] = levels(tone, filters, 0.1);
    assert.ok(Math.abs(le - l0) < 0.3 && Math.abs(re - r0) < 0.3, 'unchanged before the keyframes start');
  });
});

// ---------------------------------------------------------------------------------------------
// Motion: Scale, Anchor Point and In / Out windows through the real compiler.
// ---------------------------------------------------------------------------------------------

const SW = 320;
const SH = 180;
const META: VideoMetadata = {
  jobId: 'job-v1',
  originalName: 'x.mp4',
  mediaType: 'video',
  durationSec: 4,
  width: SW,
  height: SH,
  displayWidth: SW,
  displayHeight: SH,
  rotation: 0,
  fps: FPS,
  videoCodec: 'h264',
  audioCodec: 'aac',
  hasAudio: false,
  bitrateKbps: 500,
  audioBitrateKbps: 0,
  containerFormat: 'mp4',
} as VideoMetadata;

/** A red full-height bar (x 25%..75%) shape clip on V2, 4 s long. */
function shapeClip(partial: Partial<SequenceClipPayload> = {}): SequenceClipPayload {
  return {
    id: 'shape',
    trackId: 'V2',
    kind: 'text',
    mediaJobId: null,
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
    shapeStyle: {
      shape: 'rectangle', x: 0.25, y: 0.25, w: 0.5, h: 0.5,
      fillEnabled: true, fillColor: '#ff0000', fillOpacity: 1,
      strokeEnabled: false, strokeColor: '#ffffff', strokeWidth: 0, cornerRadius: 0,
    },
    fixedVideo: {
      motionEnabled: true, uniformScale: true, scaleWidth: 100, rotation: 0, anchorX: 0, anchorY: 0,
      opacityEnabled: true, blendMode: 'normal',
      mask: { shape: 'none', x: 0.5, y: 0.5, w: 0.5, h: 0.5, feather: 0, expansion: 0, opacity: 100, inverted: false },
      reverseSpeed: false,
    },
    ...partial,
  };
}

function payloadWith(clips: SequenceClipPayload[]): SequenceExportPayload {
  return {
    primaryJobId: 'job-v1',
    tracks: [
      { id: 'V2', kind: 'video', visible: true, muted: false, solo: false },
      { id: 'V1', kind: 'video', visible: true, muted: false, solo: false },
    ],
    clips,
    workAreaIn: null,
    workAreaOut: null,
    settings: {
      resolutionPreset: 'original',
      preventUpscale: true,
      crop: { enabled: false, x: 0, y: 0, w: 1, h: 1, targetAspect: 'original', fill: 'crop', solidColor: '#000000' },
      effects: { stabilize: false, fadeIn: 0, fadeOut: 0, fps: FPS },
      audio: { removeAudio: true, bitrateKbps: 96, normalize: false, denoise: false },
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
  } as SequenceExportPayload;
}

async function sequenceFrame(payload: SequenceExportPayload, t: number, overrideWindow?: { start: number; end: number }): Promise<Buffer> {
  const mediaMap = new Map<string, MediaSourceEntry>([['job-v1', { filePath: 'unused.mp4', metadata: META }]]);
  const plan = calculateSequenceBitratePlan(payload, META);
  const compiled = compileSequenceFilterGraph({ payload, mediaMap, plan, includeAudioStream: false, outputPixFmt: 'rgba', overrideWindow });
  const { stdout } = await execFileAsync(
    getFfmpegPath(),
    ['-hide_banner', '-loglevel', 'error', '-filter_complex', compiled.filterComplex, '-map', compiled.videoMap ?? '[vout]',
      '-ss', t.toFixed(3), '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgba', 'pipe:1'],
    { encoding: 'buffer', maxBuffer: 64 * 1024 * 1024 }
  );
  return stdout as unknown as Buffer;
}

/** Horizontal extent of the red pixels on the middle row. */
function redSpan(buf: Buffer): { left: number; right: number; width: number; centre: number } {
  const y = Math.floor(SH / 2);
  let left = -1;
  let right = -1;
  for (let x = 0; x < SW; x += 1) {
    const i = (y * SW + x) * 4;
    if (buf[i] > 128 && buf[i + 1] < 80) {
      if (left < 0) left = x;
      right = x;
    }
  }
  return { left, right, width: right - left + 1, centre: (left + right + 1) / 2 };
}

describe('Keyframed Motion exports (Scale, Anchor Point, In / Out)', () => {
  it('animated Scale resizes the layer every frame around its centre', async () => {
    const scaleKfs = [{ id: 'a', time: 0.4, value: 50 }, { id: 'b', time: 2.4, value: 150 }];
    const payload = payloadWith([shapeClip({ animatedProps: { 'motion.scale': scaleKfs } })]);
    for (const t of [0.2, 1.4, 2.0, 3.2]) {
      const s = evaluateKeyframes(100, scaleKfs, t) / 100;
      const span = redSpan(await sequenceFrame(payload, t));
      const want = Math.min(SW, 0.5 * SW * s);
      assert.ok(Math.abs(span.width - want) <= 3, `t=${t}: width ${span.width} vs ${want.toFixed(1)}`);
      if (want < SW) assert.ok(Math.abs(span.centre - SW / 2) <= 2, `t=${t}: centre ${span.centre}`);
    }
  });

  it('Anchor Point moves the scaled picture like CSS transform-origin (static and keyframed)', async () => {
    const anchored = payloadWith([
      shapeClip({ transform: { scale: 50, posX: 0, posY: 0, rotate: 0, flipH: false, flipV: false }, fixedVideo: { ...shapeClip().fixedVideo!, anchorX: 100 } }),
    ]);
    const span = redSpan(await sequenceFrame(anchored, 1));
    // Scale 50% around the right edge: the layer centre moves to 0.75 W, the bar is 0.25 W wide.
    assert.ok(Math.abs(span.centre - 0.75 * SW) <= 2, `centre ${span.centre}`);
    assert.ok(Math.abs(span.width - 0.25 * SW) <= 2, `width ${span.width}`);

    const keyed = payloadWith([
      shapeClip({
        transform: { scale: 50, posX: 0, posY: 0, rotate: 0, flipH: false, flipV: false },
        animatedProps: { 'motion.anchorX': [{ id: 'a', time: 0, value: 0 }, { id: 'b', time: 2, value: 100 }] },
      }),
    ]);
    const mid = redSpan(await sequenceFrame(keyed, 1));
    assert.ok(Math.abs(mid.centre - 0.625 * SW) <= 2, `anchor halfway → centre ${mid.centre}`);
  });

  it('an In / Out export that starts mid-animation picks the animation up where it is', async () => {
    const payload = payloadWith([
      shapeClip({ animatedProps: { 'motion.posX': [{ id: 'a', time: 0, value: 0 }, { id: 'b', time: 2, value: 40 }] } }),
    ]);
    // Window starts 1 s into the clip: posX is already 20% there.
    const span = redSpan(await sequenceFrame(payload, 0, { start: 1, end: 4 }));
    assert.ok(Math.abs(span.centre - (SW / 2 + 0.2 * SW)) <= 2, `centre ${span.centre}`);
  });
});

// ---------------------------------------------------------------------------------------------
// Long graphs: per-frame commands go through -filter_complex_script.
// ---------------------------------------------------------------------------------------------

describe('Long keyframed graphs', () => {
  let workDir = '';
  before(async () => {
    workDir = await fs.mkdtemp(path.join(os.tmpdir(), 'kf-export-'));
  });
  after(async () => {
    await fs.rm(workDir, { recursive: true, force: true });
  });

  it('moves an over-long -filter_complex into a script file and leaves short graphs alone', async () => {
    const short = ['-i', 'x', '-filter_complex', 'null', '-map', '0'];
    assert.equal(externalizeLongFilterGraph(short, workDir).scriptPath, null);
    const long = ['-i', 'x', '-filter_complex', `null${',null'.repeat(INLINE_FILTER_GRAPH_LIMIT)}`, '-map', '0'];
    const out = externalizeLongFilterGraph(long, workDir);
    assert.ok(out.scriptPath);
    assert.deepEqual(out.args.slice(2, 3), ['-filter_complex_script']);
    assert.equal(await fs.readFile(out.scriptPath!, 'utf8'), long[3]);
  });

  it('renders a 12 s keyframed export end to end (graph far beyond the command-line limit)', async () => {
    const fx = fxOf('invert', { amount: 0 }, 'inv');
    const amountKfs = [
      { id: 'a', time: 0, value: 0, interpolation: 'linear' as const },
      { id: 'b', time: 12, value: 100, interpolation: 'linear' as const },
    ];
    const payload = payloadWith([
      shapeClip({ sourceOut: 12, appliedEffects: [fx], animatedProps: { 'fx:inv.amount': amountKfs } }),
    ]);
    const mediaMap = new Map<string, MediaSourceEntry>([['job-v1', { filePath: 'unused.mp4', metadata: META }]]);
    const plan = calculateSequenceBitratePlan(payload, META);
    const compiled = compileSequenceFilterGraph({ payload, mediaMap, plan, includeAudioStream: false });
    assert.ok(compiled.filterComplex.length > INLINE_FILTER_GRAPH_LIMIT, `graph is ${compiled.filterComplex.length} chars`);

    const outputPath = path.join(workDir, 'long.mp4');
    await runSequenceConversion({
      payload,
      mediaMap,
      outputPath,
      passLogPrefix: path.join(workDir, 'pass'),
      plan,
      onProgress: () => undefined,
      onProcessSpawned: () => undefined,
      isCancelled: () => false,
    });
    const probe = async (t: number) => {
      const { stdout } = await execFileAsync(
        getFfmpegPath(),
        ['-hide_banner', '-loglevel', 'error', '-ss', t.toFixed(2), '-i', outputPath, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1'],
        { encoding: 'buffer', maxBuffer: 16 * 1024 * 1024 }
      );
      const buf = stdout as unknown as Buffer;
      const i = (Math.floor(SH / 2) * SW + Math.floor(SW / 2)) * 3;
      return [buf[i], buf[i + 1], buf[i + 2]];
    };
    // Red bar inverted by a/100: R = 255 − 255a, G = B = 255a
    for (const t of [1, 6, 11]) {
      const a = t / 12;
      const [r, g] = await probe(t);
      assert.ok(Math.abs(r - 255 * (1 - a)) <= 12 && Math.abs(g - 255 * a) <= 12, `t=${t}: ${r},${g} vs a=${a.toFixed(2)}`);
    }
    const leftovers = (await fs.readdir(os.tmpdir())).filter((f) => f.startsWith(`mp4studio-graph-${process.pid}-`));
    assert.deepEqual(leftovers, [], 'the graph script is removed after the run');
  });
});
