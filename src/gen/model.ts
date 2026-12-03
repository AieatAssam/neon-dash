/**
 * Phrase-local physics models. They replay the sim's vertical integrator
 * (same constants, same fixed step, same order: inputs, action, integrate,
 * collide) for one mode in phrase-local beats, so the generator can predict
 * the on-beat path AND every "one input shifted by ±T ms" variant without
 * running the full level. Geometry is then fitted around the envelope of
 * those variants (see fit.ts), which is exactly the condition the survival
 * window check tests. Small differences to the real sim (sub-step phase,
 * portals) are absorbed by fitting margins and caught by verification.
 */
import { COYOTE_SEC, JUMP_BUFFER_SEC, PHYS, PLAYER_SIZE, PLAYER_SIZE_MINI, SIM_HZ, TILES_PER_BEAT } from '../sim/constants';
import type { PlayMode } from '../sim/level';

export interface ModelEnv {
  bpm: number;
  speed: number;
  /** Corridor ceiling (tiles), Infinity when open. */
  ceil: number;
  mini: boolean;
}

export interface ModelState { y: number; vy: number; g: 1 | -1; holding: boolean }

export interface Edge { beat: number; down: boolean }

export interface Path {
  /** Feet (bottom edge) y per step. */
  y: Float64Array;
  /** Beats per step. */
  dtb: number;
  /** Gravity per step (flip). */
  g: Int8Array;
  end: ModelState;
}

export const sizeOf = (mini: boolean) => (mini ? PLAYER_SIZE_MINI : PLAYER_SIZE);

/** Beats per sim step at a tempo. */
export const stepBeats = (bpm: number) => bpm / 60 / SIM_HZ;

/** Milliseconds to beats at a tempo. */
export const msToBeats = (ms: number, bpm: number) => (ms / 1000) * (bpm / 60);

/** Full per-step state of a recorded path (lets variants resume from it). */
interface SimRec { vy: Float64Array; buf: Float64Array; coy: Float64Array; fl: Uint8Array }

interface SimState { y: number; vy: number; g: 1 | -1; holding: boolean; grounded: boolean; buffer: number; coyote: number }

/** A recorded path: variants of it are simulated only where they differ. */
export interface RecordedPath { path: Path; rec: SimRec; mode: PlayMode; env: ModelEnv; beats: number }

