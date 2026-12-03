import test from 'node:test';
import assert from 'node:assert/strict';
import { Run, simulate, type InputEdge } from '../src/sim/run';
import { PHYS, SIM_HZ, TILES_PER_BEAT, COYOTE_SEC, JUMP_BUFFER_SEC } from '../src/sim/constants';
import type { SimEvent } from '../src/sim/events';
import { builder, tb } from './helpers';

const tap = (beat: number, len = 0.1): InputEdge[] => [{ down: true, t: tb(beat) }, { down: false, t: tb(beat) + len }];
const of = <T extends SimEvent['type']>(ev: SimEvent[], type: T) => ev.filter((e) => e.type === type) as Extract<SimEvent, { type: T }>[];
const beatOf = (e: { t: number }) => (e.t * 120) / 60;

function runUntil(run: Run, beat: number): void {
  run.advanceTo(tb(beat));
}

test('a spike kills when not jumped and is cleared by an on-beat jump', () => {
  const L = builder();
  L.at(8).jump('spike');
  const level = L.build();
  const dead = simulate(level, []);
  assert.equal(dead.run.state.status, 'dead');
  assert.equal(dead.run.state.deathCause, 'spike');
  const ok = simulate(level, tap(8));
  assert.equal(ok.run.state.status, 'complete');
});

test('a ground jump lasts exactly one beat at any tempo', () => {
  for (const bpm of [100, 136, 170]) {
    const L = builder({ bpm });
    L.at(8).jump('none');
    const level = L.build();
    const { events } = simulate(level, [{ down: true, t: tb(8, bpm) }, { down: false, t: tb(8.2, bpm) }]);
    const jump = of(events, 'jump')[0];
    const land = of(events, 'land')[0];
    const beats = ((land.t - jump.t) * bpm) / 60;
    assert.ok(Math.abs(beats - 1) < 0.02, `bpm ${bpm}: airtime ${beats} beats`);
  }
});

test('jump distance follows the speed multiplier (beat grid invariant)', () => {
  const L = builder();
  L.at(4).speed(1.5);
  L.at(8).jump('spike3');
  const level = L.build();
  const { events, run } = simulate(level, tap(8));
  assert.equal(run.state.status, 'complete');
  const j = of(events, 'jump')[0];
  const l = of(events, 'land')[0];
  assert.ok(Math.abs(l.x - j.x - TILES_PER_BEAT * 1.5) < 0.1);
  assert.ok(of(events, 'speed').length === 1);
});

test('holding chains jumps; jump buffer and coyote time forgive early/late presses', () => {
  const L = builder();
  L.at(8).jump('spike');
  L.at(9).jump('spike');
  L.at(10).jump('spike');
  const level = L.build();
  // hold through all three: auto-jumps on landing
  const held = simulate(level, [{ down: true, t: tb(8) }, { down: false, t: tb(11) }]);
  assert.equal(held.run.state.status, 'complete');
  assert.deepEqual(of(held.events, 'jump').map((e) => e.kind), ['ground', 'auto', 'auto']);
  assert.deepEqual(of(held.events, 'judge').map((e) => e.grade), ['perfect', 'ok', 'ok']);
  // press slightly before landing: buffered
  const L2 = builder();
  L2.at(8).jump('none');
  const lv2 = L2.build();
  const buf = simulate(lv2, [...tap(8), { down: true, t: tb(9) - JUMP_BUFFER_SEC * 0.8 }, { down: false, t: tb(9) }]);
  assert.equal(of(buf.events, 'jump').length, 2);
  // walk off a ledge and jump within coyote time
  const L3 = builder();
  L3.at(4).jump('step', { len: 4 }); // step from 4.5 to 8.5
  const lv3 = L3.build();
  const edgeT = tb(8.5 + 0.46 / 4); // foot box just left the ledge
  const coy = simulate(lv3, [...tap(4), { down: true, t: edgeT + COYOTE_SEC * 0.6 }, { down: false, t: edgeT + 0.2 }]);
  const jumps = of(coy.events, 'jump');
  assert.equal(jumps.length, 2, 'coyote jump');
  assert.equal(jumps[1].y < 1 && jumps[1].y > 0.8, true);
});

test('landing on blocks and crashing into their sides', () => {
  const L = builder();
  L.at(8).jump('step', { len: 2 });
  L.at(14).block({ w: 1, h: 3 });
  const level = L.build();
  const { events, run } = simulate(level, tap(8));
  const land = of(events, 'land')[0];
  assert.equal(land.y, 1);
  assert.equal(run.state.deathCause, 'crash');
});

