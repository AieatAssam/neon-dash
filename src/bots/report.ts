/**
 * Level report: session results, verdicts against difficulty targets, boredom
 * zones, cue fairness and tuning notes. Renders plain text and markdown.
 */
import { JUDGE_WINDOWS, TILES_PER_BEAT } from '../sim/constants';
import type { Level } from '../sim/level';
import { speedAtBeat } from '../sim/timeline';
import { BUCKET_BEATS, SPIKE_SHARE, levelContext, type LevelContext, type TierResult } from './session';
import type { EdgeSurvival, Kill } from './survival';
import type { Tier } from './human';

export type DiffClass = 'EASY' | 'NORMAL' | 'HARD' | 'INSANE';
export const DIFF_CLASSES: readonly DiffClass[] = ['EASY', 'NORMAL', 'HARD', 'INSANE'];

interface Target { tier: Tier; lo: number; hi: number; text: string }
/** Median attempts to first clear, per difficulty class. Targets from the brief. */
export const TARGETS: Record<DiffClass, Target[]> = {
  EASY: [{ tier: 'casual', lo: 1, hi: 8, text: 'casual median <= 8' }],
  NORMAL: [{ tier: 'casual', lo: 10, hi: 40, text: 'casual median 10..40' }],
  HARD: [{ tier: 'skilled', lo: 15, hi: 60, text: 'skilled median 15..60' }],
  INSANE: [
    { tier: 'skilled', lo: 40, hi: 150, text: 'skilled median 40..150' },
    { tier: 'expert', lo: 1, hi: 40, text: 'expert median <= 40' },
  ],
};

export interface Verdict { tier: Tier; target: string; median: number | null; pass: boolean | null; text: string }

export interface CueRow {
  cueId: number;
  beat: number;
  action: string;
  objects: string;
  early: number;
  late: number;
  /** Judged OK inputs (+-125 ms) that would kill: the window is narrower than the OK window. */
  okKills: boolean;
}

export interface LevelReport {
  id: string;
  name: string;
  diffClass: DiffClass;
  diffSource: 'registry' | 'order';
  bpm: number;
  lengthSec: number;
  endBeat: number;
  judgedCues: number;
  objects: number;
  sections: Array<{ name: string; kind: string; startBeat: number; endBeat: number }>;
  boredom: Array<{ from: number; to: number; beats: number }>;
  narrowCues: CueRow[];
  tiers: TierResult[];
  /** Ablations of the casual tier (lapses off, SD halved). Not used for verdicts. */
  ablations: TierResult[];
  /** Surrogate vs exact on the same players (population check), empty when off. */
  popCheck: Array<{ tier: Tier; surrogate: TierResult; exact: TierResult }>;
  verdicts: Verdict[];
  spikes: Array<{ tier: Tier; rows: Array<{ cueId: number; beat: number; objects: string; share: number; causes: string; flagged: boolean }> }>;
  /** Per tier, the three judged cues with the highest MISS share (per judged performance of that cue). */
  missCues: Array<{ tier: Tier; rows: Array<{ beat: number; missPct: number; objects: string }> }>;
  recommendations: string[];
  buildMs: number;
  wallMs: number;
  validationSample: number;
}

/**
 * Difficulty class of a level. Registry label when it names one of the four
 * classes; else the registry stars (1 EASY, 2 NORMAL, 3 HARD, 4-5 INSANE); else
 * the order in LEVELS (1st EASY, 2nd NORMAL, 3rd HARD, later INSANE).
 */
export function diffClassOf(
  entry: { difficulty?: number | string; difficultyLabel?: string },
  index: number,
): { cls: DiffClass; source: 'registry' | 'order' } {
  const label = entry.difficultyLabel?.toUpperCase();
  if (label && (DIFF_CLASSES as readonly string[]).includes(label)) return { cls: label as DiffClass, source: 'registry' };
  const stars = typeof entry.difficulty === 'number' ? entry.difficulty : Number(entry.difficulty);
  if (Number.isFinite(stars) && stars >= 1) {
    const cls = DIFF_CLASSES[Math.min(DIFF_CLASSES.length - 1, Math.floor(stars) - 1)];
    return { cls, source: 'registry' };
  }
  return { cls: DIFF_CLASSES[Math.min(index, DIFF_CLASSES.length - 1)], source: 'order' };
}

