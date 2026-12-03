import test from 'node:test';
import assert from 'node:assert/strict';
import { accuracyOf, gradeForOffset, multiplierForCombo, rankFor } from '../src/sim/judge';
import { JUDGE_WINDOWS } from '../src/sim/constants';
import { simulate } from '../src/sim/run';
import type { SimEvent } from '../src/sim/events';
import { builder, tb } from './helpers';

const judges = (ev: SimEvent[]) => ev.filter((e): e is Extract<SimEvent, { type: 'judge' }> => e.type === 'judge');

test('grade windows', () => {
  assert.equal(gradeForOffset(0), 'perfect');
  assert.equal(gradeForOffset(-JUDGE_WINDOWS.perfect), 'perfect');
  assert.equal(gradeForOffset(JUDGE_WINDOWS.perfect + 1), 'great');
  assert.equal(gradeForOffset(-JUDGE_WINDOWS.great), 'great');
  assert.equal(gradeForOffset(JUDGE_WINDOWS.great + 1), 'ok');
  assert.equal(gradeForOffset(JUDGE_WINDOWS.ok), 'ok');
  assert.equal(gradeForOffset(JUDGE_WINDOWS.ok + 1), null);
});

test('multiplier steps and ranks', () => {
  assert.deepEqual([0, 9, 10, 24, 25, 49, 50, 999].map(multiplierForCombo), [1, 1, 2, 2, 3, 3, 4, 4]);
  assert.equal(rankFor(1, 0), 'S+');
  assert.equal(rankFor(0.99, 1), 'S');
  assert.equal(rankFor(0.85, 0), 'A');
  assert.equal(rankFor(0.7, 0), 'B');
  assert.equal(rankFor(0.2, 0), 'C');
  assert.equal(accuracyOf({ perfect: 2, great: 0, ok: 0, miss: 2, off: 5 }), 0.5);
});

test('presses are judged against the cue with their exact song time', () => {
  const L = builder();
  L.at(8).jump('none');
  L.at(12).jump('none');
  L.at(16).jump('none');
  const level = L.build();
  const { events } = simulate(level, [
    { down: true, t: tb(8) + 0.02 }, { down: false, t: tb(8.5) },
    { down: true, t: tb(12) - 0.06 }, { down: false, t: tb(12.5) },
    { down: true, t: tb(16) + 0.1 }, { down: false, t: tb(16.5) },
  ]);
  const j = judges(events);
  assert.deepEqual(j.map((e) => e.grade), ['perfect', 'great', 'ok']);
  assert.ok(Math.abs(j[0].offsetMs - 20) < 1e-6);
  assert.ok(Math.abs(j[1].offsetMs + 60) < 1e-6);
});

test('a press far from any cue is OFF; an unanswered cue is a MISS', () => {
  const L = builder();
  L.at(8).jump('none');
  L.at(12).jump('none');
  const level = L.build();
  const { events, run } = simulate(level, [{ down: true, t: tb(10) }, { down: false, t: tb(10.2) }, { down: true, t: tb(12) }, { down: false, t: tb(12.2) }]);
  const j = judges(events);
  assert.deepEqual(j.map((e) => e.grade), ['miss', 'off', 'perfect']);
  assert.equal(run.state.counts.miss, 1);
  assert.equal(run.state.combo, 1);
});

test('first press inside the window takes the cue (no fishing for perfect by spamming)', () => {
  const L = builder();
  L.at(8).jump('none');
  const level = L.build();
  const { events } = simulate(level, [
    { down: true, t: tb(8) - 0.1 }, { down: false, t: tb(8) - 0.05 },
    { down: true, t: tb(8) }, { down: false, t: tb(8) + 0.05 },
  ]);
  assert.deepEqual(judges(events).map((e) => e.grade), ['ok', 'off']);
});

test('combo builds the multiplier and PERFECT streaks fill hype into overdrive', () => {
  const L = builder({ bars: 32 });
  for (let b = 8; b < 100; b += 1) L.at(b).jump('none');
  const level = L.build();
  const inputs = [];
  for (const c of level.cues) inputs.push({ down: true, t: c.t }, { down: false, t: c.t + 0.1 });
  const { events, run } = simulate(level, inputs);
  const mults = events.filter((e) => e.type === 'multiplier').map((e) => (e as { multiplier: number }).multiplier);
  assert.deepEqual(mults, [2, 3, 4]);
  assert.ok(events.some((e) => e.type === 'overdrive' && e.on));
  assert.ok(events.some((e) => e.type === 'combo' && e.combo === 50));
  assert.equal(run.state.counts.perfect, level.cues.length);
});

test('release cues judge release edges (zig)', () => {
  const L = builder({ mode: 'zig' });
  L.at(0).corridor(64, 8);
  L.at(8).zig(1);
  const level = L.build();
  const { events } = simulate(level, [{ down: true, t: tb(8) }, { down: false, t: tb(9) + 0.05 }]);
  assert.deepEqual(judges(events).map((e) => e.grade), ['perfect', 'great']);
});

test('judgement windows are PERFECT ±35, GREAT ±70, OK ±125 ms end to end (README, DESIGN)', () => {
  assert.deepEqual({ ...JUDGE_WINDOWS }, { perfect: 35, great: 70, ok: 125 });
  const offs = [34, -34, 36, -36, 69, -69, 71, -71, 124, -124];
  const want = ['perfect', 'perfect', 'great', 'great', 'great', 'great', 'ok', 'ok', 'ok', 'ok'];
  offs.forEach((ms, i) => {
    const L = builder();
    L.at(8).jump('none');
    const { events } = simulate(L.build(), [{ down: true, t: tb(8) + ms / 1000 }, { down: false, t: tb(8.5) }]);
    const j = judges(events).find((e) => !e.auto);
    assert.equal(j?.grade, want[i], `${ms} ms`);
  });
  // outside OK: no cue matched, so the press is OFF and the cue a MISS
  const L = builder();
  L.at(8).jump('none');
  const { events } = simulate(L.build(), [{ down: true, t: tb(8) + 0.127 }, { down: false, t: tb(8.5) }]);
  assert.deepEqual(judges(events).map((e) => e.grade).sort(), ['miss', 'off']);
});

test('ranks on top of the windows: S+ needs ~88% PERFECT (rest GREAT) and no MISS, S ~60%', () => {
  const acc = (p: number, g: number) => accuracyOf({ perfect: p, great: g, ok: 0, miss: 0, off: 0 });
  assert.equal(rankFor(acc(88, 12), 0), 'S+');
  assert.equal(rankFor(acc(87, 13), 0), 'S');
  assert.equal(rankFor(acc(60, 40), 0), 'S');
  assert.equal(rankFor(acc(59, 41), 0), 'A');
});
