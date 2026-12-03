/**
 * Menu-facing level metadata, read defensively from the level registry: the
 * entry may carry `stars`/`difficulty`, `bpm`, `tagline`, `themeId`, `accent`;
 * anything missing falls back to the built level (built lazily, cached).
 */
import { LEVELS } from '../levels/index';
import { levelKind, peekCustom, peekGenerated, resolveLevel } from '../app/levels';
import type { Level } from '../sim/level';

export interface LevelInfo {
  id: string;
  index: number;
  name: string;
  /** Author of an editor-built level ('' for the campaign and generated levels). */
  author: string;
  stars: number;
  bpm: number;
  tagline: string;
  accent: string;
  themeId: string;
  /** Song sections as fractions of the level, for the card's section map. */
  sections: Array<{ kind: string; energy: number; from: number; to: number }>;
}

const cache = new Map<string, LevelInfo>();

function tryBuild(id: string): Level | null {
  // editor-built levels are registered by the editor before they start
  if (levelKind(id) === 'custom') return peekCustom(id);
  // generated ids (daily/remix) only if already built; endless levels grow, so never
  if (levelKind(id) !== 'campaign') return peekGenerated(id)?.level ?? null;
  try {
    return resolveLevel(id).level;
  } catch {
    return null;
  }
}

export function levelIds(): string[] {
  return LEVELS.map((l) => l.id);
}

export function levelInfo(id: string): LevelInfo {
  const hit = cache.get(id);
  if (hit) return hit;
  const index = LEVELS.findIndex((l) => l.id === id);
  const kind = levelKind(id);
  const e = (LEVELS[index] ?? peekGenerated(id) ?? { id, name: kind === 'endless' ? 'ENDLESS' : kind === 'custom' ? 'CUSTOM LEVEL' : id }) as unknown as Record<string, unknown>;
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  const str = (v: unknown) => (typeof v === 'string' && v ? v : null);
  let built: Level | null = null;
  const lazy = () => (built ??= tryBuild(id));
  let stars = num(e.stars);
  if (stars === null) {
    const d = num(e.difficulty);
    if (d !== null) stars = d > 5 ? Math.ceil(d / 2) : d;
  }
  if (stars === null) stars = Math.ceil((lazy()?.difficulty ?? 2) / 2);
  const bpm = num(e.bpm) ?? lazy()?.song.bpm ?? 120;
  const info: LevelInfo = {
    id,
    index,
    name: (kind === 'custom' ? lazy()?.name : null) || (str(e.name) ?? lazy()?.name ?? id),
    author: kind === 'custom' ? lazy()?.author || 'Anonymous' : '',
    stars: Math.max(1, Math.min(5, Math.round(stars))),
    bpm: Math.round(bpm),
    tagline: str(e.tagline) ?? str(e.blurb) ?? '',
    accent: str(e.accent) ?? lazy()?.accent ?? '#ff2bd6',
    themeId: str(e.themeId) ?? id,
    sections: [],
  };
  const L = lazy();
  if (L) {
    const total = Math.max(1, L.song.lengthBars);
    info.sections = L.song.sections.map((s) => ({ kind: s.kind, energy: s.energy, from: s.startBar / total, to: Math.min(1, s.endBar / total) }));
  }
  if (index >= 0 || L) cache.set(id, info);
  return info;
}
