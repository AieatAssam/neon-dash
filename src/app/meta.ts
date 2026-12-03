/**
 * Wave-2 meta progression on top of progress.recordRun(): missions, volts,
 * daily quests, titles, ghost wins, the session summary and the NEXT GOAL line.
 * `recordMeta()` is called once per finished attempt, right after recordRun().
 */
import type { RunResults } from '../sim/events';
import type { Level } from '../sim/level';
import { LEVELS } from '../levels/index';
import { currentTitle, earnedTitles, cosmeticById, buyBlocker, COSMETICS, levelForXp, xpForLevel, type CosmeticItem } from './cosmetics';
import { missionDone, missionsFor, popcount, type Mission, type RunTracker } from './missions';
import { campaignShards, dayKey, getSave, isLevelUnlocked, levelProgress, persist, RANK_ORDER, secretRule, UNLOCK_PROGRESS, type LevelProgress } from './progress';
import { applyQuestFacts, questDef, rollQuests, type QuestId } from './quests';
import { RANKS } from '../sim/constants';

const ACC_FOR_RANK: Record<string, number> = Object.fromEntries(RANKS.map((r) => [r.rank, r.min]));

export interface MetaFlags {
  /** Missions completed by this run (first time). */
  missions: Mission[];
  questsDone: QuestId[];
  questSetDone: boolean;
  volts: number;
  newTitles: string[];
  beatGhost: boolean;
}

export function emptyMeta(): MetaFlags {
  return { missions: [], questsDone: [], questSetDone: false, volts: 0, newTitles: [], beatGhost: false };
}

const isCampaign = (id: string) => LEVELS.some((l) => l.id === id);
const anyClear = () => Object.entries(getSave().levels).some(([id, p]) => isCampaign(id) && p.clears > 0);

/** Mark the titles already earned as seen (boot: no announcement for old progress). */
export function seedTitlesSeen(levelIds: readonly string[]): void {
  const s = getSave();
  const seen = new Set(s.profile.titlesSeen);
  let dirty = false;
  for (const t of earnedTitles(s, levelIds)) if (!seen.has(t.id)) { s.profile.titlesSeen.push(t.id); dirty = true; }
  if (dirty) persist();
}

export interface MetaContext {
  level: Level;
  kind: string;
  tracker: RunTracker;
  /** Score of the ghost raced this run (null when none). */
  ghostScore: number | null;
  ghostCompleted: boolean;
  newBest: boolean;
  endlessStage: number;
  levelIds: readonly string[];
}

export function recordMeta(r: RunResults, ctx: MetaContext): MetaFlags {
  const s = getSave();
  const p = s.profile;
  const out = emptyMeta();
  // missions (campaign levels, normal mode)
  if (isCampaign(r.levelId) && !r.practice) {
    const ms = missionsFor(r.levelId, ctx.level);
    let mask = p.missions[r.levelId] ?? 0;
    for (const m of ms) {
      if (mask & (1 << m.index)) continue;
      if (missionDone(m, r, ctx.tracker)) {
        mask |= 1 << m.index;
        out.missions.push(m);
        out.volts += m.volts;
      }
    }
    p.missions[r.levelId] = mask;
  }
  // ghost: a completed run that out-scores the ghost (or goes further than a ghost that died)
  if (!r.practice && ctx.ghostScore !== null) {
    out.beatGhost = r.completed && (!ctx.ghostCompleted || r.score > ctx.ghostScore);
    if (out.beatGhost) p.ghostWins++;
  }
  // daily quests
  const q = applyQuestFacts(p.quests, dayKey(), anyClear(), {
    levelId: r.levelId, kind: ctx.kind, practice: r.practice, completed: r.completed,
    perfects: ctx.tracker.perfects, shards: ctx.tracker.shardsCollected, maxCombo: r.maxCombo,
    overdrives: ctx.tracker.overdrives, missionsDone: out.missions.length, beatGhost: out.beatGhost,
    newBest: ctx.newBest, endlessStage: ctx.endlessStage,
  });
  out.questsDone = q.completed;
  out.questSetDone = q.setDone;
  out.volts += q.volts;
  p.volts += out.volts;
  p.voltsEarned += out.volts;
  // titles
  const seen = new Set(p.titlesSeen);
  for (const t of earnedTitles(s, ctx.levelIds)) {
    if (!seen.has(t.id)) { p.titlesSeen.push(t.id); out.newTitles.push(t.id); }
  }
  persist();
  return out;
}

