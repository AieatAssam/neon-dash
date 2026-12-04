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
 *
 * Adaptive music (all scheduled on the audio clock, no extra memory):
 * - music bus -> low-pass "duck" filter -> M/S width matrix -> master.
 *   duck('death' | 'pause') closes the filter (death sweeps down over the
 *   stop fade), the next play() (respawn, resume) sweeps it back open;
 *   duck('clear') opens it now if music is playing.
 * - setLayer('overdrive', x) also widens the stereo image (side gain up to
 *   1.35) so overdrive feels like the track opening up.
 * - a WaveShaper soft clip (fx.busSoftClip, linear below 0.85, no latency)
 *   ends the music chain so all layers at full level never clip.
 * - previewSong(chart | id) / stopPreview(): ~10 s looping drop preview for
 *   the level-select carousel, rendered lazily at 22.05 kHz (main stem
 *   only, ~1-2 MB each, 4 kept), crossfaded on its own bus.
 * - playAmbience() / stopAmbience(): 20 s menu ambience loop (3.5 MB,
 *   rendered on first use), ducked under previews, stopped by play().
 */
import type { SongChart } from '../sim/song';
import { chartDurationSec } from '../sim/song';
import { renderAmbiencePCM, AMBIENCE_SR } from './ambience';
import { buildSfx, buildSfxPack, isSfxPack, MUSIC_BUS_GAIN, SFX_BUS_GAIN, SfxDirector, type SfxPackId } from './sfx';
import { busSoftClipCurve, BUS_RANGE } from './synth/fx';
import { previewChart } from './synth/neon';
import { renderStemPCM, synthFor } from './tracks/index';
import { SONGS } from '../songs/index';
import type { SfxName, SfxOptions, StemId } from './types';

interface Rendered { stems: Map<StemId, AudioBuffer>; duration: number }

export type ClockSource = 'audio' | 'silent';

export class AudioEngine {
  ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private musicBus: GainNode | null = null;
  private sfxBus: GainNode | null = null;
  private duckFilter: BiquadFilterNode | null = null;
  /** M/S width matrix gains: [L->L, R->L, R->R, L->R]. */
  private widthGains: GainNode[] = [];
  private ducked = false;
  private previewBus: GainNode | null = null;
  private previewSrc: { src: AudioBufferSourceNode; gain: GainNode } | null = null;
  private previewCache = new Map<string, Promise<AudioBuffer>>();
  private previewToken = 0;
  private ambience: { src: AudioBufferSourceNode; gain: GainNode } | null = null;
  private ambienceBuf: AudioBuffer | null = null;
  private layerGains = new Map<StemId, GainNode>();
  private layerLevels = new Map<StemId, number>([['main', 1], ['hype', 0], ['overdrive', 0]]);
  private sources: AudioBufferSourceNode[] = [];
  private cache = new Map<string, Promise<Rendered>>();
  private sfx: Map<SfxName, AudioBuffer> | null = null;
  /** The equipped SFX pack and its replacement buffers (built once the context exists). */
  private sfxPack: SfxPackId = 'classic';
  private packSfx: Map<SfxName, AudioBuffer> | null = null;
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
        this.musicBus.gain.value = MUSIC_BUS_GAIN;
        this.buildMusicChain(this.ctx, this.musicBus, this.master);
        this.previewBus = this.ctx.createGain();
        this.previewBus.connect(this.master);
        this.sfxBus = this.ctx.createGain();
        this.sfxBus.gain.value = SFX_BUS_GAIN;
        this.sfxBus.connect(this.master);
        this.applyVolume();
        this.sfx = buildSfx(this.ctx);
        this.packSfx = buildSfxPack(this.ctx, this.sfxPack);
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

  /**
   * Rendered charts kept in memory (see prepare). A 110 s chart is ~59 MB
   * (main 39 + hype 10.6 + overdrive 9.7), so 2 keep the worst case near
   * the old 3 x 40 MB budget (the playing chart plus the next/previous one).
   */
  static MAX_CACHED = 2;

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
    this.stopPreview(0.15);
    this.stopAmbience(0.3);
    this.source = 'audio';
    this.playing = true;
    const when = ctx.currentTime + delaySec;
    // respawn / resume: the music comes back muffled and sweeps open
    if (this.ducked) this.openFilter(when, 0.6);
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

  /** Pause keeps the position; resume with play(chart, pausedTime). The next play() sweeps the low-pass open. */
  pause(): number {
    const t = this.stop(0.02);
    this.duck('pause');
    return t;
  }

  // ------------------------------------------------------------------ adaptive music

