import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  applyEasing,
  evaluateProperty,
  findAdjacentKeyframes,
} from '../src/lib/keyframeEngine';
import {
  buildClipsForMedia,
  createSequenceForFirstMedia,
  opAddAppliedEffect,
  opDuplicateAppliedEffect,
  opMovePropertyKeyframe,
  opPasteClipAttributes,
  opRemoveAppliedEffect,
  opReorderAppliedEffect,
  opResetAppliedEffect,
  opSetClipParamSmart,
  opSetKeyframeInterpolation,
  opToggleAppliedEffectBypass,
  opToggleStopwatch,
  opUpdateAppliedEffectParam,
  opUpdateFixedAudio,
} from '../src/state/sequenceStore';
import type { PropertyKeyframe } from '../src/types/sequence';
import type { VideoMetadata } from '../src/types/video';

const META: VideoMetadata = {
  jobId: 'job-fx',
  originalName: 'scene.mp4',
  mediaType: 'video',
  fileSizeBytes: 2_000_000,
  duration: 8,
  width: 1280,
  height: 720,
  displayWidth: 1280,
  displayHeight: 720,
  rotation: 0,
  fps: 30,
  videoCodec: 'h264',
  audioCodec: 'aac',
  hasAudio: true,
  bitrateKbps: 1500,
  audioBitrateKbps: 128,
  containerFormat: 'mp4',
  browserPlayable: true,
};

