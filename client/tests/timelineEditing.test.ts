import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildClipsForMedia,
  createSequenceForFirstMedia,
  findAdjacentEditPoint,
  getClipEnd,
  getEditPoints,
  getMarkClipRange,
  getTargetTrackIds,
  historyCommit,
  historyReplaceSilent,
  opAddShapeClip,
  opAddTitleClip,
  opDuplicateClips,
  opInsertClips,
  opLiftExtractRange,
  opMoveClips,
  opNudgeClips,
  opOverwriteClips,
  opRazorSplit,
  opRippleTrimToPlayhead,
  opSetAllTrackHeights,
} from '../src/state/sequenceStore';
import type { SequenceState, TimelineClip } from '../src/types/sequence';
import type { VideoMetadata } from '../src/types/video';

const LONG: VideoMetadata = {
  jobId: 'job-long',
  originalName: 'long.mp4',
  mediaType: 'video',
  fileSizeBytes: 5_000_000,
  duration: 10,
  width: 1280,
  height: 720,
  displayWidth: 1280,
  displayHeight: 720,
  rotation: 0,
  fps: 25,
  videoCodec: 'h264',
  audioCodec: 'aac',
  hasAudio: true,
  bitrateKbps: 2000,
  audioBitrateKbps: 128,
  containerFormat: 'mp4',
  browserPlayable: true,
};

const SHORT: VideoMetadata = { ...LONG, jobId: 'job-short', originalName: 'short.mp4', duration: 2 };

function onTrack(seq: SequenceState, trackId: string): TimelineClip[] {
  return seq.clips
    .filter((c) => c.trackId === trackId)
    .sort((a, b) => a.timelineStart - b.timelineStart);
}

function spans(seq: SequenceState, trackId: string): Array<[number, number]> {
  return onTrack(seq, trackId).map((c) => [c.timelineStart, getClipEnd(c)]);
}

function assertNoOverlaps(seq: SequenceState) {
  for (const t of seq.tracks) {
    const list = onTrack(seq, t.id);
    for (let i = 1; i < list.length; i += 1) {
      assert.ok(
        list[i].timelineStart >= getClipEnd(list[i - 1]) - 0.001,
        `${t.id}: ${list[i - 1].id} overlaps ${list[i].id}`
      );
    }
  }
}

/** Long clip (V1 + A1, 0–10 s) plus a 2 s clip (V1 + A1) placed at `at`. */
function withShortClipAt(at: number) {
  const base = createSequenceForFirstMedia(LONG);
  const short = buildClipsForMedia(SHORT, at, 'V1', 'A1');
  return { seq: { ...base, clips: [...base.clips, ...short] }, short };
}