  private buildMusicChain(ctx: AudioContext, input: GainNode, out: AudioNode): void {
    try {
      const f = ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = 20000;
      f.Q.value = 0.9;
      f.channelCount = 2;
      f.channelCountMode = 'explicit';
      input.connect(f);
      // M/S width: L' = a L + b R, R' = a R + b L with a = (1 + k) / 2, b = (1 - k) / 2
      const split = ctx.createChannelSplitter(2);
      const merge = ctx.createChannelMerger(2);
      f.connect(split);
      const gs = [0, 1, 2, 3].map(() => ctx.createGain());
      split.connect(gs[0], 0);
      gs[0].connect(merge, 0, 0);
      split.connect(gs[1], 1);
      gs[1].connect(merge, 0, 0);
      split.connect(gs[2], 1);
      gs[2].connect(merge, 0, 1);
      split.connect(gs[3], 0);
      gs[3].connect(merge, 0, 1);
      // zero-latency safety soft clip (all layers at full + widening can just reach 0 dBFS)
      const pre = ctx.createGain();
      pre.gain.value = 1 / BUS_RANGE;
      const shaper = ctx.createWaveShaper();
      shaper.curve = busSoftClipCurve() as Float32Array<ArrayBuffer>;
      shaper.oversample = 'none';
      merge.connect(pre).connect(shaper).connect(out);
      this.duckFilter = f;
      this.widthGains = gs;
      this.setWidth(1, 0);
    } catch {
      input.connect(out);
    }
  }

  private setWidth(k: number, rampSec: number): void {
    const ctx = this.ctx;
    if (!ctx || this.widthGains.length !== 4) return;
    const a = (1 + k) / 2;
    const b = (1 - k) / 2;
    const now = ctx.currentTime;
    [a, b, a, b].forEach((v, i) => {
      const p = this.widthGains[i].gain;
      p.cancelScheduledValues(now);
      p.setValueAtTime(p.value, now);
      p.linearRampToValueAtTime(v, now + Math.max(0.005, rampSec));
    });
  }

  private openFilter(at: number, sec: number): void {
    const f = this.duckFilter;
    this.ducked = false;
    if (!f) return;
    f.frequency.cancelScheduledValues(0);
    f.frequency.setValueAtTime(320, at);
    f.frequency.exponentialRampToValueAtTime(20000, at + sec);
  }

  /**
   * Music low-pass duck. 'death': sweep down to ~300 Hz over 0.12 s (heard
   * through the stop fade); 'pause': close at once; both mark the music as
   * ducked so the next play() (respawn, resume) sweeps it open over 0.6 s.
   * 'clear': open now (0.4 s) if music is playing, else on the next play().
   */
  duck(kind: 'death' | 'pause' | 'clear'): void {
    const ctx = this.ctx;
    const f = this.duckFilter;
    if (kind === 'clear') {
      if (this.playing && this.source === 'audio' && ctx) this.openFilter(ctx.currentTime, 0.4);
      return;
    }
    this.ducked = true;
    if (!ctx || !f) return;
    const now = ctx.currentTime;
    f.frequency.cancelScheduledValues(now);
    f.frequency.setValueAtTime(f.frequency.value, now);
    if (kind === 'death') f.frequency.exponentialRampToValueAtTime(300, now + 0.12);
    else f.frequency.setValueAtTime(320, now + 0.02);
  }

  /** Same as duck(on ? 'pause' : 'clear'). */
  setDuck(on: boolean): void {
    this.duck(on ? 'pause' : 'clear');
  }

  get isDucked(): boolean {
    return this.ducked;
  }

  /** Previews kept rendered (LRU). Each is ~1-2 MB (22.05 kHz stereo, 6-12 s). */
  static PREVIEW_CACHED = 4;

  private renderPreview(chart: SongChart): Promise<AudioBuffer> {
    const key = chart.id;
    let p = this.previewCache.get(key);
    if (!p) {
      const ctx = this.ctx!;
      const pc = previewChart(chart);
      const spec = { id: 'main' as const, channels: 2 as const, sampleRate: 22050 };
      const length = Math.round(chartDurationSec(pc) * spec.sampleRate);
      p = renderStemPCM(synthFor(pc.synth), pc, spec, length).then((data) => {
        const buf = ctx.createBuffer(2, length, spec.sampleRate);
        for (let c = 0; c < 2; c++) buf.copyToChannel(data[Math.min(c, data.length - 1)] as Float32Array<ArrayBuffer>, c);
        return buf;
      });
      p.catch(() => this.previewCache.delete(key));
    }
    this.previewCache.delete(key);
    this.previewCache.set(key, p);
    while (this.previewCache.size > AudioEngine.PREVIEW_CACHED) this.previewCache.delete(this.previewCache.keys().next().value as string);
    return p;
  }