/** Today's quests (rolled over to today), for the menu. */
export function todaysQuests(): { ids: QuestId[]; labels: string[]; progress: number[]; targets: number[]; done: boolean[]; streak: number; bestStreak: number; allDone: boolean } {
  const p = getSave().profile;
  const day = dayKey();
  const before = p.quests.day;
  rollQuests(p.quests, day, anyClear());
  if (before !== p.quests.day) persist();
  const q = p.quests;
  const done = q.ids.map((_, i) => !!(q.paid & (1 << i)));
  return {
    ids: q.ids, labels: q.ids.map((id) => questDef(id).label), progress: q.progress.slice(),
    targets: q.ids.map((id) => questDef(id).target), done,
    streak: q.lastFull === day || q.streak === 0 ? q.streak : q.streak, bestStreak: q.bestStreak, allDone: done.every(Boolean),
  };
}

export function missionMask(levelId: string): number {
  return getSave().profile.missions[levelId] ?? 0;
}

export function playerTitle(levelIds: readonly string[]): string {
  return currentTitle(getSave(), levelIds).name;
}

/** Buy a volts item. Returns '' on success, else the reason. */
export function buyCosmetic(id: string): string {
  const s = getSave();
  const it = cosmeticById(id);
  if (!it) return 'unknown item';
  const why = buyBlocker(s, it);
  if (why) return why;
  s.profile.volts -= it.price!;
  s.profile.owned.push(id);
  persist();
  return '';
}

export function equipTitle(id: string | null): void {
  getSave().profile.title = id;
  persist();
}

// ------------------------------------------------------------------ NEXT GOAL

export interface NextGoal { text: string; levelId?: string }

/**
 * The single most attainable next thing (honest: every line is true and
 * reachable). Order: a near unlock, a near rank, ghost beat, a mission on
 * this level, the secret level, cheapest volts item, a quest.
 */
export function nextGoal(levelIds: readonly string[], focus?: { levelId: string; results?: RunResults | null; ghostScore?: number | null }): NextGoal | null {
  const s = getSave();
  const all = s.levels;
  const name = (id: string) => LEVELS.find((l) => l.id === id)?.name ?? id;
  const lines: Array<{ w: number; g: NextGoal }> = [];
  // 1) unlock the next level (progress gap)
  const open = levelIds.filter((id) => !secretRule(id));
  for (let i = 1; i < open.length; i++) {
    if (isLevelUnlocked(levelIds, open[i], all)) continue;
    const prev = levelProgress(all, open[i - 1]);
    const gap = Math.max(0, UNLOCK_PROGRESS - prev.bestProgress);
    lines.push({ w: 1 + gap * 10, g: { text: `Reach ${Math.round(UNLOCK_PROGRESS * 100)}% on ${name(open[i - 1])} to unlock ${name(open[i])} (best ${Math.floor(prev.bestProgress * 100)}%)`, levelId: open[i - 1] } });
    break;
  }
  // 2) secret level by shards
  for (const id of levelIds) {
    const rule = secretRule(id);
    if (!rule || isLevelUnlocked(levelIds, id, all)) continue;
    const have = campaignShards(levelIds, all);
    const need = rule.shards - have;
    lines.push({ w: need <= 3 ? 1.2 : 4 + need * 0.3, g: { text: `${need} more shard${need === 1 ? '' : 's'} unlock${need === 1 ? 's' : ''} ${need <= 3 ? name(id) : 'a secret level'}` } });
  }
  // 3) results-specific: rank, ghost, missions on the focused level
  const f = focus?.levelId;
  const r = focus?.results;
  if (f && r && r.completed && !r.practice && r.rank && r.rank !== 'S+') {
    const idx = RANK_ORDER.indexOf(r.rank);
    const nextRank = RANK_ORDER[idx + 1];
    const need = ACC_FOR_RANK[nextRank];
    if (need !== undefined) {
      const judged = r.counts.perfect + r.counts.great + r.counts.ok + r.counts.miss;
      const w = r.counts.perfect + 0.75 * r.counts.great + 0.35 * r.counts.ok;
      // how many GREATs/OKs/MISSes turned PERFECT reach the target? (each conversion gains its weight gap)
      const gaps = [...Array(r.counts.miss).fill(1), ...Array(r.counts.ok).fill(0.65), ...Array(r.counts.great).fill(0.25)];
      let acc = w;
      let k = 0;
      while (judged && acc / judged < need && k < gaps.length) acc += gaps[k++];
      const missRule = nextRank === 'S+' && r.counts.miss > 0;
      if (judged && acc / judged >= need && k > 0 && k <= 12) {
        lines.push({ w: 1 + k * 0.15, g: { text: missRule ? `${nextRank} needs no MISS and ${k} more PERFECT${k === 1 ? '' : 's'}` : `${nextRank} rank needs ${k} more PERFECT${k === 1 ? '' : 's'} (instead of ${r.counts.miss ? 'misses' : 'GREATs'})`, levelId: f } });
      }
    }
  }
  if (f && r && focus?.ghostScore && !r.practice) {
    const d = focus.ghostScore - r.score;
    if (d > 0 && d < 15000) lines.push({ w: 1.3 + d / 8000, g: { text: `Beat your ghost by ${d.toLocaleString('en-US')}`, levelId: f } });
  }
  if (f && isCampaign(f)) {
    const ms = missionsFor(f, null);
    const mask = s.profile.missions[f] ?? 0;
    const todo = ms.find((m) => !(mask & (1 << m.index)));
    if (todo) lines.push({ w: 2, g: { text: `Mission: ${todo.label} (+${todo.volts} volts)`, levelId: f } });
  }
  // 4) cheapest volts item within reach
  const items = COSMETICS.filter((c): c is CosmeticItem & { price: number } => !!c.price && !s.profile.owned.includes(c.id));
  const lv = levelForXp(s.profile.xp).level;
  const buyable = items.filter((c) => !c.minLevel || c.minLevel <= lv).sort((a, b) => a.price - b.price)[0];
  if (buyable) {
    const need = buyable.price - s.profile.volts;
    lines.push({ w: need <= 0 ? 0.8 : 3 + need / 60, g: { text: need <= 0 ? `You can buy ${buyable.name} in the Locker` : `${need} more volts for ${buyable.name}` } });
  }
  // 5) player level
  const into = levelForXp(s.profile.xp);
  const toNext = xpForLevel(into.level + 1) - s.profile.xp;
  if (toNext < 400) lines.push({ w: 2.5, g: { text: `${toNext} XP to player level ${into.level + 1}` } });
  lines.sort((a, b) => a.w - b.w);
  return lines[0]?.g ?? null;
}

