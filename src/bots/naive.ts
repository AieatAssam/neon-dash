/**
 * Naive reactive player: a first-time player who does NOT know the plan.
 *
 * It never reads the level's cues or the cue bot. It plays from what is on
 * screen, with human reaction and timing noise:
 *  - it "sees" what happens if it does nothing for the next ~0.8 s (the
 *    obstacle in front of it), by stepping a copy of the sim with no input;
 *  - a hazard ahead (spike, saw, wall, laser...): it presses when the hazard is
 *    about two tiles away (it aims the apex over it), with gaussian timing
 *    error;
 *  - a gap: it jumps at the LAST moment, when its feet reach the edge (coyote
 *    time is all the forgiveness it gets);
 *  - pads: it does nothing (pads launch on their own; it does not jump the
 *    obstacles behind a pad);
 *  - rings: it does not know what they are at first: it watches the first
 *    `ringsBeforeTap` rings go by (it learns from the prompt and seeing them),
 *    then taps once inside one (the ring lights up), after a reaction delay;
 *  - timing guide (on in level 1): it also presses when the guide's arrows
 *    meet on a jump cue, as a trusting new player does (an obstacle with
 *    arrows up is left to the arrows: it does not also wait for the edge);
 *  - it never holds to chain jumps; it takes the obvious (lowest) path;
 *  - jet: it holds to climb toward the middle of the next opening it sees.
 * It retries from the start after a death (no practice, no learning), so the
 * number of attempts measures how readable the level is, not how memorised.
 */
import { DT, PHYS, SIM_HZ, TILES_PER_BEAT } from '../sim/constants';
import type { Level, LevelObject } from '../sim/level';
import { gaussian, mulberry32 } from '../sim/rng';
import { Run } from '../sim/run';
import { speedAtBeat, timeAtBeat } from '../sim/timeline';

export interface NaiveParams {
  /** SD of the press timing error, ms (phone touch + human). */
  sdMs: number;
  /** Mean press timing error, ms (positive = late). */
  biasMs: number;
  /** Delay before tapping once inside a ring (it lights up), ms. */
  ringRtMs: number;
  /** Jet steering reaction delay, ms. */
  jetRtMs: number;
  /** How far ahead (s) the player reads the "do nothing" future. */
  lookSec: number;
  /** Tiles before a hazard where it aims to press (apex over the hazard ~2). */
  hazardTiles: number;
  /** Rings it watches go by before it starts tapping them (across attempts). */
  ringsBeforeTap: number;
  /** Follow the timing guide's jump cues (the guide is on in level 1 by default). */
  followGuide: boolean;
}

export const NAIVE_DEFAULT: NaiveParams = { sdMs: 45, biasMs: 15, ringRtMs: 170, jetRtMs: 140, lookSec: 0.8, hazardTiles: 2, ringsBeforeTap: 2, followGuide: true };

/** What a player remembers between attempts. */
export interface NaiveMemory { ringsSeen: Set<number> }

export interface NaiveAttempt {
  completed: boolean;
  beat: number;
  cause: string | null;
  /** What was in front of it when it died (object kind and beat). */
  near: string;
  presses: number;
  /** The input edges it made (song time, s). */
  inputs: Array<{ down: boolean; t: number }>;
}

export interface NaiveResult {
  levelId: string;
  attempts: NaiveAttempt[];
  /** 1-based attempt that cleared, or null. */
  clearedAt: number | null;
}

const DECIDE_EVERY = Math.round(SIM_HZ / 60); // decide at 60 Hz like a frame loop

function describe(level: Level, x: number): string {
  let best: LevelObject | null = null;
  let bd = Infinity;
  for (const o of level.objects) {
    if (o.kind === 'checkpoint' || o.kind === 'deco' || o.kind === 'portal' || o.kind === 'shard') continue;
    const d = Math.abs((o.xMin + o.xMax) / 2 - x);
    if (d < bd && o.xMin <= x + 3 && o.xMax >= x - 3) { bd = d; best = o; }
  }
  return best ? `${best.kind}@${best.beat}` : 'nothing';
}

