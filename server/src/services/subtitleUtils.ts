import type { SegmentRange, SubtitleCue, SubtitleStyleConfig } from '../types.js';

function pad2(n: number): string {
  return String(Math.floor(n)).padStart(2, '0');
}

function pad3(n: number): string {
  return String(Math.floor(n)).padStart(3, '0');
}

/**
 * Formats seconds into standard SRT timestamp HH:MM:SS,mmm.
 */
export function formatSrtTimestamp(seconds: number): string {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const totalMs = Math.round(safe * 1000);
  const ms = totalMs % 1000;
  const totalSec = Math.floor(totalMs / 1000);
  const sec = totalSec % 60;
  const totalMin = Math.floor(totalSec / 60);
  const min = totalMin % 60;
  const hrs = Math.floor(totalMin / 60);
  return `${pad2(hrs)}:${pad2(min)}:${pad2(sec)},${pad3(ms)}`;
}

/**
 * Formats seconds into ASS timestamp H:MM:SS.cc (centiseconds).
 */
export function formatAssTimestamp(seconds: number): string {
  const safe = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const totalCs = Math.round(safe * 100);
  const cs = totalCs % 100;
  const totalSec = Math.floor(totalCs / 100);
  const sec = totalSec % 60;
  const totalMin = Math.floor(totalSec / 60);
  const min = totalMin % 60;
  const hrs = Math.floor(totalMin / 60);
  return `${hrs}:${pad2(min)}:${pad2(sec)}.${pad2(cs)}`;
}

function parseTimestampToken(token: string): number | null {
  const cleaned = token.trim().replace(',', '.');
  const parts = cleaned.split(':');
  if (parts.length === 3) {
    const h = Number(parts[0]);
    const m = Number(parts[1]);
    const s = Number(parts[2]);
    if ([h, m, s].every(Number.isFinite)) return h * 3600 + m * 60 + s;
  } else if (parts.length === 2) {
    const m = Number(parts[0]);
    const s = Number(parts[1]);
    if ([m, s].every(Number.isFinite)) return m * 60 + s;
  }
  return null;
}

/**
 * Parses SRT or WebVTT text into structured SubtitleCue entries.
 */
export function parseSrtToCues(rawText: string): SubtitleCue[] {
  const normalized = rawText.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const blocks = normalized.split(/\n{2,}/);
  const cues: SubtitleCue[] = [];

  for (const block of blocks) {
    const lines = block
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l.length > 0);
    if (lines.length === 0) continue;
    if (lines[0].toUpperCase().startsWith('WEBVTT')) continue;

    let tsIdx = lines.findIndex((l) => l.includes('-->'));
    if (tsIdx === -1) continue;

    const tsLine = lines[tsIdx];
    const [rawStart, rawEndRest] = tsLine.split('-->');
    if (!rawStart || !rawEndRest) continue;

    const rawEnd = rawEndRest.trim().split(/\s+/)[0];
    const start = parseTimestampToken(rawStart);
    const end = parseTimestampToken(rawEnd);
    if (start === null || end === null || end <= start) continue;

    const text = lines
      .slice(tsIdx + 1)
      .join('\n')
      .trim();
    if (!text) continue;

    cues.push({
      id: `cue-${cues.length + 1}`,
      start: Number(start.toFixed(3)),
      end: Number(end.toFixed(3)),
      text,
    });
  }

  return cues;
}

/**
 * Serializes SubtitleCue entries into standard UTF-8 SRT text.
 */
export function cuesToSrt(cues: SubtitleCue[]): string {
  const sorted = [...cues]
    .filter((c) => c.text.trim().length > 0 && c.end > c.start)
    .sort((a, b) => a.start - b.start);

  return sorted
    .map(
      (cue, idx) =>
        `${idx + 1}\n${formatSrtTimestamp(cue.start)} --> ${formatSrtTimestamp(cue.end)}\n${cue.text.trim()}`
    )
    .join('\n\n')
    .concat(sorted.length > 0 ? '\n' : '');
}

/**
 * Remaps subtitle cues from original media timeline into the concatenated &
 * speed-adjusted output timeline so burn-in stays synchronized after trimming,
 * multi-segment cuts, silence removal, or speed changes.
 */
