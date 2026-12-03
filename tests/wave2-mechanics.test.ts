import test from 'node:test';
import assert from 'node:assert/strict';
import { Run, simulate, type InputEdge } from '../src/sim/run';
import type { SimEvent } from '../src/sim/events';
import { beatBlockStateAt, crusherStateAt } from '../src/sim/level';
import { cueInputs, solve } from '../src/sim/solver';
import { validateLevel } from '../src/sim/validate';
import { builder, tb } from './helpers';

const of = <T extends SimEvent['type']>(ev: SimEvent[], type: T) => ev.filter((e) => e.type === type) as Extract<SimEvent, { type: T }>[];
const tap = (beat: number, len = 0.1): InputEdge[] => [{ down: true, t: tb(beat) }, { down: false, t: tb(beat) + len }];
const hold = (from: number, to: number): InputEdge[] => [{ down: true, t: tb(from) }, { down: false, t: tb(to) }];

function digest(run: Run): string {
  const s = run.state;
  return JSON.stringify([s.step, s.player, s.twin, s.score, s.combo, s.counts, s.style, s.bossHits, s.bossPhase, s.status, Array.from(s.used)]);
}

/** Snapshot at `mid`, run to `end`, restore, run again: identical. */
function assertRestorable(level: ReturnType<ReturnType<typeof builder>['build']>, inputs: InputEdge[], mid: number, end: number): void {
  const run = new Run(level);
  for (const e of inputs) run.input(e.down, e.t);
  run.advanceTo(tb(mid));
  const snap = run.snapshot();
  run.advanceTo(tb(end));
  const a = digest(run);
  run.restore(snap);
  run.advanceTo(tb(end));
  assert.equal(digest(run), a);
  // and stepping granularity does not matter
  const b = new Run(level);
  for (const e of inputs) b.input(e.down, e.t);
  let t = 0;
  while (t < tb(end)) { t += 0.0137; b.advanceTo(Math.min(t, tb(end))); }
  assert.equal(digest(b), a);
}

test('beat blocks alternate on the beat with a one-beat telegraph', () => {
  const L = builder();
  L.at(8).beatBlock(9, { ab: 'A' }).beatBlock(10, { ab: 'B', role: 'hazard' });
  const level = L.build();
  const [a, b] = level.objects.filter((o) => o.kind === 'beatblock') as Array<Parameters<typeof beatBlockStateAt>[0]>;
  assert.equal(beatBlockStateAt(a, 8.2).on, true);
  assert.equal(beatBlockStateAt(a, 9.2).on, false);
  assert.ok(Math.abs(beatBlockStateAt(a, 9.75).warn - 0.75) < 1e-9);
  assert.equal(beatBlockStateAt(b, 9.5).on, true);
  assert.equal(beatBlockStateAt(b, 10.5).on, false);
});

test('beat-block platforms catch only while on: stepping stones over a pit', () => {
  const L = builder();
  // off-beat stepping stones over a pit (9..13): land mid-way through each stone's ON beat
  L.at(9).pit(4);
  L.at(8.5).jump('none');
  L.at(9.2).beatBlock(9.8, { y: -0.6, h: 0.6, ab: 'B' });
  L.at(9.5).jump('none');
  L.at(10.2).beatBlock(10.8, { y: -0.6, h: 0.6, ab: 'A' });
  L.at(10.5).jump('none');
  L.at(11.2).beatBlock(11.8, { y: -0.6, h: 0.6, ab: 'B' });
  L.at(11.5).jump('none');
  L.at(12.2).beatBlock(12.8, { y: -0.6, h: 0.6, ab: 'A' });
  L.at(12.5).jump('none');
  const level = L.build();
  const ok = simulate(level, cueInputs(level));
  assert.equal(ok.run.state.status, 'complete', `died at ${ok.run.state.beat}`);
  // early and late by 100 ms still land on a lit stone
  for (const ms of [-100, 100]) assert.equal(simulate(level, cueInputs(level, { offsetMs: ms })).run.state.status, 'complete', `${ms} ms`);
  // waiting a beat on a stone: it switches off under you
  const late = new Run(level);
  for (const e of tap(8.5)) late.input(e.down, e.t);
  late.advanceTo(tb(9.8));
  assert.equal(late.state.player.grounded, true, 'standing on the lit stone');
  late.advanceTo(tb(10.06));
  assert.equal(late.state.player.grounded, false, 'the stone switched off under the player');
  assert.ok(late.state.player.y < 0);
  assertRestorable(level, cueInputs(level), 10.3, 14);
});