/** One attempt from the start. */
export function naiveAttempt(level: Level, rng: () => number, p: NaiveParams = NAIVE_DEFAULT, mem: NaiveMemory = { ringsSeen: new Set() }): NaiveAttempt {
  const run = new Run(level, { record: false });
  const probe = new Run(level, { record: false });
  const tl = level.timeline;
  const end = timeAtBeat(tl, level.endBeat) + 0.5;
  let planned: number | null = null; // song time of a scheduled press
  let releaseAt = -1;
  let holding = false;
  let refractory = 0;
  let ringSince = -1;
  let presses = 0;
  let epJ: number | null = null; // timing error drawn once per obstacle
  const jitter = () => (p.biasMs + gaussian(rng) * p.sdMs) / 1000;
  const inputs: Array<{ down: boolean; t: number }> = [];
  const press = (t: number) => { run.input(true, t); inputs.push({ down: true, t }); holding = true; presses++; refractory = t + 0.16; };
  const release = (t: number) => { run.input(false, t); inputs.push({ down: false, t }); holding = false; };
  const rings = level.objects.filter((o) => o.kind === 'ring') as Array<LevelObject & { x: number; y: number }>;
  const pads = level.objects.filter((o) => o.kind === 'pad') as Array<LevelObject & { x: number }>;
  // the guide shows required ground-jump cues (the level-1 default: on in the first level)
  const guided = p.followGuide && level.difficulty <= 1
    ? level.cues.filter((c) => c.edge === 'press' && c.action === 'jump' && !c.secret && !c.optional).map((c) => c.t)
    : [];
  let gi = 0;

  while (run.state.status === 'running' && run.state.t < end) {
    run.stepN(DECIDE_EVERY);
    run.drainEvents();
    const s = run.state;
    if (s.status !== 'running') break;
    const t = s.t;
    const pl = s.player;
    if (holding && releaseAt >= 0 && t >= releaseAt && pl.mode !== 'jet') { release(t); releaseAt = -1; }
    if (planned !== null && t >= planned) {
      if (!holding && t >= refractory) { press(t); releaseAt = t + 0.09; }
      planned = null;
      epJ = null;
    }
    const speed = speedAtBeat(tl, s.beat);
    const tps = (level.song.bpm / 60) * TILES_PER_BEAT * speed; // tiles per second

    // ---- jet: steer toward the middle of the next opening
    if (pl.mode === 'jet') {
      const lead = p.jetRtMs / 1000;
      const yNow = pl.y + 0.5 + (pl.vy * level.song.bpm / 60) * lead;
      let lo = 0.3, hi = 6;
      const cor = level.corridors.find((c) => s.x >= c.x0 && s.x < c.x1);
      if (cor) hi = cor.ceilY - 0.3;
      // the nearest wall pair ahead: the free span between the floor-standing and ceiling-hanging blocks
      let found = false;
      for (const o of level.objects) {
        if (o.kind !== 'block' || o.xMax < s.x - 0.5 || o.xMin > s.x + tps * 0.9) continue;
        const b = o as LevelObject & { y: number; h: number };
        if (b.y <= 0.01) { lo = Math.max(lo, b.y + b.h + 0.2); found = true; } else { hi = Math.min(hi, b.y - 0.2); found = true; }
      }
      const target = found ? (lo + hi) / 2 : (cor ? cor.ceilY / 2 : 3);
      const want = yNow < target;
      if (want && !holding && t >= refractory) press(t);
      else if (!want && holding) release(t);
      continue;
    }
    if (holding && releaseAt < 0) release(t);

    // ---- rings: tap once inside one (after a reaction delay), once it knows what rings are
    const size = pl.mini ? 0.6 : 1;
    const cy = pl.y + size / 2;
    let inRing = false;
    const knowsRings = mem.ringsSeen.size >= p.ringsBeforeTap;
    for (const r of rings) {
      if (r.x < s.x - 2 && r.x > s.x - 3) mem.ringsSeen.add(r.id); // it went by
      if (s.used[r.id] || r.x < s.x - 2 || r.x > s.x + 2) continue;
      const dx = s.x - r.x, dy = cy - r.y, reach = 0.85 + size / 2;
      if (knowsRings && dx * dx + dy * dy <= reach * reach) { inRing = true; break; }
    }
    // ---- the timing guide: press when the arrows meet (with timing error)
    while (gi < guided.length && guided[gi] < t - 0.2) gi++;
    if (planned === null && gi < guided.length && guided[gi] - t < 1 / 60 + 0.12) {
      planned = Math.max(t + DT, guided[gi] + jitter());
      gi++;
    }
    if (inRing) {
      if (ringSince < 0) ringSince = t;
      if (planned === null && t - ringSince >= Math.max(0.05, p.ringRtMs / 1000 + gaussian(rng) * 0.04)) planned = t;
      continue;
    }
    ringSince = -1;
    if (planned !== null) continue;

    // ---- read the "do nothing" future
    probe.restore(run.snapshot());
    (probe as unknown as { pending: unknown[] }).pending = [];
    if (holding) probe.input(false, t);
    const horizon = t + p.lookSec;
    let leftGround = -1;
    let wasGrounded = pl.grounded;
    while (probe.state.status === 'running' && probe.state.t < horizon) {
      probe.stepOnce();
      const q = probe.state.player;
      if (wasGrounded && !q.grounded && leftGround < 0 && Math.abs(q.vy) < PHYS.runner.jumpVel * 0.5) leftGround = probe.state.t;
      wasGrounded = q.grounded;
    }
    probe.drainEvents();
    if (probe.state.status !== 'dead') { epJ = null; continue; }
    if (epJ === null) epJ = jitter();
    const ps = probe.state;
    const tDeath = ps.t;
    const cause = ps.deathCause;
    // a pad between here and the danger will launch it: trust the pad
    if (pads.some((o) => o.x > s.x - 0.2 && o.x < ps.x && !s.used[o.id])) continue;
    // the guide's arrows are up for this obstacle: a trusting player waits for them
    if (gi < guided.length && guided[gi] < tDeath) continue;
    if (pl.mode === 'runner' && cause === 'fall') {
      // a gap: jump at the very edge (when the feet leave the floor), if on the ground
      if (pl.grounded && leftGround > 0) planned = Math.max(t + DT, leftGround - 0.02 + epJ);
      continue;
    }
    // a hazard: press when it is about `hazardTiles` away
    // aim the apex over what the eye reads: a saw's centre, a wall's front edge;
    // otherwise (spikes: a narrow core) the moment it would hit
    const ob = ps.deathObj >= 0 ? level.objects[ps.deathObj] : null;
    let tPress = tDeath - p.hazardTiles / tps + epJ;
    if (ob && ps.deathCause === 'saw') tPress = t + ((ob.xMin + ob.xMax) / 2 - p.hazardTiles - s.x) / tps + epJ;
    else if (ob && ps.deathCause === 'crash') tPress = t + (ob.xMin + 0.5 - p.hazardTiles - s.x) / tps + epJ;
    if (tPress <= t + 1e-9 || tPress - t < 1 / 60) planned = Math.max(t + DT, tPress);
    else if (tPress - t < 0.1) planned = tPress;
  }
  const s = run.state;
  return {
    completed: s.status === 'complete',
    beat: s.beat,
    cause: s.deathCause,
    near: s.status === 'dead' ? describe(level, s.x) : '',
    presses,
    inputs,
  };
}

/** Attempts from the start until a clear (or maxAttempts). */
export function naivePlay(level: Level, o: { seed?: number; maxAttempts?: number; params?: Partial<NaiveParams> } = {}): NaiveResult {
  const rng = mulberry32(o.seed ?? 1);
  const attempts: NaiveAttempt[] = [];
  const max = o.maxAttempts ?? 10;
  const mem: NaiveMemory = { ringsSeen: new Set() };
  // rings are taught in level 1: a player who reached a later level knows them
  const params: NaiveParams = { ...NAIVE_DEFAULT, ...(level.difficulty > 1 ? { ringsBeforeTap: 0 } : {}), ...o.params };
  for (let i = 0; i < max; i++) {
    const a = naiveAttempt(level, rng, params, mem);
    attempts.push(a);
    if (a.completed) return { levelId: level.id, attempts, clearedAt: i + 1 };
  }
  return { levelId: level.id, attempts, clearedAt: null };
}
