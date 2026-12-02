/**
 * Human model. Hypotheses, not measurements: every constant here is a starting
 * point for tuning against real players, and the report says so.
 *
 * A player knows the ideal plan but executes it with:
 *  - anticipatory timing error per edge: Normal(mu, sd) ms, with an AR(1) drift
 *    (rho 0.6) so errors come in runs; press mean is negative (early taps);
 *  - tempo: SD grows when the gap to the previous edge is under 250 ms;
 *  - surprise: SD grows for the first press cues after a mode/speed/gravity change;
 *  - lapses: per-cue chance of a missed cue or a late reaction (RT ~ 220 +/- 40 ms);
 *  - first sight (no earlier attempt reached the cue): reacts from visibility,
 *    reaction 200-280 ms, visibility 240 ms before the cue, larger SD and more lapses;
 *  - learning: each attempt that reaches a cue shrinks its SD and lapse rate
 *    (reduction L = min(1 - 0.7^k, 0.8), so the cap is a 0.8 reduction);
 *  - hold modes (jet, zig): noisier releases, and occasional over- or under-holds;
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
  /** Consecutive no-progress deaths at one spot before the player quits. */
  rageK: number;
}

export const TIER_PARAMS: Record<Tier, TierParams> = {
  expert: { name: 'expert', mu: -10, sd: 12, lapse: 0.002, rageK: 60 },
  skilled: { name: 'skilled', mu: -15, sd: 24, lapse: 0.007, rageK: 25 },
  casual: { name: 'casual', mu: -22, sd: 50, lapse: 0.02, rageK: 12 },
  novice: { name: 'novice', mu: -30, sd: 75, lapse: 0.04, rageK: 8 },
};

/** Test-only profile: no noise at all. Used to check the plan is beatable as written. */
export const ZERO_PARAMS: TierParams = { name: 'zero', mu: 0, sd: 0, lapse: 0, rageK: Infinity };

export const HUMAN = {
  /** AR(1) coefficient of the timing drift. */
  rho: 0.6,
  /** Gap below which tempo raises the SD, ms. */
  tempoGapMs: 250,
  /** Visibility lead of a first-sight obstacle before its cue, ms. */
  visMs: 240,
  /** Reaction time mean / SD / clamp, ms. */
  rtMean: 240,
  rtSd: 22,
  rtMin: 200,
  rtMax: 280,
  /** Late reaction after a lapse: mean / SD, ms. */
  lateRtMean: 220,
  lateRtSd: 40,
  /** First-sight SD multiplier. */
  firstSightSd: 1.5,
  /** Learning: reduction L = min(1 - learnBase^k, learnCap). */
  learnBase: 0.7,
  learnCap: 0.8,
  /** Hold cues: release SD multiplier and over/under-hold probabilities. */
  holdSd: 1.3,
  overHoldP: 0.04,
  overHoldMs: [60, 180] as const,
  underHoldP: 0.03,
  underHoldMs: [40, 140] as const,
  /** Hard floor between two presses, s. */
  minPressGapSec: 0.06,
  /** Shortest possible tap (press to release), s. */
  minTapSec: 0.03,
  /** Expected reaction on a lapse-late, drawn once per lapse. */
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

/** SD multiplier from the gap to the previous edge: 1 above 250 ms, 1.5 at 100 ms or less. */
export function tempoMult(gapMs: number): number {
  const f = Math.min(1, Math.max(0, (HUMAN.tempoGapMs - gapMs) / 150));
  return 1 + 0.5 * f;
}

/**
 * Error draws for one attempt over a whole plan. Reused across attempts (no
 * per-attempt allocation). err[i] is ms relative to the ideal edge time; for a
 * late lapse it is the late reaction. lapse[i] is LAPSE_*.
 */
export class HumanDraws {
  readonly err: Float64Array;
  readonly lapse: Uint8Array;
  private u = 0;
  private readonly rng: () => number;
  private readonly zero: boolean;

  constructor(readonly tier: TierParams, seed: number, n: number) {
    this.err = new Float64Array(n);
    this.lapse = new Uint8Array(n);
    this.rng = mulberry32(seed);
    this.zero = tier.sd === 0 && tier.mu === 0 && tier.lapse === 0;
  }

  /**
   * Draw one attempt. `reached[cueId]` is how many earlier attempts reached the
   * cue (0 = first sight). The AR state carries over between attempts, so a
   * player who is drifting late stays late for a while.
   */
  draw(plan: readonly PlanEdge[], reached: ArrayLike<number>): void {
    const { err, lapse } = this;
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
      const k = reached[e.cueId] ?? 0;
      const L = learningReduction(k);
      const first = k === 0;
      this.u = rho * this.u + sq * gaussian(this.rng);
      const u = this.u;
      const tempo = tempoMult(e.gapMs) * e.surprise;
      lapse[i] = LAPSE_NONE;
      err[i] = 0;
      if (e.kind === 'tap') {
        // tap releases: noise only, no lapses (they are not cues)
        err[i] = u * p.sd * tempo * (1 - 0.5 * L);
        continue;
      }
      // lapse chance for press and explicit release cues
      const lapseP = p.lapse * (first ? 1.5 : 1) * (1 - 0.8 * L);
      const r = this.rng();
      const lateOrMiss = r < lapseP;
      const kind = lateOrMiss ? (this.rng() < 0.5 ? LAPSE_MISS : LAPSE_LATE) : LAPSE_NONE;
      if (kind === LAPSE_MISS) {
        lapse[i] = LAPSE_MISS;
        continue;
      }
      if (kind === LAPSE_LATE) {
        lapse[i] = LAPSE_LATE;
        const rt = HUMAN.lateRtMean + HUMAN.lateRtSd * gaussian(this.rng);
        err[i] = Math.max(HUMAN.lapseMinMs, rt);
        continue;
      }
      if (e.kind === 'press') {
        if (first) {
          // reacts from visibility: reaction time minus the visibility lead, plus a larger SD
          const rt = Math.min(HUMAN.rtMax, Math.max(HUMAN.rtMin, HUMAN.rtMean + HUMAN.rtSd * gaussian(this.rng)));
          err[i] = rt - HUMAN.visMs + u * p.sd * HUMAN.firstSightSd * tempo;
        } else {
          err[i] = p.mu * (1 + 0.3 * L) + u * p.sd * (1 - 0.5 * L) * tempo;
        }
      } else {
        // explicit hold release: noisier, with occasional over- and under-holds
        err[i] = u * p.sd * HUMAN.holdSd * (1 - 0.5 * L) * tempo;
        const ro = this.rng();
        const rOver = this.rng();
        const rUnder = this.rng();
        if (ro < HUMAN.overHoldP) err[i] += HUMAN.overHoldMs[0] + rOver * (HUMAN.overHoldMs[1] - HUMAN.overHoldMs[0]);
        else if (ro < HUMAN.overHoldP + HUMAN.underHoldP) err[i] -= HUMAN.underHoldMs[0] + rUnder * (HUMAN.underHoldMs[1] - HUMAN.underHoldMs[0]);
      }
    }
  }
}