test('beat-block hazards kill only while on', () => {
  const L = builder();
  L.at(10.25).beatBlock(10.5, { ab: 'B', role: 'hazard', h: 1 }); // passed during beat 10: B is off
  L.at(11.25).beatBlock(11.5, { ab: 'B', role: 'hazard', h: 1 }); // passed during beat 11: on
  const level = L.build();
  const r = simulate(level, []);
  assert.equal(r.run.state.status, 'dead');
  assert.equal(r.run.state.deathCause, 'beatblock');
  assert.ok(r.run.state.beat > 11 && r.run.state.beat < 11.3, `${r.run.state.beat}`);
});

test('teleport gates move the player vertically (and flip gravity) at their x', () => {
  const L = builder();
  L.at(8).corridor(24, 9);
  L.at(10).platform(14, { y: 5, h: 0.5 });
  L.at(10).teleport(5.6, { y: 1 });
  L.at(14).teleport(0, { flip: false });
  const level = L.build();
  const r = simulate(level, []);
  const tp = of(r.events, 'teleport');
  assert.equal(tp.length, 2);
  assert.ok(Math.abs(tp[0].toY - 5.6) < 1e-9);
  assert.equal(r.run.state.status, 'complete');
  // on the platform between the gates
  const run = new Run(level);
  run.advanceTo(tb(12));
  assert.ok(Math.abs(run.state.player.y - 5.5) < 0.01, `y ${run.state.player.y}`);
  assert.equal(run.state.player.grounded, true);
  assertRestorable(level, [], 9.9, 15);
  // flip variant
  const F = builder();
  F.at(8).corridor(24, 8);
  F.at(10).teleport(6, { flip: true });
  F.at(20).teleport(0, { flip: true });
  const fr = simulate(F.build(), []);
  assert.deepEqual(of(fr.events, 'gravity').map((e) => e.gravity), [-1, 1]);
  assert.equal(fr.run.state.status, 'complete');
});

test('twin mode: a mirrored runner on the ceiling jumps with every press; either dying kills the run', () => {
  const L = builder();
  L.at(4).portal({ twin: true }).corridor(40, 7);
  L.at(8).jump('spike');                 // floor spike for the player
  L.at(10).jump('spike', { ceil: 7 });   // ceiling spike for the twin
  L.at(16).portal({ twin: false });
  const level = L.build();
  const ok = simulate(level, cueInputs(level));
  assert.equal(ok.run.state.status, 'complete');
  assert.equal(of(ok.events, 'twin').map((e) => e.on).join(), 'true,false');
  const run = new Run(level);
  run.advanceTo(tb(6));
  assert.ok(run.state.twin);
  assert.ok(Math.abs(run.state.twin!.y - 6) < 1e-6, `twin y ${run.state.twin!.y}`);
  // the twin's spike kills the run
  const twinDies = simulate(level, tap(8));
  assert.equal(twinDies.run.state.status, 'dead');
  const d = of(twinDies.events, 'death')[0];
  assert.equal(d.twin, true);
  // twin jumps mirror the player: halfway through a jump the twin is as far below the ceiling as the player is above the floor
  const r2 = new Run(level);
  for (const e of cueInputs(level)) r2.input(e.down, e.t);
  r2.advanceTo(tb(8.5));
  assert.ok(Math.abs(r2.state.player.y - (7 - 1 - r2.state.twin!.y)) < 0.02);
  assertRestorable(level, cueInputs(level), 8.3, 18);
  assert.deepEqual(validateLevel(level, { playtest: false }).errors.filter((e) => !e.includes('shards')), []);
});

