/**
 * Procedural modes: daily level, endless stream, remix.
 *
 * Everything is deterministic: the same inputs give the same Level on every
 * device. See docs/DESIGN.md, "Procedural modes (src/gen)".
 */
import type { LevelEntry } from '../levels/index';
import { LEVELS } from '../levels/index';
import type { Level, PlayMode } from '../sim/level';
import type { SongChart } from '../sim/song';
import { SONGS } from '../songs/index';
import { generate, hashMix, type GenInfo, type Modifier } from './assemble';
import type { Tier } from './types';

export { generate, type GenInfo, type GenOptions, type Modifier, TIER_WINDOW_MS, TIER_DIFFICULTY, MAX_SPEED } from './assemble';
export {
  EndlessStream, endlessSegment, endlessLevel, endlessSong, audioChartFor, migrateRun, ENDLESS_START, ENDLESS_SONG_ID, CHUNK_BEATS,
  type EndlessChunk, type EndlessState,
} from './endless';
export { PHRASES, phrase } from './patterns/index';
export { cueBotCheck, secretLineCheck, windowCheck } from './verify';

/** A generated level plus menu metadata (LevelEntry-compatible). */
export interface GeneratedEntry extends LevelEntry {
  /** The built level (entry.build() returns it). */
  level: Level;
  info: GenInfo;
  /** Daily modifier label ('' for none). */
  modifierLabel: string;
}

/** Daily modifiers (label = what the menu shows). */
export const MODIFIERS: Modifier[] = [
  { id: 'none', label: 'CLASSIC' },
  { id: 'mirror-gravity', label: 'MIRROR GRAVITY' },
  { id: 'mini-madness', label: 'MINI MADNESS' },
  { id: 'speed-up', label: '1.2x SPEED' },
  { id: 'laser-show', label: 'LASER SHOW' },
  { id: 'no-pads', label: 'NO PADS' },
  { id: 'hop-only', label: 'HOP ONLY' },
  { id: 'double-time', label: 'DOUBLE TIME' },
  { id: 'flip-frenzy', label: 'FLIP FRENZY' },
];

const STARS: Record<Tier, number> = { easy: 1, normal: 3, hard: 4 };
const TIER_LABEL: Record<Tier, string> = { easy: 'EASY', normal: 'NORMAL', hard: 'HARD' };

/** Days since 1970-01-01 for 'YYYY-MM-DD' (UTC). */
export function dayNumber(date: string): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!m) throw new Error(`dailyLevel: expected YYYY-MM-DD, got ${date}`);
  return Math.floor(Date.UTC(+m[1], +m[2] - 1, +m[3]) / 86400000);
}

function strHash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

/**
 * Songs a daily / remix can use: an explicit allow-list of the regular level
 * charts (4-bar sections). Not the endless loop, not final-frequency (boss
 * sections of 1-2 bars), not the secret afterhours.
 */
export const DAILY_SONG_IDS = [
  'first-spark', 'chrome-heartbeat', 'voltage-alley', 'glass-circuit', 'acid-rain', 'twin-signal', 'overclock',
] as const;

export function dailySongs(): SongChart[] {
  return DAILY_SONG_IDS.map((id) => SONGS[id]).filter((s): s is SongChart => !!s).sort((a, b) => a.id.localeCompare(b.id));
}

/**
 * Level end for a ~60-75 s daily: the last section end at or before 75 s
 * (or the last 4-bar line before 75 s if no section ends in 60..75 s).
 */
export function dailyEndBeat(song: SongChart): number {
  const spb = 60 / song.bpm;
  const sec = (bars: number) => song.offsetSec + bars * song.beatsPerBar * spb;
  const fits = song.sections.map((s) => s.endBar).filter((b) => sec(b) <= 75 && sec(b) >= 60);
  const bars = fits.length ? Math.max(...fits) : Math.min(song.lengthBars - 1, Math.floor(75 / (song.beatsPerBar * spb) / 4) * 4);
  return Math.min(bars, song.lengthBars) * song.beatsPerBar;
}

