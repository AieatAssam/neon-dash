/**
 * Tap calibration: play N metronome clicks on the audio clock, collect the
 * player's tap timestamps, and return the median offset between what they
 * heard and when they tapped. Feed `offsetMs` to AudioEngine.setOffsetMs()
 * (settings.audioOffsetMs). Positive = the player hears the music late
 * (Bluetooth, slow DAC) or taps late; the engine then shifts song time back.
 *
 * Clicks are mapped to the performance.now() clock the same way the engine
 * maps song time (getOutputTimestamp, else currentTime minus reported output
 * latency), so the measured offset is exactly the residual the engine needs.
 *
 * Pure logic lives in computeCalibration() (unit tested); TapCalibrator is
 * the thin Web Audio wrapper the UI drives.
 */
import type { AudioEngine } from './engine';

export interface CalibrationResult {
  /** Median tap - click (ms). Use as the calibration offset. */
  offsetMs: number;
  /** Robust spread (1.4826 x MAD, ms): how consistent the taps were. */
  spreadMs: number;
  /** Taps used / rejected (no click near enough, warm-up, outliers). */
  used: number;
  rejected: number;
  /** used >= minTaps and spreadMs <= maxSpreadMs. */
  reliable: boolean;
  /** Per-tap offsets that were used (ms), in tap order. */
  offsets: number[];
}

export interface CalibrationOptions {
  /** Max distance from a click for a tap to count (ms). Default: 45% of the click interval. */
  windowMs?: number;
  /** Ignore taps on the first N clicks (players settle in). Default 2. */
  skipClicks?: number;
  /** Minimum taps for a reliable result. Default 6. */
  minTaps?: number;
  /** Max spread for a reliable result (ms). Default 40. */
  maxSpreadMs?: number;
}

