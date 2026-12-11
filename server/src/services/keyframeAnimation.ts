import type { KeyframeInterpolation, SequenceKeyframe } from '../types.js';

/**
 * Keyframe maths shared by the export compiler. `applyEasing` and `evaluateKeyframes` are
 * ports of client/src/lib/keyframeEngine.ts (applyEasing / evaluateProperty) — keep them in
 * step so an exported frame shows the value the Program Monitor shows at the same time.
 */

export type KeyframeLike = Pick<SequenceKeyframe, 'time' | 'value' | 'interpolation'>;

export function applyEasing(u: number, interpolation: KeyframeInterpolation): number {
  const t = Math.max(0, Math.min(1, u));
  switch (interpolation) {
    case 'hold':
      return 0;
    case 'ease_in':
      return t * t * t;
    case 'ease_out': {
      const inv = 1 - t;
      return 1 - inv * inv * inv;
    }
    case 'ease_in_out':
      return t * t * (3 - 2 * t);
    case 'linear':
    default:
      return t;
  }
}

/** Value of a keyframed property at clip-local time (seconds). */
export function evaluateKeyframes(
  baseValue: number,
  keyframes: ReadonlyArray<KeyframeLike> | undefined,
  localTime: number
): number {
  if (!keyframes || keyframes.length === 0) return baseValue;
  const sorted = [...keyframes].sort((a, b) => a.time - b.time);
  if (localTime <= sorted[0].time) return sorted[0].value;
  const last = sorted[sorted.length - 1];
  if (localTime >= last.time) return last.value;
  for (let i = 0; i < sorted.length - 1; i += 1) {
    const a = sorted[i];
    const b = sorted[i + 1];
    if (localTime >= a.time && localTime <= b.time) {
      const span = Math.max(0.0001, b.time - a.time);
      const interp = a.interpolation ?? 'linear';
      if (interp === 'hold') return a.value;
      return a.value + (b.value - a.value) * applyEasing((localTime - a.time) / span, interp);
    }
  }
  return baseValue;
}

/** Min / max of a keyframed value over the clip-local window [from, to]. */
export function keyframeRange(
  baseValue: number,
  keyframes: ReadonlyArray<KeyframeLike> | undefined,
  from: number,
  to: number
): { min: number; max: number } {
  // The easing curves never overshoot, so the extremes sit on keyframes or on the window edges.
  const values = [evaluateKeyframes(baseValue, keyframes, from), evaluateKeyframes(baseValue, keyframes, to)];
  for (const k of keyframes ?? []) {
    if (k.time > from && k.time < to) values.push(k.value);
  }
  return { min: Math.min(...values), max: Math.max(...values) };
}

/** Plain decimal for an FFmpeg expression (no exponent, no "-0"). */
export function exprNumber(n: number, digits = 4): string {
  if (!Number.isFinite(n)) return '0';
  const r = Number(n.toFixed(digits));
  return Object.is(r, -0) || r === 0 ? '0' : r.toFixed(digits).replace(/\.?0+$/, '');
}

/** `${base} - v` written without a double minus. */
function minusTerm(base: string, v: string): string {
  return v.startsWith('-') ? `${base}+${v.slice(1)}` : `${base}-${v}`;
}

/**
 * FFmpeg expression for a keyframed value, where clip-local time = timeVar + shift (the
 * filter's clock starts `shift` seconds into the clip). Keyframes before the window keep
 * their negative times, so an In / Out export that starts mid-animation stays correct.
 * Number formats (times 3 dp, values 4 dp) are kept stable for the graph-string tests.
 */
export function buildKeyframeExpr(
  keyframes: ReadonlyArray<KeyframeLike>,
  timeVar: string,
  shift = 0,
  scale = 1
): string {
  const pts = [...keyframes]
    .map((k) => ({ time: k.time - shift, value: k.value * scale, interpolation: k.interpolation ?? 'linear' }))
    .sort((a, b) => a.time - b.time);
  if (pts.length === 0) return '0';
  const val = (v: number) => (v < 0 ? `(${v.toFixed(4)})` : v.toFixed(4));
  if (pts.length === 1) return val(pts[0].value);

  let expr = val(pts[pts.length - 1].value);
  for (let i = pts.length - 2; i >= 0; i -= 1) {
    const a = pts[i];
    const b = pts[i + 1];
    const dt = Math.max(0.0001, b.time - a.time);
    const dv = b.value - a.value;
    const since = minusTerm(timeVar, a.time.toFixed(3));
    const u = `((${since})/${dt.toFixed(4)})`;
    const dvs = `(${dv.toFixed(4)})`;
    let seg: string;
    if (a.interpolation === 'hold' || Math.abs(dv) < 1e-9) seg = val(a.value);
    else if (a.interpolation === 'ease_in') seg = `(${a.value.toFixed(4)}+${dvs}*pow(${u},3))`;
    else if (a.interpolation === 'ease_out') seg = `(${a.value.toFixed(4)}+${dvs}*(1-pow(1-${u},3)))`;
    else if (a.interpolation === 'ease_in_out') seg = `(${a.value.toFixed(4)}+${dvs}*(3*pow(${u},2)-2*pow(${u},3)))`;
    else seg = `(${a.value.toFixed(4)}+(${(dv / dt).toFixed(4)})*(${since}))`;
    expr = `if(lt(${timeVar},${b.time.toFixed(3)}),${seg},${expr})`;
  }
  return `if(lt(${timeVar},${pts[0].time.toFixed(3)}),${val(pts[0].value)},${expr})`;
}