describe('Premiere edit engine — overwrite, insert, duplicate, nudge', () => {
  it('overwrite splits the clip underneath and keeps linked pieces together', () => {
    const { seq, short } = withShortClipAt(3);
    const out = opOverwriteClips(seq, [short[0].id]);

    assert.deepEqual(spans(out, 'V1'), [
      [0, 3],
      [3, 5],
      [5, 10],
    ]);
    assert.deepEqual(spans(out, 'A1'), [
      [0, 3],
      [3, 5],
      [5, 10],
    ]);
    assertNoOverlaps(out);

    const [leftV, , rightV] = onTrack(out, 'V1');
    const rightA = onTrack(out, 'A1')[2];
    assert.equal(rightV.sourceIn, 5);
    assert.equal(rightV.sourceOut, 10);
    assert.equal(leftV.sourceOut, 3);
    assert.notEqual(rightV.id, leftV.id);
    // The right pieces of the long V1/A1 pair are linked to each other, not to the left pieces
    assert.ok(rightV.linkGroupId && rightV.linkGroupId === rightA.linkGroupId);
    assert.notEqual(rightV.linkGroupId, leftV.linkGroupId);
  });

  it('overwrite trims a partially covered clip and removes a fully covered one', () => {
    const { seq, short } = withShortClipAt(20);
    // Drag the short clip so it covers 9–11 s: the long clip loses its last second
    const moved = opMoveClips(seq, [short[0].id], -11);
    const out = opOverwriteClips(moved, [short[0].id]);
    assert.deepEqual(spans(out, 'V1'), [
      [0, 9],
      [9, 11],
    ]);
    assertNoOverlaps(out);

    // A 2 s clip fully covered by the long one disappears when the long clip is dropped on it
    const base = createSequenceForFirstMedia(LONG);
    const longIds = base.clips.map((c) => c.id);
    const under = buildClipsForMedia(SHORT, 4, 'V1', 'A1');
    const covered = opOverwriteClips({ ...base, clips: [...base.clips, ...under] }, longIds);
    assert.equal(covered.clips.length, 2);
    assert.ok(covered.clips.every((c) => longIds.includes(c.id)));
  });

  it('insert (Ctrl+drag) splits the clip at the insert point and pushes the rest right', () => {
    const { seq, short } = withShortClipAt(4);
    const out = opInsertClips(seq, [short[0].id]);
    assert.deepEqual(spans(out, 'V1'), [
      [0, 4],
      [4, 6],
      [6, 12],
    ]);
    assert.deepEqual(spans(out, 'A1'), [
      [0, 4],
      [4, 6],
      [6, 12],
    ]);
    assert.equal(onTrack(out, 'V1')[2].sourceIn, 4);
    assertNoOverlaps(out);
  });

  it('duplicate (Alt+drag) copies linked clips with stable ids and leaves the originals alone', () => {
    const seq = createSequenceForFirstMedia(LONG);
    const v = seq.clips.find((c) => c.kind === 'video')!;
    const idMap = new Map<string, string>();
    const first = opDuplicateClips(seq, [v.id], 12, idMap);
    const second = opDuplicateClips(seq, [v.id], 14, idMap);

    assert.equal(first.clips.length, 4);
    const copies = second.clips.filter((c) => !seq.clips.some((o) => o.id === c.id));
    assert.equal(copies.length, 2);
    assert.deepEqual(
      copies.map((c) => c.id).sort(),
      first.clips
        .filter((c) => !seq.clips.some((o) => o.id === c.id))
        .map((c) => c.id)
        .sort()
    );
    assert.ok(copies.every((c) => c.timelineStart === 14));
    assert.ok(copies[0].linkGroupId && copies[0].linkGroupId === copies[1].linkGroupId);
    assert.notEqual(copies[0].linkGroupId, v.linkGroupId);
    assert.equal(second.clips.find((c) => c.id === v.id)!.timelineStart, 0);
  });

  it('nudge moves by one frame, overwrites, and is a no-op at the sequence start', () => {
    const { seq, short } = withShortClipAt(10);
    const nudged = opNudgeClips(seq, [short[0].id], -0.04);
    assert.deepEqual(spans(nudged, 'V1'), [
      [0, 9.96],
      [9.96, 11.96],
    ]);
    assertNoOverlaps(nudged);

    const base = createSequenceForFirstMedia(LONG);
    assert.equal(opNudgeClips(base, [base.clips[0].id], -0.04), base);
  });

  it('razor keeps effect keyframes attached to the re-id’d effects of the right half', () => {
    const base = createSequenceForFirstMedia(LONG);
    const v = base.clips.find((c) => c.kind === 'video')!;
    const fxId = 'fx-gaussian_blur-test-1';
    const withFx: SequenceState = {
      ...base,
      clips: base.clips.map((c) =>
        c.id === v.id
          ? {
              ...c,
              appliedEffects: [
                {
                  id: fxId,
                  type: 'gaussian_blur',
                  category: 'video',
                  name: 'Gaussian Blur',
                  enabled: true,
                  collapsed: false,
                  params: { blurriness: 0 },
                },
              ],
              animatedProps: {
                [`fx:${fxId}.blurriness`]: [
                  { id: 'k1', time: 1, value: 0, interpolation: 'linear' },
                  { id: 'k2', time: 8, value: 40, interpolation: 'linear' },
                ],
              },
            }
          : c
      ),
    };

    const cut = opRazorSplit(withFx, 5, { clipId: v.id });
    const right = onTrack(cut, 'V1')[1];
    const rightFxId = right.appliedEffects[0].id;
    assert.notEqual(rightFxId, fxId);
    const kfs = right.animatedProps[`fx:${rightFxId}.blurriness`];
    assert.ok(kfs, 'right half keeps its effect keyframes');
    assert.deepEqual(
      kfs.map((k) => k.time),
      [3]
    );
  });
});

