import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildClipsForMedia,
  createSequenceForFirstMedia,
  getClipDuration,
  getClipEnd,
  opAddTitleClip,
  opApplyTransition,
  opDeleteClips,
  opDeleteKeyframe,
  opMoveClips,
  opRateStretch,
  opRazorSplit,
  opRippleDeleteGap,
  opRippleTrim,
  opRollingEdit,
  opSelectTrackDirection,
  opSlideClip,
  opSlipClip,
  opStandardTrim,
  opToggleLinkClips,
  opUpsertKeyframe,
} from '../src/state/sequenceStore';
import type { VideoMetadata } from '../src/types/video';

const SAMPLE_VIDEO: VideoMetadata = {
  jobId: 'job-1',
  originalName: 'clip_a.mp4',
  mediaType: 'video',
  fileSizeBytes: 5_000_000,
  duration: 10,
  width: 1280,
  height: 720,
  displayWidth: 1280,
  displayHeight: 720,
  rotation: 0,
  fps: 30,
  videoCodec: 'h264',
  audioCodec: 'aac',
  hasAudio: true,
  bitrateKbps: 2000,
  audioBitrateKbps: 128,
  containerFormat: 'mp4',
  browserPlayable: true,
};

describe('Premiere Pro NLE pure tool operations (sequenceStore)', () => {
  it('V Selection Move, Track Switch, & Linked Selection + Unlink/Link', () => {
    const seq = createSequenceForFirstMedia(SAMPLE_VIDEO);
    assert.equal(seq.clips.length, 2); // V1 + linked A1
    const vClip = seq.clips.find((c) => c.kind === 'video')!;
    const aClip = seq.clips.find((c) => c.kind === 'audio')!;
    assert.ok(vClip.linkGroupId && vClip.linkGroupId === aClip.linkGroupId);

    // Moving V1 shifts linked A1 together
    const moved = opMoveClips(seq, [vClip.id], 2.5, { [vClip.id]: 'V2' });
    const vMoved = moved.clips.find((c) => c.id === vClip.id)!;
    const aMoved = moved.clips.find((c) => c.id === aClip.id)!;
    assert.equal(vMoved.timelineStart, 2.5);
    assert.equal(aMoved.timelineStart, 2.5);
    assert.equal(vMoved.trackId, 'V2');

    // Unlink -> moving V1 moves ONLY video, leaving audio untouched
    const unlinked = opToggleLinkClips(seq, [vClip.id]);
    const movedSolo = opMoveClips(unlinked, [vClip.id], 3);
    assert.equal(movedSolo.clips.find((c) => c.id === vClip.id)!.timelineStart, 3);
    assert.equal(movedSolo.clips.find((c) => c.id === aClip.id)!.timelineStart, 0);
  });

  it('C Razor Split (single clip + linked & allTracks) + A Track Select Forward/Backward', () => {
    const seq = createSequenceForFirstMedia(SAMPLE_VIDEO);
    const vClip = seq.clips.find((c) => c.kind === 'video')!;

    // Split at 4s -> splits both linked V1 and A1 into 4 clips total
    const split = opRazorSplit(seq, 4, { clipId: vClip.id });
    assert.equal(split.clips.length, 4);
    const vClips = split.clips.filter((c) => c.kind === 'video').sort((a, b) => a.timelineStart - b.timelineStart);
    assert.equal(vClips[0].sourceOut, 4);
    assert.equal(vClips[1].timelineStart, 4);
    assert.equal(vClips[1].sourceIn, 4);
    assert.equal(vClips[1].sourceOut, 10);

    // Track Select Forward from 4s selects the right half (V1 right + A1 right)
    const fwdIds = opSelectTrackDirection(split, 4, 'forward');
    assert.equal(fwdIds.length, 2);

    // Track Select Backward from 4s selects the left half (V1 left + A1 left)
    const bwdIds = opSelectTrackDirection(split, 4, 'backward');
    assert.equal(bwdIds.length, 2);
  });

  it('B Ripple Edit trims edge and shifts downstream clips cleanly', () => {
    const seq = createSequenceForFirstMedia(SAMPLE_VIDEO);
    const split = opRazorSplit(seq, 4, { allTracks: true });
    const leftV = split.clips.find((c) => c.kind === 'video' && c.timelineStart === 0)!;

    // Ripple trim left clip Out by -1.5s (4s -> 2.5s): right clip shifts from 4s -> 2.5s!
    const rippled = opRippleTrim(split, leftV.id, 'out', -1.5);
    const vSorted = rippled.clips
      .filter((c) => c.kind === 'video')
      .sort((a, b) => a.timelineStart - b.timelineStart);
    assert.equal(getClipEnd(vSorted[0]), 2.5);
    assert.equal(vSorted[1].timelineStart, 2.5);
  });

  it('N Rolling Edit shifts shared cut point without changing total duration', () => {
    const seq = createSequenceForFirstMedia(SAMPLE_VIDEO);
    const split = opRazorSplit(seq, 5, { allTracks: true });
    const vClips = split.clips
      .filter((c) => c.kind === 'video')
      .sort((a, b) => a.timelineStart - b.timelineStart);

    const rolled = opRollingEdit(split, vClips[0].id, vClips[1].id, 1.5);
    const afterV = rolled.clips
      .filter((c) => c.kind === 'video')
      .sort((a, b) => a.timelineStart - b.timelineStart);
    assert.equal(afterV[0].sourceOut, 6.5);
    assert.equal(afterV[1].sourceIn, 6.5);
    assert.equal(afterV[1].timelineStart, 6.5);
    assert.equal(getClipEnd(afterV[1]), 10);
  });

  it('R Rate Stretch, Y Slip Tool, and U Slide Tool preserve mathematical invariants', () => {
    const seq = createSequenceForFirstMedia(SAMPLE_VIDEO);
    const vClip = seq.clips.find((c) => c.kind === 'video')!;

    // Rate Stretch Out by -5s on a 10s clip -> speed doubles to 2.0x, duration becomes 5s
    const stretched = opRateStretch(seq, vClip.id, 'out', -5);
    const vStretched = stretched.clips.find((c) => c.id === vClip.id)!;
    assert.equal(vStretched.speed, 2);
    assert.equal(getClipDuration(vStretched), 5);

    // Standard trim to [2..6] then Slip by +1.5s -> source window becomes [3.5..7.5], timelineStart unchanged!
    const trimmed = opStandardTrim(opStandardTrim(seq, vClip.id, 'in', 2), vClip.id, 'out', -4);
    const trimmedV = trimmed.clips.find((c) => c.id === vClip.id)!;
    assert.equal(trimmedV.sourceIn, 2);
    assert.equal(trimmedV.sourceOut, 6);
    const slipped = opSlipClip(trimmed, vClip.id, 1.5);
    const slippedV = slipped.clips.find((c) => c.id === vClip.id)!;
    assert.equal(slippedV.timelineStart, trimmedV.timelineStart);
    assert.equal(slippedV.sourceIn, 3.5);
    assert.equal(slippedV.sourceOut, 7.5);

    // Slide middle clip across 3-clip sequence [0..3], [3..6], [6..10]
    const s1 = opRazorSplit(seq, 3, { allTracks: true });
    const s2 = opRazorSplit(s1, 6, { allTracks: true });
    const v3 = s2.clips
      .filter((c) => c.kind === 'video')
      .sort((a, b) => a.timelineStart - b.timelineStart);
    const slid = opSlideClip(s2, v3[1].id, 1.0);
    const afterSlid = slid.clips
      .filter((c) => c.kind === 'video')
      .sort((a, b) => a.timelineStart - b.timelineStart);
    assert.equal(afterSlid[0].sourceOut, 4); // prev clip extended
    assert.equal(afterSlid[1].timelineStart, 4); // middle clip moved +1s
    assert.equal(afterSlid[2].timelineStart, 7); // next clip trimmed +1s
    assert.equal(afterSlid[2].sourceIn, 7);
  });

  it('P Pen Keyframes, T Type Titles, Transitions, Lift vs Ripple Delete, & Ripple Delete Gap', () => {
    const seq = createSequenceForFirstMedia(SAMPLE_VIDEO);
    const aClip = seq.clips.find((c) => c.kind === 'audio')!;
    const vClip = seq.clips.find((c) => c.kind === 'video')!;

    // Pen Tool Volume Keyframes upsert & delete
    const withKf1 = opUpsertKeyframe(seq, aClip.id, 'volume', 1.0, -12);
    const withKf2 = opUpsertKeyframe(withKf1, aClip.id, 'volume', 3.0, 0);
    assert.equal(withKf2.clips.find((c) => c.id === aClip.id)!.volumeKeyframes.length, 2);
    const afterDelKf = opDeleteKeyframe(withKf2, aClip.id, 'volume', 0);
    assert.equal(afterDelKf.clips.find((c) => c.id === aClip.id)!.volumeKeyframes.length, 1);

    // Type Tool adds Title clip on V3
    const { state: withTitle, clipId: titleId } = opAddTitleClip(seq, 2.0, 'Intro Card', 3);
    const titleClip = withTitle.clips.find((c) => c.id === titleId)!;
    assert.equal(titleClip.trackId, 'V3');
    assert.equal(titleClip.kind, 'text');
    assert.equal(titleClip.titleStyle?.text, 'Intro Card');

    // Transitions
    const withTrans = opApplyTransition(seq, [vClip.id], 'both', 'cross_dissolve', 0.6);
    assert.equal(withTrans.clips.find((c) => c.id === vClip.id)!.transitionIn.type, 'cross_dissolve');
    assert.equal(withTrans.clips.find((c) => c.id === vClip.id)!.transitionOut.duration, 0.6);

    // Lift delete leaves gap; Ripple delete closes gap; Ripple Delete Gap shifts clips left
    const extraClips = buildClipsForMedia(SAMPLE_VIDEO, 10, 'V1', 'A1');
    const twoClips = { ...seq, clips: [...seq.clips, ...extraClips] };
    const lifted = opDeleteClips(twoClips, [vClip.id], false);
    assert.equal(lifted.clips.find((c) => c.id === extraClips[0].id)!.timelineStart, 10);

    const gapClosed = opRippleDeleteGap(lifted, 0, 10);
    assert.equal(gapClosed.clips.find((c) => c.id === extraClips[0].id)!.timelineStart, 0);

    const rippleDel = opDeleteClips(twoClips, [vClip.id], true);
    assert.equal(rippleDel.clips.find((c) => c.id === extraClips[0].id)!.timelineStart, 0);
  });
});
