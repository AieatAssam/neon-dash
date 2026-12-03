/**
 * Persistent progress and meta progression (versioned save, guarded storage).
 *
 * Save schema v3 (storage key `neon-dash:save`):
 *   { v: 3, levels: Record<levelId, LevelProgress>, profile: Profile }
 * v3 adds (all with defaults, so v2 saves load unchanged): LevelProgress.seals,
 * profile.volts / voltsEarned / owned / missions / quests / title /
 * titlesSeen / ghostWins. v1 stored only `neon-dash:progress` =
 * Record<levelId, LevelProgress>; it is migrated on first load. Everything
 * works with storage disabled (in-memory).
 *
 * `recordRun()` is the single entry point the game calls after every attempt;
 * it updates level bests, profile totals, XP, the daily streak, death heatmap,
 * achievements and cosmetic unlocks, and returns flags for the UI.
 */
import type { Rank, RunResults, SimEvent } from '../sim/events';
import { LEVELS } from '../levels/index';
import { loadJSON, saveJSON } from './storage';
import { emptyQuests, QUESTS, type QuestState } from './quests';
import { ACHIEVEMENTS, levelForXp, unlockedCosmetics, DEFAULT_COSMETICS, isCosmeticUnlocked, type CosmeticsChoice } from './cosmetics';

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
  /** v3: bit 0 = full combo (no MISS/OFF), bit 1 = all PERFECT, on a normal clear. */
  seals: number;
}

export interface Totals {
  attempts: number;
  deaths: number;
  clears: number;
  practiceClears: number;
  fullCombos: number;
  soClose: number;
  jumps: number;
  perfects: number;
  greats: number;
  oks: number;
  misses: number;
  offs: number;
  overdrives: number;
  playSec: number;
}

export interface DailyState {
  streak: number;
  bestStreak: number;
  /** Local date key YYYY-MM-DD of the last daily played. */
  lastDay: string | null;
  /** Per-day best (kept for the last 60 days). */
  days: Record<string, { score: number; progress: number; rank: Rank | null; attempts: number }>;
}

export interface Profile {
  xp: number;
  totals: Totals;
  bestCombo: number;
  /** Achievement id -> unlock time (ms epoch). */
  achievements: Record<string, number>;
  cosmetics: CosmeticsChoice;
  daily: DailyState;
  /** Endless mode best distance (beats survived) and score. */
  endless: { bestScore: number; bestBeats: number };
  /** Death position histogram per level (DEATH_BUCKETS buckets over 0..1 progress). */
  deaths: Record<string, number[]>;
  /** Tap calibration done at least once / first-run prompt already shown. */
  calibrated: boolean;
  calibrationPrompted: boolean;
  // ---- v3
  /** Soft currency from missions and quests (balance) and the lifetime total. */
  volts: number;
  voltsEarned: number;
  /** Cosmetic ids bought with volts. */
  owned: string[];
  /** Per level: bitmask of completed missions (bit i = mission i). */
  missions: Record<string, number>;
  quests: QuestState;
  /** Equipped title id (null = automatic: the best one earned). */
  title: string | null;
  /** Titles already announced (new ones are shown once). */
  titlesSeen: string[];
  /** Runs that beat the raced ghost's score. */
  ghostWins: number;
}

export interface SaveData {
  v: 3;
  levels: Record<string, LevelProgress>;
  profile: Profile;
}

export interface RecordFlags {
  newBestScore: boolean;
  newBestProgress: boolean;
  newRank: boolean;
  /** Level progress before this run (for record deltas). */
  prev: LevelProgress;
  xpGained: number;
  levelBefore: number;
  levelAfter: number;
  /** Achievement ids unlocked by this run. */
  newAchievements: string[];
  /** Cosmetic ids unlocked by this run. */
  newCosmetics: string[];
  /** Wave 2 meta (missions, quests, volts, titles), set by the game after recordRun(). */
  meta?: import('./meta').MetaFlags;
}

export const SAVE_VERSION = 3;
export const DEATH_BUCKETS = 24;
export const RANK_ORDER: Rank[] = ['C', 'B', 'A', 'S', 'S+'];

