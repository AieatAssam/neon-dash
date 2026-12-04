/**
 * Procedural one-shot SFX rendered straight into PCM at startup (pure JS, so
 * Node tests can render and measure them), plus the SfxDirector that keeps
 * gameplay SFX musical:
 *
 * - Tonal SFX are rendered on A (pitch class 9). The director shifts them to
 *   the chord that is sounding at the current song time, so a mashed PERFECT
 *   still lands on a chord tone.
 * - Consecutive PERFECTs climb the chord arpeggio (root, 3rd, 5th, octave ...)
 *   and a GREAT/OK/MISS resets the ladder. Perfect sync literally plays a
 *   rising arpeggio on top of the track.
 * - Everything is short, has an instant attack (feels on time) and a soft
 *   tail; death is a 0.3 s filtered drop that stays tolerable on the 100th try.
 */
import type { SongChart } from '../sim/song';
import { mulberry32 } from '../sim/rng';
import { chordTones } from './synth/theory';
import type { SfxName } from './types';

type Gen = (t: number, i: number) => number;

const TAU = Math.PI * 2;
const hz = (midi: number) => 440 * Math.pow(2, (midi - 69) / 12);
const env = (t: number, a: number, d: number) => (t < a ? t / a : Math.exp(-(t - a) / d));

/** Gain of the engine's SFX bus (the music bus runs at 1). Taps are favoured: see tests/audio-audibility.test.ts. */
export const SFX_BUS_GAIN = 1;
/** Gain of the engine's music bus: a little under unity so the press tick sits clearly on top (SFX/music balance favours taps). */
export const MUSIC_BUS_GAIN = 0.85;

/** The core SFX set (all wired by the app shell; keep in sync with SfxName). */
export const SFX_NAMES: SfxName[] = [
  'perfect', 'great', 'ok', 'miss', 'off', 'collect', 'death', 'pad', 'ring', 'portal', 'checkpoint', 'combo', 'overdrive', 'complete', 'ui', 'countdown',
  'jump', 'land', 'combo2', 'combo3', 'combo4', 'dash', 'mode', 'speed', 'overdriveOff', 'respawn', 'rank', 'uiBack',
];

/**
 * Wave 2 event SFX (close call, flawless section, perfect streaks, beat
 * flourish, teleport, rails, beat blocks, twin, boss). Kept apart from
 * SFX_NAMES (the core set the shell fires itself); every one is fired by a
 * sim event through src/app/feedback.ts. ALL_SFX_NAMES is what gets rendered.
 */
export const EVENT_SFX_NAMES: SfxName[] = [
  'closeCall', 'flawless', 'streak10', 'streak25', 'streak50', 'streak100', 'flourish',
  'teleport', 'railStart', 'railLaunch', 'beatBlock', 'twin',
  'bossTelegraph', 'bossAttack', 'bossHit', 'bossPhase', 'bossDefeat',
];

export const ALL_SFX_NAMES: SfxName[] = [...SFX_NAMES, ...EVENT_SFX_NAMES];

/** SFX that are pitched to the current chord by the director. */
const TONAL = new Set<SfxName>([
  'perfect', 'great', 'ok', 'collect', 'pad', 'ring', 'checkpoint', 'combo', 'combo2', 'combo3', 'combo4', 'complete', 'jump', 'respawn', 'overdrive',
  'closeCall', 'flawless', 'streak10', 'streak25', 'streak50', 'streak100', 'flourish', 'railLaunch', 'beatBlock', 'twin',
  'bossTelegraph', 'bossHit', 'bossPhase', 'bossDefeat',
]);

function makeNoise(sr: number): Float32Array {
  const rand = mulberry32(1234);
  const n = new Float32Array(sr);
  for (let i = 0; i < n.length; i++) n[i] = rand() * 2 - 1;
  return n;
}

function bell(f: number, t: number, bright: number): number {
  return Math.sin(TAU * f * t) + bright * 0.5 * Math.sin(TAU * f * 2 * t) * Math.exp(-t * 14) + bright * 0.25 * Math.sin(TAU * f * 3.01 * t) * Math.exp(-t * 30);
}

/** Notes on a time grid, each a decaying bell (an arpeggio). */
function arpGen(notes: number[], step: number, decay: number, bright: number, gain: number): Gen {
  return (t) => {
    let v = 0;
    for (let k = 0; k < notes.length; k++) {
      const tt = t - k * step;
      if (tt < 0) break;
      v += bell(hz(notes[k]), tt, bright) * env(tt, 0.002, decay);
    }
    return v * gain;
  };
}

