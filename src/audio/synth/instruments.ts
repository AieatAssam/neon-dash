/**
 * Instrument one-shots for the offline synth. Every function renders a single
 * hit or note into fresh PCM (mono Float32Array, or [L, R] for wide sounds)
 * and is memoized per render through `Kit.memo`, so a kick that plays 200
 * times is synthesized once and then only mixed. All transients start at
 * sample 0, which keeps every hit sample-accurate on the beat grid.
 */
import { blep, ftanh, midiHz, NOISE, NOISE_MASK, OnePole, sinp, TSVF } from './dsp';

export type Mono = Float32Array;
export type Stereo = [Float32Array, Float32Array];

export class Kit {
  private cache = new Map<string, Mono | Stereo>();
  constructor(readonly sr: number) {}
  memo<T extends Mono | Stereo>(key: string, fn: () => T): T {
    let v = this.cache.get(key) as T | undefined;
    if (!v) {
      v = fn();
      this.cache.set(key, v);
    }
    return v;
  }
  /** Samples for a duration (s). */
  n(sec: number): number {
    return Math.max(1, Math.round(sec * this.sr));
  }
}

function fadeOut(b: Float32Array, samples: number): void {
  const n = b.length;
  const f = Math.min(samples, n);
  for (let i = 0; i < f; i++) b[n - 1 - i] *= i / f;
}

// ---------------------------------------------------------------- drums

export type KickStyle = 'punch' | 'soft' | 'rumble' | 'hard' | 'muffled';

interface KickSpec { f1: number; f0: number; sw: number; dec: number; len: number; click: number; drive: number; hold: number; lp: number }

const KICKS: Record<KickStyle, KickSpec> = {
  punch: { f1: 175, f0: 50, sw: 0.03, dec: 0.17, len: 0.36, click: 0.9, drive: 2.4, hold: 0, lp: 0 },
  soft: { f1: 135, f0: 52, sw: 0.038, dec: 0.2, len: 0.38, click: 0.3, drive: 1.4, hold: 0, lp: 0 },
  rumble: { f1: 190, f0: 45, sw: 0.028, dec: 0.26, len: 0.48, click: 0.8, drive: 3.2, hold: 0, lp: 0 },
  hard: { f1: 420, f0: 46, sw: 0.016, dec: 0.07, len: 0.34, click: 0.6, drive: 6, hold: 0.13, lp: 2400 },
  muffled: { f1: 120, f0: 50, sw: 0.035, dec: 0.16, len: 0.3, click: 0, drive: 1.2, hold: 0, lp: 260 },
};

/** Kick: sine with exponential pitch sweep, click and saturation. tailHz retunes the body (hard kicks). */
export function kick(k: Kit, style: KickStyle, tailHz = 0): Mono {
  return k.memo(`kick:${style}:${tailHz.toFixed(1)}`, () => {
    const s = KICKS[style];
    const sr = k.sr;
    const n = k.n(s.len);
    const out = new Float32Array(n);
    const f0 = tailHz || s.f0;
    const lp = new TSVF();
    if (s.lp) lp.set(s.lp, sr, 0.9);
    const clickN = Math.floor(0.009 * sr);
    const hp = new OnePole();
    hp.set(1500, sr);
    const norm = 1 / ftanh(s.drive);
    let ph = 0.25; // start at the sine peak for a hard, sample-exact transient
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      ph += (f0 + (s.f1 - f0) * Math.exp(-t / s.sw)) / sr;
      const amp = t < s.hold ? 1 : Math.exp(-(t - s.hold) / s.dec);
      let x = ftanh(sinp(ph) * amp * s.drive) * norm;
      if (s.lp) x = lp.tick(x) * 1.1;
      // "top" layer: a bright knock + noise click after the saturator, so the
      // beat reads on small phone speakers that cannot reproduce the body
      if (i < clickN) {
        const u = 1 - i / clickN;
        x += (hp.hp(NOISE[i & NOISE_MASK]) * 0.8 + sinp(t * 2600) * 0.5) * s.click * u * u;
      }
      out[i] = x;
    }
    fadeOut(out, k.n(0.01));
    return out;
  });
}

function noiseBurst(out: Float32Array, at: number, len: number, dec: number, gain: number, f: TSVF, mode: 'band' | 'high' | 'low', seed: number): void {
  for (let i = 0; i < len && at + i < out.length; i++) {
    f.tick(NOISE[(seed + i) & NOISE_MASK]);
    const v = mode === 'band' ? f.band : mode === 'high' ? f.high : f.low;
    out[at + i] += v * gain * Math.exp(-i / dec);
  }
}

