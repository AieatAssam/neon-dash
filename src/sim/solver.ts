/**
 * Reference bots against the deterministic sim.
 *
 * - cueInputs(level): the "metronome" bot. Presses exactly on every cue
 *   (taps last `tapBeats`; hold cues release on their release cue). If the
 *   level is authored correctly this clears it with all-PERFECT judgements.
 * - solve(level): depth-first planner on a sub-beat decision grid with
 *   snapshot/restore. It finds SOME input sequence that clears the level,
 *   independent of the authored cues, preferring cue-aligned inputs. Used to
 *   prove beatability and to flag cues that are not actually playable.
 */
import { SIM_HZ } from './constants';
import type { Level } from './level';
import { Run, type InputEdge, type Snapshot } from './run';
import { timeAtBeat } from './timeline';

export function cueInputs(level: Level, opts: { tapBeats?: number; offsetMs?: number; secrets?: boolean } = {}): InputEdge[] {
  const tap = opts.tapBeats ?? 0.25;
  const off = (opts.offsetMs ?? 0) / 1000;
  const tl = level.timeline;
  const out: InputEdge[] = [];
  const cues = level.cues.filter((c) => opts.secrets || !c.secret);
  const releaseFor = new Map<number, number>();
  for (const c of cues) if (c.edge === 'release' && c.pairOf !== undefined) releaseFor.set(c.pairOf, c.id);
  for (let i = 0; i < cues.length; i++) {
    const c = cues[i];
    if (c.edge === 'release') {
      out.push({ down: false, t: c.t + off });
      continue;
    }
    out.push({ down: true, t: c.t + off });
    if (!releaseFor.has(c.id)) {
      // tap: release after tapBeats or just before the next press cue
      let relBeat = c.beat + tap;
      for (let j = i + 1; j < cues.length; j++) {
        if (cues[j].edge === 'press') { relBeat = Math.min(relBeat, cues[j].beat - 0.05); break; }
      }
      out.push({ down: false, t: timeAtBeat(tl, relBeat) + off });
    }
  }
  return out.sort((a, b) => a.t - b.t);
}

/** Run a level with the given inputs and return the finished run. */
export function playInputs(level: Level, inputs: InputEdge[], opts: { practice?: boolean } = {}): Run {
  const run = new Run(level, { practice: opts.practice });
  for (const e of inputs) run.input(e.down, e.t);
  const end = timeAtBeat(level.timeline, level.endBeat) + 0.5;
  while (run.state.status === 'running' && run.state.t < end) run.stepN(SIM_HZ);
  run.drainEvents();
  return run;
}

export interface SolveResult {
  ok: boolean;
  inputs: InputEdge[];
  nodes: number;
  /** Furthest beat reached by any branch. */
  bestBeat: number;
  /** Decision ticks where the plan deviates from the cue schedule. */
  deviations: number;
}

/**
 * opts.requireShards: shard indices that must be collected (a branch that
 * passes a required shard without it counts as dead). opts.cuePreference
 * false disables the cue-first ordering (pure search).
 */
