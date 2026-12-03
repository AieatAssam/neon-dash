/**
 * DAILY QUESTS: three small goals per local day, picked by a seed from the
 * date (the same three for everyone on that day). Honest by design:
 * - nothing expires mid-session or is lost: progress just starts fresh on a new day;
 * - no timers, no "come back in 3h", no paid skips;
 * - the streak counts days with all three done; missing a day restarts it
 *   (bestStreak is kept), and nothing else is taken away.
 * Each quest pays QUEST_VOLTS; finishing all three pays QUEST_SET_VOLTS.
 */
import { hashString, mulberry32 } from '../sim/rng';

export type QuestId =
  | 'perfects' | 'daily' | 'practiceThenNormal' | 'shards' | 'combo' | 'mission' | 'remix'
  | 'overdrive' | 'attempts' | 'ghost' | 'newBest' | 'endless';

export interface QuestDef { id: QuestId; label: string; target: number; needsClear?: boolean }

export const QUESTS: QuestDef[] = [
  { id: 'perfects', label: 'Land 150 PERFECTs', target: 150 },
  { id: 'daily', label: 'Play the Daily Remix', target: 1 },
  { id: 'practiceThenNormal', label: 'Clear a level in practice, then play it in normal', target: 1 },
  { id: 'shards', label: 'Collect 2 shards', target: 2 },
  { id: 'combo', label: 'Reach a 30 combo', target: 30 },
  { id: 'mission', label: 'Complete a level mission', target: 1 },
  { id: 'remix', label: 'Play a Remix of a cleared level', target: 1, needsClear: true },
  { id: 'overdrive', label: 'Trigger OVERDRIVE 3 times', target: 3 },
  { id: 'attempts', label: 'Finish 15 attempts', target: 15 },
  { id: 'ghost', label: 'Beat your ghost on any level', target: 1, needsClear: true },
  { id: 'newBest', label: 'Set a new best % or score', target: 1 },
  { id: 'endless', label: 'Reach stage 3 in Endless', target: 1 },
];

export const QUEST_VOLTS = 30;
export const QUEST_SET_VOLTS = 40;

export interface QuestState {
  day: string | null;
  ids: QuestId[];
  progress: number[];
  /** Bitmask of quests whose reward was paid. */
  paid: number;
  setPaid: boolean;
  streak: number;
  bestStreak: number;
  /** Last day all three were done. */
  lastFull: string | null;
  /** Levels cleared in practice today (for practiceThenNormal). */
  practiced: string[];
}

export function emptyQuests(): QuestState {
  return { day: null, ids: [], progress: [], paid: 0, setPaid: false, streak: 0, bestStreak: 0, lastFull: null, practiced: [] };
}

/** The three quests for a date key (deterministic). `anyClear` hides quests that need a cleared level. */
export function questsForDay(day: string, anyClear: boolean): QuestId[] {
  const pool = QUESTS.filter((q) => anyClear || !q.needsClear).map((q) => q.id);
  const r = mulberry32(hashString(`quests:${day}`));
  const out: QuestId[] = [];
  while (out.length < 3 && pool.length) out.push(pool.splice(Math.floor(r() * pool.length), 1)[0]);
  return out;
}

export function questDef(id: QuestId): QuestDef {
  return QUESTS.find((q) => q.id === id)!;
}

function prevDay(key: string): string {
  const [y, m, d] = key.split('-').map(Number);
  const t = new Date(y, m - 1, d - 1);
  return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`;
}

/** Roll the quest state over to `day` (new set, progress reset; streak kept if alive). */
export function rollQuests(q: QuestState, day: string, anyClear: boolean): void {
  if (q.day === day && q.ids.length === 3) return;
  q.day = day;
  q.ids = questsForDay(day, anyClear);
  q.progress = [0, 0, 0];
  q.paid = 0;
  q.setPaid = false;
  q.practiced = [];
  if (q.lastFull !== prevDay(day) && q.lastFull !== day) q.streak = 0;
}

/** Facts from one finished attempt that quests read. */
export interface QuestFacts {
  levelId: string;
  kind: 'campaign' | 'daily' | 'remix' | 'endless' | string;
  practice: boolean;
  completed: boolean;
  perfects: number;
  shards: number;
  maxCombo: number;
  overdrives: number;
  missionsDone: number;
  beatGhost: boolean;
  newBest: boolean;
  endlessStage: number;
}

export interface QuestUpdate { completed: QuestId[]; volts: number; setDone: boolean }

/** Apply an attempt's facts. Pays rewards for newly finished quests. */
export function applyQuestFacts(q: QuestState, day: string, anyClear: boolean, f: QuestFacts): QuestUpdate {
  rollQuests(q, day, anyClear);
  const out: QuestUpdate = { completed: [], volts: 0, setDone: false };
  q.ids.forEach((id, i) => {
    const def = questDef(id);
    let add = 0;
    switch (id) {
      case 'perfects': add = f.perfects; break;
      case 'daily': add = f.kind === 'daily' ? 1 : 0; break;
      case 'practiceThenNormal':
        if (f.practice && f.completed && !q.practiced.includes(f.levelId)) q.practiced.push(f.levelId);
        else if (!f.practice && q.practiced.includes(f.levelId)) add = 1;
        break;
      case 'shards': add = f.shards; break;
      case 'combo': q.progress[i] = Math.max(q.progress[i] ?? 0, Math.min(def.target, f.maxCombo)); break;
      case 'mission': add = f.missionsDone; break;
      case 'remix': add = f.kind === 'remix' ? 1 : 0; break;
      case 'overdrive': add = f.overdrives; break;
      case 'attempts': add = f.practice ? 0 : 1; break;
      case 'ghost': add = f.beatGhost ? 1 : 0; break;
      case 'newBest': add = f.newBest ? 1 : 0; break;
      case 'endless': add = f.kind === 'endless' && f.endlessStage >= 3 ? 1 : 0; break;
    }
    q.progress[i] = Math.min(def.target, (q.progress[i] ?? 0) + add);
    if (q.progress[i] >= def.target && !(q.paid & (1 << i))) {
      q.paid |= 1 << i;
      out.completed.push(id);
      out.volts += QUEST_VOLTS;
    }
  });
  if (q.paid === 7 && !q.setPaid) {
    q.setPaid = true;
    out.setDone = true;
    out.volts += QUEST_SET_VOLTS;
    q.streak = q.lastFull === prevDay(day) ? q.streak + 1 : 1;
    q.lastFull = day;
    q.bestStreak = Math.max(q.bestStreak, q.streak);
  }
  return out;
}
