/**
 * Geometry fitted around a path envelope (model.ts). Every helper only puts
 * a hazard where ALL modelled variants (on time, each input ±T early/late,
 * secret line) keep clear of it by a margin, and the hazards sit where the
 * no-input path would be, so inputs are required and timing errors up to T
 * survive. Coordinates are phrase-local beats; ops place absolute beats.
 */
import { PLAYER_HAZARD_SCALE, PLAYER_FOOT_SCALE, SPIKE_HITBOX, TILES_PER_BEAT } from '../sim/constants';
import type { Envelope } from './model';
import type { BlockEnv, Op } from './types';

const MARGIN = 0.12;

/** Beats it takes to move a number of tiles at a speed. */
export const tilesToBeats = (tiles: number, speed: number) => tiles / (TILES_PER_BEAT * speed);

/** Vertical inset of the player's hazard box from its visual box. */
export const hazardInset = (size: number) => (size * (1 - PLAYER_HAZARD_SCALE)) / 2;

export interface LaneOpts {
  floor: boolean;
  ceil: boolean;
  /** Hazard kind on the lanes. */
  kind: 'spike' | 'saw' | 'laser';
  /** Spacing in tiles. */
  spacing?: number;
}

/**
 * Spikes (or saws / timed laser strips) lining the floor and/or ceiling
 * wherever every variant stays clear.
 */
export function fitLanes(env: BlockEnv, E: Envelope, b0: number, from: number, to: number, o: LaneOpts): Op[] {
  const ops: Op[] = [];
  const size = E.size;
  const inset = hazardInset(size);
  const half = (size * PLAYER_HAZARD_SCALE) / 2;
  const sp = o.spacing ?? 1;
  const stepB = tilesToBeats(sp, env.speed);
  const reach = o.kind === 'saw' ? 0.75 * 0.78 : SPIKE_HITBOX.h;
  const objHalf = o.kind === 'saw' ? 0.75 * 0.78 : SPIKE_HITBOX.w / 2;
  const pad = tilesToBeats(half + objHalf + 0.06, env.speed);
  const floorOk = (b: number) => E.minY(b - pad, b + pad) + inset >= reach + MARGIN;
  const ceilOk = (b: number) => E.maxTop(b - pad, b + pad) - inset <= env.ceil - reach - MARGIN;
  if (o.kind === 'laser') {
    // contiguous clear runs become one timed laser strip each (on for the run, telegraphed a beat ahead)
    for (const side of ['floor', 'ceil'] as const) {
      if (!o[side]) continue;
      const ok = side === 'floor' ? floorOk : ceilOk;
      let runStart = -1;
      const flush = (a: number, b: number) => {
        // snap to the absolute half-beat grid (pulse phases must sit on it)
        const A = Math.ceil((b0 + a) * 2 - 1e-9) / 2;
        const B = Math.floor((b0 + b) * 2 + 1e-9) / 2;
        const fa = A - b0, fb = B - b0;
        if (fb - fa < 0.5) return;
        const h = 0.55;
        const y = side === 'floor' ? 0 : env.ceil - h;
        // x span shrunk by the player's half width so it is only lethal while the beat window is open
        ops.push((L) => { L.at(A).pulse(B, { y, h, span: B, every: 1000, on: fb - fa, phase: A, warn: 1 }); });
      };
      for (let b = from; b <= to + 1e-9; b += 0.125) {
        if (ok(b)) { if (runStart < 0) runStart = b; }
        else if (runStart >= 0) { flush(runStart + pad, b - 0.125 - pad); runStart = -1; }
      }
      if (runStart >= 0) flush(runStart + pad, to - pad);
    }
    return ops;
  }
  for (let b = from; b <= to + 1e-9; b += stepB) {
    const B = b0 + b;
    if (o.floor && floorOk(b)) {
      if (o.kind === 'saw') ops.push((L) => { L.at(B).saw({ y: 0, r: 0.75 }); });
      else ops.push((L) => { L.at(B).spike({ y: 0 }); });
    }
    if (o.ceil && Number.isFinite(env.ceil) && ceilOk(b)) {
      if (o.kind === 'saw') ops.push((L) => { L.at(B).saw({ y: env.ceil, r: 0.75 }); });
      else ops.push((L) => { L.at(B).spike({ y: env.ceil, dir: -1 }); });
    }
  }
  return ops;
}

/** Floor pits wherever every variant is airborne with room to spare. */
export function fitPits(env: BlockEnv, E: Envelope, b0: number, from: number, to: number, minLen = 0.75): Op[] {
  const ops: Op[] = [];
  const foot = (E.size * PLAYER_FOOT_SCALE) / 2;
  const pad = tilesToBeats(foot + 0.15, env.speed);
  const clear = (b: number) => E.minY(b - 0.03, b + 0.03) > 0.25;
  let start = -1;
  const flush = (a: number, b: number) => {
    // the pit must be clear for the foot box: shrink by pad on both sides
    const A = a + pad, B = b - pad;
    if (B - A < minLen) return;
    const s = b0 + A, len = B - A;
    ops.push((L) => { L.at(s).pit(len); });
  };
  for (let b = from; b <= to + 1e-9; b += 1 / 32) {
    if (clear(b)) { if (start < 0) start = b; }
    else if (start >= 0) { flush(start, b); start = -1; }
  }
  if (start >= 0) flush(start, to);
  return ops;
}