/** Clap: four band-passed noise bursts, the last with a tail. */
export function clap(k: Kit): Mono {
  return k.memo('clap', () => {
    const sr = k.sr;
    const out = new Float32Array(k.n(0.4));
    const f = new TSVF();
    f.set(1250, sr, 1.4);
    for (let r = 0; r < 4; r++) {
      const last = r === 3;
      noiseBurst(out, k.n(r * 0.007), k.n(last ? 0.35 : 0.01), (last ? 0.065 : 0.004) * sr, last ? 1.3 : r === 0 ? 1.5 : 1.1, f, 'band', r * 977);
    }
    fadeOut(out, k.n(0.02));
    return out;
  });
}

/** Snare: pitched body + noise. gated = big 80s gated tail. pitch = tuning offset (semitones, for rolls). */
export function snare(k: Kit, gated = false, pitch = 0): Mono {
  return k.memo(`snare:${gated}:${pitch}`, () => {
    const sr = k.sr;
    const len = gated ? 0.32 : 0.25;
    const n = k.n(len);
    const out = new Float32Array(n);
    const f = new TSVF();
    f.set(1800 * Math.pow(2, pitch / 24), sr, 0.6);
    const base = 185 * Math.pow(2, pitch / 12);
    let ph = 0.25;
    const ndec = gated ? 0.2 : 0.07;
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      ph += (base * (1 + 0.5 * Math.exp(-t / 0.01))) / sr;
      const body = sinp(ph) * Math.exp(-t / 0.05) * 0.8;
      f.tick(NOISE[(i + 5000) & NOISE_MASK]);
      let nz = f.high * Math.exp(-t / ndec) * 0.75;
      if (gated && t > 0.24) nz *= Math.max(0, 1 - (t - 0.24) / 0.06);
      out[i] = ftanh((body + nz) * 1.4);
    }
    fadeOut(out, k.n(0.01));
    return out;
  });
}

const METAL = [263, 400, 421, 474, 587, 845];

/** Hi-hat from six detuned squares plus noise, high-passed. */
export function hat(k: Kit, open: boolean): Mono {
  return k.memo(`hat:${open}`, () => {
    const sr = k.sr;
    const dec = open ? 0.13 : 0.032;
    const n = k.n(open ? 0.5 : 0.12);
    const out = new Float32Array(n);
    const hp = new TSVF();
    hp.set(Math.min(7600, sr * 0.36), sr, 0.8);
    const bp = new TSVF();
    bp.set(Math.min(10500, sr * 0.42), sr, 0.9);
    const ph = new Float64Array(6);
    for (let i = 0; i < n; i++) {
      let m = 0;
      for (let j = 0; j < 6; j++) {
        ph[j] += (METAL[j] * 2.1) / sr;
        m += ph[j] - Math.floor(ph[j]) < 0.5 ? 1 : -1;
      }
      const x = m * 0.12 + NOISE[(i + 9000) & NOISE_MASK] * 0.6;
      hp.tick(x);
      bp.tick(hp.high);
      out[i] = (hp.high * 0.6 + bp.band * 0.8) * Math.exp(-i / (dec * sr));
    }
    fadeOut(out, k.n(0.008));
    return out;
  });
}

/** Ride: bright metallic wash with a bell partial. */
export function ride(k: Kit): Mono {
  return k.memo('ride', () => {
    const sr = k.sr;
    const n = k.n(0.9);
    const out = new Float32Array(n);
    const bp = new TSVF();
    bp.set(Math.min(6200, sr * 0.4), sr, 1.1);
    const ph = new Float64Array(6);
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      let m = 0;
      for (let j = 0; j < 6; j++) {
        ph[j] += (METAL[j] * 3.3) / sr;
        m += ph[j] - Math.floor(ph[j]) < 0.5 ? 1 : -1;
      }
      bp.tick(m * 0.15 + NOISE[(i + 31000) & NOISE_MASK] * 0.25);
      const bell = sinp(t * 2350) * 0.2 * Math.exp(-t / 0.15);
      out[i] = (bp.band * Math.exp(-t / 0.35) + bell) * (t < 0.002 ? t / 0.002 + 0.3 : 1);
    }
    fadeOut(out, k.n(0.05));
    return out;
  });
}

