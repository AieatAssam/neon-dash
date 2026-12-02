/**
 * UI contract between the game shell (src/app) and the DOM UI (src/ui).
 * The UI agent may restyle/rebuild everything behind this interface.
 */
import type { Grade, RunResults, SimEvent } from '../sim/events';
import type { ViewState } from '../render/types';
import type { LevelProgress, RecordFlags } from '../app/progress';
import type { Game } from '../app/game';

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
}

/** The fields of RecordFlags the results screen needs (older callers pass only the first three). */
export type ResultFlags = Pick<RecordFlags, 'newBestScore' | 'newBestProgress' | 'newRank'> & Partial<RecordFlags>;

export interface GameUI {
  /** Wire buttons to game actions (called once). */
  bind(game: Game): void;
  showMenu(m: MenuModel): void;
  showLoading(levelName: string): void;
  showPlay(o: { practice: boolean; attempt: number; levelName: string }): void;
  showPause(): void;
  showDeath(o: DeathInfo): void;
  showResults(r: RunResults, best: LevelProgress, flags: ResultFlags): void;
  /** Per-frame HUD update (keep it cheap: diff before touching the DOM). */
  updateHud(view: ViewState, game: Game): void;
  onJudge(grade: Grade, offsetMs: number): void;
  /** Optional: every batch of sim events (stats, checkpoint flashes, toasts). */
  onEvents?(events: readonly SimEvent[]): void;
}
