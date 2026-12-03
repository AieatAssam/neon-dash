/**
 * Bus effects for the offline synth: send reverb and ping-pong delay (both
 * run at half sample rate to halve their cost and memory), a master
 * compressor and a look-ahead peak limiter with a hard ceiling.
 */
import { OnePole, TSVF } from './dsp';

/** Average-decimate by 2 into a new buffer (used to feed half-rate sends). */
export function halfLength(n: number): number {
  return (n >> 1) + 1;
}

/** Add a half-rate buffer into a full-rate one with linear interpolation. */
export function upsampleAdd(dst: Float32Array, half: Float32Array, gain: number): void {
  const n = dst.length;
  for (let i = 0, j = 0; i < n; i += 2, j++) {
    const a = half[j] * gain;
    dst[i] += a;
    if (i + 1 < n) dst[i + 1] += (a + (j + 1 < half.length ? half[j + 1] * gain : 0)) * 0.5;
  }
}

const COMBS = [1116, 1188, 1277, 1356, 1422];
const APS = [556, 441, 341];

/**
 * Freeverb-style stereo reverb on a mono send. `size` 0..1 sets the decay,
 * `damp` 0..1 darkens the tail. Returns new [L, R] at the input's rate.
 * `wrap` = true processes the buffer twice so the tail wraps around (loops).
 * Filters are unrolled into locals: this is the hottest loop of a render.
 */
export function reverb(input: Float32Array, sr: number, size: number, damp: number, wrap = false): [Float32Array, Float32Array] {
  const scale = sr / 44100;
  const fb = 0.7 + 0.27 * size;
  const d = damp * 0.6;
  const n = input.length;
  const pre = new Float32Array(n);
  const hp = new OnePole();
  hp.set(220, sr);
  for (let i = 0; i < n; i++) pre[i] = hp.hp(input[i]) * 0.06;
  const out: Float32Array[] = [];
  for (let c = 0; c < 2; c++) {
    const cl = COMBS.map((l) => Math.max(1, Math.round((l + c * 23) * scale)));
    const al = APS.map((l) => Math.max(1, Math.round((l + c * 23) * scale)));
    const c0 = new Float32Array(cl[0]);
    const c1 = new Float32Array(cl[1]);
    const c2 = new Float32Array(cl[2]);
    const c3 = new Float32Array(cl[3]);
    const c4 = new Float32Array(cl[4]);
    const a0 = new Float32Array(al[0]);
    const a1 = new Float32Array(al[1]);
    const a2 = new Float32Array(al[2]);
    let i0 = 0, i1 = 0, i2 = 0, i3 = 0, i4 = 0, j0 = 0, j1 = 0, j2 = 0;
    let z0 = 0, z1 = 0, z2 = 0, z3 = 0, z4 = 0;
    const o = new Float32Array(n);
    const passes = wrap ? 2 : 1;
    for (let p = 0; p < passes; p++) {
      for (let i = 0; i < n; i++) {
        const x = pre[i];
        const y0 = c0[i0];
        z0 = y0 + (z0 - y0) * d;
        c0[i0] = x + z0 * fb;
        if (++i0 >= c0.length) i0 = 0;
        const y1 = c1[i1];
        z1 = y1 + (z1 - y1) * d;
        c1[i1] = x + z1 * fb;
        if (++i1 >= c1.length) i1 = 0;
        const y2 = c2[i2];
        z2 = y2 + (z2 - y2) * d;
        c2[i2] = x + z2 * fb;
        if (++i2 >= c2.length) i2 = 0;
        const y3 = c3[i3];
        z3 = y3 + (z3 - y3) * d;
        c3[i3] = x + z3 * fb;
        if (++i3 >= c3.length) i3 = 0;
        const y4 = c4[i4];
        z4 = y4 + (z4 - y4) * d;
        c4[i4] = x + z4 * fb;
        if (++i4 >= c4.length) i4 = 0;
        let y = y0 + y1 + y2 + y3 + y4;
        let b = a0[j0];
        a0[j0] = y + b * 0.5;
        y = b - y;
        if (++j0 >= a0.length) j0 = 0;
        b = a1[j1];
        a1[j1] = y + b * 0.5;
        y = b - y;
        if (++j1 >= a1.length) j1 = 0;
        b = a2[j2];
        a2[j2] = y + b * 0.5;
        y = b - y;
        if (++j2 >= a2.length) j2 = 0;
        o[i] = y;
      }
    }
    out.push(o);
  }
  return [out[0], out[1]];
}

/** Ping-pong delay on a mono send: first echo left, then right. */
export function pingPong(input: Float32Array, sr: number, delaySec: number, fb: number, lpHz: number, wrap = false): [Float32Array, Float32Array] {
  const d = Math.max(1, Math.round(delaySec * sr));
  const n = input.length;
  const L = new Float32Array(n);
  const R = new Float32Array(n);
  const bl = new Float32Array(d);
  const br = new Float32Array(d);
  const lp = new TSVF();
  lp.set(lpHz, sr, 0.6);
  const hp = new OnePole();
  hp.set(300, sr);
  let w = 0;
  const passes = wrap ? 2 : 1;
  for (let p = 0; p < passes; p++) {
    for (let i = 0; i < n; i++) {
      const yl = bl[w];
      const yr = br[w];
      bl[w] = lp.tick(hp.hp(input[i]) + yr * fb);
      br[w] = yl;
      if (++w >= d) w = 0;
      if (p === passes - 1) {
        L[i] = yl;
        R[i] = yr;
      }
    }
  }
  return [L, R];
}