/**
 * Objects a jump at this cue is for: anchored from 0.25 beats before to 1 beat after
 * the cue (a jump clears an obstacle that sits ahead of it), as "spike x3, pad".
 */
export function describeObjects(level: Level, beat: number): string {
  const counts = new Map<string, number>();
  for (const o of level.objects) {
    if (o.kind === 'deco' || o.kind === 'checkpoint' || o.kind === 'portal' || o.kind === 'shard') continue;
    if (o.beat < beat - 0.25 || o.beat > beat + 1) continue;
    counts.set(o.kind, (counts.get(o.kind) ?? 0) + 1);
  }
  if (!counts.size) return 'no object (cue only)';
  return [...counts].map(([k, n]) => (n > 1 ? `${k} x${n}` : k)).join(', ');
}

/** The kill recorded for an edge's survival window (early side first, then late, then a missed cue). */
function killOf(s: EdgeSurvival): Kill | null {
  return s.earlyKill ?? s.lateKill ?? s.missKill;
}

/**
 * The object that kills when this cue is mistimed (from the survival tables).
 * Falls and missed holds have no object id, so they name the objects at the beat.
 */
export function killerOf(level: Level, ctx: LevelContext, cueId: number): string {
  // the press first, then its tap release, then a hold release: whichever edge has a kill
  const cands = ctx.plan.filter((x) => x.cueId === cueId);
  cands.sort((a, b) => (a.kind === 'press' ? 0 : a.kind === 'tap' ? 1 : 2) - (b.kind === 'press' ? 0 : b.kind === 'tap' ? 1 : 2));
  let e = cands[0];
  let k = null as ReturnType<typeof killOf>;
  for (const c of cands) {
    const s = ctx.survival.edges[c.i];
    const kk = killOf(s);
    if (kk) { e = c; k = kk; break; }
  }
  if (!e) return 'n/a';
  if (!k) return 'none (robust)';
  const o = k.objId >= 0 ? level.objects[k.objId] : undefined;
  if (!o) return `${k.cause} near: ${describeObjects(level, e.beat)}`;
  const x = 'x' in o ? `, x ${Number((o as { x: number }).x).toFixed(1)}` : '';
  return `${o.kind} at beat ${o.beat}${x}`;
}

/** Tiles of horizontal room that a time window is worth at this beat. */
export function tilesForMs(level: Level, beat: number, ms: number): number {
  const beatSec = 60 / level.song.bpm;
  return (Math.abs(ms) / 1000 / beatSec) * TILES_PER_BEAT * speedAtBeat(level.timeline, beat);
}