test('pads launch higher than jumps; flip pads invert gravity', () => {
  const L = builder();
  L.at(8).pad();
  L.at(8.75).spike({ count: 3 });
  const level = L.build();
  const { events, run } = simulate(level, []);
  assert.equal(run.state.status, 'complete');
  const pad = of(events, 'pad')[0];
  const land = of(events, 'land')[0];
  assert.ok(Math.abs(beatOf(land) - beatOf(pad) - 1.5) < 0.05);
  const L2 = builder();
  L2.at(0).corridor(64, 7);
  L2.at(8).pad({ kind: 'flip' });
  const r2 = simulate(L2.build(), [], { untilT: tb(12) });
  assert.equal(r2.run.state.player.gravity, -1);
  assert.equal(r2.run.state.player.y, 6);
});

test('rings: jump, flip, dash and drop', () => {
  const mk = (kind: 'jump' | 'flip' | 'dash' | 'drop') => {
    const L = builder();
    L.at(0).corridor(64, 8);
    L.at(8).jump('none');
    L.at(8.5).ring(kind, { y: PHYS.runner.jumpVel ** 2 / (2 * PHYS.runner.gravity) + 0.5 });
    return L.build();
  };
  const press = [...tap(8), ...tap(8.5)];
  const j = simulate(mk('jump'), press);
  assert.equal(of(j.events, 'ring').length, 1);
  const lj = of(j.events, 'land')[0];
  assert.ok(beatOf(lj) > 9.6, 'ring jump extends airtime');
  const f = simulate(mk('flip'), press, { untilT: tb(11) });
  assert.equal(f.run.state.player.gravity, -1);
  const d = simulate(mk('dash'), press);
  const ld = of(d.events, 'land')[0];
  assert.ok(Math.abs(beatOf(ld) - (8.5 + PHYS.dashBeats + 0.5)) < 0.06, `dash lands on the beat: ${beatOf(ld)}`);
  const dr = simulate(mk('drop'), press);
  assert.ok(beatOf(of(dr.events, 'land')[0]) < 8.8, 'drop slams down');
  // no press, no ring
  const none = simulate(mk('jump'), tap(8));
  assert.equal(of(none.events, 'ring').length, 0);
});

test('gravity portals and inverted running', () => {
  const L = builder();
  L.at(4).portal({ gravity: 'reverse' }).corridor(16, 6);
  L.at(9).jump('spike', { ceil: 6 });
  L.at(12).portal({ gravity: 'normal' });
  const level = L.build();
  const r = simulate(level, tap(9));
  assert.equal(r.run.state.status, 'complete');
  assert.ok(of(r.events, 'land').some((e) => e.y === 5), 'ran on the ceiling');
  assert.equal(simulate(level, []).run.state.deathCause, 'spike');
});

test('mini portal shrinks the player and lowers the jump', () => {
  const L = builder();
  L.at(4).portal({ size: 'mini' });
  L.at(8).jump('none');
  const { run, events } = simulate(L.build(), tap(8), { untilT: tb(8.4) });
  assert.equal(run.state.player.mini, true);
  assert.equal(of(events, 'size')[0].mini, true);
  const apex = PHYS.runnerMini.jumpVel ** 2 / (2 * PHYS.runnerMini.gravity);
  assert.ok(run.state.player.y < apex + 1e-6);
});

test('jet: holding rises, releasing falls, ceiling clamps', () => {
  const L = builder({ mode: 'jet' });
  L.at(0).corridor(64, 9);
  const level = L.build();
  const run = new Run(level);
  run.input(true, 0);
  runUntil(run, 3);
  assert.equal(run.state.player.y, 8, 'pinned under the ceiling');
  run.input(false, run.state.t);
  runUntil(run, 3.5);
  assert.ok(run.state.player.vy < 0 && run.state.player.y < 8);
  assert.equal(run.state.status, 'running');
});

test('flip mode: tap flips gravity between floor and ceiling', () => {
  const L = builder({ mode: 'flip' });
  L.at(0).corridor(64, 6);
  L.flipLane(0, 20, [8, 10], 6);
  const level = L.build();
  const ok = simulate(level, [...tap(8), ...tap(10)]);
  assert.equal(ok.run.state.status, 'complete');
  assert.equal(of(ok.events, 'flip').length, 2);
  const bad = simulate(level, tap(8));
  assert.equal(bad.run.state.deathCause, 'spike');
});

