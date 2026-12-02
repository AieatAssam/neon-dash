import type { PlayMode, PortalEffect, RingKind } from './level';
import type { SectionKind } from './song';

export type Grade = 'perfect' | 'great' | 'ok' | 'miss' | 'off';
export type DeathCause = 'spike' | 'saw' | 'crash' | 'pulse' | 'fall';
export type Rank = 'S+' | 'S' | 'A' | 'B' | 'C';

export interface RunResults {
  levelId: string;
  completed: boolean;
  practice: boolean;
  score: number;
  /** 0..1 weighted timing accuracy over judged cues. */
  accuracy: number;
  rank: Rank | null;
  maxCombo: number;
  counts: Record<Grade, number>;
  /** Bitmask of collected shard indices. */
  shards: number;
  /** 0..1 distance progress. */
  progress: number;
  /** Mean signed input offset in ms (negative = early). Useful for calibration hints. */
  meanOffsetMs: number;
  totalCues: number;
}

interface Ev { step: number; t: number }

/**
 * Typed event stream emitted by the sim. Renderers, audio SFX, haptics, UI and
 * bots consume ONLY these events plus read-only state.
 */
export type SimEvent =
  | (Ev & { type: 'beat'; beat: number; bar: number; inBar: number })
  | (Ev & { type: 'bar'; bar: number })
  | (Ev & { type: 'section'; index: number; kind: SectionKind; name: string; energy: number })
  | (Ev & { type: 'input'; down: boolean; inputT: number })
  | (Ev & { type: 'jump'; kind: 'ground' | 'auto' | 'hop'; x: number; y: number })
  | (Ev & { type: 'land'; x: number; y: number; impact: number })
  | (Ev & { type: 'flip'; x: number; y: number; gravity: 1 | -1 })
  | (Ev & { type: 'judge'; grade: Grade; offsetMs: number; cueId: number; auto: boolean; combo: number; multiplier: number })
  | (Ev & { type: 'combo'; combo: number })
  | (Ev & { type: 'multiplier'; multiplier: number })
  | (Ev & { type: 'hype'; level: number; hype: number })
  | (Ev & { type: 'overdrive'; on: boolean })
  | (Ev & { type: 'collect'; objId: number; index: number; x: number; y: number })
  | (Ev & { type: 'pad'; objId: number; pad: 'jump' | 'flip'; x: number; y: number })
  | (Ev & { type: 'ring'; objId: number; ring: RingKind; x: number; y: number })
  | (Ev & { type: 'portal'; objId: number; effect: PortalEffect; x: number })
  | (Ev & { type: 'mode'; mode: PlayMode; prev: PlayMode })
  | (Ev & { type: 'gravity'; gravity: 1 | -1 })
  | (Ev & { type: 'speed'; mult: number })
  | (Ev & { type: 'size'; mini: boolean })
  | (Ev & { type: 'checkpoint'; objId: number; x: number })
  | (Ev & { type: 'death'; cause: DeathCause; objId: number; x: number; y: number })
  | (Ev & { type: 'complete'; results: RunResults });

export type SimEventType = SimEvent['type'];
