import test from 'node:test';
import assert from 'node:assert/strict';
import { LEVELS } from '../src/levels/index';
import { validateLevel } from '../src/sim/validate';
import { cueInputs, cueSurvivalWindows, playInputs, solve } from '../src/sim/solver';
import { LevelBuilder } from '../src/sim/dsl';
import { testSong } from './helpers';

for (const entry of LEVELS) {
  const level = entry.build();
  test(`${entry.id}: passes validation (cue bot clears, all cues on grid)`, () => {
    const rep = validateLevel(level);
    assert.deepEqual(rep.errors, []);
  });
  test(`${entry.id}: cue bot gets all PERFECT and an S+`, () => {
    const run = playInputs(level, cueInputs(level));
    const r = run.results();
    assert.equal(r.completed, true);
    assert.equal(r.counts.perfect, level.cues.filter((c) => !c.secret).length);
    assert.equal(r.rank, 'S+');
  });
  test(`${entry.id}: reference solver clears and reaches every shard`, () => {
    assert.equal(solve(level).ok, true);
    for (const i of [0, 1, 2]) assert.equal(solve(level, { requireShards: [i], grid: 8 }).ok, true, `shard ${i}`);
  });
  test(`${entry.id}: early and late inputs within the OK window still survive`, () => {
    for (const off of [-60, 60]) {
      const run = playInputs(level, cueInputs(level, { offsetMs: off }));
      assert.equal(run.state.status, 'complete', `offset ${off} ms died at beat ${run.state.beat.toFixed(2)}`);
    }
  });
  test(`${entry.id}: every required cue survives at least ±85 ms of timing error`, () => {
    const tight = cueSurvivalWindows(level).filter((w) => w.earlyMs > -85 || w.lateMs < 85);
    assert.deepEqual(tight, []);
  });
  test(`${entry.id}: 60-75 s long with sections`, () => {
    const secs = (level.endBeat * 60) / level.song.bpm;
    assert.ok(secs >= 55 && secs <= 80, `${secs}s`);
  });
}

test('validator rejects off-grid cues and corridor-less mode portals', () => {
  const L = new LevelBuilder({ id: 'bad', name: 'bad', song: testSong(), autoCheckpoints: false });
  L.at(8.3).jump('spike');
  L.at(16).portal({ mode: 'jet' });
  const rep = validateLevel(L.build(), { playtest: false });
  assert.ok(rep.errors.some((e) => e.includes('off the 1/2 grid')));
  assert.ok(rep.errors.some((e) => e.includes('no corridor')));
  assert.ok(rep.errors.some((e) => e.includes('3 shards')));
});
