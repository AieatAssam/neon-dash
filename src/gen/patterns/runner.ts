/**
 * Runner phrases. A rhythm motif is parsed into "atoms" (a ground jump over
 * something, a jump + ring double, a jump + dash double, a pad call + ring
 * response, a pad launch in a rest), then each atom places DSL geometry
 * relative to its input beat. Busy times come from the jump physics:
 * a ground jump lands exactly 1 beat later (mini: 0.78), a ring double lands
 * at +1.71, a dash double at +2, a pad launch 1.5 beats later.
 */
import type { JumpOver, LevelBuilder } from '../../sim/dsl';
import { MOTIFS, beatsOf, onsets, type Motif } from '../rhythm';
import type { Frag, Op, Phrase, PhraseCtx, Tag } from '../types';

export type RunnerPalette = 'spikes' | 'saws' | 'pits' | 'rings' | 'dash' | 'pads' | 'lasers' | 'mixed';

type Haz = JumpOver | 'laser';
type Atom =
  | { k: 'J'; o: number; haz: Haz }
  | { k: 'JR'; o: number }
  | { k: 'JD'; o: number }
  | { k: 'PADRING'; o: number }
  | { k: 'PAD'; p: number };

interface ParseOpts { mini: boolean; inv: boolean; speed: number; palette: RunnerPalette; variant: number; tall: boolean; /** survival slack (beats) */ slack: number }

/** Jump arc physics (normal / mini): feet height t beats after the press. */
const JV = { normal: 9.2, mini: 7.2 };
const GRAV = 18.4;
export const jumpAir = (mini: boolean) => (2 * (mini ? JV.mini : JV.normal)) / GRAV;
export const jumpApexT = (mini: boolean) => (mini ? JV.mini : JV.normal) / GRAV;

/** Hazard centre beat offset from the press (normal: DSL apex +0.5; mini: true apex). */
export const hazardAt = (mini: boolean) => (mini ? Math.round(jumpApexT(true) * 8) / 8 : 0.5);

/**
 * Numeric fairness check of one ground jump over a hazard: the jump may
 * start anywhere in [-slack, +slack] and must clear the hazard's hit shape
 * (same shapes as the sim) at every x the player box overlaps it.
 */
export function jumpClears(haz: Haz, mini: boolean, speed: number, slack: number): boolean {
  if (haz === 'none') return true;
  const size = mini ? 0.6 : 1;
  const half = (size * 0.66) / 2;
  const inset = (size - size * 0.66) / 2;
  const v = mini ? JV.mini : JV.normal;
  const air = jumpAir(mini);
  const tpb = 4 * speed;
  const c = hazardAt(mini);
  const yAt = (t: number) => (t <= 0 || t >= air ? 0 : v * t - 0.5 * GRAV * t * t);
  const margin = 0.05;
  // hazard hit test against the player's hazard box at relative x (tiles from hazard centre)
  const hits = (dx: number, y: number, a: number): boolean => {
    const y0 = y + inset - margin, x0 = dx - half - margin, x1 = dx + half + margin;
    const rect = (cx: number, w: number, h: number) => x1 > cx - w / 2 && x0 < cx + w / 2 && y0 < h;
    switch (haz) {
      case 'spike': return rect(0, 0.26, 0.5);
      case 'halfspike': return rect(0, 0.156, 0.3);
      case 'spike2': return rect(-0.5, 0.26, 0.5) || rect(0.5, 0.26, 0.5);
      case 'spike3': return rect(-1, 0.26, 0.5) || rect(0, 0.26, 0.5) || rect(1, 0.26, 0.5);
      case 'saw': {
        const r = 0.75 * 0.78, cy = 0.2;
        const nx = Math.max(x0, Math.min(0, x1)), ny = Math.max(y0, Math.min(cy, y + size - inset + margin));
        return nx * nx + (ny - cy) * (ny - cy) < r * r;
      }
      case 'laser': return a >= c && a < c + 0.5 && rect(0, 0.4, 0.9);
      case 'pit': {
        // standing on the ground with the whole foot box inside the pit = fall
        const w = 0.64 * tpb, fh = (size * 0.9) / 2;
        return y <= 1e-6 && dx - fh >= -w / 2 && dx + fh <= w / 2;
      }
      case 'block': case 'step': return y + inset - margin < 1 && x1 > 0 && y < 1 - 0.3;
      default: return false;
    }
  };
  const reach = haz === 'pit' ? 0.4 * tpb : haz === 'spike3' ? 1.6 : haz === 'block' || haz === 'step' ? 0.6 : 1.2;
  for (const d of [-slack, -slack / 2, 0, slack / 2, slack]) {
    for (let dx = -reach; dx <= reach + 1e-9; dx += 0.04) {
      const a = c + dx / tpb; // absolute beats after the on-time press
      if ((haz === 'block' || haz === 'step') && dx > 0) break; // landing on top is fine
      if (hits(dx, yAt(a - d), a)) return false;
    }
  }
  return true;
}