/** Rim/click: the dry pulse used in breaks so the beat never disappears. */
export function rim(k: Kit): Mono {
  return k.memo('rim', () => {
    const sr = k.sr;
    const n = k.n(0.06);
    const out = new Float32Array(n);
    const bp = new TSVF();
    bp.set(2100, sr, 2.5);
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      const x = sinp(t * 1650) * 0.6 + sinp(t * 820) * 0.5 + NOISE[(i + 700) & NOISE_MASK] * 0.4;
      bp.tick(x);
      out[i] = (bp.band * 1.6 + x * 0.25) * Math.exp(-t / 0.012);
    }
    return out;
  });
}

/** Tom: pitched sine drop. */
export function tom(k: Kit, hz: number): Mono {
  return k.memo(`tom:${hz.toFixed(1)}`, () => {
    const sr = k.sr;
    const n = k.n(0.35);
    const out = new Float32Array(n);
    let ph = 0.25;
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      ph += (hz * (1 + 0.7 * Math.exp(-t / 0.03))) / sr;
      out[i] = ftanh(1.6 * (sinp(ph) * Math.exp(-t / 0.16) + NOISE[i & NOISE_MASK] * 0.15 * Math.exp(-t / 0.01)));
    }
    fadeOut(out, k.n(0.02));
    return out;
  });
}

/** Crash cymbal (stereo, decorrelated noise per side). */
export function crash(k: Kit): Stereo {
  return k.memo('crash', () => {
    const sr = k.sr;
    const n = k.n(2.2);
    const res: Float32Array[] = [];
    for (let c = 0; c < 2; c++) {
      const out = new Float32Array(n);
      const hp = new TSVF();
      hp.set(Math.min(4200, sr * 0.3), sr, 0.7);
      const ph = new Float64Array(6);
      for (let i = 0; i < n; i++) {
        const t = i / sr;
        let m = 0;
        for (let j = 0; j < 6; j++) {
          ph[j] += (METAL[j] * (2.7 + c * 0.13)) / sr;
          m += ph[j] - Math.floor(ph[j]) < 0.5 ? 1 : -1;
        }
        hp.tick(m * 0.08 + NOISE[(i * 3 + c * 50000) & NOISE_MASK] * 0.7);
        out[i] = hp.high * (0.55 * Math.exp(-t / 0.7) + 0.45 * Math.exp(-t / 0.08));
      }
      fadeOut(out, k.n(0.2));
      res.push(out);
    }
    return res as Stereo;
  });
}

/** Reverse cymbal of `sec` seconds that swells into its last sample. */
export function reverseCymbal(k: Kit, sec: number): Stereo {
  return k.memo(`rev:${sec.toFixed(3)}`, () => {
    const [cl, cr] = crash(k);
    const n = Math.min(k.n(sec), cl.length);
    const L = new Float32Array(n);
    const R = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      L[n - 1 - i] = cl[i];
      R[n - 1 - i] = cr[i];
    }
    const f = k.n(0.004);
    for (let i = 0; i < f; i++) {
      L[n - 1 - i] *= i / f;
      R[n - 1 - i] *= i / f;
    }
    return [L, R];
  });
}

/** Drop impact: sub boom + filtered noise. */
export function impact(k: Kit): Mono {
  return k.memo('impact', () => {
    const sr = k.sr;
    const n = k.n(1.6);
    const out = new Float32Array(n);
    const lp = new TSVF();
    lp.set(500, sr, 0.7);
    let ph = 0.25;
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      ph += (36 + 60 * Math.exp(-t / 0.08)) / sr;
      const boom = sinp(ph) * Math.exp(-t / 0.55);
      lp.tick(NOISE[(i + 12345) & NOISE_MASK]);
      out[i] = ftanh(1.5 * (boom + lp.low * 1.2 * Math.exp(-t / 0.25)));
    }
    fadeOut(out, k.n(0.1));
    return out;
  });
}

/** Noise riser: band-pass sweep up with rising level (stereo). */
export function riser(k: Kit, sec: number): Stereo {
  return k.memo(`riser:${sec.toFixed(3)}`, () => {
    const sr = k.sr;
    const n = k.n(sec);
    const res: Float32Array[] = [];
    for (let c = 0; c < 2; c++) {
      const out = new Float32Array(n);
      const f = new TSVF();
      let ph = 0;
      for (let i = 0; i < n; i++) {
        const u = i / n;
        if ((i & 15) === 0) f.set(350 * Math.pow(24, u), sr, 1.2 + 3 * u);
        f.tick(NOISE[(i * 5 + c * 40000) & NOISE_MASK]);
        ph += (110 * Math.pow(8, u) * (c ? 1.006 : 0.994)) / sr;
        const saw = 2 * (ph - Math.floor(ph)) - 1;
        out[i] = (f.band * 0.9 + saw * 0.06 * u) * u * u;
      }
      fadeOut(out, k.n(0.01));
      res.push(out);
    }
    return res as Stereo;
  });
}