export function solve(level: Level, opts: { grid?: number; maxNodes?: number; fromSnapshot?: Snapshot; requireShards?: number[]; cuePreference?: boolean } = {}): SolveResult {
  const grid = opts.grid ?? 4;
  const maxNodes = opts.maxNodes ?? 400_000;
  const tl = level.timeline;
  const endTick = Math.ceil(level.endBeat * grid) + 1;
  const run = new Run(level, { record: false });
  if (opts.fromSnapshot) run.restore(opts.fromSnapshot);
  const startTick = Math.max(0, Math.ceil((run.state.beat + 1e-9) * grid));

  // cue schedule on the grid: desired held state per tick
  const cueAt = new Map<number, boolean>();
  const pressTicks = new Set<number>();
  // ticks inside an authored hold (press -> paired release): prefer to keep holding in any mode (rails)
  const holdTicks = new Set<number>();
  if (opts.cuePreference !== false) {
    for (const c of level.cues) if (!c.secret) cueAt.set(Math.round(c.beat * grid), c.edge === 'press');
    for (const c of level.cues) if (c.edge === 'press' && !c.secret) pressTicks.add(Math.round(c.beat * grid));
    for (const c of level.cues) {
      if (c.edge !== 'release' || c.pairOf === undefined || c.secret) continue;
      const pr = level.cues[c.pairOf];
      for (let k = Math.round(pr.beat * grid) + 1; k < Math.round(c.beat * grid); k++) holdTicks.add(k);
    }
  }
  const required = (opts.requireShards ?? []).map((i) => {
    const o = level.objects.find((ob) => ob.kind === 'shard' && ob.index === i);
    if (!o) throw new Error(`no shard ${i}`);
    return { bit: 1 << i, beat: o.beat };
  });
  const missedShard = () => required.some((r) => run.state.beat > r.beat + 0.75 && !(run.state.shards & r.bit));

  interface Frame { tick: number; snap: Snapshot; options: boolean[]; idx: number; held: boolean }
  const failed = new Set<string>();
  const stack: Frame[] = [];
  const path: Array<{ tick: number; held: boolean }> = [];
  let nodes = 0;
  let bestBeat = 0;

  const holdModes = (m: string) => m === 'jet' || m === 'zig';
  const optionsFor = (tick: number, held: boolean): boolean[] => {
    const mode = run.state.player.mode;
    let pref: boolean;
    if (cueAt.has(tick)) pref = cueAt.get(tick)!;
    else if (holdModes(mode)) pref = held;
    else if (holdTicks.has(tick)) pref = held;
    else pref = false; // tap modes: release by default
    return [pref, !pref];
  };
  const keyOf = (tick: number): string => {
    const s = run.state;
    const p = s.player;
    let used = 0;
    for (let i = 0; i < s.used.length; i++) used += s.used[i];
    const tw = s.twin ? `${Math.round(s.twin.y * 32)}:${Math.round(s.twin.vy * 8)}` : '-';
    return `${tick}|${Math.round(p.y * 32)}|${Math.round(p.vy * 8)}|${p.mode}|${p.gravity}|${p.mini ? 1 : 0}|${p.grounded ? 1 : 0}|${p.holding ? 1 : 0}|${p.dashLeft > 0 ? 1 : 0}|${p.rail}|${p.noAuto ? 1 : 0}|${tw}|${used}`;
  };

  let held = run.state.player.holding;
  stack.push({ tick: startTick, snap: run.snapshot(), options: optionsFor(startTick, held), idx: 0, held });

  while (stack.length) {
    if (nodes > maxNodes) break;
    const f = stack[stack.length - 1];
    if (f.idx >= f.options.length) {
      // all options failed from this state
      run.restore(f.snap);
      failed.add(keyOf(f.tick));
      stack.pop();
      path.pop();
      continue;
    }
    const want = f.options[f.idx++];
    nodes++;
    run.restore(f.snap);
    const tTick = timeAtBeat(tl, f.tick / grid);
    let h = f.held;
    // a press cue while already held: release slightly before to make a fresh press
    if (want && h && pressTicks.has(f.tick) && !holdModes(run.state.player.mode)) {
      run.input(false, tTick - 0.004);
      h = false;
    }
    if (want !== h) run.input(want, tTick);
    const nextT = timeAtBeat(tl, (f.tick + 1) / grid);
    run.advanceTo(nextT);
    run.drainEvents();
    const st = run.state;
    bestBeat = Math.max(bestBeat, st.beat);
    if (st.status === 'dead' || missedShard()) continue;
    if (path.length >= stack.length) path.length = stack.length - 1;
    path.push({ tick: f.tick, held: want });
    if (st.status === 'complete' || f.tick + 1 >= endTick) {
      return { ok: st.status === 'complete', inputs: pathToInputs(path, grid, tl, pressTicks), nodes, bestBeat, deviations: countDev(path, cueAt) };
    }
    const nt = f.tick + 1;
    const k = keyOf(nt);
    if (failed.has(k)) { path.pop(); continue; }
    stack.push({ tick: nt, snap: run.snapshot(), options: optionsFor(nt, want), idx: 0, held: want });
  }
  return { ok: false, inputs: pathToInputs(path, grid, tl, pressTicks), nodes, bestBeat, deviations: countDev(path, cueAt) };
}

