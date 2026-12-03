import test from 'node:test';
import assert from 'node:assert/strict';
import { getLevel, LEVELS } from '../src/levels/index';
import { simulate } from '../src/sim/run';
import { cueInputs } from '../src/sim/solver';
import type { SimEvent } from '../src/sim/events';

const of = <T extends SimEvent['type']>(ev: SimEvent[], type: T) => ev.filter((e) => e.type === type) as Extract<SimEvent, { type: T }>[];
const kinds = (id: string) => new Set(getLevel(id).objects.map((o) => o.kind));

test('glass-circuit: beat blocks and teleports; the first blocks are harmless with no input', () => {
  const k = kinds('glass-circuit');
  assert.ok(k.has('beatblock') && k.has('teleport'));
  const level = getLevel('glass-circuit');
  // no input at all: the run survives past the first beat blocks (16-17) and dies on a spike later
  const idle = simulate(level, []);
  assert.equal(idle.run.state.deathCause, 'spike');
  assert.ok(idle.run.state.beat < 9, 'the first spike still needs a jump');
  const r = simulate(level, cueInputs(level));
  assert.equal(r.run.state.status, 'complete');
  assert.ok(of(r.events, 'teleport').some((e) => e.flip), 'a gravity-flipping gate');
});

test('twin-signal: the first rail is over solid floor (a tap just drops you), twin phrases toggle', () => {
  const level = getLevel('twin-signal');
  const rails = level.objects.filter((o) => o.kind === 'rail');
  const pits = level.objects.filter((o) => o.kind === 'pit');
  const first = rails[0];
  assert.ok(!pits.some((p) => p.x < first.x + first.w && p.x + p.w > first.x), 'no pit under the first rail');
  const r = simulate(level, cueInputs(level));
  assert.equal(r.run.state.status, 'complete');
  const tw = of(r.events, 'twin').map((e) => e.on);
  assert.ok(tw.length >= 6 && tw[0] === true);
  assert.ok(of(r.events, 'rail').filter((e) => e.phase === 'launch').length >= 8);
});

test('final-frequency: the Conductor fires on the call, changes phase, and the cue bot lands all eight blows', () => {
  const level = getLevel('final-frequency');
  const r = simulate(level, cueInputs(level));
  assert.equal(r.run.state.status, 'complete');
  assert.deepEqual(of(r.events, 'boss').map((e) => e.phase), [0, 1, 2, -1]);
  const hits = of(r.events, 'bossHit');
  assert.equal(hits.length, 8);
  assert.equal(hits[7].defeated, true);
  assert.ok(of(r.events, 'bossFire').length >= 40);
  for (const k of ['beatblock', 'teleport', 'rail', 'crusher', 'boss', 'bolt'] as const) assert.ok(kinds('final-frequency').has(k), k);
  assert.ok(r.run.results().allPerfect);
});

test('afterhours: secret, unlocked by 12 shards, long and generous', () => {
  const e = LEVELS.find((x) => x.id === 'afterhours')!;
  assert.equal(e.secret, true);
  assert.deepEqual(e.unlock, { shards: 12 });
  const level = getLevel('afterhours');
  const secs = (level.endBeat * 60) / level.song.bpm;
  assert.ok(secs > 100);
  const flourishes = level.cues.filter((c) => c.style).length;
  assert.ok(flourishes >= 25, `${flourishes} flourishes`);
  for (const off of [-100, 100]) assert.equal(simulate(level, cueInputs(level, { offsetMs: off })).run.state.status, 'complete', `${off} ms`);
});
