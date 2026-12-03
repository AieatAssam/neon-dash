/**
 * Offline measurement helpers for the music synth (used by tests/audio-*.test.ts
 * and scripts/render-wav.ts). Nothing here runs in the game.
 */
import type { SongChart, SongSection } from '../src/sim/song';
import { chartDurationSec } from '../src/sim/song';
import { renderHype, renderMain, renderOverdrive, setTrackQuality, type AudioQuality } from '../src/audio/synth/neon';
import { neonSynth } from '../src/audio/synth/neon';

export interface Rendered {
  chart: SongChart;
  sr: number;
  L: Float32Array;
  R: Float32Array;
  hype: Float32Array;
  hypeSr: number;
  mainMs: number;
  hypeMs: number;
  /** Overdrive layer (mono). */
  od: Float32Array;
  odSr: number;
  odMs: number;
  length: number;
}

/** Render like the engine does: chart duration + 4 beats of tail. */
export function renderChart(chart: SongChart, q: AudioQuality = 'high'): Rendered {
  setTrackQuality(q);
  const specs = neonSynth.stems(chart);
  const main = specs.find((s) => s.id === 'main')!;
  const hs = specs.find((s) => s.id === 'hype')!;
  const os = specs.find((s) => s.id === 'overdrive')!;
  const dur = chartDurationSec(chart) + (4 * 60) / chart.bpm;
  const n = Math.ceil(dur * main.sampleRate);
  let t = performance.now();
  const [L, R] = renderMain(chart, main, n);
  const mainMs = performance.now() - t;
  t = performance.now();
  const hn = Math.ceil(dur * hs.sampleRate);
  const [hype] = renderHype(chart, hs, hn);
  const hypeMs = performance.now() - t;
  t = performance.now();
  const [od] = renderOverdrive(chart, os, Math.ceil(dur * os.sampleRate));
  const odMs = performance.now() - t;
  setTrackQuality(null);
  return { chart, sr: main.sampleRate, L, R: R ?? L, hype, hypeSr: hs.sampleRate, od, odSr: os.sampleRate, mainMs, hypeMs, odMs, length: n };
}

export function beatSample(chart: SongChart, beat: number, sr: number): number {
  return Math.round((chart.offsetSec + (beat * 60) / chart.bpm) * sr);
}

export function sectionRange(r: Rendered, s: SongSection): [number, number] {
  const b = r.chart.beatsPerBar;
  return [beatSample(r.chart, s.startBar * b, r.sr), beatSample(r.chart, s.endBar * b, r.sr)];
}

export function rms(x: Float32Array, a = 0, b = x.length): number {
  let s = 0;
  for (let i = a; i < b; i++) s += x[i] * x[i];
  return Math.sqrt(s / Math.max(1, b - a));
}

export function peak(x: Float32Array, a = 0, b = x.length): number {
  let p = 0;
  for (let i = a; i < b; i++) {
    const v = Math.abs(x[i]);
    if (v > p || v !== v) p = v !== v ? Infinity : v;
  }
  return p;
}

export function mean(x: Float32Array, a = 0, b = x.length): number {
  let s = 0;
  for (let i = a; i < b; i++) s += x[i];
  return s / Math.max(1, b - a);
}

export function countNaN(x: Float32Array): number {
  let c = 0;
  for (let i = 0; i < x.length; i++) if (!Number.isFinite(x[i])) c++;
  return c;
}

export function correlation(L: Float32Array, R: Float32Array, a = 0, b = L.length): number {
  let lr = 0;
  let ll = 0;
  let rr = 0;
  for (let i = a; i < b; i++) {
    lr += L[i] * R[i];
    ll += L[i] * L[i];
    rr += R[i] * R[i];
  }
  return lr / Math.sqrt(ll * rr + 1e-20);
}

export function monoMix(r: Rendered): Float32Array {
  const m = new Float32Array(r.L.length);
  for (let i = 0; i < m.length; i++) m[i] = (r.L[i] + r.R[i]) * 0.5;
  return m;
}

/** In-place radix-2 FFT (re, im of length 2^k). */
export function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const ar = re[i + k + len / 2] * cr - im[i + k + len / 2] * ci;
        const ai = re[i + k + len / 2] * ci + im[i + k + len / 2] * cr;
        re[i + k + len / 2] = re[i + k] - ar;
        im[i + k + len / 2] = im[i + k] - ai;
        re[i + k] += ar;
        im[i + k] += ai;
        const t = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = t;
      }
    }
  }
}