export function remapCuesForEdl(
  cues: SubtitleCue[],
  segments: SegmentRange[],
  speed = 1
): SubtitleCue[] {
  const safeSpeed = Math.min(4, Math.max(0.25, speed || 1));
  const remapped: SubtitleCue[] = [];
  let outputCursor = 0;

  for (const seg of segments) {
    const segDur = Math.max(0, seg.end - seg.start);
    if (segDur < 0.05) continue;

    for (const cue of cues) {
      if (!cue.text.trim()) continue;
      const overlapStart = Math.max(seg.start, cue.start);
      const overlapEnd = Math.min(seg.end, cue.end);
      if (overlapEnd - overlapStart < 0.05) continue;

      const outStart = (outputCursor + (overlapStart - seg.start)) / safeSpeed;
      const outEnd = (outputCursor + (overlapEnd - seg.start)) / safeSpeed;

      remapped.push({
        id: `out-${remapped.length + 1}`,
        start: Number(outStart.toFixed(3)),
        end: Number(outEnd.toFixed(3)),
        text: cue.text.trim(),
      });
    }

    outputCursor += segDur;
  }

  return remapped.sort((a, b) => a.start - b.start);
}

function hexToAssBgr(hex: string | undefined, alphaHex = '00', fallback = 'FFFFFF'): string {
  const clean = (hex ?? '').replace(/^#/, '');
  const valid = /^[0-9a-fA-F]{6}$/.test(clean) ? clean : fallback;
  const r = valid.slice(0, 2);
  const g = valid.slice(2, 4);
  const b = valid.slice(4, 6);
  return `&H${alphaHex}${b}${g}${r}`.toUpperCase();
}

function escapeAssText(text: string): string {
  return text
    .replace(/\\/g, '\\\\')
    .replace(/\{/g, '\\{')
    .replace(/\}/g, '\\}')
    .replace(/\r?\n/g, '\\N');
}

export const DEFAULT_SUBTITLE_STYLE: SubtitleStyleConfig = {
  fontSize: 34,
  primaryColor: '#ffffff',
  outlineColor: '#000000',
  position: 'bottom',
  boxBg: true,
};

/**
 * Generates a styled Advanced SubStation Alpha (.ass) subtitle file
 * so libass renders crisp captions with exact positioning, font size, and background box.
 */
export function cuesToAss(
  cues: SubtitleCue[],
  styleInput: Partial<SubtitleStyleConfig> | undefined,
  playResX: number,
  playResY: number
): string {
  const style: SubtitleStyleConfig = { ...DEFAULT_SUBTITLE_STYLE, ...styleInput };
  const safeW = Math.max(240, Math.round(playResX || 1280));
  const safeH = Math.max(240, Math.round(playResY || 720));

  // Scale font size proportionally to PlayResY relative to 720p baseline
  const scaledFontSize = Math.max(
    16,
    Math.round((style.fontSize || 34) * (safeH / 720))
  );
  const marginV = Math.max(24, Math.round(safeH * 0.065));
  const marginH = Math.max(24, Math.round(safeW * 0.06));
  const alignment = style.position === 'top' ? 8 : style.position === 'middle' ? 5 : 2;
  const primary = hexToAssBgr(style.primaryColor, '00', 'FFFFFF');
  const outline = hexToAssBgr(style.outlineColor, '00', '000000');
  const backColor = style.boxBg ? '&H64000000' : '&H80000000';
  const borderStyle = style.boxBg ? 3 : 1;
  const outlineWidth = style.boxBg ? 8 : 3;
  const shadow = style.boxBg ? 0 : 1;

  const header = [
    '[Script Info]',
    'ScriptType: v4.00+',
    `PlayResX: ${safeW}`,
    `PlayResY: ${safeH}`,
    'ScaledBorderAndShadow: yes',
    'WrapStyle: 0',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    `Style: Default,Arial,${scaledFontSize},${primary},&H000000FF,${outline},${backColor},1,0,0,0,100,100,0,0,${borderStyle},${outlineWidth},${shadow},${alignment},${marginH},${marginH},${marginV},1`,
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
  ];

  const events = [...cues]
    .filter((c) => c.text.trim().length > 0 && c.end > c.start)
    .sort((a, b) => a.start - b.start)
    .map(
      (c) =>
        `Dialogue: 0,${formatAssTimestamp(c.start)},${formatAssTimestamp(c.end)},Default,,0,0,0,,${escapeAssText(c.text.trim())}`
    );

  return [...header, ...events, ''].join('\n');
}