/** Down-sweep after a drop hits. */
export function downlifter(k: Kit, sec: number): Mono {
  return k.memo(`down:${sec.toFixed(3)}`, () => {
    const sr = k.sr;
    const n = k.n(sec);
    const out = new Float32Array(n);
    const f = new TSVF();
    for (let i = 0; i < n; i++) {
      const u = i / n;
      if ((i & 15) === 0) f.set(7000 * Math.pow(1 / 30, u), sr, 1.5);
      f.tick(NOISE[(i * 7 + 777) & NOISE_MASK]);
      out[i] = f.band * (1 - u) * (1 - u) * Math.min(1, i / (0.01 * sr));
    }
    return out;
  });
}

// ---------------------------------------------------------------- tonal

/** Band-limited saw step: returns sample and advances phase in place. */
function sawAt(ph: number, dt: number): number {
  return 2 * ph - 1 - blep(ph, dt);
}

export type BassStyle = 'saw' | 'reese' | 'sub' | 'swell' | 'square';

/** Bass note (mono). cutoff in Hz; env adds a short filter pluck. */
export function bass(k: Kit, style: BassStyle, midi: number, sec: number, cutoff: number, env = 1): Mono {
  const ns = k.n(sec);
  return k.memo(`bass:${style}:${midi}:${ns}:${Math.round(cutoff)}:${env}`, () => {
    const sr = k.sr;
    const rel = k.n(0.018);
    const n = ns + rel;
    const out = new Float32Array(n);
    const hz = midiHz(midi);
    const det = style === 'reese' ? 0.012 : 0.0035;
    const d1 = (hz * (1 - det)) / sr;
    const d2 = (hz * (1 + det)) / sr;
    let p1 = 0.1;
    let p2 = 0.6;
    let ps = 0.25;
    const f = new TSVF();
    const att = k.n(style === 'swell' ? sec * 0.9 : 0.003);
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      if ((i & 15) === 0) {
        const c = style === 'swell' ? cutoff * (0.3 + 0.9 * Math.min(1, i / att)) : cutoff + env * cutoff * 2.2 * Math.exp(-t / 0.07);
        f.set(c, sr, style === 'reese' ? 1.1 : 1.3);
      }
      p1 += d1;
      if (p1 >= 1) p1 -= 1;
      p2 += d2;
      if (p2 >= 1) p2 -= 1;
      ps += hz / sr;
      let osc: number;
      if (style === 'square') osc = (p1 < 0.5 ? 1 : -1) * 0.7 + sawAt(p2, d2) * 0.3;
      else osc = (sawAt(p1, d1) + sawAt(p2, d2)) * 0.5;
      const sub = sinp(ps);
      let x: number;
      if (style === 'sub') x = sub * 0.9 + f.tick(osc) * 0.35;
      else x = f.tick(osc) * 0.8 + sub * (style === 'reese' ? 0.55 : 0.45);
      let a: number;
      if (style === 'swell') {
        const u = Math.min(1, i / att);
        a = u * u * u;
      } else a = i < att ? i / att : 1;
      if (i >= ns) a *= 1 - (i - ns) / rel;
      out[i] = ftanh(x * (style === 'reese' ? 2.2 : 1.5)) * a;
    }
    return out;
  });
}

export interface ChordOpts {
  voices: number;
  /** Detune spread in semitones (outer voices). */
  detune: number;
  cutoff: number;
  /** Extra cutoff at note start, decays with envDecay. */
  envCut: number;
  envDecay: number;
  attack: number;
  release: number;
  /** Amplitude decay time (0 = sustain). */
  decay: number;
  q?: number;
}

