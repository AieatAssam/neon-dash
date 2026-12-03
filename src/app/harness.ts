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
import { dailyId, endlessId, randomSeed, resolveLevel } from './levels';
import { bestGhost, lastGhost, resetGhostCache } from './ghosts';
import { decodeInputs, levelHash, playLog } from './replay';
import { missionsFor } from './missions';
import { nextGoal, todaysQuests } from './meta';
import { questsForDay } from './quests';
import { decodeChallenge, drawResultCard, encodeChallenge, type CardData, type Challenge } from './share';
import { getSave, resetSaveCache } from './progress';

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
  // ---- wave 2 (meta / ghosts / share)
  /** The ghost pose passed to the renderer this frame (null when no ghost races). */
  ghost(): { label: string; x: number; y: number; alive: boolean; score: number; status: string } | null;
  /** Stored best ghost summary for a level (hash-checked), or null. */
  bestGhost(levelId: string): { score: number; progress: number; completed: boolean; counts: Record<string, number>; maxCombo: number; edges: number; chars: number } | null;
  lastGhost(levelId: string): { score: number; progress: number } | null;
  /** Replay the stored best log headlessly and compare with the stored result. */
  verifyReplay(levelId: string): { ok: boolean; stored: unknown; replayed: unknown } | null;
  /** Start WATCH REPLAY of the best run. */
  watchReplay(levelId: string): Promise<boolean>;
  missions(levelId: string): Array<{ label: string; kind: string; value?: number; done: boolean }>;
  lastMeta(): unknown;
  quests(day?: string): { today: unknown; forDay: string[] | null };
  nextGoal(levelId?: string): string | null;
  profile(): unknown;
  /** Draw the share card for the last results; returns a PNG data URL. */
  shareCard(): string;
  encodeChallenge(c: Challenge): string;
  decodeChallenge(s: string): Challenge | null;
  challenge(): Challenge | null;
  /** Drop cached save/ghost state so the next access reloads from storage (tests). */
  reloadSave(): void;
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
    ghost: () => {
      const g = game.ghost;
      if (!g) return null;
      const st = g.run.state;
      return { label: g.label, x: st.x, y: st.player.y, alive: st.status !== 'dead', score: st.score, status: st.status };
    },
    bestGhost: (id) => {
      const L = resolveLevel(id).level;
      const r = bestGhost(id, levelHash(L));
      return r ? { score: r.score, progress: r.progress, completed: r.completed, counts: { ...r.counts }, maxCombo: r.maxCombo, edges: decodeInputs(r.inputs).length, chars: r.inputs.length } : null;
    },
    lastGhost: (id) => {
      const r = lastGhost(id, levelHash(resolveLevel(id).level));
      return r ? { score: r.score, progress: r.progress } : null;
    },
    verifyReplay: (id) => {
      const L = resolveLevel(id).level;
      const r = bestGhost(id, levelHash(L));
      if (!r) return null;
      const run = playLog(L, decodeInputs(r.inputs));
      const res = run.results();
      const stored = { score: r.score, completed: r.completed, counts: r.counts, maxCombo: r.maxCombo, shards: r.shards, meanOffsetMs: r.meanOffsetMs, progress: r.progress };
      const replayed = { score: res.score, completed: res.completed, counts: res.counts, maxCombo: res.maxCombo, shards: res.shards, meanOffsetMs: res.meanOffsetMs, progress: res.progress };
      return { ok: JSON.stringify(stored) === JSON.stringify(replayed), stored, replayed };
    },
    watchReplay: (id) => game.watchReplay(id),
    missions: (id) => {
      const L = resolveLevel(id).level;
      const mask = getSave().profile.missions[id] ?? 0;
      return missionsFor(id, L).map((m) => ({ label: m.label, kind: m.kind, value: m.value, done: !!(mask & (1 << m.index)) }));
    },
    lastMeta: () => game.lastMeta,
    quests: (day) => ({ today: todaysQuests(), forDay: day ? questsForDay(day, true) : null }),
    nextGoal: (id) => nextGoal(LEVELS.map((l) => l.id), id ? { levelId: id, results: game.lastResults } : undefined)?.text ?? null,
    profile: () => JSON.parse(JSON.stringify(getSave().profile)),
    shareCard: () => {
      const r = game.lastResults ?? game.run.results();
      const d: CardData = { level: game.level.name, rank: r.rank, score: r.score, accuracy: r.accuracy, maxCombo: r.maxCombo, shards: r.shards, title: 'ROOKIE', date: new Date().toISOString().slice(0, 10), completed: r.completed, progress: r.progress };
      return drawResultCard(d).toDataURL('image/png');
    },
    encodeChallenge: (c) => encodeChallenge(c),
    decodeChallenge: (s) => decodeChallenge(s),
    challenge: () => game.challenge,
    reloadSave: () => { resetSaveCache(); resetGhostCache(); game.progress = getSave().levels; },
  };
  (window as unknown as { __neon: NeonHarness }).__neon = h;
  return h;
}
