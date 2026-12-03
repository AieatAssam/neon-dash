import { GRADE_WEIGHT, JUDGE_WINDOWS, MULTIPLIER_STEPS, RANKS } from './constants';
import type { Grade, Rank } from './events';

/** Grade for an absolute timing error. Returns null when outside every window. */
export function gradeForOffset(offsetMs: number): Exclude<Grade, 'miss' | 'off'> | null {
  const a = Math.abs(offsetMs);
  if (a <= JUDGE_WINDOWS.perfect) return 'perfect';
  if (a <= JUDGE_WINDOWS.great) return 'great';
  if (a <= JUDGE_WINDOWS.ok) return 'ok';
  return null;
}

export function multiplierForCombo(combo: number): number {
  let m = 1;
  for (const s of MULTIPLIER_STEPS) if (combo >= s) m++;
  return m;
}

export function accuracyOf(counts: Record<Grade, number>): number {
  const n = counts.perfect + counts.great + counts.ok + counts.miss;
  if (n === 0) return 1;
  return (counts.perfect * GRADE_WEIGHT.perfect + counts.great * GRADE_WEIGHT.great + counts.ok * GRADE_WEIGHT.ok) / n;
}

export function rankFor(accuracy: number, misses: number): Rank {
  for (const r of RANKS) {
    if (r.rank === 'S+' && misses > 0) continue;
    if (accuracy >= r.min) return r.rank;
  }
  return 'C';
}
