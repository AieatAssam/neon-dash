/**
 * Assembler: seed + song chart + difficulty curve -> a normal `Level`.
 *
 * 1. The song is cut into 4-bar BLOCKS (16 beats). A block has one mode,
 *    size, speed and corridor. Mode portals only sit on block starts (4-bar
 *    boundaries, preferably 8-bar), speed changes only at section starts
 *    (drops speed up, breaks calm down), checkpoints come from sections.
 * 2. Each block is filled with phrases (2/4/8 beats, aligned to their own
 *    length) by a small depth-first search: entry/exit contracts (gravity,
 *    size, speed, ceiling, first onset after a portal), novelty (no phrase
 *    twice within 16 bars except a deliberate A-A' variation right after
 *    itself), the difficulty target from the curve, density from section
 *    energy, rhythm-family variety and the daily modifier.
 * 3. Every block starts and ends at rest (on the floor, normal gravity), so
 *    blocks are independent: a block that fails verification is re-filled
 *    alone with a new seed and the failing phrase banned (local repair).
 * 4. Three shards are requested from blocks spread over the level and hidden
 *    on secret lines of phrases that have a shard slot.
 */
import { LevelBuilder } from '../sim/dsl';
import type { Level, PlayMode } from '../sim/level';
import { mulberry32 } from '../sim/rng';
import { chartLengthBeats, type SectionKind, type SongChart } from '../sim/song';
import { sizeOf, msToBeats, type ModelState } from './model';
import { MODE_CEIL, PHRASES } from './patterns/index';
import type { BlockEnv, Frag, Op, Phrase, Tag, Tier } from './types';
import { fitBlock } from './patterns/fitted';
import { cueBotCheck, secretShards, windowCheck } from './verify';

export const BLOCK_BEATS = 16;

/** Survival target (ms) per tier: what the window check enforces. */
export const TIER_WINDOW_MS: Record<Tier, number> = { easy: 90, normal: 90, hard: 70 };
/** Level.difficulty written per tier (the validator maps <= 3 to ±90 ms, above to ±70 ms). */
export const TIER_DIFFICULTY: Record<Tier, number> = { easy: 2, normal: 3, hard: 6 };

export interface Modifier {
  id: 'mirror-gravity' | 'mini-madness' | 'speed-up' | 'laser-show' | 'no-pads' | 'hop-only' | 'double-time' | 'flip-frenzy' | 'none';
  label: string;
}

export interface BlockSpec {
  index: number;
  start: number;
  end: number;
  mode: PlayMode;
  mini: boolean;
  speed: number;
  ceil: number;
  /** Runner block with a ceiling where gravity may flip. */
  gravity: boolean;
  kind: SectionKind;
  energy: number;
  /** Target phrase difficulty. */
  target: number;
  /** Beats of silence at the block start (the level's lead-in). */
  leadIn: number;
  /** A mode portal opens this block. */
  modePortal: boolean;
  /** A size portal opens this block. */
  sizePortal?: boolean;
  /** Shard index this block should try to hide. */
  shard: number | null;
  /** The next block keeps the mode: its first press may come up to T before this block ends. */
  intrude?: boolean;
  /** The next block opens with a portal: the last press must leave the player landed (runner) before the end. */
  quietTail?: boolean;
}

export interface Slot {
  phrase: Phrase;
  b0: number;
  variant: number;
  frag: Frag;
  /** Deliberate A-A' repetition of the previous phrase. */
  repeat: boolean;
}

export interface BlockFill {
  spec: BlockSpec;
  slots: Slot[];
  /** Block-level fitted geometry (Hop / Flip / Jet / Zig). */
  extra: Op[];
  /** Shard index hidden in this block, or null. */
  shardPlaced: number | null;
}

export interface GenOptions {
  id: string;
  name: string;
  song: SongChart;
  seed: number;
  tier: Tier;
  modifier?: Modifier;
  /** Allowed modes (default: by tier). */
  modes?: PlayMode[];
  /** Target difficulty offset added to the curve. */
  bias?: number;
  /** Verification at generation time: bot (cue bot run), full (+ window check), none. */
  verify?: 'bot' | 'full' | 'none';
  accent?: string;
  /** Level end beat (default: song length minus one bar). */
  endBeat?: number;
  /** Lead-in beats without cues (default 8). */
  leadIn?: number;
}

export interface GenInfo {
  seed: number;
  tier: Tier;
  modifier: Modifier;
  blocks: Array<{ start: number; mode: PlayMode; mini: boolean; speed: number; gravity: boolean; kind: SectionKind; phrases: string[] }>;
  repairs: number;
  /** Blocks that could not be filled and became rest blocks. */
  fallbacks: number;
  ms: number;
  /** Distinct non-rest phrases used. */
  distinctPhrases: number;
  /** Passed the generation-time checks (cue bot, secret lines, and the window check for verify 'full'). */
  verified: boolean;
}