const HAZ: Record<RunnerPalette, Haz[]> = {
  spikes: ['spike', 'halfspike', 'spike2', 'spike'],
  saws: ['saw', 'spike', 'saw', 'halfspike'],
  pits: ['pit', 'spike', 'pit', 'pit'],
  rings: ['spike', 'spike2', 'saw', 'spike'],
  dash: ['spike', 'halfspike', 'spike2', 'saw'],
  pads: ['spike', 'saw', 'spike2', 'spike'],
  lasers: ['laser', 'spike', 'laser', 'laser'],
  mixed: ['spike', 'saw', 'pit', 'spike2', 'halfspike', 'saw'],
};

function pickHaz(o: ParseOpts, i: number, gap: number): Haz | null {
  const list = HAZ[o.palette];
  let h = list[(i + o.variant * 3) % list.length];
  if (o.inv && h === 'pit') h = 'spike';
  if (o.mini && (h === 'pit' || h === 'spike2' || h === 'laser')) h = 'spike';
  // block hop on very long gaps (mixed/spikes palettes)
  if (!o.mini && !o.inv && gap >= 2.5 && (o.palette === 'mixed' || o.palette === 'spikes') && (i + o.variant) % 3 === 2) h = 'block';
  // fall back to gentler hazards until the jump is fair at this speed and tempo
  const chain: Haz[] = [h, 'spike', 'halfspike'];
  for (const c of chain) if (jumpClears(c, o.mini, o.speed, o.slack)) return c;
  return null;
}

/** Parse onsets into atoms, or null when the rhythm cannot be played in runner. */
export function runnerAtoms(ons: number[], beats: number, o: ParseOpts): Atom[] | null {
  const atoms: Atom[] = [];
  let busy = 0;
  const air = o.mini ? 0.79 : 1;
  for (let i = 0; i < ons.length; i++) {
    const t = ons[i];
    if (t < busy - 1e-9) return null;
    const next = ons[i + 1];
    if (next !== undefined && Math.abs(next - t - 0.5) < 1e-9) {
      if (o.mini) return null;
      // the ring must stay in reach for a late press
      if (o.slack * 4 * o.speed > 1.45) return null;
      const after = ons[i + 2] ?? beats;
      if (after < t + 2 - 1e-9) return null;
      const useDash = o.palette === 'dash' || (o.palette !== 'rings' && (i + o.variant) % 2 === 1);
      atoms.push(useDash ? { k: 'JD', o: t } : { k: 'JR', o: t });
      busy = t + 2;
      i++;
      continue;
    }
    const nb = next ?? beats;
    const gap = nb - t;
    if (gap < air - 1e-9 || (gap < 1 - 1e-9)) return null;
    // pad call + ring response for isolated onsets
    if (o.palette === 'pads' && !o.mini && !o.inv && o.tall && t - 0.75 >= busy + 0.25 - 1e-9 && gap >= 2 && (i + o.variant) % 2 === 0) {
      atoms.push({ k: 'PADRING', o: t });
      busy = t + 2;
      continue;
    }
    const haz = pickHaz(o, i, gap);
    if (!haz) return null;
    atoms.push({ k: 'J', o: t, haz });
    busy = t + (haz === 'block' ? 2.5 : 1);
    if (haz === 'block' && gap < 2.5) return null;
    // pad launch in a long rest
    const padAir = o.mini ? 1.25 : 1.5;
    if (o.palette === 'pads' && !o.inv && o.tall && nb >= busy + 0.25 + padAir + 0.5 - 1e-9) {
      const p = busy + 0.25;
      atoms.push({ k: 'PAD', p });
      busy = p + padAir;
    }
  }
  if (busy > beats + 1e-9) return null;
  return atoms;
}