/**
 * One keyframeable parameter as seen from a filter whose clock starts `offset` seconds into
 * the clip and runs for `duration` seconds.
 */
export interface AnimatedParam {
  /** Set when the value does not change inside the window. */
  constant: number | null;
  min: number;
  max: number;
  /** Value at filter time t (seconds). */
  at: (t: number) => number;
  /**
   * FFmpeg expression of the value at filter time `timeVar`; pass `offset` when that clock
   * starts somewhere else in the clip (e.g. the sequence canvas clock).
   */
  expr: (timeVar: string, offset?: number) => string;
}

export function resolveAnimatedParam(
  baseValue: number,
  keyframes: ReadonlyArray<KeyframeLike> | undefined,
  offset: number,
  duration: number
): AnimatedParam {
  const kfs = keyframes ?? [];
  const at = (t: number) => evaluateKeyframes(baseValue, kfs, t + offset);
  const range = keyframeRange(baseValue, kfs, offset, offset + Math.max(0, duration));
  const constant = kfs.length < 2 || range.max - range.min < 1e-6 ? at(0) : null;
  return {
    constant,
    min: range.min,
    max: range.max,
    at,
    expr: (timeVar, exprOffset = offset) =>
      constant !== null
        ? constant < 0
          ? `(${exprNumber(constant, 6)})`
          : exprNumber(constant, 6)
        : buildKeyframeExpr(kfs, timeVar, exprOffset),
  };
}

/**
 * FFmpeg filtergraph escaping for an option value that must reach the filter verbatim:
 * level 2 (option parser: \ ' :) then level 1 (graph parser) single quotes.
 */
export function quoteFilterOptionValue(value: string): string {
  const level2 = value.replace(/[\\':]/g, (c) => `\\${c}`);
  return `'${level2.replace(/'/g, "'\\''")}'`;
}

/** One sendcmd / asendcmd command. */
export interface FilterCommand {
  /** Interval start in filter seconds. */
  at: number;
  /** `expr` = ARG is an FFmpeg expression of T re-evaluated on every frame from `at` on. */
  mode: 'enter' | 'expr';
  target: string;
  command: string;
  arg: string;
}

/** sendcmd / asendcmd filter carrying the commands inline. */
export function buildSendCmdFilter(kind: 'sendcmd' | 'asendcmd', commands: FilterCommand[]): string | null {
  if (commands.length === 0) return null;
  const byTime = new Map<string, FilterCommand[]>();
  for (const c of [...commands].sort((a, b) => a.at - b.at)) {
    const key = Math.max(0, c.at).toFixed(4);
    const list = byTime.get(key) ?? [];
    list.push(c);
    byTime.set(key, list);
  }
  const intervals = [...byTime.entries()].map(
    ([time, list]) =>
      `${time} ${list.map((c) => `[${c.mode}] ${c.target} ${c.command} '${c.arg.replace(/'/g, '')}'`).join(', ')};`
  );
  return `${kind}=c=${quoteFilterOptionValue(intervals.join(' '))}`;
}

/**
 * Explicit per-frame commands for filters whose argument is not a number (lutrgb curves):
 * the argument is rebuilt at every frame time and only sent when it changes.
 */
export function sampleFrameCommands(
  duration: number,
  fps: number,
  build: (t: number) => Array<{ target: string; command: string; arg: string }>
): FilterCommand[] {
  const out: FilterCommand[] = [];
  const step = 1 / Math.max(1, Math.min(120, fps));
  const frames = Math.max(1, Math.ceil(duration / step));
  let previous = '';
  for (let k = 0; k <= frames; k += 1) {
    const t = k * step;
    const cmds = build(t);
    const signature = cmds.map((c) => `${c.target} ${c.command} ${c.arg}`).join('|');
    if (signature === previous) continue;
    previous = signature;
    if (k === 0) continue; // the filter is created with the t = 0 values
    for (const c of cmds) out.push({ at: t, mode: 'enter', ...c });
  }
  return out;
}
