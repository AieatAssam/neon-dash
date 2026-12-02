import test from 'node:test';
import assert from 'node:assert/strict';
import { LEVELS } from '../src/levels/index';
import { cueInputs } from '../src/sim/solver';
import { buildPlan } from '../src/bots/plan';
import { HUMAN, HumanDraws, LAPSE_MISS, TIERS, ZERO_PARAMS, TIER_PARAMS, realizeAttempt, type Tier } from '../src/bots/human';
import { evaluateExact, evaluateSurrogate, idealInputs, levelContext, newOutcome, runTier } from '../src/bots/session';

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

test('tier names cover the four model tiers (weakest to strongest)', () => {
  assert.deepEqual([...TIERS], ['novice', 'casual', 'skilled', 'expert']);
});