export function buildLevelReport(
  entry: { id: string; name: string; difficulty?: number | string; difficultyLabel?: string },
  index: number,
  level: Level,
  tiers: TierResult[],
  validationSample: number,
  wallMs: number,
  ablations: TierResult[] = [],
  popCheck: Array<{ tier: Tier; surrogate: TierResult; exact: TierResult }> = [],
): LevelReport {
  const ctx: LevelContext = levelContext(level);
  const { cls, source } = diffClassOf(entry, index);
  const pressCount = ctx.plan.filter((e) => e.kind === 'press').length;

  // boredom: stretches of more than 8 beats with no (non-secret) cue
  const beats = level.cues.filter((c) => !c.secret).map((c) => c.beat).sort((a, b) => a - b);
  const boredom: LevelReport['boredom'] = [];
  let prev = 0;
  for (const b of beats) {
    if (b - prev > 8) boredom.push({ from: prev, to: b, beats: b - prev });
    prev = Math.max(prev, b);
  }
  if (level.endBeat - prev > 8) boredom.push({ from: prev, to: level.endBeat, beats: level.endBeat - prev });

  // fairness: a judged OK input (+-125 ms) should survive. Cues whose window is narrower than that are flagged.
  const okMs = JUDGE_WINDOWS.ok;
  const narrowCues: CueRow[] = [];
  for (let i = 0; i < ctx.plan.length; i++) {
    const e = ctx.plan[i];
    if (e.kind !== 'press' || e.optional) continue;
    const s = ctx.survival.edges[i];
    if (s.early > -okMs || s.late < okMs) {
      narrowCues.push({
        cueId: e.cueId, beat: e.beat, action: e.action, objects: describeObjects(level, e.beat),
        early: s.early, late: s.late, okKills: true,
      });
    }
  }
  narrowCues.sort((a, b) => Math.min(a.late, -a.early) - Math.min(b.late, -b.early));

  const verdicts: Verdict[] = [];
  for (const t of TARGETS[cls]) {
    const r = tiers.find((x) => x.tier === t.tier);
    if (!r) { verdicts.push({ tier: t.tier, target: t.text, median: null, pass: null, text: `${t.tier}: not run` }); continue; }
    const med = r.medianCensored ? Infinity : r.attemptsToClear.median;
    const pass = med >= t.lo && med <= t.hi;
    const shown = Number.isFinite(med) ? String(med) : `>${r.attempts}`;
    verdicts.push({
      tier: t.tier, target: t.text, median: Number.isFinite(med) ? med : null, pass,
      text: `${t.tier} median ${shown} (target ${t.text}): ${pass ? 'PASS' : 'FAIL'}`,
    });
  }

  const spikes = tiers.map((r) => ({
    tier: r.tier,
    rows: r.killers.slice(0, 5).map((k) => {
      const causes = Object.entries(k.causes).sort((a, b) => b[1] - a[1]).map(([c, n]) => `${c} ${Math.round((100 * n) / k.deaths)}%`).join(', ');
      return {
        cueId: k.cueId, beat: k.beat, objects: killerOf(level, ctx, k.cueId), share: k.share, causes,
        flagged: k.share > SPIKE_SHARE,
      };
    }),
  }));

  const missCues: LevelReport['missCues'] = tiers.map((r) => {
    const rows: Array<{ cueId: number; beat: number; missPct: number }> = [];
    for (let c = 0; c < r.cueMissShare.length; c++) if (r.cueMissShare[c] > 0) rows.push({ cueId: c, beat: ctx.cueBeat[c], missPct: r.cueMissShare[c] * 100 });
    rows.sort((a, b) => b.missPct - a.missPct || a.beat - b.beat);
    return { tier: r.tier, rows: rows.slice(0, 3).map((x) => ({ beat: x.beat, missPct: x.missPct, objects: describeObjects(level, x.beat) })) };
  });

  const recommendations = recommend(level, ctx, tiers, spikes, narrowCues, boredom, verdicts, cls);

  return {
    id: level.id,
    name: level.name,
    diffClass: cls,
    diffSource: source,
    bpm: level.song.bpm,
    lengthSec: (level.endBeat * 60) / level.song.bpm,
    endBeat: level.endBeat,
    judgedCues: pressCount,
    objects: level.objects.length,
    sections: level.song.sections.map((s) => ({
      name: s.name, kind: s.kind,
      startBeat: s.startBar * level.song.beatsPerBar, endBeat: s.endBar * level.song.beatsPerBar,
    })),
    boredom,
    narrowCues: narrowCues.slice(0, 12),
    tiers,
    ablations,
    popCheck,
    verdicts,
    spikes,
    missCues,
    recommendations,
    buildMs: ctx.buildMs,
    wallMs,
    validationSample,
  };
}

function recommend(
  level: Level, ctx: LevelContext, tiers: TierResult[], spikes: LevelReport['spikes'], narrow: CueRow[],
  boredom: LevelReport['boredom'], verdicts: Verdict[], cls: DiffClass,
): string[] {
  const out: string[] = [];
  // 1. frustration spikes, casual and skilled first
  for (const sp of spikes) {
    if (sp.tier !== 'casual' && sp.tier !== 'skilled') continue;
    for (const row of sp.rows) {
      if (!row.flagged) continue;
      const cue = ctx.plan.find((e) => e.kind === 'press' && e.cueId === row.cueId);
      const s = cue ? ctx.survival.edges[cue.i] : null;
      const detail = s
        ? ` Its survival window is [${fmtMs(s.early)}, ${fmtMs(s.late)}] ms against a judged OK of +-${JUDGE_WINDOWS.ok} ms.`
        : '';
      out.push(`beat ${row.beat}: ${row.objects}; kills ${Math.round(row.share * 100)}% of all ${sp.tier} deaths (${row.causes}).${detail} Try a wider landing or a telegraph here, or thin the row.`);
    }
  }
  // 2. cues whose window is narrower than an OK input
  const bad = narrow.filter((n) => n.okKills).slice(0, 4);
  if (bad.length) {
    const list = bad.map((n) => `beat ${n.beat} (${n.objects}, window [${fmtMs(n.early)}, ${fmtMs(n.late)}] ms)`).join('; ');
    const n0 = bad[0];
    const earlyTiles = tilesForMs(level, n0.beat, Math.max(0, JUDGE_WINDOWS.ok - Math.abs(n0.early)));
    const lateTiles = tilesForMs(level, n0.beat, Math.max(0, JUDGE_WINDOWS.ok - n0.late));
    out.push(`Cues where a judged OK input (+-${JUDGE_WINDOWS.ok} ms) can already kill: ${list}. For the first one, the landing needs about ${earlyTiles.toFixed(2)} tiles more room for early inputs and ${lateTiles.toFixed(2)} for late ones (or move the obstacle a tile).`);
  }
  // 3. boredom
  for (const b of boredom) out.push(`Boredom zone: beats ${b.from}-${b.to} (${b.beats} beats) have no cue. Add a light cue, a pad, or a deco beat here if it is meant to be playable.`);
  // 4. tier calibration against the target
  for (const v of verdicts) {
    if (v.pass === false) {
      const r = tiers.find((x) => x.tier === v.tier);
      if (!r) continue;
      const med = r.medianCensored ? Infinity : r.attemptsToClear.median;
      const dir = med > (TARGETS[cls].find((t) => t.tier === v.tier)?.hi ?? Infinity) ? 'too hard' : 'too easy';
      out.push(`${cls} target missed for ${v.tier}: ${dir} (median ${Number.isFinite(med) ? med : `>${r.attempts}`}, ${v.target}). ${dir === 'too hard' ? 'Relieve the spikes above first.' : 'Add a difficulty spike or shorten the gaps between cues.'}`);
    }
  }
  return out;
}

