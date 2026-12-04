/**
 * SFX audibility over the music (shared by tests/audio-audibility.test.ts and
 * scripts/sfx-balance.ts). A press sound is "clearly audible" when, in at
 * least one third-octave band between 400 Hz and 10 kHz, its energy over the
 * first 60 ms beats the music's energy in the same band and window: the
 * margin (dB) is the best band's ratio. Measured on the beat (the press lands
 * on the kick: the worst case) with the engine's gain chain applied.
 */
import { fft } from './audio-analysis';

export const WINDOW_SEC = 0.06;
const BANDS: Array<[number, number]> = [];
for (let f = 400; f < 10000; f *= Math.pow(2, 1 / 3)) BANDS.push([f, f * Math.pow(2, 1 / 3)]);

/** Per-band energies of x[a, a + WINDOW) (Hann, zero-padded FFT). */
export function bandProfile(x: Float32Array, sr: number, a: number): Float64Array {
  const n = Math.round(WINDOW_SEC * sr);
  let N = 1;
  while (N < n) N <<= 1;
  const re = new Float64Array(N);
  const im = new Float64Array(N);
  for (let i = 0; i < n; i++) {
    const v = a + i >= 0 && a + i < x.length ? x[a + i] : 0;
    re[i] = v * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n));
  }
  fft(re, im);
  const out = new Float64Array(BANDS.length);
  BANDS.forEach(([lo, hi], j) => {
    let e = 0;
    for (let k = Math.ceil((lo * N) / sr); k < Math.min(N / 2, (hi * N) / sr); k++) e += re[k] * re[k] + im[k] * im[k];
    out[j] = e;
  });
  return out;
}

/** Best-band margin (dB) of an SFX over a music window. */
export function marginDb(sfx: Float64Array, music: Float64Array): number {
  let best = -Infinity;
  for (let j = 0; j < sfx.length; j++) best = Math.max(best, 10 * Math.log10((sfx[j] + 1e-12) / (music[j] + 1e-12)));
  return best;
}

/** Resample by playback rate (linear), like an AudioBufferSource with playbackRate. */
export function pitched(x: Float32Array, semis: number): Float32Array {
  if (!semis) return x;
  const r = Math.pow(2, semis / 12);
  const out = new Float32Array(Math.floor(x.length / r));
  for (let i = 0; i < out.length; i++) {
    const p = i * r;
    const k = Math.floor(p);
    out[i] = (x[k] ?? 0) + ((x[k + 1] ?? 0) - (x[k] ?? 0)) * (p - k);
  }
  return out;
}

/** Sum of SFX buffers, each scaled by its gain (all start at 0). */
export function mixSfx(parts: Array<{ pcm: Float32Array; gain: number }>): Float32Array {
  const n = Math.max(1, ...parts.map((p) => p.pcm.length));
  const out = new Float32Array(n);
  for (const p of parts) for (let i = 0; i < p.pcm.length; i++) out[i] += p.pcm[i] * p.gain;
  return out;
}