function simCore(mode: PlayMode, env: ModelEnv, edges: Edge[], ys: Float64Array, gs: Int8Array, k0: number, st: SimState, rec?: SimRec, ref?: { r: RecordedPath; after: number }): ModelState {
  const dtb = stepBeats(env.bpm);
  const n = ys.length;
  const size = sizeOf(env.mini);
  const ceil = env.ceil;
  let { y, vy, g, holding, grounded, buffer, coyote } = st;
  const bufBeats = (JUMP_BUFFER_SEC * env.bpm) / 60;
  const coyBeats = (COYOTE_SEC * env.bpm) / 60;
  let ei = 0;
  while (ei < edges.length && edges[ei].beat <= k0 * dtb + 1e-9) ei++;
  // physics constants hoisted out of the step loop
  const hopVel = env.mini ? PHYS.hopMini.hopVel : PHYS.hop.hopVel;
  const flipKick = PHYS.flip.kick;
  const zigSlope = (env.mini ? PHYS.zig.slopeMini : PHYS.zig.slope) * TILES_PER_BEAT * env.speed;
  let aHold = 0, aFree = 0, vMin = -Infinity, vMax = Infinity;
  if (mode === 'jet') {
    const ph = env.mini ? PHYS.jetMini : PHYS.jet;
    aHold = ph.thrust; aFree = -ph.gravity; vMin = -ph.maxDown; vMax = ph.maxUp;
  } else if (mode === 'flip') {
    aHold = aFree = -PHYS.flip.gravity; vMin = -PHYS.flip.maxFall;
  } else if (mode === 'hop') {
    const ph = env.mini ? PHYS.hopMini : PHYS.hop;
    aHold = aFree = -ph.gravity; vMin = -ph.maxFall;
  } else if (mode === 'runner') {
    const ph = env.mini ? PHYS.runnerMini : PHYS.runner;
    aHold = aFree = -ph.gravity; vMin = -ph.maxFall;
  }
  const half = 0.5 * dtb * dtb;
  const flipOrRun = mode === 'flip' || mode === 'runner';
  for (let k = k0 + 1; k < n; k++) {
    const b = k * dtb;
    // inputs in this step
    while (ei < edges.length && edges[ei].beat <= b + 1e-9) {
      const e = edges[ei++];
      if (e.down) {
        if (holding) continue;
        holding = true;
        buffer = bufBeats;
        if (mode === 'hop') {
          vy = hopVel * g;
          grounded = false;
          buffer = 0;
        }
      } else holding = false;
    }
    if (mode === 'flip' && (grounded || coyote > 0) && buffer > 0) {
      g = (g === 1 ? -1 : 1);
      vy = -flipKick * g;
      grounded = false;
      coyote = 0;
      buffer = 0;
    }
    // integrate
    if (mode === 'zig') {
      vy = (holding ? zigSlope : -zigSlope) * g;
      y += vy * dtb;
    } else {
      const a = (holding ? aHold : aFree) * g;
      y += vy * dtb + a * half;
      vy += a * dtb;
      const rel = vy * g;
      if (rel < vMin) vy = vMin * g;
      else if (rel > vMax) vy = vMax * g;
    }
    // collide floor (0) and ceiling
    const wasGrounded = grounded;
    grounded = false;
    if (g === 1) {
      if (y <= 0 && vy <= 1e-9) { y = 0; vy = 0; grounded = true; }
      else if (y < 0) { y = 0; }
      if (y + size > ceil) { y = ceil - size; if (vy > 0) vy = 0; }
    } else {
      if (y + size >= ceil && vy >= -1e-9) { y = ceil - size; vy = 0; grounded = true; }
      else if (y + size > ceil) y = ceil - size;
      if (y < 0) { y = 0; if (vy < 0) vy = 0; }
    }
    if (mode === 'zig' && (y <= 0 || y + size >= ceil)) grounded = true;
    if (wasGrounded && !grounded && flipOrRun) coyote = coyBeats;
    if (coyote > 0) coyote = Math.max(0, coyote - dtb);
    if (buffer > 0) buffer = Math.max(0, buffer - dtb);
    ys[k] = y;
    gs[k] = g;
    if (rec) {
      rec.vy[k] = vy; rec.buf[k] = buffer; rec.coy[k] = coyote;
      rec.fl[k] = (holding ? 1 : 0) | (grounded ? 2 : 0);
    }
    // converged onto the reference path (same state, same remaining inputs): copy the rest
    if (ref && b > ref.after) {
      const R = ref.r;
      if (R.path.y[k] === y && R.rec.vy[k] === vy && R.path.g[k] === g && R.rec.buf[k] === buffer && R.rec.coy[k] === coyote && R.rec.fl[k] === ((holding ? 1 : 0) | (grounded ? 2 : 0))) {
        ys.set(R.path.y.subarray(k + 1), k + 1);
        gs.set(R.path.g.subarray(k + 1), k + 1);
        return R.path.end;
      }
    }
  }
  return { y, vy, g, holding };
}

function initState(init: ModelState, env: ModelEnv): SimState {
  const size = sizeOf(env.mini);
  const grounded = init.y <= 1e-6 || (init.g === -1 && init.y + size >= env.ceil - 1e-6);
  return { y: init.y, vy: init.vy, g: init.g, holding: init.holding, grounded, buffer: 0, coyote: 0 };
}

/**
 * Simulate `beats` beats of one mode from `init`, applying `edges`
 * (phrase-local beats, sorted). Returns the feet height per step.
 */
export function simulatePath(mode: PlayMode, env: ModelEnv, init: ModelState, edges: Edge[], beats: number): Path {
  const dtb = stepBeats(env.bpm);
  const n = Math.ceil(beats / dtb) + 1;
  const ys = new Float64Array(n);
  const gs = new Int8Array(n);
  ys[0] = init.y;
  gs[0] = init.g;
  const end = simCore(mode, env, edges, ys, gs, 0, initState(init, env));
  return { y: ys, dtb, g: gs, end };
}

/** simulatePath that also records the full state, for cheap variants (variantOf). */
export function recordPath(mode: PlayMode, env: ModelEnv, init: ModelState, edges: Edge[], beats: number): RecordedPath {
  const dtb = stepBeats(env.bpm);
  const n = Math.ceil(beats / dtb) + 1;
  const ys = new Float64Array(n);
  const gs = new Int8Array(n);
  const rec: SimRec = { vy: new Float64Array(n), buf: new Float64Array(n), coy: new Float64Array(n), fl: new Uint8Array(n) };
  ys[0] = init.y;
  gs[0] = init.g;
  const st = initState(init, env);
  rec.vy[0] = st.vy; rec.fl[0] = (st.holding ? 1 : 0) | (st.grounded ? 2 : 0);
  const end = simCore(mode, env, edges, ys, gs, 0, st, rec);
  return { path: { y: ys, dtb, g: gs, end }, rec, mode, env, beats };
}

