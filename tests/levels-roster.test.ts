import test from 'node:test';
import assert from 'node:assert/strict';
import { LEVELS, getLevel } from '../src/levels/index';
import { SONGS } from '../src/songs/index';
import { cueInputs, playInputs } from '../src/sim/solver';
import { validateLevel } from '../src/sim/validate';
import { noiseCheck } from '../scripts/level-noise-check';

const ORDER = ['first-spark', 'chrome-heartbeat', 'voltage-alley', 'acid-rain', 'overclock'];
const WAVE2 = ['glass-circuit', 'twin-signal', 'final-frequency', 'afterhours'];
const ALL = ['first-spark', 'chrome-heartbeat', 'voltage-alley', 'glass-circuit', 'acid-rain', 'twin-signal', 'overclock', 'final-frequency', 'afterhours'];

test('roster: nine levels in menu order (rising difficulty, the secret level last)', () => {
  assert.deepEqual(LEVELS.map((e) => e.id), ALL);
  const open = LEVELS.filter((e) => !e.secret);
  for (let i = 1; i < open.length; i++) assert.ok((open[i].difficulty ?? 0) >= (open[i - 1].difficulty ?? 0), open[i].id);
  const secret = LEVELS.filter((e) => e.secret);
  assert.deepEqual(secret.map((e) => [e.id, e.unlock?.shards]), [['afterhours', 12]]);
  for (const e of LEVELS) {
    assert.equal(e.songId, e.id);
    assert.equal(e.themeId, e.id);
    assert.ok(e.tagline && e.tagline.length < 60, `${e.id} tagline`);
    const level = getLevel(e.id);
    assert.equal(level.difficulty, e.difficulty, e.id);
    assert.equal(level.song, SONGS[e.id], `${e.id} uses its own chart`);
    assert.equal(e.bpm, level.song.bpm);
  }
});

test('roster: the first five keep their stars', () => {
  ORDER.forEach((id, i) => {
    const e = LEVELS.find((x) => x.id === id)!;
    assert.equal(e.difficulty, i + 1, e.id);
    assert.equal(e.songId, e.id);
    assert.equal(e.themeId, e.id);
    assert.ok(e.tagline && e.tagline.length < 60, `${e.id} tagline`);
    const level = getLevel(e.id);
    assert.equal(level.difficulty, i + 1);
    assert.equal(level.song, SONGS[e.id], `${e.id} uses its own chart`);
    assert.equal(e.bpm, level.song.bpm);
  });
});

for (const id of [...ORDER, ...WAVE2]) {
  const level = getLevel(id);
  const entry = LEVELS.find((e) => e.id === id)!;

  test(`${id}: modes in the menu metadata are the modes the level actually uses`, () => {
    const used = new Set<string>([level.startMode]);
    for (const o of level.objects) if (o.kind === 'portal' && o.portal.type === 'mode') used.add(o.portal.mode);
    assert.deepEqual([...used].sort(), [...(entry.modes ?? [])].sort());
  });

  test(`${id}: mode and speed changes sit on 4-bar phrase boundaries`, () => {
    const rep = validateLevel(level, { playtest: false });
    assert.deepEqual(rep.warnings.filter((w) => w.includes('phrase')), []);
  });

  test(`${id}: hold modes are judged (no optional jet/zig cues on the main line)`, () => {
    const holds = level.cues.filter((c) => (c.action === 'jet' || c.action === 'zig') && !c.secret);
    assert.ok(holds.every((c) => !c.optional));
  });

  test(`${id}: shards sit off the main line and a practice checkpoint opens every section`, () => {
    const run = playInputs(level, cueInputs(level));
    assert.equal(run.state.shards, 0);
    const cps = new Set(level.objects.filter((o) => o.kind === 'checkpoint').map((o) => o.beat));
    for (const s of level.song.sections) if (s.startBar > 0) assert.ok(cps.has(s.startBar * 4), `checkpoint at bar ${s.startBar}`);
  });

  test(`${id}: every required cue is on the beat grid (quarter beats only from level 4)`, () => {
    const sub = (level.difficulty >= 4 ? 4 : 2);
    for (const c of level.cues) assert.ok(Number.isInteger(Math.round(c.beat * sub * 1e6) / 1e6), `${c.beat}`);
  });
}

test('density rises with difficulty (required presses per beat)', () => {
  const d = ORDER.map((id) => {
    const l = getLevel(id);
    return l.cues.filter((c) => !c.optional).length / l.endBeat;
  });
  assert.ok(d[0] <= 0.45, `level 1 density ${d[0]}`);
  for (let i = 1; i < d.length; i++) assert.ok(d[i] >= d[0], `${ORDER[i]} denser than level 1`);
  assert.ok(d[4] > d[1], 'overclock denser than chrome heartbeat');
});

test('noisy-timing bot: level 1 is forgiving, the roster gets harder', () => {
  const rate = (id: string, sigma: number) => {
    const r = noiseCheck(getLevel(id), sigma, 40);
    return r.clears / r.runs;
  };
  assert.ok(rate('first-spark', 50) >= 0.4, 'first spark clears >= 40% at 50 ms');
  const at35 = ORDER.map((id) => rate(id, 35));
  assert.ok(at35[0] >= at35[2] && at35[2] >= at35[4], `clear rates at 35 ms: ${at35.join(', ')}`);
  assert.ok(at35[4] < 0.3, 'overclock is hard');
});
