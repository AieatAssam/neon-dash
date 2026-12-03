/**
 * Rewards catalogue: player skins, trails, the hue picker, achievements and
 * the XP curve. Unlock conditions are pure functions of the save, tied to skill
 * (ranks, combos, PERFECTs) and exploration (shards, levels, the daily remix).
 *
 * The renderer reads the equipped choice through ViewState.cosmetics
 * ({ skin, trail, hue }); ids here are the contract.
 */
import type { Rank } from '../sim/events';
import type { SaveData } from './progress';
import { LEVELS } from '../levels/index';

export type SkinId = 'core' | 'prism' | 'glitch' | 'halo' | 'fang' | 'ghost' | 'nova' | 'vector' | 'crown' | 'circuit' | 'eclipse';
export type TrailId = 'ribbon' | 'sparks' | 'pixels' | 'comet' | 'rainbow' | 'laser' | 'chord' | 'static' | 'aurora';
/** Death effect styles (ViewState.cosmetics.death; renderers fall back to 'shatter'). */
export type DeathFxId = 'shatter' | 'pixel' | 'implode' | 'confetti';
/** Jump/land SFX packs (applied only when the audio engine exposes packs). */
export type SfxPackId = 'classic' | 'chip' | 'clap';

export interface CosmeticsChoice {
  skin: string;
  trail: string;
  /** Player tint hue in degrees 0..359; -1 = stock (per-mode colours). */
  hue: number;
  /** v3 (optional): death effect style and SFX pack. */
  death?: string;
  sfx?: string;
}

export const DEFAULT_COSMETICS: CosmeticsChoice = { skin: 'core', trail: 'ribbon', hue: -1, death: 'shatter', sfx: 'classic' };

type Test = (s: SaveData, levelIds: readonly string[]) => boolean;

export interface CosmeticItem {
  id: string;
  kind: 'skin' | 'trail' | 'hue' | 'death' | 'sfx';
  name: string;
  /** Flavour line shown in the locker. */
  blurb: string;
  /** How to earn it (shown while locked). */
  how: (levelIds: readonly string[], levelName: (id: string) => string) => string;
  test: Test;
  /** Bought with volts (also needs player level `minLevel`); `test` then checks ownership. */
  price?: number;
  minLevel?: number;
}

// ------------------------------------------------------------------ helpers

const RANKS: Rank[] = ['C', 'B', 'A', 'S', 'S+'];
const isCampaign = (id: string) => !id.startsWith('daily') && !id.startsWith('endless') && !id.startsWith('remix');
const campaign = (s: SaveData) => Object.entries(s.levels).filter(([id]) => isCampaign(id)).map(([, p]) => p);
const popcount = (n: number) => ((n & 1) + ((n >> 1) & 1) + ((n >> 2) & 1));


export const metaStats = {
  cleared: (s: SaveData) => campaign(s).filter((p) => p.clears > 0).length,
  rankAtLeast: (s: SaveData, r: Rank) => campaign(s).some((p) => p.bestRank !== null && RANKS.indexOf(p.bestRank) >= RANKS.indexOf(r)),
  fullShardSet: (s: SaveData) => campaign(s).some((p) => (p.shards & 7) === 7),
  totalShards: (s: SaveData) => campaign(s).reduce((a, p) => a + popcount(p.shards), 0),
  maxProgress: (s: SaveData) => campaign(s).reduce((a, p) => Math.max(a, p.clears ? 1 : p.bestProgress), 0),
  levelCleared: (s: SaveData, id: string | undefined) => !!id && (s.levels[id]?.clears ?? 0) > 0,
  /** The boss level (registry `boss: true`, else id final-frequency) cleared. */
  bossDefeated: (s: SaveData) => BOSS_IDS().some((id) => (s.levels[id]?.clears ?? 0) > 0),
  missionsDone: (s: SaveData) => Object.values(s.profile.missions ?? {}).reduce((a, m) => a + popcount(m), 0),
  sealed: (s: SaveData, bit: number) => campaign(s).some((p) => ((p.seals ?? 0) & bit) !== 0),
};

