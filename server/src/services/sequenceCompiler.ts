import fs from 'node:fs';
import type {
  BitratePlan,
  SequenceAppliedEffectPayload,
  SequenceClipPayload,
  SequenceExportPayload,
  SequenceKeyframe,
  ShapeStylePayload,
  TextPosition,
  VideoMetadata,
} from '../types.js';
import {
  calculateBitratePlan,
  isAudioOnlyFormat,
  toEvenDimension,
} from './bitrateCalculator.js';
import { clampLoudnessTarget } from './edlNormalizer.js';
import {
  buildKeyframeExpr,
  buildSendCmdFilter,
  exprNumber,
  resolveAnimatedParam,
  sampleFrameCommands,
  type AnimatedParam,
  type FilterCommand,
} from './keyframeAnimation.js';
import { resolveFrameRate } from './exportEncoder.js';
import {
  buildAtempoFilters,
  escapeDrawtext,
  escapeFfmpegFilterPath,
} from './filterGraphBuilder.js';

export interface MediaSourceEntry {
  filePath: string;
  metadata: VideoMetadata;
}

export interface CompiledSequenceGraph {
  inputArgs: string[];
  filterComplex: string;
  videoMap: string | null;
  audioMap: string | null;
  sequenceStart: number;
  sequenceEnd: number;
  sequenceDuration: number;
  hasAnyAudio: boolean;
  /** Number of `-i` media inputs (extra inputs such as subtitles start at this index). */
  inputCount: number;
  /** Export frame rate actually used for the composition canvas. */
  frameRate: { value: number; expr: string };
}

/**
 * Export frame rate for a sequence: explicit sequence fps, otherwise the primary media rate.
 */
export function resolveSequenceFrameRate(
  payload: SequenceExportPayload,
  mediaMap: Map<string, MediaSourceEntry>
): { value: number; expr: string } {
  const primaryFps = mediaMap.get(payload.primaryJobId)?.metadata.fps;
  return resolveFrameRate(payload.settings.effects.fps, primaryFps);
}

function getClipOutDuration(clip: SequenceClipPayload): number {
  return Math.max(0.05, (clip.sourceOut - clip.sourceIn) / Math.max(0.25, clip.speed || 1));
}

