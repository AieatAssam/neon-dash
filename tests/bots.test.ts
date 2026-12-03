import test from 'node:test';
import assert from 'node:assert/strict';
import { LEVELS } from '../src/levels/index';
import { cueInputs } from '../src/sim/solver';
import { buildPlan } from '../src/bots/plan';
import { HUMAN, HumanDraws, LAPSE_MISS, TIERS, ZERO_PARAMS, TIER_PARAMS, drawRt, fatigueLevel, realizeAttempt, type Tier } from '../src/bots/human';
import { REST_BEATS, type PlanEdge } from '../src/bots/plan';
import { evaluateExact, evaluateHuman, evaluateSurrogate, idealInputs, levelContext, newOutcome, runTier } from '../src/bots/session';
import { mulberry32 } from '../src/sim/rng';

const seedFor = (i: number) => 1000 + i * 7919;

for (const entry of LEVELS) {
  const level = entry.build();
  const ctx = levelContext(level);

  test(`${entry.id}: plan matches the metronome bot (same edges, same times)`, () => {
    const ref = cueInputs(level);
    assert.equal(ctx.plan.length, ref.length);
    ctx.plan.forEach((e, i) => {
      assert.equal(e.down, ref[i].down, `edge ${i} direction`);
      assert.ok(Math.abs(e.t - ref[i].t) < 1e-12, `edge ${i} time ${e.t} vs ${ref[i].t}`);
    });
    assert.deepEqual(buildPlan(level).map((e) => e.t), ctx.plan.map((e) => e.t));
  });

  test(`${entry.id}: survival windows contain zero error (the ideal plan survives)`, () => {
    assert.deepEqual(ctx.survival.brokenZero, []);
    ctx.survival.edges.forEach((s, i) => {
      assert.ok(s.early <= 0 && s.late >= 0, `edge ${i}: [${s.early}, ${s.late}]`);
    });
  });

  test(`${entry.id}: zero-noise bot clears on attempt 1 with all PERFECT`, () => {
    const draws = new HumanDraws(ZERO_PARAMS, 1, ctx.plan.length);
    draws.draw(ctx.plan, new Uint16Array(level.cues.length));
    const inputs: { down: boolean; t: number }[] = [];
    realizeAttempt(ctx.plan, draws, inputs);
    assert.deepEqual(inputs, idealInputs(ctx.plan));
    const exact = newOutcome();
    evaluateExact(ctx, inputs, exact, null);
    assert.equal(exact.cleared, true, `died at beat ${exact.beat} (${exact.cause} ${exact.objId})`);
    const judged = ctx.plan.filter((e) => e.kind !== 'tap').length;
    assert.equal(exact.counts.perfect, judged);
    assert.equal(exact.counts.miss + exact.counts.ok + exact.counts.great + exact.counts.off, 0);
    const sur = newOutcome();
    evaluateSurrogate(ctx, draws, sur, null);
    assert.equal(sur.cleared, true);
    assert.equal(sur.counts.perfect, judged);
  });

  test(`${entry.id}: closed-loop engine: zero noise clears all PERFECT; steering off equals the open-loop replay`, () => {
    const zero = new HumanDraws(ZERO_PARAMS, 1, ctx.plan.length);
    zero.draw(ctx.plan, new Uint16Array(level.cues.length));
    const o = newOutcome();
    evaluateHuman(ctx, zero, o, null, mulberry32(1), true);
    assert.equal(o.cleared, true, `died at beat ${o.beat}`);
    const judged = ctx.plan.filter((e) => e.kind !== 'tap').length;
    assert.equal(o.counts.perfect, judged, 'steering must not move edges that are already on the path');
    const draws = new HumanDraws(TIER_PARAMS.casual, 11, ctx.plan.length);
    const reached = new Uint16Array(level.cues.length).fill(3);
    for (let a = 0; a < 5; a++) {
      draws.draw(ctx.plan, reached);
      const inputs: { down: boolean; t: number }[] = [];
      realizeAttempt(ctx.plan, draws, inputs);
      const ref = newOutcome();
      evaluateExact(ctx, inputs, ref, null);
      const open = newOutcome();
      evaluateHuman(ctx, draws, open, null, mulberry32(2), false);
      assert.equal(open.cleared, ref.cleared);
      assert.equal(open.beat, ref.beat);
      assert.deepEqual(open.counts, ref.counts);
    }
  });

  test(`${entry.id}: generated inputs are legal (ordered, alternating, presses >= 60 ms apart)`, () => {
    const inputs: { down: boolean; t: number }[] = [];
    for (const tier of TIERS) {
      const draws = new HumanDraws(TIER_PARAMS[tier], seedFor(TIERS.indexOf(tier)), ctx.plan.length);
      const reached = new Uint16Array(level.cues.length);
      for (let a = 0; a < 25; a++) {
        draws.draw(ctx.plan, reached);
        realizeAttempt(ctx.plan, draws, inputs);
        let held = false;
        let lastDown = -Infinity;
        let last = -Infinity;
        for (const e of inputs) {
          assert.ok(e.t >= last, `order ${e.t} < ${last}`);
          last = e.t;
          if (e.down) {
            assert.equal(held, false, `press while held at ${e.t}`);
            assert.ok(e.t - lastDown >= HUMAN.minPressGapSec - 1e-9, `presses ${(e.t - lastDown) * 1000} ms apart`);
            lastDown = e.t;
            held = true;
          } else {
            assert.equal(held, true, `release while up at ${e.t}`);
            held = false;
          }
        }
        for (let i = 0; i < ctx.plan.length; i++) reached[ctx.plan[i].cueId] = Math.min(65535, reached[ctx.plan[i].cueId] + 1);
      }
    }
  });
}