/** Boss level ids from the registry (`boss: true`), defaulting to the planned finale id. */
function BOSS_IDS(): string[] {
  const ids = (LEVELS as unknown as Array<{ id: string; boss?: unknown }>).filter((l) => l.boss === true).map((l) => l.id);
  return ids.length ? ids : ['final-frequency'];
}
const owned = (id: string): Test => (s) => (s.profile.owned ?? []).includes(id);

// ------------------------------------------------------------------ catalogue

export const COSMETICS: CosmeticItem[] = [
  { id: 'core', kind: 'skin', name: 'CORE', blurb: 'The stock cube. Clean lines, loud glow.', how: () => 'Unlocked', test: () => true },
  { id: 'prism', kind: 'skin', name: 'PRISM', blurb: 'Faceted glass that splits the light.', how: () => 'Clear any level', test: (s) => metaStats.cleared(s) >= 1 },
  { id: 'ghost', kind: 'skin', name: 'GHOST', blurb: 'Half there. Leaves an afterimage on every beat.', how: () => 'Reach a 50 combo', test: (s) => s.profile.bestCombo >= 50 },
  { id: 'glitch', kind: 'skin', name: 'GLITCH', blurb: 'Scanline-torn and channel-split.', how: () => 'Land 100 PERFECTs in total', test: (s) => s.profile.totals.perfects >= 100 },
  { id: 'halo', kind: 'skin', name: 'HALO', blurb: 'A ring that orbits on the downbeat.', how: () => 'Get an S rank on any level', test: (s) => metaStats.rankAtLeast(s, 'S') },
  { id: 'nova', kind: 'skin', name: 'NOVA', blurb: 'A star core that flares in overdrive.', how: () => 'Collect all 3 shards in one level', test: (s) => metaStats.fullShardSet(s) },
  {
    id: 'fang', kind: 'skin', name: 'FANG', blurb: 'Serrated edges. Not friendly.',
    how: (ids, name) => (ids.length >= 2 ? `Clear ${name(ids[1])}` : 'Clear 2 levels'),
    test: (s, ids) => (ids.length >= 2 ? metaStats.levelCleared(s, ids[1]) : metaStats.cleared(s) >= 2),
  },
  { id: 'vector', kind: 'skin', name: 'VECTOR', blurb: 'Pure wireframe, oscilloscope green.', how: () => 'Play the Daily Remix 3 days in a row', test: (s) => s.profile.daily.bestStreak >= 3 },

  { id: 'ribbon', kind: 'trail', name: 'RIBBON', blurb: 'A smooth neon ribbon.', how: () => 'Unlocked', test: () => true },
  { id: 'sparks', kind: 'trail', name: 'SPARKS', blurb: 'Sparks shed on every step.', how: () => 'Reach 50% on any level', test: (s) => metaStats.maxProgress(s) >= 0.5 },
  { id: 'pixels', kind: 'trail', name: 'PIXELS', blurb: 'Square crumbs that blink out on the beat.', how: () => 'Play 100 attempts', test: (s) => s.profile.totals.attempts >= 100 },
  { id: 'comet', kind: 'trail', name: 'COMET', blurb: 'A long burning tail.', how: () => 'Clear 3 different levels', test: (s) => metaStats.cleared(s) >= 3 },
  { id: 'laser', kind: 'trail', name: 'LASER', blurb: 'A hard, thin beam.', how: () => 'Collect 9 shards in total', test: (s) => metaStats.totalShards(s) >= 9 },
  { id: 'rainbow', kind: 'trail', name: 'RAINBOW', blurb: 'Every colour at once.', how: () => 'Get an S+ rank on any level', test: (s) => metaStats.rankAtLeast(s, 'S+') },

  // wave 2: content-tied rewards
  { id: 'crown', kind: 'skin', name: 'CROWN', blurb: 'Taken from the Conductor. Pulses on every downbeat.', how: () => 'Defeat the boss of FINAL FREQUENCY', test: (s) => metaStats.bossDefeated(s) },
  { id: 'chord', kind: 'trail', name: 'CHORD', blurb: 'Three stacked beams, one per chord tone.', how: () => 'Full combo (no MISS or OFF) on any level', test: (s) => s.profile.totals.fullCombos >= 1 },
  // wave 2: bought with volts from missions and daily quests
  { id: 'circuit', kind: 'skin', name: 'CIRCUIT', blurb: 'Traces light up as you land.', how: () => '150 volts · player level 3', price: 150, minLevel: 3, test: owned('circuit') },
  { id: 'eclipse', kind: 'skin', name: 'ECLIPSE', blurb: 'A black core with a burning rim.', how: () => '300 volts · player level 6', price: 300, minLevel: 6, test: owned('eclipse') },
  { id: 'static', kind: 'trail', name: 'STATIC', blurb: 'Crackling noise that settles on the beat.', how: () => '120 volts', price: 120, test: owned('static') },
  { id: 'aurora', kind: 'trail', name: 'AURORA', blurb: 'A slow curtain of colour.', how: () => '250 volts · player level 5', price: 250, minLevel: 5, test: owned('aurora') },

  { id: 'shatter', kind: 'death', name: 'SHATTER', blurb: 'The classic: glass everywhere.', how: () => 'Unlocked', test: () => true },
  { id: 'implode', kind: 'death', name: 'IMPLODE', blurb: 'Collapses to a point, then a ring.', how: () => 'Clear 3 different levels', test: (s) => metaStats.cleared(s) >= 3 },
  { id: 'pixel', kind: 'death', name: 'PIXEL', blurb: 'Breaks into square crumbs.', how: () => '100 volts', price: 100, test: owned('pixel') },
  { id: 'confetti', kind: 'death', name: 'CONFETTI', blurb: 'If you have to go, go loud.', how: () => '200 volts · player level 4', price: 200, minLevel: 4, test: owned('confetti') },

  { id: 'classic', kind: 'sfx', name: 'CLASSIC', blurb: 'The stock jump and land sounds.', how: () => 'Unlocked', test: () => true },
  { id: 'chip', kind: 'sfx', name: 'CHIP', blurb: '8-bit blips tuned to the chord.', how: () => '80 volts', price: 80, test: owned('chip') },
  { id: 'clap', kind: 'sfx', name: 'CLAP', blurb: 'Every jump is a hand clap.', how: () => 'All PERFECT on any level', test: (s) => metaStats.sealed(s, 2) },

  { id: 'hue', kind: 'hue', name: 'HUE SHIFT', blurb: 'Recolour your runner.', how: () => 'Reach player level 3', test: (s) => levelForXp(s.profile.xp).level >= 3 },
];