function emitAtoms(atoms: Atom[], ctx: PhraseCtx, inv: boolean): Op[] {
  const ops: Op[] = [];
  const b0 = ctx.b0;
  const ceil = ctx.env.ceil;
  const s = ctx.env.speed;
  for (const a of atoms) {
    switch (a.k) {
      case 'J': {
        const b = b0 + a.o;
        if (a.haz === 'laser') {
          ops.push((L) => {
            L.at(b).jump('none', inv ? { ceil } : {});
            L.at(b + 0.5).pulse(b + 1, { y: inv ? ceil - 0.9 : 0, h: 0.9, w: 0.4, dx: -0.2, every: 1, on: 0.5, phase: b + 0.5, warn: 1 });
          });
        } else if (ctx.env.mini && a.haz !== 'block') {
          const haz = a.haz;
          const at = b + hazardAt(true);
          ops.push((L) => {
            L.at(b).jump('none', inv ? { ceil } : {});
            const y = inv ? ceil : 0, dir = inv ? -1 : 1;
            if (haz === 'saw') L.at(at).saw({ y: y + 0.2 * dir, r: 0.75 });
            else L.at(at).spike({ y, dir, scale: haz === 'halfspike' ? 0.6 : 1 });
          });
        } else {
          const haz = a.haz;
          ops.push((L) => { L.at(b).jump(haz, inv ? { ceil } : {}); });
        }
        break;
      }
      case 'JR': {
        const b = b0 + a.o;
        ops.push((L) => {
          L.at(b).jump('none', inv ? { ceil } : {});
          L.at(b + 0.5).ring('jump', { y: inv ? ceil - 2.8 : 2.8, dx: 0.35 });
          // (no pit under it: a ring over a pit after an on-beat jump read as "jump the gap" and killed)
          L.at(b + 1.05).spike({ y: inv ? ceil : 0, dir: inv ? -1 : 1, count: Math.max(2, Math.round(2 * s)) });
        });
        break;
      }
      case 'JD': {
        const b = b0 + a.o;
        ops.push((L) => {
          L.at(b).jump('none', inv ? { ceil } : {});
          L.at(b + 0.5).ring('dash', { y: inv ? ceil - 2.8 : 2.8, dx: 0.35 });
          L.at(b + 1).spike({ y: inv ? ceil : 0, dir: inv ? -1 : 1, count: 3 });
        });
        break;
      }
      case 'PADRING': {
        const b = b0 + a.o;
        ops.push((L) => {
          L.at(b - 0.75).pad();
          L.at(b).ring('jump', { y: 5.65, dx: 0.3 });
          // the pad sits at the edge of a pit plainly too wide to jump: the ring is the way across
          L.at(b - 0.55).pit(1.55);
        });
        break;
      }
      case 'PAD': {
        const p = b0 + a.p;
        const mini = ctx.env.mini;
        ops.push((L) => {
          L.at(p).pad();
          L.at(p + (mini ? 0.62 : 0.75)).spike({ count: mini ? 2 : 3 });
        });
        break;
      }
    }
  }
  return ops;
}

function atomPresses(atoms: Atom[], b0: number): number[] {
  const out: number[] = [];
  for (const a of atoms) {
    if (a.k === 'PAD') continue;
    out.push(b0 + a.o);
    if (a.k === 'JR' || a.k === 'JD') out.push(b0 + a.o + 0.5);
  }
  return out;
}

