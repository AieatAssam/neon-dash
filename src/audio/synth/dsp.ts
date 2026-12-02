/**
 * Tiny PCM DSP kit for offline track synthesis (pure JS, deterministic, no
 * Web Audio). Everything here runs in Node too, so tests can render tracks.
 *
 * Speed notes: Math.sin/tanh/exp cost 10-20 ns in V8, a mixed sample ~1.5 ns.
 * Hot per-sample loops therefore use table sine, rational tanh and filters
 * whose coefficients are refreshed every few samples.
 */

export const midiHz = (m: number) => 440 * Math.pow(2, (m - 69) / 12);

export const TAU = Math.PI * 2;

/** Chamberlin state-variable filter (kept for the phase-1 placeholder). */
export class SVF {
  low = 0;
  band = 0;
  high = 0;
  private f = 0.1;
  private q = 1;
  set(cutoffHz: number, sr: number, res = 0.7): void {
    this.f = 2 * Math.sin((Math.PI * Math.min(cutoffHz, sr / 6)) / sr);
    this.q = 1 / Math.max(0.5, res);
  }
  tick(x: number): void {
    this.low += this.f * this.band;
    this.high = x - this.low - this.q * this.band;
    this.band += this.f * this.high;
  }
}

/**
 * Topology-preserving (trapezoidal) state-variable filter. Stable at any
 * cutoff below Nyquist and under fast modulation. q ~ 0.7 is flat; higher
 * values resonate.
 */
export class TSVF {
  low = 0;
  band = 0;
  high = 0;
  private ic1 = 0;
  private ic2 = 0;
  private a1 = 1;
  private a2 = 0;
  private a3 = 0;
  private k = 1.4;
  set(cutoffHz: number, sr: number, q = 0.707): void {
    const fc = Math.max(10, Math.min(cutoffHz, sr * 0.45));
    const g = Math.tan((Math.PI * fc) / sr);
    this.k = 1 / Math.max(0.3, q);
    this.a1 = 1 / (1 + g * (g + this.k));
    this.a2 = g * this.a1;
    this.a3 = g * this.a2;
  }
  tick(x: number): number {
    const v3 = x - this.ic2;
    const v1 = this.a1 * this.ic1 + this.a2 * v3;
    const v2 = this.ic2 + this.a2 * this.ic1 + this.a3 * v3;
    this.ic1 = 2 * v1 - this.ic1;
    this.ic2 = 2 * v2 - this.ic2;
    this.low = v2;
    this.band = v1;
    this.high = x - this.k * v1 - v2;
    return v2;
  }
  reset(): void {
    this.ic1 = this.ic2 = this.low = this.band = this.high = 0;
  }
}

/** One-pole lowpass/highpass helper. */
export class OnePole {
  private a = 0;
  z = 0;
  set(cutoffHz: number, sr: number): void {
    this.a = Math.exp((-TAU * cutoffHz) / sr);
  }
  lp(x: number): number {
    this.z = x + this.a * (this.z - x);
    return this.z;
  }
  hp(x: number): number {
    return x - this.lp(x);
  }
}

/** Deterministic white noise table. */
export function noiseTable(n: number, seed: number): Float32Array {
  const t = new Float32Array(n);
  let a = seed >>> 0;
  for (let i = 0; i < n; i++) {
    a = (a + 0x6d2b79f5) >>> 0;
    let x = a;
    x = Math.imul(x ^ (x >>> 15), x | 1);
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
    t[i] = (((x ^ (x >>> 14)) >>> 0) / 4294967296) * 2 - 1;
  }
  return t;
}

export const NOISE = noiseTable(1 << 17, 4242);
export const NOISE_MASK = (1 << 17) - 1;

const SIN_N = 4096;
const SIN_T = new Float32Array(SIN_N + 1);
for (let i = 0; i <= SIN_N; i++) SIN_T[i] = Math.sin((i / SIN_N) * TAU);

/** Table sine of a phase in cycles (any real value). */
export function sinp(ph: number): number {
  const x = (ph - Math.floor(ph)) * SIN_N;
  const i = x | 0;
  const f = x - i;
  return SIN_T[i] + (SIN_T[i + 1] - SIN_T[i]) * f;
}

/** Rational tanh approximation (accurate to ~2% and bounded to +-1). */
export function ftanh(x: number): number {
  if (x > 3) return 1;
  if (x < -3) return -1;
  const x2 = x * x;
  return (x * (27 + x2)) / (27 + 9 * x2);
}

/** PolyBLEP residual for band-limited saw/square. */
export function blep(t: number, dt: number): number {
  if (t < dt) {
    const x = t / dt;
    return x + x - x * x - 1;
  }
  if (t > 1 - dt) {
    const x = (t - 1) / dt;
    return x * x + x + x + 1;
  }
  return 0;
}

/** Soft clipper for a whole buffer. */
export function softClip(buf: Float32Array, drive = 1): void {
  for (let i = 0; i < buf.length; i++) {
    const x = buf[i] * drive;
    buf[i] = x / (1 + Math.abs(x));
  }
}

/** Mix `src` into `dst` from sample `at` with gain (clipped to dst bounds). */
export function addInto(dst: Float32Array, src: Float32Array, at: number, gain: number): void {
  const k0 = Math.max(0, -at);
  const k1 = Math.min(src.length, dst.length - at);
  for (let k = k0; k < k1; k++) dst[at + k] += src[k] * gain;
}

/** Equal-power pan gains for pan in [-1, 1]. */
export function panGains(pan: number): [number, number] {
  const a = ((Math.max(-1, Math.min(1, pan)) + 1) * Math.PI) / 4;
  return [Math.cos(a) * Math.SQRT2, Math.sin(a) * Math.SQRT2];
}

/** Short linear fade-in/out on a buffer, in samples. */
export function fadeEdges(buf: Float32Array, fadeIn: number, fadeOut: number): void {
  const n = buf.length;
  for (let i = 0; i < Math.min(fadeIn, n); i++) buf[i] *= i / fadeIn;
  for (let i = 0; i < Math.min(fadeOut, n); i++) buf[n - 1 - i] *= i / fadeOut;
}
