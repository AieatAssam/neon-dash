import test from 'node:test';
import assert from 'node:assert/strict';
import { Run, simulate, type InputEdge } from '../src/sim/run';
import { STYLE } from '../src/sim/constants';
import type { SimEvent } from '../src/sim/events';
import { cueInputs, playInputs } from '../src/sim/solver';
import { validateLevel } from '../src/sim/validate';
import { builder, tb } from './helpers';

const of = <T extends SimEvent['type']>(ev: SimEvent[], type: T) => ev.filter((e) => e.type === type) as Extract<SimEvent, { type: T }>[];
const tap = (beat: number, ms = 0, len = 0.1): InputEdge[] => [{ down: true, t: tb(beat) + ms / 1000 }, { down: false, t: tb(beat) + ms / 1000 + len }];

test('close call: an honest near miss of a spike scores, a clean on-beat jump does not', () => {
  const L = builder();
  L.at(8).jump('spike');
  const level = L.build();
  const clean = simulate(level, tap(8));
  assert.equal(clean.run.state.status, 'complete');
  assert.equal(of(clean.events, 'closeCall').length, 0);
  // find a late jump that survives but grazes the spike
  let found = false;
  for (let ms = 40; ms <= 160; ms += 5) {
    const r = simulate(level, tap(8, ms));
    if (r.run.state.status !== 'complete') break;
    const cc = of(r.events, 'closeCall');
    if (cc.length) {
      assert.ok(cc[0].dist < STYLE.closeCallTiles && cc[0].dist >= 0);
      assert.equal(r.run.state.style.closeCalls, 1);
      assert.ok(r.run.state.style.score >= cc[0].bonus);
      found = true;
      break;
    }
  }
  assert.ok(found, 'a late surviving jump produces a close call');
});

test('close call is never awarded for a hazard that killed you', () => {
  const L = builder();
  L.at(8).jump('spike');
  const r = simulate(L.build(), []);
  assert.equal(r.run.state.status, 'dead');
  assert.equal(of(r.events, 'closeCall').length, 0);
});

test('flawless section fires at the section boundary only when every judged cue is PERFECT/GREAT', () => {
  const L = builder();
  for (const b of [8, 10, 12, 14, 16, 18]) L.at(b).jump('spike');
  const level = L.build();
  const good = simulate(level, cueInputs(level, { offsetMs: 40 }));
  const fl = of(good.events, 'flawless');
  assert.equal(fl.length, 1);
  assert.equal(fl[0].index, 0);
  assert.equal(fl[0].cues, 6);
  assert.ok(Math.abs(fl[0].t - tb(32)) < 0.01, 'on the section boundary (bar 8)');
  // one OK spoils it
  const inputs = cueInputs(level).map((e, i) => (i === 4 ? { ...e, t: e.t + 0.1 } : i === 5 ? { ...e, t: e.t + 0.1 } : e));
  const spoiled = simulate(level, inputs);
  assert.equal(spoiled.run.state.status, 'complete');
  assert.equal(of(spoiled.events, 'flawless').length, 0);
});

test('PERFECT streak tiers fire at 10 and 25 with rising bonuses; a GREAT ends the streak', () => {
  const L = builder({ bars: 16 });
  for (let b = 8; b < 62; b += 2) L.at(b).jump('none');
  const level = L.build();
  const all = simulate(level, cueInputs(level));
  const st = of(all.events, 'streak');
  assert.deepEqual(st.map((e) => e.tier), [1, 2]);
  assert.equal(st[0].streak, 10);
  assert.equal(st[1].streak, 25);
  assert.ok(st[1].bonus > st[0].bonus);
  assert.equal(all.run.state.style.bestStreak, 27);
  // a GREAT on the 12th cue
  const inputs = cueInputs(level).map((e, i) => (i === 22 || i === 23 ? { ...e, t: e.t + 0.05 } : e));
  const broken = simulate(level, inputs);
  const lost = of(broken.events, 'streakLost');
  assert.equal(lost.length, 1);
  assert.equal(lost[0].streak, 11);
  assert.equal(of(broken.events, 'streak').filter((e) => e.tier === 2).length, 0);
});

test('beat flourish: a style cue is a trick (no jump), scores, and skipping it costs nothing', () => {
  const L = builder();
  L.at(8).jump('spike');
  L.at(10).flourish();
  L.at(12).jump('spike');
  L.at(13).cue('press', 'jump', { secret: true });
  L.at(13).shard(0, { y: 4 }).shard(1, { y: 4, dx: 9 }).shard(2, { y: 4, dx: 18 });
  const level = L.build();
  const style = level.cues.filter((c) => c.style);
  assert.equal(style.length, 1);
  assert.equal(style[0].optional, true);
  const hit = simulate(level, cueInputs(level));
  assert.equal(hit.run.state.status, 'complete');
  const fl = of(hit.events, 'flourish');
  assert.equal(fl.length, 1);
  assert.equal(fl[0].grade, 'perfect');
  assert.equal(fl[0].bonus, STYLE.flourish.perfect);
  // no jump on the flourish beat
  const jumps = of(hit.events, 'jump').map((e) => Math.round((e.t * 120) / 60));
  assert.deepEqual(jumps, [8, 12]);
  // skipping it: no MISS, same rank
  const skip = simulate(level, [...tap(8), ...tap(12)]);
  assert.equal(skip.run.state.status, 'complete');
  assert.equal(skip.run.state.counts.miss, 0);
  assert.equal(skip.run.results().rank, 'S+');
  assert.ok(hit.run.state.score > skip.run.state.score);
  // holding the flourish press does not auto-jump
  const held = simulate(level, [...tap(8), { down: true, t: tb(10) }, { down: false, t: tb(11) }, ...tap(12)]);
  assert.equal(held.run.state.status, 'complete');
  assert.deepEqual(of(held.events, 'jump').map((e) => Math.round((e.t * 120) / 60)), [8, 12]);
  assert.deepEqual(validateLevel(level, { playtest: false }).errors, []);
});

test('end bonuses: full combo and all perfect are flagged in results', () => {
  const L = builder();
  for (const b of [8, 10, 12]) L.at(b).jump('spike');
  const level = L.build();
  const perfect = playInputs(level, cueInputs(level)).results();
  assert.equal(perfect.fullCombo, true);
  assert.equal(perfect.allPerfect, true);
  assert.ok(perfect.style!.score >= STYLE.fullCombo + STYLE.allPerfect);
  const great = playInputs(level, cueInputs(level, { offsetMs: 45 })).results();
  assert.equal(great.fullCombo, true);
  assert.equal(great.allPerfect, false);
  const off = playInputs(level, [...cueInputs(level), { down: true, t: tb(20) }, { down: false, t: tb(20.1) }].sort((a, b) => a.t - b.t)).results();
  assert.equal(off.fullCombo, false);
  const fin = simulate(level, cueInputs(level)).events.filter((e) => e.type === 'finale' || e.type === 'complete').map((e) => e.type);
  assert.deepEqual(fin, ['finale', 'complete']);
});

test('style state survives snapshot/restore mid-streak deterministically', () => {
  const L = builder();
  for (let b = 8; b < 30; b += 1) L.at(b).jump('none');
  const level = L.build();
  const run = new Run(level);
  for (const e of cueInputs(level)) run.input(e.down, e.t);
  run.advanceTo(tb(19.5));
  const snap = run.snapshot();
  run.advanceTo(tb(40));
  const a = JSON.stringify([run.state.score, run.state.style]);
  run.restore(snap);
  run.advanceTo(tb(40));
  assert.equal(JSON.stringify([run.state.score, run.state.style]), a);
});
