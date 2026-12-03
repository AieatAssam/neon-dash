/**
 * Ghost store (storage key `neon-dash:ghosts`, separate from the save so a
 * full or corrupt ghost store never touches progress).
 *
 *   { v: 1, best: Record<levelId, GhostRecord>, last: GhostRecord[] (<= 3, newest first),
 *     daily: GhostRecord | null }
 *
 * best: per campaign/remix level, a completed run beats any death, then score,
 * then progress. daily: today's best Daily Remix run (replaced on a new day).
 * last: the latest normal-mode attempt of the three most recent levels.
 * Records whose `hash` differs from the level's content hash are ignored
 * (and dropped on the next write), so changed levels never race stale ghosts.
 */
import type { Rank, RunResults } from '../sim/events';
import { loadJSON, saveJSON } from './storage';

export interface GhostRecord {
  levelId: string;
  hash: string;
  /** Encoded input log (replay.ts). */
  inputs: string;
  score: number;
  progress: number;
  completed: boolean;
  rank: Rank | null;
  accuracy: number;
  maxCombo: number;
  counts: RunResults['counts'];
  shards: number;
  meanOffsetMs: number;
  /** Section boundary scores (song time s -> score) for the HUD delta. */
  splits?: number[];
  date: number;
}

interface GhostStore { v: 1; best: Record<string, GhostRecord>; last: GhostRecord[]; daily: GhostRecord | null }

/** Biggest encoded log kept (a 2-minute level is ~1-2 kB). */
export const MAX_LOG_CHARS = 24000;
const MAX_BEST = 40;
const MAX_LAST = 3;

let store: GhostStore | null = null;

function valid(r: unknown): r is GhostRecord {
  const o = r as GhostRecord;
  return !!o && typeof o === 'object' && typeof o.levelId === 'string' && typeof o.hash === 'string' && typeof o.inputs === 'string'
    && typeof o.score === 'number' && typeof o.progress === 'number' && o.inputs.length <= MAX_LOG_CHARS && !!o.counts;
}

function load(): GhostStore {
  if (store) return store;
  const raw = loadJSON<Partial<GhostStore> | null>('ghosts', null);
  const s: GhostStore = { v: 1, best: {}, last: [], daily: null };
  if (raw && typeof raw === 'object') {
    if (raw.best && typeof raw.best === 'object') for (const [k, v] of Object.entries(raw.best)) if (valid(v)) s.best[k] = v;
    if (Array.isArray(raw.last)) s.last = raw.last.filter(valid).slice(0, MAX_LAST);
    if (valid(raw.daily)) s.daily = raw.daily;
  }
  store = s;
  return s;
}

function save(): void {
  if (store) saveJSON('ghosts', store);
}

/** Test hook: forget the cached store. */
export function resetGhostCache(): void {
  store = null;
}

export function better(a: GhostRecord, b: GhostRecord | null | undefined): boolean {
  if (!b) return true;
  if (a.completed !== b.completed) return a.completed;
  if (a.completed) return a.score > b.score;
  return a.progress > b.progress + 1e-6 || (Math.abs(a.progress - b.progress) <= 1e-6 && a.score > b.score);
}

const isDaily = (id: string) => id.startsWith('daily');

/** Store a finished normal-mode attempt. Returns true when it became the new best ghost. */
export function storeGhost(rec: GhostRecord): boolean {
  if (rec.inputs.length > MAX_LOG_CHARS || rec.levelId.startsWith('endless')) return false;
  const s = load();
  s.last = [rec, ...s.last.filter((r) => r.levelId !== rec.levelId)].slice(0, MAX_LAST);
  let isBest = false;
  if (isDaily(rec.levelId)) {
    const cur = s.daily && s.daily.levelId === rec.levelId && s.daily.hash === rec.hash ? s.daily : null;
    if (better(rec, cur)) { s.daily = rec; isBest = true; }
  } else {
    const cur = s.best[rec.levelId];
    if (better(rec, cur && cur.hash === rec.hash ? cur : null)) { s.best[rec.levelId] = rec; isBest = true; }
    const keys = Object.keys(s.best);
    if (keys.length > MAX_BEST) {
      // drop the oldest generated (remix) ghosts first
      const old = keys.filter((k) => k.startsWith('remix')).sort((a, b) => s.best[a].date - s.best[b].date);
      while (Object.keys(s.best).length > MAX_BEST && old.length) delete s.best[old.shift()!];
    }
  }
  save();
  return isBest;
}

/** The best ghost for a level whose content hash still matches. */
export function bestGhost(levelId: string, hash: string): GhostRecord | null {
  const s = load();
  const r = isDaily(levelId) ? (s.daily?.levelId === levelId ? s.daily : null) : s.best[levelId] ?? null;
  return r && r.hash === hash ? r : null;
}

export function lastGhost(levelId: string, hash: string): GhostRecord | null {
  const r = load().last.find((x) => x.levelId === levelId) ?? null;
  return r && r.hash === hash ? r : null;
}

/** Whether a best ghost exists for a level (any hash: the menu checks cheaply; hash is verified at start). */
export function hasBestGhost(levelId: string): boolean {
  const s = load();
  return isDaily(levelId) ? s.daily?.levelId === levelId : !!s.best[levelId];
}

/** Drop records for a level whose hash no longer matches (content changed). */
export function invalidateGhosts(levelId: string, hash: string): void {
  const s = load();
  let dirty = false;
  if (s.best[levelId] && s.best[levelId].hash !== hash) { delete s.best[levelId]; dirty = true; }
  const n = s.last.length;
  s.last = s.last.filter((r) => r.levelId !== levelId || r.hash === hash);
  if (s.last.length !== n) dirty = true;
  if (s.daily && s.daily.levelId === levelId && s.daily.hash !== hash) { s.daily = null; dirty = true; }
  if (dirty) save();
}

/** All stored records (stats/debug). */
export function ghostStoreSummary(): { best: number; last: number; daily: boolean } {
  const s = load();
  return { best: Object.keys(s.best).length, last: s.last.length, daily: !!s.daily };
}