function saw(ph: number): number {
  return 2 * (ph - Math.floor(ph)) - 1;
}

interface Spec {
  dur: number;
  gen: (noise: Float32Array, sr: number) => Gen;
  /** Normalize the rendered peak to this (new, layered SFX). */
  peak?: number;
}

/** Low thump: sine with a fast pitch drop (sub hits under stingers and boss SFX). */
function thump(t: number, f0: number, f1: number, dec: number): number {
  return Math.sin(TAU * (f0 * t + ((f1 - f0) * (1 - Math.exp(-t * 40))) / 40)) * Math.exp(-t / dec);
}

/** Saw stack (detuned) of MIDI notes at time t. */
function sawStack(notes: number[], t: number, det = 0.006): number {
  let v = 0;
  for (const n of notes) {
    const f = hz(n);
    v += saw(f * (1 - det) * t) + saw(f * (1 + det) * t) + 0.6 * saw(f * t + 0.31);
  }
  return v / (notes.length * 2.6);
}

/** One-pole low-pass state machine with a per-sample cutoff. */
function lpf(sr: number): (x: number, fc: number) => number {
  let y = 0;
  return (x, fc) => {
    y += (x - y) * (1 - Math.exp((-TAU * fc) / sr));
    return y;
  };
}

/** Tonal SFX are written on A (69 = A4) so the director can shift them. */
const SPECS: Record<SfxName, Spec> = {
  perfect: { dur: 0.4, gen: () => arpGen([81, 93], 0.0, 0.11, 0.9, 0.42) },
  great: { dur: 0.28, gen: () => arpGen([81], 0, 0.08, 0.5, 0.45) },
  // brighter than before (A5, not A4): an OK must not vanish under the bass
  ok: { dur: 0.2, gen: () => arpGen([81], 0, 0.06, 0.4, 0.42) },
  miss: {
    dur: 0.22,
    gen: (nz) => (t, i) => (Math.sin(TAU * (150 - 220 * t) * t) * 0.55 + nz[i % nz.length] * 0.12 * Math.exp(-t * 60)) * env(t, 0.001, 0.06) * 0.55,
  },
  off: {
    dur: 0.12,
    gen: (nz) => (t, i) => (Math.sin(TAU * 140 * t) * 0.6 + nz[i % nz.length] * 0.15) * env(t, 0.001, 0.025) * 0.45,
  },
  collect: { dur: 0.5, gen: () => arpGen([81, 85, 88, 93], 0.045, 0.1, 0.8, 0.3) },
  death: {
    dur: 0.32,
    gen: (nz, sr) => {
      let lp = 0;
      let ph = 0;
      return (t, i) => {
        // soft low "bwomp": falling sine + darkening noise, fast decay
        ph += (220 * Math.exp(-t * 9) + 45) / sr;
        const a = 1 - Math.exp(-(1800 * Math.exp(-t * 12) + 150) * TAU / sr);
        lp += (nz[(i >> 1) % nz.length] - lp) * a;
        return (Math.sin(TAU * ph) * 0.6 + lp * 0.5) * env(t, 0.002, 0.08) * 0.6;
      };
    },
  },
  pad: {
    dur: 0.3,
    gen: (_nz, sr) => {
      let ph = 0;
      return (t) => {
        ph += hz(57 + 24 * Math.min(1, t / 0.08)) / sr;
        return (Math.sin(TAU * ph) * 0.6 + saw(ph * 2) * 0.12) * env(t, 0.002, 0.08) * 0.5;
      };
    },
  },
  ring: { dur: 0.35, gen: () => arpGen([81, 88], 0.03, 0.1, 0.7, 0.32) },
  portal: {
    dur: 0.5,
    gen: (nz) => (t, i) => {
      const f = 200 * Math.pow(6, t / 0.5);
      return (Math.sin(TAU * f * t) * 0.25 + nz[i % nz.length] * 0.25 * (1 - t / 0.5)) * Math.sin((Math.PI * t) / 0.5) * 0.5;
    },
  },
  checkpoint: { dur: 0.45, gen: () => arpGen([69, 76, 81], 0.06, 0.15, 0.4, 0.3) },
  combo: { dur: 0.45, gen: () => arpGen([69, 73, 76, 81], 0.04, 0.09, 0.7, 0.3) },
  combo2: { dur: 0.45, gen: () => arpGen([69, 76, 81], 0.055, 0.1, 0.7, 0.32) },
  combo3: { dur: 0.55, gen: () => arpGen([69, 73, 76, 81, 85], 0.05, 0.1, 0.8, 0.3) },
  combo4: { dur: 0.75, gen: () => arpGen([69, 73, 76, 81, 85, 88, 93], 0.045, 0.12, 0.9, 0.28) },
  overdrive: {
    dur: 0.9,
    gen: (nz) => (t, i) => {
      const u = t / 0.9;
      const f = hz(45) * Math.pow(4, u);
      const body = (saw(f * t) + saw(f * 1.01 * t)) * 0.18 + nz[i % nz.length] * 0.2 * u;
      const hit = u > 0.8 ? Math.sin(TAU * hz(81) * (t - 0.72)) * 0.4 * Math.exp(-(t - 0.72) * 10) : 0;
      return (body * Math.min(1, t * 5) * (u > 0.8 ? Math.max(0, 1 - (u - 0.8) * 6) : 1) + hit) * 0.6;
    },
  },
  overdriveOff: {
    dur: 0.45,
    gen: (nz) => (t, i) => {
      const f = 900 * Math.exp(-t * 5);
      return (Math.sin(TAU * f * t) * 0.3 + nz[i % nz.length] * 0.12) * env(t, 0.003, 0.12) * 0.5;
    },
  },
  complete: {
    dur: 1.6,
    gen: () => {
      const arp = arpGen([69, 73, 76, 81, 85, 88], 0.08, 0.45, 0.6, 0.18);
      return (t, i) => {
        let v = arp(t, i);
        if (t > 0.5) for (const n of [81, 85, 88, 93]) v += Math.sin(TAU * hz(n) * t) * 0.07 * env(t - 0.5, 0.01, 0.5);
        return v;
      };
    },
  },
  ui: { dur: 0.05, gen: () => (t) => Math.sin(TAU * 1400 * t) * env(t, 0.0005, 0.01) * 0.35 },
  uiBack: { dur: 0.06, gen: () => (t) => Math.sin(TAU * 900 * t) * env(t, 0.0005, 0.014) * 0.35 },
  countdown: { dur: 0.15, gen: () => (t) => (Math.sin(TAU * 880 * t) + 0.3 * Math.sin(TAU * 1760 * t)) * env(t, 0.001, 0.045) * 0.35 },
  // the press tick: fired on EVERY press (whatever the grade, mode or cue), so it
  // must cut through a full drop: a bright two-partial bell (A6 + E7) over a
  // short high click, ~45 ms decay. The grade SFX only colours it.
  jump: {
    dur: 0.12,
    peak: 0.62,
    gen: (nz) => {
      let lp = 0;
      return (t, i) => {
        const x = nz[i % nz.length];
        lp += 0.6 * (x - lp);
        const click = (x - lp) * Math.exp(-t * 350);
        return bell(hz(93), t, 0.6) * env(t, 0.0005, 0.05) * 0.7 + Math.sin(TAU * hz(100) * t) * env(t, 0.0005, 0.03) * 0.35
          + Math.sin(TAU * hz(117) * t) * env(t, 0.0005, 0.02) * 0.25 + click * 0.55;
      };
    },
  },
  // landing: a low thump (felt) plus a mid "tock" (heard over the bass)
  land: {
    dur: 0.09,
    peak: 0.5,
    gen: (nz) => (t, i) =>
      Math.sin(TAU * (120 - 500 * t) * t) * env(t, 0.0005, 0.018) * 0.5
      + Math.sin(TAU * 1250 * t) * env(t, 0.0005, 0.022) * 0.5
      + Math.sin(TAU * 2900 * t) * env(t, 0.0005, 0.012) * 0.25
      + nz[i % nz.length] * 0.3 * Math.exp(-t * 200),
  },
  dash: {
    dur: 0.22,
    gen: (nz, sr) => {
      let bp = 0;
      let lp = 0;
      return (t, i) => {
        const f = 600 + 4000 * (t / 0.22);
        const g = Math.min(0.9, (TAU * f) / sr);
        lp += g * bp;
        bp += g * (nz[i % nz.length] - lp - bp * 0.6);
        return bp * Math.sin((Math.PI * t) / 0.22) * 0.5;
      };
    },
  },
  mode: {
    dur: 0.35,
    gen: (nz) => (t, i) => (saw(hz(57 + 12 * (t / 0.35)) * t) * 0.2 + nz[i % nz.length] * 0.15 * (1 - t / 0.35)) * env(t, 0.004, 0.12) * 0.5,
  },
  speed: {
    dur: 0.4,
    gen: () => (t) => {
      const f = 300 * Math.pow(3, t / 0.4);
      return (Math.sin(TAU * f * t) * 0.3 + saw(f * 0.5 * t) * 0.12) * Math.sin((Math.PI * t) / 0.4) * 0.5;
    },
  },
  respawn: { dur: 0.3, gen: () => arpGen([69, 76, 81], 0.035, 0.06, 0.5, 0.22) },
  rank: {
    dur: 0.5,
    gen: (nz) => (t, i) => {
      const thump = Math.sin(TAU * (70 + 140 * Math.exp(-t * 40)) * t) * Math.exp(-t * 9);
      const metal = (Math.sin(TAU * 1730 * t) + Math.sin(TAU * 2410 * t)) * 0.15 * Math.exp(-t * 14);
      return (thump * 0.7 + metal + nz[i % nz.length] * 0.2 * Math.exp(-t * 50)) * 0.55;
    },
  },
  // ------------------------------------------------ wave 2 event SFX
  closeCall: {
    dur: 0.36,
    peak: 0.75,
    gen: (nz, sr) => {
      const a = lpf(sr);
      const b = lpf(sr);
      return (t, i) => {
        // doppler whoosh (band of noise falling) + a bright fifth ping
        const fc = 5500 * Math.exp(-t * 7) + 500;
        const x = nz[i % nz.length];
        const band = a(x, fc) - b(x, fc * 0.35);
        const whoosh = band * Math.sin(Math.PI * Math.min(1, t / 0.34)) * 1.4;
        const ping = bell(hz(93), t, 0.8) * env(t, 0.0008, 0.06) * 0.5 + (t > 0.05 ? bell(hz(100), t - 0.05, 0.6) * env(t - 0.05, 0.001, 0.08) * 0.35 : 0);
        return whoosh * 0.6 + ping;
      };
    },
  },
  flawless: {
    dur: 1.4,
    peak: 0.8,
    gen: () => {
      const arp = arpGen([69, 76, 81, 85, 88, 93, 97], 0.05, 0.3, 0.9, 0.22);
      return (t, i) => {
        let v = arp(t, i);
        if (t > 0.3) for (const n of [81, 85, 88, 93]) v += Math.sin(TAU * hz(n) * t) * 0.06 * env(t - 0.3, 0.06, 0.45) * (1 + 0.3 * Math.sin(TAU * 7 * t));
        return v;
      };
    },
  },
  streak10: { dur: 0.45, peak: 0.6, gen: () => arpGen([81, 85, 88], 0.045, 0.1, 0.8, 0.3) },
  streak25: {
    dur: 0.62,
    peak: 0.65,
    gen: (nz) => {
      const arp = arpGen([76, 81, 85, 88, 93], 0.04, 0.12, 0.85, 0.27);
      return (t, i) => arp(t, i) + (nz[i % nz.length] - nz[(i + 1) % nz.length]) * 0.05 * env(t, 0.002, 0.15);
    },
  },
  streak50: {
    dur: 0.9,
    peak: 0.75,
    gen: () => {
      const arp = arpGen([69, 76, 81, 85, 88, 93], 0.04, 0.16, 0.9, 0.25);
      return (t, i) => arp(t, i) + thump(t, 160, 55, 0.12) * 0.35;
    },
  },
  streak100: {
    dur: 1.5,
    peak: 0.85,
    gen: (nz, sr) => {
      const arp = arpGen([69, 73, 76, 81, 85, 88, 93, 97, 100], 0.035, 0.25, 1, 0.22);
      const hp = lpf(sr);
      return (t, i) => {
        const x = nz[i % nz.length];
        const crash = (x - hp(x, 4000)) * 0.25 * env(t, 0.002, 0.5);
        let v = arp(t, i) + thump(t, 170, 50, 0.18) * 0.4 + crash;
        if (t > 0.35) for (const n of [69, 76, 81, 85]) v += sawStack([n], t) * 0.05 * env(t - 0.35, 0.08, 0.5);
        return v;
      };
    },
  },
  flourish: { dur: 0.32, peak: 0.5, gen: () => arpGen([93, 88, 85, 88, 93, 97], 0.028, 0.06, 0.9, 0.25) },
  teleport: {
    dur: 0.4,
    peak: 0.6,
    gen: () => {
      let ph = 0;
      let last = 0;
      return (t) => {
        // zap: fast fall then rise, ring-modulated for a phasey shimmer
        const f = t < 0.14 ? 2200 * Math.exp(-t * 14) + 180 : 180 + 2600 * (t - 0.14) / 0.26;
        ph += f * (t - last);
        last = t;
        const ring = Math.sin(TAU * 57 * t);
        return Math.sin(TAU * ph) * (0.6 + 0.4 * ring) * env(t, 0.001, 0.2);
      };
    },
  },
  railStart: {
    dur: 0.42,
    peak: 0.55,
    gen: (nz, sr) => {
      const a = lpf(sr);
      const b = lpf(sr);
      return (t, i) => {
        // metal scrape: resonant noise band + a square rasp
        const x = nz[i % nz.length];
        const band = a(x, 3800) - b(x, 2400);
        const rasp = (Math.sin(TAU * 1180 * t) > 0 ? 1 : -1) * 0.08 * Math.exp(-t * 9);
        return (band * 2.2 + rasp) * env(t, 0.002, 0.16);
      };
    },
  },
  railLaunch: {
    dur: 0.46,
    peak: 0.6,
    gen: () => {
      let ph = 0;
      let last = 0;
      return (t) => {
        const f = 300 * Math.pow(6, Math.min(1, t / 0.22));
        ph += f * (t - last);
        last = t;
        return Math.sin(TAU * ph) * 0.35 * env(t, 0.001, 0.12) + bell(hz(81), t, 0.7) * env(t, 0.001, 0.12) * 0.35 + (t > 0.12 ? bell(hz(88), t - 0.12, 0.8) * env(t - 0.12, 0.001, 0.12) * 0.3 : 0);
      };
    },
  },
  beatBlock: {
    dur: 0.14,
    peak: 0.5,
    gen: () => (t) => ((Math.sin(TAU * hz(81) * t) > 0 ? 1 : -1) * 0.3 + Math.sin(TAU * hz(88) * t) * 0.4) * env(t, 0.0005, 0.03),
  },
  twin: {
    dur: 0.46,
    peak: 0.55,
    gen: () => (t) => bell(hz(81), t, 0.7) * env(t, 0.001, 0.12) * 0.5 + bell(hz(81) * 1.004, t, 0.5) * env(t, 0.001, 0.12) * 0.3 + (t > 0.04 ? bell(hz(88), t - 0.04, 0.7) * env(t - 0.04, 0.001, 0.12) * 0.45 : 0),
  },
  bossTelegraph: {
    dur: 0.78,
    peak: 0.75,
    gen: (_nz, sr) => {
      const f = lpf(sr);
      return (t) => {
        // alarm: alternating root / fifth every 90 ms over a rising low drone
        const n = Math.floor(t / 0.09) % 2 ? 76 : 69;
        const alarm = f(sawStack([n], t, 0.004), 2600) * (0.6 + 0.4 * Math.sin(TAU * 11 * t));
        const drone = sawStack([33 + 2 * t], t, 0.01) * 0.5;
        return (alarm * 0.9 + drone) * env(t, 0.002, 0.5);
      };
    },
  },
  bossAttack: {
    dur: 0.85,
    peak: 0.85,
    gen: (nz, sr) => {
      const f = lpf(sr);
      let ph1 = 0;
      let ph2 = 0;
      let last = 0;
      return (t, i) => {
        // descending distorted growl + boom
        const fr = 420 * Math.exp(-t * 4.2) + 38;
        const dt = t - last;
        last = t;
        ph1 += fr * dt;
        ph2 += fr * 1.013 * dt;
        const growl = Math.tanh((saw(ph1) + saw(ph2)) * 2.5) * 0.5;
        const nzz = f(nz[i % nz.length], 900 * Math.exp(-t * 3) + 150) * 1.5;
        return (growl + nzz + thump(t, 120, 40, 0.25) * 0.8) * env(t, 0.001, 0.32);
      };
    },
  },
  bossHit: {
    dur: 0.95,
    peak: 0.9,
    gen: (_nz, sr) => {
      const f = lpf(sr);
      return (t) => {
        const sub = thump(t, 140, 45, 0.22);
        const clang = (Math.sin(TAU * 1730 * t) + Math.sin(TAU * 2410 * t) * 0.8 + Math.sin(TAU * 3150 * t) * 0.6) * 0.18 * Math.exp(-t * 9);
        const stab = Math.tanh(f(sawStack([45, 52, 57], t), 2400 * Math.exp(-t * 5) + 300) * 4) * 0.45 * Math.exp(-t * 4);
        return sub * 0.8 + clang + stab;
      };
    },
  },
  bossPhase: {
    dur: 1.7,
    peak: 0.85,
    gen: (_nz, sr) => {
      const f = lpf(sr);
      const f2 = lpf(sr);
      return (t) => {
        // cinematic "braam": power-chord saw cluster, filter blooms then closes
        const cut = 180 + 3200 * Math.min(1, t / 0.35) * Math.exp(-Math.max(0, t - 0.35) * 1.6);
        const x = sawStack([33, 40, 45, 52], t, 0.008);
        const y = f2(f(x, cut), cut);
        return Math.tanh(y * 5) * 0.6 * env(t, 0.004, 0.75) + thump(t, 110, 38, 0.4) * 0.6;
      };
    },
  },
  bossDefeat: {
    dur: 2.8,
    peak: 0.9,
    gen: (nz, sr) => {
      const lp = lpf(sr);
      const arp = arpGen([69, 73, 76, 81, 85, 88, 93], 0.07, 0.4, 0.9, 0.2);
      return (t, i) => {
        // explosion, then a rising major arpeggio and a swelling major chord
        const boom = (lp(nz[i % nz.length], 2500 * Math.exp(-t * 3) + 80) * 1.8 + thump(t, 150, 35, 0.6)) * Math.exp(-t * 1.6) * 0.8;
        let v = boom;
        if (t > 0.25) v += arp(t - 0.25, i);
        if (t > 0.6) v += sawStack([57, 64, 69, 73, 76], t, 0.007) * 0.35 * Math.min(1, (t - 0.6) / 0.5) * Math.exp(-Math.max(0, t - 1.4) * 1.5);
        return v;
      };
    },
  },
};