/**
 * Stereo-linked feed-forward compressor (peak detector, dB domain is
 * approximated per block of 16 samples for speed).
 */
export function compress(L: Float32Array, R: Float32Array, sr: number, thresh: number, ratio: number, attackSec: number, releaseSec: number, makeup: number, warmFrom = -1): void {
  const n = L.length;
  const aA = Math.exp(-1 / (attackSec * sr));
  const aR = Math.exp(-1 / (releaseSec * sr));
  let env = 0;
  let g = 1;
  const slope = 1 - 1 / ratio;
  const run = (from: number, to: number, write: boolean) => {
    for (let i = from; i < to; i++) {
      const x = Math.max(Math.abs(L[i]), Math.abs(R[i]));
      env = x > env ? x + (env - x) * aA : x + (env - x) * aR;
      if ((i & 15) === 0) g = env > thresh ? Math.pow(thresh / env, slope) : 1;
      if (write) {
        L[i] *= g * makeup;
        R[i] *= g * makeup;
      }
    }
  };
  if (warmFrom >= 0) run(warmFrom, n, false);
  run(0, n, true);
}

/**
 * Look-ahead brickwall limiter, computed on 16-sample blocks for speed:
 * need[b] = ceiling / block peak; the gain is the running minimum of need
 * over the look-ahead (+1 block), released slowly, then averaged backwards
 * over the look-ahead. Every block value that touches block b is <= need[b],
 * and per-sample gain interpolates between two such values, so peaks never
 * exceed `ceiling` (a final clamp catches float rounding). circular = loop.
 */
export function limit(L: Float32Array, R: Float32Array, sr: number, ceiling: number, lookSec = 0.003, releaseSec = 0.08, circular = false): void {
  const n = L.length;
  const B = 16;
  const nb = Math.ceil(n / B);
  const Wb = Math.max(2, Math.ceil((lookSec * sr) / B)) + 1;
  const m = nb + Wb + 1;
  const need = new Float32Array(m);
  for (let b = 0; b < nb; b++) {
    let p = 0;
    const e = Math.min(n, (b + 1) * B);
    for (let i = b * B; i < e; i++) {
      const a = L[i] < 0 ? -L[i] : L[i];
      const c = R[i] < 0 ? -R[i] : R[i];
      if (a > p) p = a;
      if (c > p) p = c;
    }
    need[b] = p > ceiling ? ceiling / p : 1;
  }
  for (let b = nb; b < m; b++) need[b] = circular ? need[b - nb] : 1;
  // forward running min over [b, b + Wb) (monotonic deque)
  const minF = new Float32Array(nb + 1);
  const dq = new Int32Array(m);
  let h = 0;
  let t = 0;
  for (let j = 0; j < m; j++) {
    const v = need[j];
    while (t > h && need[dq[t - 1]] >= v) t--;
    dq[t++] = j;
    const i = j - Wb + 1;
    if (i >= 0 && i <= nb) {
      while (dq[h] < i) h++;
      minF[i] = need[dq[h]];
    }
  }
  // release (instant attack: minF already looks ahead). rel[b] <= minF[b].
  const aR = Math.exp(-B / (releaseSec * sr));
  let g = 1;
  if (circular) {
    for (let b = 0; b < nb; b++) {
      const v = minF[b];
      g = v < g ? v : v + (g - v) * aR;
    }
  }
  // rel[Wb + b] = block b; the Wb slots before hold history
  const rel = new Float32Array(Wb + nb + 1);
  for (let b = 0; b <= nb; b++) {
    const v = minF[b];
    g = v < g ? v : v + (g - v) * aR;
    rel[Wb + b] = g;
  }
  for (let k = 0; k < Wb; k++) rel[k] = circular ? rel[nb + k] : 1;
  // backward average over Wb blocks -> gb[b] for b = 0..nb
  const gb = new Float32Array(nb + 1);
  let sum = 0;
  for (let k = 1; k <= Wb; k++) sum += rel[k];
  for (let b = 0; b <= nb; b++) {
    gb[b] = sum / Wb;
    if (b < nb) sum += rel[Wb + b + 1] - rel[b + 1];
  }
  for (let b = 0; b < nb; b++) {
    const g0 = gb[b];
    const dg = (gb[b + 1] - g0) / B;
    const e = Math.min(n, (b + 1) * B);
    let gg = g0;
    for (let i = b * B; i < e; i++) {
      let l = L[i] * gg;
      let r = R[i] * gg;
      if (l > ceiling) l = ceiling;
      else if (l < -ceiling) l = -ceiling;
      if (r > ceiling) r = ceiling;
      else if (r < -ceiling) r = -ceiling;
      L[i] = l;
      R[i] = r;
      gg += dg;
    }
  }
}

