import type { SongChart } from '../sim/song';

/**
 * Track synthesis contract (owned by the music agent behind this interface).
 * A TrackSynth schedules every note of one stem onto an OfflineAudioContext;
 * the engine renders it once per chart into an AudioBuffer and plays all
 * stems sample-locked. Stems other than 'main' are layers whose gain the game
 * drives from hype/overdrive (setLayer).
 */
export type StemId = 'main' | 'hype' | 'overdrive';

export interface StemSpec {
  id: StemId;
  /** 1 = mono, 2 = stereo. Layers can be mono to save memory on weak phones. */
  channels: 1 | 2;
  sampleRate: number;
}

export interface TrackSynth {
  id: string;
  stems(chart: SongChart): StemSpec[];
  /**
   * PREFERRED: synthesize the stem straight into PCM (one Float32Array per
   * channel, `length` samples at spec.sampleRate). Pure JS, no Web Audio, so
   * it is fast, identical on every browser and can run in a Worker or Node.
   * Beat 0 is at chart.offsetSec. Deterministic (seeded randomness only).
   */
  renderPCM?(chart: SongChart, stem: StemSpec, length: number): Float32Array[];
  /**
   * ALTERNATIVE: schedule the stem onto an OfflineAudioContext's destination.
   * Measured: a few thousand nodes took ~44 s in headless Chromium, so keep
   * node counts low if you use this path. Used only when renderPCM is absent.
   */
  render?(ctx: OfflineAudioContext, chart: SongChart, stem: StemId): void | Promise<void>;
}

/** One-shot sound effects the game triggers from sim events. */
export type SfxName =
  | 'perfect' | 'great' | 'ok' | 'miss' | 'off'
  | 'collect' | 'death' | 'pad' | 'ring' | 'portal' | 'checkpoint'
  | 'combo' | 'overdrive' | 'complete' | 'ui' | 'countdown'
  // added by the music pass (see docs/DESIGN.md section 8 for when to fire them)
  | 'jump' | 'land' | 'combo2' | 'combo3' | 'combo4' | 'dash' | 'mode' | 'speed'
  | 'overdriveOff' | 'respawn' | 'rank' | 'uiBack'
  // wave 2 event SFX (EVENT_SFX_NAMES in sfx.ts; see docs/DESIGN.md section 8 for the event each answers)
  | 'closeCall' | 'flawless' | 'streak10' | 'streak25' | 'streak50' | 'streak100' | 'flourish'
  | 'teleport' | 'railStart' | 'railLaunch' | 'beatBlock' | 'twin'
  | 'bossTelegraph' | 'bossAttack' | 'bossHit' | 'bossPhase' | 'bossDefeat';

export interface SfxOptions {
  /** Semitone shift. */
  pitch?: number;
  /** Linear gain multiplier. */
  gain?: number;
}
