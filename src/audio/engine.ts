/**
 * AudioEngine: the game's master clock.
 *
 * - prepare(chart): renders every stem of the chart once with an
 *   OfflineAudioContext (cached per chart id).
 * - play(chart, fromSec): starts all stems sample-locked at song time fromSec.
 * - songTime(): the HEARD song time in seconds (output latency and the user's
 *   calibration offset removed), smoothed for rendering. The sim steps to it.
 * - songTimeAt(perfMs): maps an input event timestamp (performance.now clock)
 *   to song time, so inputs are judged at the moment they happened.
 *
 * Without Web Audio (or before unlock) a silent performance.now clock stands
 * in, so the game and tests still run.
 */
import type { SongChart } from '../sim/song';
import { chartDurationSec } from '../sim/song';
import { buildSfx, SfxDirector } from './sfx';
import { renderStemPCM, synthFor } from './tracks/index';
import type { SfxName, SfxOptions, StemId } from './types';

interface Rendered { stems: Map<StemId, AudioBuffer>; duration: number }

export type ClockSource = 'audio' | 'silent';

export class AudioEngine {
  ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private musicBus: GainNode | null = null;
  private sfxBus: GainNode | null = null;
  private layerGains = new Map<StemId, GainNode>();
  private layerLevels = new Map<StemId, number>([['main', 1], ['hype', 0], ['overdrive', 0]]);
  private sources: AudioBufferSourceNode[] = [];
  private cache = new Map<string, Promise<Rendered>>();
  private sfx: Map<SfxName, AudioBuffer> | null = null;
  /** Pitches gameplay SFX onto the chord that is playing (see sfx.ts). */
  readonly sfxDirector = new SfxDirector();
  private chart: SongChart | null = null;
  private volume = 0.8;
  private muted = false;
  /** User calibration (ms). Positive = sound reaches the player late (e.g. Bluetooth). */
  private offsetMs = 0;

  // clock state
  private playing = false;
  private startCtxTime = 0; // ctx time at which song time startOffset sounds
  private startOffset = 0;
  private pausedAt = 0;
  private silentStartPerf = 0;
  private playToken = 0;
  private source: ClockSource = 'silent';
  // smoothing
  private anchorPerf = 0;
  private anchorSong = 0;
  private smoothing = false;

  get clockSource(): ClockSource {
    return this.source;
  }

  get isPlaying(): boolean {
    return this.playing;
  }

