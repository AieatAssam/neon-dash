/**
 * Compositional proof harness: every phrase is played in isolation, in a
 * block of its mode, twice in a row (so it is also proven against itself
 * as a neighbour), between rest blocks, at the speeds and sizes it may be
 * used with. The offline tests run the full survival-window check on these
 * small levels; the runtime then only needs the cheap junction check (one
 * cue-bot pass over the assembled level) because:
 *   - every block starts and ends at rest (floor, normal gravity, size and
 *     speed fixed for the block), so blocks never interact;
 *   - inside runner blocks every phrase starts and ends grounded with all
 *     its landings before its end, so a phrase never sees its neighbour's
 *     timing errors except through the shared ground state;
 *   - inside Hop / Flip / Jet / Zig blocks the geometry is fitted to the
 *     envelope of the WHOLE block's timing variants (fitBlock), so phrase
 *     junctions are covered by construction.
 */
import type { Level, PlayMode } from '../sim/level';
import type { SongChart } from '../sim/song';
import { BLOCK_BEATS, emitLevel, phraseFits, TIER_WINDOW_MS, type BlockFill, type BlockSpec, type Slot } from './assemble';
import { msToBeats, type ModelState } from './model';
import { fitBlock } from './patterns/fitted';
import { MODE_CEIL, PHRASES, phrase } from './patterns/index';
import type { BlockEnv, Phrase, Tier } from './types';

export function proofSong(bpm: number): SongChart {
  return {
    id: `proof-${bpm}`, title: 'proof', artist: 'Neon Dash', bpm, beatsPerBar: 4, offsetSec: 0, lengthBars: 13, rootMidi: 45,
    scale: [0, 2, 3, 5, 7, 8, 10], progression: [0], synth: 'placeholder',
    sections: [
      { name: 'A', kind: 'verse', startBar: 0, endBar: 4, energy: 0.5 },
      { name: 'B', kind: 'drop', startBar: 4, endBar: 8, energy: 1 },
      { name: 'C', kind: 'outro', startBar: 8, endBar: 13, energy: 0.4 },
    ],
  };
}

export interface ProofCase { phrase: Phrase; speed: number; mini: boolean; bpm: number; variant: number; tier: Tier }

/**
 * Build the isolation level for one phrase. 'skip' = the phrase's contract
 * excludes this context; null = it accepts the context but cannot be built
 * there (the assembler then picks another phrase).
 */