  /**
   * Level-select preview: loop the first bars of the song's first drop (~6-12 s,
   * seamless) on the preview bus, fading in over 0.35 s; replaces a running
   * preview (crossfade) and ducks the menu ambience. Accepts a chart or a song
   * id. Resolves when it starts (false: no audio, unknown id, or superseded).
   * Render cost: ~1 s for the first (worker start included) in headless Chromium.
   */
  async previewSong(chartOrId: SongChart | string): Promise<boolean> {
    const chart = typeof chartOrId === 'string' ? SONGS[chartOrId] : chartOrId;
    const ctx = this.ctx;
    const token = ++this.previewToken;
    if (!chart || !ctx || ctx.state !== 'running' || this.playing) return false;
    let buf: AudioBuffer;
    try {
      buf = await this.renderPreview(chart);
    } catch {
      return false;
    }
    if (token !== this.previewToken || this.playing) return false;
    this.stopPreview(0.25, false);
    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0, now);
    gain.gain.linearRampToValueAtTime(0.9, now + 0.35);
    src.connect(gain).connect(this.previewBus!);
    src.start(now + 0.02);
    this.previewSrc = { src, gain };
    if (this.ambience) {
      this.ambience.gain.gain.cancelScheduledValues(now);
      this.ambience.gain.gain.setValueAtTime(this.ambience.gain.gain.value, now);
      this.ambience.gain.gain.linearRampToValueAtTime(0.2, now + 0.3);
    }
    return true;
  }

  /** Fade out the level-select preview (and bring the menu ambience back up). */
  stopPreview(fadeSec = 0.3, cancel = true): void {
    if (cancel) this.previewToken++;
    const ctx = this.ctx;
    const p = this.previewSrc;
    this.previewSrc = null;
    if (!ctx) return;
    const now = ctx.currentTime;
    if (p) {
      p.gain.gain.cancelScheduledValues(now);
      p.gain.gain.setValueAtTime(p.gain.gain.value, now);
      p.gain.gain.linearRampToValueAtTime(0, now + fadeSec);
      try { p.src.stop(now + fadeSec + 0.02); } catch { /* stopped */ }
    }
    if (this.ambience && cancel) {
      this.ambience.gain.gain.cancelScheduledValues(now);
      this.ambience.gain.gain.setValueAtTime(this.ambience.gain.gain.value, now);
      this.ambience.gain.gain.linearRampToValueAtTime(0.7, now + 0.5);
    }
  }

  /** Start the looping menu ambience (no-op if running, playing a song, or no audio). */
  playAmbience(fadeSec = 1.2): boolean {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running' || this.ambience || this.playing) return false;
    if (!this.ambienceBuf) {
      const [l, r] = renderAmbiencePCM(AMBIENCE_SR);
      const b = ctx.createBuffer(2, l.length, AMBIENCE_SR);
      b.copyToChannel(l as Float32Array<ArrayBuffer>, 0);
      b.copyToChannel(r as Float32Array<ArrayBuffer>, 1);
      this.ambienceBuf = b;
    }
    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.ambienceBuf;
    src.loop = true;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0, now);
    gain.gain.linearRampToValueAtTime(this.previewSrc ? 0.2 : 0.7, now + fadeSec);
    src.connect(gain).connect(this.previewBus!);
    src.start(now);
    this.ambience = { src, gain };
    return true;
  }

  stopAmbience(fadeSec = 0.5): void {
    const ctx = this.ctx;
    const a = this.ambience;
    this.ambience = null;
    if (!ctx || !a) return;
    const now = ctx.currentTime;
    a.gain.gain.cancelScheduledValues(now);
    a.gain.gain.setValueAtTime(a.gain.gain.value, now);
    a.gain.gain.linearRampToValueAtTime(0, now + fadeSec);
    try { a.src.stop(now + fadeSec + 0.02); } catch { /* stopped */ }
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
    if (id === 'overdrive') this.setWidth(1 + 0.35 * Math.max(0, Math.min(1, level)), rampSec);
  }

  playSfx(name: SfxName, o: SfxOptions = {}): void {
    const ctx = this.ctx;
    const buf = this.packSfx?.get(name) ?? this.sfx?.get(name);
    if (!ctx || !buf || this.muted) return;
    if (ctx.state !== 'running') {
      // first tap after unlock (iOS/Android resume inside the gesture, a few ms late):
      // play it as soon as the context runs instead of dropping it
      if (ctx.state === 'suspended') {
        const at = performance.now();
        void ctx.resume().then(() => { if (performance.now() - at < 200) this.playSfx(name, o); }, () => undefined);
      }
      return;
    }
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

  /** Switch the jump/land SFX pack (Locker cosmetic); unknown ids fall back to 'classic'. */
  setSfxPack(id: string): void {
    const pack = isSfxPack(id) ? id : 'classic';
    if (pack === this.sfxPack && this.packSfx) return;
    this.sfxPack = pack;
    if (this.ctx) this.packSfx = buildSfxPack(this.ctx, pack);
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
