/**
 * Hop, Flip, Jet and Zig phrases: the rhythm decides the inputs (taps for
 * Hop/Flip, holds for Jet/Zig whose lengths a small planner picks to keep
 * the line inside the corridor). Geometry is fitted per BLOCK (fitBlock):
 * the model replays the whole block's inputs, every single-input ±T
 * variant and the secret line, and each phrase's palette fits hazards
 * around that shared envelope, so phrase junctions are covered too.
 */
import type { PlayMode } from '../../sim/level';
import { MOTIFS, beatsOf, onsets, type Motif } from '../rhythm';
import { envelope, msToBeats, pathAt, recordPath, simulatePath, edgesFor, sizeOf, variantOf, variantPaths, type Envelope, type ModelEnv, type ModelState, type Path } from '../model';
import { fitGates, fitLanes, fitLasers, fitPits, fitTunnel } from '../fit';
import type { BlockEnv, FitPlan, Op, Phrase, PhraseCtx, Tag } from '../types';
import { rate } from './runner';

export type FitPalette = 'spikes' | 'saws' | 'pits' | 'lasers' | 'tunnel' | 'gates' | 'open';

interface Press { beat: number; len?: number }

const modelEnv = (env: BlockEnv): ModelEnv => ({ bpm: env.bpm, speed: env.speed, ceil: env.ceil, mini: env.mini });

/** Choose hold lengths for Jet/Zig onsets so the line weaves through the corridor. */
function planHolds(mode: 'jet' | 'zig', ons: number[], beats: number, env: BlockEnv, entry: ModelState, land: boolean, variant: number): Press[] | null {
  const me = modelEnv(env);
  const size = sizeOf(env.mini);
  const top = env.ceil - size - 1.6;
  const lowBand = 1.4;
  const presses: Press[] = [];
  let st = entry;
  // target heights alternate high/low with a variant-dependent shape
  const shapes = [[0.75, 0.3], [0.5, 0.8, 0.25], [0.35, 0.65, 0.9, 0.5], [0.8, 0.45]];
  const shape = shapes[variant % shapes.length];
  for (let i = 0; i < ons.length; i++) {
    const t = ons[i];
    const nextT = ons[i + 1] ?? beats;
    const isLast = i === ons.length - 1;
    const maxLen = nextT - t - 0.5;
    if (maxLen < 0.5 - 1e-9) return null;
    let target = lowBand + shape[i % shape.length] * Math.max(0, top - lowBand);
    if (isLast && land) target = 0;
    let best: { len: number; score: number; end: ModelState } | null = null;
    for (let len = 0.5; len <= Math.min(maxLen, 2) + 1e-9; len += 0.5) {
      const p = simulatePath(mode, me, st, [{ beat: 0, down: true }, { beat: len, down: false }], nextT - t);
      let peak = -Infinity;
      for (let k = 0; k < p.y.length; k++) peak = Math.max(peak, p.y[k]);
      const endY = p.end.y;
      let score = Math.abs(endY - target) + Math.max(0, peak - top) * 4;
      if (isLast && land) {
        // must be back on the floor at least half a beat before the end
        const restAt = pathAt(p, nextT - t - 0.5);
        score += restAt > 0.01 ? 50 + restAt : 0;
        score += peak * 0.05;
      }
      if (!best || score < best.score - 1e-9) best = { len, score, end: p.end };
    }
    if (!best || best.score >= 50) return null;
    presses.push({ beat: t, len: best.len });
    // advance the state from t to nextT
    st = best.end;
  }
  if (!ons.length && land) {
    const p = simulatePath(mode, me, st, [], beats);
    if (pathAt(p, beats - 0.5) > 0.01) return null;
  }
  return presses;
}

