/**
 * Game shell: screen state machine, frame loop, audio clock -> sim stepping,
 * sim events -> SFX / haptics / music layers / UI, instant retry, practice.
 *
 * screens: menu -> loading -> play -> (dead -> play) | paused | complete
 */
import { AudioEngine } from '../audio/engine';
import type { SfxName } from '../audio/types';
import { getLevel, LEVELS } from '../levels/index';
import { DT } from '../sim/constants';
import type { RunResults, SimEvent } from '../sim/events';
import type { Level } from '../sim/level';
import { Run } from '../sim/run';
import { cueInputs } from '../sim/solver';
import { timeAtBeat } from '../sim/timeline';
import { Camera } from '../render/camera';
import { createRenderer } from '../render/index';
import type { Quality, Renderer, Screen } from '../render/types';
import { InputRouter } from './input';
import { equippedCosmetics, levelProgress, loadProgress, recordRun, type LevelProgress } from './progress';
import { loadSettings, saveSettings, type Settings } from './settings';
import { buildView } from './view';
import type { GameUI } from '../ui/types';

export type PlayMode = 'normal' | 'practice';

/** A bot drives inputs by queueing edges on the run ahead of the sim. */
export interface RuntimeBot {
  name: string;
  /** Called every frame before the sim advances to songTime. */
  update(run: Run, songTime: number): void;
  /** Called after a (re)start or checkpoint restore. */
  reset(run: Run): void;
}

/** Plays every cue exactly on time (the reference metronome bot). */
export function cueBot(level: Level): RuntimeBot {
  const edges = cueInputs(level);
  let i = 0;
  return {
    name: 'cue',
    reset(run) {
      i = 0;
      while (i < edges.length && edges[i].t < run.state.t) i++;
    },
    update(run, t) {
      while (i < edges.length && edges[i].t <= t + 0.25) {
        run.input(edges[i].down, edges[i].t);
        i++;
      }
    },
  };
}

const DEATH_AUTO_RETRY = 0.4; // s: death -> playable again
const DEATH_TAP_RETRY = 0.1; // s

export class Game {
  readonly audio = new AudioEngine();
  readonly input: InputRouter;
  settings: Settings;
  progress: Record<string, LevelProgress>;
  screen: Screen = 'menu';
  level: Level;
  run: Run;
  mode: PlayMode = 'normal';
  runSerial = 0;
  attempts = 0;
  bot: RuntimeBot | null = null;
  lastResults: RunResults | null = null;
  fps = 0;

  private renderer: Renderer;
  private quality: Quality;
  private camera = new Camera();
  private lastFrame = performance.now();
  private deathAt: number | null = null;
  private completeAt: number | null = null;
  private frameEvents: SimEvent[] = [];
  private energy = 0.3;
  private eventLog: SimEvent[] = [];
  private frameTimes: number[] = [];
  private perfLow = 0;
  private cssW = 1;
  private cssH = 1;
  private loadingToken = 0;

