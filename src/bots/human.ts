/**
 * Human model. Hypotheses, not measurements: every constant here is a starting
 * point for tuning against real players, and the report says so.
 *
 * A player knows the ideal plan but executes it with:
 *  - anticipatory timing error per edge: Normal(mu, sd) ms, with an AR(1) drift
 *    (rho 0.6) so errors come in runs; press mean is negative (early taps);
 *  - tempo: SD grows when the gap to the previous judged edge is under 250 ms;
 *  - surprise: SD grows for the first press cues after a mode/speed/gravity change;
 *  - lapses: per-cue chance of a missed cue or a late reaction (the tier's
 *    reactive RT, ex-Gaussian: long right tail);
 *  - first sight (no earlier attempt reached the cue): 1.5x SD and 1.5x lapses,
 *    and no learned early bias. A syncopated cue (off the eighth-note grid) is
 *    timed by eye: error = RT - visibility lead (tier RT, ex-Gaussian, lead
 *    220 ms). A cue on the grid is timed by eye half of the time (the player is
 *    still reading what the obstacle needs) and otherwise anticipated from the
 *    pulse (error centred on the beat);
 *  - syncopation: off-grid cues keep a 1.15x SD after learning;
 *  - fatigue: in a long unbroken chain of judged edges (no rest of 2+ beats),
 *    SD grows up to 1.25x and lapses up to 2x (from the 16th to the 64th edge);
 *  - learning (research 03, 5.3): L = min(1 - 0.7^k, 0.8) with
 *    k = prior failures at the cue + 0.2 x prior passes (exposure). SD shrinks by
 *    0.5 L, lapses by 0.8 L, the press mean moves 0.3 L earlier;
 *  - hold modes (jet, zig): noisier releases, and occasional over- or under-holds;
 *    the closed-loop correction by eye lives in control.ts / session.ts;
 *  - hard floor: two presses are never closer than 60 ms (a later press is pushed).
 */
import { gaussian, mulberry32 } from '../sim/rng';
import type { PlanEdge } from './plan';

export type Tier = 'novice' | 'casual' | 'skilled' | 'expert';
/** Tiers from weakest to strongest. */
export const TIERS: readonly Tier[] = ['novice', 'casual', 'skilled', 'expert'];

export interface TierParams {
  name: string;
  /** Anticipatory press mean, ms (negative = early). */
  mu: number;
  /** Anticipatory SD, ms. */
  sd: number;
  /** Per-cue lapse probability (first sight gets 1.5x). */
  lapse: number;
  /** Reactive RT median, ms (research 03, 5.2). Used for late lapses and first sight. */
  rtMs: number;
  /** Consecutive no-progress deaths at one spot before the player quits. */
  rageK: number;
  /** Perception noise of the height error when steering by eye, tiles (default CONTROL.perceptSd). */
  perceptSd?: number;
  /** Fatigue term (default on; false for the ablation). */
  fatigue?: boolean;
  /** Share of first-sight on-grid cues timed by eye (default HUMAN.firstSightByEye; ablations use 0 and 1). */
  firstSightByEye?: number;
}

/**
 * Mean, SD and RT follow research 03 (5.2). Lapse rates are a third of the
 * research starting values (0.5/2/6/15%): those come from note-reading rhythm
 * games, while here every obstacle is visible about 1.5 s ahead, and at the
 * research rates lapses alone would decide every median (see the ablations).
 */
export const TIER_PARAMS: Record<Tier, TierParams> = {
  expert: { name: 'expert', mu: -12, sd: 12, lapse: 0.002, rtMs: 205, rageK: 60 },
  skilled: { name: 'skilled', mu: -20, sd: 24, lapse: 0.007, rtMs: 220, rageK: 25 },
  casual: { name: 'casual', mu: -30, sd: 50, lapse: 0.02, rtMs: 245, rageK: 12 },
  novice: { name: 'novice', mu: -35, sd: 75, lapse: 0.04, rtMs: 280, rageK: 8 },
};