const SECRET_PALETTES: RunnerPalette[] = ['spikes', 'saws', 'lasers'];

/** Half-beat slots where a secret jump fits in a rest: landed from the last jump, landed before the next. */
function secretGaps(rel: number[], beats: number): number[] {
  const out: number[] = [];
  // the previous phrase may press as late as -0.5 (landing at +0.5), the next one as early as `beats`
  for (let g = 1; g + 1.25 <= beats + 1e-9; g += 0.5) {
    if (rel.some((p) => g >= p - 1.25 && g < p + 1.25)) continue;
    out.push(g);
  }
  return out;
}

const PALETTE_BASE: Record<RunnerPalette, number> = { spikes: 0, saws: 0.5, pits: 0.5, rings: 1, dash: 1, pads: 0.5, lasers: 1.5, mixed: 1 };
const PALETTE_TAGS: Record<RunnerPalette, Tag[]> = {
  spikes: ['spikes'], saws: ['saws', 'spikes'], pits: ['pits', 'spikes'], rings: ['rings', 'pits'], dash: ['dash', 'rings', 'spikes'],
  pads: ['pads', 'rings', 'tall'], lasers: ['lasers'], mixed: ['spikes', 'saws', 'pits'],
};

export function rate(cells: string, base: number): number {
  const ons = onsets(cells);
  const beats = beatsOf(cells);
  const density = ons.length / beats;
  const off = ons.filter((t) => t % 1 !== 0).length / Math.max(1, ons.length);
  let chain = 0;
  for (let i = 1; i < ons.length; i++) if (ons[i] - ons[i - 1] <= 1 + 1e-9) chain++;
  return Math.max(1, Math.min(10, Math.round(1 + 3 * density + base + 1.5 * off + 0.25 * chain)));
}

function motifPhrase(m: Motif, palette: RunnerPalette, form: 'normal' | 'inv' | 'mini'): Phrase | null {
  const beats = beatsOf(m.cells) as 2 | 4 | 8;
  const ons = onsets(m.cells);
  const inv = form === 'inv';
  const mini = form === 'mini';
  if (inv && (palette === 'pads' || palette === 'pits')) return null;
  if (mini && (palette === 'pads' || palette === 'rings' || palette === 'dash' || palette === 'pits')) return null;
  // must parse for every variant at speed 1
  for (let v = 0; v < 4; v++) {
    if (!runnerAtoms(ons, beats, { mini, inv, speed: 1.2, palette, variant: v, tall: true, slack: 0.2 })) return null;
  }
  const tags: Tag[] = [...PALETTE_TAGS[palette]];
  if (inv) tags.push('gravity', 'ceiling');
  let miniOk = !inv && (palette === 'spikes' || palette === 'saws' || palette === 'lasers');
  for (let v = 0; v < 4 && miniOk; v++) if (!runnerAtoms(ons, beats, { mini: true, inv, speed: 1.2, palette, variant: v, tall: true, slack: 0.2 })) miniOk = false;
  if (miniOk) tags.push('mini');
  const base = PALETTE_BASE[palette] + (inv ? 1.5 : 0) + (mini ? 1 : 0);
  const id = `run-${palette}${inv ? '-inv' : mini ? '-mini' : ''}:${m.id}`;
  return {
    id, mode: 'runner', beats, difficulty: rate(m.cells, base), tags, rhythm: m.cells, family: m.family,
    needs: { g: inv ? -1 : 1, ...(miniOk ? {} : { mini: false }), ...(inv ? { minCeil: 6.5, maxCeil: 8 } : {}), ...(palette === 'pads' ? { minCeil: 9 } : {}) },
    exitG: (g) => g,
    firstOnset: ons[0] ?? beats,
    shardSlot: !inv && SECRET_PALETTES.includes(palette) && secretGaps(ons.map((o) => o), beats).length > 0,
    density: ons.length / beats,
    make(ctx: PhraseCtx): Frag | null {
      const atoms = runnerAtoms(ons, beats, { mini: ctx.env.mini, inv, speed: ctx.env.speed, palette, variant: ctx.variant, tall: ctx.env.ceil >= 9, slack: ctx.env.slack });
      if (!atoms) return null;
      const ops = emitAtoms(atoms, ctx, inv);
      const presses = atomPresses(atoms, ctx.b0);
      let placed = false;
      if (ctx.shard !== null && !inv && ctx.entry.g === 1 && atoms.every((a) => a.k === 'J')) {
        // secret line: an extra jump in a rest of the rhythm, shard at its apex (off the main line)
        const gaps = secretGaps(presses.map((p) => p - ctx.b0), beats);
        if (gaps.length) {
          const g = ctx.b0 + gaps[ctx.variant % gaps.length];
          const idx = ctx.shard;
          const mini = ctx.env.mini;
          // shard centre just under the jump's apex centre (normal 2.8, mini 1.71); the main line runs 2.3 / 1.41 below it
          const air = jumpAir(mini);
          const sy = mini ? 1.66 : 2.75;
          ops.push((L) => { L.at(g).cue('press', 'jump', { secret: true }); L.at(g + air / 2).shard(idx, { y: sy }); });
          placed = true;
        }
      }
      return { ops, exit: { ...ctx.entry }, presses, shardPlaced: placed };
    },
  };
}

