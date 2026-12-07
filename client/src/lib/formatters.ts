/**
 * Formats byte counts into readable MB/KB/GB labels (1 MB = 1024 * 1024 bytes).
 */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

/**
 * Formats seconds into HH:MM:SS.d or MM:SS.d timecode.
 */
export function formatTimecode(seconds: number, includeHours = false): string {
  const clamped = Math.max(0, Number.isFinite(seconds) ? seconds : 0);
  const hrs = Math.floor(clamped / 3600);
  const mins = Math.floor((clamped % 3600) / 60);
  const secs = clamped % 60;

  const secStr = secs.toFixed(1).padStart(4, '0');
  const minStr = String(mins).padStart(2, '0');

  if (includeHours || hrs > 0) {
    return `${String(hrs).padStart(2, '0')}:${minStr}:${secStr}`;
  }
  return `${minStr}:${secStr}`;
}

/**
 * Parses HH:MM:SS.ms, MM:SS.ms, or plain seconds string into numeric seconds.
 */
export function parseTimecodeInput(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  if (/^\d+(\.\d+)?$/.test(trimmed)) {
    const val = Number(trimmed);
    return Number.isFinite(val) ? val : null;
  }

  const parts = trimmed.split(':');
  if (parts.length < 2 || parts.length > 3) return null;

  const nums = parts.map((p) => Number(p));
  if (nums.some((n) => !Number.isFinite(n) || n < 0)) return null;

  if (parts.length === 2) {
    const [m, s] = nums;
    if (s >= 60) return null;
    return m * 60 + s;
  }

  const [h, m, s] = nums;
  if (m >= 60 || s >= 60) return null;
  return h * 3600 + m * 60 + s;
}

/**
 * Formats ETA seconds into compact readable duration.
 */
export function formatEta(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds) || seconds < 0) return '—';
  if (seconds < 60) return `${Math.ceil(seconds)} dtk`;
  const m = Math.floor(seconds / 60);
  const s = Math.ceil(seconds % 60);
  return `${m} mnt ${s} dtk`;
}