export interface Generated { level: Level; info: GenInfo; fills: BlockFill[] }

/** Debug logging switch (scripts/gen-preview.ts turns it on). */
export const DEBUG = { on: false, log: (m: string) => { console.log(m); } };

export const NO_MODIFIER: Modifier = { id: 'none', label: '' };

// ------------------------------------------------------------------ helpers

type Rand = () => number;
const pick = <T>(r: Rand, xs: readonly T[]): T => xs[Math.floor(r() * xs.length) % xs.length];

export function hashMix(...xs: number[]): number {
  let h = 0x9e3779b9;
  for (const x of xs) {
    h ^= x >>> 0;
    h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
    h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
    h ^= h >>> 16;
  }
  return h >>> 0;
}

/** Highest scroll speed: phrases are proven (src/gen/proof.ts) at 0.9 .. 1.4. */
export const MAX_SPEED = 1.4;

export const DEFAULT_MODES: Record<Tier, PlayMode[]> = {
  easy: ['runner', 'jet', 'hop', 'flip'],
  normal: ['runner', 'jet', 'hop', 'flip', 'zig'],
  hard: ['runner', 'jet', 'hop', 'flip', 'zig'],
};

/** Difficulty curve: base per tier, raised by section energy and progress, lowered in breaks. */
export function curveTarget(tier: Tier, energy: number, kind: SectionKind, progress: number, bias = 0): number {
  const base = { easy: 2.2, normal: 3.4, hard: 5.2 }[tier];
  const spread = { easy: 1.8, normal: 2.6, hard: 3.2 }[tier];
  let t = base + spread * energy + 0.8 * progress + bias;
  if (kind === 'break') t -= 1.5;
  if (kind === 'intro') t -= 0.8;
  if (kind === 'outro') t -= 0.5;
  return Math.max(1, Math.min(10, t));
}

/** Speed per section kind and tier (only changed at section starts). */
export function sectionSpeed(tier: Tier, kind: SectionKind, energy: number, r: Rand): number {
  const drop = { easy: [1.1, 1.1], normal: [1.2, 1.3], hard: [1.3, 1.4] }[tier];
  switch (kind) {
    case 'drop': return pick(r, drop) + (energy >= 1 && tier !== 'easy' ? 0.1 * Math.floor(r() * 2) : 0);
    case 'build': return tier === 'hard' ? 1.2 : 1.1;
    case 'break': return tier === 'hard' ? 1.0 : 0.9;
    default: return 1.0;
  }
}

function effDifficulty(p: Phrase, spec: BlockSpec): number {
  return p.difficulty + (spec.speed - 1) * 5 + (spec.mini ? 0.5 : 0);
}

const MODEL_REST = (spec: BlockSpec, g: 1 | -1): ModelState => ({
  y: g === 1 ? 0 : spec.ceil - sizeOf(spec.mini), vy: 0, g, holding: false,
});

// ------------------------------------------------------------------ planning