/**
 * Turn draws into the real input edges a player would produce, sorted by time.
 * Lapse-missed presses drop their tap and their hold release. Presses keep the
 * 60 ms floor; taps and releases stay at least 30 ms after their press.
 */
export function realizeAttempt(plan: readonly PlanEdge[], draws: HumanDraws, out: { down: boolean; t: number }[]): void {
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
      out.push({ down: true, t });
    } else if (e.kind === 'tap') {
      const p = e.pressI;
      if (p < 0 || Number.isNaN(pressT[p])) continue;
      let t = pressT[p] + (e.t - plan[p].t) + draws.err[i] / 1000;
      if (t < pressT[p] + HUMAN.minTapSec) t = pressT[p] + HUMAN.minTapSec;
      out.push({ down: false, t });
    } else {
      if (lap === LAPSE_MISS) continue;
      const p = e.pressI;
      if (p >= 0 && Number.isNaN(pressT[p])) continue;
      let t = e.t + draws.err[i] / 1000;
      if (p >= 0 && t < pressT[p] + HUMAN.minTapSec) t = pressT[p] + HUMAN.minTapSec;
      out.push({ down: false, t });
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
function sanitize(out: { down: boolean; t: number }[]): void {
  const clean: { down: boolean; t: number }[] = [];
  let held = false;
  for (const ev of out) {
    if (ev.down) {
      if (held) {
        const last = clean[clean.length - 1];
        const rel = ev.t - HUMAN.minTapSec;
        if (rel < last.t + HUMAN.minTapSec) continue; // would be a re-press inside one tap: drop it
        clean.push({ down: false, t: rel });
        held = false;
      }
      clean.push(ev);
      held = true;
    } else {
      if (!held) continue;
      const last = clean[clean.length - 1];
      clean.push({ down: false, t: Math.max(ev.t, last.t + HUMAN.minTapSec) });
      held = false;
    }
  }
  out.length = 0;
  for (const ev of clean) out.push(ev);
}
