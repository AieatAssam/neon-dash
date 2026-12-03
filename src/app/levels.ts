/**
 * Level id resolution for every playable kind of level:
 *
 * - campaign  `first-spark`, ...           -> getLevel(id)
 * - daily     `daily-YYYY-MM-DD`            -> dailyLevel(date)  (local date key)
 * - endless   `endless-<seed>`              -> new EndlessStream(seed) (grows while playing)
 * - remix     `remix-<levelId>-<seed>`      -> remixLevel(levelId, seed)
 * - custom    `custom-<hash>`               -> a level registered by the editor (registerCustomLevel)
 *
 * Generated levels are deterministic, so they are cached by id (a few at most).
 * The generator is a lazy chunk: `loadGenerator()` must have resolved before a
 * daily / remix / endless id can be resolved (Game.start awaits it).
 * The audio engine always gets `audioChartFor(level)` (endless plays the
 * looping 32-bar chart while the sim's level keeps growing).
 */
import type { EndlessStream, GeneratedEntry } from '../gen/index';
import { audioChartFor, ENDLESS_SONG_ID } from '../gen/light';
import { getLevel, LEVELS, type LevelEntry } from '../levels/index';
import type { Level } from '../sim/level';
import type { SongChart } from '../sim/song';
import { SONGS } from '../songs/index';
import { dayKey } from './progress';

export type LevelKind = 'campaign' | 'daily' | 'endless' | 'remix' | 'custom';

export interface ResolvedLevel {
  id: string;
  kind: LevelKind;
  level: Level;
  /** Menu metadata (campaign entry or generated entry). */
  entry: LevelEntry | null;
  /** Daily modifier label ('' for none). */
  modifierLabel: string;
  /** Endless only: the growing stream (level = stream.level). */
  stream: EndlessStream | null;
  seed: number | null;
}

const DAILY_RE = /^daily-(\d{4}-\d{2}-\d{2})$/;
const ENDLESS_RE = /^endless-(\d+)$/;
const REMIX_RE = /^remix-(.+)-(\d+)$/;
const CUSTOM_RE = /^custom-[a-z0-9-]+$/;

/** Levels built in the level editor (src/editor), by id. A few at most. */
const customLevels = new Map<string, Level>();
/** Make an editor-built level startable by id (`custom-...`; Game.start / startAt). */
export function registerCustomLevel(level: Level): void {
  if (!CUSTOM_RE.test(level.id)) throw new Error(`custom level ids look like custom-<hash>, got ${level.id}`);
  customLevels.delete(level.id);
  customLevels.set(level.id, level);
  while (customLevels.size > 4) customLevels.delete(customLevels.keys().next().value as string);
}

/** An editor-built level registered this session (custom-...), or null. */
export function peekCustom(id: string): Level | null {
  return customLevels.get(id) ?? null;
}

export function levelKind(id: string): LevelKind {
  if (DAILY_RE.test(id)) return 'daily';
  if (ENDLESS_RE.test(id)) return 'endless';
  if (REMIX_RE.test(id)) return 'remix';
  if (CUSTOM_RE.test(id)) return 'custom';
  return 'campaign';
}

export const dailyId = (date = dayKey()) => `daily-${date}`;
export const endlessId = (seed: number) => `endless-${seed >>> 0}`;
export const remixId = (levelId: string, seed: number) => `remix-${levelId}-${seed >>> 0}`;

/** A fresh non-zero 31-bit seed (UI randomness only; the sim never sees Math.random). */
export function randomSeed(): number {
  return 1 + Math.floor(Math.random() * 0x7ffffffe);
}

type GenModule = typeof import('../gen/index');
let gen: GenModule | null = null;
let genLoading: Promise<GenModule> | null = null;

/** Load the level generator chunk (daily, remix, endless). Resolves at once when loaded. */
export function loadGenerator(): Promise<GenModule> {
  if (gen) return Promise.resolve(gen);
  genLoading ??= import('../gen/index').then((m) => (gen = m)).catch((e) => { genLoading = null; throw e; });
  return genLoading;
}