describe('Premiere edit engine — targeted tracks, lift/extract, Q/W, navigation', () => {
  it('Ctrl+K on targeted tracks only cuts those tracks', () => {
    const seq = createSequenceForFirstMedia(LONG);
    const out = opRazorSplit(seq, 5, { trackIds: ['V1'] });
    assert.equal(onTrack(out, 'V1').length, 2);
    assert.equal(onTrack(out, 'A1').length, 1);
    assert.deepEqual(getTargetTrackIds(seq), ['V1', 'A1']);
  });

  it('lift leaves a gap on target tracks; extract closes it on every sync-locked track', () => {
    const base = createSequenceForFirstMedia(LONG);
    const { state: seq } = opAddTitleClip(base, 2, 'Lower third', 6);

    const lifted = opLiftExtractRange(seq, 4, 6, { ripple: false, trackIds: ['V1', 'A1'] });
    assert.deepEqual(spans(lifted, 'V1'), [
      [0, 4],
      [6, 10],
    ]);
    assert.deepEqual(spans(lifted, 'V3'), [[2, 8]]);

    const extracted = opLiftExtractRange(seq, 4, 6, { ripple: true, trackIds: ['V1', 'A1'] });
    assert.deepEqual(spans(extracted, 'V1'), [
      [0, 4],
      [4, 8],
    ]);
    assert.deepEqual(spans(extracted, 'A1'), [
      [0, 4],
      [4, 8],
    ]);
    // The title on V3 (sync-locked) loses the same 2 s so it stays in sync
    assert.deepEqual(spans(extracted, 'V3'), [
      [2, 4],
      [4, 6],
    ]);
    assert.equal(onTrack(extracted, 'V1')[1].sourceIn, 6);
    assertNoOverlaps(extracted);
  });

  it('Q / W ripple-trim the previous / next edit to the playhead', () => {
    const seq = createSequenceForFirstMedia(LONG);
    const targets = getTargetTrackIds(seq);

    const q = opRippleTrimToPlayhead(seq, 3, 'previous', targets);
    assert.equal(q.playhead, 0);
    assert.deepEqual(spans(q.state, 'V1'), [[0, 7]]);
    assert.equal(onTrack(q.state, 'V1')[0].sourceIn, 3);
    assert.deepEqual(spans(q.state, 'A1'), [[0, 7]]);

    const w = opRippleTrimToPlayhead(seq, 3, 'next', targets);
    assert.equal(w.playhead, 3);
    assert.deepEqual(spans(w.state, 'V1'), [[0, 3]]);

    // On an edit point there is nothing to trim
    assert.equal(opRippleTrimToPlayhead(seq, 0, 'previous', targets).state, seq);
  });

  it('edit points, ↑/↓ navigation and X (mark clip)', () => {
    const { seq, short } = withShortClipAt(3);
    const out = opOverwriteClips(seq, [short[0].id]);
    assert.deepEqual(getEditPoints(out), [0, 3, 5, 10]);
    assert.equal(findAdjacentEditPoint(out, 3, 'next'), 5);
    assert.equal(findAdjacentEditPoint(out, 4, 'previous'), 3);
    assert.equal(findAdjacentEditPoint(out, 10, 'next'), null);
    assert.equal(findAdjacentEditPoint(out, 0, 'previous'), null);
    assert.deepEqual(getMarkClipRange(out, 4, ['V1', 'A1']), { in: 3, out: 5 });
  });

  it('expand / minimize all tracks', () => {
    const seq = createSequenceForFirstMedia(LONG);
    const expanded = opSetAllTrackHeights(seq, 'expand');
    assert.ok(expanded.tracks.filter((t) => t.kind !== 'captions').every((t) => t.height >= 64));
    const minimized = opSetAllTrackHeights(expanded, 'minimize');
    assert.ok(minimized.tracks.filter((t) => t.kind !== 'captions').every((t) => t.height === 26));
    const reset = opSetAllTrackHeights(minimized, 'reset');
    assert.deepEqual(
      reset.tracks.map((t) => t.height),
      seq.tracks.map((t) => t.height)
    );
  });
});

