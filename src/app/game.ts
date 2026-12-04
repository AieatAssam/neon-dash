/**
 * Game shell: screen state machine, frame loop, audio clock -> sim stepping,
 * sim events -> SFX / haptics / music layers / UI, instant retry, practice,
 * generated modes (daily / endless / remix) and background song preparation.
 *
 * screens: menu -> loading -> play -> (dead -> play) | paused | complete
 */
import { AudioEngine } from '../audio/engine';
import type { EndlessStream } from '../gen/index';
import { audioChartFor, CHUNK_BEATS, migrateRun } from '../gen/light';
import { LEVELS } from '../levels/index';
import { DT, JUDGE_WINDOWS } from '../sim/constants';
import type { Grade, RunResults, SimEvent } from '../sim/events';
import type { Level } from '../sim/level';
import { hypeLevel, Run } from '../sim/run';
import type { SongChart } from '../sim/song';
import { cueInputs } from '../sim/solver';
import { timeAtBeat } from '../sim/timeline';
import { Camera } from '../render/camera';
import { createRenderer } from '../render/index';
import type { Quality, Renderer, RenderStats, Screen, ViewState } from '../render/types';
import { HAPTICS, hapticFor, layerTargets, PRESS_GAIN, sfxFor, type HapticName, type SfxCall } from './feedback';
import { InputRouter } from './input';
import { chartForId, dailyId, generatedEntry, isResolvedCheaply, levelKind, levelName, loadGenerator, needsGenerator, resolveLevel, type LevelKind, type ResolvedLevel } from './levels';
import { equippedCosmetics, getProfile, levelProgress, loadProgress, recordRun, type LevelProgress } from './progress';
import { loadSettings, saveSettings, type Settings } from './settings';
import { buildView } from './view';
import { Guide, type Coach } from './guide';
import { isLearned, markLearned, verbOf } from './tutorial';
import type { GameUI } from '../ui/types';
import { decodeInputs, encodeInputs, InputLog, levelHash, quantizeInputT, ReplayFeeder, type LoggedEdge } from './replay';
import { bestGhost, invalidateGhosts, lastGhost, storeGhost, type GhostRecord } from './ghosts';
import { RunTracker } from './missions';
import { recordMeta, session, type MetaFlags } from './meta';
import type { Challenge } from './share';
import type { PlayerState } from '../sim/run';

export type PlayMode = 'normal' | 'practice';

/** A ghost raced alongside the live run (second headless sim fed by a recorded input log). */
export interface GhostRace {
  rec: GhostRecord;
  /** HUD label: BEST, LAST or RIVAL (challenge link). */
  label: string;
  run: Run;
  feeder: ReplayFeeder;
}

/** WATCH REPLAY: the live run is driven by a stored input log. */
export interface ReplayState { rec: GhostRecord; feeder: ReplayFeeder }

/** A bot drives inputs by queueing edges on the run ahead of the sim. */
export interface RuntimeBot {
  name: string;
  /** Called every frame before the sim advances to songTime. */
  update(run: Run, songTime: number): void;
  /** Called after a (re)start or checkpoint restore. */
  reset(run: Run): void;
  /**
   * Optional: the level grew under a live run (endless migration). Inputs
   * already queued carry over to the new run, so do not queue them again.
   * Without it the game calls reset(run).
   */
  levelChanged?(level: Level, run: Run): void;
}

/** Plays every cue exactly on time (the reference metronome bot). */
export function cueBot(level: Level): RuntimeBot {
  let edges = cueInputs(level);
  let i = 0;
  let queuedUntil = -Infinity;
  return {
    name: 'cue',
    reset(run) {
      i = 0;
      while (i < edges.length && edges[i].t < run.state.t) i++;
      queuedUntil = -Infinity;
    },
    update(run, t) {
      while (i < edges.length && edges[i].t <= t + 0.25) {
        run.input(edges[i].down, edges[i].t);
        queuedUntil = edges[i].t;
        i++;
      }
    },
    levelChanged(l, run) {
      edges = cueInputs(l);
      i = 0;
      while (i < edges.length && (edges[i].t < run.state.t || edges[i].t <= queuedUntil)) i++;
    },
  };
}

/** Optional renderer capability: the renderer draws its own judgement popups (then the DOM ones stay off). */
export type JudgementCapable = { drawsJudgements?: boolean };

/** Last judged input (debug overlay, tests). */
export interface JudgeInfo { grade: Grade; offsetMs: number; cueId: number; t: number; auto: boolean }

/** Endless run summary for the game-over screen. */
export interface EndlessSummary {
  seed: number;
  score: number;
  /** Beats survived. */
  beats: number;
  /** Distance in tiles ("m" in the UI). */
  distance: number;
  /** Difficulty stage reached (1-based chunk index). */
  stage: number;
  bestScore: number;
  bestBeats: number;
  newBest: boolean;
  counts: Record<Grade, number>;
  maxCombo: number;
  flags: ReturnType<typeof recordRun>;
}

const DEATH_AUTO_RETRY = 0.3; // s: death -> playable again (the shatter reads in this time)
const DEATH_TAP_RETRY = 0.12; // s: a press during the death flash retries at this point (buffered before it)
/** With the PRACTICE THIS SECTION chip up, the flash waits this long so the chip can be tapped. */
const DEATH_CHIP_RETRY = 1.6;
const LOADING_GRACE_MS = 140; // a prepare that finishes within this shows no loading screen
/** Set by main.ts from the GL module (detectQuality) so 'auto' picks a measured tier. */
let qualityDetector: (() => Quality) | null = null;
export function setQualityDetector(f: (() => Quality) | null): void {
  qualityDetector = f;
}

/** Campaign level ids (cosmetics unlock checks); built once, not per frame. */
const LEVEL_IDS: readonly string[] = LEVELS.map((e) => e.id);