/** Plan block properties (modes, speeds, size, gravity) for a song. */
export function planBlocks(o: {
  song: SongChart; endBeat: number; tier: Tier; seed: number; modifier: Modifier; modes: PlayMode[]; bias: number; leadIn: number;
  /** Endless chunks: plan [fromBeat, endBeat) only, continuing from the previous chunk's exit. */
  fromBeat?: number; startBlockIndex?: number; prevMode?: PlayMode; prevMini?: boolean;
  /** Added to every section speed (capped at the proven maximum). */
  speedBoost?: number;
  progressOf?: (beat: number) => number;
}): BlockSpec[] {
  const { song, endBeat, tier, modifier } = o;
  const r = mulberry32(hashMix(o.seed, 0x51ab));
  const bpb = song.beatsPerBar;
  const blocks: BlockSpec[] = [];
  let modes = o.modes;
  if (modifier.id === 'hop-only') modes = ['hop'];
  const used = new Map<PlayMode, number>();
  let prevMode: PlayMode = o.prevMode ?? 'runner';
  let speed = 1;
  let sectionIdx = -1;
  // a "segment" (usually 8 bars) shares one mode
  let segLeft = 0;
  let segMode: PlayMode = 'runner';
  for (let start = o.fromBeat ?? 0, i = 0; start < endBeat - 1e-9; start += BLOCK_BEATS, i++) {
    const end = Math.min(endBeat, start + BLOCK_BEATS);
    const bar = start / bpb;
    let si = 0;
    for (let k = song.sections.length - 1; k >= 0; k--) if (bar >= song.sections[k].startBar) { si = k; break; }
    const sec = song.sections[si];
    const newSection = si !== sectionIdx;
    if (newSection) {
      sectionIdx = si;
      segLeft = 0;
    }
    // speed only changes on a real section start (sections shorter than a block, or
    // starting mid-block, keep the running speed)
    if (newSection && Math.abs(sec.startBar * bpb - start) < 1e-9) {
      speed = sectionSpeed(tier, sec.kind, sec.energy, r);
      if (modifier.id === 'speed-up') speed = Math.round(speed * 1.2 * 10) / 10;
      if (o.speedBoost) speed = Math.round((speed + o.speedBoost) * 10) / 10;
      speed = Math.min(MAX_SPEED, speed);
    }
    const progress = o.progressOf ? o.progressOf(start) : start / Math.max(1, endBeat);
    const isFirst = i === 0 && (o.startBlockIndex ?? 0) === 0;
    // choose the mode at segment starts
    if (segLeft <= 0) {
      const secBlocksLeft = Math.ceil((sec.endBar * bpb - start) / BLOCK_BEATS);
      segLeft = secBlocksLeft >= 2 && r() < 0.75 ? 2 : 1;
      if (isFirst) segMode = modes.includes('runner') ? 'runner' : modes[0];
      else if (end - start < BLOCK_BEATS) segMode = prevMode; // short tail block: no portal
      else {
        let pool: PlayMode[] = modes.filter((m) => m !== prevMode || modes.length === 1);
        if (sec.kind === 'intro' && modes.includes('runner')) pool = ['runner'];
        if (sec.kind === 'break') {
          const calm = pool.filter((m) => m === 'jet' || m === 'runner' || m === 'hop');
          if (calm.length) pool = calm;
        }
        if (modifier.id === 'flip-frenzy' && sec.kind === 'drop' && modes.includes('flip')) pool = ['flip'];
        if (tier === 'easy') pool = pool.filter((m) => m !== 'zig');
        if (!pool.length) pool = modes.slice();
        // least used first, with some randomness
        pool.sort((a, b) => (used.get(a) ?? 0) - (used.get(b) ?? 0) + (r() - 0.5) * 1.5);
        // runner stays the backbone: favour it every other segment
        if (prevMode !== 'runner' && modes.includes('runner') && r() < 0.45 && sec.kind !== 'drop') segMode = 'runner';
        else segMode = pool[0];
      }
    }
    segLeft--;
    const mode = segMode;
    used.set(mode, (used.get(mode) ?? 0) + 1);
    // size and gravity
    const canMini = mode !== 'zig' || tier === 'hard';
    let mini = false;
    if (modifier.id === 'mini-madness') mini = mode !== 'zig';
    else if (canMini && !isFirst && sec.kind !== 'intro' && r() < (tier === 'easy' ? 0.08 : 0.18)) mini = true;
    let gravity = false;
    if (mode === 'runner' && !mini && !isFirst) {
      if (modifier.id === 'mirror-gravity') gravity = true;
      else if (tier !== 'easy' && r() < 0.2) gravity = true;
    }
    const ceil = mode === 'runner' ? (gravity ? 7 : Infinity) : MODE_CEIL[mode];
    blocks.push({
      index: (o.startBlockIndex ?? 0) + i, start, end, mode, mini, speed, ceil, gravity, kind: sec.kind, energy: sec.energy,
      target: curveTarget(tier, sec.energy, sec.kind, progress, o.bias), leadIn: isFirst ? o.leadIn : 0,
      modePortal: !isFirst && mode !== prevMode, shard: null,
    });
    prevMode = mode;
  }
  for (let i = 0; i < blocks.length; i++) blocks[i].sizePortal = blocks[i].mini !== (i ? blocks[i - 1].mini : !!o.prevMini);
  for (let i = 0; i < blocks.length; i++) {
    const nx = blocks[i + 1];
    // the last block of a plan may be followed by anything (endless chunks): be conservative
    blocks[i].intrude = !nx || nx.mode === blocks[i].mode;
    blocks[i].quietTail = !nx || nx.mode !== blocks[i].mode || nx.mini !== blocks[i].mini || nx.speed !== blocks[i].speed;
  }
  return blocks;
}

// ------------------------------------------------------------------ filling

export interface FillCtx {
  tier: Tier;
  bpm: number;
  modifier: Modifier;
  /** phrase id -> last start beat (novelty memory, shared across blocks). */
  lastUsed: Map<string, number[]>;
  banned: Set<string>;
  /** Survival slack in beats (tier window + margin at this tempo). */
  slack: number;
  /** phrase id -> variant last used (a re-use must take another variant). */
  lastVariant?: Map<string, number>;
  /** Relaxed novelty (later passes): a phrase from this many beats ago may return as a varied form (other variant). 0 = strict. */
  relax?: number;
}

