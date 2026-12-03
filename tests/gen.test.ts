/**
 * Procedural generator (src/gen). GEN_SEEDS=n scales the big sweep down
 * (default 300 seeds x 3 tiers).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { generate, TIER_WINDOW_MS, type GenOptions } from '../src/gen/assemble';
import { canRemix, dailyLevel, dailySongs, dayNumber, remixLevel, MODIFIERS } from '../src/gen/index';
import { CHUNK_BEATS, ENDLESS_START, EndlessStream, endlessLevel, endlessSegment, migrateRun, audioChartFor } from '../src/gen/endless';
import { PHRASES } from '../src/gen/patterns/index';
import { proofContexts, proofLevel } from '../src/gen/proof';
import { cueBotCheck, secretLineCheck, windowCheck } from '../src/gen/verify';
import type { Tier } from '../src/gen/types';
import { LEVELS } from '../src/levels/index';
import type { Level, PlayMode } from '../src/sim/level';
import { Run } from '../src/sim/run';
import { cueInputs, playInputs, solve } from '../src/sim/solver';
import { SIM_HZ } from '../src/sim/constants';
import { timeAtBeat } from '../src/sim/timeline';
import { minSurvivalWindowMs, validateLevel } from '../src/sim/validate';
import { SONGS } from '../src/songs/index';

const SEEDS = Number(process.env.GEN_SEEDS ?? 300);
const TIERS: Tier[] = ['easy', 'normal', 'hard'];
const SONG_IDS = Object.keys(SONGS);
const gen = (seed: number, tier: Tier, extra: Partial<GenOptions> = {}) =>
  generate({ id: `t-${seed}`, name: 'T', song: SONGS[SONG_IDS[seed % SONG_IDS.length]], seed, tier, ...extra });
const strip = (l: Level) => JSON.stringify({ o: l.objects, c: l.cues, k: l.corridors, e: l.endBeat, s: l.startMode, d: l.difficulty });

// ------------------------------------------------------------------ library

test('pattern library: 60+ phrases with full metadata, every mode covered', () => {
  assert.ok(PHRASES.length >= 60, `${PHRASES.length} phrases`);
  const ids = new Set<string>();
  const byMode: Record<string, number> = {};
  for (const p of PHRASES) {
    assert.ok(!ids.has(p.id), `duplicate ${p.id}`);
    ids.add(p.id);
    assert.ok([2, 4, 8].includes(p.beats), `${p.id} beats ${p.beats}`);
    assert.ok(p.difficulty >= 1 && p.difficulty <= 10, `${p.id} difficulty ${p.difficulty}`);
    assert.equal(p.rhythm.length, p.beats * 2, `${p.id} rhythm is 8th-note cells`);
    assert.ok(Array.isArray(p.tags));
    byMode[p.mode] = (byMode[p.mode] ?? 0) + 1;
  }
  for (const m of ['runner', 'hop', 'flip', 'jet', 'zig']) assert.ok((byMode[m] ?? 0) >= 10, `${m}: ${byMode[m]}`);
  for (const tag of ['pads', 'rings', 'lasers', 'mini', 'dash', 'saws', 'moving']) {
    assert.ok(PHRASES.some((p) => p.tags.includes(tag as never)), `no phrase tagged ${tag}`);
  }
});

test('compositional proof (sample): phrases survive ±T in isolation', () => {
  // the full proof (all contexts, both tiers) is scripts/gen-proof.ts; here every phrase at two contexts
  let n = 0;
  for (const p of PHRASES) {
    const ctxs = proofContexts(p);
    for (const [k, tier] of [[0, 'normal'], [ctxs.length - 1, 'hard']] as const) {
      const c = ctxs[k];
      const L = proofLevel({ phrase: p, speed: c.speed, mini: c.mini, bpm: 136, variant: n % 4, tier });
      if (!L || L === 'skip') continue;
      n++;
      const r = cueBotCheck(L);
      assert.ok(r.ok, `${p.id} ${tier} ${c.speed} ${c.mini}: ${r.reason}`);
      assert.deepEqual(windowCheck(L, TIER_WINDOW_MS[tier], { stopAfter: 1 }), [], `${p.id} ${tier} ${c.speed} ${c.mini}`);
    }
  }
  assert.ok(n > 100, `${n} cases`);
});

// ------------------------------------------------------------------ determinism

test('determinism: same inputs give the same level', () => {
  for (const tier of TIERS) {
    assert.equal(strip(gen(11, tier).level), strip(gen(11, tier).level));
  }
  assert.notEqual(strip(gen(11, 'normal').level), strip(gen(12 + SONG_IDS.length, 'normal').level));
  assert.equal(strip(dailyLevel('2026-12-02').level), strip(dailyLevel('2026-12-02').level));
  assert.equal(strip(remixLevel('acid-rain', 5).level), strip(remixLevel('acid-rain', 5).level));
  const a = endlessSegment(9, 0), b = endlessSegment(9, 0);
  assert.deepEqual(a.state, b.state);
  assert.equal(strip(endlessLevel(9, [a])), strip(endlessLevel(9, [b])));
});

// ------------------------------------------------------------------ the big sweep

for (const tier of TIERS) {
  test(`${SEEDS} seeds (${tier}): validate, cue bot clears, solver clears, shards reachable`, () => {
    let distinctMin = Infinity, fallbacks = 0;
    for (let seed = 1; seed <= SEEDS; seed++) {
      const g = gen(seed, tier);
      const L = g.level;
      const tag = `seed ${seed} ${L.song.id} ${tier}`;
      assert.deepEqual(validateLevel(L, { playtest: false }).errors, [], tag);
      const run = playInputs(L, cueInputs(L));
      assert.equal(run.state.status, 'complete', `${tag}: cue bot ${run.state.status} at ${run.state.beat.toFixed(2)}`);
      assert.equal(run.state.counts.miss + run.state.counts.off, 0, `${tag}: miss/off`);
      assert.equal(run.state.shards, 0, `${tag}: main line collects a shard`);
      assert.ok(secretLineCheck(L), `${tag}: secret lines`);
      if (seed % 5 === 0) assert.equal(solve(L).ok, true, `${tag}: solver`);
      assert.ok(g.info.verified, `${tag}: not verified`);
      assert.equal(L.difficulty <= 3 ? 90 : 70, TIER_WINDOW_MS[tier], `${tag}: validator window tier`);
      distinctMin = Math.min(distinctMin, g.info.distinctPhrases);
      fallbacks += g.info.fallbacks;
    }
    // variety: every level uses many different phrases; rest-block fallbacks are rare
    assert.ok(distinctMin >= 10, `min distinct phrases ${distinctMin}`);
    assert.ok(fallbacks <= SEEDS * 0.15, `${fallbacks} fallback blocks`);
  });
}

// ------------------------------------------------------------------ survival windows

for (const tier of TIERS) {
  test(`survival windows (${tier}): every press survives ±${TIER_WINDOW_MS[tier]} ms`, () => {
    const n = Math.max(3, Math.min(36, Math.round(SEEDS / 8)));
    for (let seed = 1000; seed < 1000 + n; seed++) {
      const L = gen(seed, tier).level;
      assert.deepEqual(windowCheck(L, TIER_WINDOW_MS[tier]), [], `seed ${seed} ${L.song.id}`);
    }
  });
}

test('survival windows: the validator\'s own 5 ms scan agrees (sample)', () => {
  for (const [seed, tier] of [[3, 'easy'], [4, 'normal'], [5, 'hard'], [8, 'hard']] as const) {
    const L = gen(seed, tier).level;
    const rep = validateLevel(L);
    assert.deepEqual(rep.errors, []);
    assert.deepEqual(rep.warnings, [], `seed ${seed} ${tier}: ±${minSurvivalWindowMs(L)} ms`);
  }
});

// ------------------------------------------------------------------ musical rules

test('mode/speed changes only on 4-bar lines, speed changes at section starts, shards off the main line', () => {
  for (let seed = 1; seed <= 20; seed++) {
    const g = gen(seed, TIERS[seed % 3]);
    const L = g.level;
    const sectionStarts = new Set(L.song.sections.map((s) => s.startBar * L.song.beatsPerBar));
    for (const o of L.objects) {
      if (o.kind !== 'portal') continue;
      assert.equal(o.beat % 16, 0, `portal at ${o.beat}`);
      if (o.portal.type === 'speed') assert.ok(sectionStarts.has(o.beat), `speed change at ${o.beat} is not a section start`);
    }
    assert.equal(L.objects.filter((o) => o.kind === 'shard').length, 3);
    // novelty: a phrase never returns within 16 bars except as a marked variation (A-A' or varied form)
    const seen = new Map<string, number>();
    for (const bf of g.fills) {
      for (const sl of bf.slots) {
        const id = sl.phrase.id;
        if (sl.repeat || sl.phrase.tags.includes('breather') || id === 'run-rest') { seen.set(id, sl.b0); continue; }
        const last = seen.get(id);
        if (last !== undefined) assert.ok(sl.b0 - last >= 64, `${id} repeated after ${sl.b0 - last} beats (seed ${seed})`);
        seen.set(id, sl.b0);
      }
    }
  }
});

// ------------------------------------------------------------------ daily

test('daily: 60-75 s, medium, labelled modifier; a week uses all five modes and 7 different modifiers', () => {
  const modes = new Set<PlayMode>();
  const mods = new Set<string>();
  const monday = dayNumber('2026-11-30');
  for (let d = 0; d < 7; d++) {
    const date = new Date((monday + d) * 86400000).toISOString().slice(0, 10);
    const e = dailyLevel(date);
    const L = e.level;
    const sec = timeAtBeat(L.timeline, L.endBeat);
    assert.ok(sec >= 60 && sec <= 75.5, `${date}: ${sec.toFixed(1)} s`);
    assert.equal(e.difficultyLabel, 'NORMAL');
    assert.ok(MODIFIERS.some((m) => m.label === (e.modifierLabel || 'CLASSIC')));
    assert.deepEqual(validateLevel(L, { playtest: false }).errors, [], date);
    assert.ok(cueBotCheck(L).ok, date);
    assert.ok(secretLineCheck(L), date);
    assert.equal(e.build(), L);
    for (const m of e.modes ?? []) modes.add(m as PlayMode);
    mods.add(e.modifierLabel);
  }
  assert.equal(modes.size, 5, [...modes].join(','));
  assert.equal(mods.size, 7);
});

test('remix: every remixable hand-made level remixes into a valid level; boss/secret songs are not remixable', () => {
  assert.equal(canRemix('final-frequency'), false);
  assert.equal(canRemix('afterhours'), false);
  assert.ok(dailySongs().every((s) => s.id !== 'final-frequency' && s.id !== 'afterhours' && s.id !== 'endless-grid'));
  for (const l of LEVELS.filter((x) => canRemix(x.id))) {
    const e = remixLevel(l.id, 1);
    assert.deepEqual(validateLevel(e.level, { playtest: false }).errors, [], l.id);
    assert.ok(cueBotCheck(e.level).ok, l.id);
    assert.equal(e.songId, l.songId);
  }
});

// ------------------------------------------------------------------ endless

test('endless: 50 chunks chain into one valid level the cue bot clears', () => {
  const s = new EndlessStream(77, 1);
  s.ensure(49 * CHUNK_BEATS);
  assert.equal(s.chunks.length, 50);
  const modes = new Set<string>();
  for (const c of s.chunks) {
    assert.ok(c.verified, `chunk ${c.index}`);
    assert.equal(c.start, c.index * CHUNK_BEATS);
    for (const bf of c.fills) modes.add(bf.spec.mode);
    if (c.index) assert.equal(c.fills[0].spec.modePortal, c.fills[0].spec.mode !== s.chunks[c.index - 1].state.mode);
  }
  assert.equal(modes.size, 5);
  // difficulty rises: later chunks run faster on average
  const avg = (cs: typeof s.chunks) => cs.flatMap((c) => c.fills.map((f) => f.spec.speed)).reduce((a, b) => a + b, 0) / (cs.length * 4);
  assert.ok(avg(s.chunks.slice(40)) > avg(s.chunks.slice(0, 5)));
  const L = s.level;
  assert.deepEqual(validateLevel(L, { playtest: false }).errors, []);
  const run = playInputs(L, cueInputs(L));
  assert.equal(run.state.status, 'complete', `died at ${run.state.beat}`);
  assert.equal(run.state.counts.miss + run.state.counts.off, 0);
  assert.ok(secretLineCheck(L));
  assert.equal(audioChartFor(L).lengthBars, 32);
  assert.equal((audioChartFor(L).parts as { loop?: boolean }).loop, true);
});

test('endless: chunks are a pure function of (seed, index, state)', () => {
  let st = ENDLESS_START;
  const chunks = [];
  for (let i = 0; i < 4; i++) { const c = endlessSegment(5, i, st); chunks.push(c); st = c.state; }
  const again = endlessSegment(5, 3, chunks[2].state);
  assert.equal(strip(endlessLevel(5, [...chunks.slice(0, 3), again])), strip(endlessLevel(5, chunks)));
  assert.throws(() => endlessSegment(5, 2, ENDLESS_START));
});

test('endless: a run migrates onto the grown level mid-play and still clears perfectly', () => {
  const s = new EndlessStream(3, 2);
  const L1 = s.level;
  const inputs = cueInputs(L1);
  let run = new Run(L1, { record: false });
  for (const e of inputs) run.input(e.down, e.t);
  const tCut = timeAtBeat(L1.timeline, 1.5 * CHUNK_BEATS + 0.25);
  while (run.state.t < tCut) { run.stepN(SIM_HZ / 4); run.drainEvents(); }
  assert.equal(run.state.status, 'running');
  assert.ok(s.ensure(run.state.beat, CHUNK_BEATS));
  const L2 = s.level;
  assert.ok(L2.endBeat > L1.endBeat);
  run = migrateRun(run, L2, { record: false });
  // inputs for the new part (the old ones are still pending in the run)
  for (const e of cueInputs(L2)) if (e.t > timeAtBeat(L1.timeline, L1.endBeat) - 1e-9) run.input(e.down, e.t);
  const end = timeAtBeat(L2.timeline, L2.endBeat) + 0.5;
  while (run.state.status === 'running' && run.state.t < end) { run.stepN(SIM_HZ); run.drainEvents(); }
  assert.equal(run.state.status, 'complete', `died at ${run.state.beat.toFixed(2)}`);
  assert.equal(run.state.counts.miss + run.state.counts.off, 0);
  assert.equal(run.state.counts.perfect, playInputs(L2, cueInputs(L2)).state.counts.perfect);
});

// ------------------------------------------------------------------ budget

test('time budget: median generation well under 300 ms (mid phone), ~100 ms desktop', () => {
  const ms: number[] = [];
  for (let seed = 500; seed < 530; seed++) ms.push(gen(seed, TIERS[seed % 3]).info.ms);
  ms.sort((a, b) => a - b);
  const med = ms[ms.length >> 1];
  const p90 = ms[Math.floor(ms.length * 0.9)];
  console.log(`generation ms: median ${med.toFixed(0)}, p90 ${p90.toFixed(0)}, max ${ms[ms.length - 1].toFixed(0)}`);
  assert.ok(med < 150, `median ${med.toFixed(0)} ms`);
  assert.ok(p90 < 300, `p90 ${p90.toFixed(0)} ms`);
  const t0 = performance.now();
  let st = ENDLESS_START;
  for (let i = 0; i < 8; i++) st = endlessSegment(1, i, st).state;
  const per = (performance.now() - t0) / 8;
  console.log(`endless chunk ms: ${per.toFixed(0)} avg`);
  assert.ok(per < 100, `endless chunk ${per.toFixed(0)} ms`);
});
