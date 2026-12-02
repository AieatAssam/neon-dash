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
export interface RingObj extends ObjBase { kind: 'ring'; ring: RingKind; x: number; y: number }
export type RingKind = 'jump' | 'flip' | 'dash' | 'drop';
export type PortalEffect =
  | { type: 'mode'; mode: PlayMode }
  | { type: 'gravity'; gravity: 'normal' | 'reverse' | 'toggle' }
  | { type: 'speed'; mult: number }
  | { type: 'size'; mini: boolean };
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
}
/** Hole in the floor from x to x + w. */
export interface PitObj extends ObjBase { kind: 'pit'; x: number; w: number }
/** Non-colliding decoration hint for renderers (e.g. 'arrow', 'speaker', 'text:GO'). */
export interface DecoObj extends ObjBase { kind: 'deco'; deco: string; x: number; y: number }

export type LevelObject = BlockObj | SpikeObj | SawObj | PadObj | RingObj | PortalObj | ShardObj | CheckpointObj | PulseObj | PitObj | DecoObj;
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