function blockEnv(spec: BlockSpec, f: FillCtx): BlockEnv {
  const slackMs = TIER_WINDOW_MS[f.tier] + 20;
  return { mode: spec.mode, mini: spec.mini, speed: spec.speed, ceil: spec.ceil, bpm: f.bpm, slack: msToBeats(slackMs, f.bpm), slackMs, tier: f.tier };
}

/** Static entry contract of a phrase against a block (mode, gravity, size, speed, ceiling, tempo slack). */
export function phraseFits(p: Phrase, spec: Pick<BlockSpec, 'mode' | 'mini' | 'speed' | 'ceil' | 'gravity'>, slack: number, g: 1 | -1 = 1): boolean {
  if (p.mode !== spec.mode) return false;
  const n = p.needs;
  if (n.g !== undefined && n.g !== g) return false;
  if (n.mini !== undefined && n.mini !== spec.mini) return false;
  if (n.minSpeed !== undefined && spec.speed < n.minSpeed) return false;
  if (n.maxSpeed !== undefined && spec.speed > n.maxSpeed) return false;
  if (n.minCeil !== undefined && !(spec.ceil >= n.minCeil)) return false;
  if (n.maxCeil !== undefined && !(spec.ceil <= n.maxCeil)) return false;
  if (n.maxSlack !== undefined && slack > n.maxSlack) return false;
  if (n.maxSlackTiles !== undefined && slack * 4 * spec.speed > n.maxSlackTiles) return false;
  if (spec.mode === 'runner' && !spec.gravity && p.tags.includes('gravity')) return false;
  return true;
}

function eligible(p: Phrase, spec: BlockSpec, f: FillCtx, g: 1 | -1, rem: number, offset: number): boolean {
  if (p.mode !== spec.mode) return false;
  if (p.beats > rem + 1e-9) return false;
  // align to the phrase's own length (8 on 8, 4 on 4, 2 on 2)
  const align = Math.min(p.beats, 8);
  if (Math.abs(offset / align - Math.round(offset / align)) > 1e-9) return false;
  if (!phraseFits(p, spec, f.slack, g)) return false;
  if (f.modifier.id === 'no-pads' && p.tags.includes('pads')) return false;
  if (f.banned.has(p.id)) return false;
  if (f.tier === 'easy' && p.difficulty > 6) return false;
  return true;
}

function scorePhrase(p: Phrase, spec: BlockSpec, f: FillCtx, prev: Slot | undefined, r: Rand, g: 1 | -1 = 1): number {
  let s = Math.abs(effDifficulty(p, spec) - spec.target);
  // density follows energy
  const wantDensity = 0.35 + 0.55 * spec.energy;
  s += Math.abs(p.density - wantDensity) * 2;
  if (spec.kind === 'break' && p.tags.includes('breather')) s -= 1;
  if (p.tags.includes('breather') && spec.kind === 'drop') s += 2;
  if (p.id === 'run-rest') s += spec.kind === 'break' || spec.kind === 'outro' ? 1 : 4;
  // variety: different rhythm family and tags from the previous phrase
  if (prev && prev.phrase.family === p.family) s += 1;
  if (prev && prev.phrase.tags[0] === p.tags[0]) s += 0.6;
  if (spec.shard !== null && p.shardSlot) s -= 3;
  if (f.modifier.id === 'laser-show' && p.tags.includes('lasers')) s -= 2.5;
  if (f.modifier.id === 'double-time') s -= p.density * 2;
  if (spec.mode === 'runner' && spec.gravity && p.needs.g === -1) s -= 0.8; // make gravity blocks actually invert
  if (spec.mode === 'runner' && spec.gravity && f.modifier.id === 'mirror-gravity' && p.needs.g === -1) s -= 2;
  // mirror gravity: flip the world early in every gravity block
  if (spec.mode === 'runner' && spec.gravity && f.modifier.id === 'mirror-gravity' && g === 1 && p.exitG(1) === -1) s -= 3;
  return s + r() * 2.2;
}

/**
 * Fill one block. Depth-first with a small node budget; returns null when
 * nothing fits (the caller falls back to a rest block).
 */
