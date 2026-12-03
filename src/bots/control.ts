/**
 * Closed-loop visual correction for the hold modes (jet, zig).
 *
 * An open-loop player who executes every press and release with independent
 * timing noise drifts away from the intended path in a floating section,
 * because each hold-length error adds to the height error (it compounds).
 *
 * Hop is not steered. Every hop resets the vertical speed, so with evenly
 * spaced hops the height error telescopes to (last hop error - first hop
 * error) instead of summing, and the hop lanes land on slabs every few hops.
 * Steering hops was tried: near the apex a hop barely moves the height, so
 * the correction turned perception noise into large timing errors and raised
 * deaths (chrome-heartbeat casual median 28 open loop vs 39 steered).
 * Real players watch the icon and fix it. The model here:
 *
 *  - the reference path is the ideal (zero-error) run, sampled every step;
 *  - before a press or release in jet / zig the player looks at the
 *    height error vs the reference as it was `delayMs` (perceptual and motor
 *    delay, ~200 ms) before the planned edge, plus perception noise;
 *  - corrections already committed but not yet visible (efference copy) are
 *    counted, so the player does not correct twice for the same error;
 *  - the player shifts that edge by `-gain * error / sensitivity`, clamped,
 *    where sensitivity is dy (at the next edge) per second of delay of this
 *    edge, measured once per edge with the real sim (`buildControl`).
 *
 * The correction is applied on top of the normal timing noise, so corrected
 * edges are judged further from the beat (GREAT / OK instead of PERFECT),
 * which is what a player steering by eye looks like.
 */
import { SIM_HZ } from '../sim/constants';
import type { Level, PlayMode } from '../sim/level';
import { Run, type Snapshot } from '../sim/run';
import type { PlanEdge } from './plan';

export const CONTROL = {
  /** Perceptual + motor delay: the player sees the height error this long before the edge. */
  delayMs: 200,
  /** Fraction of the predicted error the player corrects. */
  gain: 0.65,
  /** Height errors smaller than this (tiles) are not corrected. */
  deadband: 0.15,
  /** Perception noise of the height error, tiles (1 SD). */
  perceptSd: 0.12,
  /** Largest shift a correction applies to one edge, ms. */
  maxShiftMs: 150,
  /** Edges with |sensitivity| below this (tiles per second) are not steered. */
  minSens: 1.5,
  /** Horizon after the edge at which the sensitivity is read, s. */
  horizonSec: 0.15,
  /** Probe shift used to measure the sensitivity, s. */
  probeSec: 0.02,
} as const;

/** Modes in which the player steers by eye. */
export const STEERED_MODES: ReadonlySet<PlayMode> = new Set<PlayMode>(['jet', 'zig']);

export interface ControlTable {
  /** Reference player y (bottom edge) at each sim step of the ideal run. */
  refY: Float32Array;
  /** Per plan edge: dy at the next edge per second of delay of this edge. 0 = not steered. */
  sens: Float64Array;
  /** Number of steered edges. */
  steered: number;
}

/** Reference path and per-edge sensitivities of a level's plan. */
export function buildControl(level: Level, plan: readonly PlanEdge[]): ControlTable {
  const n = plan.length;
  const endT = plan.length ? plan[n - 1].t + 2 : 1;
  const steps = Math.ceil(endT * SIM_HZ) + 2;
  const refY = new Float32Array(steps);
  const modeAt = new Array<PlayMode>(n);

  // ideal run: record y every step, the mode at each edge, and a snapshot before each steered edge
  const base = new Run(level, { record: false });
  for (const e of plan) base.input(e.down, e.t);
  const snaps: Array<Snapshot | null> = new Array(n).fill(null);
  let j = 0;
  refY[0] = base.state.player.y;
  for (let s = 1; s < steps && base.state.status === 'running'; s++) {
    // snapshot just before an edge's step
    while (j < n && Math.floor(plan[j].t * SIM_HZ + 1e-9) <= s) {
      modeAt[j] = base.state.player.mode;
      if (STEERED_MODES.has(modeAt[j])) snaps[j] = base.snapshot();
      j++;
    }
    base.stepOnce();
    base.drainEvents();
    refY[s] = base.state.player.y;
  }
  for (; j < n; j++) modeAt[j] = base.state.player.mode;
  // fill the tail (run complete) with the last value
  let last = refY[0];
  for (let s = 0; s < steps; s++) {
    if (s > base.state.step) refY[s] = last;
    last = refY[s];
  }

  const sens = new Float64Array(n);
  let steered = 0;
  const run = new Run(level, { record: false });
  for (let i = 0; i < n; i++) {
    const snap = snaps[i];
    const e = plan[i];
    if (!snap || e.kind === 'tap') continue;
    // local effect: read 0.06-0.15 s after the edge (sooner when the next edge comes first),
    // before a lane wall, the floor or a landing clamps it
    let tNext = e.t + 0.5;
    for (let k = i + 1; k < n; k++) {
      if (plan[k].kind === 'tap') continue;
      tNext = Math.min(plan[k].t, e.t + 0.5);
      break;
    }
    const pending = [];
    for (let k = 0; k < n; k++) {
      if (plan[k].t <= snap.state.t + 1e-12) continue;
      let t = plan[k].t;
      if (k === i) t += CONTROL.probeSec;
      else if (plan[k].pressI === i && plan[k].kind === 'tap') t += CONTROL.probeSec;
      pending.push({ down: plan[k].down, t });
    }
    pending.sort((a, b) => a.t - b.t);
    run.restore({ state: snap.state, pending, recordedLen: 0 });
    const tEval = e.t + CONTROL.probeSec + Math.min(CONTROL.horizonSec, Math.max(0.06, tNext - e.t - CONTROL.probeSec));
    run.advanceTo(tEval);
    run.drainEvents();
    const step = run.state.step;
    if (run.state.status !== 'running' || step >= steps) continue;
    const v = (run.state.player.y - refY[step]) / CONTROL.probeSec;
    if (Math.abs(v) >= CONTROL.minSens) { sens[i] = v; steered++; }
  }
  return { refY, sens, steered };
}

/** Reference y at song time t. */
export function refYAt(table: ControlTable, t: number): number {
  const s = Math.max(0, Math.min(table.refY.length - 1, Math.floor(t * SIM_HZ + 1e-9)));
  return table.refY[s];
}