/**
 * Tunnel of solid blocks around the envelope (Jet / Zig). Walls never touch
 * a modelled variant, so the player never lands on or bonks a wall on the
 * modelled lines, and side entries (crashes) need errors beyond T.
 */
export function fitTunnel(env: BlockEnv, E: Envelope, b0: number, from: number, to: number, o: { every?: number; margin?: number; style?: 'solid' | 'glass'; floorOnly?: boolean; minGap?: number; guard?: [number, number] }): Op[] {
  const ops: Op[] = [];
  const every = o.every ?? 0.25;
  const margin = o.margin ?? 0.2;
  const foot = (E.size * PLAYER_FOOT_SCALE) / 2;
  const pad = tilesToBeats(foot + 0.08, env.speed);
  const ceil = env.ceil;
  for (let b = from; b < to - 1e-9; b += every) {
    const w = Math.min(every, to - b);
    let top = E.minY(b - pad, b + w + pad) - margin;
    let bot = E.maxTop(b - pad, b + w + pad) + margin;
    // near block edges the player may still be (or become again) full size
    if (o.guard && (b < o.guard[0] + 0.5 || b + w > o.guard[1] - 0.5)) bot = Math.max(bot, 1.6);
    if (o.minGap && bot - top < o.minGap) {
      const extra = (o.minGap - (bot - top)) / 2;
      top -= extra;
      bot += extra;
    }
    const B = b0 + b;
    if (top > 0.3) ops.push((L) => { L.at(B).platform(B + w, { y: 0, h: top, style: o.style }); });
    if (!o.floorOnly && bot < ceil - 0.3) ops.push((L) => { L.at(B).platform(B + w, { y: bot, h: ceil - bot, style: o.style }); });
  }
  return ops;
}

/** Thin gate walls at given beats with an opening around the envelope. */
export function fitGates(env: BlockEnv, E: Envelope, b0: number, beats: number[], o: { w?: number; margin?: number; style?: 'solid' | 'glass'; guard?: [number, number] } = {}): Op[] {
  const ops: Op[] = [];
  const w = o.w ?? 0.6;
  const margin = o.margin ?? 0.2;
  const foot = (E.size * PLAYER_FOOT_SCALE) / 2;
  const pad = tilesToBeats(foot + w / 2 + 0.08, env.speed);
  for (const b of beats) {
    const top = E.minY(b - pad, b + pad) - margin;
    let bot = E.maxTop(b - pad, b + pad) + margin;
    if (o.guard && (b < o.guard[0] + 0.5 || b > o.guard[1] - 0.5)) bot = Math.max(bot, 1.6);
    const B = b0 + b;
    if (top > 0.4) ops.push((L) => { L.at(B).block({ dx: -w / 2, w, y: 0, h: top, style: o.style }); });
    if (bot < env.ceil - 0.4) ops.push((L) => { L.at(B).block({ dx: -w / 2, w, y: bot, h: env.ceil - bot, style: o.style }); });
    if (top > 0.4 || bot < env.ceil - 0.4) ops.push((L) => { L.at(B).deco('gate', { y: (Math.max(0, top) + Math.min(env.ceil, bot)) / 2 }); });
  }
  return ops;
}

/**
 * Beat lasers: at each beat a band above and/or below the envelope fires
 * for `on` beats (telegraphed one beat ahead). The x span is the stretch
 * the player crosses while it is lit.
 */
export function fitLasers(env: BlockEnv, E: Envelope, b0: number, beats: number[], o: { on?: number; margin?: number } = {}): Op[] {
  const ops: Op[] = [];
  const on = o.on ?? 0.5;
  const margin = o.margin ?? 0.25;
  const half = (E.size * PLAYER_HAZARD_SCALE) / 2;
  const inset = hazardInset(E.size);
  const pad = tilesToBeats(half + 0.06, env.speed);
  for (const b of beats) {
    const lo = E.minY(b - pad, b + on + pad) + inset - margin;
    const hi = E.maxTop(b - pad, b + on + pad) - inset + margin;
    const B = b0 + b;
    if (lo > 0.6) ops.push((L) => { L.at(B).pulse(B + on, { y: 0, h: lo, span: B + on, every: 1000, on, phase: B, warn: 1 }); });
    if (Number.isFinite(env.ceil) && env.ceil - hi > 0.6) ops.push((L) => { L.at(B).pulse(B + on, { y: hi, h: env.ceil - hi, span: B + on, every: 1000, on, phase: B, warn: 1 }); });
  }
  return ops;
}
