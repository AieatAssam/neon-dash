/**
 * Endless mode on the loopable 'endless-grid' song.
 *
 * The stream is a sequence of 16-bar chunks (4 blocks, half a song loop).
 * Chunk i is a pure function of (seed, i, state) where `state` is the exit
 * state of chunk i-1 (mode, size, novelty memory), so the stream is
 * deterministic for a seed and chunks chain: every block starts and ends at
 * rest on the floor, so a chunk only needs the previous chunk's mode and size
 * to open with the right portals.
 *
 * Integration (no sim change): the app plays a normal Level built from the
 * chunks so far (`EndlessStream.level`), and when the player nears its end it
 * appends a chunk and moves the running Run onto the longer level with
 * `migrateRun` (snapshot -> new Run -> restore, remapping the per-object and
 * per-cue flags by identity). Audio: `audioChartFor(level)` is the 32-bar
 * endless-grid chart, which the engine loops gaplessly while song time keeps
 * counting up, so the sim's beat grid lines up with the music forever.
 */
import type { Level, PlayMode } from '../sim/level';
import type { SongChart } from '../sim/song';
import { CHUNK_BEATS, endlessBase } from './light';
import {
  assignShards, BLOCK_BEATS, distinctPhrases, emitLevel, ensureShards, fillAll, newFillCtx, NO_MODIFIER, planBlocks, TIER_DIFFICULTY, verifyRepair,
  type BlockFill, type Modifier,
} from './assemble';
import type { Tier } from './types';

export { ENDLESS_SONG_ID, CHUNK_BARS, CHUNK_BEATS, audioChartFor, migrateRun } from './light';

/** Exit state of a chunk (plain data, serialisable). */
export interface EndlessState {
  /** Index of the next chunk. */
  next: number;
  mode: PlayMode;
  mini: boolean;
  /** Novelty memory: phrase id -> recent start beats (last 16 bars only). */
  recent: Array<[string, number[]]>;
  variants: Array<[string, number]>;
}

export interface EndlessChunk {
  index: number;
  start: number;
  end: number;
  fills: BlockFill[];
  /** Exit state (feed it to the next chunk). */
  state: EndlessState;
  repairs: number;
  fallbacks: number;
  verified: boolean;
  distinctPhrases: number;
  ms: number;
}

export const ENDLESS_START: EndlessState = { next: 0, mode: 'runner', mini: false, recent: [], variants: [] };

const base = endlessBase;

/** The endless song chart unrolled to cover `bars` bars (the sim's view; audio loops the base chart). */
export function endlessSong(bars: number): SongChart {
  const b = base();
  const sections = [];
  for (let k = 0; k * b.lengthBars < bars; k++) {
    for (const s of b.sections) {
      const startBar = s.startBar + k * b.lengthBars;
      if (startBar >= bars) break;
      sections.push({ ...s, name: k ? `${s.name} ${k + 1}` : s.name, startBar, endBar: Math.min(bars, s.endBar + k * b.lengthBars) });
    }
  }
  return { ...b, lengthBars: bars, sections };
}

/** Difficulty ramp: tier, curve bias and speed boost for chunk i. */
export function endlessRamp(i: number): { tier: Tier; bias: number; speedBoost: number } {
  return {
    tier: 'normal',
    bias: Math.min(3.5, -1 + 0.45 * i),
    speedBoost: i >= 10 ? 0.2 : i >= 4 ? 0.1 : 0,
  };
}

/** Rotate the mode pool so consecutive chunks favour different modes. */
const ROTATION: PlayMode[][] = [
  ['runner', 'jet', 'hop'],
  ['runner', 'flip', 'zig', 'jet'],
  ['runner', 'hop', 'flip', 'zig'],
  ['runner', 'jet', 'zig', 'hop', 'flip'],
];

/**
 * Generate chunk `index` of the endless stream for `seed`, continuing from
 * `state` (the previous chunk's exit; ENDLESS_START for chunk 0). Chunk 0
 * holds the level's three shards and starts with the usual 8-beat lead-in.
 */