test('zig moves at 45 degrees and slides on floor/ceiling', () => {
  const L = builder({ mode: 'zig' });
  L.at(0).corridor(64, 8);
  const run = new Run(L.build());
  run.input(true, tb(2));
  runUntil(run, 2.5);
  const y = run.state.player.y;
  // one half beat of holding = 0.5 * TILES_PER_BEAT tiles up
  assert.ok(Math.abs(y - 0.5 * TILES_PER_BEAT * PHYS.zig.slope) < 0.05, `y ${y}`);
  runUntil(run, 6);
  assert.equal(run.state.player.y, 7);
  run.input(false, run.state.t);
  runUntil(run, 9);
  assert.equal(run.state.player.y, 0);
  assert.equal(run.state.status, 'running');
});

test('hop: each tap is an impulse, also mid-air', () => {
  const L = builder({ mode: 'hop' });
  L.at(0).corridor(64, 10);
  const { events } = simulate(L.build(), [...tap(4), ...tap(4.5), ...tap(5)], { untilT: tb(6) });
  assert.equal(of(events, 'jump').filter((e) => e.kind === 'hop').length, 3);
});

test('beat lasers are only lethal while active', () => {
  const L = builder();
  L.at(6).pulse(12, { y: 0, h: 3, span: 12, every: 2, on: 0.5, phase: 7 });
  const level = L.build();
  // player crosses during inactive phases at first: dies when it is active at beat 7
  const r = simulate(level, []);
  assert.equal(r.run.state.deathCause, 'pulse');
  assert.ok(Math.abs(r.run.state.beat - 7) < 0.02);
  // jumping over the active phase survives
  const L2 = builder();
  L2.at(6).pulse(8, { y: 0, h: 1, span: 8, every: 4, on: 0.5, phase: 7 });
  L2.at(6.75).jump('none');
  const r2 = simulate(L2.build(), tap(6.75));
  assert.equal(r2.run.state.status, 'complete');
});

test('moving platforms carry the player', () => {
  const L = builder();
  L.at(8).jump('none');
  L.at(8.5).platform(14, { h: 1, move: { amp: 0.5, periodBeats: 2, phaseBeats: 0, shape: 'smooth' } });
  const run = new Run(L.build());
  run.input(true, tb(8));
  run.input(false, tb(8.2));
  const ys = new Set<number>();
  while (run.state.beat < 13.5) {
    run.stepOnce();
    if (run.state.beat > 10) ys.add(Math.round(run.state.player.y * 10));
  }
  assert.equal(run.state.status, 'running');
  assert.ok(run.state.player.grounded);
  assert.ok(ys.size > 5, 'y follows the platform');
});

test('pits drop the player to death', () => {
  const L = builder();
  L.at(8).pit(2);
  assert.equal(simulate(L.build(), []).run.state.deathCause, 'fall');
});

test('shards collect, score, and set bits', () => {
  const L = builder();
  L.at(8).jump('none');
  L.at(8.5).shard(1, { y: 2.6 });
  const { run, events } = simulate(L.build(), tap(8));
  assert.equal(run.state.shards, 2);
  assert.equal(of(events, 'collect').length, 1);
});

test('practice checkpoints snapshot the run and restore it', () => {
  const L = builder();
  L.at(8).checkpoint();
  L.at(12).jump('spike');
  const level = L.build();
  const run = new Run(level, { practice: true });
  run.advanceTo(tb(20));
  assert.equal(run.state.status, 'dead');
  const t = run.restoreCheckpoint();
  assert.ok(t !== null && Math.abs(t - tb(8)) < 0.02);
  assert.equal(run.state.status, 'running');
  run.input(true, tb(12));
  run.input(false, tb(12.2));
  run.advanceTo(tb(80));
  assert.equal(run.state.status, 'complete');
});

test('section, bar and beat events follow the chart', () => {
  const L = builder({ bars: 8 });
  const { events } = simulate(L.build(), []);
  const secs = of(events, 'section');
  assert.deepEqual(secs.map((e) => e.name), ['A', 'B']);
  assert.equal(beatOf(secs[1]), 16);
  assert.equal(of(events, 'bar').length, 7 + 1);
  assert.ok(of(events, 'beat').every((e) => Math.abs(beatOf(e) - e.beat) < 1 / SIM_HZ * 2 + 1e-9));
});
