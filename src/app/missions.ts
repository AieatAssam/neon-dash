/**
 * Per-run tracking and per-level MISSIONS.
 *
 * RunTracker reads the sim event stream of one attempt (no sim changes) and
 * keeps what missions and quests need: best PERFECT streak, flawless
 * sections, pads used, close calls, flourishes, boss defeat, shards.
 *
 * Missions: three per level. A level entry may carry `missions` (array of
 * MissionSpec, read defensively); otherwise a generic set is derived from
 * the level so every mission is verifiably possible:
 *   1. clear with >= X% accuracy (X by difficulty),
 *   2. all 3 shards in one run,
 *   3. FLAWLESS a DROP section (when a drop holds >= 4 required cues), else a
 *      PERFECT streak sized to the level's required presses.
 * Completing one pays volts (MISSION_VOLTS) once; progress is a bitmask per
 * level in the save (`profile.missions`). Practice runs never complete missions.
 */
import type { Grade, RunResults, SimEvent } from '../sim/events';
import type { Level } from '../sim/level';
import { LEVELS } from '../levels/index';
import * as SIM_CONSTANTS from '../sim/constants';

/** True when the sim reports style events itself (flawless sections, streak tiers): never derive them then. */
export const SIM_STYLE = 'STYLE' in (SIM_CONSTANTS as Record<string, unknown>);

export type MissionKind =
  | 'accuracy' | 'shards' | 'perfectStreak' | 'flawlessDrop' | 'flawlessSections' | 'fullCombo' | 'allPerfect'
  | 'noPads' | 'maxMiss' | 'score' | 'clear' | 'closeCalls' | 'bossNoHit';

export interface MissionSpec {
  kind: MissionKind;
  /** Threshold (accuracy 0..1, counts, score). */
  value?: number;
  /** Optional custom label (else generated). */
  label?: string;
}

export interface Mission extends MissionSpec {
  index: number;
  label: string;
  volts: number;
}

export const MISSION_VOLTS = [40, 60, 80] as const;

// ------------------------------------------------------------------ tracker

interface SectionTally { kind: string; judged: number; bad: number; ended: boolean }

/** Facts about one attempt, from its events. */
export class RunTracker {
  perfectStreak = 0;
  bestPerfectStreak = 0;
  perfects = 0;
  pads = 0;
  closeCalls = 0;
  flourishes = 0;
  overdrives = 0;
  shardsCollected = 0;
  bossHits = 0;
  bossDefeated = false;
  /** Sim-reported flawless sections (if the sim emits them) or derived ones. */
  flawless = 0;
  flawlessDrops = 0;
  sections: SectionTally[] = [];
  /** Section kind by song section index. */
  kinds: string[] = [];
  private cur: SectionTally | null = null;
  /** Section boundary times (song s) seen this run, for ghost splits. */
  splitsT: number[] = [];
  splitsScore: number[] = [];
  private simFlawless = SIM_STYLE;

  reset(): void {
    Object.assign(this, new RunTracker());
  }

  private endSection(): void {
    const c = this.cur;
    if (!c || c.ended) return;
    c.ended = true;
    if (!this.simFlawless && c.judged >= 4 && c.bad === 0) {
      this.flawless++;
      if (c.kind === 'drop') this.flawlessDrops++;
    }
  }