/**
 * The daily level for a date ('YYYY-MM-DD', UTC). Medium difficulty, a
 * registered song chosen by the date, and a daily modifier that cycles so a
 * week never repeats one.
 */
export function dailyLevel(date: string): GeneratedEntry {
  const day = dayNumber(date);
  const songs = dailySongs();
  const song = songs[hashMix(day, 0xda11) % songs.length];
  // modifiers cycle through a per-week shuffle, so 7 consecutive days are all different
  const week = Math.floor((day + 3) / 7); // weeks start on Monday
  const order = MODIFIERS.map((m, i) => ({ m, k: hashMix(week, i, 0x3eed) })).sort((a, b) => a.k - b.k).map((x) => x.m);
  const modifier = order[(day + 3) % 7];
  const seed = hashMix(day, strHash(song.id));
  const tier: Tier = 'normal';
  const g = generate({
    id: `daily-${date}`, name: `DAILY ${date}`, song, seed, tier, modifier, endBeat: dailyEndBeat(song), accent: '#ff3df2',
  });
  return entryFor(g.level, g.info, {
    song, tier, modifier, tagline: modifier.id === 'none' ? 'Today\'s groove. One shot at the leaderboard.' : `Today's twist: ${modifier.label.toLowerCase()}.`,
  });
}

/** Whether a hand-made level can be remixed (its song is on the daily/remix allow-list). */
export function canRemix(levelId: string): boolean {
  const src = LEVELS.find((l) => l.id === levelId);
  return !!src && (DAILY_SONG_IDS as readonly string[]).includes(src.songId ?? src.id);
}

/** A remix of a hand-made level: same song, tier from its stars, its modes, new layout. */
export function remixLevel(levelId: string, seed: number): GeneratedEntry {
  const src = LEVELS.find((l) => l.id === levelId);
  if (!src) throw new Error(`remixLevel: unknown level ${levelId}`);
  // boss / secret songs are not in the pool: such a level (the UI should hide its chip via
  // canRemix) remixes onto the allowed song closest in tempo instead of failing
  const song = canRemix(levelId)
    ? SONGS[src.songId ?? src.id]
    : dailySongs().reduce((a, b) => (Math.abs(b.bpm - (src.bpm ?? 0)) < Math.abs(a.bpm - (src.bpm ?? 0)) ? b : a));
  if (!song) throw new Error(`remixLevel: no song for ${levelId}`);
  const stars = src.difficulty ?? 3;
  const tier: Tier = stars <= 1 ? 'easy' : stars <= 3 ? 'normal' : 'hard';
  const modes = (src.modes as PlayMode[] | undefined)?.length ? (src.modes as PlayMode[]) : undefined;
  const g = generate({ id: `remix-${levelId}-${seed}`, name: `${src.name} REMIX`, song, seed: hashMix(seed, strHash(levelId)), tier, modes: modes && withRunner(modes) });
  return entryFor(g.level, g.info, { song, tier, modifier: g.info.modifier, tagline: `${src.name.toLowerCase()}, rebuilt (seed ${seed}).`, themeId: src.themeId });
}

const withRunner = (m: PlayMode[]) => (m.includes('runner') ? m : ['runner', ...m] as PlayMode[]);

function entryFor(level: Level, info: GenInfo, o: { song: SongChart; tier: Tier; modifier: Modifier; tagline: string; themeId?: string }): GeneratedEntry {
  const modes: string[] = [];
  for (const b of info.blocks) if (!modes.includes(b.mode)) modes.push(b.mode);
  return {
    id: level.id, name: level.name, build: () => level, level, info,
    difficulty: STARS[o.tier], difficultyLabel: TIER_LABEL[o.tier], bpm: o.song.bpm, songId: o.song.id,
    themeId: o.themeId ?? o.song.id, tagline: o.tagline, modes,
    modifierLabel: o.modifier.id === 'none' ? '' : o.modifier.label,
  };
}
