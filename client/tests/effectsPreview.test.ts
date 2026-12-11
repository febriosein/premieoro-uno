import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { tintMatrix, toFeColorMatrixValues } from '../src/lib/colorMatrix';
import {
  loadDefaultTransitions,
  pushRecentEffect,
  toggleFavoriteKey,
  transitionDefaultDuration,
  transitionEdgeAtDrop,
} from '../src/lib/effectsBrowser';
import { createBuiltInPresetInstance } from '../src/lib/effectsCatalog';
import {
  opApplyTransition,
  opReorderAppliedEffect,
  opSetAppliedEffectsCollapsed,
  reorderTargetIndex,
} from '../src/state/sequenceStore';
import {
  audioFadeCurve,
  audioFadeGain,
  edgeTransitionProgress,
  slideOffsetPercent,
  transitionClipPath,
} from '../src/lib/transitionMath';

describe('Transition preview maths', () => {
  it('computes edge progress (out = time-reversed in) and the reveal shapes', () => {
    assert.equal(edgeTransitionProgress('in', 0.25, 4, 0.5), 0.5);
    assert.equal(edgeTransitionProgress('in', 0.6, 4, 0.5), null);
    assert.equal(edgeTransitionProgress('out', 3.75, 4, 0.5), 0.5);
    assert.equal(edgeTransitionProgress('in', 0.25, 1, 2), 0.5, 'a 2 s transition on a 1 s clip is capped to 0.5 s');
    assert.equal(transitionClipPath('wipe', 0.25), 'inset(0 75.00% 0 0)');
    assert.equal(transitionClipPath('barn_doors', 0.5), 'inset(0 25.00% 0 25.00%)');
    assert.equal(transitionClipPath('iris_round', 1), 'circle(70.72% at 50% 50%)');
    assert.equal(transitionClipPath('cross_dissolve', 0.5), undefined);
    assert.equal(slideOffsetPercent(0), -100);
    assert.equal(slideOffsetPercent(1) === 0, true);
  });

  it('uses the same audio fade curves as FFmpeg afade', () => {
    assert.ok(Math.abs(audioFadeGain('constant_power', 0.5) - Math.SQRT1_2) < 1e-9);
    assert.equal(audioFadeGain('constant_gain', 0.3), 0.3);
    assert.ok(audioFadeGain('exponential_fade', 0.5) < 0.01);
    assert.equal(audioFadeGain('exponential_fade', 1), 1);
    assert.equal(audioFadeCurve('constant_power'), 'qsin');
    assert.equal(audioFadeCurve('exponential_fade'), 'exp');
    assert.equal(audioFadeCurve('cross_dissolve'), 'tri');
  });
});

describe('Tint colour matrix', () => {
  it('maps luminance between the two colours and keeps alpha', () => {
    const m = tintMatrix('#000000', '#ffffff', 1);
    // full tint black→white = grayscale with Rec.709 weights, no offset
    assert.deepEqual(m[0].map((v) => Number(v.toFixed(4))), [0.2126, 0.7152, 0.0722, 0]);
    const half = tintMatrix('#ff0000', '#ff0000', 0.5);
    // a solid colour at 50 %: half original + half red offset
    assert.deepEqual(half[0].map((v) => Number(v.toFixed(4))), [0.5, 0, 0, 0.5]);
    assert.deepEqual(half[1].map((v) => Number(v.toFixed(4))), [0, 0.5, 0, 0]);
    const values = toFeColorMatrixValues(m).split(' ').map(Number);
    assert.equal(values.length, 20);
    assert.deepEqual(values.slice(15), [0, 0, 0, 1, 0]);
  });
});

describe('Effects panel helpers', () => {
  it('keeps recents unique and capped, toggles favorites', () => {
    let recent: string[] = [];
    for (const k of ['fx:a', 'fx:b', 'fx:a', 'fx:c']) recent = pushRecentEffect(recent, k);
    assert.deepEqual(recent, ['fx:c', 'fx:a', 'fx:b']);
    for (let i = 0; i < 20; i += 1) recent = pushRecentEffect(recent, 'fx:' + i);
    assert.equal(recent.length, 8);
    assert.deepEqual(toggleFavoriteKey(['tr:wipe'], 'fx:invert'), ['tr:wipe', 'fx:invert']);
    assert.deepEqual(toggleFavoriteKey(['tr:wipe', 'fx:invert'], 'tr:wipe'), ['fx:invert']);
  });

  it('falls back to factory default transitions without storage and picks the drop edge', () => {
    assert.deepEqual(loadDefaultTransitions(), { video: 'cross_dissolve', audio: 'constant_power' });
    assert.equal(transitionDefaultDuration('iris_round'), 0.7);
    assert.equal(transitionEdgeAtDrop(0.1), 'in');
    assert.equal(transitionEdgeAtDrop(0.5), 'both');
    assert.equal(transitionEdgeAtDrop(0.9), 'out');
  });

  it('builds Lumetri look / EQ preset instances with the preset values', () => {
    const look = createBuiltInPresetInstance('look', 'cinematic_teal_orange');
    assert.equal(look?.type, 'lumetri_color');
    assert.equal(look?.params.look, 'cinematic_teal_orange');
    assert.equal(look?.params.temperature, 16);
    const eq = createBuiltInPresetInstance('eq', 'vocal_clarity');
    assert.equal(eq?.type, 'parametric_eq');
    assert.equal(eq?.params.midGain, 4.5);
    assert.equal(createBuiltInPresetInstance('look', 'none'), null);
  });

  it('never puts an audio crossfade on a picture clip', () => {
    const base = { type: 'none' as const, duration: 0 };
    const clip = (id: string, kind: 'video' | 'audio') => ({
      id, kind, trackId: kind === 'audio' ? 'A1' : 'V1', name: id, timelineStart: 0, sourceIn: 0, sourceOut: 4,
      transitionIn: base, transitionOut: base,
    });
    const state = { clips: [clip('v', 'video'), clip('a', 'audio')] } as unknown as Parameters<typeof opApplyTransition>[0];
    const next = opApplyTransition(state, ['v', 'a'], 'both', 'constant_power', 0.5);
    assert.equal(next.clips[0].transitionIn.type, 'none');
    assert.equal(next.clips[1].transitionIn.type, 'constant_power');
  });
});

describe('Effect Controls reordering', () => {
  it('drops an effect before / after another and lands at the expected index', () => {
    const fx = (id: string) => ({ id, type: 'invert', category: 'video', name: id, enabled: true, collapsed: false, params: {} });
    const state = { clips: [{ id: 'c', kind: 'video', appliedEffects: ['a', 'b', 'c', 'd'].map(fx) }] } as unknown as Parameters<typeof opReorderAppliedEffect>[0];
    const order = (s: typeof state) => (s.clips[0].appliedEffects ?? []).map((f) => f.id).join('');
    // drag a below c → a b c d → b c a d
    assert.equal(order(opReorderAppliedEffect(state, 'c', 'a', reorderTargetIndex(0, 2, true))), 'bcad');
    // drag d above b → a d b c
    assert.equal(order(opReorderAppliedEffect(state, 'c', 'd', reorderTargetIndex(3, 1, false))), 'adbc');
    // dropping onto its own neighbour edge is a no-op
    assert.equal(reorderTargetIndex(1, 0, true), 1);
    assert.equal(reorderTargetIndex(1, 2, false), 1);
    const collapsed = opSetAppliedEffectsCollapsed(state, 'c', true);
    assert.ok((collapsed.clips[0].appliedEffects ?? []).every((f) => f.collapsed));
  });
});