export function fillBlock(spec: BlockSpec, f: FillCtx, seed: number, requireShard = false): BlockFill | null {
  const r = mulberry32(seed);
  const env = blockEnv(spec, f);
  const start = spec.start + spec.leadIn;
  let nodes = 0;
  const slots: Slot[] = [];
  let shardDone = spec.shard === null;
  const localUse = new Map<string, number>();
  // distance to the nearest other use (this block's previous fill does not count)
  const extUse = (id: string, pos: number): number | undefined => {
    let best: number | undefined;
    for (const u of f.lastUsed.get(id) ?? []) {
      if (u >= spec.start && u < spec.end) continue;
      if (best === undefined || Math.abs(pos - u) < Math.abs(pos - best)) best = u;
    }
    return best;
  };
  const localVar = new Map<string, number>();

  const rec = (pos: number, g: 1 | -1, entry: ModelState): boolean => {
    if (pos >= spec.end - 1e-9) return g === 1 && (!requireShard || spec.mode !== 'runner' || shardDone);
    if (++nodes > 400) return false;
    const rem = spec.end - pos;
    const offset = pos - spec.start;
    const prev = slots[slots.length - 1];
    const cands: Array<{ p: Phrase; s: number; repeat: boolean; varied: boolean }> = [];
    for (const p of PHRASES) {
      if (!eligible(p, spec, f, g, rem, offset)) continue;
      if (p.firstOnset < 1 && pos === spec.start && spec.modePortal) continue;
      if (p.firstOnset < 0.5 && pos === spec.start && spec.sizePortal) continue; // never act on a portal's own beat
      let repeat = false;
      let varied = false;
      if (!p.tags.includes('breather')) {
        const ext = extUse(p.id, pos);
        const local = localUse.get(p.id);
        // another block used it within 16 bars: only a relaxed pass may bring it back, as a varied form (other variant)
        if (ext !== undefined && Math.abs(pos - ext) < 64) {
          if (f.relax && Math.abs(pos - ext) >= f.relax && local === undefined) varied = true;
          else continue;
        }
        if (local !== undefined) {
          // deliberate A-A' variation: the same phrase straight after itself, once
          const prev2 = slots[slots.length - 2];
          if (prev && prev.phrase.id === p.id && !(prev2 && prev2.phrase.id === p.id) && !prev.repeat && p.beats <= 4 && r() < 0.5 + 0.3 * spec.energy) repeat = true;
          else continue;
        }
      }
      // the block must end with normal gravity; Jet / Zig blocks end with their landing tail
      const endsBlock = Math.abs(pos + p.beats - spec.end) < 1e-9;
      if (endsBlock && p.exitG(g) !== 1) continue;
      const isLand = p.id === 'jet-land' || p.id === 'zig-land';
      if ((spec.mode === 'jet' || spec.mode === 'zig') && endsBlock !== isLand) continue;
      let s = scorePhrase(p, spec, f, prev, r, g);
      if (repeat) s -= 1.2;
      if (varied) s += 1.5;
      if (g === 1 && p.exitG(1) === -1 && rem - p.beats < 6) s += 3; // no flip-up just to flip straight back
      cands.push({ p, s, repeat, varied });
    }
    if (requireShard && !shardDone) for (const c of cands) if (c.p.shardSlot) c.s -= 100;
    cands.sort((a, b) => a.s - b.s);
    let tries = 0;
    for (const c of cands) {
      if (tries++ >= 5) break;
      const p = c.p;
      const isLast = Math.abs(pos + p.beats - spec.end) < 1e-9;
      const lv = f.lastVariant?.get(p.id) ?? localVar.get(p.id);
      let variant = c.repeat && prev ? (prev.variant + 1) % 4 : Math.floor(r() * 4);
      if (c.varied && lv !== undefined && variant === lv) variant = (lv + 1 + Math.floor(r() * 3)) % 4;
      const wantShard = !shardDone && p.shardSlot ? spec.shard : null;
      const frag = p.make({
        env, b0: pos, entry, land: isLast, variant, shard: wantShard,
      });
      if (!frag) continue;
      // before a portal the runner must have landed (a late last jump would cross it airborne)
      if (isLast && spec.quietTail && spec.mode === 'runner') {
        const airy = p.tags.includes('dash') || p.tags.includes('rings') || p.tags.includes('pads');
        if (frag.presses.some((b) => b > spec.end - (airy ? 2.5 : 1.5) + 1e-9)) continue;
      }
      const before = shardDone;
      if (frag.shardPlaced) shardDone = true;
      slots.push({ phrase: p, b0: pos, variant, frag, repeat: c.repeat || c.varied });
      const prevUse = localUse.get(p.id);
      const prevVar = localVar.get(p.id);
      localUse.set(p.id, pos);
      localVar.set(p.id, variant);
      const g2 = p.exitG(g);
      const fitted = spec.mode !== 'runner';
      const nextEntry: ModelState = fitted ? frag.exit : MODEL_REST(spec, g2);
      if (rec(pos + p.beats, g2, nextEntry)) return true;
      slots.pop();
      if (prevUse === undefined) localUse.delete(p.id); else localUse.set(p.id, prevUse);
      if (prevVar === undefined) localVar.delete(p.id); else localVar.set(p.id, prevVar);
      shardDone = before;
    }
    return false;
  };
  const ok = rec(start, 1, MODEL_REST(spec, 1));
  if (!ok) return null;
  let extra: Op[] = [];
  let shardPlaced: number | null = null;
  if (spec.mode === 'runner') {
    if (slots.some((s) => s.frag.shardPlaced)) shardPlaced = spec.shard;
  } else {
    const fitSlots = slots.filter((s) => s.frag.fit).map((s) => ({ b0: s.b0, beats: s.phrase.beats, plan: s.frag.fit! }));
    const v0 = Math.floor(r() * 4);
    let fb = fitBlock(spec.mode, env, spec.start, spec.end, fitSlots, spec.shard, v0, spec.intrude);
    // the secret line may fit for another variant (candidate order)
    for (let k = 1; k < 4 && fb && spec.shard !== null && !fb.shardPlaced; k++) {
      const fb2 = fitBlock(spec.mode, env, spec.start, spec.end, fitSlots, spec.shard, v0 + k, spec.intrude);
      if (fb2?.shardPlaced) fb = fb2;
    }
    if (!fb) return null;
    extra = fb.ops;
    if (fb.shardPlaced) shardPlaced = spec.shard;
  }
  return { spec, slots, extra, shardPlaced };
}

