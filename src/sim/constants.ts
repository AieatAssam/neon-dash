/**
 * Core tuning constants. Everything vertical is expressed in TILES and BEATS,
 * so physics scales with the song tempo: a ground jump always lasts exactly
 * one beat and covers TILES_PER_BEAT * speed tiles, whatever the BPM.
 */

/** Fixed simulation rate. Song time of step n is n / SIM_HZ seconds. */
export const SIM_HZ = 240;
export const DT = 1 / SIM_HZ;

/** Horizontal distance per beat at speed multiplier 1.0. */
export const TILES_PER_BEAT = 4;

/** Player visual size in tiles (normal / mini). */
export const PLAYER_SIZE = 1;
export const PLAYER_SIZE_MINI = 0.6;
/** Hazard hitbox of the player as a fraction of its visual size (forgiveness). */
export const PLAYER_HAZARD_SCALE = 0.66;
/** Width fraction used when testing whether the player stands on a surface. */
export const PLAYER_FOOT_SCALE = 0.9;
/** Falling into a surface this far below its top still lands (corner forgiveness), in tiles. */
export const LAND_SNAP = 0.3;

/** Forgiveness windows in seconds. */
export const COYOTE_SEC = 0.085;
export const JUMP_BUFFER_SEC = 0.15;
/** Rings accept a press this long before the player enters them. */
export const RING_BUFFER_SEC = 0.11;

/** Judgement windows (absolute offset, ms). Survival is far more forgiving than this. */
export const JUDGE_WINDOWS = { perfect: 35, great: 70, ok: 125 } as const;

/** Score values per grade, before multiplier. */
export const GRADE_SCORE = { perfect: 300, great: 200, ok: 80, miss: 0, off: 0 } as const;
export const SHARD_SCORE = 2500;
export const BEAT_SURVIVAL_SCORE = 10;

/** Combo thresholds for multipliers x2, x3, x4. */
export const MULTIPLIER_STEPS = [10, 25, 50] as const;
export const COMBO_MILESTONES = [10, 25, 50, 75, 100, 150, 200, 300, 400, 500] as const;

/** Hype meter (0..1). Fills on PERFECT streaks; 1.0 triggers OVERDRIVE. */
export const HYPE = {
  perfect: 0.085,
  great: 0.03,
  ok: -0.08,
  miss: -0.35,
  off: -0.1,
  overdriveBeats: 16,
  /** Score multiplier applied on top of the combo multiplier during overdrive. */
  overdriveScore: 2,
  /** Hype left after overdrive ends. */
  afterOverdrive: 0.35,
} as const;

/** Rank thresholds on accuracy (0..1). S+ additionally requires zero misses. */
export const RANKS = [
  { rank: 'S+', min: 0.97 },
  { rank: 'S', min: 0.9 },
  { rank: 'A', min: 0.8 },
  { rank: 'B', min: 0.65 },
  { rank: 'C', min: 0 },
] as const;
/** Accuracy weight per grade. */
export const GRADE_WEIGHT = { perfect: 1, great: 0.75, ok: 0.35, miss: 0, off: 0 } as const;

/**
 * Per-mode physics in tiles and beats (velocity tiles/beat, acceleration tiles/beat^2).
 * Gravity always pulls toward the player's "feet" side (gravityDir).
 */
export const PHYS = {
  runner: { gravity: 18.4, jumpVel: 9.2, maxFall: 16 },
  runnerMini: { gravity: 18.4, jumpVel: 7.2, maxFall: 16 },
  jet: { thrust: 34, gravity: 22, maxUp: 7.5, maxDown: 8.5 },
  jetMini: { thrust: 40, gravity: 26, maxUp: 8.5, maxDown: 9.5 },
  flip: { gravity: 26, maxFall: 14, kick: 2.5 },
  zig: { slope: 1, slopeMini: 2 }, // vertical tiles per horizontal tile
  hop: { gravity: 16, hopVel: 7.4, maxFall: 10 },
  hopMini: { gravity: 18, hopVel: 6.6, maxFall: 11 },
  pad: { jump: 13.8, flip: 9, mini: 11.5 },
  ring: { jump: 9.2, flip: 6, drop: 16 },
  /** Dash ring: straight horizontal glide for this many beats. */
  dashBeats: 1,
  /** Boost rail: launch speed on release (same as a jump pad: 1.5 beats of air from the rail). */
  rail: { launch: 13.8 },
} as const;

/** Spike hitbox (fraction of the spike's visual size): a narrow core, tips are harmless. */
export const SPIKE_HITBOX = { w: 0.26, h: 0.5 } as const;

/** Death below this y (tiles) or above this when no ceiling. */
export const WORLD_MIN_Y = -4;
export const WORLD_MAX_Y = 40;

/**
 * Style scoring (all deterministic, emitted as events). Bonuses are added to
 * the score and tracked separately in `RunState.style`.
 */
export const STYLE = {
  /** A hazard passed with less than this true hitbox clearance (tiles) is a CLOSE CALL. */
  closeCallTiles: 0.22,
  /** Close call bonus before the combo multiplier. */
  closeCallScore: 50,
  /** Flawless section: every judged cue PERFECT/GREAT, no OK/MISS/OFF, at least this many cues. */
  flawlessMinCues: 4,
  /** Flawless section bonus per judged cue in it (not multiplied). */
  flawlessPerCue: 60,
  /** PERFECT streak tiers: bonus on reaching the tier, then an extra per PERFECT while in it. */
  streakTiers: [
    { at: 10, name: 'ON BEAT', bonus: 500, perPerfect: 20 },
    { at: 25, name: 'IN THE POCKET', bonus: 1500, perPerfect: 40 },
    { at: 50, name: 'LOCKED IN', bonus: 4000, perPerfect: 80 },
    { at: 100, name: 'PURE SIGNAL', bonus: 10000, perPerfect: 150 },
  ],
  /** Beat flourish (optional style cue) bonus per grade, before the multiplier. */
  flourish: { perfect: 400, great: 200, ok: 40 },
  /** End-of-level bonuses: no MISS/OFF (full combo); additionally no GREAT/OK (all perfect). */
  fullCombo: 5000,
  allPerfect: 10000,
} as const;