/** Detuned-unison saw stack (supersaw) for chords, stabs, pads and leads. Stereo. */
export function supersaw(k: Kit, midis: number[], sec: number, o: ChordOpts): Stereo {
  const ns = k.n(sec);
  const key = `ss:${midis.join(',')}:${ns}:${o.voices}:${o.detune}:${Math.round(o.cutoff)}:${Math.round(o.envCut)}:${o.envDecay}:${o.attack}:${o.release}:${o.decay}:${o.q ?? 0}`;
  return k.memo(key, () => {
    const sr = k.sr;
    const rel = k.n(o.release);
    const n = ns + rel;
    const L = new Float32Array(n);
    const R = new Float32Array(n);
    const V = o.voices;
    const fl = new TSVF();
    const fr = new TSVF();
    const att = k.n(o.attack);
    const nv = midis.length * V;
    const phs = new Float64Array(nv);
    const incs = new Float64Array(nv);
    const side = new Float32Array(nv);
    let seed = 1;
    for (let m = 0; m < midis.length; m++) {
      for (let v = 0; v < V; v++) {
        const off = V === 1 ? 0 : (v / (V - 1)) * 2 - 1;
        const j = m * V + v;
        incs[j] = midiHz(midis[m] + off * o.detune) / sr;
        seed = (seed * 16807) % 2147483647;
        phs[j] = (seed % 1000) / 1000;
        side[j] = V === 1 ? 0 : off;
      }
    }
    const norm = 1.1 / Math.sqrt(nv);
    for (let i = 0; i < n; i++) {
      if ((i & 31) === 0) {
        const t = i / sr;
        const c = o.cutoff + o.envCut * Math.exp(-t / o.envDecay);
        fl.set(c, sr, o.q ?? 0.8);
        fr.set(c, sr, o.q ?? 0.8);
      }
      let l = 0;
      let r = 0;
      for (let j = 0; j < nv; j++) {
        const dt = incs[j];
        let p = phs[j] + dt;
        if (p >= 1) p -= 1;
        phs[j] = p;
        let s = 2 * p - 1;
        if (p < dt) {
          const x = p / dt;
          s -= x + x - x * x - 1;
        } else if (p > 1 - dt) {
          const x = (p - 1) / dt;
          s -= x * x + x + x + 1;
        }
        const w = side[j];
        l += s * (1 - w * 0.7);
        r += s * (1 + w * 0.7);
      }
      let a = i < att ? i / att : 1;
      if (o.decay > 0) a *= Math.exp(-i / (o.decay * sr));
      if (i >= ns) a *= 1 - (i - ns) / rel;
      L[i] = fl.tick(l * norm) * a;
      R[i] = fr.tick(r * norm) * a;
    }
    return [L, R];
  });
}

/** Pluck: two detuned saws through a decaying low-pass. bright 0..1. */
export function pluck(k: Kit, midi: number, sec: number, bright: number, square = false): Mono {
  const ns = k.n(sec);
  const b = Math.round(bright * 10) / 10;
  return k.memo(`pluck:${midi}:${ns}:${b}:${square}`, () => {
    const sr = k.sr;
    const rel = k.n(0.03);
    const n = ns + rel;
    const out = new Float32Array(n);
    const hz = midiHz(midi);
    const d1 = (hz * 0.996) / sr;
    const d2 = (hz * 1.004) / sr;
    let p1 = 0;
    let p2 = 0.5;
    const f = new TSVF();
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      if ((i & 15) === 0) f.set(250 + (600 + 5200 * b) * Math.exp(-t / 0.07), sr, 1.1);
      p1 += d1;
      if (p1 >= 1) p1 -= 1;
      p2 += d2;
      if (p2 >= 1) p2 -= 1;
      const o = square ? (p1 < 0.5 ? 0.8 : -0.8) + sawAt(p2, d2) * 0.3 : (sawAt(p1, d1) + sawAt(p2, d2)) * 0.5;
      let a = Math.exp(-t / 0.22) * Math.min(1, i / (0.0015 * sr));
      if (i >= ns) a *= 1 - (i - ns) / rel;
      out[i] = f.tick(o) * a;
    }
    return out;
  });
}

export type LeadKind = 'warm' | 'screech' | 'siren' | 'bell' | 'glass' | 'pulse' | 'boss';

/**
 * Mono-synth lead note (stereo via detuned pair).
 *   warm    bright saw pair + sub square, vibrato after 180 ms
 *   screech hard-dance screech (pitch scoop, resonant, driven)
 *   siren   square pair
 *   bell    sine bell
 *   glass   crystalline FM bell-pluck (inharmonic 3.5x modulator), wide
 *   pulse   PWM pulse lead (band-limited, saw-minus-saw), the second twin voice
 *   boss    aggressive growl: 3 detuned saws + sub square, pitch dive, wah, heavy drive
 */