/** Render one SFX to mono PCM at `sr` (instant attack, de-clicked tail). */
/**
 * SFX packs (Locker cosmetics): small replacement sets for the jump and land
 * sounds. 'classic' is the stock set. Rendered on A like the stock jump, so
 * the director keeps the jump in key.
 */
export type SfxPackId = 'classic' | 'chip' | 'clap';
export const SFX_PACK_IDS: SfxPackId[] = ['classic', 'chip', 'clap'];
const PACKS: Record<Exclude<SfxPackId, 'classic'>, Partial<Record<SfxName, Spec>>> = {
  // 8-bit: a square-wave blip that drops a fifth, a short low square thud
  chip: {
    jump: { dur: 0.09, peak: 0.5, gen: () => (t) => Math.sign(Math.sin(TAU * hz(t < 0.025 ? 93 : 88) * t)) * env(t, 0.0005, 0.04) },
    land: { dur: 0.06, peak: 0.45, gen: () => (t) => Math.sign(Math.sin(TAU * hz(t < 0.012 ? 81 : 57) * t)) * env(t, 0.0005, 0.014) },
  },
  // a hand clap (three quick noise slaps and a tail) and a soft finger snap on landing
  clap: {
    jump: {
      dur: 0.12,
      peak: 0.65,
      gen: (nz) => {
        let lp = 0;
        return (t, i) => {
          const slaps = env(t, 0.0003, 0.004) + env(Math.max(0, t - 0.009), 0.0003, 0.004) * (t > 0.009 ? 1 : 0) + env(Math.max(0, t - 0.018), 0.0003, 0.03) * (t > 0.018 ? 1 : 0);
          const x = nz[i % nz.length];
          lp += 0.55 * (x - lp);
          return (x - lp) * slaps;
        };
      },
    },
    land: { dur: 0.05, peak: 0.4, gen: (nz) => (t, i) => nz[(i * 7) % nz.length] * env(t, 0.0003, 0.006) },
  },
};

