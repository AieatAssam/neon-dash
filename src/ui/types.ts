/**
 * UI contract between the game shell (src/app) and the DOM UI (src/ui).
 * The UI agent may restyle/rebuild everything behind this interface.
 */
import type { Grade, RunResults, SimEvent } from '../sim/events';
import type { ViewState } from '../render/types';
import type { HudInsets } from '../render/camera';
import type { LevelProgress, RecordFlags } from '../app/progress';
import type { EndlessSummary, Game } from '../app/game';

export interface MenuModel {
  levels: Array<{ id: string; name: string; progress: LevelProgress }>;
  selected: string;
}

export interface DeathInfo {
  progress: number;
  attempt: number;
  best: number;
  newBest: boolean;
  practice: boolean;
  /** Full record flags (achievements, XP) when the game passes them. */
  flags?: RecordFlags;
  /** Death loop (5 deaths in one stretch, no new best): offer PRACTICE THIS SECTION (calls game.practiceSection()). */
  practiceChip?: boolean;
  /** WATCH REPLAY ended in a death (no retry; the game returns to the menu). */
  replay?: boolean;
}

/** The fields of RecordFlags the results screen needs (older callers pass only the first three). */
export type ResultFlags = Pick<RecordFlags, 'newBestScore' | 'newBestProgress' | 'newRank'> & Partial<RecordFlags> & { replay?: boolean };

export interface GameUI {
  /** Wire buttons to game actions (called once). */
  bind(game: Game): void;
  showMenu(m: MenuModel): void;
  showLoading(levelName: string): void;
  /**
   * `tag`: HUD badge for generated modes (daily modifier, REMIX, endless STAGE n);
   * `endless`: the HUD shows distance and stage instead of % progress.
   */
  showPlay(o: { practice: boolean; attempt: number; levelName: string; tag?: string; endless?: boolean; replay?: boolean }): void;
  showPause(): void;
  showDeath(o: DeathInfo): void;
  showResults(r: RunResults, best: LevelProgress, flags: ResultFlags): void;
  /** Optional: endless game over (death ends an endless run; no "complete"). Falls back to showDeath. */
  showEndlessOver?(o: EndlessSummary): void;
  /** Per-frame HUD update (keep it cheap: diff before touching the DOM). */
  updateHud(view: ViewState, game: Game): void;
  onJudge(grade: Grade, offsetMs: number): void;
  /** Optional: where the HUD covers the playfield (CSS px, cached; the camera frames the lane around it). */
  hudInsets?(): HudInsets | null;
  /** Optional: every batch of sim events (stats, checkpoint flashes, toasts). */
  onEvents?(events: readonly SimEvent[]): void;
  /**
   * Optional: ghost race split at a section boundary. delta = live score - ghost score,
   * label = BEST | LAST | RIVAL, ghostAlive = the ghost is still running.
   */
  onRaceDelta?(delta: number, label: string, ghostAlive: boolean): void;
}
