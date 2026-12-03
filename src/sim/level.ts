import type { SongChart } from './song';
import type { Timeline } from './timeline';

/** The five play modes. Portals switch between them on phrase boundaries. */
export type PlayMode = 'runner' | 'jet' | 'flip' | 'zig' | 'hop';
export const PLAY_MODES: readonly PlayMode[] = ['runner', 'jet', 'flip', 'zig', 'hop'];

/** Beat-synced motion for blocks and saws. offset = amp * wave((beat - phase) / period). */
export interface Motion {
  axis: 'x' | 'y';
  amp: number;
  periodBeats: number;
  phaseBeats: number;
  /** tri: linear ping-pong; smooth: eased ping-pong; bounce: kicks on each period start. */
  shape: 'tri' | 'smooth' | 'bounce';
}

interface ObjBase {
  id: number;
  /** Beat the object was authored at (its anchor on the grid). */
  beat: number;
  /** Broad-phase bounds in tiles (including motion). */
  xMin: number;
  xMax: number;
}

/** Solid rectangle. x/y = bottom-left corner. */
export interface BlockObj extends ObjBase { kind: 'block'; x: number; y: number; w: number; h: number; move?: Motion; style?: 'solid' | 'glass' }
/** Spike. x = centre, y = base line, dir 1 points up, -1 points down. */
export interface SpikeObj extends ObjBase { kind: 'spike'; x: number; y: number; dir: 1 | -1; scale: number }
/** Spinning saw. x/y = centre. */
export interface SawObj extends ObjBase { kind: 'saw'; x: number; y: number; r: number; move?: Motion }
/** Jump pad on a surface. x = centre, y = surface, dir = side it launches toward (1 up). */
export interface PadObj extends ObjBase { kind: 'pad'; pad: 'jump' | 'flip'; x: number; y: number; dir: 1 | -1 }
/** Mid-air ring, activated by a press while overlapping. */
export interface RingObj extends ObjBase { kind: 'ring'; ring: RingKind; x: number; y: number; strike?: boolean }
export type RingKind = 'jump' | 'flip' | 'dash' | 'drop';
export type PortalEffect =
  | { type: 'mode'; mode: PlayMode }
  | { type: 'gravity'; gravity: 'normal' | 'reverse' | 'toggle' }
  | { type: 'speed'; mult: number }
  | { type: 'size'; mini: boolean }
  /** Twin mode on/off: a mirrored runner on the corridor ceiling copies every jump (needs a corridor). */
  | { type: 'twin'; on: boolean };
/** Full-height trigger at x (portals never require precise vertical aim). y/h are visual only. */
export interface PortalObj extends ObjBase { kind: 'portal'; portal: PortalEffect; x: number; y: number; h: number }
/** One of the level's 3 hidden shards. */
export interface ShardObj extends ObjBase { kind: 'shard'; index: number; x: number; y: number }
/** Practice checkpoint line (also placed automatically at section starts). */
export interface CheckpointObj extends ObjBase { kind: 'checkpoint'; x: number }
/**
 * Beat-synced hazard rectangle (laser/pulse). Active while beat is in [fromBeat, toBeat)
 * and ((beat - phaseBeats) mod periodBeats) < onBeats. Telegraphed warnBeats before each activation.
 */
export interface PulseObj extends ObjBase {
  kind: 'pulse'; x: number; y: number; w: number; h: number;
  periodBeats: number; onBeats: number; phaseBeats: number; fromBeat: number; toBeat: number; warnBeats: number;
  /** Render hint: 'boss' draws the beam from the boss (no collision difference). */
  src?: 'boss';
}
/** Hole in the floor from x to x + w. */
export interface PitObj extends ObjBase { kind: 'pit'; x: number; w: number }
/** Non-colliding decoration hint for renderers (e.g. 'arrow', 'speaker', 'text:GO'). */
export interface DecoObj extends ObjBase { kind: 'deco'; deco: string; x: number; y: number }

/**
 * Beat block: a rectangle that is ON on alternating beats. Phase 'A' is on
 * during even beats (floor(beat) even), 'B' during odd beats. role 'platform'
 * is a landable top surface while on (never crushes: it only catches); role
 * 'hazard' kills while on. Telegraph: the beat before it turns on, it pre-flashes
 * (`beatBlockStateAt().warn` ramps 0..1). Active only in [fromBeat, toBeat).
 */
export interface BeatBlockObj extends ObjBase {
  kind: 'beatblock'; x: number; y: number; w: number; h: number; ab: 'A' | 'B'; role: 'platform' | 'hazard'; fromBeat: number; toBeat: number;
}
/**
 * Teleport gate: full-height trigger at x (no aiming). Moves the player's bottom
 * edge to `toY` (vertical speed kept at 0), optionally flipping gravity. y is the
 * visual centre of the entry gate. In twin mode the twin is mirrored the same way.
 */