export interface Spectrum {
  /** Spectral centroid (Hz). */
  centroid: number;
  /** Energy fraction 40-120 Hz. */
  bass: number;
  /** Energy fraction above 5 kHz. */
  highs: number;
}

/** Average power spectrum over frames of 4096 in [a, b). */
export function spectrum(x: Float32Array, sr: number, a: number, b: number): Spectrum {
  const N = 4096;
  const pow = new Float64Array(N / 2);
  const re = new Float64Array(N);
  const im = new Float64Array(N);
  let frames = 0;
  for (let s = a; s + N <= b; s += N * 2) {
    for (let i = 0; i < N; i++) {
      re[i] = x[s + i] * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N));
      im[i] = 0;
    }
    fft(re, im);
    for (let k = 0; k < N / 2; k++) pow[k] += re[k] * re[k] + im[k] * im[k];
    frames++;
  }
  let tot = 0;
  let wsum = 0;
  let bass = 0;
  let highs = 0;
  for (let k = 1; k < N / 2; k++) {
    const f = (k * sr) / N;
    tot += pow[k];
    wsum += pow[k] * f;
    if (f >= 40 && f <= 120) bass += pow[k];
    if (f >= 5000) highs += pow[k];
  }
  if (!frames || tot === 0) return { centroid: 0, bass: 0, highs: 0 };
  return { centroid: wsum / tot, bass: bass / tot, highs: highs / tot };
}

export interface OnsetResult {
  beat: number;
  /** Onset error in ms (detected - grid). */
  errMs: number;
  /** Energy ratio after/before the onset (salience, linear). */
  ratio: number;
}

/**
 * Beat onset check: for each beat find the sample of maximal >1 kHz energy
 * rise (energy in the 1.5 ms after minus the 1.5 ms before) within +-search
 * ms. ratio = energy in the 6 ms after / 6 ms before that point.
 */
export function beatOnsets(x: Float32Array, chart: SongChart, sr: number, fromBeat: number, toBeat: number, searchMs = 20): OnsetResult[] {
  const W = Math.max(8, Math.round(0.0015 * sr));
  // transients are judged on the >1 kHz band (attack clicks), where low
  // sustained notes cannot mask them and a 1.5 ms window is phase-stable
  const a = Math.exp((-2 * Math.PI * 1000) / sr);
  let z1 = 0;
  let z2 = 0;
  const pre = new Float64Array(x.length + 1);
  for (let i = 0; i < x.length; i++) {
    z1 = x[i] + a * (z1 - x[i]);
    const h1 = x[i] - z1;
    z2 = h1 + a * (z2 - h1);
    const h = h1 - z2;
    pre[i + 1] = pre[i] + h * h;
  }
  const E = (a: number, b: number) => pre[Math.min(x.length, Math.max(0, b))] - pre[Math.min(x.length, Math.max(0, a))];
  const res: OnsetResult[] = [];
  const S = Math.round((searchMs / 1000) * sr);
  for (let b = fromBeat; b < toBeat; b++) {
    const g = beatSample(chart, b, sr);
    let best = g;
    let bestD = -Infinity;
    for (let i = g - S; i <= g + S; i++) {
      const d = E(i, i + W) - E(i - W, i);
      if (d > bestD) {
        bestD = d;
        best = i;
      }
    }
    const after = E(best, best + 4 * W);
    const before = E(best - 4 * W, best);
    res.push({ beat: b, errMs: ((best - g) / sr) * 1000, ratio: after / (before + 1e-12) });
  }
  return res;
}

export function db(x: number): number {
  return 20 * Math.log10(Math.max(1e-9, x));
}

const FLUX_N = 64;
// Tukey window (flat middle, 12-sample cosine tapers): a flat window keeps
// the flux maximum exactly at the attack instead of half a window early.
const TAPER = 4;
const HANN = new Float64Array(FLUX_N).map((_, i) => {
  const d = Math.min(i + 0.5, FLUX_N - i - 0.5);
  return d >= TAPER ? 1 : 0.5 - 0.5 * Math.cos((Math.PI * d) / TAPER);
});