/**
 * Master glue: a two-band (split at `lowHz`, perfect reconstruction: high =
 * input - low) stereo-linked compressor with an "air" lift on the high band,
 * M/S width on the high band only (per 1024-sample block, `width`) and a
 * tightened (half-side) low band, in one pass with no scratch buffers.
 * warmFrom >= 0 (loops) primes filters/envelopes on [warmFrom, n) first.
 */
export function glue(L: Float32Array, R: Float32Array, sr: number, width: Float32Array, air: number, makeup: number, warmFrom = -1, lowHz = 150): void {
  const n = L.length;
  const a = Math.exp((-2 * Math.PI * lowHz) / sr);
  const ah = Math.exp((-2 * Math.PI * 6000) / sr);
  const tLo = 0.17;
  const tHi = 0.2;
  const sLo = 1 - 1 / 3;
  const sHi = 1 - 1 / 1.8;
  const aLoA = Math.exp(-1 / (0.012 * sr));
  const aLoR = Math.exp(-1 / (0.18 * sr));
  const aHiA = Math.exp(-1 / (0.006 * sr));
  const aHiR = Math.exp(-1 / (0.12 * sr));
  let l1 = 0;
  let l2 = 0;
  let r1 = 0;
  let r2 = 0;
  let hl = 0;
  let hr = 0;
  let eLo = 0;
  let eHi = 0;
  let gLo = 1;
  let gHi = 1;
  const run = (from: number, to: number, write: boolean) => {
    for (let i = from; i < to; i++) {
      const x = L[i];
      const y = R[i];
      l1 = x + a * (l1 - x);
      l2 = l1 + a * (l2 - l1);
      r1 = y + a * (r1 - y);
      r2 = r1 + a * (r2 - r1);
      const hiL = x - l2;
      const hiR = y - r2;
      const pl = Math.max(Math.abs(l2), Math.abs(r2));
      eLo = pl > eLo ? pl + (eLo - pl) * aLoA : pl + (eLo - pl) * aLoR;
      const ph = Math.max(Math.abs(hiL), Math.abs(hiR));
      eHi = ph > eHi ? ph + (eHi - ph) * aHiA : ph + (eHi - ph) * aHiR;
      if ((i & 15) === 0) {
        gLo = eLo > tLo ? Math.pow(tLo / eLo, sLo) : 1;
        gHi = eHi > tHi ? Math.pow(tHi / eHi, sHi) : 1;
      }
      hl = hiL + ah * (hl - hiL);
      hr = hiR + ah * (hr - hiR);
      if (!write) continue;
      const hL = (hiL + air * (hiL - hl)) * gHi;
      const hR = (hiR + air * (hiR - hr)) * gHi;
      const w = width[i >> 10];
      const m = (hL + hR) * 0.5;
      const sd = (hL - hR) * 0.5 * w;
      const lm = (l2 + r2) * 0.5 * gLo;
      const ls = (l2 - r2) * 0.25 * gLo;
      L[i] = (m + sd + lm + ls) * makeup;
      R[i] = (m - sd + lm - ls) * makeup;
    }
  };
  if (warmFrom >= 0) run(warmFrom, n, false);
  run(0, n, true);
}

/** Soft knee saturation above `knee` (approaches `top`), for the master before the limiter. */
export function softKnee(L: Float32Array, R: Float32Array, knee: number, top: number): void {
  const span = top - knee;
  for (const ch of [L, R]) {
    for (let i = 0; i < ch.length; i++) {
      const x = ch[i];
      const ax = x < 0 ? -x : x;
      if (ax <= knee) continue;
      const u = (ax - knee) / span;
      const y = knee + span * (u / (1 + u));
      ch[i] = x < 0 ? -y : y;
    }
  }
}

/**
 * Music-bus safety clip used live by the engine (a WaveShaperNode, zero
 * latency): linear up to BUS_KNEE, then a tanh shoulder that approaches 1.0.
 * Only main + hype + overdrive at full level with the overdrive stereo
 * widening ever reach the knee (measured: < 0.2% of samples).
 */
export const BUS_KNEE = 0.85;
/** Input range the engine's shaper curve covers (it pre-scales by 1 / BUS_RANGE). */
export const BUS_RANGE = 1.5;

export function busSoftClip(x: number): number {
  const a = x < 0 ? -x : x;
  if (a <= BUS_KNEE) return x;
  const y = BUS_KNEE + (1 - BUS_KNEE) * Math.tanh((a - BUS_KNEE) / (1 - BUS_KNEE));
  return x < 0 ? -y : y;
}

/** WaveShaper curve for busSoftClip over [-BUS_RANGE, BUS_RANGE] (feed it input / BUS_RANGE). */
export function busSoftClipCurve(points = 4097): Float32Array {
  const c = new Float32Array(points);
  for (let i = 0; i < points; i++) c[i] = busSoftClip(((i / (points - 1)) * 2 - 1) * BUS_RANGE);
  return c;
}