/** Test-only profile: no noise at all. Used to check the plan is beatable as written. */
export const ZERO_PARAMS: TierParams = { name: 'zero', mu: 0, sd: 0, lapse: 0, rtMs: 220, rageK: Infinity, perceptSd: 0 };

export const HUMAN = {
  /** AR(1) coefficient of the timing drift. */
  rho: 0.6,
  /** Gap below which tempo raises the SD, ms. */
  tempoGapMs: 250,
  /** Visibility lead of a first-sight timing judgement before its cue, ms. */
  visMs: 220,
  /** Ex-Gaussian RT: gaussian SD and exponential tail (tau), ms; median ~ tier rtMs. */
  rtSd: 25,
  rtTau: 45,
  /** RT clamp, ms. */
  rtMin: 140,
  rtMax: 600,
  /** First-sight SD multiplier. */
  firstSightSd: 1.5,
  /** Share of first-sight on-grid cues timed by eye (the rest are anticipated from the pulse). */
  firstSightByEye: 0.5,
  /** Learning: reduction L = min(1 - learnBase^k, learnCap). */
  learnBase: 0.7,
  learnCap: 0.8,
  /** Learning credit per prior failure at a cue and per prior pass (exposure). */
  learnFail: 1,
  learnPass: 0.2,
  /** Hold cues: release SD multiplier and over/under-hold probabilities. */
  holdSd: 1.3,
  overHoldP: 0.04,
  overHoldMs: [60, 180] as const,
  underHoldP: 0.03,
  underHoldMs: [40, 140] as const,
  /** Syncopated (off-grid) cue SD multiplier. */
  offGridSd: 1.15,
  /** Fatigue: chain length where it starts, length of the ramp, SD and lapse gain at full fatigue. */
  fatigueStart: 16,
  fatigueRamp: 48,
  fatigueSd: 0.25,
  fatigueLapse: 1.0,
  /** Hard floor between two presses, s. */
  minPressGapSec: 0.06,
  /** Shortest possible tap (press to release), s. */
  minTapSec: 0.03,
  /** Smallest error of a lapse-late (a late reaction is never quicker than this), ms. */
  lapseMinMs: 120,
};

export const LAPSE_NONE = 0;
export const LAPSE_MISS = 1;
export const LAPSE_LATE = 2;

/** Learning reduction after k attempts reached a cue. 0 for first sight. */
export function learningReduction(k: number): number {
  if (k <= 0) return 0;
  return Math.min(1 - Math.pow(HUMAN.learnBase, k), HUMAN.learnCap);
}

/**
 * Reactive RT draw (ms): ex-Gaussian with gaussian part N(rt - tau ln2, rtSd) and
 * an exponential tail tau, so the median is close to the tier's rtMs.
 */
export function drawRt(rng: () => number, rtMs: number): number {
  const g = rtMs - HUMAN.rtTau * Math.LN2 + HUMAN.rtSd * gaussian(rng);
  let u = rng();
  if (u <= 1e-12) u = 1e-12;
  const ex = -HUMAN.rtTau * Math.log(u);
  return Math.min(HUMAN.rtMax, Math.max(HUMAN.rtMin, g + ex));
}

/** SD multiplier from the gap to the previous edge: 1 above 250 ms, 1.5 at 100 ms or less. */
export function tempoMult(gapMs: number): number {
  const f = Math.min(1, Math.max(0, (HUMAN.tempoGapMs - gapMs) / 150));
  return 1 + 0.5 * f;
}

/** Fatigue level 0..1 after `chain` judged edges without a rest. */
export function fatigueLevel(chain: number): number {
  return Math.min(1, Math.max(0, (chain - HUMAN.fatigueStart) / HUMAN.fatigueRamp));
}

/**
 * Error draws for one attempt over a whole plan. Reused across attempts (no
 * per-attempt allocation). err[i] is ms relative to the ideal edge time; for a
 * late lapse it is the late reaction. lapse[i] is LAPSE_*.
 */