function logMag(x: Float32Array, start: number, out: Float64Array, re: Float64Array, im: Float64Array): void {
  for (let i = 0; i < FLUX_N; i++) {
    const j = start + i;
    re[i] = (j >= 0 && j < x.length ? x[j] : 0) * HANN[i];
    im[i] = 0;
  }
  fft(re, im);
  for (let k = 0; k < FLUX_N / 2; k++) out[k] = Math.log1p(100 * Math.sqrt(re[k] * re[k] + im[k] * im[k]));
}

/**
 * Split-window spectral flux at sample p: summed log-magnitude increase of
 * the 256-sample window after p over the window before p. This is how onset
 * detectors (and roughly the ear) find attacks; log compression lets both a
 * kick's low body and its click count.
 */
export function fluxAt(x: Float32Array, p: number): number {
  const re = new Float64Array(FLUX_N);
  const im = new Float64Array(FLUX_N);
  const a = new Float64Array(FLUX_N / 2);
  const b = new Float64Array(FLUX_N / 2);
  logMag(x, p - FLUX_N, b, re, im);
  logMag(x, p, a, re, im);
  let f = 0;
  for (let k = 1; k < FLUX_N / 2; k++) if (a[k] > b[k]) f += a[k] - b[k];
  return f;
}

export interface BeatFlux {
  beat: number;
  /** Location of the strongest attack within +-searchMs of the beat (ms from the grid). */
  errMs: number;
  /** Beat attack flux / median flux over the beat interval. */
  salience: number;
  /** Beat attack flux / strongest attack elsewhere in the beat interval. */
  dominance: number;
}

/** Per-beat attack timing and salience via split-window spectral flux. */
export function beatFlux(x: Float32Array, chart: SongChart, sr: number, fromBeat: number, toBeat: number, searchMs = 12): BeatFlux[] {
  const out: BeatFlux[] = [];
  const spbS = (60 / chart.bpm) * sr;
  const S = Math.round((searchMs / 1000) * sr);
  const fine = Math.max(1, Math.round(sr / 4000));
  for (let b = fromBeat; b < toBeat; b++) {
    const g = beatSample(chart, b, sr);
    let best = g;
    let bf = -1;
    for (let i = g - S; i <= g + S; i += fine) {
      const f = fluxAt(x, i);
      if (f > bf) {
        bf = f;
        best = i;
      }
    }
    const others: number[] = [];
    const step = Math.round(0.002 * sr);
    for (let i = g + S + step; i < g + spbS - S; i += step) others.push(fluxAt(x, i));
    others.sort((p, q) => p - q);
    const med = others.length ? others[others.length >> 1] : 1e-9;
    const mx = others.length ? others[others.length - 1] : 1e-9;
    out.push({ beat: b, errMs: ((best - g) / sr) * 1000, salience: bf / (med + 1e-9), dominance: bf / (mx + 1e-9) });
  }
  return out;
}

/** 2nd-order (two cascaded one-pole) high-pass, new buffer. */
export function highpass(x: Float32Array, sr: number, hz: number): Float32Array {
  const a = Math.exp((-2 * Math.PI * hz) / sr);
  const y = new Float32Array(x.length);
  let z1 = 0;
  let z2 = 0;
  for (let i = 0; i < x.length; i++) {
    z1 = x[i] + a * (z1 - x[i]);
    const h = x[i] - z1;
    z2 = h + a * (z2 - h);
    y[i] = h - z2;
  }
  return y;
}

/**
 * Energy of x[a, b) in the band [lo, hi) Hz (average power spectrum over
 * 2048-sample frames; linear, for ratios).
 */
export function bandEnergy(x: Float32Array, sr: number, a: number, b: number, lo: number, hi: number): number {
  const N = 2048;
  const re = new Float64Array(N);
  const im = new Float64Array(N);
  let e = 0;
  let frames = 0;
  for (let s = a; s + N <= b; s += N >> 1) {
    for (let i = 0; i < N; i++) {
      re[i] = x[s + i] * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N));
      im[i] = 0;
    }
    fft(re, im);
    for (let k = Math.ceil((lo * N) / sr); k < Math.min(N / 2, (hi * N) / sr); k++) e += re[k] * re[k] + im[k] * im[k];
    frames++;
  }
  return frames ? e / frames : 0;
}
