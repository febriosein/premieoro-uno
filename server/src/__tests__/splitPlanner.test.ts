import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { planAutoSplits, sliceSegmentsForWindow } from '../services/splitPlanner.js';

describe('splitPlanner', () => {
  it('splits by max duration and snaps to nearby scene markers without exceeding cap', () => {
    const parts = planAutoSplits({
      totalDuration: 120,
      mode: 'duration',
      maxDurationSec: 45,
      snapToMarkers: true,
      sceneTimestamps: [20, 41.5, 83.2, 110],
    });

    assert.equal(parts.length, 3);
    assert.equal(parts[0].startTime, 0);
    assert.equal(parts[0].endTime, 41.5);
    assert.equal(parts[1].startTime, 41.5);
    assert.equal(parts[1].endTime, 83.2);
    assert.equal(parts[2].endTime, 120);
    for (const p of parts) {
      assert.ok(p.duration <= 45.25, `Part duration ${p.duration} exceeded limit`);
    }
  });

  it('computes size-based splits covering total duration', () => {
    const parts = planAutoSplits({
      totalDuration: 90,
      mode: 'size',
      maxBytes: 10 * 1024 * 1024,
      estimatedTotalBytes: 26 * 1024 * 1024,
      snapToMarkers: false,
    });

    assert.equal(parts.length, 3);
    assert.equal(parts[0].startTime, 0);
    assert.equal(parts[parts.length - 1].endTime, 90);
  });

  it('slices multi-segment EDL across concatenated window boundaries accurately', () => {
    // Seg 1: 10..15 (5s -> out 0..5), Seg 2: 30..40 (10s -> out 5..15)
    const segments = [
      { id: 'a', start: 10, end: 15 },
      { id: 'b', start: 30, end: 40 },
    ];

    const slice = sliceSegmentsForWindow(segments, 3, 9);
    assert.equal(slice.length, 2);
    assert.equal(slice[0].start, 13);
    assert.equal(slice[0].end, 15);
    assert.equal(slice[1].start, 30);
    assert.equal(slice[1].end, 34);
  });
});
