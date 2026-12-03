/**
 * Session simulation: many virtual players of one tier play one level for up
 * to M attempts each (a retry restarts the level), and we tally what happens.
 *
 * Two engines, same human model and same draws:
 *  - surrogate (default): an attempt is judged from the per-edge survival
 *    tables built with the real sim (survival.ts). Fast enough for 300 players
 *    x 200 attempts. Judgements and kills are read off the same tables.
 *  - exact (--exact, and the validation sample): the attempt's realized input
 *    edges are replayed through the real sim and the judge events are read.
 * The validation sample replays some surrogate attempts exactly and reports
 * how often the two agree.
 */
import { SIM_HZ } from '../sim/constants';
import type { DeathCause, Grade, Rank } from '../sim/events';
import { accuracyOf, gradeForOffset, rankFor } from '../sim/judge';
import type { Level } from '../sim/level';
import { gaussian, hashString, mulberry32 } from '../sim/rng';
import { sectionIndexAtBar, type SongSection } from '../sim/song';
import { Run } from '../sim/run';
import { timeAtBeat, xAtBeat } from '../sim/timeline';
import { buildPlan, type PlanEdge } from './plan';
import {
  HUMAN, HumanDraws, LAPSE_MISS, TIER_PARAMS, type TaggedEdge, type Tier, type TierParams, realizeAttempt, realizeTagged,
} from './human';
import { buildSurvival, type Kill, type SurvivalTable } from './survival';
import { CONTROL, buildControl, refYAt, type ControlTable } from './control';

/** A cue counts as "reached" by an attempt if the attempt got within this many beats of it. */
export const VISIBILITY_BEATS = 2;
/** Targets for the verdict line; the report explains them. */
export const ATTEMPT_CHECKPOINTS = [1, 2, 3, 5, 10, 20, 40, 80, 120, 200] as const;
export const BUCKET_BEATS = 4;
/** Cues within this many beats before a death get failure (not just exposure) learning credit. */
export const FAIL_BEATS = 2;

export interface LevelContext {
  level: Level;
  plan: PlanEdge[];
  survival: SurvivalTable;
  /** Reference path and steering sensitivities for the closed-loop correction. */
  control: ControlTable;
  cueBeat: Float64Array;
  /** Cue ids are indexes into level.cues (the builder guarantees it). */
  cueCount: number;
  sections: readonly SongSection[];
  buildMs: number;
}

const ctxCache = new WeakMap<Level, LevelContext>();

/** Plan + survival table for a level, built once and cached per Level object. */
export function levelContext(level: Level): LevelContext {
  const hit = ctxCache.get(level);
  if (hit) return hit;
  const t0 = performance.now();
  const plan = buildPlan(level);
  const survival = buildSurvival(level, plan);
  const control = buildControl(level, plan);
  const cueBeat = new Float64Array(level.cues.length);
  level.cues.forEach((c, i) => { cueBeat[i] = c.beat; });
  const ctx: LevelContext = {
    level, plan, survival, control, cueBeat, cueCount: level.cues.length, sections: level.song.sections,
    buildMs: performance.now() - t0,
  };
  ctxCache.set(level, ctx);
  return ctx;
}

export interface Counts { perfect: number; great: number; ok: number; miss: number; off: number }

/** Result of one attempt. Reused between attempts to avoid allocation. */
export interface Outcome {
  cleared: boolean;
  /** Death beat, or the level end beat when cleared. */
  beat: number;
  /** Cue whose edge caused the death (-1 when cleared or unknown). */
  cueId: number;
  /** 'lapse' for a lapse-miss, else the sim death cause. */
  cause: DeathCause | 'lapse' | null;
  objId: number;
  counts: Counts;
  maxCombo: number;
  rank: Rank | null;
}

export function newOutcome(): Outcome {
  return { cleared: false, beat: 0, cueId: -1, cause: null, objId: -1, counts: { perfect: 0, great: 0, ok: 0, miss: 0, off: 0 }, maxCombo: 0, rank: null };
}

