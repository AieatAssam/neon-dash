/**
 * App integration (node): level id resolution for the generated modes, the
 * endless stream + migrateRun + cue bot loop the Game runs per frame, the
 * event -> SFX/haptics wiring table, and the daily/endless/remix records.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { SfxName } from '../src/audio/types';
import { ALL_SFX_NAMES, EVENT_SFX_NAMES } from '../src/audio/sfx';
import { hapticFor, layerTargets, sfxFor } from '../src/app/feedback';
import { cueBot } from '../src/app/game';
import { chartForId, dailyId, levelKind, loadGenerator, needsGenerator, resolveLevel, endlessId, remixId } from '../src/app/levels';
import { dayKey, getSave, recordRun, resetSaveCache, KEEP_DAILY_LEVELS } from '../src/app/progress';
import { audioChartFor, CHUNK_BEATS, migrateRun } from '../src/gen/index';
import { LEVELS } from '../src/levels/index';
import type { RunResults, SimEvent } from '../src/sim/events';
import { Run, simulate } from '../src/sim/run';
import { cueInputs } from '../src/sim/solver';
import { timeAtBeat } from '../src/sim/timeline';

test('level ids resolve for every kind', async () => {
  // the generator is a lazy chunk: generated kinds resolve once it is loaded
  assert.equal(needsGenerator('first-spark'), false);
  assert.equal(needsGenerator('endless-1'), true);
  await loadGenerator();
  assert.equal(levelKind('first-spark'), 'campaign');
  assert.equal(levelKind('daily-2026-12-03'), 'daily');
  assert.equal(levelKind(endlessId(42)), 'endless');
  assert.equal(levelKind(remixId('first-spark', 7)), 'remix');
  const d = resolveLevel('daily-2026-12-03');
  assert.equal(d.level.id, 'daily-2026-12-03');
  assert.equal(typeof d.modifierLabel, 'string');
  assert.equal(chartForId('daily-2026-12-03')?.id, d.level.song.id, 'cached daily chart known for preloading');
  const e = resolveLevel('endless-42');
  assert.ok(e.stream);
  assert.equal(e.seed, 42);
  assert.equal(audioChartFor(e.level).id, 'endless-grid');
  assert.equal(chartForId('endless-1')?.id, 'endless-grid');
  const r = resolveLevel('remix-first-spark-7');
  assert.equal(r.level.id, 'remix-first-spark-7');
  assert.equal(chartForId('first-spark')?.id, LEVELS[0].songId ?? 'first-spark');
  assert.match(dailyId(), /^daily-\d{4}-\d{2}-\d{2}$/);
  assert.throws(() => resolveLevel('no-such-level'));
});

test('endless: per-frame ensure -> migrateRun -> bot.levelChanged plays on with no miss and no duplicate input', async () => {
  await loadGenerator();
  const res = resolveLevel(endlessId(9001));
  const stream = res.stream!;
  let level = stream.level;
  let run = new Run(level);
  const bot = cueBot(level);
  bot.reset(run);
  let migrations = 0;
  const events: SimEvent[] = [];
  const endT = timeAtBeat(level.timeline, CHUNK_BEATS * 6);
  for (let t = 0; t < endT && run.state.status === 'running'; t += 1 / 60) {
    if (stream.ensure(run.state.beat)) {
      level = stream.level;
      run = migrateRun(run, level, { practice: false });
      bot.levelChanged!(level, run);
      migrations++;
    }
    bot.update(run, t);
    run.advanceTo(t);
    events.push(...run.drainEvents());
  }
  assert.equal(run.state.status, 'running', `died at beat ${run.state.beat.toFixed(2)}`);
  assert.ok(migrations >= 3, `migrations ${migrations}`);
  assert.equal(run.state.counts.miss, 0);
  assert.equal(run.state.counts.off, 0);
  // every input edge the sim saw is unique (no double-queued presses after a migration)
  const inputs = events.filter((e) => e.type === 'input').map((e) => `${(e as { down: boolean }).down}@${(e as { inputT: number }).inputT.toFixed(6)}`);
  assert.equal(new Set(inputs).size, inputs.length);
});

test('every gameplay SFX in the wiring table fires from sim events', () => {
  const fired = new Set<SfxName>();
  const haptics = new Set<string>();
  for (const e of LEVELS) {
    const level = resolveLevel(e.id).level;
    const { events } = simulate(level, cueInputs(level, { secrets: true }));
    for (const ev of events) {
      for (const c of sfxFor(ev, { practice: false })) {
        fired.add(c.name);
        assert.ok(c.gain > 0 && c.gain <= 1, `${c.name} gain ${c.gain}`);
      }
      const h = hapticFor(ev);
      if (h) haptics.add(h);
    }
    // late taps grade GREAT
    for (const ev of simulate(level, cueInputs(level, { offsetMs: 50 })).events) for (const c of sfxFor(ev, { practice: false })) fired.add(c.name);
    // a death
    const dead = simulate(level, []).events;
    for (const ev of dead) for (const c of sfxFor(ev, { practice: false })) fired.add(c.name);
  }
  // synthetic events for what the campaign may not contain
  const base = { step: 0, t: 1 };
  const extra: SimEvent[] = [
    { ...base, type: 'overdrive', on: false },
    { ...base, type: 'ring', objId: 1, ring: 'dash', x: 0, y: 0 },
    { ...base, type: 'portal', objId: 1, effect: { type: 'speed', mult: 1.2 }, x: 0 },
    { ...base, type: 'portal', objId: 1, effect: { type: 'size', mini: true }, x: 0 },
    { ...base, type: 'multiplier', multiplier: 4 },
    { ...base, type: 'judge', grade: 'off', offsetMs: 0, cueId: -1, auto: false, combo: 0, multiplier: 1 },
  ];
  for (const ev of extra) for (const c of sfxFor(ev, { practice: true })) fired.add(c.name);
  const gameplay: SfxName[] = ['jump', 'land', 'perfect', 'great', 'off', 'combo', 'combo2', 'combo3', 'combo4', 'collect', 'pad', 'ring', 'dash',
    'mode', 'speed', 'portal', 'checkpoint', 'overdrive', 'overdriveOff', 'death', 'complete'];
  for (const n of gameplay) assert.ok(fired.has(n), `SFX ${n} never fires`);
  // the rest are fired by the shell/UI: respawn (retry after death), rank (results stamp), ui/uiBack (buttons), countdown (HUD), ok/miss (grades)
  const shell: SfxName[] = ['respawn', 'rank', 'ui', 'uiBack', 'countdown', 'ok', 'miss'];
  // wave-2 events: every event SFX has a sim event that fires it
  const wave2 = [
    { type: 'closeCall' }, { type: 'flawless' }, { type: 'flourish', grade: 'perfect' }, { type: 'teleport', flip: false },
    { type: 'rail', phase: 'on' }, { type: 'rail', phase: 'launch' }, { type: 'beatFlip', beat: 4, ab: 'A' }, { type: 'twin', on: true },
    { type: 'bossCall', objId: 1, beat: 4 }, { type: 'bossFire', first: true }, { type: 'boss', phase: 1, name: 'X' },
    { type: 'bossHit', n: 1, of: 8, defeated: false }, { type: 'bossHit', n: 8, of: 8, defeated: true },
    ...[1, 2, 3, 4].map((tier) => ({ type: 'streak', tier })),
  ].map((x) => ({ ...base, ...x }) as unknown as SimEvent);
  for (const ev of wave2) for (const c of sfxFor(ev, { practice: false })) fired.add(c.name);
  for (const n of EVENT_SFX_NAMES) assert.ok(fired.has(n), `event SFX ${n} never fires`);
  for (const n of ALL_SFX_NAMES) assert.ok(gameplay.includes(n) || shell.includes(n) || EVENT_SFX_NAMES.includes(n), `SFX ${n} is not wired`);
  assert.deepEqual(sfxFor({ ...base, type: 'judge', grade: 'ok', offsetMs: 0, cueId: 1, auto: true, combo: 1, multiplier: 1 }, { practice: false }), []);
  assert.ok(haptics.has('perfect') && haptics.has('death'));
  assert.deepEqual(layerTargets(4, true), { hype: 1, overdrive: 1 });
  assert.equal(layerTargets(1, false).hype, 0);
  assert.ok(layerTargets(3, false).hype > 0);
});

const result = (levelId: string, o: Partial<RunResults> = {}): RunResults => ({
  levelId, completed: false, practice: false, score: 1000, accuracy: 0.9, rank: null, maxCombo: 10,
  counts: { perfect: 5, great: 2, ok: 1, miss: 0, off: 0 }, shards: 0, progress: 0.5, meanOffsetMs: 0, totalCues: 10, ...o,
});

test('daily streak + per-day best, endless bests, no per-seed entries, generated entries pruned', () => {
  resetSaveCache();
  const s = getSave();
  const all = s.levels;
  const day = (offset: number) => { const d = new Date(); d.setDate(d.getDate() + offset); return dayKey(d); };
  recordRun(all, result(`daily-${day(-2)}`, { progress: 0.4 }));
  recordRun(all, result(`daily-${day(-1)}`, { completed: true, progress: 1, score: 5000, rank: 'A' }));
  recordRun(all, result(`daily-${day(0)}`, { progress: 0.3 }));
  recordRun(all, result(`daily-${day(0)}`, { completed: true, progress: 1, score: 7000, rank: 'S' }));
  recordRun(all, result(`daily-${day(0)}`, { completed: true, progress: 1, score: 6000, rank: 'B' }));
  const d = s.profile.daily;
  assert.equal(d.streak, 3);
  assert.equal(d.bestStreak, 3);
  assert.equal(d.lastDay, day(0));
  assert.deepEqual(d.days[day(0)], { score: 7000, progress: 1, rank: 'S', attempts: 3 });
  // a gap resets the streak
  recordRun(all, result(`daily-${day(2)}`));
  assert.equal(s.profile.daily.streak, 1);
  assert.equal(s.profile.daily.bestStreak, 3);
  // endless: bests from score and beats; nothing stored per seed
  const before = Object.keys(s.levels).length;
  const f1 = recordRun(all, result('endless-11', { score: 4000, progress: 0 }), undefined, { beats: 300 });
  assert.equal(s.profile.endless.bestScore, 4000);
  assert.equal(s.profile.endless.bestBeats, 300);
  assert.ok(f1.newBestScore && f1.newBestProgress);
  const f2 = recordRun(all, result('endless-12', { score: 3000, progress: 0 }), undefined, { beats: 200 });
  assert.ok(!f2.newBestScore && !f2.newBestProgress);
  assert.equal(Object.keys(s.levels).length, before);
  assert.ok(!('endless-11' in s.levels) && !('endless-11' in s.profile.deaths));
  // old daily entries are pruned
  for (let i = 0; i < KEEP_DAILY_LEVELS + 10; i++) recordRun(all, result(`daily-2020-01-${String(1 + (i % 28)).padStart(2, '0')}${i >= 28 ? `x${i}` : ''}`));
  assert.ok(Object.keys(s.levels).filter((k) => k.startsWith('daily')).length <= KEEP_DAILY_LEVELS);
  resetSaveCache();
});
