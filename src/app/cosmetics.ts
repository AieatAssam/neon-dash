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

export type SkinId = 'core' | 'prism' | 'glitch' | 'halo' | 'fang' | 'ghost' | 'nova' | 'vector';
export type TrailId = 'ribbon' | 'sparks' | 'pixels' | 'comet' | 'rainbow' | 'laser';

export interface CosmeticsChoice {
  skin: string;
  trail: string;
  /** Player tint hue in degrees 0..359; -1 = stock (per-mode colours). */
  hue: number;
}

export const DEFAULT_COSMETICS: CosmeticsChoice = { skin: 'core', trail: 'ribbon', hue: -1 };

type Test = (s: SaveData, levelIds: readonly string[]) => boolean;

export interface CosmeticItem {
  id: string;
  kind: 'skin' | 'trail' | 'hue';
  name: string;
  /** Flavour line shown in the locker. */
  blurb: string;
  /** How to earn it (shown while locked). */
  how: (levelIds: readonly string[], levelName: (id: string) => string) => string;
  test: Test;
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
};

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

  { id: 'hue', kind: 'hue', name: 'HUE SHIFT', blurb: 'Recolour your runner.', how: () => 'Reach player level 3', test: (s) => levelForXp(s.profile.xp).level >= 3 },
];

export const SKINS = COSMETICS.filter((c) => c.kind === 'skin');
export const TRAILS = COSMETICS.filter((c) => c.kind === 'trail');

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