const GRADE_KEYS: Grade[] = ['perfect', 'great', 'ok', 'miss', 'off'];

/** Per-cue judgement counts, flat: index cueId * 5 + grade index (GRADE_KEYS order). */
export type CueJudge = Float64Array;

function gradeIndex(g: Grade): number {
  return GRADE_KEYS.indexOf(g);
}

/** Judge the surrogate attempt from the per-edge tables. */
export function evaluateSurrogate(ctx: LevelContext, draws: HumanDraws, out: Outcome, cueJudge: CueJudge | null): void {
  const { plan, level } = ctx;
  const sv = ctx.survival.edges;
  let best = Infinity;
  let bi = -1;
  let bk: Kill | null = null;
  let byMiss = false;
  for (let i = 0; i < plan.length; i++) {
    const lap = draws.lapse[i];
    const s = sv[i];
    let k: Kill | null = null;
    let miss = false;
    if (lap === LAPSE_MISS) { k = s.missKill; miss = true; } else {
      const e = draws.err[i];
      if (e < s.early) k = s.earlyKill;
      else if (e > s.late) k = s.lateKill;
    }
    if (k && k.beat < best) { best = k.beat; bi = i; bk = k; byMiss = miss; }
  }
  const cleared = bi === -1;
  const cutoff = cleared ? Infinity : best;
  const c = out.counts;
  c.perfect = 0; c.great = 0; c.ok = 0; c.miss = 0; c.off = 0;
  let combo = 0;
  let maxCombo = 0;
  for (let i = 0; i < plan.length; i++) {
    const e = plan[i];
    if (e.kind === 'tap') continue;
    if (e.beat > cutoff + 1e-9) break;
    const lap = draws.lapse[i];
    let g: Grade;
    if (lap === LAPSE_MISS) {
      if (e.optional) continue;
      g = 'miss';
    } else {
      const off = gradeForOffset(draws.err[i]);
      if (off === null) {
        g = 'miss';
        if (e.kind === 'press' && e.action !== 'jet') {
          c.off++;
          if (cueJudge && e.cueId >= 0) cueJudge[e.cueId * 5 + gradeIndex('off')]++;
        }
        if (e.optional) continue;
      } else g = off;
    }
    if (g === 'perfect') c.perfect++;
    else if (g === 'great') c.great++;
    else if (g === 'ok') c.ok++;
    else c.miss++;
    if (g === 'perfect' || g === 'great') { combo++; if (combo > maxCombo) maxCombo = combo; }
    else if (g === 'miss') combo = 0;
    if (cueJudge && e.cueId >= 0) cueJudge[e.cueId * 5 + gradeIndex(g)]++;
  }
  out.maxCombo = maxCombo;
  out.cleared = cleared;
  out.beat = cleared ? level.endBeat : best;
  out.cueId = cleared || bi < 0 ? -1 : plan[bi].cueId;
  out.cause = cleared ? null : byMiss ? 'lapse' : bk!.cause;
  out.objId = bk ? bk.objId : -1;
  out.rank = cleared ? rankFor(accuracyOf({ ...c, perfect: c.perfect, great: c.great, ok: c.ok, miss: c.miss, off: c.off }), c.miss) : null;
}

function resetCounts(c: Counts): void {
  c.perfect = 0; c.great = 0; c.ok = 0; c.miss = 0; c.off = 0;
}

/** Drain the run's events and tally its judgements. */
function tally(run: Run, c: Counts, cueJudge: CueJudge | null): void {
  for (const ev of run.drainEvents()) {
    if (ev.type !== 'judge') continue;
    const g = ev.grade;
    if (g === 'perfect') c.perfect++;
    else if (g === 'great') c.great++;
    else if (g === 'ok') c.ok++;
    else if (g === 'miss') c.miss++;
    else c.off++;
    if (cueJudge && ev.cueId >= 0) cueJudge[ev.cueId * 5 + gradeIndex(g)]++;
  }
}