export const SKINS = COSMETICS.filter((c) => c.kind === 'skin');
export const TRAILS = COSMETICS.filter((c) => c.kind === 'trail');
export const DEATH_FX = COSMETICS.filter((c) => c.kind === 'death');
export const SFX_PACKS = COSMETICS.filter((c) => c.kind === 'sfx');

/** Why a priced item cannot be bought yet ('' = buyable now). */
export function buyBlocker(s: SaveData, item: CosmeticItem): string {
  if (!item.price) return 'not for sale';
  if ((s.profile.owned ?? []).includes(item.id)) return 'owned';
  if (item.minLevel && levelForXp(s.profile.xp).level < item.minLevel) return `needs player level ${item.minLevel}`;
  if ((s.profile.volts ?? 0) < item.price) return `${item.price - (s.profile.volts ?? 0)} more volts`;
  return '';
}

// ------------------------------------------------------------------ titles

export interface Title { id: string; name: string; how: string; rank: number; test: Test }

/** Profile titles, shown on results and the share card. Higher rank = shown first when automatic. */
export const TITLES: Title[] = [
  { id: 'rookie', name: 'ROOKIE', how: 'Everyone starts here', rank: 0, test: () => true },
  { id: 'regular', name: 'REGULAR', how: 'Play the Daily Remix 3 days in a row', rank: 2, test: (s) => s.profile.daily.bestStreak >= 3 },
  { id: 'on-the-grid', name: 'ON THE GRID', how: 'Get an A rank', rank: 3, test: (s) => metaStats.rankAtLeast(s, 'A') },
  { id: 'pacemaker', name: 'PACEMAKER', how: 'Beat your own ghost', rank: 4, test: (s) => (s.profile.ghostWins ?? 0) >= 1 },
  { id: 'quest-runner', name: 'QUEST RUNNER', how: 'Finish all daily quests 3 days in a row', rank: 5, test: (s) => (s.profile.quests?.bestStreak ?? 0) >= 3 },
  { id: 'shard-hunter', name: 'SHARD HUNTER', how: 'Collect 9 shards', rank: 6, test: (s) => metaStats.totalShards(s) >= 9 },
  { id: 'in-the-pocket', name: 'IN THE POCKET', how: 'Get an S rank', rank: 7, test: (s) => metaStats.rankAtLeast(s, 'S') },
  { id: 'mission-control', name: 'MISSION CONTROL', how: 'Complete 12 missions', rank: 8, test: (s) => metaStats.missionsDone(s) >= 12 },
  { id: 'unbroken', name: 'UNBROKEN', how: 'Full combo a level', rank: 9, test: (s) => s.profile.totals.fullCombos >= 1 },
  { id: 'high-voltage', name: 'HIGH VOLTAGE', how: 'Earn 1,000 volts', rank: 10, test: (s) => (s.profile.voltsEarned ?? 0) >= 1000 },
  { id: 'metronome', name: 'METRONOME', how: 'Get an S+ rank', rank: 11, test: (s) => metaStats.rankAtLeast(s, 'S+') },
  { id: 'night-owl', name: 'NIGHT OWL', how: 'Find and clear the secret level', rank: 12, test: (s) => (LEVELS as unknown as Array<{ id: string; secret?: unknown }>).some((l) => l.secret === true && (s.levels[l.id]?.clears ?? 0) > 0) },
  { id: 'conductor-slayer', name: 'CONDUCTOR SLAYER', how: 'Defeat the boss of FINAL FREQUENCY', rank: 13, test: (s) => metaStats.bossDefeated(s) },
  { id: 'perfect-pitch', name: 'PERFECT PITCH', how: 'All PERFECT on any level', rank: 14, test: (s) => metaStats.sealed(s, 2) },
];