/** Record an accepted block fill in the novelty memory (replacing whatever filled that block before). */
export function commitFill(f: FillCtx, bf: BlockFill): BlockFill {
  const { start, end } = bf.spec;
  for (const [id, us] of f.lastUsed) f.lastUsed.set(id, us.filter((u) => u < start || u >= end));
  for (const s of bf.slots) {
    const us = f.lastUsed.get(s.phrase.id) ?? [];
    us.push(s.b0);
    f.lastUsed.set(s.phrase.id, us);
    (f.lastVariant ??= new Map()).set(s.phrase.id, s.variant);
  }
  return bf;
}

/** A block of pure rest in the same mode (always valid): the repair of last resort. */
export function restFill(spec: BlockSpec, f: FillCtx): BlockFill {
  const sp: BlockSpec = { ...spec, gravity: false, ceil: spec.mode === 'runner' ? Infinity : spec.ceil, shard: null };
  const restId = { runner: 'run-rest', hop: 'hop-rest', flip: 'flip-rest', jet: 'jet-land', zig: 'zig-land' }[spec.mode];
  const rest = PHRASES.find((p) => p.id === restId)!;
  const env = blockEnv(sp, f);
  const slots: Slot[] = [];
  const entry: ModelState = { y: 0, vy: 0, g: 1, holding: false };
  for (let b = sp.start + sp.leadIn; b < sp.end - 1e-9; b += 2) {
    const frag = rest.make({ env, b0: b, entry, land: false, variant: 0, shard: null })
      ?? { ops: [], exit: entry, presses: [], shardPlaced: false };
    slots.push({ phrase: rest, b0: b, variant: 0, frag, repeat: false });
  }
  let extra: Op[] = [];
  if (sp.mode !== 'runner') {
    const fb = fitBlock(sp.mode, env, sp.start, sp.end, slots.filter((s) => s.frag.fit).map((s) => ({ b0: s.b0, beats: s.phrase.beats, plan: s.frag.fit! })), null, 0, sp.intrude);
    extra = fb?.ops ?? [];
  }
  return { spec: sp, slots, extra, shardPlaced: null };
}

// ------------------------------------------------------------------ emission

export function emitLevel(meta: { id: string; name: string; song: SongChart; difficulty: number; accent?: string; endBeat: number }, fills: BlockFill[]): Level {
  const L = new LevelBuilder({ id: meta.id, name: meta.name, song: meta.song, startMode: fills[0]?.spec.mode ?? 'runner', difficulty: meta.difficulty, accent: meta.accent ?? '#2bf3ff', endBeat: meta.endBeat, author: 'Neon Dash generator', grid: 2, autoCheckpoints: false });
  // practice checkpoints at the section starts inside the level (the level may end before the song does)
  for (const sec of meta.song.sections) {
    const b = sec.startBar * meta.song.beatsPerBar;
    if (sec.startBar > 0 && b < meta.endBeat) L.at(b).checkpoint();
  }
  let mode: PlayMode = fills[0]?.spec.mode ?? 'runner';
  let mini = false;
  let speed = 1;
  for (let i = 0; i < fills.length; i++) {
    const { spec, slots } = fills[i];
    const B = spec.start;
    if (spec.speed !== speed) { L.at(B).speed(spec.speed); speed = spec.speed; }
    if (spec.mode !== mode) { L.at(B).portal({ mode: spec.mode }); mode = spec.mode; }
    if (spec.mini !== mini) { L.at(B).portal({ size: spec.mini ? 'mini' : 'normal' }); mini = spec.mini; }
    if (Number.isFinite(spec.ceil)) L.at(B).corridor(spec.end, spec.ceil);
    for (const s of slots) for (const op of s.frag.ops) op(L);
    for (const op of fills[i].extra) op(L);
  }
  return L.build();
}

