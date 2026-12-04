/**
 * Sim events -> SFX / haptics / music layers. Pure mapping (no DOM, no audio),
 * so tests can check the wiring table in docs/DESIGN.md section 8 directly.
 */
import type { SfxName } from '../audio/types';
import type { SimEvent } from '../sim/events';

export interface SfxCall {
  name: SfxName;
  /** Linear gain before the user's sfxVolume. */
  gain: number;
  pitch?: number;
}

export interface FeedbackContext {
  practice: boolean;
}

/** Haptic patterns (navigator.vibrate arguments). */
export const HAPTICS = {
  perfect: 6,
  shard: 12,
  combo: 14,
  overdrive: 30,
  death: [45, 25, 70] as number[],
  complete: 40,
  rank: [18, 40, 18, 40, 90] as number[],
  // wave 2
  close: 8,
  flawless: [12, 30, 12] as number[],
  streak: [10, 25, 10] as number[],
  bossHit: 25,
  bossDown: [30, 40, 30, 40, 120] as number[],
} as const;

/**
 * SFX for the wave-2 sim events. Names are the audio table's (src/audio/sfx.ts);
 * the engine skips a name it has no buffer for, so an event fires nothing
 * until its sound exists.
 */
const WAVE2_SFX: Record<string, string> = {
  closeCall: 'closeCall', flawless: 'flawless', flourish: 'flourish', teleport: 'teleport',
  twin: 'twin', boss: 'bossPhase', bossCall: 'bossTelegraph', bossHit: 'bossHit',
};

/** Gain of the press tick (before sfxVolume): every press, every mode. */
export const PRESS_GAIN = 0.85;

export type HapticName = keyof typeof HAPTICS;

/** The SFX an event fires (empty for silent events). */
export function sfxFor(e: SimEvent, ctx: FeedbackContext): SfxCall[] {
  switch (e.type) {
    case 'input':
      // EVERY press sounds, immediately and at one loudness: on a cue or not,
      // buffered, in the air, in any mode. The grade SFX below only colours it.
      return e.down ? [{ name: 'jump', gain: PRESS_GAIN }] : [];
    case 'jump':
      // a press already ticked; a held auto-jump has no press, so it ticks here
      return e.kind === 'auto' ? [{ name: 'jump', gain: PRESS_GAIN * 0.85 }] : [];
    case 'flip':
      return [];
    case 'land':
      return e.impact > 2 ? [{ name: 'land', gain: Math.min(0.7, 0.4 + e.impact * 0.025) }] : [];
    case 'judge':
      if (e.grade === 'perfect') return [{ name: 'perfect', gain: 0.6 }];
      if (e.grade === 'great') return [{ name: 'great', gain: 0.55 }];
      if (e.grade === 'ok') return e.auto ? [] : [{ name: 'ok', gain: 0.5 }];
      if (e.grade === 'miss') return [{ name: 'miss', gain: 0.5 }];
      return [{ name: 'off', gain: 0.3 }];
    case 'combo':
      return [{ name: 'combo', gain: 0.5 }];
    case 'multiplier':
      if (e.multiplier >= 4) return [{ name: 'combo4', gain: 0.55 }];
      if (e.multiplier === 3) return [{ name: 'combo3', gain: 0.55 }];
      if (e.multiplier === 2) return [{ name: 'combo2', gain: 0.55 }];
      return [];
    case 'collect':
      return [{ name: 'collect', gain: 1 }];
    case 'pad':
      return [{ name: 'pad', gain: 0.7 }];
    case 'ring':
      return [{ name: e.ring === 'dash' ? 'dash' : 'ring', gain: 0.5 }];
    case 'portal': {
      const k = e.effect.type;
      if (k === 'speed') return [{ name: 'speed', gain: 0.45 }];
      if (k === 'mode' || k === 'gravity') return [{ name: 'mode', gain: 0.4 }];
      return [{ name: 'portal', gain: 0.35 }];
    }
    case 'checkpoint':
      return [{ name: 'checkpoint', gain: ctx.practice ? 0.4 : 0.22 }];
    case 'overdrive':
      return [{ name: e.on ? 'overdrive' : 'overdriveOff', gain: e.on ? 0.6 : 0.45 }];
    case 'death':
      return [{ name: 'death', gain: 0.8 }];
    case 'complete':
      return [{ name: 'complete', gain: 0.7 }];
    default: {
      const t = e.type as string;
      const x = e as unknown as { phase?: string | number; defeated?: boolean; on?: boolean; tier?: number };
      if (t === 'rail') return x.phase === 'launch' ? [{ name: 'railLaunch' as SfxName, gain: 0.5 }] : x.phase === 'on' ? [{ name: 'railStart' as SfxName, gain: 0.35 }] : [];
      if (t === 'bossHit' && x.defeated) return [{ name: 'bossDefeat' as SfxName, gain: 0.8 }];
      if (t === 'boss' && typeof x.phase === 'number' && x.phase < 0) return [];
      if (t === 'streak') {
        const tiers = ['streak10', 'streak25', 'streak50', 'streak100'];
        return [{ name: tiers[Math.max(0, Math.min(3, (x.tier ?? 1) - 1))] as SfxName, gain: 0.55 }];
      }
      if (t === 'twin' && x.on === false) return [];
      // the attack lands with the first bolt of each call; the rest of the call is the music's lead
      if (t === 'bossFire') return (e as unknown as { first?: boolean }).first ? [{ name: 'bossAttack' as SfxName, gain: 0.4 }] : [];
      // a quiet tick on each beat-block phase flip (a rhythmic read, not an alarm)
      if (t === 'beatFlip') return [{ name: 'beatBlock' as SfxName, gain: 0.12 }];
      const n = WAVE2_SFX[t];
      return n ? [{ name: n as SfxName, gain: t === 'closeCall' || t === 'flourish' ? 0.4 : t === 'bossCall' ? 0.45 : 0.55 }] : [];
    }
  }
}

/** The haptic an event fires, if any. */
export function hapticFor(e: SimEvent): HapticName | null {
  switch (e.type) {
    case 'judge': return e.grade === 'perfect' && !e.auto ? 'perfect' : null;
    case 'collect': return 'shard';
    case 'combo': return 'combo';
    case 'overdrive': return e.on ? 'overdrive' : null;
    case 'death': return 'death';
    case 'complete': return 'complete';
    default: {
      const t = e.type as string;
      if (t === 'closeCall') return 'close';
      if (t === 'flawless') return 'flawless';
      if (t === 'streak') return 'streak';
      if (t === 'bossHit') return (e as unknown as { defeated?: boolean }).defeated ? 'bossDown' : 'bossHit';
      return null;
    }
  }
}

/**
 * Music layer levels for the sim's hype state. The `hype` stem fades in from
 * hype level 2 and is full in overdrive; `overdrive` (optional stem) only in
 * overdrive.
 */
export function layerTargets(hypeLevel: number, overdrive: boolean): { hype: number; overdrive: number } {
  if (overdrive) return { hype: 1, overdrive: 1 };
  return { hype: hypeLevel >= 2 ? Math.min(1, 0.35 + 0.2 * hypeLevel) : 0, overdrive: 0 };
}
