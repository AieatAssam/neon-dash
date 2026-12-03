/**
 * window.__neon: debug/test harness used by Playwright and playtest tools.
 * Stable surface; extend, don't break.
 */
import type { Game } from './game';
import type { RuntimeBot } from './game';
import { LEVELS } from '../levels/index';
import type { SimEvent } from '../sim/events';
import { equippedCosmetics } from './progress';
import { cueInputs } from '../sim/solver';
import { dailyId, endlessId, randomSeed } from './levels';

export interface NeonHarness {
  version: 2;
  game: Game;
  levels(): string[];
  /** Start a level (normal/practice). Resolves when the run is live. */
  start(levelId?: string, mode?: 'normal' | 'practice'): Promise<void>;
  state(): HarnessState;
  press(): void;
  release(): void;
  tap(ms?: number): void;
  /** 'cue' = metronome bot that hits every cue exactly; null = off; or a custom RuntimeBot. */
  setBot(bot: 'cue' | null | RuntimeBot): void;
  retry(): void;
  pause(): void;
  resume(): void;
  menu(): void;
  events(): SimEvent[];
  /** Fast-forward the live run to song time t (bot feeds inputs while skipping). */
  seek(t: number): void;
  /** The metronome bot's input edges for the current level (song time, s). */
  cueEdges(): Array<{ down: boolean; t: number }>;
  /** Today's daily id (`daily-YYYY-MM-DD`, local date). Start it with start(id). */
  dailyId(): string;
  /** Start ENDLESS with a seed (random if omitted). */
  endless(seed?: number): Promise<void>;
}

export interface HarnessState {
  screen: string;
  levelId: string;
  mode: string;
  songTime: number;
  simTime: number;
  beat: number;
  x: number;
  y: number;
  playMode: string;
  gravity: number;
  status: string;
  deathCause: string | null;
  score: number;
  combo: number;
  counts: Record<string, number>;
  hype: number;
  overdrive: boolean;
  progress: number;
  attempts: number;
  clock: string;
  fps: number;
  quality: string;
  shards: number;
  /** Equipped cosmetics as passed to the renderer (ViewState.cosmetics). */
  cosmetics: { skin: string; trail: string; hue: number };
  /** campaign | daily | endless | remix, plus generated-mode extras. */
  kind: string;
  modifier: string;
  stage: number;
  endlessOver: boolean;
  seed: number | null;
  /** Chart id the audio engine plays and the level's end beat (endless: grows). */
  chartId: string;
  endBeat: number;
  /** Last judgement (offset in ms, negative = early). */
  lastJudge: { grade: string; offsetMs: number; cueId: number; auto: boolean } | null;
  renderer: string;
  /** Charts rendered and ready to start instantly. */
  ready: string[];
}

export function installHarness(game: Game): NeonHarness {
  const h: NeonHarness = {
    version: 2,
    game,
    levels: () => LEVELS.map((l) => l.id),
    start: async (levelId, mode) => {
      await game.start(levelId ?? LEVELS[0].id, mode ?? 'normal');
    },
    state: () => {
      const s = game.run.state;
      return {
        screen: game.screen, levelId: game.level.id, mode: game.mode, songTime: game.songTime(), simTime: s.t, beat: s.beat,
        x: s.x, y: s.player.y, playMode: s.player.mode, gravity: s.player.gravity, status: s.status, deathCause: s.deathCause,
        score: s.score, combo: s.combo, counts: { ...s.counts }, hype: s.hype, overdrive: s.overdriveLeft > 0,
        progress: Math.max(0, Math.min(1, s.x / game.level.endX)), attempts: game.attempts, clock: game.audio.clockSource,
        fps: Math.round(game.fps), quality: game.currentQuality, shards: s.shards,
        cosmetics: { ...equippedCosmetics(LEVELS.map((l) => l.id)) },
        kind: game.kind, modifier: game.modifierLabel, stage: game.kind === 'endless' ? game.endlessStage : 0, endlessOver: game.endlessOver,
        seed: game.seed, chartId: game.chart.id, endBeat: game.level.endBeat,
        lastJudge: game.lastJudge ? { grade: game.lastJudge.grade, offsetMs: game.lastJudge.offsetMs, cueId: game.lastJudge.cueId, auto: game.lastJudge.auto } : null,
        renderer: game.rendererKind, ready: game.readyCharts(),
      };
    },
    press: () => game.input.inject(true),
    release: () => game.input.inject(false),
    tap: (ms = 80) => {
      game.input.inject(true);
      setTimeout(() => game.input.inject(false), ms);
    },
    setBot: (b) => game.setBot(b),
    retry: () => game.retry(),
    pause: () => game.pause(),
    resume: () => game.resume(),
    menu: () => game.toMenu(),
    events: () => game.recentEvents(),
    seek: (t) => game.debugSeek(t),
    dailyId: () => dailyId(),
    cueEdges: () => cueInputs(game.level).map((e) => ({ down: e.down, t: e.t })),
    endless: async (seed) => { await game.start(endlessId(seed ?? randomSeed()), 'normal'); },
  };
  (window as unknown as { __neon: NeonHarness }).__neon = h;
  return h;
}