/** A secret line: one extra tap (Hop: or a double tap) in a rest that lifts the player to a shard. */
function secretLine(mode: PlayMode, me: ModelEnv, entry: ModelState, presses: Press[], beats: number, main: Path, variant: number, range: [number, number]): { presses: Press[]; shardBeat: number; shardY: number; path: Path } | null {
  const size = sizeOf(me.mini);
  const free = (b: number) => !presses.some((p) => Math.abs(p.beat - b) < 0.75 || (p.len !== undefined && b > p.beat - 0.5 && b < p.beat + p.len + 0.5));
  const shapes = mode === 'hop' ? [[0], [0, 0.5]] : [[0]];
  const cands: number[][] = [];
  for (const shape of shapes) {
    for (let b = range[0] + 0.5; b + shape[shape.length - 1] <= range[1] - 1.5; b += 0.5) {
      if (shape.every((d) => free(b + d))) cands.push(shape.map((d) => b + d));
    }
  }
  if (!cands.length) return null;
  const order = cands.map((_, i) => cands[(i + variant) % cands.length]);
  for (const taps of order) {
    const last = taps[taps.length - 1];
    const ps = [...presses, ...taps.map((beat) => ({ beat }))].sort((x, y) => x.beat - y.beat);
    const path = simulatePath(mode, me, entry, edgesFor(ps), beats);
    // shard at the secret line's highest point after the last tap
    let kBest = -1, yBest = -Infinity;
    for (let k = Math.round(last / path.dtb); k < path.y.length && k * path.dtb < last + 1; k++) {
      if (path.y[k] > yBest) { yBest = path.y[k]; kBest = k; }
    }
    if (kBest < 0) continue;
    const sb = kBest * path.dtb;
    const sy = yBest + size / 2;
    // the main line must stay well away from the shard
    let minD = Infinity;
    for (let db = -0.3; db <= 0.3; db += 0.05) minD = Math.min(minD, Math.abs(pathAt(main, sb + db) + size / 2 - sy));
    if (minD < (me.mini ? 1.45 : 1.7)) continue;
    if (sy + 0.6 > me.ceil - 0.2) continue;
    return { presses: taps.map((beat) => ({ beat })), shardBeat: sb, shardY: sy, path };
  }
  return null;
}

const CEIL: Record<string, number> = { hop: 8, flip: 6, jet: 10, zig: 9 };

function fittedPhrase(mode: 'hop' | 'flip' | 'jet' | 'zig', m: Motif, palette: FitPalette, mini: boolean): Phrase | null {
  const beats = beatsOf(m.cells) as 2 | 4 | 8;
  const ons = onsets(m.cells);
  if (!ons.length && palette !== 'open' && palette !== 'tunnel' && m.id !== 'rest') return null;
  // spacing rules
  for (let i = 1; i < ons.length; i++) {
    const gap = ons[i] - ons[i - 1];
    if ((mode === 'flip' || mode === 'jet' || mode === 'zig') && gap < 1 - 1e-9) return null;
  }
  if (mode === 'flip' && ons.length && ons[ons.length - 1] > beats - 1 + 1e-9) return null;
  if ((mode === 'jet' || mode === 'zig') && ons.length && ons[ons.length - 1] > beats - 1 + 1e-9) return null;
  if (mode === 'hop' && ons.length && ons[ons.length - 1] > beats - 1 + 1e-9) return null;
  const flips = mode === 'flip' ? ons.length : 0;
  const tags: Tag[] = [];
  if (palette === 'spikes') tags.push('spikes');
  if (palette === 'saws') tags.push('saws');
  if (palette === 'pits') tags.push('pits', 'spikes');
  if (palette === 'lasers') tags.push('lasers');
  if (palette === 'tunnel') tags.push('tunnel');
  if (palette === 'gates') tags.push('gates');
  if (palette === 'open') tags.push('breather');
  tags.push('mini');
  const shardSlot = (mode === 'hop' || mode === 'jet') && beats >= 4 && palette !== 'open';
  if (shardSlot) tags.push('shard');
  const modeBase = { hop: 1, flip: 1.5, jet: 0.5, zig: 2.5 }[mode];
  const palBase = { spikes: 0, saws: 0.5, pits: 0.5, lasers: 1, tunnel: 0.5, gates: 1, open: -1 }[palette];
  const id = m.id === 'land' ? `${mode}-land` : m.id === 'rest' ? `${mode}-rest` : `${mode}-${palette}${mini ? '-mini' : ''}:${m.id}`;
  return {
    id, mode, beats, difficulty: rate(m.cells, modeBase + palBase + (mini ? 1 : 0)), tags, rhythm: m.cells, family: m.family,
    needs: { ...(mini ? { mini: true } : {}), ...(mode === 'flip' ? {} : { g: 1 }) },
    exitG: (g) => (flips % 2 ? (g === 1 ? -1 : 1) : g),
    firstOnset: ons[0] ?? beats,
    shardSlot,
    density: ons.length / beats,
    make(ctx: PhraseCtx) {
      const env = ctx.env;
      const me = modelEnv(env);
      let presses: Press[];
      if (mode === 'jet' || mode === 'zig') {
        const p = planHolds(mode, ons, beats, env, ctx.entry, ctx.land, ctx.variant);
        if (!p) return null;
        presses = p;
      } else presses = ons.map((beat) => ({ beat }));
      const main = simulatePath(mode, me, ctx.entry, edgesFor(presses), beats);
      // tap modes end each phrase on a surface (on time); variants are checked per block
      if (mode === 'hop' || mode === 'flip') {
        const y = main.y[main.y.length - 1];
        const g = main.g[main.g.length - 1];
        if (!(g === 1 ? y <= 1e-6 : y + sizeOf(env.mini) >= env.ceil - 1e-6)) return null;
      }
      if (ctx.land && (main.end.y > 1e-6 || main.end.g !== 1)) return null;
      const ops: Op[] = [];
      const b0 = ctx.b0;
      for (const p of presses) {
        const B = b0 + p.beat;
        if (mode === 'hop') ops.push((L) => { L.at(B).hop(); });
        else if (mode === 'flip') ops.push((L) => { L.at(B).flip(); });
        else if (mode === 'jet') { const len = p.len!; ops.push((L) => { L.at(B).hold(len, 'jet'); }); }
        else { const len = p.len!; ops.push((L) => { L.at(B).zig(len); }); }
      }
      const fit: FitPlan = { palette, presses, shardSlot };
      return { ops, exit: main.end, presses: presses.map((p) => b0 + p.beat), shardPlaced: false, fit };
    },
  };
}