test('lapse-missed presses drop their tap and their hold release', () => {
  const level = LEVELS[0].build();
  const ctx = levelContext(level);
  const draws = new HumanDraws({ ...TIER_PARAMS.novice, lapse: 1 }, 5, ctx.plan.length);
  draws.draw(ctx.plan, new Uint16Array(level.cues.length));
  const inputs: { down: boolean; t: number }[] = [];
  realizeAttempt(ctx.plan, draws, inputs);
  const misses = ctx.plan.filter((e, i) => e.kind === 'press' && draws.lapse[i] === LAPSE_MISS).length;
  const downs = inputs.filter((e) => e.down).length;
  assert.equal(downs, ctx.plan.filter((e) => e.kind === 'press').length - misses);
});

test('timing errors come in runs (AR(1) drift makes neighbours correlated)', () => {
  const level = LEVELS[0].build();
  const ctx = levelContext(level);
  const draws = new HumanDraws(TIER_PARAMS.casual, 9, ctx.plan.length);
  const reached = new Uint16Array(level.cues.length).fill(20);
  const xs: number[] = [];
  for (let a = 0; a < 40; a++) {
    draws.draw(ctx.plan, reached);
    for (let i = 0; i < ctx.plan.length; i++) if (ctx.plan[i].kind === 'press') xs.push(draws.err[i]);
  }
  const mean = xs.reduce((s, v) => s + v, 0) / xs.length;
  let num = 0;
  let den = 0;
  for (let i = 0; i < xs.length; i++) {
    den += (xs[i] - mean) ** 2;
    if (i > 0) num += (xs[i] - mean) * (xs[i - 1] - mean);
  }
  assert.ok(num / den > 0.2, `lag-1 autocorrelation ${(num / den).toFixed(2)}`);
});

test('higher skill tiers never have a worse median than lower tiers', () => {
  const level = LEVELS[0].build();
  const med: Record<Tier, number> = { novice: 0, casual: 0, skilled: 0, expert: 0 };
  for (const tier of TIERS) {
    med[tier] = runTier(level, tier, { players: 120, attempts: 100, seed: 3, validate: 0, exact: false }).attemptsToClear.median;
  }
  assert.ok(med.novice >= med.casual, `novice ${med.novice} < casual ${med.casual}`);
  assert.ok(med.casual >= med.skilled, `casual ${med.casual} < skilled ${med.skilled}`);
  assert.ok(med.skilled >= med.expert, `skilled ${med.skilled} < expert ${med.expert}`);
});

test('same seed gives an identical report; a different seed changes it', () => {
  const level = LEVELS[0].build();
  const run = (seed: number) => {
    const r = runTier(level, 'casual', { players: 30, attempts: 40, seed, validate: 10, exact: false });
    const { wallMs: _w, ...rest } = r;
    return JSON.stringify(rest);
  };
  assert.equal(run(4), run(4));
  assert.notEqual(run(4), run(5));
});

test('surrogate agrees with the full sim on most sampled attempts', () => {
  const level = LEVELS[0].build();
  const r = runTier(level, 'casual', { players: 40, attempts: 30, seed: 2, validate: 60, exact: false });
  assert.ok(r.validation && r.validation.n === 60);
  assert.ok(r.validation!.clearAgree / r.validation!.n >= 0.85, `clear agreement ${r.validation!.clearAgree}/${r.validation!.n}`);
});

test('learning: cues reached before get fewer lapses (more prior reaches, fewer lapses)', () => {
  const level = LEVELS[0].build();
  const ctx = levelContext(level);
  const count = (k: number) => {
    let lapses = 0;
    const draws = new HumanDraws(TIER_PARAMS.novice, 77, ctx.plan.length);
    const reached = new Uint16Array(level.cues.length).fill(k);
    for (let a = 0; a < 200; a++) {
      draws.draw(ctx.plan, reached);
      for (let i = 0; i < ctx.plan.length; i++) if (draws.lapse[i] !== 0) lapses++;
    }
    return lapses;
  };
  assert.ok(count(0) > count(10), `first sight ${count(0)} vs memorised ${count(10)}`);
});