export function proofLevel(c: ProofCase): Level | null | 'skip' {
  const p = c.phrase;
  const song = proofSong(c.bpm);
  const mode: PlayMode = p.mode;
  const inv = p.needs.g === -1 || p.tags.includes('gravity');
  const ceil = mode === 'runner' ? (inv ? 7 : Infinity) : MODE_CEIL[mode];
  const spec: BlockSpec = {
    index: 1, start: BLOCK_BEATS, end: 2 * BLOCK_BEATS, mode, mini: c.mini, speed: c.speed, ceil, gravity: inv, kind: 'drop', energy: 1,
    target: 5, leadIn: 0, modePortal: mode !== 'runner', sizePortal: c.mini, shard: null,
  };
  const slackMs = TIER_WINDOW_MS[c.tier] + 20;
  if (!phraseFits(p, spec, msToBeats(slackMs, c.bpm), p.needs.g === -1 ? -1 : 1)) return 'skip';
  const env: BlockEnv = { mode, mini: c.mini, speed: c.speed, ceil, bpm: c.bpm, slack: msToBeats(slackMs, c.bpm), slackMs, tier: c.tier };
  // slot plan: [lead rest 2] P P ... rests ... [land 2 for jet/zig]
  const restId = { runner: 'run-rest', hop: 'hop-rest', flip: 'flip-rest', jet: 'jet-land', zig: 'zig-land' }[mode];
  const seq: Phrase[] = [];
  let used = 0;
  // after a mode portal the first input waits a beat (the assembler's rule too)
  const lead = p.beats >= 8 ? (p.firstOnset < 1 && mode !== 'runner' ? 8 : 0) : p.beats === 4 ? 4 : 2;
  for (let i = 0; i < lead / 2; i++) seq.push(phrase(restId));
  used += lead;
  // gravity runner phrases need the world flipped first
  if (p.needs.g === -1 && p.mode === 'runner') {
    if (used % 4 !== 0 || p.beats === 8) { /* align below */ }
    seq.length = 0; used = 0;
    seq.push(phrase('run-grav-up'), phrase('run-rest'));
    used = 4;
  }
  const tail = mode === 'jet' || mode === 'zig' ? 2 : 0;
  const reps = Math.max(1, Math.min(2, Math.floor((BLOCK_BEATS - used - tail - (p.exitG(1) === -1 || p.needs.g === -1 ? 2 : 0)) / p.beats)));
  for (let i = 0; i < reps; i++) seq.push(p);
  used += reps * p.beats;
  let g: 1 | -1 = p.needs.g === -1 ? -1 : 1;
  for (let i = 0; i < reps; i++) g = p.exitG(g);
  while (used < BLOCK_BEATS - tail) {
    if (g === -1 && mode === 'runner') { seq.push(phrase('run-grav-down')); g = 1; }
    else if (g === -1 && mode === 'flip') {
      const one = PHRASES.find((q) => q.id === 'flip-spikes:two-down')!;
      seq.push(one); g = 1;
    } else seq.push(phrase(restId));
    used += 2;
  }
  if (tail) seq.push(phrase(restId));
  if (g !== 1) return null;
  // make the slots
  const slots: Slot[] = [];
  let pos = spec.start;
  let entry: ModelState = { y: 0, vy: 0, g: 1, holding: false };
  let gg: 1 | -1 = 1;
  for (let i = 0; i < seq.length; i++) {
    const q = seq[i];
    const isLast = i === seq.length - 1;
    const frag = q.make({ env, b0: pos, entry, land: isLast, variant: q === p ? (c.variant + slots.filter((s) => s.phrase === p).length) % 4 : 0, shard: null });
    if (!frag) return null;
    slots.push({ phrase: q, b0: pos, variant: c.variant, frag, repeat: false });
    gg = q.exitG(gg);
    entry = mode === 'runner' ? { y: 0, vy: 0, g: gg, holding: false } : frag.exit;
    pos += q.beats;
  }
  let extra: BlockFill['extra'] = [];
  if (mode !== 'runner') {
    const fb = fitBlock(mode, env, spec.start, spec.end, slots.filter((s) => s.frag.fit).map((s) => ({ b0: s.b0, beats: s.phrase.beats, plan: s.frag.fit! })), null, 0);
    if (!fb) return null;
    extra = fb.ops;
  }
  const restBlock = (start: number): BlockFill => ({
    spec: { ...spec, index: 0, start, end: start + BLOCK_BEATS, mode: 'runner', mini: false, speed: 1, ceil: Infinity, gravity: false, modePortal: false },
    slots: [], extra: [], shardPlaced: null,
  });
  const fills: BlockFill[] = [restBlock(0), { spec, slots, extra, shardPlaced: null }, restBlock(2 * BLOCK_BEATS)];
  return emitLevel({ id: `proof-${p.id}`, name: p.id, song, difficulty: c.tier === 'hard' ? 6 : 3, endBeat: 48 }, fills);
}

/** Speeds / sizes a phrase is proven at (and may therefore be used at). */
export function proofContexts(p: Phrase): Array<{ speed: number; mini: boolean }> {
  const out: Array<{ speed: number; mini: boolean }> = [];
  for (const mini of [false, true]) {
    if (p.needs.mini !== undefined && p.needs.mini !== mini) continue;
    if (mini && !p.tags.includes('mini') && p.mode !== 'runner') continue;
    for (const speed of [0.9, 1.0, 1.2, 1.4]) out.push({ speed, mini });
  }
  return out;
}
