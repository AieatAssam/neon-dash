/**
 * Editor analysis (pure; runs in a Worker when it can, else on the main thread):
 *
 * - quick(doc): compile, play the cue bot to trace the ideal path (the ghost
 *   line), run the static validator, map every message to document objects.
 * - prove(doc): the full validator (cue bot + per-cue survival windows), the
 *   solver (time-boxed by node count), difficulty stars and the verified
 *   verdict. A level is "verified" only when this passes here, locally.
 */
import { PLAYER_SIZE, PLAYER_SIZE_MINI } from '../sim/constants';
import type { Level } from '../sim/level';
import { Run } from '../sim/run';
import { cueInputs, cueSurvivalWindows, solve } from '../sim/solver';
import { beatAtTime, timeAtBeat } from '../sim/timeline';
import { validateLevel, minSurvivalWindowMs } from '../sim/validate';
import { kindDef } from './catalogue';
import { compileDoc } from './compile';
import { docEndBeat, objectSpan, type EditorDoc } from './doc';

export type Severity = 'error' | 'warn' | 'info';
export interface Issue { severity: Severity; text: string; beat: number | null; objIds: number[] }

/** Ghost path samples per beat. */
export const PATH_RES = 8;

export interface QuickReport {
  levelId: string;
  /** Player centre y every 1/PATH_RES beat from beat 0 (NaN after death). */
  path: Float32Array;
  /** Gravity at each sample (1 / -1), for drawing which side the runner hugs. */
  diedAt: number | null;
  deathCause: string | null;
  /** Beat where the run completes (endBeat) when it clears. */
  endBeat: number;
  issues: Issue[];
  stats: { objects: number; cues: number; presses: number; shards: number };
  /** Cue beats (press) the cue bot plays. */
  pressBeats: number[];
  /** Every press cue as the level has it (taps from hazards included): beat, hold length, flags. */
  taps: Array<{ beat: number; hold: number; optional: boolean; secret: boolean }>;
  /** Ceilings as compiled: [fromBeat, toBeat, ceilY]. */
  ceilings: Array<[number, number, number]>;
}

export interface CueWindowOut { beat: number; earlyMs: number; lateMs: number; tight: boolean }

export interface ProofReport {
  levelId: string;
  verified: boolean;
  /** Why not verified (first blocking reason) or '' */
  reason: string;
  solverOk: boolean;
  solverBestBeat: number;
  solverNodes: number;
  windows: CueWindowOut[];
  minWindowMs: number;
  stars: number;
  issues: Issue[];
  /** The solver found a route the taps do not play: its taps (beat, hold beats). */
  suggestedTaps: Array<{ beat: number; hold: number }> | null;
  ms: number;
}

// ------------------------------------------------------------------ helpers

const BEAT_RE = /beats? (-?[\d.]+)(?: and (-?[\d.]+))?/;
const OBJ_RE = /#(\d+)/;

/** Map a validator message to the beat it is about and the document objects there. */
export function mapIssue(doc: EditorDoc, level: Level, severity: Severity, text: string): Issue {
  let beat: number | null = null;
  const m = BEAT_RE.exec(text);
  if (m) beat = Number(m[2] ?? m[1]);
  const om = OBJ_RE.exec(text);
  if (om && level.objects[Number(om[1])]) beat = level.objects[Number(om[1])].beat;
  const cm = /^cue (\d+)/.exec(text);
  if (beat === null && cm && level.cues[Number(cm[1])]) beat = level.cues[Number(cm[1])].beat;
  const objIds: number[] = [];
  if (beat !== null && Number.isFinite(beat)) {
    for (const o of doc.objects) {
      const span = objectSpan(o);
      const def = kindDef(o.kind);
      const isTap = o.kind === 'tap';
      // hazards attach their jump tap half a beat earlier
      const tapLead = def && o.p.tap === true ? 0.5 : 0;
      if (beat >= o.beat - 0.3 - tapLead - (isTap ? 0 : 0) && beat <= o.beat + span + 0.3) objIds.push(o.id);
    }
  }
  return { severity, text: friendly(text), beat: beat !== null && Number.isFinite(beat) ? beat : null, objIds: objIds.slice(0, 12) };
}