export class HumanDraws {
  readonly err: Float64Array;
  readonly lapse: Uint8Array;
  /** Over- (+) or under-hold (-) part of err[i], ms (0 when none). Steering treats it as an error, not as phase. */
  readonly glitch: Float64Array;
  private u = 0;
  private readonly rng: () => number;
  private readonly zero: boolean;
  private readonly fatigue: boolean;

  constructor(readonly tier: TierParams, seed: number, n: number) {
    this.err = new Float64Array(n);
    this.lapse = new Uint8Array(n);
    this.glitch = new Float64Array(n);
    this.rng = mulberry32(seed);
    this.zero = tier.sd === 0 && tier.mu === 0 && tier.lapse === 0;
    this.fatigue = tier.fatigue !== false;
  }

  /**
   * Draw one attempt. `reached[cueId]` is how many earlier attempts reached the
   * cue (0 = first sight). `learnK[cueId]` is the learning credit k (prior
   * failures there + 0.2 x prior passes); when omitted, k = 0.2 x reached.
   * The AR state carries over between attempts, so a player who is drifting
   * late stays late for a while.
   */
  draw(plan: readonly PlanEdge[], reached: ArrayLike<number>, learnK?: ArrayLike<number>): void {
    const { err, lapse, glitch } = this;
    glitch.fill(0);
    const p = this.tier;
    const rho = HUMAN.rho;
    const sq = Math.sqrt(1 - rho * rho);
    if (this.zero) {
      err.fill(0);
      lapse.fill(LAPSE_NONE);
      return;
    }
    for (let i = 0; i < plan.length; i++) {
      const e = plan[i];
      const seen = reached[e.cueId] ?? 0;
      const k = learnK ? (learnK[e.cueId] ?? 0) : HUMAN.learnPass * seen;
      const L = learningReduction(k);
      const first = seen === 0;
      this.u = rho * this.u + sq * gaussian(this.rng);
      const u = this.u;
      const fat = this.fatigue ? fatigueLevel(e.chain) : 0;
      const tempo = tempoMult(e.kind === 'tap' ? e.gapMs : e.cueGapMs) * e.surprise
        * (1 + HUMAN.fatigueSd * fat) * (e.offGrid ? HUMAN.offGridSd : 1);
      lapse[i] = LAPSE_NONE;
      err[i] = 0;
      if (e.kind === 'tap') {
        // tap releases: noise only, no lapses (they are not cues)
        err[i] = u * p.sd * tempo * (1 - 0.5 * L);
        continue;
      }
      // lapse chance for press and explicit release cues
      const lapseP = p.lapse * (first ? 1.5 : 1) * (1 - 0.8 * L) * (1 + HUMAN.fatigueLapse * fat);
      const r = this.rng();
      const lateOrMiss = r < lapseP;
      const kind = lateOrMiss ? (this.rng() < 0.5 ? LAPSE_MISS : LAPSE_LATE) : LAPSE_NONE;
      if (kind === LAPSE_MISS) {
        lapse[i] = LAPSE_MISS;
        continue;
      }
      if (kind === LAPSE_LATE) {
        lapse[i] = LAPSE_LATE;
        err[i] = Math.max(HUMAN.lapseMinMs, drawRt(this.rng, p.rtMs));
        continue;
      }
      if (e.kind === 'press') {
        if (first && (e.offGrid || this.rng() < (p.firstSightByEye ?? HUMAN.firstSightByEye))) {
          // never seen and syncopated (or still being read): timed by eye (reaction time minus the visibility lead)
          const rt = drawRt(this.rng, p.rtMs);
          err[i] = rt - HUMAN.visMs + u * p.sd * HUMAN.firstSightSd * tempo;
        } else if (first) {
          // on the pulse, never seen: anticipated from the beat, wider and without the learned early bias
          err[i] = u * p.sd * HUMAN.firstSightSd * tempo;
        } else {
          err[i] = p.mu * (1 + 0.3 * L) + u * p.sd * (1 - 0.5 * L) * tempo;
        }
      } else {
        // explicit hold release: noisier, with occasional over- and under-holds
        err[i] = u * p.sd * HUMAN.holdSd * (1 - 0.5 * L) * tempo;
        const ro = this.rng();
        const rOver = this.rng();
        const rUnder = this.rng();
        if (ro < HUMAN.overHoldP) glitch[i] = HUMAN.overHoldMs[0] + rOver * (HUMAN.overHoldMs[1] - HUMAN.overHoldMs[0]);
        else if (ro < HUMAN.overHoldP + HUMAN.underHoldP) glitch[i] = -(HUMAN.underHoldMs[0] + rUnder * (HUMAN.underHoldMs[1] - HUMAN.underHoldMs[0]));
        err[i] += glitch[i];
      }
    }
  }
}

