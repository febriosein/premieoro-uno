/**
 * Parses what a user types into a timecode field (Premiere-style), returning seconds or null.
 *
 * Accepted forms:
 *   "1:23.5"  /  "01:02:03.25"   minutes:seconds or hours:minutes:seconds (decimals allowed)
 *   "00:00:05:12"                hh:mm:ss:ff — the last field is frames
 *   "5.5"  /  "5s"               seconds
 *   "512"                        digits only = Premiere shorthand, last two digits are frames → 5 s 12 f
 *   "+25" / "-1.5"               relative to `current`: whole numbers are frames, decimals are seconds
 */
export function parseTimecodeInput(raw: string, fps: number, current = 0): number | null {
  const text = raw.trim().replace(/,/g, '.').replace(/\s+/g, '');
  if (!text) return null;
  const rate = Number.isFinite(fps) && fps > 0 ? fps : 30;

  const relative = /^([+-])(\d+(?:\.\d+)?)(s|f)?$/i.exec(text);
  if (relative) {
    const value = Number(relative[2]);
    const unit = relative[3]?.toLowerCase();
    const asSeconds = unit === 's' || (unit !== 'f' && relative[2].includes('.'));
    const delta = asSeconds ? value : value / rate;
    return Math.max(0, current + (relative[1] === '-' ? -delta : delta));
  }

  const seconds = /^(\d+(?:\.\d+)?)s$/i.exec(text);
  if (seconds) return Number(seconds[1]);

  if (/^\d+\.\d+$/.test(text)) return Number(text);

  if (/^\d+$/.test(text)) {
    // Premiere shorthand: "512" → 00:00:05:12, "10000" → 00:01:00:00
    const padded = text.padStart(8, '0').slice(-8);
    const hh = Number(padded.slice(0, 2));
    const mm = Number(padded.slice(2, 4));
    const ss = Number(padded.slice(4, 6));
    const ff = Number(padded.slice(6, 8));
    return hh * 3600 + mm * 60 + ss + Math.min(ff, Math.ceil(rate) - 1) / rate;
  }

  const parts = text.split(':');
  if (parts.length < 2 || parts.length > 4 || parts.some((p) => !/^\d+(\.\d+)?$/.test(p))) return null;
  const nums = parts.map(Number);

  if (parts.length === 4) {
    const [hh, mm, ss, ff] = nums;
    return hh * 3600 + mm * 60 + ss + Math.min(ff, Math.ceil(rate) - 1) / rate;
  }
  if (parts.length === 3) {
    const [hh, mm, ss] = nums;
    return hh * 3600 + mm * 60 + ss;
  }
  const [mm, ss] = nums;
  return mm * 60 + ss;
}