/** Run to the end of the level and fill the outcome. */
function finish(ctx: LevelContext, run: Run, out: Outcome, cueJudge: CueJudge | null): void {
  const { level, plan } = ctx;
  const end = timeAtBeat(level.timeline, level.endBeat) + 0.5;
  while (run.state.status === 'running' && run.state.t < end) {
    run.stepN(SIM_HZ);
    tally(run, out.counts, cueJudge);
  }
  tally(run, out.counts, cueJudge);
  const s = run.state;
  const cleared = s.status === 'complete';
  out.cleared = cleared;
  out.beat = cleared ? level.endBeat : s.beat;
  out.maxCombo = s.maxCombo;
  out.cause = cleared ? null : s.deathCause;
  out.objId = cleared ? -1 : s.deathObj;
  out.rank = cleared ? run.results().rank : null;
  // attribute a death to the last press or tap that is due by the death beat
  out.cueId = -1;
  if (!cleared) {
    for (let i = 0; i < plan.length; i++) {
      const e = plan[i];
      if (e.beat > out.beat + 0.01) break;
      if (e.kind !== 'release') out.cueId = e.cueId;
    }
  }
}

/** Judge an attempt by replaying its realized inputs through the real sim (open loop). */
export function evaluateExact(ctx: LevelContext, inputs: { down: boolean; t: number }[], out: Outcome, cueJudge: CueJudge | null): void {
  const run = new Run(ctx.level, { record: false });
  for (const e of inputs) run.input(e.down, e.t);
  resetCounts(out.counts);
  finish(ctx, run, out, cueJudge);
}

/** Stats of the closed-loop steering over a session (how much it moved edges). */
export interface SteerStats { edges: number; corrected: number; sumAbsShiftMs: number }

/**
 * Judge an attempt in the full sim with the closed-loop correction: the drawn
 * edges are fed as they are, except presses and releases in floating modes
 * (control.ts), which the player re-times by eye shortly before making them.
 * `perceive` is the player's perception-noise source; `steer` false gives the
 * open-loop result (the same as evaluateExact on realizeAttempt()).
 */
export function evaluateHuman(
  ctx: LevelContext, draws: HumanDraws, out: Outcome, cueJudge: CueJudge | null,
  perceive: () => number, steer = true, stats: SteerStats | null = null, edgesOut: TaggedEdge[] | null = null,
): void {
  const { plan, control } = ctx;
  const tagged: TaggedEdge[] = edgesOut ?? [];
  realizeTagged(plan, draws, tagged);
  const run = new Run(ctx.level, { record: false });
  resetCounts(out.counts);
  const steered: number[] = [];
  for (let p = 0; p < tagged.length; p++) {
    const ev = tagged[p];
    if (steer && ev.i >= 0 && control.sens[ev.i] !== 0) steered.push(p);
    else run.input(ev.down, ev.t);
  }
  const delay = CONTROL.delayMs / 1000;
  const perceptSd = draws.tier.perceptSd ?? CONTROL.perceptSd;
  const maxShift = CONTROL.maxShiftMs / 1000;
  // committed corrections: time and the height change they are expected to cause
  const comT: number[] = [];
  const comDy: number[] = [];
  for (const p of steered) {
    const ev = tagged[p];
    const e = plan[ev.i];
    const tObs = Math.max(run.state.t, Math.min(e.t - delay, ev.t - 0.001));
    run.advanceTo(tObs);
    tally(run, out.counts, cueJudge);
    if (run.state.status !== 'running') break;
    const sens = control.sens[ev.i];
    // compare with the reference path shifted to the player's own timing phase for this edge
    // (a phase drift moves the whole path in time and is not an error to steer away)
    const phase = Math.max(-CONTROL.maxShiftMs, Math.min(CONTROL.maxShiftMs, (ev.t - e.t) * 1000 - draws.glitch[ev.i])) / 1000;
    let err = run.state.player.y - refYAt(control, run.state.t - phase) + perceptSd * gaussian(perceive);
    for (let k = comT.length - 1; k >= 0 && comT[k] > run.state.t; k--) err += comDy[k];
    let lo = run.state.t + 0.001;
    if (p > 0) lo = Math.max(lo, tagged[p - 1].t + HUMAN.minTapSec);
    if (ev.down) {
      for (let q = p - 1; q >= 0; q--) if (tagged[q].down) { lo = Math.max(lo, tagged[q].t + HUMAN.minPressGapSec); break; }
    }
    const hi = p + 1 < tagged.length ? tagged[p + 1].t - HUMAN.minTapSec : Infinity;
    let t = ev.t;
    if (Math.abs(err) > CONTROL.deadband) {
      const shift = Math.max(-maxShift, Math.min(maxShift, (-CONTROL.gain * err) / sens));
      t = ev.t + shift;
    }
    if (lo <= hi) t = Math.min(hi, Math.max(lo, t));
    else t = Math.max(ev.t, run.state.t + 0.001);
    if (stats) {
      stats.edges++;
      if (t !== ev.t) { stats.corrected++; stats.sumAbsShiftMs += Math.abs(t - ev.t) * 1000; }
    }
    if (t !== ev.t) { comT.push(t); comDy.push(sens * (t - ev.t)); }
    ev.t = t;
    run.input(ev.down, t);
  }
  finish(ctx, run, out, cueJudge);
}

