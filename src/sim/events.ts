import type { PlayMode, PortalEffect, RingKind } from './level';
import type { SectionKind } from './song';

export type Grade = 'perfect' | 'great' | 'ok' | 'miss' | 'off';
export type DeathCause = 'spike' | 'saw' | 'crash' | 'pulse' | 'fall' | 'beatblock' | 'crusher' | 'bolt';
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
  /** Completed with no MISS and no OFF (end bonus STYLE.fullCombo). */
  fullCombo?: boolean;
  /** Full combo with every judged input PERFECT (end bonus STYLE.allPerfect on top). */
  allPerfect?: boolean;
  /** Style scoring summary (style score is already part of `score`). */
  style?: StyleSummary;
}

export interface StyleSummary {
  /** Points from style bonuses (close calls, flawless sections, streak tiers, flourishes, end bonuses). */
  score: number;
  closeCalls: number;
  /** Sections cleared all PERFECT/GREAT. */
  flawless: number;
  /** Longest run of consecutive PERFECTs. */
  bestStreak: number;
  /** Highest PERFECT streak tier reached (0 = none, 1..4 = STYLE.streakTiers). */
  bestTier: number;
  /** Beat flourishes landed (style cues hit PERFECT or GREAT). */
  flourishes: number;
  /** Boss hits landed (finishing blows). */
  bossHits: number;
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
  | (Ev & { type: 'death'; cause: DeathCause; objId: number; x: number; y: number; twin?: boolean })
  // ---- style scoring
  /** Honest near miss: passed a hazard with `dist` tiles of true hitbox clearance (< STYLE.closeCallTiles). */
  | (Ev & { type: 'closeCall'; objId: number; x: number; y: number; dist: number; bonus: number })
  /** A song section finished with every judged cue PERFECT/GREAT. Fires on the boundary. */
  | (Ev & { type: 'flawless'; index: number; name: string; cues: number; bonus: number })
  /** PERFECT streak reached a named tier (1..4). */
  | (Ev & { type: 'streak'; tier: number; name: string; streak: number; bonus: number })
  /** A PERFECT streak of at least the first tier ended. */
  | (Ev & { type: 'streakLost'; streak: number; tier: number })
  /** Beat flourish: an optional style cue hit (the player does a trick instead of a jump). */
  | (Ev & { type: 'flourish'; cueId: number; grade: Grade; x: number; y: number; bonus: number })
  /** End-of-level style result, just before `complete`. */
  | (Ev & { type: 'finale'; fullCombo: boolean; allPerfect: boolean; bonus: number })
  // ---- wave 2 mechanics
  /** Teleport gate: the player (and twin) moved from fromY to toY at x. */
  | (Ev & { type: 'teleport'; objId: number; x: number; fromY: number; toY: number; flip: boolean })
  /** Boost rail: grind start ('on'), launch on release ('launch'), or rode off the end ('off'). */
  | (Ev & { type: 'rail'; objId: number; phase: 'on' | 'launch' | 'off'; x: number; y: number })
  /** Twin runner appears (on) or merges back (off); y = twin bottom edge. */
  | (Ev & { type: 'twin'; on: boolean; x: number; y: number })
  /** Boss phase change (phase -1 = boss leaves). */
  | (Ev & { type: 'boss'; objId: number; phase: number; name: string })
  /** The boss fires a projectile (the "call" note) toward the player; `first` opens a call phrase. */
  | (Ev & { type: 'bossFire'; objId: number; boltId: number; x: number; y: number; hitBeat: number; first: boolean })
  /** One beat before a call phrase (its first bolt at least 4 beats after the last): the telegraph. */
  | (Ev & { type: 'bossCall'; objId: number; beat: number })
  /** Beat blocks flip phase on this integer beat (A lit on even beats); only while blocks are near. */
  | (Ev & { type: 'beatFlip'; beat: number; ab: 'A' | 'B' })
  /** Finishing blow landed (n of `of`); `defeated` on the last one. */
  | (Ev & { type: 'bossHit'; objId: number; n: number; of: number; defeated: boolean; x: number; y: number })
  | (Ev & { type: 'complete'; results: RunResults });

export type SimEventType = SimEvent['type'];