// ----------------------------------------------------------------- text output

const SHADE = ' .:-=+*#%@';

/** Statements about the model that must match the numbers in this run. */
export function modelNotes(reports: LevelReport[]): string[] {
  const out: string[] = [];
  const agree = reports.flatMap((r) => r.tiers.filter((t) => t.validation).map((t) => t.validation!.clearAgree / t.validation!.n));
  if (agree.length) out.push(`Surrogate check: clear agreement with the full sim ranges from ${(100 * Math.min(...agree)).toFixed(1)}% to ${(100 * Math.max(...agree)).toFixed(1)}% across levels and tiers. Disagreements are mostly the first-failing edge when two nearby edges both fail.`);
  const maxQuit = Math.max(0, ...reports.flatMap((r) => r.tiers.map((t) => t.quitPct)));
  out.push(maxQuit > 0
    ? `Rage quit fired in this run (largest quit share ${maxQuit.toFixed(1)}%), so stuck spots show up as quits.`
    : 'Rage quit never fired in this run (quit share 0% everywhere). A streak of K consecutive no-progress deaths at one spot is uncommon once first sight and learning apply. Quit % is reported, so a change that creates a long stuck spot will show up here.');
  out.push('Which casual term decides the median varies by level: see the ablation reading under each level.');
  out.push('Skilled difficulty, back of envelope (not simulated): skilled timing is Normal(-15, 24) ms. For a 100-cue level to give a median near 20 attempts, each cue needs about 96.5% survival, which means windows of roughly -70 / +35 ms (1% early tail, 2.5% late tail). Those windows are narrower than the judged OK input (+-125 ms), which breaks the fairness rule. Under this model the HARD and INSANE skilled targets conflict with that rule. The lapse rates or the targets need a decision from the owner.');
  return out;
}

/** One heatmap row: deaths per 4-beat bucket, shade relative to the busiest bucket. */
export function heatRow(tier: TierResult): string {
  const d = tier.deathsByBucket;
  const max = Math.max(1, ...d);
  let s = '';
  for (let i = 0; i < d.length; i++) {
    const f = d[i] / max;
    s += SHADE[Math.min(SHADE.length - 1, Math.round(f * (SHADE.length - 1)))];
  }
  return s;
}

export function heatRuler(endBeat: number): string {
  const n = Math.ceil(endBeat / BUCKET_BEATS) + 2;
  let s = '';
  for (let i = 0; i < n; i++) {
    const beat = i * BUCKET_BEATS;
    s += beat % 16 === 0 ? '|' : ' ';
  }
  return s;
}

const f1 = (x: number) => x.toFixed(1);
const fmtMs = (x: number) => (Number.isFinite(x) ? `${x >= 0 ? '+' : ''}${Math.round(x)}` : x > 0 ? '+inf' : '-inf');