/**
 * The path for `edges`, which equal the recorded path's edges except within
 * [from, to] (beats): resumed from the recorded state just before `from`,
 * and copied from the recording once it has converged after `to`.
 * Identical to simulatePath(edges).
 */
export function variantOf(R: RecordedPath, edges: Edge[], from: number, to: number): Path {
  const { path, rec, env } = R;
  const dtb = path.dtb;
  const n = path.y.length;
  const k0 = Math.max(0, Math.min(n - 1, Math.floor((from - 1e-6) / dtb) - 1));
  const ys = new Float64Array(n);
  const gs = new Int8Array(n);
  ys.set(path.y.subarray(0, k0 + 1));
  gs.set(path.g.subarray(0, k0 + 1));
  const fl = rec.fl[k0];
  const st: SimState = { y: path.y[k0], vy: rec.vy[k0], g: path.g[k0] as 1 | -1, holding: (fl & 1) !== 0, grounded: (fl & 2) !== 0, buffer: rec.buf[k0], coyote: rec.coy[k0] };
  const end = simCore(R.mode, env, edges, ys, gs, k0, st, undefined, { r: R, after: to });
  return { y: ys, dtb, g: gs, end };
}

/** Holds (press/release pairs) or taps as edges. Taps last a quarter beat. */
export function edgesFor(presses: Array<{ beat: number; len?: number }>, tapBeats = 0.25): Edge[] {
  const out: Edge[] = [];
  for (let i = 0; i < presses.length; i++) {
    const p = presses[i];
    out.push({ beat: p.beat, down: true });
    let rel = p.beat + (p.len ?? tapBeats);
    if (p.len === undefined && i + 1 < presses.length) rel = Math.min(rel, presses[i + 1].beat - 0.05);
    out.push({ beat: rel, down: false });
  }
  return out.sort((a, b) => a.beat - b.beat || (a.down ? 1 : -1));
}

/**
 * The on-time path plus every variant with ONE press (and its release)
 * shifted by each of `shifts` beats: the set the survival check explores.
 */
export function variantPaths(mode: PlayMode, env: ModelEnv, init: ModelState, presses: Array<{ beat: number; len?: number }>, beats: number, shifts: number[], extra: Array<Array<{ beat: number; len?: number }>> = [], main?: RecordedPath): Path[] {
  const R = main ?? recordPath(mode, env, init, edgesFor(presses), beats);
  const out: Path[] = [R.path];
  for (let i = 0; i < presses.length; i++) {
    const p = presses[i];
    for (const s of shifts) {
      const nb = Math.max(0, p.beat + s);
      const ps = presses.map((q, j) => (j === i ? { beat: nb, len: q.len } : q));
      // a shifted tap also moves the previous tap's release (edgesFor clips it)
      const from = Math.min(p.beat, nb) - 0.1;
      const to = Math.max(p.beat, nb) + (p.len ?? 0.25) + 0.05;
      out.push(variantOf(R, edgesFor(ps), from, to));
    }
  }
  for (const ps of extra) out.push(simulatePath(mode, env, init, edgesFor(ps), beats));
  return out;
}

export interface Envelope {
  /** Min / max feet y per step over all variants. */
  lo: Float64Array;
  hi: Float64Array;
  dtb: number;
  size: number;
  /** Min feet y over [b0, b1] (phrase-local beats). */
  minY(b0: number, b1: number): number;
  /** Max top (feet + size) over [b0, b1]. */
  maxTop(b0: number, b1: number): number;
}

export function envelope(paths: Path[], size: number): Envelope {
  const n = paths[0].y.length;
  const lo = new Float64Array(n).fill(Infinity);
  const hi = new Float64Array(n).fill(-Infinity);
  for (const p of paths) {
    for (let k = 0; k < n; k++) {
      const v = p.y[k];
      if (v < lo[k]) lo[k] = v;
      if (v > hi[k]) hi[k] = v;
    }
  }
  const dtb = paths[0].dtb;
  const idx = (b: number) => Math.max(0, Math.min(n - 1, Math.round(b / dtb)));
  return {
    lo, hi, dtb, size,
    minY(b0, b1) {
      let m = Infinity;
      for (let k = idx(b0); k <= idx(b1); k++) m = Math.min(m, lo[k]);
      return m;
    },
    maxTop(b0, b1) {
      let m = -Infinity;
      for (let k = idx(b0); k <= idx(b1); k++) m = Math.max(m, hi[k]);
      return m + size;
    },
  };
}

/** Feet y of a path at a phrase-local beat. */
export function pathAt(p: Path, beat: number): number {
  const k = Math.max(0, Math.min(p.y.length - 1, Math.round(beat / p.dtb)));
  return p.y[k];
}
