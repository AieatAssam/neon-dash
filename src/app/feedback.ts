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
} as const;

export type HapticName = keyof typeof HAPTICS;

/** The SFX an event fires (empty for silent events). */
export function sfxFor(e: SimEvent, ctx: FeedbackContext): SfxCall[] {
  switch (e.type) {
    case 'jump':
      // auto jumps from holding stay quieter (the judge OK is silent for them)
      return [{ name: 'jump', gain: e.kind === 'auto' ? 0.15 : 0.25 }];
    case 'flip':
      return [{ name: 'jump', gain: 0.2, pitch: e.gravity === -1 ? 5 : 0 }];
    case 'land':
      return e.impact > 2 ? [{ name: 'land', gain: Math.min(0.3, 0.12 + e.impact * 0.012) }] : [];
    case 'judge':
      if (e.grade === 'perfect') return [{ name: 'perfect', gain: 0.55 }];
      if (e.grade === 'great') return [{ name: 'great', gain: 0.45 }];
      if (e.grade === 'ok') return e.auto ? [] : [{ name: 'ok', gain: 0.35 }];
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
      return [{ name: 'pad', gain: 0.5 }];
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
    default:
      return [];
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
    default: return null;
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