  /** Create/resume the AudioContext. Call from a user gesture (pointerdown/keydown). */
  async unlock(): Promise<boolean> {
    try {
      if (!this.ctx) {
        const Ctor: typeof AudioContext | undefined = (globalThis as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext }).AudioContext
          ?? (globalThis as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!Ctor) return false;
        this.ctx = new Ctor({ latencyHint: 'interactive' });
        this.master = this.ctx.createGain();
        this.master.connect(this.ctx.destination);
        this.musicBus = this.ctx.createGain();
        this.musicBus.connect(this.master);
        this.sfxBus = this.ctx.createGain();
        this.sfxBus.gain.value = 0.7;
        this.sfxBus.connect(this.master);
        this.applyVolume();
        this.sfx = buildSfx(this.ctx);
      }
      if (this.ctx.state !== 'running') await Promise.race([this.ctx.resume(), new Promise((r) => setTimeout(r, 300))]);
      return this.ctx.state === 'running';
    } catch {
      return false;
    }
  }

  /** Render (or fetch from cache) every stem of a chart. */
  prepare(chart: SongChart): Promise<Rendered> {
    let p = this.cache.get(chart.id);
    if (!p) {
      p = this.renderChart(chart);
      p.catch(() => this.cache.delete(chart.id));
    }
    // LRU: a rendered 90 s chart holds ~40 MB of PCM, so keep only the most
    // recently used few (the playing chart is always the most recent)
    this.cache.delete(chart.id);
    this.cache.set(chart.id, p);
    while (this.cache.size > AudioEngine.MAX_CACHED) {
      const oldest = this.cache.keys().next().value as string;
      this.cache.delete(oldest);
    }
    return p;
  }

  /** Rendered charts kept in memory (see prepare). */
  static MAX_CACHED = 3;

  isPrepared(chartId: string): boolean {
    return this.cache.has(chartId);
  }

  private async renderChart(chart: SongChart): Promise<Rendered> {
    const synth = synthFor(chart.synth);
    const duration = chartDurationSec(chart) + (4 * 60) / chart.bpm;
    const stems = new Map<StemId, AudioBuffer>();
    const OfflineCtor = (globalThis as { OfflineAudioContext?: typeof OfflineAudioContext }).OfflineAudioContext;
    for (const spec of synth.stems(chart)) {
      const length = Math.ceil(duration * spec.sampleRate);
      if (synth.renderPCM) {
        if (!this.ctx) continue;
        const data = await renderStemPCM(synth, chart, spec, length);
        const buf = this.ctx.createBuffer(spec.channels, length, spec.sampleRate);
        for (let c = 0; c < spec.channels; c++) buf.copyToChannel(data[Math.min(c, data.length - 1)] as Float32Array<ArrayBuffer>, c);
        stems.set(spec.id, buf);
        // yield so the loading screen stays responsive between stems
        await new Promise((r) => setTimeout(r, 0));
      } else if (synth.render && OfflineCtor) {
        const off = new OfflineCtor(spec.channels, length, spec.sampleRate);
        await synth.render(off, chart, spec.id);
        stems.set(spec.id, await off.startRendering());
      }
    }
    return { stems, duration };
  }

  /**
   * Start the chart at song time fromSec. Returns immediately; the clock is
   * valid right away (song time may be slightly negative during the start delay).
   */
  async play(chart: SongChart, fromSec: number, delaySec = 0.05): Promise<void> {
    this.stopSources();
    this.chart = chart;
    const ctx = this.ctx;
    const token = ++this.playToken;
    this.pausedAt = fromSec;
    this.playing = false; // clock holds at fromSec until sources are scheduled
    this.smoothing = false;
    if (!ctx || ctx.state !== 'running') {
      this.source = 'silent';
      this.silentStartPerf = performance.now() + delaySec * 1000 - fromSec * 1000;
      this.playing = true;
      return;
    }
    const rendered = await this.prepare(chart);
    if (token !== this.playToken) return; // superseded by another play/stop
    this.source = 'audio';
    this.playing = true;
    const when = ctx.currentTime + delaySec;
    this.startCtxTime = when;
    this.startOffset = fromSec;
    // looping charts (parts.loop, e.g. endless-grid) loop sample-exactly at
    // the chart length; song time keeps counting up across loops
    const loopSec = (chart.parts as { loop?: boolean } | undefined)?.loop ? chartDurationSec(chart) : 0;
    for (const [id, buf] of rendered.stems) {
      if (fromSec >= buf.duration && !loopSec) continue;
      const src = ctx.createBufferSource();
      src.buffer = buf;
      if (loopSec) {
        src.loop = true;
        src.loopStart = 0;
        src.loopEnd = Math.round(loopSec * buf.sampleRate) / buf.sampleRate;
      }
      let g = this.layerGains.get(id);
      if (!g) {
        g = ctx.createGain();
        g.connect(this.musicBus!);
        this.layerGains.set(id, g);
      }
      g.gain.cancelScheduledValues(0);
      g.gain.value = this.layerLevels.get(id) ?? 0;
      src.connect(g);
      if (fromSec >= 0) src.start(when, loopSec ? fromSec % src.loopEnd : fromSec);
      else src.start(when - fromSec, 0);
      this.sources.push(src);
    }
  }

  /** Stop playback. Returns the song time it stopped at. */
  stop(fadeSec = 0.03): number {
    const t = this.songTime();
    this.playToken++;
    this.pausedAt = t;
    this.playing = false;
    this.stopSources(fadeSec);
    return t;
  }

  /** Pause keeps the position; resume with play(chart, pausedTime). */
  pause(): number {
    return this.stop(0.02);
  }

  get pausedTime(): number {
    return this.pausedAt;
  }

  private stopSources(fadeSec = 0): void {
    const ctx = this.ctx;
    for (const s of this.sources) {
      try {
        if (ctx && fadeSec > 0) {
          // short fade via the layer gain to avoid clicks
          const g = this.musicBus!;
          const now = ctx.currentTime;
          g.gain.cancelScheduledValues(now);
          g.gain.setValueAtTime(g.gain.value, now);
          g.gain.linearRampToValueAtTime(0, now + fadeSec);
          g.gain.setValueAtTime(1, now + fadeSec + 0.01);
          s.stop(now + fadeSec);
        } else s.stop();
      } catch { /* already stopped */ }
    }
    this.sources = [];
  }

  /** Raw (unsmoothed) heard song time at a performance.now() timestamp. */
  private rawSongTimeAt(perfMs: number): number {
    const off = this.offsetMs / 1000;
    if (!this.playing) return this.pausedAt;
    const ctx = this.ctx;
    if (this.source === 'silent' || !ctx) return (perfMs - this.silentStartPerf) / 1000 - off;
    const ts = typeof ctx.getOutputTimestamp === 'function' ? ctx.getOutputTimestamp() : null;
    if (ts && ts.performanceTime && ts.performanceTime > 0 && ts.contextTime !== undefined && ts.contextTime > 0) {
      const ctxAt = ts.contextTime + (perfMs - ts.performanceTime) / 1000;
      return ctxAt - this.startCtxTime + this.startOffset - off;
    }
    const lat = (ctx.outputLatency || 0) + (ctx.baseLatency || 0);
    const ctxAt = ctx.currentTime + (perfMs - performance.now()) / 1000;
    return ctxAt - lat - this.startCtxTime + this.startOffset - off;
  }

  /** Heard song time now, smoothed (monotonic while playing). Drive the sim with this. */
  songTime(): number {
    const now = performance.now();
    const raw = this.rawSongTimeAt(now);
    if (!this.playing) return raw;
    if (!this.smoothing) {
      this.smoothing = true;
      this.anchorPerf = now;
      this.anchorSong = raw;
      return raw;
    }
    const predicted = this.anchorSong + (now - this.anchorPerf) / 1000;
    const err = raw - predicted;
    if (Math.abs(err) > 0.04) {
      this.anchorPerf = now;
      this.anchorSong = raw;
      return raw;
    }
    // slew toward the audio clock without going backwards
    this.anchorPerf = now;
    this.anchorSong = predicted + err * 0.1;
    return this.anchorSong;
  }

  /**
   * Unsmoothed heard song time at a performance.now() timestamp, straight
   * from the audio clock (debug overlay, timing tests).
   */
  rawSongTime(perfMs = performance.now()): number {
    return this.rawSongTimeAt(perfMs);
  }

  /** Map an input timestamp (performance.now clock, ms) to heard song time. */
  songTimeAt(perfMs: number): number {
    const now = performance.now();
    return this.songTime() - (now - perfMs) / 1000;
  }

  /** Fade a music layer (0..1). */
  setLayer(id: StemId, level: number, rampSec = 0.25): void {
    this.layerLevels.set(id, level);
    const g = this.layerGains.get(id);
    const ctx = this.ctx;
    if (g && ctx) {
      g.gain.cancelScheduledValues(ctx.currentTime);
      g.gain.setValueAtTime(g.gain.value, ctx.currentTime);
      g.gain.linearRampToValueAtTime(level, ctx.currentTime + rampSec);
    }
  }

  playSfx(name: SfxName, o: SfxOptions = {}): void {
    const ctx = this.ctx;
    const buf = this.sfx?.get(name);
    if (!ctx || !buf || ctx.state !== 'running' || this.muted) return;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const pitch = (o.pitch ?? 0) + this.sfxDirector.pitchFor(name, this.playing ? this.chart : null, this.rawSongTimeAt(performance.now()));
    if (pitch) src.playbackRate.value = Math.pow(2, pitch / 12);
    if (o.gain !== undefined && o.gain !== 1) {
      const g = ctx.createGain();
      g.gain.value = o.gain;
      src.connect(g).connect(this.sfxBus!);
    } else src.connect(this.sfxBus!);
    src.start();
  }

  setVolume(v: number): void {
    this.volume = Math.max(0, Math.min(1, v));
    this.applyVolume();
  }

  setMuted(m: boolean): void {
    this.muted = m;
    this.applyVolume();
  }

  setOffsetMs(ms: number): void {
    this.offsetMs = ms;
    this.smoothing = false;
  }

  get latencyInfo(): { output: number; base: number } {
    return { output: this.ctx?.outputLatency ?? 0, base: this.ctx?.baseLatency ?? 0 };
  }

  private applyVolume(): void {
    if (this.master && this.ctx) this.master.gain.setValueAtTime(this.muted ? 0 : this.volume, this.ctx.currentTime);
  }
}