function resolveSystemFontPath(): string | null {
  const candidates =
    process.platform === 'win32'
      ? [
          'C:/Windows/Fonts/segoeui.ttf',
          'C:/Windows/Fonts/arial.ttf',
          'C:/Windows/Fonts/calibri.ttf',
        ]
      : [
          '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
          '/System/Library/Fonts/Helvetica.ttc',
        ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return null;
}

function getTextPosExpr(pos: TextPosition): { x: string; y: string } {
  switch (pos) {
    case 'top-left':
      return { x: '28', y: '28' };
    case 'top-center':
      return { x: '(w-text_w)/2', y: '28' };
    case 'top-right':
      return { x: 'w-text_w-28', y: '28' };
    case 'center':
      return { x: '(w-text_w)/2', y: '(h-text_h)/2' };
    case 'bottom-left':
      return { x: '28', y: 'h-text_h-32' };
    case 'bottom-center':
      return { x: '(w-text_w)/2', y: 'h-text_h-32' };
    default:
      return { x: 'w-text_w-28', y: 'h-text_h-32' };
  }
}

function hexToFfmpegColor(hex: string | undefined, fallback = '000000'): string {
  const clean = (hex ?? '').replace(/^#/, '');
  return /^[0-9a-fA-F]{6}$/.test(clean) ? `0x${clean}` : `0x${fallback}`;
}

/**
 * Builds an FFmpeg mathematical expression for any keyframed property supporting
 * Linear, Ease In (cubic), Ease Out (cubic), Auto Bezier / Ease In-Out (Hermite), and Hold.
 */
function hexToRgbTriple(hex: string | undefined, fallback: [number, number, number]): [number, number, number] {
  const clean = (hex ?? '').trim().replace(/^#/, '');
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return fallback;
  return [0, 2, 4].map((i) => parseInt(clean.slice(i, i + 2), 16)) as [number, number, number];
}

const fmtNum = (n: number) => Number(n.toFixed(3)).toString();

/**
 * A generated full-frame RGBA stream showing one Rectangle / Ellipse graphic (anti-aliased edges,
 * inner stroke), `durationSec` long. The shape is drawn once with geq and the frame is looped,
 * so even long graphics cost a single geq pass.
 */
export function buildShapeSourceFilter(
  shape: ShapeStylePayload,
  outW: number,
  outH: number,
  fps: string,
  durationSec: number
): string {
  const k = outH / 1080;
  const w = Math.max(2, Math.min(4, shape.w) * outW);
  const h = Math.max(2, Math.min(4, shape.h) * outH);
  const hw = w / 2;
  const hh = h / 2;
  const cx = Math.max(-2, Math.min(3, shape.x)) * outW + hw;
  const cy = Math.max(-2, Math.min(3, shape.y)) * outH + hh;
  const sw = shape.strokeEnabled ? Math.max(0, Math.min(Math.min(hw, hh), (shape.strokeWidth || 0) * k)) : 0;
  const rr = shape.shape === 'rectangle' ? Math.max(0, Math.min(hw, hh, (shape.cornerRadius || 0) * k)) : 0;
  const fillA = shape.fillEnabled ? Math.max(0, Math.min(1, shape.fillOpacity ?? 1)) : 0;
  const [fr, fg, fb] = hexToRgbTriple(shape.fillColor, [255, 255, 255]);
  const [sr, sg, sb] = hexToRgbTriple(shape.strokeColor, [0, 0, 0]);

  const px = '(X+0.5)';
  const py = '(Y+0.5)';
  // Signed distance to the edge in pixels (negative inside).
  const dist =
    shape.shape === 'ellipse'
      ? `(hypot((${px}-${fmtNum(cx)})/${fmtNum(hw)},(${py}-${fmtNum(cy)})/${fmtNum(hh)})-1)*${fmtNum(Math.min(hw, hh))}`
      : `hypot(max(abs(${px}-${fmtNum(cx)})-${fmtNum(hw - rr)},0),max(abs(${py}-${fmtNum(cy)})-${fmtNum(hh - rr)},0))+min(max(abs(${px}-${fmtNum(cx)})-${fmtNum(hw - rr)},abs(${py}-${fmtNum(cy)})-${fmtNum(hh - rr)}),0)-${fmtNum(rr)}`;
  // ld(1) coverage, ld(2) stroke alpha, ld(3) fill alpha, ld(4) total alpha (stroke over fill)
  const prelude =
    `st(0,${dist});st(1,clip(0.5-ld(0),0,1));` +
    `st(2,${sw > 0 ? `ld(1)*clip(0.5+ld(0)+${fmtNum(sw)},0,1)` : '0'});` +
    `st(3,ld(1)*${fmtNum(fillA)});st(4,ld(2)+ld(3)*(1-ld(2)))`;
  const channel = (s: number, f: number) =>
    `'${prelude};if(gt(ld(4),0),(${s}*ld(2)+${f}*ld(3)*(1-ld(2)))/ld(4),0)'`;
  const alpha = `'${prelude};255*ld(4)'`;

  return (
    `color=c=black@0:s=${outW}x${outH}:r=${fps}:d=0.1,format=rgba,` +
    `geq=r=${channel(sr, fr)}:g=${channel(sg, fg)}:b=${channel(sb, fb)}:a=${alpha},` +
    `loop=loop=-1:size=1:start=0,trim=duration=${Math.max(0.04, durationSec).toFixed(3)},setpts=PTS-STARTPTS`
  );
}

export function buildAnimatedExpr(
  keyframes: SequenceKeyframe[] | undefined,
  fallbackValue: number,
  timeVar: 't' | 'T' = 't',
  timeOffset = 0,
  scaleFactor = 1
): string | null {
  if (!keyframes || keyframes.length === 0) return null;
  void fallbackValue;
  // Keyframes before the window keep negative times (an In / Out export may start mid-animation).
  return buildKeyframeExpr(keyframes, timeVar, timeOffset, scaleFactor);
}

/**
 * Builds an FFmpeg piecewise opacity expression (0..1) from Effect Controls / Pen Tool keyframes.
 */
export function buildOpacityKeyframeExpr(
  keyframes: SequenceKeyframe[],
  fallbackPct: number,
  timeOffset = 0
): string | null {
  const expr = buildAnimatedExpr(keyframes, fallbackPct / 100, 'T', timeOffset, 0.01);
  if (!expr) return null;
  return `clip(${expr},0,1)`;
}

/**
 * Builds an FFmpeg dB volume expression from Effect Controls / Pen Tool keyframes.
 */
export function buildVolumeKeyframeExpr(
  keyframes: SequenceKeyframe[],
  fallbackDb: number,
  timeOffset = 0
): string | null {
  if (keyframes.length === 0) {
    if (Math.abs(fallbackDb) < 0.05) return null;
    return `${fallbackDb.toFixed(1)}dB`;
  }
  const sorted = [...keyframes].sort((a, b) => a.time - b.time);
  if (sorted.length === 1) {
    const db = sorted[0].value;
    return Math.abs(db) < 0.05 ? null : `${db.toFixed(1)}dB`;
  }
  const dbExpr = buildAnimatedExpr(sorted, fallbackDb, 't', timeOffset, 1);
  if (!dbExpr) return null;
  return `pow(10,(${dbExpr})/20)`;
}

function mapBlendModeToFfmpeg(mode: string | undefined): string | null {
  switch (mode) {
    case 'multiply':
      return 'multiply';
    case 'screen':
      return 'screen';
    case 'overlay':
      return 'overlay';
    case 'darken':
      return 'darken';
    case 'lighten':
      return 'lighten';
    case 'hard_light':
      return 'hardlight';
    case 'soft_light':
      return 'softlight';
    case 'difference':
      return 'difference';
    case 'exclusion':
      return 'exclusion';
    default:
      return null;
  }
}

type Mat3 = [number, number, number, number, number, number, number, number, number];

/** CSS hue-rotate() matrix (Filter Effects spec) so the export matches the live preview. */
function cssHueRotateMatrix(deg: number): Mat3 {
  const r = (deg * Math.PI) / 180;
  const c = Math.cos(r);
  const sn = Math.sin(r);
  return [
    0.213 + c * 0.787 - sn * 0.213, 0.715 - c * 0.715 - sn * 0.715, 0.072 - c * 0.072 + sn * 0.928,
    0.213 - c * 0.213 + sn * 0.143, 0.715 + c * 0.285 + sn * 0.14, 0.072 - c * 0.072 - sn * 0.283,
    0.213 - c * 0.213 - sn * 0.787, 0.715 - c * 0.715 + sn * 0.715, 0.072 + c * 0.928 + sn * 0.072,
  ];
}

/** CSS saturate() matrix. */
function cssSaturateMatrix(sat: number): Mat3 {
  const v = sat;
  return [
    0.213 + 0.787 * v, 0.715 - 0.715 * v, 0.072 - 0.072 * v,
    0.213 - 0.213 * v, 0.715 + 0.285 * v, 0.072 - 0.072 * v,
    0.213 - 0.213 * v, 0.715 - 0.715 * v, 0.072 + 0.928 * v,
  ];
}

function mulMat3(a: Mat3, b: Mat3): Mat3 {
  const out = new Array(9).fill(0) as Mat3;
  for (let i = 0; i < 3; i += 1) {
    for (let j = 0; j < 3; j += 1) {
      out[i * 3 + j] = a[i * 3] * b[j] + a[i * 3 + 1] * b[3 + j] + a[i * 3 + 2] * b[6 + j];
    }
  }
  return out;
}

const m4 = (n: number) => Number(n.toFixed(4)).toString();

function colorChannelMixer(m: Mat3): string {
  return `colorchannelmixer=rr=${m4(m[0])}:rg=${m4(m[1])}:rb=${m4(m[2])}:gr=${m4(m[3])}:gg=${m4(m[4])}:gb=${m4(m[5])}:br=${m4(m[6])}:bg=${m4(m[7])}:bb=${m4(m[8])}`;
}

/**
 * colorchannelmixer only takes coefficients in [-2, 2], but ProcAmp's saturate · hue-rotate
 * reaches ±3.75 (300% saturation). Mix at half strength, then double: clamp(2·clamp(x/2))
 * equals clamp(x) for every x. Both steps run at 16 bits so the halving loses no precision,
 * and the frame goes back to 8 bits afterwards: the lutrgb / geq effects after it count in 0..255.
 */
const MIXER_LIMIT = 2;
const MIXER_HIGH_PRECISION = 'format=rgba64le';
const DOUBLE_RGB = ['colorchannelmixer=rr=2:gg=2:bb=2', 'format=rgba'];

function procampMixerFilters(m: Mat3): string[] {
  if (m.every((v) => Math.abs(v) <= MIXER_LIMIT)) return [colorChannelMixer(m)];
  return [MIXER_HIGH_PRECISION, colorChannelMixer(m.map((v) => v / 2) as Mat3), ...DOUBLE_RGB];
}

/** Same per-channel curve on R, G and B (alpha untouched). */
function lutRgbSame(expr: string): string {
  return `lutrgb=r='${expr}':g='${expr}':b='${expr}'`;
}

/** CSS brightness(b) then contrast(c), each clamped like the browser does. */
function brightnessContrastLut(bright: number, contrast: number): string {
  return lutRgbSame(`clip((clip(val*${m4(bright)},0,255)-127.5)*${m4(contrast)}+127.5,0,255)`);
}

/** Premiere Tint (mirrors client/src/lib/colorMatrix.ts tintMatrix). */
export function buildTintFilters(blackHex: string, whiteHex: string, amount: number): string[] {
  const a = Math.max(0, Math.min(1, amount));
  if (a < 0.005) return [];
  const [b0, b1, b2] = hexToRgbTriple(blackHex, [0, 0, 0]).map((v) => v / 255);
  const [w0, w1, w2] = hexToRgbTriple(whiteHex, [255, 255, 255]).map((v) => v / 255);
  const black = [b0, b1, b2];
  const white = [w0, w1, w2];
  const luma = [0.2126, 0.7152, 0.0722];
  const m = [] as number[];
  for (let c = 0; c < 3; c += 1) {
    for (let j = 0; j < 3; j += 1) m.push((j === c ? 1 - a : 0) + a * (white[c] - black[c]) * luma[j]);
  }
  const offsets = black.map((v) => a * v * 255);
  const anyNegative = m.some((v) => v < -1e-6);
  const anyOffset = offsets.some((v) => v > 0.5);
  if (anyNegative && anyOffset) {
    // Negative coefficients plus an offset would clip too early in colorchannelmixer: exact geq fallback.
    const ch = (c: number) =>
      `clip(${m4(m[c * 3])}*r(X,Y)+${m4(m[c * 3 + 1])}*g(X,Y)+${m4(m[c * 3 + 2])}*b(X,Y)+${m4(offsets[c])},0,255)`;
    return [`geq=r='${ch(0)}':g='${ch(1)}':b='${ch(2)}'`];
  }
  const out = [colorChannelMixer(m as Mat3)];
  if (anyOffset) {
    out.push(
      `lutrgb=r='clip(val+${m4(offsets[0])},0,255)':g='clip(val+${m4(offsets[1])},0,255)':b='clip(val+${m4(offsets[2])},0,255)'`
    );
  }
  return out;
}

/** Per-clip timing the effect compilers need to animate keyframed parameters. */
export interface EffectAnimationContext {
  /** Effect Controls keyframes of the clip (`fx:<effectId>.<param>` lists). */
  animatedProps?: Record<string, SequenceKeyframe[]>;
  /** Clip-local time (s) at the chain's first frame: the export window may start mid-clip. */
  timeOffset: number;
  /** Chain duration in seconds. */
  duration: number;
  /** Frame rate used to sample explicit per-frame commands. */
  fps: number;
  /** Unique prefix for filter instance names and pad labels within the whole graph. */
  uid: string;
}

const CCM_KEYS = ['rr', 'rg', 'rb', 'gr', 'gg', 'gb', 'br', 'bg', 'bb'] as const;

/** CSS luma weights used by hue-rotate() / saturate(). */
const CSS_LUMA = [0.213, 0.715, 0.072];
/** Sine part of the CSS hue-rotate() matrix. */
const CSS_HUE_SIN: Mat3 = [-0.213, -0.715, 0.928, 0.143, 0.14, -0.283, -0.787, 0.715, 0.072];

/**
 * One coefficient of saturate(s) · hue-rotate(h) written with ld(0) = s and ld(1) = h (radians).
 * Expands L + s·cos·(I − L) + s·sin·K + (1 − s)·sin·(L·K), which equals mulMat3(S, H) exactly.
 */
function procampCoefficientExpr(index: number): string {
  const i = Math.floor(index / 3);
  const j = index % 3;
  const l = CSS_LUMA[j];
  const d = (i === j ? 1 : 0) - l;
  const k = CSS_HUE_SIN[index];
  const lk = CSS_LUMA[0] * CSS_HUE_SIN[j] + CSS_LUMA[1] * CSS_HUE_SIN[3 + j] + CSS_LUMA[2] * CSS_HUE_SIN[6 + j];
  const f = (n: number) => (n < 0 ? `(${m6(n)})` : m6(n));
  return `${m6(l)}+ld(0)*cos(ld(1))*${f(d)}+ld(0)*sin(ld(1))*${f(k)}+(1-ld(0))*sin(ld(1))*${f(lk)}`;
}

const m6 = (n: number) => exprNumber(n, 6);

/** `+n` / `-n` suffix for an expression. */
const signedTerm = (n: number) => (n < 0 ? `-${m4(-n)}` : `+${m4(n)}`);

/** The per-unit-amount parts of the Tint matrix: M(a) = (1 − a)·I + a·K, offset(a) = a·black·255. */
function tintParts(blackHex: string, whiteHex: string): { k: number[]; offsets: number[] } {
  const black = hexToRgbTriple(blackHex, [0, 0, 0]).map((v) => v / 255);
  const white = hexToRgbTriple(whiteHex, [255, 255, 255]).map((v) => v / 255);
  const luma = [0.2126, 0.7152, 0.0722];
  const k: number[] = [];
  for (let c = 0; c < 3; c += 1) {
    for (let j = 0; j < 3; j += 1) k.push((white[c] - black[c]) * luma[j]);
  }
  return { k, offsets: black.map((v) => v * 255) };
}

/** Film grain on the three colour components only, so a shape's alpha stays clean. */
function grainFilter(strength: number): string {
  return `noise=c0s=${strength}:c1s=${strength}:c2s=${strength}:allf=t+u`;
}

/** CSS brightness(b) then contrast(c) curve for lutrgb. */
function brightnessContrastCurve(bright: number, contrast: number): string {
  return `clip((clip(val*${m4(bright)},0,255)-127.5)*${m4(contrast)}+127.5,0,255)`;
}

/**
 * Compiles a clip's applied video effects (Lumetri Color, Gaussian Blur, Crop, Ultra Key,
 * Sharpen, Film Grain, ProcAmp, Tint, ...) into FFmpeg filters in stack order.
 *
 * Keyframed parameters (`fx:<id>.<param>` in the clip's animatedProps) are animated so the
 * export follows the same curve as the preview: a leading `sendcmd` re-evaluates numeric
 * filter options every frame, `eq` uses its own per-frame expressions, lutrgb curves get
 * per-frame commands, and Sharpen / Film Grain fade a full-strength copy in with `blend`.
 * Without a context every parameter is static (a single keyframe still wins, like the preview).
 */
export function buildAppliedVideoEffectsFilters(
  effects: SequenceAppliedEffectPayload[] | undefined,
  ctx?: EffectAnimationContext
): string[] {
  if (!effects || effects.length === 0) return [];
  const anim: EffectAnimationContext = ctx ?? { timeOffset: 0, duration: 0, fps: 30, uid: 'fx' };
  const filters: string[] = [];
  const cropBars: string[] = [];
  const commands: FilterCommand[] = [];
  let serial = 0;
  const instance = (filter: string) => `${filter}@${anim.uid}_${serial++}`;
  const padLabel = () => `${anim.uid}_p${serial++}`;
  const everyFrame = (target: string, command: string, arg: string) =>
    commands.push({ at: 0, mode: 'expr', target, command, arg });
  const perFrame = (build: (t: number) => Array<{ target: string; command: string; arg: string }>) =>
    commands.push(...sampleFrameCommands(anim.duration, anim.fps, build));
  const rgb = (target: string, arg: string) =>
    (['r', 'g', 'b'] as const).map((command) => ({ target, command, arg }));

  for (const fx of effects) {
    if (!fx.enabled || fx.category !== 'video') continue;
    const param = (k: string, def = 0): AnimatedParam =>
      resolveAnimatedParam(
        Number(fx.params[k] ?? def) || 0,
        anim.animatedProps?.[`fx:${fx.id}.${k}`],
        anim.timeOffset,
        anim.duration
      );
    const num = (k: string, def = 0) => param(k, def).at(0);

    if (fx.type === 'lumetri_color') {
      const temp = param('temperature', 0);
      const tint = param('tint', 0);
      const exposure = param('exposure', 0);
      const contrast = param('contrast', 0);
      const saturation = param('saturation', 100);
      const highlights = num('highlights', 0);
      const shadows = num('shadows', 0);
      const fadeFilm = num('fadeFilm', 0);
      const sharpen = num('sharpen', 0);
      const vignette = num('vignette', 0);
      // Premiere temperature (-100 cool .. +100 warm) -> colortemperature Kelvin (2500..11500)
      const kelvin = (v: number) => Math.round(Math.max(2000, Math.min(12000, 6500 - v * 35)));

      if (temp.constant === null) {
        const id = instance('colortemperature');
        const t0 = temp.at(0);
        filters.push(`${id}=temperature=${kelvin(t0)}:mix=${Math.abs(t0) > 2 ? 1 : 0}`);
        const e = temp.expr('T');
        everyFrame(id, 'temperature', `round(clip(6500-(${e})*35,2000,12000))`);
        everyFrame(id, 'mix', `gt(abs(${e}),2)`);
      } else if (Math.abs(temp.constant) > 2) {
        filters.push(`colortemperature=temperature=${kelvin(temp.constant)}`);
      }

      const fadeB = fadeFilm * 0.0012;
      const fadeC = fadeFilm * 0.003;
      if (exposure.constant === null || contrast.constant === null || saturation.constant === null) {
        filters.push(
          `eq=brightness='clip((${exposure.expr('t')})*0.18${signedTerm(fadeB)},-0.8,0.8)'` +
            `:contrast='clip(1+(${contrast.expr('t')})/100${signedTerm(-fadeC)},0.2,2.5)'` +
            `:saturation='clip((${saturation.expr('t')})/100,0,3)':eval=frame`
        );
      } else {
        const eqBright = Math.max(-0.8, Math.min(0.8, exposure.constant * 0.18 + fadeB));
        const eqContrast = Math.max(0.2, Math.min(2.5, 1 + contrast.constant / 100 - fadeC));
        const eqSat = Math.max(0, Math.min(3, saturation.constant / 100));
        if (
          Math.abs(eqBright) > 0.005 ||
          Math.abs(eqContrast - 1) > 0.01 ||
          Math.abs(eqSat - 1) > 0.01
        ) {
          filters.push(
            `eq=brightness=${eqBright.toFixed(3)}:contrast=${eqContrast.toFixed(3)}:saturation=${eqSat.toFixed(3)}`
          );
        }
      }

      const hAdj = Math.max(-0.4, Math.min(0.4, highlights / 250)).toFixed(3);
      const sAdj = Math.max(-0.4, Math.min(0.4, shadows / 250)).toFixed(3);
      const toneOn = Math.abs(highlights) > 2 || Math.abs(shadows) > 2;
      const gmOf = (v: number) => Math.max(-0.5, Math.min(0.5, -v / 220)).toFixed(3);
      const tones = `rh=${hAdj}:gh=${hAdj}:bh=${hAdj}:rs=${sAdj}:gs=${sAdj}:bs=${sAdj}`;
      if (tint.constant === null) {
        const id = instance('colorbalance');
        const t0 = tint.at(0);
        filters.push(`${id}=gm=${toneOn || Math.abs(t0) > 2 ? gmOf(t0) : '0'}:${tones}`);
        const e = tint.expr('T');
        const gm = `clip(-(${e})/220,-0.5,0.5)`;
        everyFrame(id, 'gm', toneOn ? gm : `if(gt(abs(${e}),2),${gm},0)`);
      } else if (Math.abs(tint.constant) > 2 || toneOn) {
        filters.push(`colorbalance=gm=${gmOf(tint.constant)}:${tones}`);
      }

      if (sharpen > 1) {
        const lumaAmt = Math.min(2.5, (sharpen / 100) * 2.0).toFixed(2);
        filters.push(`unsharp=5:5:${lumaAmt}:5:5:0`);
      }

      if (Math.abs(vignette) > 2) {
        const angle = Math.max(0.15, Math.min(1.4, (Math.abs(vignette) / 100) * 1.1)).toFixed(3);
        const mode = vignette < 0 ? 'forward' : 'backward';
        filters.push(`vignette=angle=${angle}:mode=${mode}`);
      }
    } else if (fx.type === 'gaussian_blur') {
      const blur = param('blurriness', 0);
      const dim = String(fx.params.dimensions ?? 'both');
      if (blur.constant === null) {
        const id = instance('gblur');
        const t0 = blur.at(0);
        const s0 = t0 > 0.2 ? Math.max(0.01, Number((t0 * 0.45).toFixed(2))) : 0.01;
        const e = blur.expr('T');
        const sigma = `if(gt(${e},0.2),(${e})*0.45,0)`;
        if (dim === 'horizontal') {
          filters.push(`${id}=sigma=${s0}:sigmaV=0`);
          everyFrame(id, 'sigma', sigma);
        } else if (dim === 'vertical') {
          filters.push(`${id}=sigma=0.01:sigmaV=${s0}`);
          everyFrame(id, 'sigmaV', sigma);
        } else {
          filters.push(`${id}=sigma=${s0}:sigmaV=${s0}`);
          everyFrame(id, 'sigma', sigma);
          everyFrame(id, 'sigmaV', sigma);
        }
      } else {
        const b = Math.max(0, blur.constant);
        if (b > 0.2) {
          const sigma = Number((b * 0.45).toFixed(2));
          if (dim === 'horizontal') filters.push(`gblur=sigma=${sigma}:sigmaV=0`);
          else if (dim === 'vertical') filters.push(`gblur=sigma=0.01:sigmaV=${sigma}`);
          else filters.push(`gblur=sigma=${sigma}`);
        }
      }
    } else if (fx.type === 'sharpen') {
      const amount = param('amount', 0);
      const strength = (v: number) => (v > 1 ? Math.min(3, (v / 100) * 2.5) : 0);
      if (amount.constant === null) {
        // unsharp is linear in its amount: fade a full-strength copy in with the keyframed share.
        const peak = Number(strength(amount.max).toFixed(2));
        if (peak > 0) {
          const e = amount.expr('T');
          const [a, b, c] = [padLabel(), padLabel(), padLabel()];
          filters.push(
            `split[${a}][${b}];[${b}]unsharp=5:5:${peak.toFixed(2)}:5:5:0[${c}];` +
              `[${a}][${c}]blend=all_expr='A+(B-A)*if(gt(${e},1),min(3,(${e})/100*2.5),0)/${peak}'`
          );
        }
      } else {
        const amt = Math.max(0, amount.constant);
        if (amt > 1) {
          filters.push(`unsharp=5:5:${Math.min(3, (amt / 100) * 2.5).toFixed(2)}:5:5:0`);
        }
      }
    } else if (fx.type === 'crop') {
      // Like the preview's clip-path inset(): cropped edges turn transparent, the picture keeps
      // its size and place. Applied after the other effects (the preview clips last too).
      for (const side of ['left', 'top', 'right', 'bottom'] as const) {
        const p = param(side, 0);
        const horizontal = side === 'left' || side === 'right';
        const leading = side === 'left' || side === 'top';
        const box = (pos: string, size: string) =>
          horizontal ? `x=${pos}:y=0:w=${size}:h=ih` : `x=0:y=${pos}:w=iw:h=${size}`;
        if (p.constant !== null) {
          const f = Math.max(0, Math.min(95, p.constant)) / 100;
          if (f <= 0) continue;
          const dim = horizontal ? 'iw' : 'ih';
          const size = `max(1,round(${dim}*${m4(f)}))`;
          cropBars.push(
            `drawbox=${box(leading ? '0' : `'${dim}-${size}'`, `'${size}'`)}:color=black@0:t=fill:replace=1`
          );
          continue;
        }
        const id = instance('drawbox');
        cropBars.push(`${id}=${box('-10', '1')}:color=black@0:t=fill:replace=1`);
        const D = horizontal ? 'W' : 'H';
        const px = `round(${D}*clip(${p.expr('T')},0,95)/100)`;
        everyFrame(id, horizontal ? 'x' : 'y', leading ? `if(lt(${px},1),-10,0)` : `if(lt(${px},1),${D}+10,${D}-${px})`);
        everyFrame(id, horizontal ? 'w' : 'h', `max(1,${px})`);
      }
    } else if (fx.type === 'ultra_key') {
      const col = hexToFfmpegColor(String(fx.params.keyColor ?? '#00b140'), '00b140');
      const sim = Math.max(0.01, Math.min(0.7, num('similarity', 0.18))).toFixed(3);
      const blend = Math.max(0, Math.min(0.6, num('blend', 0.08))).toFixed(3);
      const spill = num('spillSuppression', 45);
      filters.push('format=rgba');
      filters.push(`chromakey=color=${col}:similarity=${sim}:blend=${blend}`);
      if (spill > 5) {
        // Choose green or blue despill depending on key color
        const cleanHex = String(fx.params.keyColor ?? '00b140').replace(/^#/, '');
        const gVal = parseInt(cleanHex.slice(2, 4) || 'b1', 16);
        const bVal = parseInt(cleanHex.slice(4, 6) || '40', 16);
        const despillType = bVal > gVal ? 'blue' : 'green';
        filters.push(`despill=type=${despillType}:mix=${Math.min(1, spill / 100).toFixed(2)}`);
      }
    } else if (fx.type === 'film_grain') {
      const amount = param('amount', 0);
      const level = (v: number) => Math.max(0, Math.min(60, Math.round(v)));
      if (amount.constant === null) {
        // Additive noise scales linearly too: blend a full-strength copy by the keyframed share.
        const peak = level(amount.max);
        if (peak > 0) {
          const [a, b, c] = [padLabel(), padLabel(), padLabel()];
          filters.push(
            `split[${a}][${b}];[${b}]${grainFilter(peak)}[${c}];` +
              `[${a}][${c}]blend=all_expr='A+(B-A)*clip(round(${amount.expr('T')}),0,60)/${peak}'`
          );
        }
      } else {
        const amt = level(amount.constant);
        if (amt > 0) filters.push(grainFilter(amt));
      }
    } else if (fx.type === 'brightness_contrast' || fx.type === 'procamp') {
      const isProc = fx.type === 'procamp';
      const bright = param('brightness', 0);
      const contrast = param('contrast', isProc ? 100 : 0);
      const bOf = (v: number) => Math.max(0, 1 + v / 100);
      const cOf = (v: number) => Math.max(0, isProc ? v / 100 : 1 + v / 100);
      if (bright.constant === null || contrast.constant === null) {
        const id = instance('lutrgb');
        const curve = (t: number) => {
          const b = bOf(bright.at(t));
          const c = cOf(contrast.at(t));
          return Math.abs(b - 1) > 0.005 || Math.abs(c - 1) > 0.005 ? brightnessContrastCurve(b, c) : 'val';
        };
        const c0 = curve(0);
        filters.push(`${id}=r='${c0}':g='${c0}':b='${c0}'`);
        perFrame((t) => rgb(id, curve(t)));
      } else {
        const b = bOf(bright.constant);
        const c = cOf(contrast.constant);
        if (Math.abs(b - 1) > 0.005 || Math.abs(c - 1) > 0.005) {
          filters.push(brightnessContrastLut(b, c));
        }
      }
      if (isProc) {
        const hue = param('hue', 0);
        const sat = param('saturation', 100);
        const matrixAt = (t: number) =>
          mulMat3(cssSaturateMatrix(Math.max(0, sat.at(t) / 100)), cssHueRotateMatrix(hue.at(t)));
        if (hue.constant === null || sat.constant === null) {
          // Preview order: hue-rotate() then saturate()
          let peak = 0;
          const step = 1 / Math.max(1, anim.fps);
          for (let t = 0; t <= anim.duration + step; t += step) {
            peak = Math.max(peak, ...matrixAt(t).map(Math.abs));
          }
          const half = peak > MIXER_LIMIT;
          const id = instance('colorchannelmixer');
          const m0 = matrixAt(0).map((v) => (half ? v / 2 : v)) as Mat3;
          if (half) filters.push(MIXER_HIGH_PRECISION);
          filters.push(colorChannelMixer(m0).replace('colorchannelmixer=', `${id}=`));
          const setup = `st(0,max(0,(${sat.expr('T')})/100));st(1,(${hue.expr('T')})*PI/180);`;
          CCM_KEYS.forEach((key, idx) =>
            everyFrame(id, key, setup + (half ? `(${procampCoefficientExpr(idx)})/2` : procampCoefficientExpr(idx)))
          );
          if (half) filters.push(...DOUBLE_RGB);
        } else {
          const h = hue.constant;
          const s = Math.max(0, sat.constant / 100);
          if (Math.abs(h) > 0.05 || Math.abs(s - 1) > 0.005) {
            filters.push(...procampMixerFilters(matrixAt(0)));
          }
        }
      }
    } else if (fx.type === 'black_white') {
      filters.push(colorChannelMixer([0.2126, 0.7152, 0.0722, 0.2126, 0.7152, 0.0722, 0.2126, 0.7152, 0.0722]));
    } else if (fx.type === 'invert') {
      const amount = param('amount', 100);
      const curve = (v: number) => {
        const a = Math.max(0, Math.min(1, v / 100));
        return a > 0.005 ? `clip(val*${m4(1 - 2 * a)}+${m4(255 * a)},0,255)` : 'val';
      };
      if (amount.constant === null) {
        const id = instance('lutrgb');
        const c0 = curve(amount.at(0));
        filters.push(`${id}=r='${c0}':g='${c0}':b='${c0}'`);
        perFrame((t) => rgb(id, curve(amount.at(t))));
      } else {
        const c = curve(amount.constant);
        if (c !== 'val') filters.push(lutRgbSame(c));
      }
    } else if (fx.type === 'tint') {
      const amount = param('amount', 100);
      const blackHex = String(fx.params.mapBlack ?? '#000000');
      const whiteHex = String(fx.params.mapWhite ?? '#ffffff');
      if (amount.constant !== null) {
        filters.push(...buildTintFilters(blackHex, whiteHex, amount.constant / 100));
      } else {
        const { k, offsets } = tintParts(blackHex, whiteHex);
        const share = (t: number) => Math.max(0, Math.min(1, amount.at(t) / 100));
        const peak = Math.max(0, Math.min(1, amount.max / 100));
        const coefAt = (a: number) => k.map((v, idx) => (idx % 4 === 0 ? 1 - a : 0) + a * v);
        const coefExpr = (idx: number) =>
          idx % 4 === 0 ? `1-ld(0)+ld(0)*${m4(k[idx])}` : `ld(0)*${m4(k[idx])}`;
        const setup = `st(0,clip((${amount.expr('T')})/100,0,1));`;
        const anyNegative = coefAt(peak).some((v) => v < -1e-6);
        const anyOffset = offsets.some((v) => v * peak > 0.5);
        if (anyNegative && anyOffset) {
          // Exact per-pixel fallback (see buildTintFilters)
          const ch = (c: number) =>
            `${setup}clip(${[0, 1, 2]
              .map((j) => `(${coefExpr(c * 3 + j)})*${'rgb'[j]}(X,Y)`)
              .join('+')}+ld(0)*${m4(offsets[c])},0,255)`;
          filters.push(`geq=r='${ch(0)}':g='${ch(1)}':b='${ch(2)}'`);
        } else {
          const id = instance('colorchannelmixer');
          filters.push(colorChannelMixer(coefAt(share(0)) as Mat3).replace('colorchannelmixer=', `${id}=`));
          CCM_KEYS.forEach((key, idx) => everyFrame(id, key, setup + coefExpr(idx)));
          if (anyOffset) {
            const lut = instance('lutrgb');
            const curve = (t: number, c: number) => {
              const off = share(t) * offsets[c];
              return off > 0.0005 ? `clip(val+${m4(off)},0,255)` : 'val';
            };
            filters.push(`${lut}=r='${curve(0, 0)}':g='${curve(0, 1)}':b='${curve(0, 2)}'`);
            perFrame((t) =>
              (['r', 'g', 'b'] as const).map((command, c) => ({ target: lut, command, arg: curve(t, c) }))
            );
          }
        }
      }
    } else if (fx.type === 'horizontal_flip') {
      filters.push('hflip');
    } else if (fx.type === 'vertical_flip') {
      filters.push('vflip');
    }
  }

  if (cropBars.length > 0) filters.push('format=rgba', ...cropBars);
  const send = buildSendCmdFilter('sendcmd', commands);
  if (send) filters.unshift(send);
  return filters;
}

/** Video transitions that reveal the clip through a moving soft-edged mask (time-reversed on the way out). */
const MASK_TRANSITIONS = new Set(['wipe', 'barn_doors', 'iris_round']);

/** geq alpha-mask filter for a Wipe / Barn Doors / Iris Round transition at one clip edge. */
export function buildMaskTransitionFilter(
  type: string,
  edge: 'in' | 'out',
  transitionSec: number,
  clipDurSec: number
): string | null {
  if (!MASK_TRANSITIONS.has(type) || transitionSec <= 0) return null;
  const td = Math.max(0.04, transitionSec);
  const P = edge === 'in' ? `(T/${m4(td)})` : `((${m4(clipDurSec)}-T)/${m4(td)})`;
  const F = 'W*0.04';
  const mask =
    type === 'wipe'
      ? `clip((${P}*W*1.04-X)/(${F}),0,1)`
      : type === 'barn_doors'
      ? `clip((${P}*W*0.54-abs(X-W/2))/(${F}),0,1)`
      : `clip((${P}*(hypot(W,H)/2+${F})-hypot(X-W/2,Y-H/2))/(${F}),0,1)`;
  const enable = edge === 'in' ? `lte(t,${m4(td)})` : `gte(t,${m4(Math.max(0, clipDurSec - td))})`;
  return `geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='alpha(X,Y)*${mask}':enable='${enable}'`;
}

/** FFmpeg afade curve for an audio transition type (matches the preview's gain curves). */
export function audioFadeCurve(type: string): 'qsin' | 'exp' | 'tri' {
  if (type === 'constant_power') return 'qsin';
  if (type === 'exponential_fade') return 'exp';
  return 'tri';
}

/**
 * Compiles a clip's fixed audio (Channel Volume + Panner) and applied audio FX stack
 * (Parametric EQ, Lowpass/Highpass, Compressor, DeNoise FFT, Studio Echo, Loudness Normalizer).
 * Keyframed Channel Volume / Balance become a per-sample `aeval`; keyframed filter cutoffs are
 * driven by a leading `asendcmd`.
 */
export function buildAppliedAudioEffectsFilters(
  clip: SequenceClipPayload,
  ctx?: { timeOffset: number; duration: number; uid: string }
): string[] {
  const anim = ctx ?? { timeOffset: 0, duration: getClipOutDuration(clip), uid: 'afx' };
  const filters: string[] = [];
  const commands: FilterCommand[] = [];
  let serial = 0;
  const fa = clip.fixedAudio;
  const param = (key: string, base: number) =>
    resolveAnimatedParam(base, clip.animatedProps?.[key], anim.timeOffset, anim.duration);

  // Fixed Channel Volume + Stereo Panner
  const chOn = fa?.channelVolumeEnabled !== false;
  const panOn = fa?.pannerEnabled !== false;
  const left = param('audio.leftDb', fa?.leftDb ?? 0);
  const right = param('audio.rightDb', fa?.rightDb ?? 0);
  const balance = param('audio.balance', fa?.balance ?? 0);
  const animatedMix =
    (chOn && (left.constant === null || right.constant === null)) || (panOn && balance.constant === null);

  if (animatedMix) {
    const gain = (db: string) => `if(lte(${db},-47.5),0,pow(10,(${db})/20))`;
    const bal = panOn ? `clip(${balance.expr('t')},-100,100)` : '0';
    const gl = `${chOn ? gain(left.expr('t')) : '1'}*if(gt(${bal},0),1-(${bal})/100,1)`;
    const gr = `${chOn ? gain(right.expr('t')) : '1'}*if(lt(${bal},0),1+(${bal})/100,1)`;
    filters.push(`aeval=exprs='val(0)*${gl}|val(1)*${gr}':channel_layout=stereo`);
  } else {
    const leftDb = chOn ? left.at(0) : 0;
    const rightDb = chOn ? right.at(0) : 0;
    const bal = panOn ? Math.max(-100, Math.min(100, balance.at(0))) : 0;
    if (Math.abs(leftDb) > 0.05 || Math.abs(rightDb) > 0.05 || Math.abs(bal) > 0.5) {
      const panL = bal > 0 ? 1 - bal / 100 : 1;
      const panR = bal < 0 ? 1 + bal / 100 : 1;
      const gL = (leftDb <= -47.5 ? 0 : Math.pow(10, leftDb / 20)) * panL;
      const gR = (rightDb <= -47.5 ? 0 : Math.pow(10, rightDb / 20)) * panR;
      filters.push(`pan=stereo|c0=${gL.toFixed(4)}*c0|c1=${gR.toFixed(4)}*c1`);
    }
  }

  for (const fx of clip.appliedEffects ?? []) {
    if (!fx.enabled || fx.category !== 'audio') continue;
    const fxParam = (k: string, def = 0) => param(`fx:${fx.id}.${k}`, Number(fx.params[k] ?? def) || 0);
    const num = (k: string, def = 0) => fxParam(k, def).at(0);
    /** Biquad cutoff: static, or re-set by asendcmd for every audio frame. */
    const cutoff = (filter: 'lowpass' | 'highpass', def: number, min: number, max: number) => {
      const p = fxParam('cutoff', def);
      const hz = (v: number) => Math.max(min, Math.min(max, Math.round(v)));
      if (p.constant !== null) {
        filters.push(`${filter}=f=${hz(p.constant)}`);
        return;
      }
      const id = `${filter}@${anim.uid}_${serial++}`;
      filters.push(`${id}=f=${hz(p.at(0))}`);
      commands.push({ at: 0, mode: 'expr', target: id, command: 'f', arg: `round(clip(${p.expr('T')},${min},${max}))` });
    };

    if (fx.type === 'parametric_eq') {
      const lowG = num('lowGain', 0);
      const midF = Math.max(200, Math.min(6000, Math.round(num('midFreq', 1200))));
      const midG = num('midGain', 0);
      const highG = num('highGain', 0);
      if (Math.abs(lowG) > 0.1) filters.push(`equalizer=f=100:t=q:w=1.0:g=${lowG.toFixed(1)}`);
      if (Math.abs(midG) > 0.1) filters.push(`equalizer=f=${midF}:t=q:w=1.2:g=${midG.toFixed(1)}`);
      if (Math.abs(highG) > 0.1) filters.push(`equalizer=f=6000:t=q:w=1.0:g=${highG.toFixed(1)}`);
    } else if (fx.type === 'lowpass_filter') {
      cutoff('lowpass', 1200, 100, 19000);
    } else if (fx.type === 'highpass_filter') {
      cutoff('highpass', 120, 30, 6000);
    } else if (fx.type === 'compressor') {
      const thrDb = Math.max(-50, Math.min(-1, num('threshold', -18)));
      const thrLin = Math.max(0.001, Math.min(1, Math.pow(10, thrDb / 20)));
      const ratio = Math.max(1, Math.min(20, num('ratio', 4)));
      const atk = Math.max(1, Math.min(200, num('attack', 10)));
      const rel = Math.max(20, Math.min(1000, num('release', 150)));
      const makeupLin = Math.max(1, Math.min(16, Math.pow(10, num('makeup', 0) / 20)));
      filters.push(
        `acompressor=threshold=${thrLin.toFixed(4)}:ratio=${ratio.toFixed(1)}:attack=${atk}:release=${rel}:makeup=${makeupLin.toFixed(3)}`
      );
    } else if (fx.type === 'denoise_fft') {
      const nf = Math.max(-50, Math.min(-15, Math.round(num('noiseFloor', -25))));
      filters.push(`afftdn=nf=${nf}`);
    } else if (fx.type === 'studio_echo') {
      const delayMs = Math.max(40, Math.min(900, Math.round(num('delayMs', 260))));
      const decay = Math.max(0.05, Math.min(0.8, num('decay', 0.35))).toFixed(2);
      filters.push(`aecho=0.8:0.88:${delayMs}:${decay}`);
    } else if (fx.type === 'loudness_normalize') {
      const lufs = Math.max(-24, Math.min(-12, Math.round(num('targetLufs', -16))));
      filters.push(`loudnorm=I=${lufs}:TP=-1.5:LRA=11`);
    } else if (fx.type === 'amplify') {
      const g = Math.max(-24, Math.min(24, num('gain', 0)));
      if (Math.abs(g) > 0.05) filters.push(`volume=${g.toFixed(1)}dB`);
    } else if (fx.type === 'bass') {
      const g = Math.max(-24, Math.min(24, num('boost', 0)));
      if (Math.abs(g) > 0.05) filters.push(`bass=g=${g.toFixed(1)}:f=100`);
    } else if (fx.type === 'treble') {
      const g = Math.max(-24, Math.min(24, num('boost', 0)));
      if (Math.abs(g) > 0.05) filters.push(`treble=g=${g.toFixed(1)}:f=6000`);
    }
  }

  const send = buildSendCmdFilter('asendcmd', commands);
  if (send) filters.unshift(send);
  return filters;
}

/**
 * Computes sequence window [start, end] and total duration for a SequenceExportPayload.
 */
export function computeSequenceWindow(payload: SequenceExportPayload): {
  start: number;
  end: number;
  duration: number;
} {
  let maxEnd = 0;
  for (const clip of payload.clips) {
    if (clip.disabled) continue;
    const clipEnd = clip.timelineStart + getClipOutDuration(clip);
    if (clipEnd > maxEnd) maxEnd = clipEnd;
  }

  const useInOut =
    payload.settings.output.exportRange === 'in_out' &&
    payload.workAreaIn !== null &&
    payload.workAreaOut !== null &&
    payload.workAreaOut > payload.workAreaIn + 0.1;

  const start = useInOut ? Math.max(0, payload.workAreaIn!) : 0;
  const end = useInOut ? Math.min(maxEnd, payload.workAreaOut!) : maxEnd;
  const duration = Number(Math.max(0, end - start).toFixed(3));
  return { start: Number(start.toFixed(3)), end: Number(end.toFixed(3)), duration };
}

/**
 * Computes BitratePlan for a multi-track sequence using the unified bitrateCalculator.
 */
export function calculateSequenceBitratePlan(
  payload: SequenceExportPayload,
  primaryMeta: VideoMetadata
): BitratePlan {
  const win = computeSequenceWindow(payload);
  const tracksById = new Map(payload.tracks.map((t) => [t.id, t]));
  const anySolo = payload.tracks.some((t) => t.kind === 'audio' && t.solo);
  const hasAudibleAudio = payload.clips.some((c) => {
    if (c.disabled || c.kind !== 'audio') return false;
    const tr = tracksById.get(c.trackId);
    if (!tr || tr.muted) return false;
    if (anySolo && !tr.solo) return false;
    return true;
  });

  const syntheticMeta: VideoMetadata = {
    ...primaryMeta,
    duration: Math.max(0.1, win.duration),
    displayWidth: primaryMeta.displayWidth || 1280,
    displayHeight: primaryMeta.displayHeight || 720,
    width: primaryMeta.width || 1280,
    height: primaryMeta.height || 720,
    fps: primaryMeta.fps || 30,
    hasAudio: hasAudibleAudio,
  };

  return calculateBitratePlan(syntheticMeta, {
    segments: [{ id: 'seq', start: 0, end: win.duration }],
    resolutionPreset: payload.settings.resolutionPreset,
    customWidth: payload.settings.customWidth,
    customHeight: payload.settings.customHeight,
    preventUpscale: payload.settings.preventUpscale,
    crop: payload.settings.crop,
    transform: { rotate: 0, flipH: false, flipV: false, speed: 1 },
    effects: payload.settings.effects,
    audio: payload.settings.audio,
    overlay: {
      enabled: false,
      text: '',
      position: 'bottom-right',
      fontSize: 36,
      color: '#ffffff',
      opacity: 0.85,
      boxBg: true,
    },
    subtitle: {
      enabled: payload.settings.subtitleEnabled,
      fileName: payload.settings.subtitleFileName,
      style: payload.settings.subtitleStyle,
    },
    output: payload.settings.output,
  });
}

/**
 * Pure multi-input compiler translating a full Premiere Pro multi-track Sequence + Effect Controls
 * (Motion Keyframes, Opacity/Masks/Blend Modes, Lumetri Color, Video FX, Audio FX, Transitions, Captions)
 * into a single deterministic FFmpeg -filter_complex graph.
 */
export function compileSequenceFilterGraph(options: {
  payload: SequenceExportPayload;
  mediaMap: Map<string, MediaSourceEntry>;
  plan: BitratePlan;
  includeAudioStream: boolean;
  subtitleAssPath?: string | null;
  overrideWindow?: { start: number; end: number };
  /** Final pixel format of [vout] (yuv420p by default; 10-bit / 4:2:2 for pro codecs). */
  outputPixFmt?: string;
}): CompiledSequenceGraph {
  const { payload, mediaMap, plan, includeAudioStream } = options;
  const frameRate = resolveSequenceFrameRate(payload, mediaMap);
  const win = options.overrideWindow
    ? {
        start: options.overrideWindow.start,
        end: options.overrideWindow.end,
        duration: Number(Math.max(0.1, options.overrideWindow.end - options.overrideWindow.start).toFixed(3)),
      }
    : computeSequenceWindow(payload);

  const audioOnly = isAudioOnlyFormat(payload.settings.output.format);
  const tracksById = new Map(payload.tracks.map((t) => [t.id, t]));
  const anySolo = payload.tracks.some((t) => t.kind === 'audio' && t.solo);

  const activeClips = payload.clips.filter((c) => {
    if (c.disabled) return false;
    const cEnd = c.timelineStart + getClipOutDuration(c);
    if (cEnd <= win.start + 0.02 || c.timelineStart >= win.end - 0.02) return false;
    const tr = tracksById.get(c.trackId);
    if (!tr) return false;
    if (c.kind === 'video' || c.kind === 'text') {
      if (audioOnly || !tr.visible) return false;
    } else if (c.kind === 'audio') {
      if (!includeAudioStream || tr.muted) return false;
      if (anySolo && !tr.solo) return false;
    }
    return true;
  });

  // Collect unique media inputs
  const inputIdxByJob = new Map<string, number>();
  const inputArgs: string[] = ['-y'];
  for (const clip of activeClips) {
    if (!clip.mediaJobId) continue;
    if (!inputIdxByJob.has(clip.mediaJobId)) {
      const entry = mediaMap.get(clip.mediaJobId);
      if (!entry) continue;
      inputIdxByJob.set(clip.mediaJobId, inputIdxByJob.size);
      inputArgs.push('-i', entry.filePath);
    }
  }

  const chains: string[] = [];
  let finalVideoMap: string | null = null;
  let finalAudioMap: string | null = null;

  // 1. Video compositing pipeline (bottom-up track order: V1 -> V2 -> V3)
  if (!audioOnly) {
    const outW = plan.outputWidth || 1280;
    const outH = plan.outputHeight || 720;
    const fps = frameRate.expr;
    const videoTracksBottomUp = [...payload.tracks]
      .filter((t) => t.kind === 'video')
      .reverse();
    const trackOrder = new Map(videoTracksBottomUp.map((t, i) => [t.id, i]));

    chains.push(
      `color=c=black:s=${outW}x${outH}:d=${win.duration.toFixed(3)}:r=${fps},format=rgba[vcanvas0]`
    );
    let canvasLabel = 'vcanvas0';
    let layerIdx = 0;

    // Media clips plus shape graphics (generated sources) share one layer pipeline,
    // so Motion, Opacity, effects, transitions and blend modes work on shapes too.
    const videoClips = activeClips
      .filter(
        (c) =>
          (c.kind === 'video' && c.mediaJobId && inputIdxByJob.has(c.mediaJobId)) ||
          (c.kind === 'text' && c.shapeStyle)
      )
      .sort((a, b) => {
        const ta = trackOrder.get(a.trackId) ?? 0;
        const tb = trackOrder.get(b.trackId) ?? 0;
        return ta !== tb ? ta - tb : a.timelineStart - b.timelineStart;
      });

    for (const clip of videoClips) {
      const isShape = clip.kind === 'text' && Boolean(clip.shapeStyle);
      const inIdx = isShape ? -1 : inputIdxByJob.get(clip.mediaJobId!)!;
      const mediaEntry = isShape ? null : mediaMap.get(clip.mediaJobId!)!;
      const speed = Math.max(0.25, Math.min(4, clip.speed || 1));
      const clipEnd = clip.timelineStart + getClipOutDuration(clip);

      const visStart = Math.max(win.start, clip.timelineStart);
      const visEnd = Math.min(win.end, clipEnd);
      const localStart = Number((visStart - win.start).toFixed(3));
      const localEnd = Number((visEnd - win.start).toFixed(3));
      const localDur = Number((localEnd - localStart).toFixed(3));
      if (localDur < 0.04) continue;

      const trimOffsetIn = (visStart - clip.timelineStart) * speed;
      const srcIn = Number(Math.max(0, clip.sourceIn + trimOffsetIn).toFixed(3));
      const srcOut = Number(Math.min(clip.sourceOut, srcIn + localDur * speed).toFixed(3));
      const kfOffset = Math.max(0, visStart - clip.timelineStart);

      const fv = clip.fixedVideo;
      const motionOn = fv?.motionEnabled !== false;
      const opacityOn = fv?.opacityEnabled !== false;

      const isBaseTrack = clip.trackId === 'V1';
      const vPre: string[] = isShape
        ? []
        : [`trim=start=${srcIn}:end=${srcOut}`, `setpts=(PTS-STARTPTS)/${speed.toFixed(4)}`];

      if (fv?.reverseSpeed && !isShape) {
        vPre.push('reverse');
      }

      // Sequence-level crop box on V1 clips
      if (isBaseTrack && payload.settings.crop.enabled && mediaEntry) {
        const mW = mediaEntry.metadata.displayWidth || outW;
        const mH = mediaEntry.metadata.displayHeight || outH;
        const pxW = toEvenDimension(Math.min(mW, mW * payload.settings.crop.w));
        const pxH = toEvenDimension(Math.min(mH, mH * payload.settings.crop.h));
        const pxX = Math.max(0, Math.min(mW - pxW, Math.round(mW * payload.settings.crop.x)));
        const pxY = Math.max(0, Math.min(mH - pxH, Math.round(mH * payload.settings.crop.y)));
        vPre.push(`crop=${pxW}:${pxH}:${pxX}:${pxY}`);
      }

      // Legacy 90-degree rotation & flips
      if (motionOn) {
        if (clip.transform.rotate === 90) vPre.push('transpose=1');
        else if (clip.transform.rotate === 180) vPre.push('transpose=1', 'transpose=1');
        else if (clip.transform.rotate === 270) vPre.push('transpose=2');
        if (clip.transform.flipH) vPre.push('hflip');
        if (clip.transform.flipV) vPre.push('vflip');
      }

      // Applied Video Effects Stack, keyframed parameters included (chain clock starts at kfOffset)
      const appliedFxFilters = buildAppliedVideoEffectsFilters(clip.appliedEffects, {
        animatedProps: clip.animatedProps,
        timeOffset: kfOffset,
        duration: localDur,
        fps: frameRate.value,
        uid: `k${layerIdx}`,
      });
      vPre.push(...appliedFxFilters);

      const rawLabel = `vc${layerIdx}_pre`;
      if (isShape) {
        const source = buildShapeSourceFilter(clip.shapeStyle!, outW, outH, fps, localDur);
        chains.push(`${source}${vPre.length ? `,${vPre.join(',')}` : ''}[${rawLabel}]`);
      } else {
        chains.push(`[${inIdx}:v]${vPre.join(',')}[${rawLabel}]`);
      }

      let sizedLabel = `vc${layerIdx}_sized`;
      // Motion Scale / Scale Width / Anchor Point (a single keyframe counts, like the preview)
      const nonUniform = Boolean(fv && !fv.uniformScale);
      const motionParam = (key: string, base: number) =>
        resolveAnimatedParam(base, motionOn ? clip.animatedProps?.[key] : undefined, kfOffset, localDur);
      const clampScale = (v: number) => Math.max(10, Math.min(400, v || 100));
      const scaleHP = motionParam('motion.scale', clip.transform.scale || 100);
      const scaleWP = nonUniform ? motionParam('motion.scaleWidth', fv?.scaleWidth || scaleHP.at(0)) : scaleHP;
      const anchorXP = motionParam('motion.anchorX', fv?.anchorX ?? 0);
      const anchorYP = motionParam('motion.anchorY', fv?.anchorY ?? 0);
      const scaleH = motionOn ? clampScale(scaleHP.at(0)) : 100;
      const scaleW = motionOn ? (nonUniform ? clampScale(scaleWP.at(0)) : scaleH) : 100;

      const needsReframe =
        !isShape &&
        isBaseTrack &&
        payload.settings.crop.targetAspect !== 'original' &&
        payload.settings.crop.targetAspect !== 'free';

      // Keyframed Scale: size the layer once at its largest scale (capped at 200%), then rescale
      // it every frame right before the overlay, which recentres it from its current size.
      const scaleAnimated =
        motionOn && !needsReframe && (scaleHP.constant === null || scaleWP.constant === null);
      const refH = scaleAnimated ? Math.min(200, clampScale(scaleHP.max)) : scaleH;
      const refW = scaleAnimated ? (nonUniform ? Math.min(200, clampScale(scaleWP.max)) : refH) : scaleW;
      const stretchBase = isBaseTrack && !scaleAnimated && scaleH === 100 && scaleW === 100;

      if (needsReframe && payload.settings.crop.fill === 'blur') {
        chains.push(`[${rawLabel}]split=2[bg${layerIdx}][fg${layerIdx}]`);
        chains.push(
          `[bg${layerIdx}]scale=${outW}:${outH}:force_original_aspect_ratio=increase,crop=${outW}:${outH},boxblur=20:5[bgb${layerIdx}]`
        );
        chains.push(
          `[fg${layerIdx}]scale=${outW}:${outH}:force_original_aspect_ratio=decrease[fgb${layerIdx}]`
        );
        chains.push(`[bgb${layerIdx}][fgb${layerIdx}]overlay=(W-w)/2:(H-h)/2,setsar=1[${sizedLabel}]`);
      } else if (needsReframe && payload.settings.crop.fill === 'solid') {
        const col = hexToFfmpegColor(payload.settings.crop.solidColor, '000000');
        chains.push(
          `[${rawLabel}]scale=${outW}:${outH}:force_original_aspect_ratio=decrease,pad=${outW}:${outH}:(ow-iw)/2:(oh-ih)/2:color=${col},setsar=1[${sizedLabel}]`
        );
      } else if (needsReframe) {
        chains.push(
          `[${rawLabel}]scale=${outW}:${outH}:force_original_aspect_ratio=increase,crop=${outW}:${outH},setsar=1[${sizedLabel}]`
        );
      } else if (stretchBase) {
        chains.push(`[${rawLabel}]scale=${outW}:${outH},setsar=1[${sizedLabel}]`);
      } else {
        const boxW = toEvenDimension((outW * refW) / 100);
        const boxH = toEvenDimension((outH * refH) / 100);
        if (nonUniform) {
          chains.push(`[${rawLabel}]scale=${boxW}:${boxH},setsar=1[${sizedLabel}]`);
        } else {
          chains.push(
            `[${rawLabel}]scale=${boxW}:${boxH}:force_original_aspect_ratio=decrease,setsar=1[${sizedLabel}]`
          );
        }
      }

      // Opacity, Mask, Continuous/Animated Rotation, Transitions & Sequence Time Alignment
      const alphaOps: string[] = ['format=rgba'];

      // Continuous or Keyframed Rotation (Effect Controls Motion -> Rotation)
      if (motionOn) {
        const rotKfs = clip.animatedProps?.['motion.rotation'];
        const rotDeg = fv?.rotation ?? 0;
        const rotExpr = buildAnimatedExpr(rotKfs, rotDeg, 't', kfOffset, 1);
        if (rotExpr) {
          alphaOps.push(`rotate='(${rotExpr})*PI/180':c=0x00000000`);
        } else if (Math.abs(rotDeg) > 0.05) {
          alphaOps.push(`rotate='${rotDeg.toFixed(2)}*PI/180':c=0x00000000`);
        }
      }

      // Opacity + Keyframes + Premiere Ellipse / Rectangle Mask
      const mask = opacityOn ? fv?.mask : undefined;
      const hasMask = Boolean(mask && mask.shape !== 'none');
      const opKfs = clip.animatedProps?.opacity ?? clip.opacityKeyframes ?? [];
      const opKfExpr = opacityOn
        ? buildOpacityKeyframeExpr(opKfs, clip.opacity ?? 100, kfOffset)
        : null;

      if (hasMask && mask) {
        const cx = mask.x.toFixed(3);
        const cy = mask.y.toFixed(3);
        const rx = Math.max(0.02, mask.w / 2).toFixed(3);
        const ry = Math.max(0.02, mask.h / 2).toFixed(3);
        const insideCond =
          mask.shape === 'ellipse'
            ? `lte(pow((X/W-${cx})/${rx},2)+pow((Y/H-${cy})/${ry},2),1)`
            : `between(X/W,${Math.max(0, mask.x - mask.w / 2).toFixed(3)},${Math.min(1, mask.x + mask.w / 2).toFixed(3)})*between(Y/H,${Math.max(0, mask.y - mask.h / 2).toFixed(3)},${Math.min(1, mask.y + mask.h / 2).toFixed(3)})`;
        const maskMul = mask.inverted ? `if(${insideCond},0,1)` : `if(${insideCond},1,0)`;
        const opMul = opKfExpr ?? Math.max(0, Math.min(1, (clip.opacity ?? 100) / 100)).toFixed(3);
        alphaOps.push(`geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='alpha(X,Y)*(${opMul})*(${maskMul})'`);
      } else if (opKfExpr) {
        alphaOps.push(`geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='alpha(X,Y)*(${opKfExpr})'`);
      } else if (opacityOn) {
        const opacityFactor = Math.max(0, Math.min(1, (clip.opacity ?? 100) / 100));
        if (opacityFactor < 0.995) {
          alphaOps.push(`colorchannelmixer=aa=${opacityFactor.toFixed(3)}`);
        }
      }

      const isDip = (t: string) => t === 'dip_to_black' || t === 'dip_to_white';
      if (clip.transitionIn.type !== 'none' && clip.transitionIn.duration > 0) {
        const td = Math.min(clip.transitionIn.duration, localDur / 2);
        if (clip.transitionIn.type === 'cross_dissolve') {
          alphaOps.push(`fade=t=in:st=0:d=${td.toFixed(2)}:alpha=1`);
        } else if (isDip(clip.transitionIn.type)) {
          const fc = clip.transitionIn.type === 'dip_to_white' ? 'white' : 'black';
          alphaOps.push(`fade=t=in:st=0:d=${td.toFixed(2)}:color=${fc}`);
        } else {
          const maskOp = buildMaskTransitionFilter(clip.transitionIn.type, 'in', td, localDur);
          if (maskOp) alphaOps.push(maskOp);
        }
      }
      if (clip.transitionOut.type !== 'none' && clip.transitionOut.duration > 0) {
        const td = Math.min(clip.transitionOut.duration, localDur / 2);
        const st = Math.max(0, localDur - td);
        if (clip.transitionOut.type === 'cross_dissolve') {
          alphaOps.push(`fade=t=out:st=${st.toFixed(2)}:d=${td.toFixed(2)}:alpha=1`);
        } else if (isDip(clip.transitionOut.type)) {
          const fc = clip.transitionOut.type === 'dip_to_white' ? 'white' : 'black';
          alphaOps.push(`fade=t=out:st=${st.toFixed(2)}:d=${td.toFixed(2)}:color=${fc}`);
        } else {
          const maskOp = buildMaskTransitionFilter(clip.transitionOut.type, 'out', td, localDur);
          if (maskOp) alphaOps.push(maskOp);
        }
      }

      alphaOps.push(`setpts=PTS+${localStart.toFixed(3)}/TB`);
      // From here on t is the sequence canvas clock
      const canvasShift = kfOffset - localStart;
      const scaleExpr = (p: AnimatedParam) => `clip(${p.expr('t', canvasShift)},10,400)`;
      if (scaleAnimated) {
        const kw = `${scaleExpr(scaleWP)}/${refW}`;
        const kh = nonUniform ? `${scaleExpr(scaleHP)}/${refH}` : kw;
        alphaOps.push(`scale=w='max(2,trunc(iw*${kw}/2)*2)':h='max(2,trunc(ih*${kh}/2)*2)':eval=frame`);
      }
      const timedLabel = `vc${layerIdx}_t`;
      chains.push(`[${sizedLabel}]${alphaOps.join(',')}[${timedLabel}]`);

      // Static or Animated Position X / Y expressions!
      const posXKfs = motionOn ? clip.animatedProps?.['motion.posX'] : undefined;
      const posYKfs = motionOn ? clip.animatedProps?.['motion.posY'] : undefined;
      const animPosX = buildAnimatedExpr(posXKfs, clip.transform.posX || 0, 't', kfOffset - localStart, 1);
      const animPosY = buildAnimatedExpr(posYKfs, clip.transform.posY || 0, 't', kfOffset - localStart, 1);

      const offX = motionOn ? Math.round(((clip.transform.posX || 0) / 100) * outW) : 0;
      const offY = motionOn ? Math.round(((clip.transform.posY || 0) / 100) * outH) : 0;
      // Slide transition: the clip moves in from (and back out to) the left edge
      const slideTerms: string[] = [];
      if (clip.transitionIn.type === 'slide' && clip.transitionIn.duration > 0) {
        const td = Math.min(clip.transitionIn.duration, localDur / 2);
        slideTerms.push(`-W*(1-clip((t-${localStart.toFixed(3)})/${td.toFixed(3)},0,1))`);
      }
      if (clip.transitionOut.type === 'slide' && clip.transitionOut.duration > 0) {
        const td = Math.min(clip.transitionOut.duration, localDur / 2);
        slideTerms.push(`-W*(1-clip((${localEnd.toFixed(3)}-t)/${td.toFixed(3)},0,1))`);
      }
      // Anchor Point: the preview scales / rotates around it (CSS transform-origin), which moves
      // the picture's centre by (S·R − I)·(centre − anchor). w / h are the overlay's current size.
      const anchorTerms = { x: '', y: '' };
      if (motionOn && (anchorXP.constant !== 0 || anchorYP.constant !== 0)) {
        const sw = scaleAnimated ? `${scaleExpr(scaleWP)}/100` : m4(scaleW / 100);
        const sh = scaleAnimated ? (nonUniform ? `${scaleExpr(scaleHP)}/100` : sw) : m4(scaleH / 100);
        const vx = `(-(${anchorXP.expr('t', canvasShift)})/200*w/(${sw}))`;
        const vy = `(-(${anchorYP.expr('t', canvasShift)})/200*h/(${sh}))`;
        const rotKfs = clip.animatedProps?.['motion.rotation'];
        const rotDeg = fv?.rotation ?? 0;
        const rot = rotKfs?.length
          ? buildAnimatedExpr(rotKfs, rotDeg, 't', canvasShift, 1)
          : Math.abs(rotDeg) > 0.05
          ? rotDeg.toFixed(2)
          : null;
        if (rot) {
          const r = `(${rot})*PI/180`;
          anchorTerms.x = `(${sw})*(cos(${r})*${vx}-sin(${r})*${vy})-${vx}`;
          anchorTerms.y = `(${sh})*(sin(${r})*${vx}+cos(${r})*${vy})-${vy}`;
        } else {
          anchorTerms.x = `((${sw})-1)*${vx}`;
          anchorTerms.y = `((${sh})-1)*${vy}`;
        }
      }
      const xSuffix = [anchorTerms.x, ...slideTerms]
        .filter(Boolean)
        .map((term) => `+(${term})`)
        .join('');
      const ySuffix = anchorTerms.y ? `+(${anchorTerms.y})` : '';
      const xCore = animPosX
        ? `(W-w)/2+((${animPosX})/100)*W`
        : stretchBase && offX === 0
        ? '0'
        : `(W-w)/2+(${offX})`;
      const xExpr = animPosX || xSuffix ? `'${xCore}${xSuffix}'` : xCore;
      const yCore = animPosY
        ? `(H-h)/2+((${animPosY})/100)*H`
        : stretchBase && offY === 0
        ? '0'
        : `(H-h)/2+(${offY})`;
      const yExpr = animPosY || ySuffix ? `'${yCore}${ySuffix}'` : yCore;

      const ffBlend = opacityOn ? mapBlendModeToFfmpeg(fv?.blendMode) : null;
      const nextCanvas = `vcanvas${layerIdx + 1}`;

      if (ffBlend && !isBaseTrack) {
        // Composite onto a full-canvas black buffer first so blend filter receives matching WxH!
        const blendPrep = `vbp${layerIdx}`;
        const blendTop = `vbt${layerIdx}`;
        chains.push(
          `color=c=black:s=${outW}x${outH}:d=${win.duration.toFixed(3)}:r=${fps},format=rgba[${blendPrep}]`
        );
        chains.push(
          `[${blendPrep}][${timedLabel}]overlay=x=${xExpr}:y=${yExpr}:enable='between(t,${localStart},${localEnd})':eof_action=pass[${blendTop}]`
        );
        chains.push(
          `[${canvasLabel}][${blendTop}]blend=all_mode=${ffBlend}:enable='between(t,${localStart},${localEnd})'[${nextCanvas}]`
        );
      } else {
        chains.push(
          `[${canvasLabel}][${timedLabel}]overlay=x=${xExpr}:y=${yExpr}:enable='between(t,${localStart},${localEnd})':eof_action=pass[${nextCanvas}]`
        );
      }
      canvasLabel = nextCanvas;
      layerIdx += 1;
    }

    // Post-composite filters: V3 Title Clips + Sequence Fades + C1 Captions + yuv420p
    const postFilters: string[] = [];
    const fontPath = resolveSystemFontPath();
    const fontPart = fontPath ? `fontfile='${escapeFfmpegFilterPath(fontPath)}':` : '';

    const textClips = activeClips.filter((c) => c.kind === 'text' && c.titleStyle?.text.trim());
    for (const tc of textClips) {
      const style = tc.titleStyle!;
      const cEnd = tc.timelineStart + getClipOutDuration(tc);
      const localStart = Math.max(0, tc.timelineStart - win.start).toFixed(3);
      const localEnd = Math.min(win.duration, cEnd - win.start).toFixed(3);
      const pos = getTextPosExpr(style.position);
      const escapedText = escapeDrawtext(style.text.trim());
      const col = hexToFfmpegColor(style.color, 'ffffff');
      const alpha = Math.max(0.05, Math.min(1, (style.opacity ?? 0.95) * ((tc.opacity ?? 100) / 100))).toFixed(2);
      const box = style.boxBg ? `:box=1:boxcolor=black@0.5:boxborderw=10` : '';
      postFilters.push(
        `drawtext=${fontPart}text='${escapedText}':fontsize=${style.fontSize}:fontcolor=${col}@${alpha}:x=${pos.x}:y=${pos.y}${box}:enable='between(t,${localStart},${localEnd})'`
      );
    }

    if (payload.settings.effects.fadeIn > 0) {
      postFilters.push(`fade=t=in:st=0:d=${payload.settings.effects.fadeIn.toFixed(2)}`);
    }
    if (payload.settings.effects.fadeOut > 0 && win.duration > payload.settings.effects.fadeOut) {
      const st = Math.max(0, win.duration - payload.settings.effects.fadeOut);
      postFilters.push(
        `fade=t=out:st=${st.toFixed(2)}:d=${payload.settings.effects.fadeOut.toFixed(2)}`
      );
    }

    if (payload.settings.subtitleEnabled && options.subtitleAssPath) {
      postFilters.push(`subtitles='${escapeFfmpegFilterPath(options.subtitleAssPath)}'`);
    }

    postFilters.push(`format=${options.outputPixFmt ?? 'yuv420p'}`);
    chains.push(`[${canvasLabel}]${postFilters.join(',')}[vout]`);
    finalVideoMap = '[vout]';
  }

  // 2. Multi-Track Audio Mixing Pipeline (A1 + A2 + Effect Controls DSP + Pen Keyframes + Crossfades)
  const audioClips = activeClips.filter(
    (c) => c.kind === 'audio' && c.mediaJobId && inputIdxByJob.has(c.mediaJobId)
  );
  const hasAnyAudio = includeAudioStream && audioClips.length > 0;

  if (hasAnyAudio) {
    chains.push(`anullsrc=r=48000:cl=stereo,atrim=duration=${win.duration.toFixed(3)}[abase]`);
    const mixInputs: string[] = ['[abase]'];
    let aIdx = 0;

    for (const clip of audioClips) {
      const inIdx = inputIdxByJob.get(clip.mediaJobId!)!;
      const speed = Math.max(0.25, Math.min(4, clip.speed || 1));
      const clipEnd = clip.timelineStart + getClipOutDuration(clip);

      const visStart = Math.max(win.start, clip.timelineStart);
      const visEnd = Math.min(win.end, clipEnd);
      const localStart = Number((visStart - win.start).toFixed(3));
      const localDur = Number((visEnd - visStart).toFixed(3));
      if (localDur < 0.04) continue;

      const trimOffsetIn = (visStart - clip.timelineStart) * speed;
      const srcIn = Number(Math.max(0, clip.sourceIn + trimOffsetIn).toFixed(3));
      const srcOut = Number(Math.min(clip.sourceOut, srcIn + localDur * speed).toFixed(3));

      const aOps: string[] = [
        `atrim=start=${srcIn}:end=${srcOut}`,
        'asetpts=PTS-STARTPTS',
        'aresample=48000',
        'aformat=channel_layouts=stereo',
      ];

      if (Math.abs(speed - 1) > 0.001) {
        aOps.push(...buildAtempoFilters(speed));
      }

      // Volume dB / Keyframe expression (respecting volumeEnabled)
      if (clip.fixedAudio?.volumeEnabled !== false) {
        const kfOffset = Math.max(0, visStart - clip.timelineStart);
        const volKfs = clip.animatedProps?.volume ?? clip.volumeKeyframes ?? [];
        const volExpr = buildVolumeKeyframeExpr(volKfs, clip.volumeDb, kfOffset);
        if (volExpr) {
          if (volExpr.endsWith('dB')) aOps.push(`volume=${volExpr}`);
          else aOps.push(`volume='${volExpr}':eval=frame`);
        }
      }

      // Fixed Audio (Channel Volume + Panner) & Applied Audio Effects (EQ, Compressor, Filters, Echo, DeNoise)
      aOps.push(
        ...buildAppliedAudioEffectsFilters(clip, {
          timeOffset: Math.max(0, visStart - clip.timelineStart),
          duration: localDur,
          uid: `a${aIdx}`,
        })
      );

      if (clip.transitionIn.type !== 'none' && clip.transitionIn.duration > 0) {
        const td = Math.min(clip.transitionIn.duration, localDur / 2);
        aOps.push(`afade=t=in:st=0:d=${td.toFixed(2)}:curve=${audioFadeCurve(clip.transitionIn.type)}`);
      }
      if (clip.transitionOut.type !== 'none' && clip.transitionOut.duration > 0) {
        const td = Math.min(clip.transitionOut.duration, localDur / 2);
        const st = Math.max(0, localDur - td);
        aOps.push(`afade=t=out:st=${st.toFixed(2)}:d=${td.toFixed(2)}:curve=${audioFadeCurve(clip.transitionOut.type)}`);
      }

      const delayMs = Math.max(0, Math.round(localStart * 1000));
      if (delayMs > 0) {
        aOps.push(`adelay=${delayMs}|${delayMs}`);
      }

      const aLabel = `ac${aIdx}`;
      chains.push(`[${inIdx}:a]${aOps.join(',')}[${aLabel}]`);
      mixInputs.push(`[${aLabel}]`);
      aIdx += 1;
    }

    const postAudio: string[] = [];
    if (payload.settings.audio.denoise) postAudio.push('afftdn=nf=-25');
    if (payload.settings.audio.normalize) {
      const lufs = clampLoudnessTarget(payload.settings.audio.loudnessTarget);
      postAudio.push(`loudnorm=I=${lufs}:TP=-1.5:LRA=11`);
    }
    if (payload.settings.effects.fadeIn > 0) {
      postAudio.push(`afade=t=in:st=0:d=${payload.settings.effects.fadeIn.toFixed(2)}`);
    }
    if (payload.settings.effects.fadeOut > 0 && win.duration > payload.settings.effects.fadeOut) {
      const st = Math.max(0, win.duration - payload.settings.effects.fadeOut);
      postAudio.push(
        `afade=t=out:st=${st.toFixed(2)}:d=${payload.settings.effects.fadeOut.toFixed(2)}`
      );
    }

    const postChain = postAudio.length > 0 ? `,${postAudio.join(',')}` : '';
    chains.push(
      `${mixInputs.join('')}amix=inputs=${mixInputs.length}:duration=first:normalize=0:dropout_transition=0${postChain}[aout]`
    );
    finalAudioMap = '[aout]';
  }

  return {
    inputArgs,
    filterComplex: chains.join(';'),
    videoMap: finalVideoMap,
    audioMap: finalAudioMap,
    sequenceStart: win.start,
    sequenceEnd: win.end,
    sequenceDuration: win.duration,
    hasAnyAudio,
    inputCount: inputIdxByJob.size,
    frameRate,
  };
}