/** Whether `id` names a known SFX pack. */
export function isSfxPack(id: string): id is SfxPackId {
  return (SFX_PACK_IDS as string[]).includes(id);
}

/** The replacement buffers a pack brings (empty for 'classic'). */
export function buildSfxPack(ctx: BaseAudioContext, pack: SfxPackId): Map<SfxName, AudioBuffer> {
  const m = new Map<SfxName, AudioBuffer>();
  if (pack === 'classic') return m;
  const sr = ctx.sampleRate;
  const noise = makeNoise(sr);
  for (const name of Object.keys(PACKS[pack]) as SfxName[]) {
    const pcm = renderSfxPCM(name, sr, noise, pack);
    const buf = ctx.createBuffer(1, pcm.length, sr);
    buf.copyToChannel(pcm as Float32Array<ArrayBuffer>, 0);
    m.set(name, buf);
  }
  return m;
}

export function renderSfxPCM(name: SfxName, sr: number, noise = makeNoise(sr), pack: SfxPackId = 'classic'): Float32Array {
  const spec = (pack !== 'classic' ? PACKS[pack][name] : undefined) ?? SPECS[name];
  const n = Math.max(1, Math.floor(spec.dur * sr));
  const d = new Float32Array(n);
  const gen = spec.gen(noise, sr);
  for (let i = 0; i < n; i++) d[i] = gen(i / sr, i);
  if (spec.peak) {
    let pk = 0;
    for (let i = 0; i < n; i++) pk = Math.max(pk, Math.abs(d[i]));
    if (pk > 0) for (let i = 0; i < n; i++) d[i] *= spec.peak / pk;
  }
  const fade = Math.min(n, Math.floor(0.006 * sr));
  for (let i = 0; i < fade; i++) d[n - 1 - i] *= i / fade;
  return d;
}