export function earnedTitles(s: SaveData, levelIds: readonly string[]): Title[] {
  return TITLES.filter((t) => { try { return t.test(s, levelIds); } catch { return false; } });
}

/** The title shown for the player: the equipped one if still earned, else the best earned. */
export function currentTitle(s: SaveData, levelIds: readonly string[]): Title {
  const earned = earnedTitles(s, levelIds);
  const eq = s.profile.title ? earned.find((t) => t.id === s.profile.title) : undefined;
  return eq ?? earned.reduce((a, t) => (t.rank > a.rank ? t : a), TITLES[0]);
}

export function isCosmeticUnlocked(s: SaveData, levelIds: readonly string[], id: string): boolean {
  const c = COSMETICS.find((x) => x.id === id);
  if (!c) return false;
  try { return c.test(s, levelIds); } catch { return false; }
}

export function unlockedCosmetics(s: SaveData, levelIds: readonly string[]): string[] {
  return COSMETICS.filter((c) => isCosmeticUnlocked(s, levelIds, c.id)).map((c) => c.id);
}

// ------------------------------------------------------------------ XP

/** Level n needs 250 * n * (n - 1) total XP (lvl 2 at 500, 3 at 1500, 4 at 3000...). */
export function xpForLevel(level: number): number {
  return 250 * level * (level - 1);
}

export function levelForXp(xp: number): { level: number; into: number; span: number } {
  let level = 1;
  while (xp >= xpForLevel(level + 1) && level < 99) level++;
  const base = xpForLevel(level);
  return { level, into: xp - base, span: xpForLevel(level + 1) - base };
}

// ------------------------------------------------------------------ achievements

export interface Achievement {
  id: string;
  name: string;
  desc: string;
  test: Test;
}

