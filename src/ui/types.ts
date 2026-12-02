/**
 * UI contract between the game shell (src/app) and the DOM UI (src/ui).
 * The UI agent may restyle/rebuild everything behind this interface.
 */
import type { Grade, RunResults } from '../sim/events';
import type { ViewState } from '../render/types';
import type { LevelProgress } from '../app/progress';
import type { Game } from '../app/game';

export interface MenuModel {
  levels: Array<{ id: string; name: string; progress: LevelProgress }>;
  selected: string;
}

export interface GameUI {
  /** Wire buttons to game actions (called once). */
  bind(game: Game): void;
  showMenu(m: MenuModel): void;
  showLoading(levelName: string): void;
  showPlay(o: { practice: boolean; attempt: number; levelName: string }): void;
  showPause(): void;
  showDeath(o: { progress: number; attempt: number; best: number; newBest: boolean; practice: boolean }): void;
  showResults(r: RunResults, best: LevelProgress, flags: { newBestScore: boolean; newBestProgress: boolean; newRank: boolean }): void;
  /** Per-frame HUD update (keep it cheap: diff before touching the DOM). */
  updateHud(view: ViewState, game: Game): void;
  onJudge(grade: Grade, offsetMs: number): void;
}