test('rage quit fires when the streak limit is low, and outcomes partition into clear / quit / never', () => {
  const level = LEVELS[0].build();
  const r = runTier(level, 'novice', { players: 60, attempts: 60, seed: 6, validate: 0, exact: false }, { ...TIER_PARAMS.novice, lapse: 0.3, rageK: 2 }, 'stress');
  assert.ok(r.quitPct > 0, 'expected some quits');
  assert.ok(Math.abs(r.clearedPct + r.quitPct + r.neverClearPct - 100) < 1e-9);
});

test('closed-loop steering: floating modes are steered, and it lowers deaths there', () => {
  const entry = LEVELS.find((e) => e.id === 'acid-rain')!;
  const level = entry.build();
  const ctx = levelContext(level);
  assert.ok(ctx.control.steered > 40, `steered edges ${ctx.control.steered}`);
  // runner jumps are never steered
  ctx.plan.forEach((e, i) => { if (e.action === 'jump') assert.equal(ctx.control.sens[i], 0, `jump edge ${i} beat ${e.beat}`); });
  const reached = new Uint16Array(level.cues.length).fill(10);
  const learnK = new Float32Array(level.cues.length).fill(3);
  const deathsIn = (steer: boolean) => {
    const draws = new HumanDraws({ ...TIER_PARAMS.casual, lapse: 0 }, 21, ctx.plan.length);
    const perceive = mulberry32(5);
    let beatSum = 0;
    for (let a = 0; a < 60; a++) {
      draws.draw(ctx.plan, reached, learnK);
      const o = newOutcome();
      evaluateHuman(ctx, draws, o, null, perceive, steer);
      beatSum += o.beat;
    }
    return beatSum / 60;
  };
  const open = deathsIn(false);
  const closed = deathsIn(true);
  assert.ok(closed > open, `mean progress (beats): closed ${closed.toFixed(1)} vs open ${open.toFixed(1)}`);
});

test('reactive RT is ex-Gaussian with the tier median and a right tail', () => {
  for (const tier of TIERS) {
    const rng = mulberry32(13);
    const xs = Array.from({ length: 4000 }, () => drawRt(rng, TIER_PARAMS[tier].rtMs)).sort((a, b) => a - b);
    const med = xs[2000];
    const mean = xs.reduce((s, v) => s + v, 0) / xs.length;
    assert.ok(Math.abs(med - TIER_PARAMS[tier].rtMs) < 15, `${tier} median ${med}`);
    assert.ok(mean > med, `${tier}: mean ${mean} should exceed median ${med} (right tail)`);
  }
});

test('learning: failure credit shrinks the timing spread more than exposure alone', () => {
  const level = LEVELS[0].build();
  const ctx = levelContext(level);
  const spread = (k: number) => {
    const draws = new HumanDraws({ ...TIER_PARAMS.casual, lapse: 0 }, 31, ctx.plan.length);
    const reached = new Uint16Array(level.cues.length).fill(5);
    const learnK = new Float32Array(level.cues.length).fill(k);
    const xs: number[] = [];
    for (let a = 0; a < 200; a++) {
      draws.draw(ctx.plan, reached, learnK);
      ctx.plan.forEach((e, i) => { if (e.kind === 'press') xs.push(draws.err[i]); });
    }
    const m = xs.reduce((s, v) => s + v, 0) / xs.length;
    return Math.sqrt(xs.reduce((s, v) => s + (v - m) ** 2, 0) / xs.length);
  };
  // 5 passes = k 1 (exposure), 5 failures = k 5
  assert.ok(spread(5 * HUMAN.learnFail) < spread(5 * HUMAN.learnPass) * 0.85);
});

test('tier names cover the four model tiers (weakest to strongest)', () => {
  assert.deepEqual([...TIERS], ['novice', 'casual', 'skilled', 'expert']);
});

/** A synthetic plan of n evenly spaced judged presses (no taps), for unit tests of the draw model. */
function syntheticPlan(n: number, beatOf: (i: number) => number, spb = 0.5): PlanEdge[] {
  return Array.from({ length: n }, (_, i) => {
    const beat = beatOf(i);
    return {
      i, down: true, t: beat * spb, kind: 'press' as const, cueId: i, beat, action: 'jump' as const, optional: false, hold: false,
      pressI: -1, tapI: -1, gapMs: 1000, cueGapMs: 1000, surprise: 1,
      offGrid: Math.abs(beat * 2 - Math.round(beat * 2)) > 1e-6, chain: 1,
    };
  });
}