  /** Feed events; `score` = the run's score after this batch (for splits). */
  note(events: readonly SimEvent[], score: number): void {
    for (const e of events) {
      const type = e.type as string;
      switch (e.type) {
        case 'judge':
          if (e.auto) break;
          if (e.grade === 'perfect') {
            this.perfects++;
            this.perfectStreak++;
            if (this.perfectStreak > this.bestPerfectStreak) this.bestPerfectStreak = this.perfectStreak;
          } else {
            this.perfectStreak = 0;
          }
          if (this.cur) {
            this.cur.judged++;
            if (badGrade(e.grade)) this.cur.bad++;
          }
          break;
        case 'section':
          this.kinds[e.index] = e.kind;
          this.endSection();
          this.cur = { kind: e.kind, judged: 0, bad: 0, ended: false };
          this.sections.push(this.cur);
          if (e.index > 0) { this.splitsT.push(e.t); this.splitsScore.push(score); }
          break;
        case 'pad': this.pads++; break;
        case 'collect': this.shardsCollected++; break;
        case 'overdrive': if (e.on) this.overdrives++; break;
        case 'complete': this.endSection(); break;
        default:
          // events added by the gameplay wave (read defensively by name)
          if (type === 'closeCall' || type === 'close-call' || type === 'closecall') this.closeCalls++;
          else if (type === 'flourish' || type === 'beatFlourish') this.flourishes++;
          else if (type === 'flawless' || type === 'flawlessSection') {
            // the sim's own verdict replaces the derived one for the whole run
            if (!this.simFlawless) { this.simFlawless = true; this.flawless = 0; this.flawlessDrops = 0; }
            this.simFlawless = true;
            this.flawless++;
            const idx = (e as unknown as { index?: number }).index;
            const k = typeof idx === 'number' ? this.kinds[idx] : this.cur?.kind;
            if (k === 'drop') this.flawlessDrops++;
          } else if (type === 'bossHit') {
            this.bossHits++;
            if ((e as unknown as { defeated?: boolean }).defeated) this.bossDefeated = true;
          }
          break;
      }
    }
  }
}

const badGrade = (g: Grade) => g === 'miss' || g === 'off' || g === 'ok';

// ------------------------------------------------------------------ missions

const pct = (v: number) => `${Math.round(v * 100)}%`;

function labelFor(m: MissionSpec): string {
  if (m.label) return m.label;
  const v = m.value ?? 0;
  switch (m.kind) {
    case 'accuracy': return `Clear with ${pct(v)}+ accuracy`;
    case 'shards': return v >= 3 ? 'All 3 shards in one run' : `${v} shards in one run`;
    case 'perfectStreak': return `${v} PERFECTs in a row`;
    case 'flawlessDrop': return 'FLAWLESS a drop (no OK, MISS or OFF)';
    case 'flawlessSections': return `FLAWLESS ${v} sections in one run`;
    case 'fullCombo': return 'Clear with no MISS or OFF';
    case 'allPerfect': return 'Clear with every cue PERFECT';
    case 'noPads': return 'Clear without touching a pad';
    case 'maxMiss': return v === 0 ? 'Clear with no MISS' : `Clear with ${v} or fewer MISSes`;
    case 'score': return `Score ${Math.round(v).toLocaleString('en-US')} in one run`;
    case 'clear': return 'Clear the level';
    case 'closeCalls': return `${v} CLOSE CALLs in one run`;
    case 'bossNoHit': return 'Defeat the boss without a MISS';
  }
}

const KINDS: MissionKind[] = ['accuracy', 'shards', 'perfectStreak', 'flawlessDrop', 'flawlessSections', 'fullCombo', 'allPerfect', 'noPads', 'maxMiss', 'score', 'clear', 'closeCalls', 'bossNoHit'];

function parseSpecs(raw: unknown): MissionSpec[] | null {
  if (!Array.isArray(raw)) return null;
  const out: MissionSpec[] = [];
  for (const r of raw) {
    if (!r || typeof r !== 'object') continue;
    const o = r as Record<string, unknown>;
    if (!KINDS.includes(o.kind as MissionKind)) continue;
    out.push({ kind: o.kind as MissionKind, value: typeof o.value === 'number' ? o.value : undefined, label: typeof o.label === 'string' ? o.label : undefined });
  }
  return out.length ? out.slice(0, 3) : null;
}

/** Difficulty 1..5 stars of a level entry or level. */
function starsOf(level: Level | null, entry: Record<string, unknown> | undefined): number {
  const d = typeof entry?.difficulty === 'number' ? entry.difficulty : level ? Math.ceil(level.difficulty / 2) : 2;
  return Math.max(1, Math.min(5, d > 5 ? Math.ceil(d / 2) : d));
}

