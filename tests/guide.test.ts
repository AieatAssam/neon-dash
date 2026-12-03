/**
 * Timing guide + onboarding coach (src/app/guide.ts, src/app/tutorial.ts):
 * which cues get a ring, where it sits, the first-run prompt and new-verb
 * prompts, and the learned state.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cuePath, Guide, GUIDE_MAX } from '../src/app/guide';
import { isLearned, markLearned, promptFor, resetTutorial } from '../src/app/tutorial';
import { getLevel } from '../src/levels/index';
import { Run } from '../src/sim/run';
import { timeAtBeat } from '../src/sim/timeline';
import { cueInputs } from '../src/sim/solver';

const first = getLevel('first-spark');

test('reference path: every cue of level 1 has a finite player y', () => {
  const ys = cuePath(first);
  assert.equal(ys.length, first.cues.length);
  for (let i = 0; i < ys.length; i++) {
    if (first.cues[i].secret) continue;
    assert.ok(Number.isFinite(ys[i]), `cue ${i} at beat ${first.cues[i].beat}`);
  }
  // the first cue is a ground jump: the centre sits half a tile above the floor
  assert.ok(Math.abs(ys[0] - 0.5) < 0.05, `first cue y ${ys[0]}`);
  assert.equal(cuePath(first), ys, 'cached per level');
});

test('first run: TAP / SPACE prompt and strong rings until the first jump is learned', () => {
  resetTutorial();
  const g = new Guide();
  g.setLevel(first, true);
  const run = new Run(first);
  // count-in: the prompt is already up (anchored at the first cue), no ring yet
  let v = g.update(run.state, 0.5, false, 'touch');
  assert.equal(g.coach?.text, 'TAP');
  assert.equal(g.coach?.beat, first.cues[0].beat);
  assert.equal(v, null, 'rings only within 3 beats');
  run.advanceTo(timeAtBeat(first.timeline, 6));
  v = g.update(run.state, 6, false, 'key');
  assert.equal(g.coach?.text, 'SPACE');
  assert.ok(v && v.n >= 1 && v.n <= GUIDE_MAX);
  assert.ok(v!.cues[0].strong, 'onboarding rings are strong even with the guide off');
  markLearned('jump');
  assert.ok(isLearned('jump'));
  v = g.update(run.state, 6, false, 'key');
  assert.equal(g.coach, null);
  assert.equal(v, null, 'guide off + verb known: nothing drawn');
  v = g.update(run.state, 6, true, 'key');
  assert.ok(v && v.n >= 1 && !v.cues[0].strong, 'guide on: normal rings');
});

test('new verbs get one prompt each; prompts name the device', () => {
  resetTutorial({ jump: 1 });
  assert.equal(promptFor({ action: 'jet', edge: 'press' }, 'touch'), 'HOLD TO FLY');
  assert.equal(promptFor({ action: 'jet', edge: 'press' }, 'key'), 'HOLD SPACE TO FLY');
  assert.equal(promptFor({ action: 'flip', edge: 'press' }, 'touch'), 'TAP TO FLIP');
  assert.equal(promptFor({ action: 'ring', edge: 'press' }, 'mouse'), 'CLICK IN THE RING');
  assert.equal(promptFor({ action: 'zig', edge: 'release' }, 'touch'), 'RELEASE ↘');
  const g = new Guide();
  g.setLevel(first, true);
  const ring = first.cues.find((c) => c.action === 'ring' && !c.secret)!;
  const run = new Run(first, { record: false });
  for (const e of cueInputs(first)) run.input(e.down, e.t);
  run.advanceTo(timeAtBeat(first.timeline, ring.beat - 1.5));
  assert.equal(run.state.status, 'running');
  g.update(run.state, ring.beat - 1.5, false, 'touch');
  assert.equal(g.coach?.text, 'TAP IN THE RING');
  markLearned('ring');
  g.update(run.state, ring.beat - 1.5, false, 'touch');
  assert.equal(g.coach, null);
  resetTutorial();
});