/** Which casual term moves the median more: lapses or timing SD. Computed, so it follows the data. */
export function ablationReading(r: LevelReport): string {
  const casual = r.tiers.find((x) => x.tier === 'casual');
  const noLap = r.ablations.find((x) => x.label === 'casual, no lapses');
  const half = r.ablations.find((x) => x.label === 'casual, SD halved');
  if (!casual || !noLap || !half) return '';
  const m = (t: TierResult) => (t.medianCensored ? `>${t.attempts}` : String(t.attemptsToClear.median));
  const dLap = casual.attemptsToClear.median - noLap.attemptsToClear.median;
  const dSd = casual.attemptsToClear.median - half.attemptsToClear.median;
  const bigger = Math.abs(dLap) === Math.abs(dSd) ? 'about equal' : Math.abs(dSd) > Math.abs(dLap) ? 'timing SD' : 'lapses';
  return `reading: casual median ${m(casual)} -> ${m(noLap)} without lapses, -> ${m(half)} with timing SD halved; the larger lever here is ${bigger}.`;
}

export function renderText(r: LevelReport): string {
  const L: string[] = [];
  L.push(`== ${r.name} (${r.id})  [${r.diffClass}${r.diffSource === 'order' ? ', by order' : ''}]  ${f1(r.lengthSec)} s, ${r.bpm} bpm, ${r.judgedCues} press cues, ${r.objects} objects`);
  L.push(`   survival tables built in ${Math.round(r.buildMs)} ms; session ${Math.round(r.wallMs)} ms; exact validation sample ${r.validationSample}`);
  L.push('   tier      clear%  quit%  never%   attempts p25/med/p75   deaths  judge P/G/O/M (off%)   combo med/p90   ranks S+/S/A/B/C');
  for (const t of r.tiers) {
    const med = t.medianCensored ? `>${t.attempts}` : String(t.attemptsToClear.median);
    const j = t.judgement;
    L.push(
      `   ${t.tier.padEnd(9)} ${f1(t.clearedPct).padStart(6)} ${f1(t.quitPct).padStart(6)} ${f1(t.neverClearPct).padStart(6)}   ` +
      `${String(t.attemptsToClear.p25).padStart(4)}/${med.padStart(4)}/${String(t.attemptsToClear.p75).padStart(4)}     ${String(t.totalDeaths).padStart(7)}  ` +
      `${(100 * j.perfect).toFixed(0)}/${(100 * j.great).toFixed(0)}/${(100 * j.ok).toFixed(0)}/${(100 * j.miss).toFixed(1)} (${(100 * j.off).toFixed(1)})  ` +
      `${t.combo.medianMax}/${t.combo.p90Max}`.padEnd(14) + `   ${t.ranks['S+']}/${t.ranks.S}/${t.ranks.A}/${t.ranks.B}/${t.ranks.C}`,
    );
  }
  L.push('');
  L.push(`   death heatmap, 4-beat buckets (beat 0 at left, | every 16 beats; shade = share of the busiest bucket):`);
  L.push(`   ${heatRuler(r.endBeat)}`);
  for (const t of r.tiers) L.push(`   ${t.tier.padEnd(8)} ${heatRow(t)}`);
  for (const t of r.ablations) {
    const med = t.medianCensored ? `>${t.attempts}` : String(t.attemptsToClear.median);
    L.push(`   ablation ${t.label}: clear ${f1(t.clearedPct)}%, median ${med} (p25 ${t.attemptsToClear.p25}, p75 ${t.attemptsToClear.p75})`);
  }
  if (r.ablations.length) L.push(`   ${ablationReading(r)}`);
  for (const c of r.popCheck) {
    const f = (t: TierResult) => `clear ${f1(t.clearedPct)}% median ${t.medianCensored ? `>${t.attempts}` : t.attemptsToClear.median}`;
    L.push(`   engine check ${c.tier}: surrogate ${f(c.surrogate)} | full sim ${f(c.exact)}`);
  }
  L.push('');
  L.push('   frustration spikes (cue share of all deaths, top 5 per tier; * = over 15%):');
  for (const sp of r.spikes) {
    if (sp.tier !== 'casual' && sp.tier !== 'skilled' && sp.tier !== 'novice') continue;
    const rows = sp.rows.map((x) => `beat ${x.beat} ${x.objects} ${Math.round(x.share * 100)}%${x.flagged ? '*' : ''}`);
    L.push(`   ${sp.tier.padEnd(8)} ${rows.join(' | ') || '(no deaths)'}`);
  }
  for (const m of r.missCues) {
    if (m.tier !== 'casual' && m.tier !== 'skilled') continue;
    L.push(`   ${m.tier} worst cues by MISS share: ${m.rows.map((x) => `beat ${x.beat} ${x.missPct.toFixed(1)}%`).join(' | ') || 'none'}`);
  }
  L.push(`   boredom zones: ${r.boredom.length ? r.boredom.map((b) => `beats ${b.from}-${b.to} (${b.beats})`).join(', ') : 'none'}`);
  L.push(`   cues where an OK input (+-125 ms) can kill: ${r.narrowCues.length ? r.narrowCues.slice(0, 6).map((n) => `beat ${n.beat} [${fmtMs(n.early)},${fmtMs(n.late)}]`).join(', ') : 'none'}`);
  for (const v of r.verdicts) L.push(`   VERDICT ${v.pass === null ? 'NOT RUN' : v.pass ? 'PASS' : 'FAIL'}: ${v.text}`);
  return L.join('\n');
}

