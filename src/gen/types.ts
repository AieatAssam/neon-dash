import type { LevelBuilder } from '../sim/dsl';
import type { PlayMode } from '../sim/level';
import type { ModelState } from './model';

export type Tier = 'easy' | 'normal' | 'hard';

export type Tag =
  | 'spikes' | 'saws' | 'pits' | 'pads' | 'rings' | 'dash' | 'lasers' | 'moving' | 'mini' | 'gates'
  | 'tunnel' | 'steps' | 'gravity' | 'ceiling' | 'shard' | 'breather' | 'tall';

/** Properties shared by every phrase in a 4-bar block. */
export interface BlockEnv {
  mode: PlayMode;
  mini: boolean;
  speed: number;
  /** Corridor ceiling, Infinity for an open runner block. */
  ceil: number;
  bpm: number;
  /** Survival target in beats (each input may be this early or late). */
  slack: number;
  /** Survival target in ms (what tests enforce). */
  slackMs: number;
  tier: Tier;
}

export interface PhraseCtx {
  env: BlockEnv;
  /** Absolute start beat. */
  b0: number;
  /** Model state on entry (jet/zig carry height across phrases). */
  entry: ModelState;
  /** The phrase must end at rest on the floor with normal gravity. */
  land: boolean;
  /** 0..3: deterministic variation (hazard choice, mirroring). */
  variant: number;
  /** Shard index to hide in this phrase, if it has a slot. */
  shard: number | null;
}

export type Op = (L: LevelBuilder) => void;

/** Inputs and palette of a fitted (Hop / Flip / Jet / Zig) phrase; geometry is fitted per block. */
export interface FitPlan {
  palette: string;
  /** Phrase-local presses (len = hold length for Jet / Zig). */
  presses: Array<{ beat: number; len?: number }>;
  shardSlot: boolean;
}

export interface Frag {
  ops: Op[];
  exit: ModelState;
  /** Absolute beats of the required (or jet) press cues, for metrics/preview. */
  presses: number[];
  /** True when the shard requested in ctx was placed. */
  shardPlaced: boolean;
  /** Fitted phrases: inputs and palette for the block-level geometry pass. */
  fit?: FitPlan;
}

export interface Phrase {
  id: string;
  mode: PlayMode;
  beats: 2 | 4 | 8;
  /** 1 (gentle) .. 10 (expert) at speed 1.0. */
  difficulty: number;
  tags: Tag[];
  /** Cue rhythm in half-beat cells ('x' input onset). */
  rhythm: string;
  /** Motif family the rhythm came from. */
  family: string;
  /** Entry requirements. */
  needs: {
    g?: 1 | -1;
    /** true = only in mini blocks, false = only normal size. */
    mini?: boolean;
    minSpeed?: number;
    maxSpeed?: number;
    /** Minimum corridor ceiling (runner phrases that need one). */
    minCeil?: number;
    /** Maximum ceiling (open runner = Infinity is allowed unless set). */
    maxCeil?: number;
    /** Maximum survival slack in beats (fast tempos make a ±T window wider in beats). */
    maxSlack?: number;
    /** Maximum survival slack in tiles (slack beats x tiles per beat). */
    maxSlackTiles?: number;
  };
  /** Exit gravity given the entry gravity. */
  exitG(g: 1 | -1): 1 | -1;
  /** Beat of the first input (phrases right after a mode portal need >= 1). */
  firstOnset: number;
  shardSlot: boolean;
  /** Presses per beat. */
  density: number;
  /** Build the fragment, or null if it cannot fit this context. */
  make(ctx: PhraseCtx): Frag | null;
}