describe('Premiere Pro Effect Controls keyframeEngine & stack operations', () => {
  it('evaluates Linear, Ease In, Ease Out, Auto Bezier (Ease In/Out), and Hold accurately', () => {
    assert.equal(applyEasing(0.5, 'linear'), 0.5);
    assert.equal(applyEasing(0.5, 'hold'), 0);
    assert.equal(applyEasing(0.5, 'ease_in'), 0.125); // 0.5^3
    assert.equal(applyEasing(0.5, 'ease_out'), 0.875); // 1 - 0.5^3
    assert.equal(applyEasing(0.5, 'ease_in_out'), 0.5); // Hermite midpoint
    assert.ok(applyEasing(0.25, 'ease_in_out') < 0.25); // starts slow
    assert.ok(applyEasing(0.75, 'ease_in_out') > 0.75); // decelerates at end

    const kfs: PropertyKeyframe[] = [
      { id: 'k1', time: 1, value: 0, interpolation: 'ease_in' },
      { id: 'k2', time: 3, value: 100, interpolation: 'hold' },
      { id: 'k3', time: 5, value: 20, interpolation: 'linear' },
    ];
    assert.equal(evaluateProperty(50, kfs, 0.5), 0); // clamped to first
    assert.equal(evaluateProperty(50, kfs, 2.0), 12.5); // ease_in at u=0.5 -> 12.5
    assert.equal(evaluateProperty(50, kfs, 4.2), 100); // hold keeps 100 until t=5
    assert.equal(evaluateProperty(50, kfs, 5.5), 20); // clamped to last

    const adj = findAdjacentKeyframes(kfs, 3.01);
    assert.equal(adj.prev?.id, 'k1');
    assert.equal(adj.atCurrent?.id, 'k2');
    assert.equal(adj.next?.id, 'k3');
  });

  it('toggles stopwatch, auto-keyframes on smart updates, retimes, and changes interpolation', () => {
    const seq = createSequenceForFirstMedia(META);
    const vClip = seq.clips.find((c) => c.kind === 'video')!;

    // Static update before stopwatch ON changes base transform
    const s1 = opSetClipParamSmart(seq, vClip.id, 'motion.posX', 1.0, 25);
    assert.equal(s1.clips.find((c) => c.id === vClip.id)!.transform.posX, 25);
    assert.equal(s1.clips.find((c) => c.id === vClip.id)!.animatedProps?.['motion.posX'], undefined);

    // Enable Stopwatch at t=1.0 -> creates 1st keyframe
    const s2 = opToggleStopwatch(s1, vClip.id, 'motion.posX', 1.0, 25);
    const kfList1 = s2.clips.find((c) => c.id === vClip.id)!.animatedProps!['motion.posX'];
    assert.equal(kfList1.length, 1);
    assert.equal(kfList1[0].value, 25);

    // Smart param update at t=3.0 automatically inserts 2nd keyframe!
    const s3 = opSetClipParamSmart(s2, vClip.id, 'motion.posX', 3.0, -30);
    const kfList2 = s3.clips.find((c) => c.id === vClip.id)!.animatedProps!['motion.posX'];
    assert.equal(kfList2.length, 2);
    assert.equal(kfList2[1].value, -30);

    // Change interpolation to Auto Bezier & retime keyframe
    const s4 = opSetKeyframeInterpolation(s3, vClip.id, 'motion.posX', kfList2[0].id, 'ease_in_out');
    const s5 = opMovePropertyKeyframe(s4, vClip.id, 'motion.posX', kfList2[1].id, 4.5, -40);
    const finalList = s5.clips.find((c) => c.id === vClip.id)!.animatedProps!['motion.posX'];
    assert.equal(finalList[0].interpolation, 'ease_in_out');
    assert.equal(finalList[1].time, 4.5);
    assert.equal(finalList[1].value, -40);
  });

  it('adds, bypasses, reorders, duplicates, resets, removes FX & supports Paste Attributes with time scaling', () => {
    const seq = createSequenceForFirstMedia(META);
    const vClip = seq.clips.find((c) => c.kind === 'video')!;
    const aClip = seq.clips.find((c) => c.kind === 'audio')!;

    // Add Lumetri Color + Gaussian Blur to video clip
    let cur = opAddAppliedEffect(seq, vClip.id, 'lumetri_color');
    cur = opAddAppliedEffect(cur, vClip.id, 'gaussian_blur');
    const fxList = cur.clips.find((c) => c.id === vClip.id)!.appliedEffects!;
    assert.equal(fxList.length, 2);
    assert.equal(fxList[0].type, 'lumetri_color');
    assert.equal(fxList[1].type, 'gaussian_blur');

    // Update param, bypass, reorder, duplicate, reset, remove
    cur = opUpdateAppliedEffectParam(cur, vClip.id, fxList[0].id, 'contrast', 35);
    cur = opToggleAppliedEffectBypass(cur, vClip.id, fxList[1].id);
    cur = opReorderAppliedEffect(cur, vClip.id, fxList[1].id, 0);
    const reordered = cur.clips.find((c) => c.id === vClip.id)!.appliedEffects!;
    assert.equal(reordered[0].type, 'gaussian_blur');
    assert.equal(reordered[0].enabled, false);
    assert.equal(reordered[1].params.contrast, 35);

    cur = opDuplicateAppliedEffect(cur, vClip.id, reordered[1].id);
    assert.equal(cur.clips.find((c) => c.id === vClip.id)!.appliedEffects!.length, 3);
    cur = opResetAppliedEffect(cur, vClip.id, reordered[1].id);
    assert.equal(cur.clips.find((c) => c.id === vClip.id)!.appliedEffects![1].params.contrast, 0);
    cur = opRemoveAppliedEffect(cur, vClip.id, reordered[0].id);
    assert.equal(cur.clips.find((c) => c.id === vClip.id)!.appliedEffects!.length, 2);

    // Add audio Panner + EQ on audio clip
    cur = opUpdateFixedAudio(cur, aClip.id, { balance: -50 });
    cur = opAddAppliedEffect(cur, aClip.id, 'parametric_eq');
    assert.equal(cur.clips.find((c) => c.id === aClip.id)!.fixedAudio?.balance, -50);

    // Paste Attributes onto a shorter 4s video clip with scaleAttributeTimes=true
    cur = opToggleStopwatch(cur, vClip.id, 'motion.scale', 0, 100);
    cur = opSetClipParamSmart(cur, vClip.id, 'motion.scale', 8, 160);
    const clip2 = buildClipsForMedia({ ...META, jobId: 'job-2', duration: 4 }, 8, 'V1', 'A1');
    cur = { ...cur, clips: [...cur.clips, ...clip2] };
    const srcClip = cur.clips.find((c) => c.id === vClip.id)!;
    const pasted = opPasteClipAttributes(cur, [clip2[0].id], srcClip, {
      motion: true,
      opacity: true,
      speed: false,
      volumeAndPanner: false,
      videoEffects: true,
      audioEffects: false,
      scaleAttributeTimes: true,
    });
    const dstClip = pasted.clips.find((c) => c.id === clip2[0].id)!;
    assert.equal(dstClip.appliedEffects?.length, 2);
    // Keyframe at 8s on 8s source scaled cleanly to 4s on 4s target!
    assert.equal(dstClip.animatedProps?.['motion.scale']?.[1]?.time, 4);
  });
});