export function lead(k: Kit, kind: LeadKind, midi: number, sec: number, bright = 1): Stereo {
  const ns = k.n(sec);
  return k.memo(`lead:${kind}:${midi}:${ns}:${bright}`, () => {
    const sr = k.sr;
    const rel = k.n(kind === 'bell' ? 0.4 : kind === 'glass' ? 0.25 : 0.09);
    const n = ns + rel;
    const L = new Float32Array(n);
    const R = new Float32Array(n);
    const hz = midiHz(midi);
    let p1 = 0;
    let p2 = 0.37;
    let p3 = 0.71;
    let p4 = 0.13;
    let pm = 0;
    const fl = new TSVF();
    const fr = new TSVF();
    const att = k.n(kind === 'warm' ? 0.008 : kind === 'glass' ? 0.004 : 0.003);
    const nyq = sr * 0.45;
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      let semis = 0;
      if (kind === 'warm' || kind === 'siren' || kind === 'pulse') semis = 0.18 * Math.min(1, Math.max(0, (t - 0.18) * 4)) * sinp(t * 5.2);
      if (kind === 'screech') semis = -2.5 * Math.exp(-t / 0.025) + 0.25 * sinp(t * 6.5) * Math.min(1, t * 6);
      if (kind === 'boss') semis = 7 * Math.exp(-t / 0.028) + 0.35 * sinp(t * 7.5) * Math.min(1, t * 5);
      const f = hz * Math.pow(2, semis / 12);
      const d1 = (f * 0.995) / sr;
      const d2 = (f * 1.005) / sr;
      p1 += d1;
      if (p1 >= 1) p1 -= 1;
      p2 += d2;
      if (p2 >= 1) p2 -= 1;
      p3 += (f * 0.5) / sr;
      if (p3 >= 1) p3 -= 1;
      if ((i & 31) === 0) {
        let c: number;
        let q = 0.9;
        if (kind === 'warm') c = (2600 + 3200 * bright) + 3500 * Math.exp(-t / 0.12);
        else if (kind === 'screech') {
          c = 2400 + 1800 * sinp(t * 3.2);
          q = 2.2;
        } else if (kind === 'siren') c = 2600 * bright + 1200;
        else if (kind === 'pulse') c = 3800 * bright + 1800 + 2500 * Math.exp(-t / 0.08);
        else if (kind === 'boss') {
          c = 950 + 1500 * (0.5 + 0.5 * sinp(t * 4)) + 3000 * Math.exp(-t / 0.05);
          q = 3;
        } else c = 5000;
        fl.set(Math.min(nyq, c), sr, q);
        fr.set(Math.min(nyq, c * 1.03), sr, q);
      }
      let l: number;
      let r: number;
      if (kind === 'bell') {
        const e = Math.exp(-t / 0.5);
        l = r = (sinp(p1 * 2) * 0.6 + sinp(p1 * 4.01) * 0.3 * Math.exp(-t / 0.08) + sinp(p1) * 0.4) * e;
      } else if (kind === 'glass') {
        // FM: carrier at f, modulator at 3.5 f with a decaying index
        pm += (f * 3.5) / sr;
        if (pm >= 1) pm -= 1;
        const idx = 0.35 + 0.9 * Math.exp(-t / 0.06);
        const mod = sinp(pm) * idx;
        const e = 0.75 * Math.exp(-t / 0.22) + 0.25 * Math.exp(-t / 1.2);
        p4 += (f * 2.003) / sr;
        if (p4 >= 1) p4 -= 1;
        l = (sinp(p1 + mod) + 0.3 * sinp(p4) * Math.exp(-t / 0.1)) * e;
        r = (sinp(p2 + mod) + 0.3 * sinp(p4 + 0.25) * Math.exp(-t / 0.1)) * e;
      } else if (kind === 'siren') {
        l = (p1 < 0.5 ? 0.6 : -0.6) + sawAt(p2, d2) * 0.3;
        r = (p2 < 0.5 ? 0.6 : -0.6) + sawAt(p1, d1) * 0.3;
      } else if (kind === 'pulse') {
        // band-limited pulse = saw(p) - saw(p + width), width swept slowly
        const w = 0.5 + 0.32 * sinp(t * 0.9 + 0.25);
        let q1 = p1 + w;
        if (q1 >= 1) q1 -= 1;
        let q2 = p2 + w;
        if (q2 >= 1) q2 -= 1;
        l = (sawAt(p1, d1) - sawAt(q1, d1)) * 0.45 + sawAt(p2, d2) * 0.15;
        r = (sawAt(p2, d2) - sawAt(q2, d2)) * 0.45 + sawAt(p1, d1) * 0.15;
      } else if (kind === 'boss') {
        p4 += (f * 1.012) / sr;
        if (p4 >= 1) p4 -= 1;
        const a = sawAt(p1, d1);
        const b = sawAt(p2, d2);
        const c = sawAt(p4, (f * 1.012) / sr);
        const sub = p3 < 0.5 ? 0.5 : -0.5;
        l = a * 0.5 + c * 0.35 + b * 0.2 + sub;
        r = b * 0.5 + c * 0.35 + a * 0.2 + sub;
      } else {
        const a = sawAt(p1, d1);
        const b = sawAt(p2, d2);
        const sub = p3 < 0.5 ? 0.35 : -0.35;
        l = a * 0.7 + b * 0.3 + sub;
        r = b * 0.7 + a * 0.3 + sub;
      }
      if (kind === 'screech') {
        l = ftanh(l * 3.5);
        r = ftanh(r * 3.5);
      }
      let amp = i < att ? i / att : 1;
      if (i >= ns) amp *= 1 - (i - ns) / rel;
      if (kind === 'bell' || kind === 'glass') {
        L[i] = l * amp * 0.6;
        R[i] = r * amp * 0.6;
      } else if (kind === 'boss') {
        L[i] = ftanh(fl.tick(l) * 4.5) * amp * 0.55;
        R[i] = ftanh(fr.tick(r) * 4.5) * amp * 0.55;
      } else {
        L[i] = fl.tick(l) * amp * 0.6;
        R[i] = fr.tick(r) * amp * 0.6;
      }
    }
    return [L, R];
  });
}