function paletteOps(mode: PlayMode, palette: string, env: BlockEnv, E: Envelope, origin: number, from: number, to: number, guard: [number, number]): Op[] {
  const ops: Op[] = [];
  switch (palette) {
    case 'spikes': ops.push(...fitLanes(env, E, origin, from, to, { floor: true, ceil: mode !== 'jet', kind: 'spike' })); break;
    case 'saws':
      ops.push(...fitLanes(env, E, origin, from, to, { floor: true, ceil: mode === 'flip', kind: 'saw', spacing: 1.6 }));
      if (mode !== 'flip') ops.push(...fitLanes(env, E, origin, from, to, { floor: false, ceil: true, kind: 'spike' }));
      break;
    case 'pits':
      ops.push(...fitPits(env, E, origin, from, to));
      ops.push(...fitLanes(env, E, origin, from, to, { floor: false, ceil: true, kind: 'spike' }));
      break;
    case 'lasers':
      if (mode === 'jet' || mode === 'zig') {
        const beatsL: number[] = [];
        // lasers fire on the beats of the phrase (relative to the beat grid of the origin)
        // lasers fire on whole beats of the song grid
        for (let a = Math.ceil(origin + from - 1e-9) + 1; a < origin + to - 0.5; a += mode === 'zig' ? 1 : 2) beatsL.push(a - origin);
        ops.push(...fitLasers(env, E, origin, beatsL, { on: 0.5 }));
        ops.push(...fitTunnel(env, E, origin, from, to, { margin: 1.4, style: 'glass', guard }));
      } else ops.push(...fitLanes(env, E, origin, from, to, { floor: true, ceil: true, kind: 'laser' }));
      break;
    case 'tunnel': ops.push(...fitTunnel(env, E, origin, from, to, { margin: mode === 'jet' ? 0.35 : 0.2, guard })); break;
    case 'gates': {
      const gb: number[] = [];
      for (let b = from + 0.5; b < to; b += 1) gb.push(b);
      ops.push(...fitGates(env, E, origin, gb, { margin: 0.25, guard }));
      ops.push(...fitTunnel(env, E, origin, from, to, { margin: 1.6, style: 'glass', guard }));
      break;
    }
    case 'open': ops.push(...fitTunnel(env, E, origin, from, to, { margin: 1.8, style: 'glass', guard })); break;
  }
  return ops;
}

export interface FitSlot { b0: number; beats: number; plan: FitPlan }

/**
 * Block-level geometry for a fitted-mode block. The model starts at rest a
 * little before the block (so early first inputs are covered), replays all
 * inputs, their ±T variants (and release errors for Zig) and the secret
 * line, checks that every variant ends the block at rest, then fits each
 * phrase's palette over its own beat range. Returns null if the block is
 * not fair under the model.
 */