/** Ideal (zero-noise) inputs as realized edges, for the exact validation path. */
export function idealInputs(plan: PlanEdge[]): { down: boolean; t: number }[] {
  return plan.map((e) => ({ down: e.down, t: e.t }));
}

// ----------------------------------------------------------------- session

export interface SessionOptions {
  players: number;
  attempts: number;
  seed: number;
  /** Surrogate attempts replayed through the full sim for the agreement check. */
  validate: number;
  /** Replay every attempt through the full sim (slow: about 15 ms per attempt). */
  exact: boolean;
  /** Full sim only: steer floating modes by eye (control.ts). Default true. */
  closedLoop?: boolean;
  /** Learning credit per prior pass of a cue (default HUMAN.learnPass); 0 = learn from failures only. */
  learnPass?: number;
  /** Turn learning off (ablation). */
  noLearning?: boolean;
}

export interface ValidationStats {
  n: number;
  clearAgree: number;
  /** Deaths on both paths within 1 beat of each other. */
  deathWithin1Beat: number;
  deathBoth: number;
  medianAbsDeathDiffBeats: number | null;
}

export interface SectionDeath { index: number; name: string; kind: string; deaths: number; share: number }

export interface KillerRow { cueId: number; beat: number; deaths: number; share: number; causes: Record<string, number> }

export interface TierResult {
  tier: Tier;
  /** Row label: the tier name, or an ablation name such as 'casual, no lapses'. */
  label: string;
  engine: 'surrogate' | 'exact';
  players: number;
  attempts: number;
  seed: number;
  endBeat: number;
  clearedPct: number;
  /** Ran out of attempts without clearing and without quitting. */
  neverClearPct: number;
  /** Rage-quit before clearing. */
  quitPct: number;
  /** Attempts to first clear. Censored at attempts + 1 (never cleared). */
  attemptsToClear: { p25: number; median: number; p75: number };
  /** Median attempts is above the cap (more than half never cleared). */
  medianCensored: boolean;
  /** Per checkpoint attempt: mean progress (0..1), share cleared, share still playing. */
  curve: Array<{ attempt: number; progress: number; clearedPct: number; activePct: number }>;
  /** Deaths and survival per 4-beat bucket. */
  deathsByBucket: number[];
  survivalByBucket: number[];
  sections: SectionDeath[];
  /** Judgement shares over all judged presses and releases. */
  judgement: Record<Grade, number>;
  /** Per-cue miss share (worst first is computed in the report). */
  cueMissShare: Float64Array;
  combo: { medianMax: number; p90Max: number; meanOnClear: number | null };
  ranks: Record<Rank, number>;
  killers: KillerRow[];
  totalDeaths: number;
  totalAttempts: number;
  validation: ValidationStats | null;
  /** Deaths in the first 15% of the level (by x), as a share of all deaths. */
  earlyDeathShare: number;
  /** Closed-loop steering: steered edges, share corrected, mean |shift| of corrected edges (ms). */
  steer: { edges: number; correctedPct: number; meanShiftMs: number } | null;
  wallMs: number;
}