function pathToInputs(path: Array<{ tick: number; held: boolean }>, grid: number, tl: Level['timeline'], _press: Set<number>): InputEdge[] {
  const out: InputEdge[] = [];
  let held = false;
  for (const p of path) {
    if (p.held !== held) {
      out.push({ down: p.held, t: timeAtBeat(tl, p.tick / grid) });
      held = p.held;
    }
  }
  return out;
}

function countDev(path: Array<{ tick: number; held: boolean }>, cueAt: Map<number, boolean>): number {
  let d = 0;
  for (const p of path) if (cueAt.has(p.tick) && cueAt.get(p.tick) !== p.held) d++;
  return d;
}

export interface CueWindow {
  cueId: number;
  beat: number;
  /** Earliest (negative) and latest shift in ms of this one press that still survives. */
  earlyMs: number;
  lateMs: number;
}

/**
 * Survival window of every required press cue: shift that single press
 * (others stay perfect) and find how early/late it can be without dying in
 * the following beats. Fairness target: windows wider than the OK judgement
 * window, so any judged input survives. Uses snapshots, so it is fast.
 */
export function cueSurvivalWindows(level: Level, o: { maxMs?: number; stepMs?: number } = {}): CueWindow[] {
  const maxMs = o.maxMs ?? 250;
  const stepMs = o.stepMs ?? 5;
  const base = cueInputs(level);
  const tl = level.timeline;
  const out: CueWindow[] = [];
  const run = new Run(level, { record: false });
  for (const e of base) run.input(e.down, e.t);
  const cues = level.cues.filter((c) => c.edge === 'press' && !c.optional);
  for (const c of cues) {
    const snapT = c.t - maxMs / 1000 - 0.02;
    if (snapT <= run.state.t) continue;
    run.advanceTo(snapT);
    run.drainEvents();
    if (run.state.status !== 'running') break;
    const snap = run.snapshot();
    // the press edge for this cue and its release
    const iPress = base.findIndex((e) => e.down && Math.abs(e.t - c.t) < 1e-9);
    const rel = base[iPress + 1];
    const tapLen = rel && !rel.down ? rel.t - c.t : 0.08;
    const endT = timeAtBeat(tl, c.beat + 2.5);
    const survives = (ms: number): boolean => {
      run.restore(snap);
      const edges = base.filter((e) => e.t > snapT && e.t <= endT + 1);
      // rebuild pending inputs with this press shifted
      (run as unknown as { pending: InputEdge[] }).pending = [];
      for (const e of edges) {
        if (e === base[iPress]) run.input(true, c.t + ms / 1000);
        else if (e === rel && rel && !rel.down) run.input(false, c.t + ms / 1000 + tapLen);
        else run.input(e.down, e.t);
      }
      run.advanceTo(endT);
      run.drainEvents();
      return run.state.status !== 'dead';
    };
    let early = 0;
    for (let ms = -stepMs; ms >= -maxMs; ms -= stepMs) { if (!survives(ms)) break; early = ms; }
    let late = 0;
    for (let ms = stepMs; ms <= maxMs; ms += stepMs) { if (!survives(ms)) break; late = ms; }
    out.push({ cueId: c.id, beat: c.beat, earlyMs: early, lateMs: late });
    run.restore(snap);
    (run as unknown as { pending: InputEdge[] }).pending = [];
    for (const e of base) if (e.t > snapT) run.input(e.down, e.t);
  }
  return out;
}