export interface TeleportObj extends ObjBase { kind: 'teleport'; x: number; y: number; toY: number; flip: boolean }
/**
 * Boost rail: a grind line from x to x + w with its top at y. It only catches a
 * runner who is HOLDING when the feet reach it; while grinding, releasing launches
 * (PHYS.rail.launch). Riding off the end drops the player (no jump).
 */
export interface RailObj extends ObjBase { kind: 'rail'; x: number; y: number; w: number }
/**
 * Crusher: a heavy block hanging from `top` that slams down to `bottom` every
 * periodBeats (at phaseBeats), stays down `downBeats`, then rises. Lethal while
 * it overlaps the player. Telegraphed: it shakes `warnBeats` (>= 1) before each slam.
 */
export interface CrusherObj extends ObjBase {
  kind: 'crusher'; x: number; w: number; top: number; bottom: number;
  periodBeats: number; phaseBeats: number; downBeats: number; warnBeats: number; fromBeat: number; toBeat: number;
}
/**
 * Boss controller (render entity + phase events). Visible from fromBeat to
 * toBeat on the right side of the screen. Its attacks are ordinary objects:
 * `bolt` projectiles and pulses with src 'boss'; finishing blows are rings
 * with `strike: true` (`strikes` of them).
 */
export interface BossObj extends ObjBase {
  kind: 'boss'; name: string; x: number; fromBeat: number; toBeat: number; phases: Array<{ beat: number; name: string }>; strikes: number;
}
/**
 * Projectile thrown by the boss on fireBeat (the "call" note). It flies left in
 * world space: centre x(beat) = x - (beat - hitBeat) * vel, so it reaches the
 * player's x exactly on hitBeat at height y (radius r, lethal circle r * 0.8).
 */
export interface BoltObj extends ObjBase { kind: 'bolt'; x: number; y: number; r: number; hitBeat: number; fireBeat: number; vel: number; boss: number }

export type LevelObject = BlockObj | SpikeObj | SawObj | PadObj | RingObj | PortalObj | ShardObj | CheckpointObj | PulseObj | PitObj | DecoObj
  | BeatBlockObj | TeleportObj | RailObj | CrusherObj | BossObj | BoltObj;
export type ObjKind = LevelObject['kind'];

/**
 * An action cue: the ideal moment for one input edge. Every press/release the
 * player makes is judged against the nearest pending cue.
 */
export interface Cue {
  id: number;
  beat: number;
  /** Song time in seconds (derived from beat). */
  t: number;
  edge: 'press' | 'release';
  /** What the input does here (for hints, bots, stats). */
  action: 'jump' | 'ring' | 'flip' | 'hop' | 'zig' | 'jet' | 'tap';
  /** Optional cues score if hit but are never a MISS (used in Jet). */
  optional: boolean;
  /** Show an input hint glyph (tutorial moments). */
  hint: boolean;
  /** Secret-route cue (e.g. the extra hop to a shard). Always optional; the default cue bot skips it. */
  secret: boolean;
  /** For a release cue: id of its press cue. */
  pairOf?: number;
  /**
   * Beat flourish (style cue): optional, never a MISS. A press judged against it
   * does a trick instead of the mode action (no jump/flip/hop/ring) and scores
   * STYLE.flourish. Authored on safe straights or long air time.
   */
  style?: boolean;
}

/** Ceiling segment: a solid ceiling at ceilY between x0 and x1. */
export interface Corridor { fromBeat: number; toBeat: number; x0: number; x1: number; ceilY: number }

export interface Level {
  id: string;
  name: string;
  /** 1 (gentle) .. 10 (expert). */
  difficulty: number;
  song: SongChart;
  timeline: Timeline;
  startMode: PlayMode;
  /** Beat where the level completes. */
  endBeat: number;
  endX: number;
  /** Sorted by xMin. Object ids equal their index. */
  objects: LevelObject[];
  /** Sorted by t. Cue ids equal their index. */
  cues: Cue[];
  corridors: Corridor[];
  /** Judgement grid the validator enforces (2 = half beats, 4 = quarter beats). */
  grid: number;
  /** Free text for credits/menus. */
  author: string;
  /** Accent colour hint per level (CSS hex). Renderers may ignore. */
  accent: string;
}

// ---- pure helpers shared by sim and renderers ----

function wave(shape: Motion['shape'], u: number): number {
  const f = u - Math.floor(u); // 0..1
  if (shape === 'bounce') {
    // jump up at period start, ease back down: 1 - (2f-... ) parabola peak at f=0.25
    const k = Math.min(1, f * 2);
    return 4 * k * (1 - k) * (f < 0.5 ? 1 : 0);
  }
  const tri = f < 0.5 ? 4 * f - 1 : 3 - 4 * f; // -1..1
  return shape === 'tri' ? tri : tri * (1.5 - 0.5 * tri * tri);
}