export function endlessSegment(seed: number, index: number, state: EndlessState = ENDLESS_START, o: { verify?: 'bot' | 'full' | 'none'; modifier?: Modifier } = {}): EndlessChunk {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  if (state.next !== index) throw new Error(`endless: state is for chunk ${state.next}, not ${index}`);
  const start = index * CHUNK_BEATS;
  const end = start + CHUNK_BEATS;
  const song = endlessSong(end / 4);
  const ramp = endlessRamp(index);
  const modifier = o.modifier ?? NO_MODIFIER;
  const modes = index === 0 ? ['runner', 'jet', 'hop'] as PlayMode[] : ROTATION[index % ROTATION.length];
  const blocks = planBlocks({
    song, endBeat: end, fromBeat: start, tier: ramp.tier, seed: seed ^ (index * 0x9e37), modifier, modes, bias: ramp.bias,
    leadIn: 8, startBlockIndex: index * (CHUNK_BEATS / BLOCK_BEATS), prevMode: state.mode, prevMini: state.mini,
    speedBoost: ramp.speedBoost, progressOf: () => Math.min(1, index / 12),
  });
  const shards = index === 0;
  if (shards) assignShards(blocks);
  const f = newFillCtx(ramp.tier, song.bpm, modifier);
  for (const [id, us] of state.recent) f.lastUsed.set(id, us.slice());
  for (const [id, v] of state.variants) f.lastVariant!.set(id, v);
  const { fills, fallbacks } = fillAll(blocks, f, seed ^ (index * 0x51f1));
  if (shards) ensureShards(fills, f, seed);
  const meta = { id: `endless-${seed}-chunk-${index}`, name: 'ENDLESS', song, difficulty: TIER_DIFFICULTY[ramp.tier], endBeat: end };
  // chunks are checked on their own: the bot starts at the chunk start, at rest (see runFrom)
  const { repairs, verified } = verifyRepair(fills, f, {
    seed: seed ^ index, tier: ramp.tier, verify: o.verify ?? 'bot', emit: (fs) => emitLevel(meta, fs), fromBeat: index === 0 ? 0 : start - 0.5, shards,
  });
  const last = fills[fills.length - 1].spec;
  const recent: Array<[string, number[]]> = [];
  for (const [id, us] of f.lastUsed) {
    const keep = us.filter((u) => u >= end - 64);
    if (keep.length) recent.push([id, keep]);
  }
  const variants: Array<[string, number]> = [...(f.lastVariant ?? new Map())].filter(([id]) => recent.some(([r]) => r === id));
  return {
    index, start, end, fills, repairs, fallbacks, verified, distinctPhrases: distinctPhrases(fills),
    state: { next: index + 1, mode: last.mode, mini: last.mini, recent, variants },
    ms: (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0,
  };
}

/** Build the playable Level for a run of consecutive chunks (starting at chunk 0). */
export function endlessLevel(seed: number, chunks: EndlessChunk[], name = 'ENDLESS'): Level {
  if (!chunks.length || chunks[0].index !== 0) throw new Error('endless: chunks must start at chunk 0');
  const end = chunks[chunks.length - 1].end;
  const song = endlessSong(end / 4);
  const fills = chunks.flatMap((c) => c.fills);
  return emitLevel({ id: `endless-${seed}`, name, song, difficulty: TIER_DIFFICULTY.normal, endBeat: end, accent: '#2bf3ff' }, fills);
}

/** The endless stream for a seed: grows chunk by chunk. */
export class EndlessStream {
  readonly chunks: EndlessChunk[] = [];
  level: Level;
  constructor(readonly seed: number, initialChunks = 3, readonly o: { verify?: 'bot' | 'full' | 'none' } = {}) {
    for (let i = 0; i < Math.max(1, initialChunks); i++) this.push();
    this.level = endlessLevel(seed, this.chunks);
  }

  private push(): EndlessChunk {
    const prev = this.chunks[this.chunks.length - 1];
    const c = endlessSegment(this.seed, this.chunks.length, prev ? prev.state : ENDLESS_START, this.o);
    this.chunks.push(c);
    return c;
  }

  /**
   * Make sure the level reaches `aheadBeats` past `beat`. Returns true if it
   * grew (then migrate the running Run with migrateRun(run, stream.level)).
   */
  ensure(beat: number, aheadBeats = CHUNK_BEATS): boolean {
    let grew = false;
    while (this.chunks[this.chunks.length - 1].end < beat + aheadBeats) { this.push(); grew = true; }
    if (grew) this.level = endlessLevel(this.seed, this.chunks);
    return grew;
  }
}

