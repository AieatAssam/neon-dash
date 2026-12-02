/** Per-level progress persisted locally. */
import type { Rank, RunResults } from '../sim/events';
import { loadJSON, saveJSON } from './storage';

export interface LevelProgress {
  attempts: number;
  clears: number;
  bestScore: number;
  bestAccuracy: number;
  bestRank: Rank | null;
  /** Best distance 0..1 in normal mode. */
  bestProgress: number;
  /** Bitmask of shards ever collected (normal or practice). */
  shards: number;
  bestCombo: number;
}

const RANK_ORDER: Rank[] = ['C', 'B', 'A', 'S', 'S+'];

export function emptyProgress(): LevelProgress {
  return { attempts: 0, clears: 0, bestScore: 0, bestAccuracy: 0, bestRank: null, bestProgress: 0, shards: 0, bestCombo: 0 };
}

export function loadProgress(): Record<string, LevelProgress> {
  return loadJSON<Record<string, LevelProgress>>('progress', {});
}

export function levelProgress(all: Record<string, LevelProgress>, id: string): LevelProgress {
  return { ...emptyProgress(), ...(all[id] ?? {}) };
}

/** Merge a finished run; returns flags for "new best" UI. */
export function recordRun(all: Record<string, LevelProgress>, r: RunResults): { newBestScore: boolean; newBestProgress: boolean; newRank: boolean } {
  const p = levelProgress(all, r.levelId);
  const out = { newBestScore: false, newBestProgress: false, newRank: false };
  p.shards |= r.shards;
  if (!r.practice) {
    p.attempts++;
    if (r.progress > p.bestProgress + 1e-6) { p.bestProgress = r.progress; out.newBestProgress = true; }
    if (r.completed) {
      p.clears++;
      if (r.score > p.bestScore) { p.bestScore = r.score; out.newBestScore = true; }
      p.bestAccuracy = Math.max(p.bestAccuracy, r.accuracy);
      p.bestCombo = Math.max(p.bestCombo, r.maxCombo);
      if (r.rank && (!p.bestRank || RANK_ORDER.indexOf(r.rank) > RANK_ORDER.indexOf(p.bestRank))) { p.bestRank = r.rank; out.newRank = true; }
    }
  }
  all[r.levelId] = p;
  saveJSON('progress', all);
  return out;
}