const cache = new Map<string, Mission[]>();

/** The level's three missions (registry `missions`, else the generic set). */
export function missionsFor(levelId: string, level: Level | null): Mission[] {
  const hit = cache.get(levelId);
  if (hit) return hit;
  const entry = LEVELS.find((l) => l.id === levelId) as unknown as Record<string, unknown> | undefined;
  let specs = parseSpecs(entry?.missions);
  if (!specs) {
    if (!level) return [];
    const stars = starsOf(level, entry);
    const acc = [0.9, 0.88, 0.85, 0.8, 0.75][stars - 1];
    specs = [{ kind: 'accuracy', value: acc }, { kind: 'shards', value: 3 }];
    // a drop with enough required cues -> FLAWLESS a drop; else a PERFECT streak the level can hold
    const bpb = level.song.beatsPerBar;
    const dropCues = level.song.sections.filter((s) => s.kind === 'drop').map((s) =>
      level.cues.filter((c) => !c.optional && !c.secret && c.beat >= s.startBar * bpb && c.beat < s.endBar * bpb).length);
    const presses = level.cues.filter((c) => !c.optional && !c.secret && c.edge === 'press').length;
    if (dropCues.some((n) => n >= 4)) specs.push({ kind: 'flawlessDrop' });
    else specs.push({ kind: 'perfectStreak', value: Math.max(5, Math.min(25, Math.floor((presses * 0.35) / 5) * 5)) });
  }
  const out = specs.map((s, i) => ({ ...s, index: i, label: labelFor(s), volts: MISSION_VOLTS[i] ?? 50 }));
  cache.set(levelId, out);
  return out;
}

/** Did this run complete the mission? (Practice runs never do.) */
export function missionDone(m: MissionSpec, r: RunResults, t: RunTracker): boolean {
  if (r.practice) return false;
  const v = m.value ?? 0;
  const c = r.counts;
  switch (m.kind) {
    case 'accuracy': return r.completed && r.accuracy >= v - 1e-9;
    case 'shards': return popcount(r.shards) >= Math.max(1, v || 3);
    case 'perfectStreak': return t.bestPerfectStreak >= v;
    case 'flawlessDrop': return t.flawlessDrops >= 1;
    case 'flawlessSections': return t.flawless >= Math.max(1, v);
    case 'fullCombo': return r.completed && c.miss === 0 && c.off === 0;
    case 'allPerfect': return r.completed && c.miss === 0 && c.off === 0 && c.great === 0 && c.ok === 0 && c.perfect > 0;
    case 'noPads': return r.completed && t.pads === 0;
    case 'maxMiss': return r.completed && c.miss <= v;
    case 'score': return r.score >= v;
    case 'clear': return r.completed;
    case 'closeCalls': return t.closeCalls >= Math.max(1, v);
    case 'bossNoHit': return r.completed && t.bossDefeated && c.miss === 0;
  }
}

/** Live progress text for a mission on the results screen (e.g. "18 / 25"). */
export function missionProgress(m: MissionSpec, r: RunResults, t: RunTracker): string {
  const v = m.value ?? 0;
  switch (m.kind) {
    case 'accuracy': return r.completed ? `${(r.accuracy * 100).toFixed(1)}%` : 'clear first';
    case 'shards': return `${popcount(r.shards)} / ${v || 3}`;
    case 'perfectStreak': return `best ${t.bestPerfectStreak} / ${v}`;
    case 'flawlessDrop': return t.flawlessDrops ? 'done' : 'not yet';
    case 'flawlessSections': return `${t.flawless} / ${v}`;
    case 'maxMiss': return `${r.counts.miss} MISS`;
    case 'score': return `${Math.round(r.score).toLocaleString('en-US')}`;
    case 'closeCalls': return `${t.closeCalls} / ${v}`;
    default: return '';
  }
}

export const popcount = (n: number) => { let c = 0; for (let x = n >>> 0; x; x &= x - 1) c++; return c; };