/** Current offset of a moving object at a beat (deterministic polynomial, no Math.sin). */
export function motionOffset(m: Motion | undefined, beat: number): number {
  if (!m) return 0;
  return m.amp * wave(m.shape, (beat - m.phaseBeats) / m.periodBeats);
}

export function blockRectAt(b: BlockObj, beat: number): { x: number; y: number; w: number; h: number } {
  const o = motionOffset(b.move, beat);
  return b.move?.axis === 'x' ? { x: b.x + o, y: b.y, w: b.w, h: b.h } : { x: b.x, y: b.y + o, w: b.w, h: b.h };
}

export function sawPosAt(s: SawObj, beat: number): { x: number; y: number } {
  const o = motionOffset(s.move, beat);
  return s.move?.axis === 'x' ? { x: s.x + o, y: s.y } : { x: s.x, y: s.y + o };
}

/**
 * Pulse hazard state at a beat. `warn` ramps 0..1 during the telegraph window
 * before each activation; `active` is the lethal phase.
 */
export function pulseStateAt(p: PulseObj, beat: number): { active: boolean; warn: number } {
  if (beat < p.fromBeat - p.warnBeats || beat >= p.toBeat) return { active: false, warn: 0 };
  const rel = beat - p.phaseBeats;
  const ph = rel - Math.floor(rel / p.periodBeats) * p.periodBeats;
  const active = beat >= p.fromBeat && ph < p.onBeats;
  if (active) return { active: true, warn: 1 };
  const until = p.periodBeats - ph; // beats until next activation
  const nextStart = beat + until;
  if (nextStart >= p.toBeat || nextStart < p.fromBeat) return { active: false, warn: 0 };
  return { active: false, warn: until <= p.warnBeats ? 1 - until / p.warnBeats : 0 };
}

/** Beat block state: `on` = solid/lethal now; `warn` 0..1 during the beat before it turns on. */
export function beatBlockStateAt(o: BeatBlockObj, beat: number): { on: boolean; warn: number } {
  if (beat < o.fromBeat - 1 || beat >= o.toBeat) return { on: false, warn: 0 };
  const bi = Math.floor(beat + 1e-9);
  const parity = ((bi % 2) + 2) % 2;
  const want = o.ab === 'A' ? 0 : 1;
  const on = beat >= o.fromBeat && parity === want;
  if (on) return { on, warn: 1 };
  const next = bi + 1;
  if (next >= o.toBeat || next < o.fromBeat) return { on: false, warn: 0 };
  return { on: false, warn: beat - bi };
}

/**
 * Crusher state at a beat: current bottom edge `y` (the block spans y..top),
 * `lethal` while slamming/down, `warn` 0..1 in the telegraph before a slam.
 */
export function crusherStateAt(o: CrusherObj, beat: number): { y: number; lethal: boolean; warn: number } {
  const rest = o.top - 0.9;
  if (beat < o.fromBeat - o.warnBeats || beat >= o.toBeat + o.downBeats + 0.5) return { y: rest, lethal: false, warn: 0 };
  const rel = beat - o.phaseBeats;
  const ph = rel - Math.floor(rel / o.periodBeats) * o.periodBeats;
  const start = beat - ph;
  const inWindow = start >= o.fromBeat - 1e-9 && start < o.toBeat;
  const fall = 0.125;
  const rise = 0.5;
  if (inWindow && ph < fall + o.downBeats + rise) {
    let k: number;
    if (ph < fall) k = ph / fall;
    else if (ph < fall + o.downBeats) k = 1;
    else k = 1 - (ph - fall - o.downBeats) / rise;
    const y = rest + (o.bottom - rest) * k;
    return { y, lethal: k > 0.02, warn: 1 };
  }
  const nextStart = start + o.periodBeats;
  const until = nextStart - beat;
  if (nextStart >= o.toBeat || nextStart < o.fromBeat - 1e-9 || until > o.warnBeats) return { y: rest, lethal: false, warn: 0 };
  return { y: rest, lethal: false, warn: 1 - until / o.warnBeats };
}

/** Bolt centre x at a beat, and whether it is in flight (fired). */
export function boltPosAt(o: BoltObj, beat: number): { x: number; y: number; live: boolean } {
  return { x: o.x - (beat - o.hitBeat) * o.vel, y: o.y, live: beat >= o.fireBeat };
}

export function corridorAtX(level: Level, x: number): Corridor | null {
  for (const c of level.corridors) if (x >= c.x0 && x < c.x1) return c;
  return null;
}

export function isPitAt(level: Level, x: number, halfWidth: number): boolean {
  // standing needs floor under any part of the foot box; a pit removes the floor
  // only when the whole foot box is over it.
  for (const o of level.objects) {
    if (o.kind !== 'pit') continue;
    if (x - halfWidth >= o.x && x + halfWidth <= o.x + o.w) return true;
  }
  return false;
}