/** Curated motif x palette pairs (each also yields inverted / mini forms where legal). */
const PAIRS: Array<[string, RunnerPalette]> = [
  ['two-down', 'spikes'], ['two-pulse', 'spikes'], ['two-push', 'saws'], ['two-dbl', 'rings'], ['two-dotted', 'pits'],
  ['half-time', 'spikes'], ['half-time', 'pads'], ['three-rest', 'spikes'], ['three-rest', 'saws'], ['four-floor', 'spikes'],
  ['four-floor', 'lasers'], ['rest-three', 'lasers'], ['backbeat', 'pits'], ['tresillo', 'saws'], ['tresillo', 'mixed'],
  ['syncope', 'mixed'], ['charleston', 'pits'], ['charleston', 'pads'], ['dbl-lead', 'rings'], ['dbl-tail', 'dash'],
  ['gallop', 'rings'], ['gallop', 'dash'], ['off-pair', 'spikes'], ['push-pull', 'mixed'], ['backbeat', 'lasers'],
  ['tresillo/cr', 'mixed'], ['half-time/cr', 'dash'], ['four-floor/ct', 'spikes'], ['three-rest/cr', 'rings'],
  ['dbl-lead/aa', 'rings'], ['syncope/ct', 'saws'], ['charleston/aa', 'pads'], ['half-time/aa', 'lasers'],
  ['backbeat/cr', 'mixed'], ['tresillo~sync', 'spikes'],
];

// ---------------------------------------------------------------- recipes

function recipe(p: Omit<Phrase, 'density' | 'firstOnset' | 'family'> & { family?: string }): Phrase {
  const ons = onsets(p.rhythm);
  return { family: 'recipe', ...p, density: ons.length / p.beats, firstOnset: ons[0] ?? p.beats };
}

const frag = (ctx: PhraseCtx, ops: Op[], rel: number[], shardPlaced = false, exitG?: 1 | -1): Frag => ({
  ops, exit: { ...ctx.entry, g: exitG ?? ctx.entry.g }, presses: rel.map((r) => ctx.b0 + r), shardPlaced,
});