/** Sum of a stereo buffer to mono (memoized per source buffer). */
export function toMono(k: Kit, key: string, src: Stereo): Mono {
  return k.memo(`mono:${key}`, () => {
    const out = new Float32Array(src[0].length);
    for (let i = 0; i < out.length; i++) out[i] = (src[0][i] + src[1][i]) * 0.5;
    return out;
  });
}

/** Sub sine note (pure low end for drops; mono). */
export function sub(k: Kit, midi: number, sec: number): Mono {
  const ns = k.n(sec);
  return k.memo(`sub:${midi}:${ns}`, () => {
    const sr = k.sr;
    const rel = k.n(0.03);
    const n = ns + rel;
    const out = new Float32Array(n);
    const hz = midiHz(midi);
    const att = k.n(0.006);
    let ph = 0;
    for (let i = 0; i < n; i++) {
      ph += hz / sr;
      let a = i < att ? i / att : 1;
      if (i >= ns) a *= 1 - (i - ns) / rel;
      out[i] = ftanh(sinp(ph) * 1.3) * a;
    }
    return out;
  });
}

/** Stutter: `count` retriggered copies of the first `sliceSec` of a buffer, decaying (glitch ear candy). */
export function stutter(k: Kit, key: string, src: Mono, sliceSec: number, count: number): Mono {
  const sl = k.n(sliceSec);
  return k.memo(`stut:${key}:${sl}:${count}`, () => {
    const out = new Float32Array(sl * count);
    const f = Math.min(sl >> 2, k.n(0.002));
    for (let c = 0; c < count; c++) {
      const g = 1 - c * (0.5 / count);
      for (let i = 0; i < sl && i < src.length; i++) {
        let e = 1;
        if (i < f) e = i / f;
        else if (i > sl - f) e = (sl - i) / f;
        out[c * sl + i] = src[i] * g * e;
      }
    }
    return out;
  });
}

/** Formant tables (F1, F2, F3) for synthesized vocal-chop vowels. */
const VOWELS: Record<string, [number, number, number]> = {
  a: [800, 1150, 2900],
  o: [450, 800, 2830],
  e: [400, 2000, 2600],
  i: [290, 2250, 3000],
  u: [325, 700, 2530],
};