function meanSd(xs: number[]): { mean: number; sd: number } {
  const mean = xs.reduce((s, v) => s + v, 0) / xs.length;
  return { mean, sd: Math.sqrt(xs.reduce((s, v) => s + (v - mean) ** 2, 0) / xs.length) };
}

test('first sight: syncopated cues are timed by eye; on-grid cues are partly anticipated from the pulse', () => {
  const n = 4000;
  const onGrid = syntheticPlan(n, (i) => i * 2);
  const offGrid = syntheticPlan(n, (i) => i * 2 + 0.25);
  const firstSight = new Uint16Array(n);
  const errs = (plan: PlanEdge[], params = TIER_PARAMS.skilled) => {
    const d = new HumanDraws({ ...params, lapse: 0 }, 3, n);
    d.draw(plan, firstSight);
    return Array.from(d.err);
  };
  const near = (xs: number[]) => xs.filter((x) => Math.abs(x) < 20).length / xs.length;
  const on = errs(onGrid);
  const off = errs(offGrid);
  // off the grid every cue is reaction-time driven: wider, and fewer near the beat
  assert.ok(meanSd(off).sd > meanSd(on).sd, `off-grid SD ${meanSd(off).sd.toFixed(1)} vs on-grid ${meanSd(on).sd.toFixed(1)}`);
  assert.ok(near(on) > near(off) + 0.05, `near the beat: on-grid ${near(on).toFixed(2)} vs off-grid ${near(off).toFixed(2)}`);
  // with the share timed by eye set to 0, on-grid first sight is centred on the beat at 1.5x the tier SD
  const saved = HUMAN.firstSightByEye;
  (HUMAN as { firstSightByEye: number }).firstSightByEye = 0;
  try {
    const pure = meanSd(errs(onGrid));
    assert.ok(Math.abs(pure.mean) < 5, `anticipated first-sight mean ${pure.mean.toFixed(1)}`);
    assert.ok(Math.abs(pure.sd - TIER_PARAMS.skilled.sd * HUMAN.firstSightSd) < 4, `anticipated first-sight SD ${pure.sd.toFixed(1)}`);
  } finally {
    (HUMAN as { firstSightByEye: number }).firstSightByEye = saved;
  }
  // an expert reads first-sight cues more precisely than a casual player
  assert.ok(meanSd(errs(onGrid, TIER_PARAMS.expert)).sd < meanSd(errs(onGrid, TIER_PARAMS.casual)).sd);
  // learned: back to the tier's anticipatory (early) mean
  const learned = new Uint16Array(n).fill(5);
  const d = new HumanDraws({ ...TIER_PARAMS.skilled, lapse: 0 }, 3, n);
  d.draw(onGrid, learned);
  assert.ok(meanSd(Array.from(d.err)).mean < -15, 'learned cues are anticipated early');
});

test('fatigue: long unbroken chains widen the timing spread and raise lapses; a rest resets the chain', () => {
  assert.equal(fatigueLevel(1), 0);
  assert.equal(fatigueLevel(HUMAN.fatigueStart), 0);
  assert.equal(fatigueLevel(HUMAN.fatigueStart + HUMAN.fatigueRamp), 1);
  const n = 4000;
  const plan = syntheticPlan(n, (i) => i * 2);
  const tired = plan.map((e) => ({ ...e, chain: 200 }));
  const reached = new Uint16Array(n).fill(3);
  const stats = (pl: PlanEdge[], fatigue = true) => {
    const d = new HumanDraws({ ...TIER_PARAMS.casual, lapse: 0.05, fatigue }, 8, n);
    d.draw(pl, reached);
    const xs: number[] = [];
    let lapses = 0;
    pl.forEach((_, i) => { if (d.lapse[i]) lapses++; else xs.push(d.err[i]); });
    return { sd: meanSd(xs).sd, lapses };
  };
  const fresh = stats(plan);
  const worn = stats(tired);
  assert.ok(worn.sd > fresh.sd * 1.15, `SD fresh ${fresh.sd.toFixed(1)} vs tired ${worn.sd.toFixed(1)}`);
  assert.ok(worn.lapses > fresh.lapses * 1.5, `lapses fresh ${fresh.lapses} vs tired ${worn.lapses}`);
  const off = stats(tired, false);
  assert.ok(Math.abs(off.sd - fresh.sd) < 1e-9 && off.lapses === fresh.lapses, 'fatigue: false turns the term off');
  // plan annotation: a gap of REST_BEATS between judged edges starts a new chain
  for (const entry of LEVELS) {
    const judged = levelContext(entry.build()).plan.filter((e) => e.kind !== 'tap');
    for (let i = 1; i < judged.length; i++) {
      const gap = judged[i].beat - judged[i - 1].beat;
      assert.equal(judged[i].chain, gap >= REST_BEATS ? 1 : judged[i - 1].chain + 1, `${entry.id} edge at beat ${judged[i].beat}`);
    }
  }
});