export function buildSfx(ctx: BaseAudioContext): Map<SfxName, AudioBuffer> {
  const sr = ctx.sampleRate;
  const noise = makeNoise(sr);
  const m = new Map<SfxName, AudioBuffer>();
  for (const name of ALL_SFX_NAMES) {
    const pcm = renderSfxPCM(name, sr, noise);
    const buf = ctx.createBuffer(1, pcm.length, sr);
    buf.copyToChannel(pcm as Float32Array<ArrayBuffer>, 0);
    m.set(name, buf);
  }
  return m;
}

/**
 * Keeps gameplay SFX in key. pitchFor() returns the semitone shift to apply
 * to an SFX (rendered on A) so it lands on the chord sounding at songTime,
 * and climbs the chord arpeggio on consecutive PERFECTs.
 */
export class SfxDirector {
  /** Consecutive PERFECT count. */
  streak = 0;

  reset(): void {
    this.streak = 0;
  }

  /** Semitone shift for `name` at `songTime` (0 when no chart is playing or the SFX is not tonal). */
  pitchFor(name: SfxName, chart: SongChart | null, songTime: number): number {
    if (name === 'perfect') this.streak++;
    else if (name === 'great' || name === 'ok' || name === 'miss' || name === 'off' || name === 'death') this.streak = 0;
    if (!chart || !TONAL.has(name)) return 0;
    const beat = Math.max(0, ((songTime - chart.offsetSec) * chart.bpm) / 60);
    const bar = Math.floor(beat / chart.beatsPerBar);
    const tones = chordTones(chart, bar); // semitones from the tonic, root position
    const rootPc = (chart.rootMidi + tones[0]) % 12;
    // nearest transposition of A (pc 9) onto the chord root, within -6..+5
    let shift = (((rootPc - 9) % 12) + 12) % 12;
    if (shift > 5) shift -= 12;
    if (name === 'perfect') {
      // ladder through the chord: root, 3rd, 5th, octave, 10th (then stays
      // on top). The base octave keeps the top at <= +12 semitones, so the
      // playback rate stays within ~0.42..2.
      const rel = [0, tones[1] - tones[0], tones[2] - tones[0]];
      const k = Math.min(this.streak - 1, 4);
      const base = shift > -4 ? shift - 12 : shift;
      return base + rel[k % 3] + 12 * Math.floor(k / 3);
    }
    if (name === 'great') return shift + (tones[2] - tones[0]) - 12;
    return shift;
  }
}