/** Vocal-chop-like formant stab: pulse source through three formant band-passes, morphing v1 -> v2. */
export function chop(k: Kit, midi: number, sec: number, v1: string, v2: string): Mono {
  const ns = k.n(sec);
  return k.memo(`chop:${midi}:${ns}:${v1}${v2}`, () => {
    const sr = k.sr;
    const rel = k.n(0.03);
    const n = ns + rel;
    const out = new Float32Array(n);
    const A = VOWELS[v1] ?? VOWELS.a;
    const B = VOWELS[v2] ?? A;
    const f = [new TSVF(), new TSVF(), new TSVF()];
    const g = [1, 0.7, 0.35];
    const hz = midiHz(midi);
    let ph = 0;
    for (let i = 0; i < n; i++) {
      const t = i / sr;
      const u = Math.min(1, i / n);
      if ((i & 31) === 0) for (let j = 0; j < 3; j++) f[j].set(A[j] + (B[j] - A[j]) * u, sr, 6 + j * 2);
      const fr = hz * (1 + 0.004 * sinp(t * 5.5)) * (i > ns ? 1 - 0.06 * ((i - ns) / rel) : 1);
      const dt = fr / sr;
      ph += dt;
      if (ph >= 1) ph -= 1;
      const src = sawAt(ph, dt) + NOISE[i & NOISE_MASK] * 0.05;
      let y = 0;
      for (let j = 0; j < 3; j++) y += f[j].tick(src) * g[j];
      let a = Math.min(1, i / (0.004 * sr)) * (0.75 + 0.25 * Math.exp(-t / 0.05));
      if (i >= ns) a *= 1 - (i - ns) / rel;
      out[i] = ftanh(y * 0.3) * a * 1.5; // formant peaks are ~q x louder than the source: keep it clean
    }
    return out;
  });
}

export interface AcidStep {
  /** Semitones relative to the bar's root, or null for a rest. */
  note: number | null;
  accent: boolean;
  slide: boolean;
}

/**
 * One bar of 303-style acid: saw through a resonant 24 dB low-pass with a
 * decaying filter envelope; accents hit harder, slides glide pitch and tie
 * the gate without retriggering the envelope.
 */
export function acidBar(k: Kit, rootMidi: number, steps: AcidStep[], stepSec: number, cutoff: number, reso: number, envMod: number, decay: number): Mono {
  const key = `acid:${rootMidi}:${steps.map((s) => (s.note === null ? '.' : `${s.note}${s.accent ? '!' : ''}${s.slide ? '~' : ''}`)).join(' ')}:${k.n(stepSec)}:${Math.round(cutoff)}:${reso}:${envMod}:${decay}`;
  return k.memo(key, () => {
    const sr = k.sr;
    const sN = stepSec * sr;
    const n = Math.round(steps.length * sN + 0.12 * sr);
    const out = new Float32Array(n);
    const f1 = new TSVF();
    const f2 = new TSVF();
    let ph = 0;
    let curHz = 0;
    let env = 0;
    let amp = 0;
    let accentAmt = 0;
    const glide = Math.exp(-1 / (0.045 * sr));
    let ampTarget = 0;
    for (let i = 0; i < n; i++) {
      const si = Math.floor(i / sN);
      const inStep = i - si * sN;
      const st = si < steps.length ? steps[si] : null;
      if (st && inStep < 1) {
        if (st.note !== null) {
          const target = midiHz(rootMidi + st.note);
          const prev = si > 0 ? steps[si - 1] : null;
          const tied = !!prev && prev.slide && prev.note !== null;
          if (!tied || curHz === 0) {
            curHz = target;
            env = 1;
            accentAmt = st.accent ? 1 : 0;
          }
          ampTarget = st.accent ? 1 : 0.7;
        } else ampTarget = 0;
      }
      if (st && st.note !== null) {
        const target = midiHz(rootMidi + st.note);
        curHz = target + (curHz - target) * glide;
        const gateEnd = st.slide ? sN : sN * 0.55;
        if (inStep > gateEnd) ampTarget = 0;
      } else if (!st) ampTarget = 0;
      amp += (ampTarget - amp) * (ampTarget > amp ? 0.02 : 0.006);
      env *= Math.exp(-1 / ((accentAmt ? decay * 0.6 : decay) * sr));
      if ((i & 15) === 0) {
        const c = cutoff * (1 + envMod * (env + accentAmt * env * 0.8));
        f1.set(c, sr, 0.6);
        f2.set(c, sr, reso + accentAmt * 0.8);
      }
      const dt = curHz / sr;
      ph += dt;
      if (ph >= 1) ph -= 1;
      const x = sawAt(ph, Math.max(dt, 1e-6));
      const y = f2.tick(f1.tick(x));
      out[i] = ftanh(y * (1.6 + accentAmt * 0.8)) * amp * 0.8;
    }
    return out;
  });
}