// ------------------------------------------------------------------ main entry

export function assignShards(blocks: BlockSpec[]): void {
  const cap = (b: BlockSpec) => (b.mode === 'hop' || b.mode === 'runner') && b.end - b.start - b.leadIn >= 8;
  const n = blocks.length;
  const want = [Math.floor(n * 0.2), Math.floor(n * 0.5), Math.floor(n * 0.8)];
  const taken = new Set<number>();
  want.forEach((w, idx) => {
    for (let d = 0; d < n; d++) {
      for (const k of [w + d, w - d]) {
        if (k < 0 || k >= n || taken.has(k) || !cap(blocks[k])) continue;
        taken.add(k);
        blocks[k].shard = idx;
        return;
      }
    }
  });
}

/** Ensure every shard index 0..2 was placed; force it into a runner block if not. */
export function ensureShards(fills: BlockFill[], f: FillCtx, seed: number): void {
  const placed = new Set<number>();
  for (const bf of fills) if (bf.shardPlaced !== null) placed.add(bf.shardPlaced);
  for (const idx of [0, 1, 2]) {
    if (placed.has(idx)) continue;
    const pref = (i: number) => (fills[i].spec.mode === 'jet' ? 100 : 0) + Math.abs(i - fills.length * (0.2 + 0.3 * idx));
    const order = fills.map((_, i) => i).sort((a, b) => pref(a) - pref(b));
    for (const i of order) {
      const bf = fills[i];
      if (bf.shardPlaced !== null) continue;
      const cap = bf.spec.mode === 'hop' || bf.spec.mode === 'jet' || bf.spec.mode === 'runner';
      if (!cap || bf.spec.end - bf.spec.start - bf.spec.leadIn < 8) continue;
      for (let a = 0; a < 6; a++) {
        const spec = { ...bf.spec, shard: idx };
        f.relax = a >= 2 ? 32 : 0;
        const nf = fillBlock(spec, f, hashMix(seed, i, 0x5a, a), true);
        f.relax = 0;
        if (nf && nf.shardPlaced === idx) { fills[i] = commitFill(f, nf); placed.add(idx); break; }
      }
      if (placed.has(idx)) break;
    }
  }
}

/** Fill planned blocks in order (strict novelty first, then relaxed passes, then a rest block). */
export function fillAll(blocks: BlockSpec[], f: FillCtx, seed: number): { fills: BlockFill[]; fallbacks: number } {
  let fallbacks = 0;
  const fills = blocks.map((b) => {
    for (let a = 0; a < 5; a++) {
      f.relax = [0, 0, 32, 32, 16][a];
      const bf = fillBlock(b, f, hashMix(seed, b.index, a));
      f.relax = 0;
      if (bf) return commitFill(f, bf);
    }
    fallbacks++;
    if (DEBUG.on) DEBUG.log(`fill failed: block ${b.index} ${b.mode} mini=${b.mini} speed=${b.speed} grav=${b.gravity} target=${b.target.toFixed(1)} shard=${b.shard}`);
    return commitFill(f, restFill(b, f));
  });
  return { fills, fallbacks };
}

export interface RepairOptions {
  seed: number;
  tier: Tier;
  verify: 'bot' | 'full' | 'none';
  /** Build the level to check from the fills. */
  emit: (fills: BlockFill[]) => Level;
  /** Start the checks at this beat (earlier beats were checked before). */
  fromBeat?: number;
  /** Check that the three shards are collectable (secret lines). */
  shards: boolean;
}

/**
 * The verify-and-repair loop: run the cue bot (and the window check for
 * 'full'); on a failure, ban the phrase at the failing beat and refill only
 * that block (local repair). Then check the secret lines.
 */