export function emptyProgress(): LevelProgress {
  return { attempts: 0, clears: 0, bestScore: 0, bestAccuracy: 0, bestRank: null, bestProgress: 0, shards: 0, bestCombo: 0, seals: 0 };
}

export function emptyTotals(): Totals {
  return { attempts: 0, deaths: 0, clears: 0, practiceClears: 0, fullCombos: 0, soClose: 0, jumps: 0, perfects: 0, greats: 0, oks: 0, misses: 0, offs: 0, overdrives: 0, playSec: 0 };
}

export function emptyProfile(): Profile {
  return {
    xp: 0, totals: emptyTotals(), bestCombo: 0, achievements: {}, cosmetics: { ...DEFAULT_COSMETICS },
    daily: { streak: 0, bestStreak: 0, lastDay: null, days: {} }, endless: { bestScore: 0, bestBeats: 0 },
    deaths: {}, calibrated: false, calibrationPrompted: false,
    volts: 0, voltsEarned: 0, owned: [], missions: {}, quests: emptyQuests(), title: null, titlesSeen: [], ghostWins: 0,
  };
}

const num = (v: unknown, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

function cleanLevel(raw: unknown): LevelProgress {
  const p = emptyProgress();
  if (!isObj(raw)) return p;
  p.attempts = num(raw.attempts);
  p.clears = num(raw.clears);
  p.bestScore = num(raw.bestScore);
  p.bestAccuracy = num(raw.bestAccuracy);
  p.bestRank = RANK_ORDER.includes(raw.bestRank as Rank) ? (raw.bestRank as Rank) : null;
  p.bestProgress = Math.max(0, Math.min(1, num(raw.bestProgress)));
  p.shards = num(raw.shards) & 7;
  p.bestCombo = num(raw.bestCombo);
  p.seals = num(raw.seals) & 3;
  return p;
}

function cleanProfile(raw: unknown): Profile {
  const p = emptyProfile();
  if (!isObj(raw)) return p;
  p.xp = num(raw.xp);
  if (isObj(raw.totals)) for (const k of Object.keys(p.totals) as (keyof Totals)[]) p.totals[k] = num(raw.totals[k]);
  p.bestCombo = num(raw.bestCombo);
  if (isObj(raw.achievements)) for (const [k, v] of Object.entries(raw.achievements)) p.achievements[k] = num(v, Date.now());
  if (isObj(raw.cosmetics)) {
    const c = raw.cosmetics;
    p.cosmetics = { skin: typeof c.skin === 'string' ? c.skin : 'core', trail: typeof c.trail === 'string' ? c.trail : 'ribbon', hue: Math.max(-1, Math.min(359, Math.round(num(c.hue, -1)))) };
  }
  if (isObj(raw.daily)) {
    const d = raw.daily;
    p.daily.streak = num(d.streak);
    p.daily.bestStreak = num(d.bestStreak);
    p.daily.lastDay = typeof d.lastDay === 'string' ? d.lastDay : null;
    if (isObj(d.days)) {
      for (const [k, v] of Object.entries(d.days)) {
        if (!isObj(v)) continue;
        p.daily.days[k] = { score: num(v.score), progress: num(v.progress), rank: RANK_ORDER.includes(v.rank as Rank) ? (v.rank as Rank) : null, attempts: num(v.attempts) };
      }
    }
  }
  if (isObj(raw.endless)) p.endless = { bestScore: num(raw.endless.bestScore), bestBeats: num(raw.endless.bestBeats) };
  if (isObj(raw.deaths)) {
    for (const [k, v] of Object.entries(raw.deaths)) {
      if (Array.isArray(v)) p.deaths[k] = Array.from({ length: DEATH_BUCKETS }, (_, i) => num(v[i]));
    }
  }
  p.calibrated = raw.calibrated === true;
  p.calibrationPrompted = raw.calibrationPrompted === true;
  // v3 fields (absent in v2 saves: defaults)
  p.volts = Math.max(0, num(raw.volts));
  p.voltsEarned = Math.max(p.volts, num(raw.voltsEarned));
  if (Array.isArray(raw.owned)) p.owned = raw.owned.filter((x): x is string => typeof x === 'string');
  if (isObj(raw.missions)) for (const [k, v] of Object.entries(raw.missions)) p.missions[k] = num(v) & 7;
  if (isObj(raw.quests)) {
    const q = raw.quests;
    const d = emptyQuests();
    d.day = typeof q.day === 'string' ? q.day : null;
    d.ids = Array.isArray(q.ids) ? q.ids.filter((x): x is QuestState['ids'][number] => typeof x === 'string' && QUESTS.some((qq) => qq.id === x)).slice(0, 3) : [];
    d.progress = Array.isArray(q.progress) ? q.progress.slice(0, 3).map((x) => num(x)) : [];
    d.paid = num(q.paid) & 7;
    d.setPaid = q.setPaid === true;
    d.streak = num(q.streak);
    d.bestStreak = num(q.bestStreak);
    d.lastFull = typeof q.lastFull === 'string' ? q.lastFull : null;
    d.practiced = Array.isArray(q.practiced) ? q.practiced.filter((x): x is string => typeof x === 'string').slice(0, 40) : [];
    if (d.ids.length !== 3) d.day = null; // re-roll
    p.quests = d;
  }
  p.title = typeof raw.title === 'string' ? raw.title : null;
  if (Array.isArray(raw.titlesSeen)) p.titlesSeen = raw.titlesSeen.filter((x): x is string => typeof x === 'string');
  p.ghostWins = num(raw.ghostWins);
  if (isObj(raw.cosmetics)) {
    const c = raw.cosmetics;
    if (typeof c.death === 'string') p.cosmetics.death = c.death;
    if (typeof c.sfx === 'string') p.cosmetics.sfx = c.sfx;
  }
  return p;
}

/** Migrate any stored shape (v1 progress map, v2 save, garbage) into SaveData. */
export function migrateSave(rawSave: unknown, rawV1Progress: unknown): SaveData {
  const out: SaveData = { v: SAVE_VERSION, levels: {}, profile: emptyProfile() };
  if (isObj(rawSave) && num(rawSave.v) >= 2) {
    if (isObj(rawSave.levels)) for (const [k, v] of Object.entries(rawSave.levels)) out.levels[k] = cleanLevel(v);
    out.profile = cleanProfile(rawSave.profile);
    return out;
  }
  if (isObj(rawV1Progress)) {
    for (const [k, v] of Object.entries(rawV1Progress)) out.levels[k] = cleanLevel(v);
    // seed totals from v1 so stats are not empty after the upgrade
    for (const l of Object.values(out.levels)) {
      out.profile.totals.attempts += l.attempts;
      out.profile.totals.clears += l.clears;
      out.profile.totals.deaths += Math.max(0, l.attempts - l.clears);
      out.profile.bestCombo = Math.max(out.profile.bestCombo, l.bestCombo);
      out.profile.xp += Math.floor(l.bestScore / 50) + l.attempts * 5;
    }
  }
  return out;
}

let save: SaveData | null = null;

/** The live save (lazily loaded; in-memory if storage is unavailable). */
export function getSave(): SaveData {
  if (!save) {
    save = migrateSave(loadJSON<unknown>('save', null), loadJSON<unknown>('progress', null));
    persist();
  }
  return save;
}

export function getProfile(): Profile {
  return getSave().profile;
}

export function persist(): void {
  if (save) saveJSON('save', save);
}

/** Test hook: drop the cached save so the next access reloads from storage. */
export function resetSaveCache(): void {
  save = null;
  cosCache = null;
}

/** Level progress map (shared object: the game keeps a reference). */
export function loadProgress(): Record<string, LevelProgress> {
  return getSave().levels;
}

export function levelProgress(all: Record<string, LevelProgress>, id: string): LevelProgress {
  return { ...emptyProgress(), ...(all[id] ?? {}) };
}

/** Level N+1 unlocks when level N is cleared or reached >= 60%. Practice is always open. */
export const UNLOCK_PROGRESS = 0.6;

/** Secret-level rules read from the registry (`secret: true`, `unlock: { shards: n }`). */
export function secretRule(id: string): { shards: number } | null {
  const e = LEVELS.find((l) => l.id === id) as unknown as { secret?: unknown; unlock?: { shards?: unknown } } | undefined;
  if (!e || e.secret !== true) return null;
  const n = typeof e.unlock?.shards === 'number' ? e.unlock.shards : 12;
  return { shards: Math.max(0, n) };
}

/** Shards collected across the (non-secret) campaign levels. */
export function campaignShards(levelIds: readonly string[], all: Record<string, LevelProgress> = getSave().levels): number {
  let n = 0;
  for (const id of levelIds) if (!secretRule(id)) { const s = all[id]?.shards ?? 0; n += (s & 1) + ((s >> 1) & 1) + ((s >> 2) & 1); }
  return n;
}

/**
 * Level N+1 unlocks when the previous non-secret level is cleared or reached >= 60%.
 * Secret levels unlock by total shards. Practice is always open for normal levels;
 * a locked secret level stays hidden (no practice either).
 */
export function isLevelUnlocked(levelIds: readonly string[], id: string, all: Record<string, LevelProgress> = getSave().levels): boolean {
  const sec = secretRule(id);
  if (sec) return campaignShards(levelIds, all) >= sec.shards || (all[id]?.clears ?? 0) > 0;
  const i = levelIds.indexOf(id);
  let j = i - 1;
  while (j >= 0 && secretRule(levelIds[j])) j--;
  if (j < 0) return true;
  const prev = all[levelIds[j]];
  return !!prev && (prev.clears > 0 || prev.bestProgress >= UNLOCK_PROGRESS);
}

// ------------------------------------------------------------------ dates / daily

export function dayKey(d = new Date()): string {
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${m}-${day}`;
}

function prevDayKey(key: string): string {
  const [y, m, d] = key.split('-').map(Number);
  return dayKey(new Date(y, m - 1, d - 1));
}

/** Daily level ids are expected to look like `daily-YYYY-MM-DD` (anything starting with `daily`). */
export function isDailyId(levelId: string): boolean {
  return levelId.startsWith('daily');
}
export function isEndlessId(levelId: string): boolean {
  return levelId.startsWith('endless');
}
export function isRemixId(levelId: string): boolean {
  return levelId.startsWith('remix');
}

/** Generated level entries kept in `levels` (the per-day/remix bests); older ones are dropped. */
export const KEEP_DAILY_LEVELS = 60;
export const KEEP_REMIX_LEVELS = 30;

function pruneGenerated(levels: Record<string, LevelProgress>): void {
  const daily = Object.keys(levels).filter(isDailyId).sort();
  while (daily.length > KEEP_DAILY_LEVELS) delete levels[daily.shift()!];
  const remix = Object.keys(levels).filter(isRemixId); // insertion order = oldest first
  while (remix.length > KEEP_REMIX_LEVELS) delete levels[remix.shift()!];
}

function dailyKeyOf(levelId: string): string {
  const m = /(\d{4}-\d{2}-\d{2})/.exec(levelId);
  return m ? m[1] : dayKey();
}

function recordDaily(p: Profile, r: RunResults): void {
  const key = dailyKeyOf(r.levelId);
  const d = p.daily;
  // a challenge link can open an older day: it keeps a per-day best but never moves the streak back
  if (d.lastDay !== key && key > (d.lastDay ?? '')) {
    d.streak = d.lastDay === prevDayKey(key) ? d.streak + 1 : 1;
    d.lastDay = key;
    d.bestStreak = Math.max(d.bestStreak, d.streak);
  }
  const cur = d.days[key] ?? { score: 0, progress: 0, rank: null, attempts: 0 };
  cur.attempts++;
  cur.progress = Math.max(cur.progress, r.progress);
  if (r.completed) {
    cur.score = Math.max(cur.score, r.score);
    if (r.rank && (!cur.rank || RANK_ORDER.indexOf(r.rank) > RANK_ORDER.indexOf(cur.rank))) cur.rank = r.rank;
  }
  d.days[key] = cur;
  const keys = Object.keys(d.days).sort();
  while (keys.length > 60) delete d.days[keys.shift()!];
}

/** Today's daily state for the menu card. */
export function dailyToday(): { key: string; best: DailyState['days'][string] | null; streak: number; playedToday: boolean } {
  const p = getProfile();
  const key = dayKey();
  const alive = p.daily.lastDay === key || p.daily.lastDay === prevDayKey(key);
  return { key, best: p.daily.days[key] ?? null, streak: alive ? p.daily.streak : 0, playedToday: p.daily.lastDay === key };
}

// ------------------------------------------------------------------ live counters

/**
 * Feed sim events (once per frame) to count jumps/overdrives and the best
 * combo live. Saved with the next recordRun(). Returns true on a combo
 * milestone or overdrive (worth re-checking achievements mid-run).
 */
export function noteEvents(events: readonly SimEvent[]): boolean {
  const p = getProfile();
  const t = p.totals;
  let milestone = false;
  for (const e of events) {
    if (e.type === 'judge' && e.combo > p.bestCombo) p.bestCombo = e.combo;
    else if (e.type === 'combo' || (e.type === 'overdrive' && e.on)) milestone = true;
    if (e.type === 'jump' && e.kind !== 'auto') t.jumps++;
    else if (e.type === 'flip') t.jumps++;
    else if (e.type === 'overdrive' && e.on) t.overdrives++;
  }
  return milestone;
}

export function addPlayTime(sec: number): void {
  if (sec > 0 && sec < 1) getProfile().totals.playSec += sec;
}

// ------------------------------------------------------------------ recording

function achievementsAndUnlocks(levelIds: readonly string[]): { ach: Set<string>; cos: Set<string> } {
  const s = getSave();
  return { ach: new Set(Object.keys(s.profile.achievements)), cos: new Set(unlockedCosmetics(s, levelIds)) };
}

/** Evaluate achievements against the save; returns newly earned ids. */
export function checkAchievements(levelIds: readonly string[]): string[] {
  const s = getSave();
  const out: string[] = [];
  for (const a of ACHIEVEMENTS) {
    if (s.profile.achievements[a.id]) continue;
    let ok = false;
    try { ok = a.test(s, levelIds); } catch { ok = false; }
    if (ok) { s.profile.achievements[a.id] = Date.now(); out.push(a.id); }
  }
  return out;
}

/** Extra data for generated modes. */
export interface RecordExtra {
  /** Endless: beats survived (the distance record). */
  beats?: number;
}

/**
 * Merge a finished attempt (death or clear); returns flags for the UI.
 * Endless runs (`endless-<seed>`, a new seed per run) only update
 * `profile.endless` and the totals, never a per-level entry or heatmap.
 */
export function recordRun(all: Record<string, LevelProgress>, r: RunResults, levelIds: readonly string[] = Object.keys(all), extra: RecordExtra = {}): RecordFlags {
  const s = getSave();
  if (all !== s.levels) Object.assign(s.levels, all);
  const prof = s.profile;
  const before = achievementsAndUnlocks(levelIds);
  const levelBefore = levelForXp(prof.xp).level;
  const prev = levelProgress(s.levels, r.levelId);
  const p = levelProgress(s.levels, r.levelId);
  const flags: RecordFlags = {
    newBestScore: false, newBestProgress: false, newRank: false, prev, xpGained: 0,
    levelBefore, levelAfter: levelBefore, newAchievements: [], newCosmetics: [],
  };
  const daily = isDailyId(r.levelId);
  const endless = isEndlessId(r.levelId);
  p.shards |= r.shards;
  const t = prof.totals;
  t.perfects += r.counts.perfect;
  t.greats += r.counts.great;
  t.oks += r.counts.ok;
  t.misses += r.counts.miss;
  t.offs += r.counts.off;
  prof.bestCombo = Math.max(prof.bestCombo, r.maxCombo);
  if (r.completed && r.practice) t.practiceClears++;
  if (!r.practice) {
    p.attempts++;
    t.attempts++;
    if (r.progress > p.bestProgress + 1e-6) { p.bestProgress = r.progress; flags.newBestProgress = true; }
    if (r.completed) {
      t.clears++;
      p.clears++;
      if (r.score > p.bestScore) { p.bestScore = r.score; flags.newBestScore = true; }
      p.bestAccuracy = Math.max(p.bestAccuracy, r.accuracy);
      p.bestCombo = Math.max(p.bestCombo, r.maxCombo);
      if (r.counts.miss === 0 && r.counts.off === 0) {
        t.fullCombos++;
        p.seals |= 1;
        if (r.counts.great === 0 && r.counts.ok === 0 && r.counts.perfect > 0) p.seals |= 2;
      }
      if (r.rank && (!p.bestRank || RANK_ORDER.indexOf(r.rank) > RANK_ORDER.indexOf(p.bestRank))) { p.bestRank = r.rank; flags.newRank = true; }
    } else {
      t.deaths++;
      if (r.progress >= 0.9 && !endless) t.soClose++;
      if (!endless) {
        const h = s.profile.deaths[r.levelId] ?? new Array<number>(DEATH_BUCKETS).fill(0);
        h[Math.min(DEATH_BUCKETS - 1, Math.max(0, Math.floor(r.progress * DEATH_BUCKETS)))]++;
        s.profile.deaths[r.levelId] = h;
      }
    }
    if (daily) recordDaily(prof, r);
    if (endless) {
      if (r.score > prof.endless.bestScore) { prof.endless.bestScore = r.score; flags.newBestScore = true; }
      const beats = Math.max(0, Math.floor(extra.beats ?? 0));
      if (beats > prof.endless.bestBeats) { prof.endless.bestBeats = beats; flags.newBestProgress = true; }
    }
  }
  if (!endless) {
    s.levels[r.levelId] = p;
    if (all !== s.levels) all[r.levelId] = p;
    pruneGenerated(s.levels);
    if (all !== s.levels) for (const k of Object.keys(all)) if (!(k in s.levels)) delete all[k];
  }
  // XP: clears pay by score; failed attempts pay a little for distance (never zero: effort counts).
  // Endless pays for beats survived (8 beats = 1 XP, capped).
  let xp = r.completed ? 100 + Math.floor(r.score / 50)
    : endless ? 5 + Math.min(150, Math.floor((extra.beats ?? 0) / 8)) : 5 + Math.floor(r.progress * 60);
  if (r.practice) xp = Math.floor(xp / 3);
  prof.xp += xp;
  flags.xpGained = xp;
  flags.levelAfter = levelForXp(prof.xp).level;
  flags.newAchievements = checkAchievements(levelIds);
  cosCache = null;
  const after = unlockedCosmetics(s, levelIds);
  flags.newCosmetics = after.filter((id) => !before.cos.has(id));
  persist();
  return flags;
}

// ------------------------------------------------------------------ cosmetics / calibration

/** Equipped cosmetics, falling back to defaults for anything not (or no longer) unlocked. */
export function currentCosmetics(levelIds: readonly string[]): CosmeticsChoice {
  const s = getSave();
  const c = s.profile.cosmetics;
  return {
    skin: isCosmeticUnlocked(s, levelIds, c.skin) ? c.skin : DEFAULT_COSMETICS.skin,
    trail: isCosmeticUnlocked(s, levelIds, c.trail) ? c.trail : DEFAULT_COSMETICS.trail,
    hue: isCosmeticUnlocked(s, levelIds, 'hue') ? c.hue : -1,
    death: c.death && isCosmeticUnlocked(s, levelIds, c.death) ? c.death : 'shatter',
    sfx: c.sfx && isCosmeticUnlocked(s, levelIds, c.sfx) ? c.sfx : 'classic',
  };
}

let cosCache: CosmeticsChoice | null = null;
/** Cached currentCosmetics() for per-frame use (refreshed after runs and equips). */
export function equippedCosmetics(levelIds: readonly string[]): CosmeticsChoice {
  return (cosCache ??= currentCosmetics(levelIds));
}

export function equipCosmetics(patch: Partial<CosmeticsChoice>, levelIds: readonly string[]): string[] {
  cosCache = null;
  const p = getProfile();
  p.cosmetics = { ...p.cosmetics, ...patch };
  const earned = checkAchievements(levelIds);
  persist();
  return earned;
}

export function markCalibrated(prompted = true): void {
  const p = getProfile();
  p.calibrated = true;
  p.calibrationPrompted = p.calibrationPrompted || prompted;
  persist();
}

export function markCalibrationPrompted(): void {
  getProfile().calibrationPrompted = true;
  persist();
}