// ------------------------------------------------------------------ session

export interface SessionAttempt { levelId: string; progress: number; perfectRate: number; completed: boolean }

/** In-memory session log (never persisted). */
export const session = {
  attempts: [] as SessionAttempt[],
  shownAt: 0,
  startBest: new Map<string, LevelProgress>(),
  note(levelId: string, r: RunResults, before: LevelProgress): void {
    if (r.practice) return;
    if (!this.startBest.has(levelId)) this.startBest.set(levelId, before);
    const judged = r.counts.perfect + r.counts.great + r.counts.ok + r.counts.miss + r.counts.off;
    this.attempts.push({ levelId, progress: r.progress, perfectRate: judged ? r.counts.perfect / judged : 0, completed: r.completed });
  },
};

export interface SessionSummary {
  attempts: number;
  levels: Array<{ id: string; name: string; from: number; to: number; cleared: boolean }>;
  perfectFirst: number;
  perfectLast: number;
  trend: 'up' | 'down' | 'flat';
}

/** A summary once at least 10 attempts happened since the last summary; null otherwise. */
export function takeSessionSummary(levelIds: readonly string[]): SessionSummary | null {
  const a = session.attempts.slice(session.shownAt);
  if (a.length < 10) return null;
  session.shownAt = session.attempts.length;
  const all = getSave().levels;
  const levels = [...new Set(a.map((x) => x.levelId))].map((id) => {
    const start = session.startBest.get(id);
    const now = levelProgress(all, id);
    return { id, name: LEVELS.find((l) => l.id === id)?.name ?? id, from: start ? (start.clears ? 1 : start.bestProgress) : 0, to: now.clears ? 1 : now.bestProgress, cleared: now.clears > (start?.clears ?? 0) };
  }).sort((x, y) => (y.to - y.from) - (x.to - x.from)).slice(0, 3);
  const n = Math.max(1, Math.floor(a.length / 3));
  const avg = (xs: SessionAttempt[]) => xs.reduce((s2, x) => s2 + x.perfectRate, 0) / Math.max(1, xs.length);
  const first = avg(a.slice(0, n));
  const last = avg(a.slice(-n));
  void levelIds;
  return { attempts: a.length, levels, perfectFirst: first, perfectLast: last, trend: last - first > 0.03 ? 'up' : first - last > 0.03 ? 'down' : 'flat' };
}

export { popcount };