function median(a: number[]): number {
  if (!a.length) return 0;
  const s = [...a].sort((x, y) => x - y);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/**
 * Match each tap to its nearest click and return the median offset.
 * Times can be in any unit as long as both arrays share it; results are in
 * ms assuming the inputs are ms. One tap per click at most (the closest).
 */
export function computeCalibration(clickTimes: number[], tapTimes: number[], o: CalibrationOptions = {}): CalibrationResult {
  const clicks = [...clickTimes].sort((a, b) => a - b);
  const interval = clicks.length > 1 ? (clicks[clicks.length - 1] - clicks[0]) / (clicks.length - 1) : 1000;
  const windowMs = o.windowMs ?? interval * 0.45;
  const skip = o.skipClicks ?? 2;
  const minTaps = o.minTaps ?? 6;
  const maxSpread = o.maxSpreadMs ?? 40;
  const best = new Map<number, number>(); // click index -> offset
  let rejected = 0;
  for (const tap of tapTimes) {
    let k = 0;
    let bd = Infinity;
    for (let i = 0; i < clicks.length; i++) {
      const d = Math.abs(tap - clicks[i]);
      if (d < bd) {
        bd = d;
        k = i;
      }
    }
    const off = tap - clicks[k];
    if (k < skip || bd > windowMs) {
      rejected++;
      continue;
    }
    const prev = best.get(k);
    if (prev === undefined || Math.abs(off) < Math.abs(prev)) {
      if (prev !== undefined) rejected++;
      best.set(k, off);
    } else rejected++;
  }
  let offsets = [...best.entries()].sort((a, b) => a[0] - b[0]).map((e) => e[1]);
  // outlier rejection around the median (a missed beat or a double tap)
  const m0 = median(offsets);
  const mad0 = median(offsets.map((x) => Math.abs(x - m0))) * 1.4826;
  const lim = Math.max(3 * mad0, 35);
  const kept = offsets.filter((x) => Math.abs(x - m0) <= lim);
  rejected += offsets.length - kept.length;
  offsets = kept;
  const offsetMs = median(offsets);
  const spreadMs = median(offsets.map((x) => Math.abs(x - offsetMs))) * 1.4826;
  return { offsetMs, spreadMs, used: offsets.length, rejected, reliable: offsets.length >= minTaps && spreadMs <= maxSpread, offsets };
}

/** Metronome click PCM: woodblock-like, accented clicks are brighter. */
export function clickPCM(sr: number, accent: boolean): Float32Array {
  const n = Math.floor(0.06 * sr);
  const out = new Float32Array(n);
  const f1 = accent ? 1760 : 1320;
  for (let i = 0; i < n; i++) {
    const t = i / sr;
    out[i] = (Math.sin(2 * Math.PI * f1 * t) * 0.7 + Math.sin(2 * Math.PI * f1 * 2.76 * t) * 0.25 * Math.exp(-t * 300)) * Math.exp(-t / 0.012) * (accent ? 0.6 : 0.45);
  }
  return out;
}

export interface TapCalibratorOptions extends CalibrationOptions {
  /** Click tempo. Default 100 BPM (600 ms apart: easy to anticipate). */
  bpm?: number;
  /** Number of clicks. Default 16. */
  clicks?: number;
  /** Accent every N clicks (bar). Default 4. */
  accentEvery?: number;
  /** Delay before the first click (s). Default 0.6. */
  leadInSec?: number;
}

/**
 * Web Audio click track + tap collector.
 *
 *   const cal = new TapCalibrator(game.audio);
 *   cal.onClick = (i, perfMs) => flashUi(i);   // fires near each heard click
 *   await cal.start();                         // after engine.unlock()
 *   window.onpointerdown = (e) => cal.tap(e.timeStamp);
 *   cal.onDone = (r) => r.reliable && game.updateSettings({ audioOffsetMs: Math.round(r.offsetMs) });
 */
export class TapCalibrator {
  /** Called (via setTimeout, approximately) when click i is heard. */
  onClick: ((index: number, perfMs: number) => void) | null = null;
  /** Called once, shortly after the last click. */
  onDone: ((r: CalibrationResult) => void) | null = null;
  readonly taps: number[] = [];
  private ctxTimes: number[] = [];
  private nodes: AudioBufferSourceNode[] = [];
  private timers: ReturnType<typeof setTimeout>[] = [];
  private out: GainNode | null = null;
  private running = false;

  constructor(private engine: AudioEngine, private o: TapCalibratorOptions = {}) {}

  get total(): number {
    return this.o.clicks ?? 16;
  }

  get isRunning(): boolean {
    return this.running;
  }

  /** Schedule the clicks. Returns false if there is no running AudioContext. */
  async start(): Promise<boolean> {
    this.stop();
    const ctx = this.engine.ctx;
    if (!ctx || ctx.state !== 'running') return false;
    this.taps.length = 0;
    this.running = true;
    const interval = 60 / (this.o.bpm ?? 100);
    const every = this.o.accentEvery ?? 4;
    const t0 = ctx.currentTime + (this.o.leadInSec ?? 0.6);
    const mk = (accent: boolean) => {
      const pcm = clickPCM(ctx.sampleRate, accent);
      const b = ctx.createBuffer(1, pcm.length, ctx.sampleRate);
      b.copyToChannel(pcm as Float32Array<ArrayBuffer>, 0);
      return b;
    };
    const acc = mk(true);
    const norm = mk(false);
    this.out = ctx.createGain();
    this.out.gain.value = 0.9;
    this.out.connect(ctx.destination);
    this.ctxTimes = [];
    for (let i = 0; i < this.total; i++) {
      const when = t0 + i * interval;
      const src = ctx.createBufferSource();
      src.buffer = i % every === 0 ? acc : norm;
      src.connect(this.out);
      src.start(when);
      this.nodes.push(src);
      this.ctxTimes.push(when);
      const perf = this.ctxToPerf(when);
      this.timers.push(setTimeout(() => this.onClick?.(i, perf), Math.max(0, perf - performance.now())));
    }
    const endPerf = this.ctxToPerf(t0 + this.total * interval);
    this.timers.push(setTimeout(() => {
      this.running = false;
      this.onDone?.(this.result());
    }, Math.max(0, endPerf - performance.now())));
    return true;
  }

  /** Record a tap (event.timeStamp / performance.now() ms). */
  tap(perfMs: number = performance.now()): void {
    if (this.running) this.taps.push(perfMs);
  }

  /** Heard time of each click on the performance.now() clock (ms). */
  clickTimesPerf(): number[] {
    return this.ctxTimes.map((t) => this.ctxToPerf(t));
  }

  result(): CalibrationResult {
    return computeCalibration(this.clickTimesPerf(), this.taps, this.o);
  }

  stop(): void {
    for (const t of this.timers) clearTimeout(t);
    this.timers = [];
    for (const n of this.nodes) {
      try {
        n.stop();
      } catch { /* not started */ }
    }
    this.nodes = [];
    this.out?.disconnect();
    this.out = null;
    this.running = false;
  }

  /** ctx time -> performance.now() ms at which that sample is heard. */
  private ctxToPerf(ctxTime: number): number {
    const ctx = this.engine.ctx!;
    const ts = typeof ctx.getOutputTimestamp === 'function' ? ctx.getOutputTimestamp() : null;
    if (ts && ts.performanceTime && ts.performanceTime > 0 && ts.contextTime !== undefined && ts.contextTime > 0) {
      return ts.performanceTime + (ctxTime - ts.contextTime) * 1000;
    }
    const lat = (ctx.outputLatency || 0) + (ctx.baseLatency || 0);
    return performance.now() + (ctxTime - ctx.currentTime + lat) * 1000;
  }
}