export function verifyRepair(fills: BlockFill[], f: FillCtx, o: RepairOptions): { level: Level; repairs: number; verified: boolean } {
  let level = o.emit(fills);
  let repairs = 0;
  if (o.verify === 'none') return { level, repairs, verified: false };
  const winMs = TIER_WINDOW_MS[o.tier];
  let shardFixes = 0;
  for (let attempt = 0; attempt < 14; attempt++) {
    let failBeat: number | null = null;
    const rep = cueBotCheck(level, o.fromBeat);
    if (!rep.ok) failBeat = rep.failBeat ?? 0;
    else if (o.verify === 'full') {
      const w = windowCheck(level, winMs, { stopAfter: 1 });
      if (w.length) failBeat = w[0].beat;
    }
    if (failBeat === null) {
      // the secret lines: every shard must be collectable by the cue bot playing the secret cues
      const got = o.shards ? secretShards(level) : 7;
      if (got === 7) return { level, repairs, verified: true };
      if (DEBUG.on) DEBUG.log(`shards collected ${got.toString(2)}; placed ${fills.map((bf) => bf.shardPlaced ?? '-').join('')}`);
      if (shardFixes >= 4) break;
      shardFixes++;
      repairs++;
      for (let i = 0; i < fills.length; i++) {
        const sp = fills[i].shardPlaced;
        if (sp === null || got & (1 << sp)) continue;
        fills[i] = commitFill(f, fillBlock({ ...fills[i].spec, shard: null }, f, hashMix(o.seed, i, 0x5ec, attempt)) ?? restFill(fills[i].spec, f));
      }
      ensureShards(fills, f, hashMix(o.seed, 0x5ec, attempt));
      level = o.emit(fills);
      continue;
    }
    repairs++;
    let bi = fills.findIndex((bf) => failBeat! >= bf.spec.start - 0.25 && failBeat! < bf.spec.end + 0.5);
    if (bi < 0) bi = failBeat < fills[0].spec.start ? 0 : fills.length - 1;
    const bf = fills[bi];
    // ban the phrase at the failing beat (if any) and refill this block only (keeping its shard)
    const slot = bf.slots.find((s) => failBeat! >= s.b0 - 0.5 && failBeat! < s.b0 + s.phrase.beats + 0.5);
    if (slot) f.banned.add(slot.phrase.id);
    f.relax = attempt >= 4 ? 16 : attempt >= 2 ? 32 : 0;
    const spec = { ...bf.spec, shard: bf.shardPlaced };
    const nf = attempt < 9 ? fillBlock(spec, f, hashMix(o.seed, bf.spec.index, 0xbad, attempt)) : null;
    f.relax = 0;
    fills[bi] = commitFill(f, nf ?? restFill(bf.spec, f));
    f.banned.clear();
    if (o.shards && fills[bi].shardPlaced === null && bf.shardPlaced !== null) ensureShards(fills, f, hashMix(o.seed, 0xe5, attempt));
    level = o.emit(fills);
  }
  return { level, repairs, verified: false };
}

export function newFillCtx(tier: Tier, bpm: number, modifier: Modifier): FillCtx {
  return { tier, bpm, modifier, lastUsed: new Map(), lastVariant: new Map(), banned: new Set(), slack: msToBeats(TIER_WINDOW_MS[tier] + 20, bpm), relax: 0 };
}

export function distinctPhrases(fills: BlockFill[]): number {
  const ids = new Set<string>();
  for (const bf of fills) for (const s of bf.slots) if (!s.phrase.tags.includes('breather') && s.phrase.id !== 'run-rest') ids.add(s.phrase.id);
  return ids.size;
}

export function blockInfo(fills: BlockFill[]): GenInfo['blocks'] {
  return fills.map((bf) => ({ start: bf.spec.start, mode: bf.spec.mode, mini: bf.spec.mini, speed: bf.spec.speed, gravity: bf.spec.gravity, kind: bf.spec.kind, phrases: bf.slots.map((s) => s.phrase.id + (s.repeat ? "'" : '')) }));
}

const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

/** Generate a whole level for a song. Deterministic in (song, seed, tier, modifier, options). */
export function generate(o: GenOptions): Generated {
  const t0 = now();
  const song = o.song;
  const endBeat = o.endBeat ?? chartLengthBeats(song) - song.beatsPerBar;
  const modifier = o.modifier ?? NO_MODIFIER;
  const modes = o.modes ?? DEFAULT_MODES[o.tier];
  const blocks = planBlocks({ song, endBeat, tier: o.tier, seed: o.seed, modifier, modes, bias: o.bias ?? 0, leadIn: o.leadIn ?? 8 });
  assignShards(blocks);
  const f = newFillCtx(o.tier, song.bpm, modifier);
  const { fills, fallbacks } = fillAll(blocks, f, o.seed);
  ensureShards(fills, f, o.seed);
  const meta = { id: o.id, name: o.name, song, difficulty: TIER_DIFFICULTY[o.tier], accent: o.accent, endBeat };
  const { level, repairs, verified } = verifyRepair(fills, f, { seed: o.seed, tier: o.tier, verify: o.verify ?? 'bot', emit: (fs) => emitLevel(meta, fs), shards: true });
  const info: GenInfo = {
    seed: o.seed, tier: o.tier, modifier, repairs, fallbacks, ms: now() - t0, distinctPhrases: distinctPhrases(fills), verified,
    blocks: blockInfo(fills),
  };
  return { level, info, fills };
}

export type { Tag };