function quantile(sorted: number[], q: number): number {
  if (sorted.length === 0) return NaN;
  return sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * q))];
}

/** Stable per-player seed, derived from level, tier and session seed. */
function playerSeed(levelId: string, tier: Tier, seed: number, p: number): number {
  const base = (hashString(`${levelId}|${tier}`) ^ Math.imul(seed | 0, 0x9e3779b1)) >>> 0;
  return (base ^ Math.imul(p + 1, 0x85ebca6b)) >>> 0;
}

export function runTier(level: Level, tier: Tier, opts: SessionOptions, params: TierParams = TIER_PARAMS[tier], label: string = tier): TierResult {
  const t0 = performance.now();
  const ctx = levelContext(level);
  const { plan, cueCount, sections } = ctx;
  const M = opts.attempts;
  const P = opts.players;
  const tl = level.timeline;
  const endBeat = level.endBeat;
  const nBuckets = Math.ceil(endBeat / BUCKET_BEATS) + 2;

  const clearAt = new Int32Array(P);
  const quitAt = new Int32Array(P);
  const progSum = new Float64Array(M + 1);
  const clearedBy = new Float64Array(M + 1);
  const activeBy = new Float64Array(M + 1);
  const deathsBucket = new Float64Array(nBuckets);
  const reachedFrom = new Float64Array(nBuckets + 1);
  const deathsCue = new Float64Array(cueCount);
  const causeCue = new Map<number, Record<string, number>>();
  const sectionDeaths = new Float64Array(sections.length);
  const cueJudge = new Float64Array(cueCount * 5);
  const combos: number[] = [];
  const onClearCombo: number[] = [];
  const ranks: Record<Rank, number> = { 'S+': 0, S: 0, A: 0, B: 0, C: 0 };
  const totals: Counts = { perfect: 0, great: 0, ok: 0, miss: 0, off: 0 };
  let totalDeaths = 0;
  let totalAttempts = 0;
  const validation: ValidationStats = { n: 0, clearAgree: 0, deathWithin1Beat: 0, deathBoth: 0, medianAbsDeathDiffBeats: null };
  const absDiffs: number[] = [];

  const out = newOutcome();
  const exactOut = newOutcome();
  const inputs: { down: boolean; t: number }[] = [];
  const reached = new Uint16Array(cueCount);
  const learnK = new Float32Array(cueCount);
  const learnPass = opts.noLearning ? 0 : opts.learnPass ?? HUMAN.learnPass;
  const learnFail = opts.noLearning ? 0 : HUMAN.learnFail;
  const closedLoop = opts.closedLoop !== false;
  const steerStats: SteerStats = { edges: 0, corrected: 0, sumAbsShiftMs: 0 };
  const earlyX = 0.15 * level.endX;
  let earlyDeaths = 0;
  let validated = 0;

  for (let p = 0; p < P; p++) {
    const seed = playerSeed(level.id, tier, opts.seed, p);
    const draws = new HumanDraws(params, seed, plan.length);
    const perceive = mulberry32((seed ^ 0x5bd1e995) >>> 0);
    reached.fill(0);
    learnK.fill(0);
    let best = 0;
    let streak = 0;
    let lastDeath = -Infinity;
    let stoppedAt = M;
    for (let a = 1; a <= M; a++) {
      activeBy[a]++;
      totalAttempts++;
      draws.draw(plan, reached, learnK);
      if (opts.exact) {
        evaluateHuman(ctx, draws, out, cueJudge, perceive, closedLoop, steerStats);
      } else {
        evaluateSurrogate(ctx, draws, out, cueJudge);
        if (validated < opts.validate) {
          validated++;
          realizeAttempt(plan, draws, inputs);
          evaluateExact(ctx, inputs, exactOut, null);
          validation.n++;
          if (exactOut.cleared === out.cleared) validation.clearAgree++;
          if (!out.cleared && !exactOut.cleared) {
            validation.deathBoth++;
            const d = Math.abs(out.beat - exactOut.beat);
            absDiffs.push(d);
            if (d <= 1) validation.deathWithin1Beat++;
          }
        }
      }
      const r = out;
      totals.perfect += r.counts.perfect; totals.great += r.counts.great; totals.ok += r.counts.ok;
      totals.miss += r.counts.miss; totals.off += r.counts.off;
      combos.push(r.maxCombo);
      const b = r.beat;
      const bucket = Math.min(nBuckets - 1, Math.floor(b / BUCKET_BEATS));
      reachedFrom[bucket]++;
      if (r.cleared) {
        clearAt[p] = a;
        clearedBy[a]++;
        if (r.rank) ranks[r.rank]++;
        onClearCombo.push(r.maxCombo);
        for (let k = a; k <= M; k++) progSum[k] += 1;
        stoppedAt = a;
        break;
      }
      totalDeaths++;
      deathsBucket[bucket]++;
      if (xAtBeat(tl, b) < earlyX) earlyDeaths++;
      if (r.cueId >= 0) {
        deathsCue[r.cueId]++;
        const cause = r.cause ?? 'unknown';
        const m = causeCue.get(r.cueId) ?? {};
        m[cause] = (m[cause] ?? 0) + 1;
        causeCue.set(r.cueId, m);
      }
      const si = sectionIndexAtBar(level.song, Math.floor(b / level.song.beatsPerBar));
      if (si >= 0 && si < sectionDeaths.length) sectionDeaths[si]++;
      // learning: every cue the attempt got near counts as reached (exposure credit);
      // cues just before the death get failure credit (the player saw what killed them)
      for (let c = 0; c < cueCount && ctx.cueBeat[c] - VISIBILITY_BEATS <= b + 1e-9; c++) {
        reached[c] = Math.min(65535, reached[c] + 1);
        learnK[c] += ctx.cueBeat[c] >= b - FAIL_BEATS ? learnFail : learnPass;
      }
      // rage quit: consecutive deaths at one spot without progress
      if (b > best + 1) streak = 0;
      else if (Math.abs(b - lastDeath) <= 2) streak++;
      else streak = 1;
      best = Math.max(best, b);
      lastDeath = b;
      progSum[a] += Math.min(1, xAtBeat(tl, best) / level.endX);
      if (streak >= params.rageK) {
        quitAt[p] = a;
        stoppedAt = a;
        break;
      }
    }
    // players who stopped keep their final progress for the remaining attempts
    if (clearAt[p] === 0) {
      const finalProg = Math.min(1, xAtBeat(tl, best) / level.endX);
      for (let k = stoppedAt + 1; k <= M; k++) progSum[k] += finalProg;
    }
  }

  // ---- aggregate
  const attemptsCensored = M + 1;
  const toClear = Array.from({ length: P }, (_, p) => (clearAt[p] ? clearAt[p] : attemptsCensored)).sort((x, y) => x - y);
  const cleared = clearAt.filter((x) => x > 0).length;
  const quit = Array.from(quitAt).filter((x, p) => x > 0 && clearAt[p] === 0).length;
  const median = quantile(toClear, 0.5);
  // suffix sums: reached bucket k = attempts whose beat >= bucket k start
  const survivalByBucket: number[] = [];
  const reachedBucket = new Float64Array(nBuckets);
  let run = 0;
  for (let k = nBuckets - 1; k >= 0; k--) { run += reachedFrom[k]; reachedBucket[k] = run; }
  for (let k = 0; k < nBuckets; k++) survivalByBucket.push(reachedBucket[k] > 0 ? 1 - deathsBucket[k] / reachedBucket[k] : NaN);

  const curve = ATTEMPT_CHECKPOINTS.filter((a) => a <= M).map((a) => {
    let cum = 0;
    for (let k = 1; k <= a; k++) cum += clearedBy[k];
    return {
      attempt: a,
      progress: progSum[a] / P,
      clearedPct: (100 * cum) / P,
      // players who still played attempt a (not cleared, not quit before it)
      activePct: (100 * activeBy[a]) / P,
    };
  });

  const judged = totals.perfect + totals.great + totals.ok + totals.miss;
  const judgement: Record<Grade, number> = {
    perfect: judged ? totals.perfect / judged : 0,
    great: judged ? totals.great / judged : 0,
    ok: judged ? totals.ok / judged : 0,
    miss: judged ? totals.miss / judged : 0,
    off: totals.off / Math.max(1, judged + totals.off),
  };
  const cueMissShare = new Float64Array(cueCount);
  for (let c = 0; c < cueCount; c++) {
    const n = cueJudge.slice(c * 5, c * 5 + 5).reduce((s, v) => s + v, 0);
    cueMissShare[c] = n ? cueJudge[c * 5 + 3] / n : 0;
  }
  const killers: KillerRow[] = [];
  for (let c = 0; c < cueCount; c++) {
    if (!deathsCue[c]) continue;
    killers.push({ cueId: c, beat: ctx.cueBeat[c], deaths: deathsCue[c], share: deathsCue[c] / Math.max(1, totalDeaths), causes: causeCue.get(c) ?? {} });
  }
  killers.sort((a, b) => b.deaths - a.deaths || a.cueId - b.cueId);

  const sectionRows: SectionDeath[] = sections.map((s, i) => ({
    index: i, name: s.name, kind: s.kind, deaths: sectionDeaths[i], share: sectionDeaths[i] / Math.max(1, totalDeaths),
  }));
  combos.sort((x, y) => x - y);
  onClearCombo.sort((x, y) => x - y);
  absDiffs.sort((x, y) => x - y);
  validation.medianAbsDeathDiffBeats = absDiffs.length ? quantile(absDiffs, 0.5) : null;
  const hasValidation = !opts.exact && validation.n > 0;

  return {
    tier,
    label,
    engine: opts.exact ? 'exact' : 'surrogate',
    players: P,
    attempts: M,
    seed: opts.seed,
    endBeat,
    clearedPct: (100 * cleared) / P,
    neverClearPct: (100 * (P - cleared - quit)) / P,
    quitPct: (100 * quit) / P,
    attemptsToClear: { p25: quantile(toClear, 0.25), median, p75: quantile(toClear, 0.75) },
    medianCensored: median > M,
    curve,
    deathsByBucket: Array.from(deathsBucket),
    survivalByBucket,
    sections: sectionRows,
    judgement,
    cueMissShare,
    combo: {
      medianMax: quantile(combos, 0.5),
      p90Max: quantile(combos, 0.9),
      meanOnClear: onClearCombo.length ? onClearCombo.reduce((s, v) => s + v, 0) / onClearCombo.length : null,
    },
    ranks,
    killers,
    totalDeaths,
    totalAttempts,
    validation: hasValidation ? validation : null,
    earlyDeathShare: earlyDeaths / Math.max(1, totalDeaths),
    steer: opts.exact && closedLoop
      ? { edges: steerStats.edges, correctedPct: (100 * steerStats.corrected) / Math.max(1, steerStats.edges), meanShiftMs: steerStats.sumAbsShiftMs / Math.max(1, steerStats.corrected) }
      : null,
    wallMs: performance.now() - t0,
  };
}

export const SPIKE_SHARE = 0.15;