  constructor(private readonly canvas: HTMLCanvasElement, surface: HTMLElement, readonly ui: GameUI) {
    this.settings = loadSettings();
    this.progress = loadProgress();
    this.quality = this.resolveQuality();
    this.renderer = createRenderer(canvas, this.quality);
    this.level = getLevel(LEVELS[0].id);
    this.run = new Run(this.level);
    this.input = new InputRouter(surface, (down, perf) => this.onEdge(down, perf));
    this.input.onAnyGesture = () => { void this.audio.unlock(); };
    this.input.onCommand = (c) => this.onCommand(c);
    this.applyAudioSettings();
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && this.screen === 'play') this.pause();
    });
    const ro = () => this.resize();
    window.addEventListener('resize', ro);
    window.visualViewport?.addEventListener('resize', ro);
    this.resize();
    ui.bind(this);
    ui.showMenu(this.menuModel());
    requestAnimationFrame(this.frame);
  }

  // ------------------------------------------------------------------ setup

  private resolveQuality(): Quality {
    if (this.settings.quality !== 'auto') return this.settings.quality;
    const nav = navigator as Navigator & { deviceMemory?: number };
    const cores = nav.hardwareConcurrency ?? 4;
    const mem = nav.deviceMemory ?? 4;
    return cores <= 4 || mem <= 2 ? 'low' : 'med';
  }

  setQuality(q: Quality): void {
    if (q === this.quality) return;
    this.quality = q;
    this.renderer.setQuality(q);
    this.resize();
  }

  get currentQuality(): Quality {
    return this.quality;
  }

  resize(): void {
    const r = this.canvas.getBoundingClientRect();
    this.cssW = Math.max(1, r.width);
    this.cssH = Math.max(1, r.height);
    this.renderer.resize(this.cssW, this.cssH, window.devicePixelRatio || 1);
  }

  applyAudioSettings(): void {
    this.audio.setVolume(this.settings.volume);
    this.audio.setMuted(this.settings.muted);
    this.audio.setOffsetMs(this.settings.audioOffsetMs);
  }

  updateSettings(patch: Partial<Settings>): void {
    this.settings = { ...this.settings, ...patch };
    saveSettings(this.settings);
    this.applyAudioSettings();
    if (patch.quality) this.setQuality(this.resolveQuality());
  }

  menuModel() {
    return {
      levels: LEVELS.map((e) => ({ id: e.id, name: e.name, progress: levelProgress(this.progress, e.id) })),
      selected: this.level.id,
    };
  }

  // ------------------------------------------------------------------ flow

  /** Menu -> play. Must be called from a user gesture the first time (audio unlock). */
  async start(levelId: string = this.level.id, mode: PlayMode = 'normal'): Promise<void> {
    const token = ++this.loadingToken;
    this.level = getLevel(levelId);
    this.mode = mode;
    this.attempts = 0;
    await this.audio.unlock();
    if (!this.audio.isPrepared(this.level.song.id)) {
      this.screen = 'loading';
      this.ui.showLoading(this.level.name);
      // let the loading screen paint before the offline render blocks
      await new Promise((r) => setTimeout(r, 30));
    }
    try {
      await this.audio.prepare(this.level.song);
    } catch {
      /* no audio: silent clock */
    }
    if (token !== this.loadingToken) return;
    this.beginAttempt(true);
  }

  private beginAttempt(fresh: boolean): void {
    let from = 0;
    if (fresh || this.mode === 'normal' || !this.run.checkpoints.length) {
      this.run = new Run(this.level, { practice: this.mode === 'practice' });
    } else {
      from = this.run.restoreCheckpoint() ?? 0;
    }
    this.attempts++;
    this.runSerial++;
    this.deathAt = null;
    this.completeAt = null;
    this.camera.reset();
    this.frameEvents = [];
    this.screen = 'play';
    this.bot?.reset(this.run);
    // lead-in: practice resumes 2 beats early so the player hears the groove
    const lead = from > 0 ? (2 * 60) / this.level.song.bpm : 0;
    this.audio.setLayer('hype', 0, 0.01);
    void this.audio.play(this.level.song, from - lead);
    // re-apply held input as a fresh press only if the player presses again
    this.ui.showPlay({ practice: this.mode === 'practice', attempt: this.attempts, levelName: this.level.name });
  }

  retry(): void {
    if (this.screen === 'menu' || this.screen === 'loading') return;
    this.audio.stop(0.02);
    this.beginAttempt(this.mode === 'normal');
  }

  pause(): void {
    if (this.screen !== 'play') return;
    this.audio.pause();
    this.screen = 'paused';
    this.ui.showPause();
  }

  resume(): void {
    if (this.screen !== 'paused') return;
    this.screen = 'play';
    // count-in: restart the music on the beat 3 to 4 beats before the pause point (UI shows 3-2-1)
    const b = this.run.state.beat;
    const lead = ((b - (Math.floor(b + 1e-6) - 3)) * 60) / this.level.song.bpm;
    void this.audio.play(this.level.song, this.run.state.t - lead);
    this.ui.showPlay({ practice: this.mode === 'practice', attempt: this.attempts, levelName: this.level.name });
  }

  toMenu(): void {
    this.loadingToken++;
    this.audio.stop(0.1);
    this.screen = 'menu';
    this.ui.showMenu(this.menuModel());
  }

  setBot(name: 'cue' | null | RuntimeBot): void {
    this.bot = name === null ? null : name === 'cue' ? cueBot(this.level) : name;
    this.bot?.reset(this.run);
  }

  private onCommand(c: 'pause' | 'retry' | 'menu' | 'mute'): void {
    if (c === 'pause') {
      if (this.screen === 'play') this.pause();
      else if (this.screen === 'paused') this.resume();
    } else if (c === 'retry') this.retry();
    else if (c === 'menu') this.toMenu();
    else if (c === 'mute') this.updateSettings({ muted: !this.settings.muted });
  }

  private onEdge(down: boolean, perfMs: number): void {
    if (this.screen === 'play') {
      const t = this.audio.songTimeAt(perfMs);
      this.run.input(down, t);
    } else if (this.screen === 'dead' && down && this.deathAt !== null && (performance.now() - this.deathAt) / 1000 >= DEATH_TAP_RETRY) {
      this.retry();
      // the retry press counts as held: the player may be holding already
    } else if (this.screen === 'paused' && down) {
      this.resume();
    }
  }

  // ------------------------------------------------------------------ frame

  private frame = (now: number) => {
    requestAnimationFrame(this.frame);
    const dt = Math.min(0.1, Math.max(0, (now - this.lastFrame) / 1000));
    this.lastFrame = now;
    this.trackPerf(dt);
    this.input.pollGamepads();
    let songTime = this.audio.songTime();
    if (this.screen === 'play') {
      if (this.bot) this.bot.update(this.run, songTime);
      this.run.advanceTo(songTime);
      const ev = this.run.drainEvents();
      this.frameEvents = ev;
      if (ev.length) this.onSimEvents(ev);
    } else {
      this.frameEvents = [];
      if (this.screen === 'dead' && this.deathAt !== null && (now - this.deathAt) / 1000 >= DEATH_AUTO_RETRY) this.retry();
      songTime = this.run.state.t;
      if (this.screen === 'complete') songTime = this.audio.songTime();
    }
    // smoothed section energy
    const secE = this.currentSectionEnergy();
    this.energy += (secE - this.energy) * Math.min(1, dt * 3);
    const { view, alpha } = buildView({
      level: this.level, run: this.run.state, runSerial: this.runSerial, screen: this.screen, practice: this.mode === 'practice',
      songTime, camera: this.camera, aspect: this.cssW / this.cssH, realTime: now / 1000, dt,
      sinceDeath: this.deathAt !== null ? (now - this.deathAt) / 1000 : null,
      sinceComplete: this.completeAt !== null ? (now - this.completeAt) / 1000 : null,
      settings: { reducedFlash: this.settings.reducedFlash, shake: this.settings.reducedMotion ? 0 : this.settings.shake, showCueMarkers: this.settings.showCueMarkers },
      energy: this.energy,
      cosmetics: equippedCosmetics(LEVELS.map((e) => e.id)),
      reducedMotion: this.settings.reducedMotion,
    });
    if (this.screen !== 'menu' && this.screen !== 'loading') {
      this.renderer.render(view, alpha, this.frameEvents);
      this.ui.updateHud(view, this);
    } else {
      this.renderer.render(view, alpha, []);
    }
  };

  private currentSectionEnergy(): number {
    const s = this.run.state;
    const L = this.level;
    const bar = Math.max(0, Math.floor(s.beat / L.song.beatsPerBar));
    for (const sec of L.song.sections) if (bar >= sec.startBar && bar < sec.endBar) return sec.energy;
    return 0.3;
  }

  private trackPerf(dt: number): void {
    if (this.screen !== 'play') return;
    this.frameTimes.push(dt);
    if (this.frameTimes.length >= 60) {
      const avg = this.frameTimes.reduce((a, b) => a + b, 0) / this.frameTimes.length;
      this.fps = 1 / avg;
      this.frameTimes.length = 0;
      if (this.settings.quality === 'auto' && this.quality !== 'low') {
        this.perfLow = avg > 0.024 ? this.perfLow + 1 : 0;
        if (this.perfLow >= 3) this.setQuality('low');
      }
    }
  }

  private sfx(name: SfxName, pitch = 0, gain = 1): void {
    this.audio.playSfx(name, { pitch, gain: gain * this.settings.sfxVolume });
  }

  private haptic(ms: number): void {
    if (!this.settings.haptics) return;
    try { navigator.vibrate?.(ms); } catch { /* unsupported */ }
  }

  private onSimEvents(events: SimEvent[]): void {
    this.ui.onEvents?.(events);
    for (const e of events) {
      if (e.type !== 'beat' && e.type !== 'input') {
        this.eventLog.push(e);
        if (this.eventLog.length > 300) this.eventLog.splice(0, 100);
      }
      switch (e.type) {
        case 'judge':
          if (e.grade === 'perfect') { this.sfx('perfect', 0, 0.55); this.haptic(8); }
          else if (e.grade === 'great') this.sfx('great', 0, 0.45);
          else if (e.grade === 'ok' && !e.auto) this.sfx('ok', 0, 0.35);
          else if (e.grade === 'miss') this.sfx('miss', 0, 0.5);
          else if (e.grade === 'off') this.sfx('off', 0, 0.3);
          this.ui.onJudge(e.grade, e.offsetMs);
          break;
        case 'combo': this.sfx('combo', 0, 0.5); this.haptic(15); break;
        case 'collect': this.sfx('collect'); this.haptic(12); break;
        case 'pad': this.sfx('pad', 0, 0.5); break;
        case 'ring': this.sfx('ring', 0, 0.5); break;
        case 'portal': if (e.effect.type !== 'speed') this.sfx('portal', 0, 0.35); break;
        case 'checkpoint': if (this.mode === 'practice') this.sfx('checkpoint', 0, 0.4); break;
        case 'hype':
          this.audio.setLayer('hype', e.level >= 2 ? Math.min(1, 0.35 + 0.2 * e.level) : 0, 0.6);
          break;
        case 'overdrive':
          if (e.on) { this.sfx('overdrive', 0, 0.6); this.audio.setLayer('hype', 1, 0.2); this.haptic(30); }
          break;
        case 'death':
          this.onDeath();
          break;
        case 'complete':
          this.onComplete(e.results);
          break;
        default:
          break;
      }
    }
  }

  private onDeath(): void {
    this.screen = 'dead';
    this.deathAt = performance.now();
    this.audio.stop(0.12);
    this.sfx('death', 0, 0.8);
    this.haptic(25);
    const r = this.run.results();
    const flags = recordRun(this.progress, r, LEVELS.map((e) => e.id));
    this.ui.showDeath({ progress: r.progress, attempt: this.attempts, best: levelProgress(this.progress, this.level.id).bestProgress, newBest: flags.newBestProgress, practice: this.mode === 'practice', flags });
  }

  private onComplete(r: RunResults): void {
    this.screen = 'complete';
    this.completeAt = performance.now();
    this.lastResults = r;
    this.sfx('complete', 0, 0.7);
    this.haptic(40);
    const flags = recordRun(this.progress, r, LEVELS.map((e) => e.id));
    this.ui.showResults(r, levelProgress(this.progress, this.level.id), flags);
  }

  /** Apply the last run's mean timing offset to the calibration setting. */
  calibrateFromLastRun(): number {
    const r = this.lastResults ?? this.run.results();
    const next = Math.max(-250, Math.min(250, Math.round(this.settings.audioOffsetMs + r.meanOffsetMs)));
    this.updateSettings({ audioOffsetMs: next });
    return next;
  }

  // ------------------------------------------------------------------ harness helpers

  /**
   * Debug/test: jump the live run forward to song time t. The sim fast-forwards
   * (with the active bot feeding inputs) and the music restarts at t.
   */
  debugSeek(t: number): void {
    if (this.screen !== 'play' || t <= this.run.state.t) return;
    if (this.bot) this.bot.update(this.run, t);
    this.run.advanceTo(t);
    const ev = this.run.drainEvents();
    this.onSimEvents(ev);
    if (this.screen === 'play') void this.audio.play(this.level.song, this.run.state.t);
  }

  recentEvents(): SimEvent[] {
    return this.eventLog.slice();
  }

  songTime(): number {
    return this.audio.songTime();
  }

  cueTimeOfBeat(beat: number): number {
    return timeAtBeat(this.level.timeline, beat);
  }

  get simDt(): number {
    return DT;
  }
}