export function renderMarkdown(reports: LevelReport[], meta: { command: string; players: number; attempts: number; seed: number; validate: number; exact: boolean; generated: string }): string {
  const L: string[] = [];
  L.push('# Playtest report');
  L.push('');
  L.push(`Generated ${meta.generated} by \`${meta.command}\` (engine ${meta.exact ? 'full sim' : 'fast surrogate'}, players ${meta.players}, attempts ${meta.attempts}, seed ${meta.seed}${meta.exact ? '' : `, validation sample ${meta.validate} per tier`}). Do not edit by hand: rerun the command after a level or model change.`);
  L.push('');
  L.push('**These tiers are model hypotheses, not measured humans.** Novice, casual, skilled and expert are parameter sets of a model (section "Model" below). They are not data from real players. Use them to rank cues and find outliers. Calibrate them against 5 to 10 real playtests per tier before trusting any absolute number.');
  L.push('');
  L.push('## Model');
  L.push('');
  L.push('| tier | press mean (ms) | press SD (ms) | lapse per cue | rage-quit streak |');
  L.push('| --- | ---: | ---: | ---: | ---: |');
  L.push('| novice | -30 | 75 | 4.0% | 8 |');
  L.push('| casual | -22 | 50 | 2.0% | 12 |');
  L.push('| skilled | -15 | 24 | 0.7% | 25 |');
  L.push('| expert | -10 | 12 | 0.2% | 60 |');
  L.push('');
  L.push('Each edge is judged by the real sim. Per edge we bisect the earliest and latest error that survives 3 beats (`src/bots/survival.ts`). An attempt dies at the earliest failing edge. Lapses are 50/50 a missed cue or a late reaction of 220 +/- 40 ms. First sight (no earlier attempt reached the cue) reacts 240 ms after a visibility lead of 240 ms, with 1.5x SD and 1.5x lapse rate. Each reaching attempt shrinks SD by up to 50% and lapses by up to 80% (cap 0.8). Tempo raises the SD when the gap to the previous edge is under 250 ms. The first 3 press cues after a mode, speed or gravity change get 1.5x, 1.25x and 1.1x SD. Presses are at least 60 ms apart. Drift is AR(1) with rho 0.6.');
  L.push('');
  L.push('What the numbers are, and are not:');
  L.push('');
  for (const line of modelNotes(reports)) L.push(`- ${line}`);
  L.push('');
  L.push('');
  L.push('## Targets');
  L.push('');
  L.push('| class | target | source |');
  L.push('| --- | --- | --- |');
  L.push('| EASY | casual median attempts to clear <= 8 | brief |');
  L.push('| NORMAL | casual median 10 to 40 | brief |');
  L.push('| HARD | skilled median 15 to 60 | brief |');
  L.push('| INSANE | skilled median 40 to 150, expert median <= 40 | brief |');
  L.push('');
  L.push('Difficulty class: the registry `difficultyLabel` when it is EASY, NORMAL, HARD or INSANE; else the registry `difficulty` stars (1 EASY, 2 NORMAL, 3 HARD, 4 and 5 INSANE). A level labelled HARDER with 4 stars therefore gets the INSANE targets. Without either, the order in `LEVELS` decides.');
  L.push('');
  L.push('## Summary');
  L.push('');
  L.push('| level | class | tier | clear% | quit% | median attempts (p25-p75) | verdict |');
  L.push('| --- | --- | --- | ---: | ---: | --- | --- |');
  for (const r of reports) {
    for (const t of r.tiers) {
      const v = r.verdicts.find((x) => x.tier === t.tier);
      const med = t.medianCensored ? `>${t.attempts}` : String(t.attemptsToClear.median);
      L.push(`| ${r.id} | ${r.diffClass} | ${t.tier} | ${f1(t.clearedPct)} | ${f1(t.quitPct)} | ${med} (${t.attemptsToClear.p25}-${t.attemptsToClear.p75}) | ${v ? (v.pass === null ? 'not targeted' : v.pass ? 'PASS' : 'FAIL') : 'no target'} |`);
    }
  }
  L.push('');
  for (const r of reports) {
    L.push(`## ${r.name} (\`${r.id}\`, ${r.diffClass})`);
    L.push('');
    L.push(`${f1(r.lengthSec)} s at ${r.bpm} bpm, ${r.judgedCues} press cues, ${r.objects} objects. Survival tables took ${Math.round(r.buildMs)} ms.`);
    L.push('');
    L.push('### Per tier');
    L.push('');
    const vals = r.tiers.filter((t) => t.validation).map((t) => `${t.tier} ${t.validation!.clearAgree}/${t.validation!.n} clears agree, ${t.validation!.deathWithin1Beat}/${t.validation!.deathBoth} deaths within 1 beat`);
    if (vals.length) L.push(`Surrogate check (full sim on the same draws): ${vals.join('; ')}.`);
    L.push('');
    L.push('| tier | clear% | quit% | never% | attempts p25 / median / p75 | deaths | judge perfect / great / ok / miss / off (%) | median max combo (p90) | ranks S+ / S / A / B / C |');
    L.push('| --- | ---: | ---: | ---: | --- | ---: | --- | --- | --- |');
    for (const t of r.tiers) {
      const med = t.medianCensored ? `>${t.attempts}` : String(t.attemptsToClear.median);
      const j = t.judgement;
      L.push(`| ${t.tier} | ${f1(t.clearedPct)} | ${f1(t.quitPct)} | ${f1(t.neverClearPct)} | ${t.attemptsToClear.p25} / ${med} / ${t.attemptsToClear.p75} | ${t.totalDeaths} | ${(100 * j.perfect).toFixed(1)} / ${(100 * j.great).toFixed(1)} / ${(100 * j.ok).toFixed(1)} / ${(100 * j.miss).toFixed(1)} / ${(100 * j.off).toFixed(1)} | ${t.combo.medianMax} (${t.combo.p90Max}) | ${t.ranks['S+']} / ${t.ranks.S} / ${t.ranks.A} / ${t.ranks.B} / ${t.ranks.C} |`);
    }
    L.push('');
    L.push('Progress over attempts (mean share of the level reached, cleared, still playing):');
    L.push('');
    L.push('| attempt | ' + r.tiers.map((t) => `${t.tier} progress / cleared / active`).join(' | ') + ' |');
    L.push('| ---: | ' + r.tiers.map(() => '---').join(' | ') + ' |');
    const checks = r.tiers[0]?.curve.map((c) => c.attempt) ?? [];
    for (const a of checks) {
      const cells = r.tiers.map((t) => {
        const c = t.curve.find((x) => x.attempt === a);
        return c ? `${(100 * c.progress).toFixed(0)}% / ${c.clearedPct.toFixed(0)}% / ${c.activePct.toFixed(0)}%` : '';
      });
      L.push(`| ${a} | ${cells.join(' | ')} |`);
    }
    L.push('');
    if (r.ablations.length) {
      L.push('### Ablations (casual tier, one parameter changed)');
      L.push('');
      L.push('| variant | clear% | attempts p25 / median / p75 |');
      L.push('| --- | ---: | --- |');
      const casual = r.tiers.find((x) => x.tier === 'casual');
      const rows = [...(casual ? [casual] : []), ...r.ablations];
      for (const t of rows) {
        const med = t.medianCensored ? `>${t.attempts}` : String(t.attemptsToClear.median);
        L.push(`| ${t.label} | ${f1(t.clearedPct)} | ${t.attemptsToClear.p25} / ${med} / ${t.attemptsToClear.p75} |`);
      }
      L.push('');
      L.push(ablationReading(r));
      L.push('');
    }
    if (r.popCheck.length) {
      L.push('### Surrogate vs exact (same players)');
      L.push('');
      L.push('The same players, draws and seeds run through the fast surrogate and through the full sim (`--compare-fast`). The gap is the cost of the independence assumption of the fast engine; the full sim is the number to trust.');
      L.push('');
      L.push('| tier | surrogate clear% | exact clear% | surrogate median | exact median | surrogate deaths | exact deaths |');
      L.push('| --- | ---: | ---: | ---: | ---: | ---: | ---: |');
      for (const c of r.popCheck) {
        const m = (t: TierResult) => (t.medianCensored ? `>${t.attempts}` : String(t.attemptsToClear.median));
        L.push(`| ${c.tier} | ${f1(c.surrogate.clearedPct)} | ${f1(c.exact.clearedPct)} | ${m(c.surrogate)} | ${m(c.exact)} | ${c.surrogate.totalDeaths} | ${c.exact.totalDeaths} |`);
      }
      L.push('');
    }
    L.push('### Death heatmap');
    L.push('');
    L.push('4-beat buckets, beat 0 at the left, ruler `|` every 16 beats. Shade is relative to the busiest bucket in that tier (` ` none ... `@` busiest).');
    L.push('');
    L.push('```');
    L.push(`         ${heatRuler(r.endBeat)}`);
    for (const t of r.tiers) L.push(`${t.tier.padEnd(8)} ${heatRow(t)}`);
    L.push('```');
    L.push('');
    L.push('### Sections (share of all deaths in the tier)');
    L.push('');
    L.push('| section | beats | ' + r.tiers.map((t) => t.tier).join(' | ') + ' |');
    L.push('| --- | --- | ' + r.tiers.map(() => '---:').join(' | ') + ' |');
    r.sections.forEach((s, i) => {
      const cells = r.tiers.map((t) => `${Math.round(100 * (t.sections[i]?.share ?? 0))}%`);
      L.push(`| ${s.name} (${s.kind}) | ${s.startBeat}-${s.endBeat} | ${cells.join(' | ')} |`);
    });
    L.push('');
    L.push('### Frustration spikes (top 5 per tier)');
    L.push('');
    L.push('A spike is a cue that causes more than 15% of all deaths in its tier. Flagged rows are marked.');
    L.push('');
    for (const sp of r.spikes) {
      L.push(`- **${sp.tier}**: ` + (sp.rows.length ? sp.rows.map((x) => `beat ${x.beat} (${x.objects}) ${Math.round(x.share * 100)}%${x.flagged ? ' **flagged**' : ''}, ${x.causes}`).join('; ') : 'no deaths'));
    }
    L.push('');
    L.push('### Per-cue judgement (worst cues by MISS share)');
    L.push('');
    L.push('Share of judgements on that cue that were MISS (its press or release was outside the OK window, or it was lapse-missed). Top three per tier.');
    L.push('');
    for (const m of r.missCues) {
      L.push(`- **${m.tier}**: ` + (m.rows.length ? m.rows.map((x) => `beat ${x.beat} (${x.objects}) ${x.missPct.toFixed(1)}%`).join('; ') : 'no judgements'));
    }
    L.push('');
    L.push('### Boredom zones (more than 8 beats with no cue)');
    L.push('');
    L.push(r.boredom.length ? r.boredom.map((b) => `- beats ${b.from} to ${b.to} (${b.beats} beats)`).join('\n') : 'None.');
    L.push('');
    L.push('### Cue fairness (window narrower than a judged OK input)');
    L.push('');
    L.push('A judged OK input (+-125 ms) that dies means the judgement promises something the level does not deliver. Listed narrowest first.');
    L.push('');
    L.push(r.narrowCues.length ? r.narrowCues.map((n) => `- beat ${n.beat} (${n.action}, ${n.objects}): survives [${fmtMs(n.early)}, ${fmtMs(n.late)}] ms`).join('\n') : 'None.');
    L.push('');
    L.push('### Verdicts');
    L.push('');
    for (const v of r.verdicts) L.push(`- ${v.pass === null ? 'NOT RUN' : v.pass ? 'PASS' : 'FAIL'}: ${v.text}`);
    L.push('');
    L.push('### Tuning notes for the level designer');
    L.push('');
    if (r.recommendations.length) for (const x of r.recommendations) L.push(`- ${x}`);
    else L.push('- No flagged spikes, no OK-unfair cues and no target misses at these settings.');
    L.push('');
  }
  return L.join('\n');
}
