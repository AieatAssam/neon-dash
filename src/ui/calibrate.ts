/**
 * Tap calibration: 4 count-in clicks then 8 clicks at 100 BPM. The player taps
 * along by ear; the median of (tap time - heard click time) becomes the audio
 * offset. Clicks are scheduled sample-accurately on the engine's AudioContext
 * (self-made click buffer, no dependency on the SFX bank). The heard time of a
 * click is mapped to the performance.now clock with getOutputTimestamp() when
 * available (that already includes output latency), else currentTime plus
 * outputLatency + baseLatency. Without Web Audio the flow still runs on a
 * visual pulse and says so. The statistics (nearest-click matching, outlier
 * rejection, reliability) come from the audio module's computeCalibration().
 */
import type { Game } from '../app/game';
import { markCalibrated } from '../app/progress';
import { computeCalibration } from '../audio/calibration';
import { $, pop } from './util';

const BPM = 100;
const LEAD = 4;
const CLICKS = 8;
const MATCH_MS = 260;

function clickBuffer(ctx: BaseAudioContext, freq: number): AudioBuffer {
  const len = Math.floor(ctx.sampleRate * 0.05);
  const b = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = b.getChannelData(0);
  for (let i = 0; i < len; i++) {
    const t = i / ctx.sampleRate;
    d[i] = Math.sin(2 * Math.PI * freq * t) * Math.exp(-t * 90) * 0.9;
  }
  return b;
}

export class Calibrator {
  private game!: Game;
  private clicksPerf: number[] = [];
  private taps: number[] = [];
  private timers: number[] = [];
  private running = false;
  private result: number | null = null;
  private onDone: (() => void) | null = null;

  bind(game: Game): void {
    this.game = game;
    const pad = $('calibPad');
    pad.addEventListener('pointerdown', (e) => { e.stopPropagation(); e.preventDefault(); this.tap(e.timeStamp || performance.now()); });
    window.addEventListener('keydown', (e) => {
      if ($('calib').hidden || e.repeat) return;
      if (e.code === 'Space' || e.code === 'Enter' || e.code === 'ArrowUp') {
        if (!this.running && document.activeElement?.tagName === 'BUTTON') return;
        e.preventDefault();
        e.stopPropagation();
        if (this.running) this.tap(e.timeStamp || performance.now());
      }
    }, true);
    $('calibStart').addEventListener('click', (e) => { e.stopPropagation(); void this.start(); });
    $('calibApply').addEventListener('click', (e) => {
      e.stopPropagation();
      if (this.result === null) return;
      this.game.updateSettings({ audioOffsetMs: this.result });
      markCalibrated();
      $('calibOut').innerHTML = `Audio offset set to <b>${this.result} ms</b>.`;
      $('calibApply').hidden = true;
      this.onDone?.();
    });
  }

  open(onDone: () => void): void {
    this.onDone = onDone;
    this.reset();
    $('calibSay').textContent = 'Tap along to 8 clicks. Listen, don\'t watch: the first 4 clicks count you in.';
    $('calibOut').textContent = `Current offset: ${this.game.settings.audioOffsetMs} ms`;
    $('calibApply').hidden = true;
    $('calibStart').hidden = false;
    $('calibStart').textContent = 'START';
    $<HTMLButtonElement>('calibStart').focus({ preventScroll: true });
  }

  close(): void {
    this.reset();
  }

  private reset(): void {
    for (const t of this.timers) clearTimeout(t);
    this.timers = [];
    this.running = false;
    this.taps = [];
    this.clicksPerf = [];
    this.result = null;
    $('calibDots').innerHTML = Array.from({ length: CLICKS }, () => '<i></i>').join('');
    $('calibBig').textContent = 'TAP';
    $('calibPad').classList.remove('live');
  }