export const ACHIEVEMENTS: Achievement[] = [
  { id: 'first-run', name: 'FIRST DROP', desc: 'Finish your first attempt', test: (s) => s.profile.totals.attempts + s.profile.totals.practiceClears >= 1 },
  { id: 'halfway', name: 'HALFWAY THERE', desc: 'Reach 50% on any level', test: (s) => metaStats.maxProgress(s) >= 0.5 },
  { id: 'first-clear', name: 'LIGHTS UP', desc: 'Clear a level', test: (s) => metaStats.cleared(s) >= 1 },
  { id: 'rank-a', name: 'ON THE GRID', desc: 'Get an A rank or better', test: (s) => metaStats.rankAtLeast(s, 'A') },
  { id: 'rank-s', name: 'IN THE POCKET', desc: 'Get an S rank', test: (s) => metaStats.rankAtLeast(s, 'S') },
  { id: 'rank-splus', name: 'HUMAN METRONOME', desc: 'Get an S+ rank', test: (s) => metaStats.rankAtLeast(s, 'S+') },
  { id: 'combo-25', name: 'CHAIN REACTION', desc: 'Reach a 25 combo', test: (s) => s.profile.bestCombo >= 25 },
  { id: 'combo-50', name: 'LOCKED IN', desc: 'Reach a 50 combo', test: (s) => s.profile.bestCombo >= 50 },
  { id: 'combo-100', name: 'UNBROKEN', desc: 'Reach a 100 combo', test: (s) => s.profile.bestCombo >= 100 },
  { id: 'perfect-100', name: 'SHARP EARS', desc: 'Land 100 PERFECTs', test: (s) => s.profile.totals.perfects >= 100 },
  { id: 'perfect-1000', name: 'ATOMIC CLOCK', desc: 'Land 1,000 PERFECTs', test: (s) => s.profile.totals.perfects >= 1000 },
  { id: 'shard-1', name: 'SHINY', desc: 'Collect a shard', test: (s) => metaStats.totalShards(s) >= 1 },
  { id: 'shard-set', name: 'FULL SET', desc: 'Collect all 3 shards in one level', test: (s) => metaStats.fullShardSet(s) },
  { id: 'overdrive', name: 'OVERDRIVE', desc: 'Fill the hype meter', test: (s) => s.profile.totals.overdrives >= 1 },
  { id: 'flawless', name: 'FLAWLESS', desc: 'Clear a level with no misses', test: (s) => s.profile.totals.fullCombos >= 1 },
  { id: 'so-close', name: 'SO CLOSE', desc: 'Fall at 90% or further', test: (s) => s.profile.totals.soClose >= 1 },
  { id: 'practice', name: 'REHEARSAL', desc: 'Clear a level in practice', test: (s) => s.profile.totals.practiceClears >= 1 },
  { id: 'attempts-100', name: 'STUBBORN', desc: 'Play 100 attempts', test: (s) => s.profile.totals.attempts >= 100 },
  { id: 'attempts-500', name: 'RELENTLESS', desc: 'Play 500 attempts', test: (s) => s.profile.totals.attempts >= 500 },
  { id: 'explorer', name: 'TOURIST', desc: 'Try every level', test: (s, ids) => ids.length > 0 && ids.every((id) => (s.levels[id]?.attempts ?? 0) + (s.levels[id]?.clears ?? 0) > 0) },
  { id: 'daily', name: 'DAILY DOSE', desc: 'Play a Daily Remix', test: (s) => s.profile.daily.lastDay !== null },
  { id: 'streak-3', name: 'REGULAR', desc: 'Play the Daily Remix 3 days in a row', test: (s) => s.profile.daily.bestStreak >= 3 },
  { id: 'dressed', name: 'FRESH FIT', desc: 'Equip a new skin or trail', test: (s) => s.profile.cosmetics.skin !== 'core' || s.profile.cosmetics.trail !== 'ribbon' },
];

export function achievementById(id: string): Achievement | undefined {
  return ACHIEVEMENTS.find((a) => a.id === id);
}

export function cosmeticById(id: string): CosmeticItem | undefined {
  return COSMETICS.find((c) => c.id === id);
}