/** Editor playtests (kind 'custom') never touch the save: no bests, XP, achievements, missions or ghosts. */
function unrecorded(prev: LevelProgress): ReturnType<typeof recordRun> {
  return { newBestScore: false, newBestProgress: false, newRank: false, prev, xpGained: 0, levelBefore: 0, levelAfter: 0, newAchievements: [], newCosmetics: [] };
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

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
  /** What kind of level is loaded and its generated-mode extras. */
  kind: LevelKind = 'campaign';
  stream: EndlessStream | null = null;
  seed: number | null = null;
  modifierLabel = '';
  /** The chart the audio engine plays (endless: the looping base chart). */
  chart: SongChart;
  /** Endless: the run ended and the game-over screen is up (no auto-retry). */
  endlessOver = false;
  lastEndless: EndlessSummary | null = null;
  lastJudge: JudgeInfo | null = null;
  /**
   * The heard song time this frame's view was built at (UI reads it instead of
   * asking the engine again: engine.songTime() advances its smoothing state).
   */
  frameSongTime = 0;

  /** Timing guide + onboarding coach (rings in the renderers, prompt in the HUD). */
  readonly guide = new Guide();
  /** The timing-guide setting resolved for the current run. */
  guideOn = false;
  private guideLevel: Level | null = null;
  private guidePath = false;

  private renderer: Renderer;
  private quality: Quality;
  private camera = new Camera();
  private lastFrame = performance.now();
  private deathAt: number | null = null;
  /** A press arrived during the death flash before DEATH_TAP_RETRY: retry as soon as it is allowed. */
  private retryQueued = false;
  /** Auto-retry delay for the current death (longer while the practice chip is offered). */
  private deathHold = DEATH_AUTO_RETRY;
  private completeAt: number | null = null;
  /** Sim events not yet handed to the renderer (inputs can step the sim between frames). */
  private renderEvents: SimEvent[] = [];
  private energy = 0.3;
  private eventLog: SimEvent[] = [];
  private frameTimes: number[] = [];
  private perfLow = 0;
  private cssW = 1;
  private cssH = 1;
  private loadingToken = 0;
  private quietFx = false;
  private droppedPress = false;
  private layerHype = -1;
  private layerOd = -1;
  // background preparation
  private ready = new Set<string>();
  private preparing = new Map<string, Promise<void>>();
  private preloadBusy = false;
  private preloadWanted: SongChart | null = null;
  private preloadTimer = 0;
  private playPreloadTimer = 0;
  /** ViewState.settings, rebuilt only when the settings change (no per-frame allocation). */
  private viewSettings: ViewState['settings'] | null = null;

  // ---- wave 2: input log, run facts, ghosts, replays, challenges
  /** Edges the live run applied this attempt (ghost recording). */
  readonly inputLog = new InputLog();
  /** Facts about the live attempt (missions, quests). */
  readonly tracker = new RunTracker();
  ghost: GhostRace | null = null;
  replay: ReplayState | null = null;
  /** Meta results (missions, quests, volts, titles) of the last finished attempt. */
  lastMeta: MetaFlags | null = null;
  /** Challenge link parsed on boot (target score, optional rival ghost). */
  challenge: Challenge | null = null;
  /** A replay that finished: go back to the menu after a short hold. */
  private replayEndAt = 0;
  private botRun: Run | null = null;
  private botProxy: Run | null = null;
  private ghostView: NonNullable<ViewState['ghost']> = { x: 0, y: 0, mode: 'runner', gravity: 1, mini: false, rot: 0, alive: true };

  constructor(private canvas: HTMLCanvasElement, surface: HTMLElement, readonly ui: GameUI) {
    this.settings = loadSettings();
    this.progress = loadProgress();
    this.quality = this.resolveQuality();
    this.renderer = createRenderer(canvas, this.quality);
    this.level = resolveLevel(LEVELS[0].id).level;
    this.chart = audioChartFor(this.level);
    this.run = new Run(this.level);
    this.input = new InputRouter(surface, (down, perf) => this.onEdge(down, perf));
    this.input.onAnyGesture = () => { void this.audio.unlock(); };
    this.input.onCommand = (c) => this.onCommand(c);
    this.applyAudioSettings();
    this.applyCosmeticAudio();
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && this.screen === 'play') this.pause();
    });
    // any gesture on the menus unlocks audio too, so UI sounds work and songs can be prepared early
    const unlock = () => {
      void this.audio.unlock().then((ok) => {
        if (!ok) return;
        removeEventListener('pointerdown', unlock, true);
        removeEventListener('keydown', unlock, true);
        if (this.preloadWanted && !this.preloadBusy) this.preloadChart(this.preloadWanted);
      });
    };
    addEventListener('pointerdown', unlock, true);
    addEventListener('keydown', unlock, true);
    const ro = () => this.resize();
    window.addEventListener('resize', ro);
    window.visualViewport?.addEventListener('resize', ro);
    this.resize();
    ui.bind(this);
    ui.showMenu(this.menuModel());
    requestAnimationFrame(this.frame);
  }

  // ------------------------------------------------------------------ setup

  /**
   * The user's Settings choice always wins; 'auto' asks the GL module's
   * detectQuality() (capability probe + GPU micro-benchmark, cached per UA)
   * when it is registered, else a cores/memory heuristic.
   */
  private resolveQuality(): Quality {
    if (this.settings.quality !== 'auto') return this.settings.quality;
    if (qualityDetector) {
      try { return qualityDetector(); } catch { /* fall through */ }
    }
    const nav = navigator as Navigator & { deviceMemory?: number };
    const cores = nav.hardwareConcurrency ?? 4;
    const mem = nav.deviceMemory ?? 4;
    return cores <= 4 || mem <= 2 ? 'low' : 'med';
  }

  /**
   * Tiering: low = Canvas 2D, med/high/ultra = WebGL2 (Canvas 2D when WebGL2 is
   * missing; the GL renderer itself switches to Canvas 2D on context loss).
   * A tier change from Settings re-creates the renderer when it crosses the
   * low/GL line (on a fresh canvas: a canvas keeps its first context type).
   * The automatic frame-time governor only calls setQuality('low') on the live
   * renderer, which keeps WebGL2 in its cheap mode instead of swapping mid-run.
   */
  setQuality(q: Quality, rebuild = false): void {
    if (q === this.quality && !rebuild) return;
    this.quality = q;
    const wantGl = q !== 'low';
    const isGl = this.renderer.kind !== 'canvas2d';
    if (rebuild && wantGl !== isGl) {
      this.renderer.dispose();
      const fresh = this.canvas.cloneNode(false) as HTMLCanvasElement;
      this.canvas.replaceWith(fresh);
      this.canvas = fresh;
      this.renderer = createRenderer(fresh, q);
    } else {
      this.renderer.setQuality(q);
    }
    this.resize();
  }

  /** What 'auto' resolves to on this device (the GL module's detectQuality(); null without it). */
  get detectedQuality(): Quality | null {
    try { return qualityDetector ? qualityDetector() : null; } catch { return null; }
  }

  get currentQuality(): Quality {
    return this.quality;
  }

  /** The active renderer's kind ('canvas2d', 'webgl2', ...). */
  get rendererKind(): string {
    return this.renderer.kind;
  }

  /** True when the active renderer draws judgement popups itself (optional `drawsJudgements` flag). */
  get rendererDrawsJudgements(): boolean {
    return (this.renderer as Renderer & JudgementCapable).drawsJudgements === true;
  }

  /** Renderer stats if the renderer exposes them (optional `stats()`). */
  rendererStats(): RenderStats | null {
    try { return this.renderer.stats?.() ?? null; } catch { return null; }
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
    this.viewSettings = null;
    saveSettings(this.settings);
    if (patch.timingGuide) this.syncGuide();
    this.applyAudioSettings();
    if (patch.quality) this.setQuality(this.resolveQuality(), true);
  }

  menuModel() {
    return {
      levels: LEVELS.map((e) => ({ id: e.id, name: e.name, progress: levelProgress(this.progress, e.id) })),
      selected: this.level.id,
    };
  }

  // ------------------------------------------------------------------ flow

  /**
   * Menu -> play. Accepts campaign ids and generated ids (`daily-YYYY-MM-DD`,
   * `endless-<seed>`, `remix-<levelId>-<seed>`). Must be called from a user
   * gesture the first time (audio unlock).
   */
  async start(levelId: string = this.level.id, mode: PlayMode = 'normal'): Promise<void> {
    const token = ++this.loadingToken;
    this.previewSong(null);
    // a replay only survives the start it was set up for
    if (this.replay && this.replay.rec.levelId !== levelId) this.replay = null;
    const kind = levelKind(levelId);
    this.mode = kind === 'endless' ? 'normal' : mode;
    this.attempts = 0;
    this.endlessOver = false;
    clearTimeout(this.playPreloadTimer);
    await this.audio.unlock();
    if (token !== this.loadingToken) return;
    if (!isResolvedCheaply(levelId)) {
      // generating a level blocks for a few hundred ms: paint the loading screen first
      this.screen = 'loading';
      this.ui.showLoading(levelName(levelId));
      await sleep(30);
      if (token !== this.loadingToken) return;
      if (needsGenerator(levelId)) await loadGenerator();
      if (token !== this.loadingToken) return;
    }
    const res = resolveLevel(levelId);
    if (token !== this.loadingToken) return;
    this.applyResolved(res);
    const chart = this.chart;
    if (!this.isReady(chart)) {
      const p = this.prepareChart(chart);
      const quick = await Promise.race([p.then(() => true), sleep(LOADING_GRACE_MS).then(() => false)]);
      if (token !== this.loadingToken) return;
      if (!quick) {
        this.screen = 'loading';
        this.ui.showLoading(this.level.name);
        await p;
      }
    } else {
      void this.audio.prepare(chart); // touch: keep it the most recent in the engine cache
    }
    if (token !== this.loadingToken) return;
    this.beginAttempt(true);
  }

  private applyResolved(r: ResolvedLevel): void {
    this.level = r.level;
    this.kind = r.kind;
    this.stream = r.stream;
    this.seed = r.seed;
    this.modifierLabel = r.modifierLabel;
    this.chart = audioChartFor(r.level);
    this.lastEndless = null;
  }

  private beginAttempt(fresh: boolean): void {
    let from = 0;
    const respawn = this.screen === 'dead';
    if (fresh || this.mode === 'normal' || !this.run.checkpoints.length) {
      if (this.stream) this.level = this.stream.level;
      this.run = new Run(this.level, { practice: this.mode === 'practice' });
    } else {
      from = this.run.restoreCheckpoint() ?? 0;
    }
    this.attempts++;
    this.runSerial++;
    this.inputLog.reset();
    this.tracker.reset();
    if (this.replay) this.replay.feeder.reset();
    this.setupGhost(from === 0);
    this.deathAt = null;
    this.retryQueued = false;
    this.completeAt = null;
    this.endlessOver = false;
    this.droppedPress = false;
    this.camera.reset();
    this.renderEvents = [];
    this.syncGuide();
    this.screen = 'play';
    this.bot?.reset(this.quantizedRun());
    // lead-in: practice resumes 2 beats early so the player hears the groove
    const lead = from > 0 ? (2 * 60) / this.level.song.bpm : 0;
    this.layerHype = this.layerOd = -1;
    this.syncLayers(0.01);
    void this.audio.play(this.chart, from - lead);
    if (respawn) this.playSfx({ name: 'respawn', gain: 0.45 });
    this.ui.showPlay({ practice: this.mode === 'practice', attempt: this.attempts, levelName: this.level.name, tag: this.hudTag(), endless: this.kind === 'endless', replay: !!this.replay });
    if (fresh && this.attempts === 1) this.schedulePlayPreload();
  }

  /** Resolve the timing-guide setting for this run and point the guide at the live level. */
  private syncGuide(): void {
    const g = this.settings.timingGuide;
    this.guideOn = g === 'on' || (g === 'auto' && (this.mode === 'practice' || this.level.id === LEVELS[0].id));
    // the reference path costs one cue-bot pass (~25 ms): only when rings can show
    const usePath = this.kind !== 'endless' && (this.guideOn || this.level.cues.some((c) => !c.secret && !isLearned(verbOf(c.action))));
    if (this.guideLevel !== this.level || usePath !== this.guidePath) {
      this.guideLevel = this.level;
      this.guidePath = usePath;
      this.guide.setLevel(this.level, usePath);
    }
  }

  /** The onboarding / new-verb prompt for this frame (HUD), or null. */
  get coach(): Coach | null {
    return this.screen === 'play' ? this.guide.coach : null;
  }

  /** HUD badge for generated modes ('' for campaign levels). */
  hudTag(): string {
    if (this.replay) return 'REPLAY';
    if (this.kind === 'daily') return this.modifierLabel || 'DAILY';
    if (this.kind === 'remix') return 'REMIX';
    if (this.kind === 'endless') return `STAGE ${this.endlessStage}`;
    return '';
  }

  /** Endless difficulty stage (1-based chunk index at the player's beat). */
  get endlessStage(): number {
    return Math.max(1, Math.floor(Math.max(0, this.run.state.beat) / CHUNK_BEATS) + 1);
  }

  retry(): void {
    if (this.screen === 'menu' || this.screen === 'loading') return;
    this.audio.stop(0.02);
    this.beginAttempt(this.mode === 'normal');
  }

  pause(): void {
    if (this.screen !== 'play') return;
    this.audio.pause();
    this.duckMusic('pause');
    this.screen = 'paused';
    this.ui.showPause();
  }

  resume(): void {
    if (this.screen !== 'paused') return;
    this.screen = 'play';
    this.duckMusic('clear');
    // count-in: restart the music on the beat 3 to 4 beats before the pause point (UI shows 3-2-1)
    const b = this.run.state.beat;
    const lead = ((b - (Math.floor(b + 1e-6) - 3)) * 60) / this.level.song.bpm;
    this.droppedPress = false;
    void this.audio.play(this.chart, this.run.state.t - lead);
    this.ui.showPlay({ practice: this.mode === 'practice', attempt: this.attempts, levelName: this.level.name, tag: this.hudTag(), endless: this.kind === 'endless', replay: !!this.replay });
  }

  toMenu(): void {
    this.loadingToken++;
    this.replay = null;
    this.ghost = null;
    this.replayEndAt = 0;
    this.duckMusic('clear');
    clearTimeout(this.playPreloadTimer);
    this.audio.stop(0.1);
    this.screen = 'menu';
    this.endlessOver = false;
    this.ui.showMenu(this.menuModel());
    for (const h of this.menuHooks) h();
  }

  /** Called after every toMenu() (the level editor reopens itself after a playtest). */
  readonly menuHooks = new Set<() => void>();

  /**
   * Start a level in practice from a beat (the level editor's playtest from the
   * playhead). The run is fast-forwarded quietly with `inputs` (default: the cue
   * bot) to the last checkpoint at or before `fromBeat` and resumes there with
   * the 2-beat lead-in; with no checkpoint reached it starts from the top.
   */
  async startAt(levelId: string, fromBeat: number, inputs?: Array<{ down: boolean; t: number }>): Promise<void> {
    await this.start(levelId, 'practice');
    if (this.screen !== 'play' || fromBeat <= 0) return;
    const run = new Run(this.level, { practice: true });
    for (const e of inputs ?? cueInputs(this.level)) run.input(e.down, e.t);
    const end = timeAtBeat(this.level.timeline, Math.min(fromBeat, this.level.endBeat) + 0.05);
    while (run.state.status === 'running' && run.state.t < end) run.stepOnce();
    run.drainEvents();
    if (!run.checkpoints.length) return;
    this.audio.stop(0.02);
    this.run = run;
    this.attempts = 0;
    this.beginAttempt(false);
  }

  setBot(name: 'cue' | null | RuntimeBot): void {
    this.bot = name === null ? null : name === 'cue' ? cueBot(this.level) : name;
    this.bot?.reset(this.quantizedRun());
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
    if (this.replay) return; // a replay plays itself (Esc / pause / menu still work)
    if (this.screen === 'play') {
      const t = quantizeInputT(this.audio.songTimeAt(perfMs));
      const st = this.run.state.t;
      // count-in after a resume/respawn: the song is behind the sim. A press long before the
      // frozen sim time cannot hit anything; drop it (and its release) instead of jumping at GO.
      if (down && t < st - JUDGE_WINDOWS.ok / 1000 && this.audio.songTime() < st) {
        this.droppedPress = true;
        this.playSfx({ name: 'jump', gain: PRESS_GAIN }); // every press is heard, even this one
        return;
      }
      if (!down && this.droppedPress) {
        this.droppedPress = false;
        return;
      }
      this.droppedPress = false;
      this.run.input(down, t);
      // judge now, not on the next frame: step the sim just past the input so its
      // judgement SFX/haptics fire from this event handler
      // (an input stamped slightly behind the sim is applied on this step, not next frame)
      this.stepTo(Math.max(t, st) + DT);
    } else if (this.screen === 'dead' && down && !this.endlessOver && this.deathAt !== null) {
      // a press during the death flash retries; one that comes very early is buffered, not lost
      if ((performance.now() - this.deathAt) / 1000 >= DEATH_TAP_RETRY) this.retry();
      else this.retryQueued = true;
      // the retry press counts as held: the player may be holding already
    } else if (this.screen === 'paused' && down) {
      this.resume();
    }
  }

  // ------------------------------------------------------------------ frame

  /** Bot inputs, endless growth, sim step to song time t, events. */
  private stepTo(t: number): void {
    if (this.stream) this.growEndless();
    if (this.bot && !this.replay) this.bot.update(this.quantizedRun(), t);
    if (this.replay) this.replay.feeder.advance(this.run, t);
    else this.run.advanceTo(t);
    const g = this.ghost;
    if (g) {
      g.feeder.advance(g.run, t);
      g.run.drainEvents();
    }
    const ev = this.run.drainEvents();
    if (!ev.length) return;
    this.inputLog.note(ev);
    this.tracker.note(ev, this.run.state.score);
    if (g) for (const e of ev) if (e.type === 'section' && e.index > 0) this.ui.onRaceDelta?.(this.run.state.score - g.run.state.score, g.label, g.run.state.status !== 'dead');
    for (const e of ev) this.renderEvents.push(e);
    if (this.renderEvents.length > 600) this.renderEvents.splice(0, this.renderEvents.length - 600);
    this.onSimEvents(ev);
  }

  /** Endless: append chunks ahead of the player and move the live run onto the longer level. */
  private growEndless(): void {
    const s = this.stream!;
    if (!s.ensure(this.run.state.beat)) return;
    this.level = s.level;
    // practice checkpoints and the replay log do not survive a migration (endless is normal mode only)
    this.run = migrateRun(this.run, this.level, { practice: false });
    this.syncGuide();
    if (this.bot?.levelChanged) this.bot.levelChanged(this.level, this.run);
    else this.bot?.reset(this.run);
  }

  private frame = (now: number) => {
    requestAnimationFrame(this.frame);
    const dt = Math.min(0.1, Math.max(0, (now - this.lastFrame) / 1000));
    this.lastFrame = now;
    this.trackPerf(dt);
    this.input.pollGamepads();
    let songTime = this.audio.songTime();
    this.frameSongTime = songTime;
    if (this.screen === 'play') {
      this.stepTo(songTime);
      if (this.screen === 'play') this.syncLayers();
    } else {
      if (this.screen === 'dead' && !this.endlessOver && this.deathAt !== null) {
        const since = (now - this.deathAt) / 1000;
        if (since >= this.deathHold || (this.retryQueued && since >= DEATH_TAP_RETRY)) this.retry();
      }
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
      settings: this.viewSettings ??= { reducedFlash: this.settings.reducedFlash, shake: this.settings.reducedMotion ? 0 : this.settings.shake, showCueMarkers: this.settings.showCueMarkers, fxIntensity: this.settings.fxIntensity },
      energy: this.energy,
      cosmetics: equippedCosmetics(LEVEL_IDS),
      reducedMotion: this.settings.reducedMotion,
      hud: this.ui.hudInsets?.() ?? null,
    });
    view.guide = this.screen === 'play' && !this.replay ? this.guide.update(this.run.state, view.beat, this.guideOn, this.input.lastDevice) : null;
    if (this.ghost && this.screen !== 'menu' && this.screen !== 'loading') view.ghost = this.ghostPose(this.ghost.run);
    if (this.replayEndAt && now >= this.replayEndAt) { this.replayEndAt = 0; this.toMenu(); }
    const events = this.renderEvents;
    this.renderEvents = [];
    if (this.screen !== 'menu' && this.screen !== 'loading') {
      this.renderer.render(view, alpha, events);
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

  // ------------------------------------------------------------------ feedback

  /** Play an SFX at the user's SFX volume (mute and volume 0 skip it). */
  playSfx(c: SfxCall): void {
    const v = this.settings.sfxVolume;
    if (this.settings.muted || v <= 0) return;
    this.audio.playSfx(c.name, { pitch: c.pitch ?? 0, gain: c.gain * v });
  }

  /** Vibrate (behind the haptics setting; no-op where unsupported). */
  haptic(name: HapticName): void {
    if (!this.settings.haptics) return;
    try {
      const nav = navigator as Navigator & { vibrate?: (p: number | number[]) => boolean };
      if (typeof nav.vibrate === 'function') nav.vibrate(HAPTICS[name]);
    } catch { /* unsupported or blocked */ }
  }

  /** Music layers follow the sim's hype/overdrive state (idempotent, called every frame). */
  private syncLayers(ramp?: number): void {
    const s = this.run.state;
    const od = s.overdriveLeft > 0;
    const tg = layerTargets(hypeLevel(s.hype), od);
    if (tg.hype !== this.layerHype) {
      this.audio.setLayer('hype', tg.hype, ramp ?? (od ? 0.2 : 0.6));
      this.layerHype = tg.hype;
    }
    if (tg.overdrive !== this.layerOd) {
      this.audio.setLayer('overdrive', tg.overdrive, ramp ?? 0.2);
      this.layerOd = tg.overdrive;
    }
  }

  private onSimEvents(events: SimEvent[]): void {
    this.ui.onEvents?.(events);
    const fx = { practice: this.mode === 'practice' };
    for (const e of events) {
      if (e.type !== 'beat' && e.type !== 'input') {
        this.eventLog.push(e);
        if (this.eventLog.length > 300) this.eventLog.splice(0, 100);
      }
      if (!this.quietFx) {
        for (const c of sfxFor(e, fx)) this.playSfx(c);
        const h = hapticFor(e);
        if (h) this.haptic(h);
      }
      switch (e.type) {
        case 'judge':
          this.lastJudge = { grade: e.grade, offsetMs: e.offsetMs, cueId: e.cueId, t: e.t, auto: e.auto };
          // onboarding: a verb counts as learned once the player performs it on a cue
          if (!e.auto && e.cueId >= 0 && e.grade !== 'miss' && e.grade !== 'off' && !this.bot && !this.quietFx) {
            const c = this.level.cues[e.cueId];
            if (c) markLearned(verbOf(c.action));
          }
          // auto jumps from holding get no popup: exactly one popup per real input / missed cue
          if (!e.auto) this.ui.onJudge(e.grade, e.offsetMs);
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

  /**
   * Death-loop help: deaths since the last new best on this level, by beat.
   * Five in the same ~8-beat stretch offer PRACTICE THIS SECTION on the flash.
   */
  private deathBeats: number[] = [];
  private deathLevel = '';

  /** The latest checkpoint object before world x (practice can start there), or null. */
  private checkpointBefore(x: number): { id: number; x: number } | null {
    let best: { id: number; x: number } | null = null;
    for (const o of this.level.objects) if (o.kind === 'checkpoint' && o.x < x - 1 && (!best || o.x > best.x)) best = { id: o.id, x: o.x };
    return best;
  }

  /** Normal mode: record this death; true when the practice chip should be offered. */
  private noteDeathLoop(newBest: boolean): boolean {
    if (this.mode !== 'normal' || this.kind === 'endless' || this.bot) return false;
    if (this.deathLevel !== this.level.id || newBest) { this.deathLevel = this.level.id; this.deathBeats = []; }
    const b = this.run.state.beat;
    this.deathBeats.push(b);
    if (this.deathBeats.length > 40) this.deathBeats.shift();
    const near = this.deathBeats.filter((d) => Math.abs(d - b) <= 4).length;
    return near >= 5 && this.checkpointBefore(this.run.state.x) !== null;
  }

  /**
   * One tap from the death flash: practice mode from the latest checkpoint
   * before where the run just ended (normal mode still restarts from 0).
   * The practice run is fast-forwarded there quietly with the cue bot.
   */
  practiceSection(): void {
    if (this.screen !== 'dead' || this.kind === 'endless') return;
    const cp = this.checkpointBefore(this.run.state.x);
    this.deathBeats = [];
    this.mode = 'practice';
    this.audio.stop(0.02);
    const run = new Run(this.level, { practice: true });
    if (cp) {
      for (const e of cueInputs(this.level)) run.input(e.down, e.t);
      const end = timeAtBeat(this.level.timeline, this.level.endBeat);
      while (run.state.status === 'running' && run.state.t < end && !run.checkpoints.some((c) => c.objId === cp.id)) run.stepOnce();
      run.drainEvents();
    }
    this.run = run;
    this.beginAttempt(!run.checkpoints.length);
  }

  /** The death flash offers a choice (practice chip): keep it up long enough to tap. */
  holdDeathFlash(): void {
    if (this.screen === 'dead') this.deathHold = DEATH_CHIP_RETRY;
  }

  /** Results of the live run (endless: progress is not a fraction of anything, so 0). */
  private runResults(): RunResults {
    const r = this.run.results();
    return this.kind === 'endless' ? { ...r, progress: 0 } : r;
  }

  private onDeath(): void {
    if (this.replay) {
      this.screen = 'dead';
      this.audio.stop(0.12);
      this.duckMusic('death');
      this.replayEndAt = performance.now() + 1400;
      this.ui.showDeath({ progress: this.run.state.x / this.level.endX, attempt: this.attempts, best: 0, newBest: false, practice: false, replay: true });
      return;
    }
    this.screen = 'dead';
    this.duckMusic('death');
    this.deathAt = performance.now();
    this.retryQueued = false;
    this.deathHold = DEATH_AUTO_RETRY;
    this.audio.stop(0.12);
    const r = this.runResults();
    const ids = LEVELS.map((e) => e.id);
    if (this.kind === 'endless') {
      const before = { ...getProfile().endless };
      const beats = Math.max(0, Math.floor(this.run.state.beat));
      const flags = recordRun(this.progress, r, ids, { beats });
      this.finishAttempt(r, flags.newBestScore || flags.newBestProgress, null);
      flags.meta = this.lastMeta ?? undefined;
      const after = getProfile().endless;
      const s = this.run.state;
      this.endlessOver = true;
      this.lastEndless = {
        seed: this.seed ?? 0, score: r.score, beats, distance: Math.max(0, Math.floor(s.x)), stage: this.endlessStage,
        bestScore: after.bestScore, bestBeats: after.bestBeats, newBest: r.score > before.bestScore || beats > before.bestBeats,
        counts: { ...r.counts }, maxCombo: r.maxCombo, flags,
      };
      if (this.ui.showEndlessOver) this.ui.showEndlessOver(this.lastEndless);
      else this.ui.showDeath({ progress: 0, attempt: this.attempts, best: 0, newBest: false, practice: false, flags });
      return;
    }
    const before = levelProgress(this.progress, this.level.id);
    const custom = this.kind === 'custom';
    const flags = custom ? unrecorded(before) : recordRun(this.progress, r, ids);
    if (!custom) this.finishAttempt(r, flags.newBestProgress || flags.newBestScore, before);
    flags.meta = this.lastMeta ?? undefined;
    const practiceChip = this.noteDeathLoop(flags.newBestProgress);
    if (practiceChip) this.deathHold = DEATH_CHIP_RETRY;
    this.ui.showDeath({ progress: r.progress, attempt: this.attempts, best: levelProgress(this.progress, this.level.id).bestProgress, newBest: flags.newBestProgress, practice: this.mode === 'practice', flags, practiceChip });
  }

  private onComplete(r: RunResults): void {
    this.screen = 'complete';
    this.completeAt = performance.now();
    this.lastResults = r;
    if (this.replay) {
      // a replay never records anything: show its results in the REPLAY state
      const prev = levelProgress(this.progress, this.level.id);
      this.ui.showResults(r, prev, { newBestScore: false, newBestProgress: false, newRank: false, prev, replay: true });
      return;
    }
    const before = levelProgress(this.progress, this.level.id);
    const custom = this.kind === 'custom';
    const flags = custom ? unrecorded(before) : recordRun(this.progress, r, LEVELS.map((e) => e.id));
    if (!custom) this.finishAttempt(r, flags.newBestProgress || flags.newBestScore, before);
    flags.meta = this.lastMeta ?? undefined;
    this.ui.showResults(r, levelProgress(this.progress, this.level.id), flags);
    // the results screen offers NEXT: get its song ready
    const next = this.nextLevelId();
    if (next) this.preload(next, 0);
  }

  // ------------------------------------------------------------------ ghosts / replays / meta

  /** Bots queue inputs through this view of the run, so their times sit on the replay grid too. */
  private quantizedRun(): Run {
    if (this.botRun !== this.run || !this.botProxy) {
      const run = this.run;
      const input = (down: boolean, t: number) => run.input(down, quantizeInputT(t));
      this.botRun = run;
      this.botProxy = new Proxy(run, { get: (o, k) => (k === 'input' ? input : Reflect.get(o, k)) });
    }
    return this.botProxy;
  }

  /** Pick and start the ghost for this attempt (normal mode from the start, setting on, not a replay). */
  private setupGhost(fromStart: boolean): void {
    this.ghost = null;
    if (!fromStart || this.replay || this.mode !== 'normal' || this.kind === 'endless') return;
    const hash = levelHash(this.level);
    const ch = this.challenge;
    let rec: GhostRecord | null = null;
    let label = '';
    if (ch && ch.levelId === this.level.id && ch.inputs && (!ch.hash || ch.hash === hash)) {
      rec = { levelId: ch.levelId, hash, inputs: ch.inputs, score: ch.score, progress: 1, completed: true, rank: null, accuracy: 0, maxCombo: 0, counts: { perfect: 0, great: 0, ok: 0, miss: 0, off: 0 }, shards: 0, meanOffsetMs: 0, date: Date.now() };
      label = 'RIVAL';
    } else if (this.settings.ghost !== 'off') {
      invalidateGhosts(this.level.id, hash);
      rec = this.settings.ghost === 'last' ? lastGhost(this.level.id, hash) : bestGhost(this.level.id, hash);
      label = this.settings.ghost === 'last' ? 'LAST' : 'BEST';
    }
    if (!rec) return;
    let edges: LoggedEdge[];
    try { edges = decodeInputs(rec.inputs); } catch { return; }
    this.ghost = { rec, label, run: new Run(this.level, { record: false }), feeder: new ReplayFeeder(edges) };
  }

  private ghostPose(r: Run): NonNullable<ViewState['ghost']> {
    const s = r.state;
    const p: PlayerState = s.player;
    const g = this.ghostView;
    g.x = s.x;
    g.y = p.y;
    g.mode = p.mode;
    g.gravity = p.gravity;
    g.mini = p.mini;
    g.alive = s.status !== 'dead';
    g.rot = p.mode === 'runner' ? (p.grounded ? 0 : -p.gravity * Math.PI * p.airTime)
      : p.mode === 'zig' ? (p.holding === (p.gravity === 1) ? -Math.PI / 4 : Math.PI / 4) : 0;
    return g;
  }

  /** After recordRun(): store the ghost, record missions/quests/titles, note the session. */
  private finishAttempt(r: RunResults, newBest: boolean, before: LevelProgress | null): void {
    const g = this.ghost;
    if (!r.practice && this.kind !== 'endless' && this.inputLog.edges.length) {
      storeGhost({
        levelId: r.levelId, hash: levelHash(this.level), inputs: encodeInputs(this.inputLog.edges), score: r.score, progress: r.progress,
        completed: r.completed, rank: r.rank, accuracy: r.accuracy, maxCombo: r.maxCombo, counts: { ...r.counts }, shards: r.shards,
        meanOffsetMs: r.meanOffsetMs, date: Date.now(),
      });
    }
    this.lastMeta = recordMeta(r, {
      level: this.level, kind: this.kind, tracker: this.tracker, ghostScore: g && g.label !== 'RIVAL' ? g.rec.score : null,
      ghostCompleted: !!g?.rec.completed, newBest, endlessStage: this.kind === 'endless' ? this.endlessStage : 0, levelIds: LEVEL_IDS,
    });
    if (before) session.note(r.levelId, r, before);
  }

  /** WATCH REPLAY: play the stored best run of a level, driven by its input log. */
  async watchReplay(levelId: string): Promise<boolean> {
    if (needsGenerator(levelId)) await loadGenerator();
    const lv = resolveLevel(levelId).level;
    const rec = bestGhost(levelId, levelHash(lv));
    if (!rec) return false;
    let edges: LoggedEdge[];
    try { edges = decodeInputs(rec.inputs); } catch { return false; }
    this.bot = null;
    this.replay = { rec, feeder: new ReplayFeeder(edges) };
    await this.start(levelId, 'normal');
    return true;
  }

  private previewTimer = 0;
  private previewing = false;

  /**
   * Level select: play the focused card's song (setting `songPreview`, only
   * after the first gesture unlocked audio, through the audio API's preview
   * call when it has one). null stops the preview.
   */
  previewSong(target: string | null, delayMs = 450): void {
    clearTimeout(this.previewTimer);
    const a = this.audio as unknown as Record<string, unknown>;
    const stop = () => {
      if (!this.previewing) return;
      this.previewing = false;
      try { if (typeof a.stopPreview === 'function') (a.stopPreview as () => void).call(this.audio); } catch { /* optional */ }
    };
    if (!target || !this.settings.songPreview || this.settings.muted || this.screen !== 'menu') { stop(); return; }
    const ctx = this.audio.ctx;
    if (!ctx || ctx.state !== 'running' || typeof a.previewSong !== 'function') return;
    this.previewTimer = window.setTimeout(() => {
      if (this.screen !== 'menu') return;
      const id = target === 'daily' ? dailyId() : target === 'endless' ? 'endless-0' : target;
      const chart = chartForId(id);
      if (!chart) return;
      try {
        // accepts a chart (preferred) or a song id
        const r = (a.previewSong as (c: SongChart | string) => unknown).call(this.audio, chart);
        this.previewing = true;
        void r;
      } catch { /* optional */ }
    }, delayMs);
  }

  /** True when the audio engine can switch jump/land SFX packs (`setSfxPack`). */
  sfxPacksSupported(): boolean {
    return typeof (this.audio as unknown as { setSfxPack?: unknown }).setSfxPack === 'function';
  }

  /** Apply the equipped SFX pack (jump/land sounds: classic, chip, clap). */
  applyCosmeticAudio(pack: string = equippedCosmetics(LEVEL_IDS).sfx ?? 'classic'): void {
    const a = this.audio as unknown as { setSfxPack?: (id: string) => void };
    try { a.setSfxPack?.(pack); } catch { /* optional */ }
  }

  /** Music duck/low-pass on death and pause, through the audio API when it has one. */
  duckMusic(kind: 'death' | 'pause' | 'clear'): void {
    const a = this.audio as unknown as Record<string, unknown>;
    try {
      if (typeof a.duck === 'function') (a.duck as (k: string) => void).call(this.audio, kind);
      else if (typeof a.setDuck === 'function') (a.setDuck as (on: boolean) => void).call(this.audio, kind !== 'clear');
    } catch { /* optional API */ }
  }

  /** Apply the last run's mean timing offset to the calibration setting. */
  calibrateFromLastRun(): number {
    const r = this.lastResults ?? this.run.results();
    const next = Math.max(-250, Math.min(250, Math.round(this.settings.audioOffsetMs + r.meanOffsetMs)));
    this.updateSettings({ audioOffsetMs: next });
    return next;
  }

  // ------------------------------------------------------------------ background preparation

  /** The campaign level after the current one, if any. */
  nextLevelId(): string | null {
    const i = LEVELS.findIndex((l) => l.id === this.level.id);
    return i >= 0 && i + 1 < LEVELS.length ? LEVELS[i + 1].id : null;
  }

  private isReady(chart: SongChart): boolean {
    return this.ready.has(chart.id) && this.audio.isPrepared(chart.id);
  }

  private prepareChart(chart: SongChart): Promise<void> {
    const pending = this.preparing.get(chart.id);
    if (pending && this.audio.isPrepared(chart.id)) return pending;
    const p = this.audio.prepare(chart).then(
      () => { if (this.audio.ctx) this.ready.add(chart.id); },
      () => { /* no audio: the silent clock stands in */ },
    ).finally(() => this.preparing.delete(chart.id));
    this.preparing.set(chart.id, p);
    return p;
  }

  /**
   * Render the song for a level (or 'daily' / 'endless') in the background so
   * starting it is instant. One render at a time; the latest wish wins. Needs
   * an unlocked AudioContext (the first gesture); until then it is remembered.
   */
  preload(target: string, delayMs = 350): void {
    clearTimeout(this.preloadTimer);
    const go = () => {
      const id = target === 'daily' ? dailyId() : target === 'endless' ? 'endless-0' : target;
      const chart = chartForId(id);
      if (!chart) {
        // a daily the menu has not generated yet: generate when idle, then prepare its song
        if (levelKind(id) === 'daily') this.preloadTimer = window.setTimeout(() => { void loadGenerator().then(() => { generatedEntry(id); this.preload(id, 0); }).catch(() => { /* offline: generated on start */ }); }, 600);
        return;
      }
      this.preloadChart(chart);
    };
    if (delayMs <= 0) go();
    else this.preloadTimer = window.setTimeout(go, delayMs);
  }

  private preloadChart(chart: SongChart): void {
    if (this.isReady(chart) || this.preparing.has(chart.id)) return;
    const ctx = this.audio.ctx;
    if (!ctx || ctx.state !== 'running' || this.preloadBusy) {
      this.preloadWanted = chart;
      return;
    }
    this.preloadBusy = true;
    this.preloadWanted = null;
    void this.prepareChart(chart).finally(() => {
      this.preloadBusy = false;
      const w = this.preloadWanted;
      if (w && w.id !== chart.id) this.preloadChart(w);
    });
  }

  /** While playing level N, prepare level N+1 once the run has settled (not on weak devices). */
  private schedulePlayPreload(): void {
    clearTimeout(this.playPreloadTimer);
    const next = this.kind === 'campaign' ? this.nextLevelId() : null;
    const nav = navigator as Navigator & { deviceMemory?: number };
    if (!next || (nav.deviceMemory ?? 4) <= 2) return;
    this.playPreloadTimer = window.setTimeout(() => {
      if (this.screen === 'play' || this.screen === 'dead' || this.screen === 'paused') this.preload(next, 0);
    }, 6000);
  }

  /** The chart id a level id plays (tests, debug); null when it is not resolvable cheaply. */
  chartIdFor(id: string): string | null {
    return chartForId(id)?.id ?? null;
  }

  /** Charts prepared and ready to play instantly (tests, debug). */
  readyCharts(): string[] {
    return [...this.ready].filter((id) => this.audio.isPrepared(id));
  }

  // ------------------------------------------------------------------ harness helpers

  /**
   * Debug/test: jump the live run forward to song time t. The sim fast-forwards
   * (with the active bot feeding inputs; endless keeps growing) and the music
   * restarts at t. SFX and haptics stay quiet while skipping.
   */
  debugSeek(t: number): void {
    if (this.screen !== 'play' || t <= this.run.state.t) return;
    this.quietFx = true;
    try {
      // 8 s slices so endless can grow in between; stop when a slice makes no progress
      for (let guard = 0; guard < 10000 && this.screen === 'play' && this.run.state.status === 'running'; guard++) {
        const before = this.run.state.step;
        this.stepTo(Math.min(t, this.run.state.t + 8));
        if (this.run.state.step === before) break;
      }
    } finally {
      this.quietFx = false;
    }
    this.syncLayers(0.01);
    if (this.screen === 'play') void this.audio.play(this.chart, this.run.state.t);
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