/** Plainer wording for the validator's authoring messages. */
function friendly(t: string): string {
  return t
    .replace(/^cue bot did not clear the level: dead at beat ([\d.]+) \((\w*), obj (-?\d+)\)/, (_m, b, c) => `The runner dies at beat ${b}${c ? ` (${c})` : ''}. Add a tap or move the hazard.`)
    .replace(/^cue bot did not clear the level: (\w+) at beat ([\d.]+).*/, 'The runner does not finish ($1 at beat $2).')
    .replace(/^cue bot got (\d+) misses and (\d+) off-beat inputs.*/, 'Taps that hit nothing: $1 missed, $2 off-beat. Remove taps the runner cannot use.')
    .replace(/^cue bot got (\d+) great \/ (\d+) ok.*/, 'Some taps land off their ideal time ($1 great, $2 ok).')
    .replace(/^cue bot collects shards on the main line.*/, 'A shard sits on the main path: hide it off the line for a secret route.')
    .replace(/^first cue at beat ([\d.]+).*/, 'First tap at beat $1: give players two bars (beat 8) to settle in.');
}

function adjustReport(doc: EditorDoc, level: Level, rep: { errors: string[]; warnings: string[] }, notes: string[]): Issue[] {
  const issues: Issue[] = [];
  const shards = level.objects.filter((o) => o.kind === 'shard').length;
  for (const e of rep.errors) {
    if (/exactly 3 shards/.test(e)) {
      // custom levels may have 0-3 shards; only a partial set is worth a note
      if (shards > 0 && shards < 3) issues.push({ severity: 'info', text: `${shards} of 3 shards placed. Add the rest for a full set, or remove them.`, beat: null, objIds: [] });
      continue;
    }
    issues.push(mapIssue(doc, level, 'error', e));
  }
  for (const w of rep.warnings) issues.push(mapIssue(doc, level, 'warn', w));
  for (const n of notes) issues.push({ severity: 'warn', text: n, beat: null, objIds: [] });
  if (doc.startMode !== 'runner' && !level.corridors.some((c) => c.fromBeat <= 0.01)) {
    issues.push({ severity: 'error', text: `Start mode ${doc.startMode} needs a ceiling from beat 0.`, beat: 0, objIds: [] });
  }
  if (!level.cues.some((c) => c.edge === 'press' && !c.optional)) {
    issues.push({ severity: 'info', text: 'No taps yet: place a hazard with "Jump tap" on, or add taps in the lane under the grid.', beat: null, objIds: [] });
  }
  return issues;
}

/** Cue-bot run sampled for the ghost line. */
export function tracePath(level: Level): { path: Float32Array; diedAt: number | null; cause: string | null } {
  const n = Math.ceil(level.endBeat * PATH_RES) + 2;
  const path = new Float32Array(n).fill(NaN);
  const run = new Run(level, { record: false });
  for (const e of cueInputs(level)) run.input(e.down, e.t);
  const end = timeAtBeat(level.timeline, level.endBeat) + 0.3;
  let next = 0;
  while (run.state.status === 'running' && run.state.t < end) {
    run.stepOnce();
    const b = beatAtTime(level.timeline, run.state.t);
    const p = run.state.player;
    while (next < n && next / PATH_RES <= b) {
      path[next++] = p.y + (p.mini ? PLAYER_SIZE_MINI : PLAYER_SIZE) / 2;
    }
  }
  run.drainEvents();
  const dead = run.state.status === 'dead';
  return { path, diedAt: dead ? run.state.beat : null, cause: dead ? (run.state.deathCause ?? null) : null };
}

export function quick(doc: EditorDoc): QuickReport {
  const { level, notes } = compileDoc(doc);
  const rep = validateLevel(level, { playtest: false });
  const tr = tracePath(level);
  const issues = adjustReport(doc, level, rep, notes);
  if (tr.diedAt !== null) {
    const it = mapIssue(doc, level, 'error', `cue bot did not clear the level: dead at beat ${tr.diedAt.toFixed(2)} (${tr.cause ?? ''}, obj -1)`);
    issues.unshift(it);
  }
  const presses = level.cues.filter((c) => c.edge === 'press' && !c.secret);
  return {
    levelId: level.id, path: tr.path, diedAt: tr.diedAt, deathCause: tr.cause, endBeat: docEndBeat(doc), issues,
    stats: { objects: level.objects.length, cues: level.cues.length, presses: presses.length, shards: level.objects.filter((o) => o.kind === 'shard').length },
    pressBeats: presses.map((c) => c.beat),
    taps: level.cues.filter((c) => c.edge === 'press').map((c) => {
      const rel = level.cues.find((r) => r.edge === 'release' && r.pairOf === c.id);
      return { beat: c.beat, hold: rel ? rel.beat - c.beat : 0, optional: c.optional, secret: c.secret };
    }),
    ceilings: level.corridors.map((c) => [c.fromBeat, c.toBeat, c.ceilY] as [number, number, number]),
  };
}

