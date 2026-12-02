/**
 * window.__neon: debug/test harness used by Playwright and playtest tools.
 * Stable surface; extend, don't break.
 */
import type { Game } from './game';
import type { RuntimeBot } from './game';
import { LEVELS } from '../levels/index';
import type { SimEvent } from '../sim/events';
import { equippedCosmetics } from './progress';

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
  };
  (window as unknown as { __neon: NeonHarness }).__neon = h;
  return h;
}