export function fitBlock(mode: PlayMode, env: BlockEnv, blockStart: number, blockEnd: number, slots: FitSlot[], shard: number | null, variant: number, intrude = false): { ops: Op[]; shardPlaced: boolean } | null {
  const T = env.slack;
  const pre = Math.ceil((T + 0.1) * 8) / 8;
  const origin = blockStart - pre;
  const total = blockEnd - origin;
  const me = modelEnv(env);
  const size = sizeOf(env.mini);
  const entry: ModelState = { y: 0, vy: 0, g: 1, holding: false };
  const presses: Press[] = [];
  for (const s of slots) for (const p of s.plan.presses) presses.push({ beat: s.b0 - origin + p.beat, len: p.len });
  presses.sort((a, b) => a.beat - b.beat);
  const R = recordPath(mode, me, entry, edgesFor(presses), total);
  const main = R.path;
  // secret line inside a phrase with a shard slot
  let secret: ReturnType<typeof secretLine> = null;
  if (shard !== null) {
    const cands = slots.filter((s) => s.plan.shardSlot);
    for (let i = 0; i < cands.length && !secret; i++) {
      const s = cands[(i + variant) % cands.length];
      secret = secretLine(mode, me, entry, presses, total, main, variant, [s.b0 - origin, s.b0 - origin + s.beats]);
    }
  }
  const extra: Press[][] = [];
  if (secret) extra.push([...presses, ...secret.presses].sort((a, b) => a.beat - b.beat));
  const shifts = mode === 'jet' || mode === 'zig' ? [-T, -0.75 * T, -T / 2, -T / 4, T / 4, T / 2, 0.75 * T, T] : [-T, -T / 2, T / 2, T];
  const paths = variantPaths(mode, me, entry, presses, total, shifts, extra, R);
  if (mode === 'zig') {
    for (let i = 0; i < presses.length; i++) {
      for (const sh of [-T / 2, T / 2]) {
        const len0 = presses[i].len ?? 0.25, len1 = Math.max(0.1, len0 + sh);
        const ps = presses.map((p, j) => (j === i ? { beat: p.beat, len: len1 } : p));
        paths.push(variantOf(R, edgesFor(ps), presses[i].beat + Math.min(len0, len1) - 0.05, presses[i].beat + Math.max(len0, len1) + 0.05));
      }
    }
  }
  // every variant ends the block at rest on the floor
  for (const p of paths) {
    const k = p.y.length - 1;
    if (p.g[k] !== 1 || p.y[k] > 1e-6) return null;
  }
  // the next block (same mode) may open with an early press: its first input up to T before this block ends
  if (intrude) {
    for (const k of [1, 0.5]) {
      const ps = [...presses, { beat: total - k * T, len: mode === 'jet' || mode === 'zig' ? k * T : undefined }];
      paths.push(variantOf(R, edgesFor(ps), total - k * T - 0.1, total));
    }
  }
  const E = envelope(paths, size);
  const ops: Op[] = [];
  for (const s of slots) {
    const from = s.b0 - origin;
    ops.push(...paletteOps(mode, s.plan.palette, env, E, origin, from, from + s.beats, [pre, total]));
  }
  let shardPlaced = false;
  if (secret && shard !== null) {
    const idx = shard;
    const sb = origin + secret.shardBeat, sy = secret.shardY, pbs = secret.presses.map((p) => origin + p.beat);
    const action = mode === 'hop' ? 'hop' : mode === 'zig' ? 'zig' : mode === 'flip' ? 'flip' : 'jet';
    ops.push((L) => { for (const pb of pbs) L.at(pb).cue('press', action, { secret: true }); L.at(sb).shard(idx, { y: sy }); });
    shardPlaced = true;
  }
  return { ops, shardPlaced };
}