test('boost rails: hold to grind, release on the beat to launch; not holding falls through', () => {
  const L = builder();
  L.at(9).pit(4);
  L.at(8.5).rail(12.5, { y: 1.2 });
  L.at(8).grind(4);          // press 8 (jump onto the rail), release 12 (launch)
  L.at(13).spike({ count: 3, dx: 0 });
  const level = L.build();
  const ok = simulate(level, cueInputs(level));
  assert.equal(ok.run.state.status, 'complete', `died at ${ok.run.state.beat} ${ok.run.state.deathCause}`);
  const rail = of(ok.events, 'rail').map((e) => e.phase);
  assert.deepEqual(rail, ['on', 'launch']);
  const launch = of(ok.events, 'rail')[1];
  assert.ok(Math.abs((launch.t * 120) / 60 - 12) < 0.01);
  assert.equal(ok.run.state.counts.perfect, 2, 'press and release both judged');
  // a tap (no hold) falls through the rail into the pit
  const tapOnly = simulate(level, tap(8));
  assert.equal(tapOnly.run.state.status, 'dead');
  // holding too long rides off the end and drops (no auto-jump)
  const over = simulate(level, hold(8, 15));
  assert.equal(over.run.state.status, 'dead');
  assert.ok(of(over.events, 'rail').some((e) => e.phase === 'off'));
  assertRestorable(level, cueInputs(level), 10, 16);
  // the solver finds the grind
  assert.equal(solve(level).ok, true);
});

test('crushers slam on their beat after a telegraph and kill only while down', () => {
  const L = builder();
  L.at(10).crusher(10.5, { top: 6, bottom: 0, every: 4, phase: 10, down: 0.5, from: 10, to: 11 });
  const level = L.build();
  const c = level.objects.find((o) => o.kind === 'crusher') as Parameters<typeof crusherStateAt>[0];
  assert.equal(crusherStateAt(c, 9.5).lethal, false);
  assert.ok(crusherStateAt(c, 9.5).warn > 0.4);
  assert.equal(crusherStateAt(c, 10.3).lethal, true);
  assert.equal(crusherStateAt(c, 11.5).lethal, false);
  const dead = simulate(level, []);
  assert.equal(dead.run.state.deathCause, 'crusher');
  // jumping over? no: it is a wall while down. Pass it before it falls: a crusher on a later slam you outrun
  const L2 = builder();
  L2.at(10).crusher(10.5, { top: 6, bottom: 0, every: 4, phase: 11, down: 0.5, from: 11, to: 12 });
  assert.equal(simulate(L2.build(), []).run.state.status, 'complete');
});

test('boss: phase events, bolts fired on the call beat and dodged on the answer, strikes land hits', () => {
  const L = builder({ bars: 16 });
  L.at(16).boss(44, { phases: [{ beat: 16, name: 'PHASE 1' }, { beat: 32, name: 'PHASE 2' }], strikes: 2 });
  // call on beats 20 and 21; the answer jumps on 24 and 25 (bolts hit at the apex, 24.5 and 25.5)
  for (const k of [0, 1]) {
    L.at(24 + k).jump('none');
    L.at(24.5 + k).bolt({ lead: 4.5 });
  }
  L.at(36).jump('none');
  L.at(36.5).strike('jump', { y: 2.6 });
  L.at(37).strike('jump', { y: 5 });
  const level = L.build();
  const r = simulate(level, cueInputs(level));
  assert.equal(r.run.state.status, 'complete', `died at ${r.run.state.beat} ${r.run.state.deathCause}`);
  const fire = of(r.events, 'bossFire');
  assert.deepEqual(fire.map((e) => Math.round(((e.t * 120) / 60) * 4) / 4), [20, 21]);
  assert.deepEqual(of(r.events, 'boss').map((e) => e.phase), [0, 1, -1]);
  const hits = of(r.events, 'bossHit');
  assert.deepEqual(hits.map((e) => [e.n, e.of, e.defeated]), [[1, 2, false], [2, 2, true]]);
  // not answering: the bolt hits
  const lazy = simulate(level, cueInputs(level).filter((e) => e.t > tb(30)));
  assert.equal(lazy.run.state.deathCause, 'bolt');
  assertRestorable(level, cueInputs(level), 22, 40);
  assert.deepEqual(validateLevel(level, { playtest: false }).errors.filter((e) => !e.includes('shards')), []);
});