/** A realized input edge, tagged with the plan edge it executes (-1: a release the player inserted). */
export interface TaggedEdge { down: boolean; t: number; i: number }

/**
 * Turn draws into the real input edges a player would produce, sorted by time.
 * Lapse-missed presses drop their tap and their hold release. Presses keep the
 * 60 ms floor; taps and releases stay at least 30 ms after their press.
 */
export function realizeAttempt(plan: readonly PlanEdge[], draws: HumanDraws, out: { down: boolean; t: number }[]): void {
  const tagged: TaggedEdge[] = [];
  realizeTagged(plan, draws, tagged);
  out.length = 0;
  for (const e of tagged) out.push({ down: e.down, t: e.t });
}

/** realizeAttempt, keeping the plan index of every edge (for the closed-loop engine). */
export function realizeTagged(plan: readonly PlanEdge[], draws: HumanDraws, out: TaggedEdge[]): void {
  out.length = 0;
  const n = plan.length;
  const pressT = new Float64Array(n).fill(NaN);
  let lastPress = -Infinity;
  for (let i = 0; i < n; i++) {
    const e = plan[i];
    const lap = draws.lapse[i];
    if (e.kind === 'press') {
      if (lap === LAPSE_MISS) continue;
      let t = e.t + draws.err[i] / 1000;
      if (t < lastPress + HUMAN.minPressGapSec) t = lastPress + HUMAN.minPressGapSec;
      lastPress = t;
      pressT[i] = t;
      out.push({ down: true, t, i });
    } else if (e.kind === 'tap') {
      const p = e.pressI;
      if (p < 0 || Number.isNaN(pressT[p])) continue;
      let t = pressT[p] + (e.t - plan[p].t) + draws.err[i] / 1000;
      if (t < pressT[p] + HUMAN.minTapSec) t = pressT[p] + HUMAN.minTapSec;
      out.push({ down: false, t, i });
    } else {
      if (lap === LAPSE_MISS) continue;
      const p = e.pressI;
      if (p >= 0 && Number.isNaN(pressT[p])) continue;
      let t = e.t + draws.err[i] / 1000;
      if (p >= 0 && t < pressT[p] + HUMAN.minTapSec) t = pressT[p] + HUMAN.minTapSec;
      out.push({ down: false, t, i });
    }
  }
  out.sort((a, b) => a.t - b.t);
  sanitize(out);
}

/**
 * A single button cannot be pressed while held or released while up. A release
 * that drifted past the next press is moved in front of it (the player let go
 * first). A press that would land inside a too-short hold is dropped. A stray
 * release is dropped. The result alternates down/up and is strictly ordered.
 */
function sanitize(out: TaggedEdge[]): void {
  const clean: TaggedEdge[] = [];
  let held = false;
  for (const ev of out) {
    if (ev.down) {
      if (held) {
        const last = clean[clean.length - 1];
        const rel = ev.t - HUMAN.minTapSec;
        if (rel < last.t + HUMAN.minTapSec) continue; // would be a re-press inside one tap: drop it
        clean.push({ down: false, t: rel, i: -1 });
        held = false;
      }
      clean.push(ev);
      held = true;
    } else {
      if (!held) continue;
      const last = clean[clean.length - 1];
      clean.push({ down: false, t: Math.max(ev.t, last.t + HUMAN.minTapSec), i: ev.i });
      held = false;
    }
  }
  out.length = 0;
  for (const ev of clean) out.push(ev);
}