/** True when the id is generated (daily, remix, endless) and so needs the generator chunk. */
export function needsGenerator(id: string): boolean {
  const k = levelKind(id);
  return k === 'daily' || k === 'remix' || k === 'endless';
}

function generator(): GenModule {
  if (!gen) throw new Error('the level generator is not loaded yet (await loadGenerator())');
  return gen;
}

const generated = new Map<string, GeneratedEntry>();
const MAX_GENERATED = 4;

function remember(id: string, e: GeneratedEntry): GeneratedEntry {
  generated.delete(id);
  generated.set(id, e);
  while (generated.size > MAX_GENERATED) generated.delete(generated.keys().next().value as string);
  return e;
}

/** The generated entry for a daily/remix id (generates on first use, ~0.1-0.5 s). */
export function generatedEntry(id: string): GeneratedEntry | null {
  const hit = generated.get(id);
  if (hit) return hit;
  let m = DAILY_RE.exec(id);
  if (m) return remember(id, generator().dailyLevel(m[1]));
  m = REMIX_RE.exec(id);
  if (m) return remember(id, generator().remixLevel(m[1], Number(m[2])));
  return null;
}

/** Cached generated entry, without generating. */
export function peekGenerated(id: string): GeneratedEntry | null {
  return generated.get(id) ?? null;
}

/** True when resolving `id` needs no (slow) generation. */
export function isResolvedCheaply(id: string): boolean {
  const k = levelKind(id);
  return k === 'campaign' || k === 'custom' || generated.has(id) || (k === 'endless' && !!gen);
}

/** Resolve any playable id. Endless ids get a fresh stream each call. Throws on unknown ids. */
export function resolveLevel(id: string): ResolvedLevel {
  const kind = levelKind(id);
  if (kind === 'endless') {
    const seed = Number(ENDLESS_RE.exec(id)![1]);
    const stream = new (generator().EndlessStream)(seed);
    return { id, kind, level: stream.level, entry: null, modifierLabel: '', stream, seed };
  }
  if (kind === 'custom') {
    const level = customLevels.get(id);
    if (!level) throw new Error(`custom level ${id} is not registered`);
    return { id, kind, level, entry: null, modifierLabel: '', stream: null, seed: null };
  }
  if (kind === 'daily' || kind === 'remix') {
    const e = generatedEntry(id)!;
    const seed = kind === 'remix' ? Number(REMIX_RE.exec(id)![2]) : null;
    return { id, kind, level: e.level, entry: e, modifierLabel: e.modifierLabel, stream: null, seed };
  }
  return { id, kind, level: getLevel(id), entry: LEVELS.find((l) => l.id === id) ?? null, modifierLabel: '', stream: null, seed: null };
}

/**
 * The chart the audio engine needs for `id`, if it is known without
 * generating a level (campaign, endless, cached daily/remix). Used for
 * background preparation.
 */
export function chartForId(id: string): SongChart | null {
  const kind = levelKind(id);
  if (kind === 'endless') return SONGS[ENDLESS_SONG_ID] ?? null;
  if (kind === 'custom') return customLevels.get(id)?.song ?? null;
  if (kind === 'campaign') {
    const e = LEVELS.find((l) => l.id === id);
    if (!e) return null;
    const s = SONGS[e.songId ?? e.id];
    return s ?? audioChartFor(getLevel(id));
  }
  const g = generated.get(id);
  return g ? audioChartFor(g.level) : null;
}

/** Display name for any id (campaign name, generated name, or the id). */
export function levelName(id: string): string {
  const e = LEVELS.find((l) => l.id === id);
  if (e) return e.name;
  const g = generated.get(id);
  if (g) return g.name;
  if (levelKind(id) === 'endless') return 'ENDLESS';
  const c = customLevels.get(id);
  if (c) return c.name;
  if (levelKind(id) === 'daily') return `DAILY ${DAILY_RE.exec(id)![1]}`;
  return id;
}
