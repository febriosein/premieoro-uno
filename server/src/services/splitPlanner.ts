import type { SegmentRange, TimeInterval } from '../types.js';

export interface SplitPartPlan {
  index: number;
  startTime: number;
  endTime: number;
  duration: number;
  targetSizeBytes?: number;
}

export interface PlanSplitsOptions {
  totalDuration: number;
  mode: 'size' | 'duration';
  maxDurationSec?: number;
  maxBytes?: number;
  estimatedTotalBytes?: number;
  snapToMarkers: boolean;
  sceneTimestamps?: number[];
  silences?: TimeInterval[];
}

function collectSnapCandidates(
  scenes: number[] = [],
  silences: TimeInterval[] = []
): number[] {
  const pts: number[] = [];
  for (const s of scenes) {
    if (Number.isFinite(s) && s > 0) pts.push(s);
  }
  for (const sil of silences) {
    const mid = (sil.start + sil.end) / 2;
    if (Number.isFinite(mid) && mid > 0) pts.push(mid);
  }
  return pts.sort((a, b) => a - b);
}

/**
 * Plans clean split boundaries for Auto Split (by max duration or max bytes per part),
 * snapping boundaries to nearby scene changes or silence midpoints when enabled.
 */
export function planAutoSplits(opts: PlanSplitsOptions): SplitPartPlan[] {
  const total = Math.max(0.1, opts.totalDuration);

  let maxChunkSec: number;
  if (opts.mode === 'duration') {
    maxChunkSec = Math.max(1, Number(opts.maxDurationSec) || 60);
  } else {
    const maxBytes = Math.max(200 * 1024, Number(opts.maxBytes) || 16 * 1024 * 1024);
    const estTotal = Math.max(maxBytes, Number(opts.estimatedTotalBytes) || maxBytes * 2);
    const partsNeeded = Math.max(1, Math.ceil(estTotal / (maxBytes * 0.92)));
    maxChunkSec = total / partsNeeded;
  }

  if (total <= maxChunkSec + 0.05) {
    return [
      {
        index: 1,
        startTime: 0,
        endTime: Number(total.toFixed(3)),
        duration: Number(total.toFixed(3)),
        targetSizeBytes: opts.mode === 'size' ? opts.maxBytes : undefined,
      },
    ];
  }

  const snapPoints = opts.snapToMarkers
    ? collectSnapCandidates(opts.sceneTimestamps, opts.silences)
    : [];

  const parts: SplitPartPlan[] = [];
  let cursor = 0;
  let index = 1;

  while (cursor < total - 0.1) {
    const remaining = total - cursor;
    if (remaining <= maxChunkSec + 0.25) {
      parts.push({
        index,
        startTime: Number(cursor.toFixed(3)),
        endTime: Number(total.toFixed(3)),
        duration: Number(remaining.toFixed(3)),
        targetSizeBytes: opts.mode === 'size' ? opts.maxBytes : undefined,
      });
      break;
    }

    const idealEnd = cursor + maxChunkSec;
    let chosenEnd = idealEnd;

    // Look for a scene/silence cut point in [idealEnd - 25% chunk, idealEnd] so we never exceed maxDuration/maxSize
    if (snapPoints.length > 0) {
      const windowStart = Math.max(cursor + Math.min(1, maxChunkSec * 0.4), idealEnd - maxChunkSec * 0.25);
      const candidates = snapPoints.filter((p) => p >= windowStart && p <= idealEnd);
      if (candidates.length > 0) {
        chosenEnd = candidates[candidates.length - 1];
      }
    }

    const segDur = Math.max(0.5, chosenEnd - cursor);
    parts.push({
      index,
      startTime: Number(cursor.toFixed(3)),
      endTime: Number((cursor + segDur).toFixed(3)),
      duration: Number(segDur.toFixed(3)),
      targetSizeBytes: opts.mode === 'size' ? opts.maxBytes : undefined,
    });

    cursor += segDur;
    index += 1;
    if (index > 200) break;
  }

  return parts;
}

/**
 * Slices a list of timeline segments into a sub-window [windowStart, windowEnd]
 * measured in concatenated-output time (before speed scaling).
 */
export function sliceSegmentsForWindow(
  segments: SegmentRange[],
  windowStart: number,
  windowEnd: number
): SegmentRange[] {
  const out: SegmentRange[] = [];
  let timelineCursor = 0;

  for (const seg of segments) {
    const segDur = Math.max(0, seg.end - seg.start);
    const segOutStart = timelineCursor;
    const segOutEnd = timelineCursor + segDur;

    const overlapStart = Math.max(segOutStart, windowStart);
    const overlapEnd = Math.min(segOutEnd, windowEnd);

    if (overlapEnd - overlapStart >= 0.05) {
      const srcOffsetStart = overlapStart - segOutStart;
      const srcOffsetEnd = overlapEnd - segOutStart;
      out.push({
        id: `${seg.id}_part`,
        start: Number((seg.start + srcOffsetStart).toFixed(3)),
        end: Number((seg.start + srcOffsetEnd).toFixed(3)),
      });
    }

    timelineCursor = segOutEnd;
  }

  return out;
}
