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

/** Every SFX the game can trigger (keep in sync with SfxName). */
export const SFX_NAMES: SfxName[] = [
  'perfect', 'great', 'ok', 'miss', 'off', 'collect', 'death', 'pad', 'ring', 'portal', 'checkpoint', 'combo', 'overdrive', 'complete', 'ui', 'countdown',
  'jump', 'land', 'combo2', 'combo3', 'combo4', 'dash', 'mode', 'speed', 'overdriveOff', 'respawn', 'rank', 'uiBack',
];

/** SFX that are pitched to the current chord by the director. */
const TONAL = new Set<SfxName>(['perfect', 'great', 'ok', 'collect', 'pad', 'ring', 'checkpoint', 'combo', 'combo2', 'combo3', 'combo4', 'complete', 'jump', 'respawn', 'overdrive']);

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

interface Spec { dur: number; gen: (noise: Float32Array, sr: number) => Gen }

/** Tonal SFX are written on A (69 = A4) so the director can shift them. */
const SPECS: Record<SfxName, Spec> = {
  perfect: { dur: 0.4, gen: () => arpGen([81, 93], 0.0, 0.11, 0.9, 0.42) },
  great: { dur: 0.28, gen: () => arpGen([81], 0, 0.08, 0.5, 0.45) },
  ok: { dur: 0.2, gen: () => arpGen([69], 0, 0.06, 0.3, 0.45) },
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
  jump: { dur: 0.05, gen: () => (t) => bell(hz(93), t, 0.2) * env(t, 0.0005, 0.012) * 0.18 },
  land: {
    dur: 0.07,
    gen: (nz) => (t, i) => (Math.sin(TAU * (120 - 500 * t) * t) * 0.5 + nz[i % nz.length] * 0.1 * Math.exp(-t * 200)) * env(t, 0.0005, 0.018) * 0.4,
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
};

/** Render one SFX to mono PCM at `sr` (instant attack, de-clicked tail). */
export function renderSfxPCM(name: SfxName, sr: number, noise = makeNoise(sr)): Float32Array {
  const spec = SPECS[name];
  const n = Math.max(1, Math.floor(spec.dur * sr));
  const d = new Float32Array(n);
  const gen = spec.gen(noise, sr);
  for (let i = 0; i < n; i++) d[i] = gen(i / sr, i);
  const fade = Math.min(n, Math.floor(0.006 * sr));
  for (let i = 0; i < fade; i++) d[n - 1 - i] *= i / fade;
  return d;
}

export function buildSfx(ctx: BaseAudioContext): Map<SfxName, AudioBuffer> {
  const sr = ctx.sampleRate;
  const noise = makeNoise(sr);
  const m = new Map<SfxName, AudioBuffer>();
  for (const name of SFX_NAMES) {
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