  private async start(): Promise<void> {
    this.reset();
    const a = this.game.audio;
    await a.unlock();
    a.stop(0.05);
    const ctx = a.ctx && a.ctx.state === 'running' ? a.ctx : null;
    const beat = 60 / BPM;
    const total = LEAD + CLICKS;
    const startIn = 0.6;
    let perfOf: (i: number) => number;
    if (ctx) {
      const hi = clickBuffer(ctx, 1760);
      const lo = clickBuffer(ctx, 880);
      const gain = ctx.createGain();
      gain.gain.value = Math.max(0.2, this.game.settings.volume);
      gain.connect(ctx.destination);
      const t0 = ctx.currentTime + startIn;
      for (let i = 0; i < total; i++) {
        const src = ctx.createBufferSource();
        src.buffer = i < LEAD ? lo : hi;
        src.connect(gain);
        src.start(t0 + i * beat);
      }
      const ts = typeof ctx.getOutputTimestamp === 'function' ? ctx.getOutputTimestamp() : null;
      if (ts && ts.performanceTime && ts.contextTime !== undefined && ts.contextTime > 0) {
        perfOf = (i) => ts.performanceTime! + (t0 + i * beat - ts.contextTime!) * 1000;
      } else {
        const lat = ((ctx.outputLatency || 0) + (ctx.baseLatency || 0)) * 1000;
        const pNow = performance.now();
        const cNow = ctx.currentTime;
        perfOf = (i) => pNow + (t0 + i * beat - cNow) * 1000 + lat;
      }
      $('calibSay').textContent = 'Tap on every click (pad, Space or any button).';
    } else {
      const p0 = performance.now() + startIn * 1000;
      perfOf = (i) => p0 + i * beat * 1000;
      $('calibSay').textContent = 'No audio output detected: tap on each flash instead. The result only covers display lag.';
    }
    this.clicksPerf = Array.from({ length: total }, (_, i) => perfOf(i));
    this.running = true;
    $('calibStart').hidden = true;
    $('calibPad').classList.add('live');
    $<HTMLElement>('calibPad').focus({ preventScroll: true });
    const now = performance.now();
    for (let i = 0; i < total; i++) {
      this.timers.push(window.setTimeout(() => {
        const big = $('calibBig');
        if (i < LEAD) {
          big.textContent = String(LEAD - i);
          pop(big, [{ transform: 'scale(1.5)' }, { transform: 'scale(1)' }], 160);
        } else {
          big.textContent = 'TAP';
          if (!ctx) pop(big, [{ transform: 'scale(1.5)' }, { transform: 'scale(1)' }], 160);
        }
      }, Math.max(0, this.clicksPerf[i] - now)));
    }
    this.timers.push(window.setTimeout(() => this.finish(), this.clicksPerf[total - 1] - now + 700));
  }

  private tap(perf: number): void {
    if (!this.running) return;
    pop($('calibPad'), [{ transform: 'scale(.96)' }, { transform: 'scale(1)' }], 120);
    this.taps.push(perf);
    // fill a dot when the tap matches a scored click
    const offs = this.offsets();
    Array.from($('calibDots').children).forEach((d, i) => d.classList.toggle('got', i < offs.length));
  }

  private offsets(): number[] {
    const out: number[] = [];
    const used = new Set<number>();
    for (let i = LEAD; i < this.clicksPerf.length; i++) {
      const c = this.clicksPerf[i];
      let best = -1;
      let bd = Infinity;
      this.taps.forEach((t, k) => {
        const d = Math.abs(t - c);
        if (!used.has(k) && d < bd && d <= MATCH_MS) { bd = d; best = k; }
      });
      if (best >= 0) { used.add(best); out.push(this.taps[best] - c); }
    }
    return out;
  }

  private finish(): void {
    this.running = false;
    $('calibPad').classList.remove('live');
    const r = computeCalibration(this.clicksPerf.slice(LEAD), this.taps, { skipClicks: 0, minTaps: 5, windowMs: MATCH_MS, maxSpreadMs: 45 });
    $('calibStart').hidden = false;
    $('calibStart').textContent = 'TRY AGAIN';
    if (r.used < 5) {
      $('calibOut').textContent = `Only ${r.used} of ${CLICKS} taps matched a click. Try again and tap with the sound.`;
      return;
    }
    const m = r.offsetMs;
    this.result = Math.max(-300, Math.min(300, Math.round(m / 5) * 5));
    $('calibOut').innerHTML = `You tap <b>${Math.abs(Math.round(m))} ms ${m >= 0 ? 'after' : 'before'}</b> you hear the click (spread ±${Math.round(r.spreadMs)} ms).`
      + (r.reliable ? '' : ' That was loose; another try may be steadier.');
    $('calibApply').hidden = false;
    $('calibApply').textContent = `USE ${this.result > 0 ? '+' : ''}${this.result} MS`;
    $<HTMLButtonElement>('calibApply').focus({ preventScroll: true });
  }
}
