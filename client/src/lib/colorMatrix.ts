/**
 * Affine colour matrices (3×4: rows R,G,B · columns R,G,B,offset — values 0..1) shared by the
 * live preview (SVG feColorMatrix) and mirrored by the server export (colorchannelmixer + lutrgb).
 */
export type ColorMatrix = [number, number, number, number][];

const LUMA = [0.2126, 0.7152, 0.0722] as const;

function hexToUnit(hex: string, fallback: [number, number, number]): [number, number, number] {
  const clean = (hex ?? '').trim().replace(/^#/, '');
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return fallback;
  return [0, 2, 4].map((i) => parseInt(clean.slice(i, i + 2), 16) / 255) as [number, number, number];
}

/** Premiere "Tint": map black → `black`, white → `white` by luminance, mixed `amount` (0..1) with the original. */
export function tintMatrix(blackHex: string, whiteHex: string, amount: number): ColorMatrix {
  const a = Math.max(0, Math.min(1, amount));
  const b = hexToUnit(blackHex, [0, 0, 0]);
  const w = hexToUnit(whiteHex, [1, 1, 1]);
  return [0, 1, 2].map((c) => {
    const span = a * (w[c] - b[c]);
    const row = LUMA.map((k, j) => (j === c ? 1 - a : 0) + span * k) as number[];
    return [row[0], row[1], row[2], a * b[c]] as [number, number, number, number];
  });
}

/** `values` attribute for an SVG feColorMatrix (4×5, alpha unchanged). */
export function toFeColorMatrixValues(m: ColorMatrix): string {
  const rows = m.map((r) => [r[0], r[1], r[2], 0, r[3]]);
  rows.push([0, 0, 0, 1, 0]);
  return rows.map((r) => r.map((v) => Number(v.toFixed(5))).join(' ')).join(' ');
}