/** Difficulty in stars (1-5) from tap density, the tightest survival windows and variety. */
export function estimateStars(level: Level, windows: Array<{ earlyMs: number; lateMs: number }>): number {
  const presses = level.cues.filter((c) => c.edge === 'press' && !c.optional).map((c) => c.beat);
  let dense = 0;
  for (let i = 0, j = 0; i < presses.length; i++) {
    while (presses[i] - presses[j] > 16) j++;
    dense = Math.max(dense, i - j + 1);
  }
  const perBeat = dense / 16; // densest 4 bars
  const bps = level.song.bpm / 60;
  const tapsPerSec = perBeat * bps;
  const sorted = windows.map((w) => Math.min(-w.earlyMs, w.lateMs)).sort((a, b) => a - b);
  const tight = sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.1))] : 250;
  const modes = new Set(level.objects.filter((o) => o.kind === 'portal' && o.portal.type === 'mode').map((o) => (o as { portal: { mode: string } }).portal.mode));
  modes.add(level.startMode);
  const maxSpeed = Math.max(...level.timeline.segments.map((s) => s.mult));
  let score = tapsPerSec * 1.3;
  score += tight < 60 ? 2 : tight < 80 ? 1.4 : tight < 100 ? 0.8 : tight < 130 ? 0.3 : 0;
  score += (modes.size - 1) * 0.35 + Math.max(0, maxSpeed - 1) * 2;
  if (!presses.length) return 1;
  return Math.max(1, Math.min(5, Math.round(0.6 + score)));
}

/** Solver inputs -> taps (presses; a press held over half a beat in jet/zig is a hold). */
export function inputsToTaps(level: Level, inputs: Array<{ down: boolean; t: number }>): Array<{ beat: number; hold: number }> {
  const out: Array<{ beat: number; hold: number }> = [];
  for (let i = 0; i < inputs.length; i++) {
    const e = inputs[i];
    if (!e.down) continue;
    const b = Math.round(beatAtTime(level.timeline, e.t) * 4) / 4;
    const rel = inputs.slice(i + 1).find((x) => !x.down);
    const rb = rel ? Math.round(beatAtTime(level.timeline, rel.t) * 4) / 4 : b;
    const hold = rb - b >= 0.5 ? rb - b : 0;
    out.push({ beat: b, hold });
  }
  return out;
}

export function prove(doc: EditorDoc, o: { maxNodes?: number } = {}): ProofReport {
  const t0 = Date.now();
  const { level, notes } = compileDoc(doc);
  const rep = validateLevel(level, { playtest: true });
  const issues = adjustReport(doc, level, rep, notes);
  const sol = solve(level, { maxNodes: o.maxNodes ?? 150_000 });
  const cueClear = !rep.errors.some((e) => /^cue bot/.test(e));
  let windows: CueWindowOut[] = [];
  const minWin = minSurvivalWindowMs(level);
  if (cueClear) {
    windows = cueSurvivalWindows(level).map((w) => ({ beat: w.beat, earlyMs: w.earlyMs, lateMs: w.lateMs, tight: -w.earlyMs < minWin || w.lateMs < minWin }));
  }
  const errors = issues.filter((i) => i.severity === 'error');
  let reason = '';
  if (errors.length) reason = errors[0].text;
  else if (!sol.ok) reason = `The solver could not finish the level (got to beat ${sol.bestBeat.toFixed(1)}).`;
  const verified = !reason;
  const suggestedTaps = !cueClear && sol.ok ? inputsToTaps(level, sol.inputs) : null;
  const minWindowMs = windows.length ? Math.min(...windows.map((w) => Math.min(-w.earlyMs, w.lateMs))) : 0;
  return {
    levelId: level.id, verified, reason, solverOk: sol.ok, solverBestBeat: sol.bestBeat, solverNodes: sol.nodes, windows, minWindowMs,
    stars: doc.difficulty || estimateStars(level, windows), issues, suggestedTaps, ms: Date.now() - t0,
  };
}

/** Messages between the editor and its analysis worker. */
export type AnalysisRequest = { id: number; type: 'quick' | 'prove'; doc: EditorDoc };
export type AnalysisResponse = { id: number; type: 'quick'; report: QuickReport } | { id: number; type: 'prove'; report: ProofReport } | { id: number; type: 'error'; message: string };

export function handle(req: AnalysisRequest): AnalysisResponse {
  try {
    if (req.type === 'quick') return { id: req.id, type: 'quick', report: quick(req.doc) };
    return { id: req.id, type: 'prove', report: prove(req.doc) };
  } catch (e) {
    return { id: req.id, type: 'error', message: e instanceof Error ? e.message : String(e) };
  }
}