describe('Timecode field parsing (Premiere-style)', () => {
  it('understands clock times, seconds, Premiere digit shorthand and relative moves', async () => {
    const { parseTimecodeInput } = await import('../src/lib/timecodeInput');
    const near = (a: number | null, b: number) => assert.ok(a !== null && Math.abs(a - b) < 1e-6, `${a} ≠ ${b}`);
    near(parseTimecodeInput('1:23.5', 25), 83.5);
    near(parseTimecodeInput('01:02:03', 25), 3723);
    near(parseTimecodeInput('00:00:05:12', 25), 5.48);
    near(parseTimecodeInput('5.5', 25), 5.5);
    near(parseTimecodeInput('7s', 25), 7);
    near(parseTimecodeInput('512', 25), 5.48);
    near(parseTimecodeInput('10000', 25), 60);
    near(parseTimecodeInput('+25', 25, 10), 11);
    near(parseTimecodeInput('-1.5', 25, 10), 8.5);
    near(parseTimecodeInput('-50', 25, 1), 0);
    assert.equal(parseTimecodeInput('abc', 25), null);
    assert.equal(parseTimecodeInput('', 25), null);
    assert.equal(parseTimecodeInput('1:2:3:4:5', 25), null);
  });
});

describe('Undo history — a scrub or drag is one undo step', () => {
  it('records the state from before the first silent update when the change is committed', () => {
    const s0 = createSequenceForFirstMedia(LONG);
    let h = { past: [] as SequenceState[], present: s0, future: [] as SequenceState[] };
    const setScale = (v: number) => (prev: SequenceState): SequenceState => ({
      ...prev,
      clips: prev.clips.map((c) => ({ ...c, transform: { ...c.transform, scale: v } })),
    });
    h = historyReplaceSilent(h, setScale(110));
    h = historyReplaceSilent(h, setScale(120));
    h = historyCommit(h, setScale(130));
    assert.equal(h.past.length, 1);
    assert.equal(h.past[0], s0, 'undo goes back to before the drag, not to 120');
    assert.equal(h.present.clips[0].transform.scale, 130);
    assert.equal(h.silentBase, null);

    // A drag that ends where it started leaves no undo step.
    const before = h;
    h = historyReplaceSilent(h, setScale(150));
    h = historyCommit(h, () => before.present);
    assert.equal(h.past.length, 1);
    assert.equal(h.present, before.present);

    // A plain commit still works as before.
    h = historyCommit(h, setScale(90));
    assert.equal(h.past.length, 2);
    assert.equal(h.past[1], before.present);
  });
});

describe('Shape graphics (Rectangle / Ellipse tools)', () => {
  it('adds a shape on the first free video track above the clips under it', () => {
    const seq = createSequenceForFirstMedia(LONG); // V1 0–10 s
    const { state, clipId } = opAddShapeClip(seq, 2, 'ellipse', { rect: { x: 0.1, y: 0.2, w: 0.3, h: 0.4 }, id: 'shape-1' });
    const shape = state.clips.find((c) => c.id === clipId)!;
    assert.equal(shape.kind, 'text');
    assert.equal(shape.trackId, 'V2');
    assert.equal(shape.shapeStyle?.shape, 'ellipse');
    assert.deepEqual([shape.shapeStyle?.x, shape.shapeStyle?.y, shape.shapeStyle?.w, shape.shapeStyle?.h], [0.1, 0.2, 0.3, 0.4]);
    assert.equal(shape.titleStyle, undefined);
    assert.deepEqual([shape.timelineStart, getClipEnd(shape)], [2, 7]);

    // V2 now busy at 3 s → the next one goes to V3.
    const second = opAddShapeClip(state, 3, 'rectangle', { id: 'shape-2' });
    assert.equal(second.state.clips.find((c) => c.id === 'shape-2')?.trackId, 'V3');

    // An explicit track overwrites what is there.
    const third = opAddShapeClip(second.state, 4, 'rectangle', { id: 'shape-3', trackId: 'V2', durationSec: 1 });
    assertNoOverlaps(third.state);
    assert.deepEqual(spans(third.state, 'V2'), [[2, 4], [4, 5], [5, 7]]);
  });
});
