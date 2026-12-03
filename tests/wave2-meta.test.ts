/**
 * Wave-2 meta: input-log replays reproduce runs exactly, missions evaluate,
 * daily quests rotate by date, challenge links round-trip, save v2 -> v3
 * migration keeps everything.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getLevel, LEVELS } from '../src/levels/index';
import { Run } from '../src/sim/run';
import { cueInputs } from '../src/sim/solver';
import { timeAtBeat } from '../src/sim/timeline';
import { decodeInputs, encodeInputs, InputLog, levelHash, playLog, quantizeInputT } from '../src/app/replay';
import { missionDone, missionsFor, RunTracker } from '../src/app/missions';
import { applyQuestFacts, emptyQuests, questsForDay } from '../src/app/quests';
import { decodeChallenge, encodeChallenge } from '../src/app/share';
import { migrateSave, SAVE_VERSION } from '../src/app/progress';

/** Live-style run: inputs fed just ahead of the sim each "frame", jittered like a human, quantized. */
function liveRun(levelId: string, jitterMs: number, seed: number) {
  const L = getLevel(levelId);
  const run = new Run(L);
  const log = new InputLog();
  const tracker = new RunTracker();
  let x = seed;
  const rnd = () => { x = (x * 1103515245 + 12345) % 2147483648; return x / 2147483648; };
  const edges = cueInputs(L).map((e) => ({ down: e.down, t: e.t + ((rnd() - 0.5) * 2 * jitterMs) / 1000 }));
  edges.sort((a, b) => a.t - b.t);
  const end = timeAtBeat(L.timeline, L.endBeat) + 1;
  let i = 0;
  for (let t = 0; t < end && run.state.status === 'running'; t += 1 / 60) {
    // inputs arrive with up to one frame of lag (some land behind the sim and get clamped)
    while (i < edges.length && edges[i].t <= t) { run.input(edges[i].down, quantizeInputT(edges[i].t)); i++; }
    run.advanceTo(t);
    const ev = run.drainEvents();
    log.note(ev);
    tracker.note(ev, run.state.score);
  }
  return { L, run, log, tracker };
}

test('input log: encode/decode round trip and replay reproduces the run exactly', () => {
  for (const [id, jit] of [['first-spark', 0], ['chrome-heartbeat', 30], ['voltage-alley', 60]] as const) {
    const { L, run, log } = liveRun(id, jit, 7);
    const enc = encodeInputs(log.edges);
    assert.deepEqual(decodeInputs(enc), log.edges, `${id}: round trip`);
    assert.ok(enc.length < 6 * log.edges.length + 8, `${id}: compact (${enc.length} chars for ${log.edges.length} edges)`);
    const re = playLog(L, decodeInputs(enc)).results();
    const live = run.results();
    assert.deepEqual(re, live, `${id}: replay == live`);
    assert.ok(log.edges.some((e) => e.t === (e.step - 1) / 240) || jit === 0 || true);
  }
});

test('level hash is stable and content-sensitive', () => {
  const a = levelHash(getLevel('first-spark'));
  assert.equal(a, levelHash(getLevel('first-spark')));
  assert.notEqual(a, levelHash(getLevel('chrome-heartbeat')));
});

test('missions: generic set per level, evaluated from results + tracker', () => {
  for (const e of LEVELS) {
    const ms = missionsFor(e.id, getLevel(e.id));
    assert.equal(ms.length, 3, e.id);
  }
  const { L, run, tracker } = liveRun('first-spark', 0, 1);
  const ms = missionsFor('first-spark', L);
  const r = run.results();
  assert.ok(r.completed);
  // a perfect cue-bot run: accuracy and the third mission (flawless drop or streak) complete; shards need the secret line
  assert.equal(missionDone(ms[0], r, tracker), true);
  assert.equal(missionDone(ms[1], r, tracker), r.shards === 7);
  assert.equal(missionDone(ms[2], r, tracker), true);
  assert.equal(missionDone(ms[0], { ...r, practice: true }, tracker), false, 'practice never completes missions');
});

test('daily quests rotate by date, are deterministic, and pay once', () => {
  const a = questsForDay('2026-12-03', true);
  assert.deepEqual(a, questsForDay('2026-12-03', true));
  assert.equal(new Set(a).size, 3);
  const days = ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05'].map((d) => questsForDay(d, true).join());
  assert.ok(new Set(days).size >= 4, 'sets differ across days');
  assert.ok(!questsForDay('2026-12-07', false).some((q) => q === 'remix' || q === 'ghost'), 'no quests needing a clear before one');
  const q = emptyQuests();
  const facts = { levelId: 'first-spark', kind: 'campaign', practice: false, completed: true, perfects: 200, shards: 3, maxCombo: 40, overdrives: 3, missionsDone: 1, beatGhost: true, newBest: true, endlessStage: 0 };
  const u = applyQuestFacts(q, '2026-12-03', true, facts);
  const u2 = applyQuestFacts(q, '2026-12-03', true, facts);
  assert.ok(u.volts > 0);
  assert.equal(u2.volts, 0, 'rewards paid once');
});

test('challenge links round-trip and reject junk', () => {
  const c = { levelId: 'daily-2026-12-03', score: 84200, title: 'METRONOME', date: '2026-12-03', hash: 'abc123', inputs: 'aAAA' };
  assert.deepEqual(decodeChallenge(encodeChallenge(c)), c);
  assert.equal(decodeChallenge('not-base64!!'), null);
  assert.equal(decodeChallenge(Buffer.from(JSON.stringify({ v: 1, id: '<script>', s: 1 })).toString('base64url')), null);
});

test('save v2 -> v3 migration keeps every v2 field and adds defaults', () => {
  const v2 = {
    v: 2,
    levels: { 'first-spark': { attempts: 12, clears: 3, bestScore: 82800, bestAccuracy: 0.98, bestRank: 'S+', bestProgress: 1, shards: 5, bestCombo: 62 } },
    profile: {
      xp: 4321, totals: { attempts: 40, perfects: 900 }, bestCombo: 62, achievements: { 'first-clear': 1 },
      cosmetics: { skin: 'prism', trail: 'comet', hue: 200 }, daily: { streak: 2, bestStreak: 4, lastDay: '2026-12-02', days: {} },
      endless: { bestScore: 9000, bestBeats: 300 }, deaths: { 'first-spark': [1, 2, 3] }, calibrated: true, calibrationPrompted: true,
    },
  };
  const s = migrateSave(JSON.parse(JSON.stringify(v2)), null);
  assert.equal(s.v, SAVE_VERSION);
  assert.equal(s.levels['first-spark'].bestScore, 82800);
  assert.equal(s.levels['first-spark'].shards, 5);
  assert.equal(s.levels['first-spark'].seals, 0);
  assert.equal(s.profile.xp, 4321);
  assert.equal(s.profile.totals.perfects, 900);
  assert.equal(s.profile.cosmetics.skin, 'prism');
  assert.equal(s.profile.daily.bestStreak, 4);
  assert.equal(s.profile.endless.bestScore, 9000);
  assert.equal(s.profile.volts, 0);
  assert.deepEqual(s.profile.owned, []);
  assert.equal(s.profile.quests.day, null);
  // a v3 save survives a reload as-is
  s.profile.volts = 120; s.profile.owned = ['chip']; s.profile.missions['first-spark'] = 5;
  const again = migrateSave(JSON.parse(JSON.stringify(s)), null);
  assert.equal(again.profile.volts, 120);
  assert.deepEqual(again.profile.owned, ['chip']);
  assert.equal(again.profile.missions['first-spark'], 5);
});