const MODE_PAIRS: Record<'hop' | 'flip' | 'jet' | 'zig', Array<[string, FitPalette, boolean?]>> = {
  hop: [
    ['half-time', 'spikes'], ['four-floor', 'spikes'], ['dbl-lead', 'spikes'], ['gallop', 'saws'], ['tresillo', 'pits'],
    ['three-rest', 'lasers'], ['syncope', 'saws'], ['dbl-mid', 'pits'], ['two-dbl', 'spikes'], ['two-pulse', 'saws'],
    ['gallop/aa', 'pits'], ['four-floor', 'spikes', true], ['dbl-lead', 'lasers', true], ['push-pull', 'spikes'],
    ['tresillo/cr', 'saws'], ['two-push', 'spikes'], ['backbeat', 'saws'], ['rest-three', 'pits'], ['off-pair', 'lasers'],
    ['charleston', 'spikes'], ['three-rest~sync', 'saws'], ['charleston~sync', 'pits'], ['syncope/ct', 'spikes'],
    ['backbeat/aa', 'lasers'],
  ],
  flip: [
    ['half-time', 'spikes'], ['three-rest', 'spikes'], ['four-floor', 'spikes'], ['tresillo', 'saws'], ['backbeat', 'lasers'],
    ['charleston', 'spikes'], ['syncope', 'lasers'], ['two-down', 'spikes'], ['push-pull', 'saws'],
    ['four-floor', 'lasers', true], ['tresillo', 'spikes', true], ['two-push', 'saws'], ['rest-three', 'spikes'],
    ['off-pair', 'saws'], ['three-rest~sync', 'spikes'], ['syncope~sync', 'lasers'], ['tresillo/aa', 'spikes'],
    ['backbeat/aa', 'saws'], ['four-floor/ct', 'lasers'], ['two-pulse', 'spikes'],
  ],
  jet: [
    ['half-time', 'tunnel'], ['three-rest', 'tunnel'], ['backbeat', 'gates'], ['tresillo', 'tunnel'], ['four-floor', 'gates'],
    ['charleston', 'lasers'], ['half-time', 'lasers'], ['two-down', 'tunnel'], ['syncope', 'tunnel'], ['half-time/aa', 'open'],
    ['four-floor', 'tunnel', true], ['tresillo', 'gates', true], ['two-push', 'tunnel'], ['rest-three', 'gates'],
    ['off-pair', 'tunnel'], ['charleston~sync', 'gates'], ['push-pull', 'lasers'], ['backbeat/aa', 'tunnel'],
    ['syncope~sync', 'tunnel'], ['three-rest/aa', 'gates'],
  ],
  zig: [
    ['four-floor', 'tunnel'], ['half-time', 'tunnel'], ['tresillo', 'tunnel'], ['three-rest', 'gates'], ['backbeat', 'spikes'],
    ['syncope', 'tunnel'], ['charleston', 'lasers'], ['two-pulse', 'tunnel'], ['push-pull', 'gates'], ['four-floor', 'spikes'],
    ['two-push', 'tunnel'], ['rest-three', 'tunnel'], ['off-pair', 'gates'], ['three-rest~sync', 'tunnel'],
    ['push-pull~sync', 'spikes'], ['half-time/aa', 'lasers'], ['tresillo/aa', 'tunnel'], ['two-down', 'tunnel'],
  ],
};

/** Two silent beats that bring a Jet / Zig line back to the floor before the block ends. */
const LAND: Motif = { id: 'land', cells: '....', family: 'sparse' };

function build(): Phrase[] {
  const out: Phrase[] = [];
  const seen = new Set<string>();
  for (const mode of ['jet', 'zig'] as const) {
    const p = fittedPhrase(mode, LAND, 'tunnel', false);
    if (p) { p.tags.push('breather'); out.push(p); }
  }
  // two-beat rests per tap mode (novelty-exempt breathers)
  for (const mode of ['hop', 'flip'] as const) {
    const p = fittedPhrase(mode, { id: 'rest', cells: '....', family: 'sparse' }, 'spikes', false);
    if (p) { p.tags.push('breather'); out.push(p); }
  }
  for (const mode of ['hop', 'flip', 'jet', 'zig'] as const) {
    for (const [mid, pal, mini] of MODE_PAIRS[mode]) {
      const m = MOTIFS.find((x) => x.id === mid);
      if (!m) continue;
      const p = fittedPhrase(mode, m, pal, !!mini);
      if (p && !seen.has(p.id)) { seen.add(p.id); out.push(p); }
    }
  }
  return out;
}

export const FITTED_PHRASES: readonly Phrase[] = build();

/** Default corridor ceiling per mode (tiles). */
export const MODE_CEIL = CEIL;

export { msToBeats };
