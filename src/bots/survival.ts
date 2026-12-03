/**
 * Per-edge survival tables measured with the real simulation.
 *
 * For every plan edge we shift that edge alone (all other edges stay ideal)
 * and bisect for the earliest and latest error that still survives for 3
 * beats after the cue. Each trial restores a snapshot taken just before the
 * edge, so a whole level costs a few seconds. We also record the kill (beat,
 * cause, object) at the first failing probe on each side, and the kill caused
 * by removing the edge (a lapse-miss).
 *
 * Model assumption: errors on different edges are independent, so an attempt
 * dies at the earliest failing edge. This is checked by the validation step in
 * session.ts, which replays sampled attempts through the full sim.
 */
import { Run, type InputEdge, type Snapshot } from '../sim/run';
import type { DeathCause } from '../sim/events';
import type { Level } from '../sim/level';
import { timeAtBeat } from '../sim/timeline';
import type { PlanEdge } from './plan';

export interface Kill { beat: number; cause: DeathCause; objId: number }

export interface EdgeSurvival {
  /** Survives for errors in [early, late] ms. -Infinity / Infinity = robust on that side. */
  early: number;
  late: number;
  earlyKill: Kill | null;
  lateKill: Kill | null;
  /** Kill when this edge is removed (lapse-miss). null = the run survives without it. */
  missKill: Kill | null;
}

export interface SurvivalTable {
  edges: EdgeSurvival[];
  /** Search range, ms. */
  maxMs: number;
  /** Bisection precision, ms. */
  precisionMs: number;
  /** Number of simulated trials used to build the table. */
  trials: number;
  /** Edges whose zero-error trial already dies (should be none; see tests). */
  brokenZero: number[];
}

export interface SurvivalOptions {
  maxMs?: number;
  precisionMs?: number;
  /** Beats after the edge's cue that each trial simulates. */
  horizonBeats?: number;
}

const MIN_TAP_SEC = 0.03;

/** Build the survival table for a level's plan. */
export function buildSurvival(level: Level, plan: PlanEdge[], opts: SurvivalOptions = {}): SurvivalTable {
  const maxMs = opts.maxMs ?? 400;
  const precisionMs = opts.precisionMs ?? 1;
  const horizon = opts.horizonBeats ?? 3;
  const tl = level.timeline;
  const n = plan.length;
  const ideal = plan.map((e) => e.t);
  let trials = 0;

  // base run: all ideal edges fed; snapshot shortly before each edge
  const base = new Run(level, { record: false });
  for (const e of plan) base.input(e.down, e.t);
  const snaps: Snapshot[] = new Array(n);
  for (let j = 0; j < n; j++) {
    base.advanceTo(Math.max(0, plan[j].t - maxMs / 1000 - 0.03));
    base.drainEvents();
    snaps[j] = base.snapshot();
  }

  const run = new Run(level, { record: false });
  const keep = new Uint8Array(n);
  const times = new Float64Array(n);

  /** Simulate edge j shifted by `shiftSec` (or removed) and return the kill if it dies within the horizon. */
  const trial = (j: number, removed: boolean, shiftSec: number): Kill | null => {
    trials++;
    const e = plan[j];
    keep.fill(1);
    for (let k = 0; k < n; k++) times[k] = ideal[k];
    if (removed) {
      keep[j] = 0;
      if (e.kind === 'press') {
        if (e.tapI >= 0) keep[e.tapI] = 0;
        for (let k = 0; k < n; k++) if (plan[k].kind === 'release' && plan[k].pressI === j) keep[k] = 0;
      }
    } else if (e.kind === 'press') {
      times[j] = ideal[j] + shiftSec;
      if (e.tapI >= 0) times[e.tapI] = Math.max(ideal[e.tapI] + shiftSec, times[j] + MIN_TAP_SEC);
    } else {
      const pressT = e.pressI >= 0 ? ideal[e.pressI] : -Infinity;
      times[j] = Math.max(ideal[j] + shiftSec, pressT + MIN_TAP_SEC);
    }
    const snap = snaps[j];
    const edges: InputEdge[] = [];
    for (let k = 0; k < n; k++) {
      if (!keep[k] || times[k] <= snap.state.t + 1e-12) continue;
      edges.push({ down: plan[k].down, t: times[k] });
    }
    edges.sort((a, b) => a.t - b.t);
    run.restore({ state: snap.state, pending: edges, recordedLen: 0 });
    run.advanceTo(timeAtBeat(tl, e.beat + horizon));
    run.drainEvents();
    const s = run.state;
    if (s.status !== 'dead') return null;
    return { beat: s.beat, cause: s.deathCause ?? 'crash', objId: s.deathObj };
  };

  const out: EdgeSurvival[] = [];
  const brokenZero: number[] = [];
  for (let j = 0; j < n; j++) {
    const e = plan[j];
    const zero = trial(j, false, 0);
    if (zero) {
      brokenZero.push(j);
      out.push({ early: 0, late: 0, earlyKill: zero, lateKill: zero, missKill: null });
      continue;
    }
    const side = (sign: 1 | -1): { bound: number; kill: Kill | null } => {
      if (trial(j, false, (sign * maxMs) / 1000) === null) return { bound: sign * Infinity, kill: null };
      let lo = 0;
      let hi = maxMs;
      let killHi: Kill | null = null;
      while (hi - lo > precisionMs) {
        const mid = (lo + hi) / 2;
        const k = trial(j, false, (sign * mid) / 1000);
        if (k === null) lo = mid;
        else { hi = mid; killHi = k; }
      }
      if (!killHi) killHi = trial(j, false, (sign * hi) / 1000);
      return { bound: sign * lo, kill: killHi };
    };
    const early = side(-1);
    const late = side(1);
    // lapse-miss: only real cue edges (press or explicit release) can be skipped
    const lapseable = e.kind !== 'tap';
    const missKill = lapseable ? trial(j, true, 0) : null;
    out.push({
      early: early.bound,
      late: late.bound,
      earlyKill: early.kill,
      lateKill: late.kill,
      missKill,
    });
  }
  return { edges: out, maxMs, precisionMs, trials, brokenZero };
}