const RECIPES: Phrase[] = [
  // up onto a raised step, hop a spike on it, drop off. Secret: an extra
  // on-beat hop on the step reaches a shard (the level-1 proven line).
  recipe({
    id: 'run-step-hop', mode: 'runner', beats: 4, difficulty: 2, tags: ['steps', 'spikes', 'shard'], rhythm: 'x...x...',
    needs: { g: 1, mini: false, maxSlackTiles: 0.95 }, exitG: (g) => g, shardSlot: true,
    make(ctx) {
      const b = ctx.b0;
      const ops: Op[] = [(L) => {
        L.at(b).jump('step', { len: 3 });
        L.at(b + 2).jump(ctx.variant % 2 ? 'saw' : 'spike', { y: 1 });
      }];
      let placed = false;
      if (ctx.shard !== null) {
        const idx = ctx.shard;
        ops.push((L) => { L.at(b + 1).cue('press', 'jump', { secret: true }); L.at(b + 1.5).shard(idx, { y: 4.1 }); });
        placed = true;
      }
      return frag(ctx, ops, [0, 2], placed);
    },
  }),
  // the shard fallback: one spike on the downbeat, then a free bar where an
  // extra jump on beat 3 reaches the shard (works at any size, speed, tempo)
  recipe({
    id: 'run-shard-hop', mode: 'runner', beats: 4, difficulty: 1, tags: ['spikes', 'shard', 'breather', 'mini'], rhythm: 'x.......',
    needs: { g: 1 }, exitG: (g) => g, shardSlot: true,
    make(ctx) {
      const b = ctx.b0;
      const mini = ctx.env.mini;
      const ops: Op[] = [(L) => {
        if (mini) { L.at(b).jump('none'); L.at(b + hazardAt(true)).spike({ y: 0, scale: 0.6 }); } else L.at(b).jump('spike');
      }];
      let placed = false;
      if (ctx.shard !== null && ctx.entry.g === 1) {
        const idx = ctx.shard;
        const air = jumpAir(mini);
        ops.push((L) => { L.at(b + 2).cue('press', 'jump', { secret: true }); L.at(b + 2 + air / 2).shard(idx, { y: mini ? 1.66 : 2.75 }); });
        placed = true;
      }
      return frag(ctx, ops, [0], placed);
    },
  }),
  // two-step staircase and back down
  recipe({
    id: 'run-stairs', mode: 'runner', beats: 8, difficulty: 3, tags: ['steps', 'spikes'], rhythm: 'x...x...x...x...',
    needs: { g: 1, mini: false, maxSlack: 0.25 }, exitG: (g) => g, shardSlot: false,
    make(ctx) {
      const b = ctx.b0;
      return frag(ctx, [(L) => {
        L.at(b).jump('step', { len: 2.5 });
        L.at(b + 2).jump('step', { y: 1, h: 1, len: 3 });
        L.at(b + 4).jump('spike', { y: 2 });
        L.at(b + 6).jump(ctx.variant % 2 ? 'spike2' : 'spike');
      }], [0, 2, 4, 6]);
    },
  }),
  // bobbing platform: land on it, jump off it over a spike
  recipe({
    id: 'run-moving', mode: 'runner', beats: 4, difficulty: 3, tags: ['moving', 'spikes'], rhythm: 'x...x...',
    needs: { g: 1, mini: false }, exitG: (g) => g, shardSlot: false,
    make(ctx) {
      const b = ctx.b0;
      return frag(ctx, [(L) => {
        L.at(b).jump('none');
        L.at(b + 0.5).platform(b + 2.5, { y: 0, h: 1.2, move: { amp: 0.5, periodBeats: 2, phaseBeats: b + 0.5, shape: 'smooth' } });
        L.at(b + 2).jump(ctx.variant % 2 ? 'halfspike' : 'spike', { y: 1.2 });
      }], [0, 2]);
    },
  }),
  // two bobbing platforms in counter-phase
  recipe({
    id: 'run-moving-pair', mode: 'runner', beats: 8, difficulty: 4, tags: ['moving', 'spikes', 'pits'], rhythm: 'x...x...x...x...',
    needs: { g: 1, mini: false }, exitG: (g) => g, shardSlot: false,
    make(ctx) {
      const b = ctx.b0;
      return frag(ctx, [(L) => {
        L.at(b).jump('none');
        L.at(b + 0.5).platform(b + 2.5, { y: 0, h: 1.2, move: { amp: 0.5, periodBeats: 2, phaseBeats: b + 0.5, shape: 'smooth' } });
        L.at(b + 2).jump('none', { y: 1.2 });
        L.at(b + 2.5).platform(b + 4.5, { y: 0, h: 1.2, move: { amp: 0.5, periodBeats: 2, phaseBeats: b + 2.5, shape: 'smooth' } });
        L.at(b + 4).jump('spike', { y: 1.2 });
        L.at(b + 6).jump('pit');
      }], [0, 2, 4, 6]);
    },
  }),
  // gravity portal on the "and": fall up to the ceiling
  recipe({
    id: 'run-grav-up', mode: 'runner', beats: 2, difficulty: 3, tags: ['gravity', 'ceiling', 'breather'], rhythm: '....',
    needs: { g: 1, minCeil: 6.5, maxCeil: 8 }, exitG: () => -1, shardSlot: false,
    make(ctx) {
      const b = ctx.b0;
      return frag(ctx, [(L) => { L.at(b + 0.5).portal({ gravity: 'reverse' }); }], [], false, -1);
    },
  }),
  recipe({
    id: 'run-grav-down', mode: 'runner', beats: 2, difficulty: 3, tags: ['gravity', 'ceiling', 'breather'], rhythm: '....',
    needs: { g: -1, minCeil: 6.5, maxCeil: 8 }, exitG: () => 1, shardSlot: false,
    make(ctx) {
      const b = ctx.b0;
      return frag(ctx, [(L) => { L.at(b + 0.5).portal({ gravity: 'normal' }); }], [], false, 1);
    },
  }),
  // jump + flip ring: call and response that turns the world upside down
  recipe({
    id: 'run-flip-ring-up', mode: 'runner', beats: 2, difficulty: 4, tags: ['gravity', 'rings', 'ceiling'], rhythm: 'xx..',
    needs: { g: 1, minCeil: 6.5, maxCeil: 8, mini: false }, exitG: () => -1, shardSlot: false,
    make(ctx) {
      const b = ctx.b0;
      return frag(ctx, [(L) => {
        L.at(b).jump('none');
        L.at(b + 0.5).ring('flip', { y: 2.8, dx: 0.35 });
        L.at(b + 1).spike({ count: 2 });
      }], [0, 0.5], false, -1);
    },
  }),
  recipe({
    id: 'run-flip-ring-down', mode: 'runner', beats: 2, difficulty: 4, tags: ['gravity', 'rings', 'ceiling'], rhythm: 'xx..',
    needs: { g: -1, minCeil: 6.5, maxCeil: 8, mini: false }, exitG: () => 1, shardSlot: false,
    make(ctx) {
      const b = ctx.b0;
      const c = ctx.env.ceil;
      return frag(ctx, [(L) => {
        L.at(b).jump('none', { ceil: c });
        L.at(b + 0.5).ring('flip', { y: c - 2.8, dx: 0.35 });
        L.at(b + 1).spike({ y: c, dir: -1, count: 2 });
      }], [0, 0.5], false, 1);
    },
  }),
  // a breather: an empty bar-half to let the music speak
  recipe({
    id: 'run-rest', mode: 'runner', beats: 2, difficulty: 1, tags: ['breather'], rhythm: '....',
    needs: {}, exitG: (g) => g, shardSlot: false,
    make(ctx) { return frag(ctx, [], []); },
  }),
];

function build(): Phrase[] {
  const out: Phrase[] = [];
  const seen = new Set<string>();
  for (const [mid, pal] of PAIRS) {
    const m = MOTIFS.find((x) => x.id === mid);
    if (!m) continue;
    for (const form of ['normal', 'inv'] as const) {
      if (form === 'inv' && !(pal === 'spikes' || pal === 'saws' || pal === 'rings' || pal === 'dash' || pal === 'lasers')) continue;
      const p = motifPhrase(m, pal, form);
      if (p && !seen.has(p.id)) { seen.add(p.id); out.push(p); }
    }
  }
  return [...out, ...RECIPES];
}

export const RUNNER_PHRASES: readonly Phrase[] = build();

export type { LevelBuilder };
