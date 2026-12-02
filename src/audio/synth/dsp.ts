/** Tiny PCM DSP kit for offline track synthesis (pure JS, deterministic). */

export const midiHz = (m: number) => 440 * Math.pow(2, (m - 69) / 12);

/** Chamberlin state-variable filter. Call set() then tick() per sample. */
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

/** Soft clipper / limiter for the master bus. */
export function softClip(buf: Float32Array, drive = 1): void {
  for (let i = 0; i < buf.length; i++) {
    const x = buf[i] * drive;
    buf[i] = x / (1 + Math.abs(x));
  }
}
