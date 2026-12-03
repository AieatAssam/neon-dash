/**
 * Verification of generated levels.
 *
 * - cueBotCheck: one headless run with the metronome cue bot (cheap: one
 *   pass over the level). Must complete with 0 MISS / 0 OFF and no shard.
 * - windowCheck: survival-window check at fixed probes. Same method as
 *   cueSurvivalWindows (shift ONE press, and its release, keep the rest
 *   perfect, simulate 2.5 beats), but it only probes ±T/3, ±2T/3 and ±T
 *   instead of scanning 5 ms steps, so it is ~10x cheaper. Jet presses are
 *   optional cues but are probed too.
 */
import { SIM_HZ } from '../sim/constants';
import type { Level } from '../sim/level';
import { Run, type InputEdge } from '../sim/run';
import { cueInputs, playInputs } from '../sim/solver';
import { beatAtTime, speedAtBeat, timeAtBeat, xAtBeat } from '../sim/timeline';

export interface BotReport {
  ok: boolean;
  /** Beat where it failed (death, miss or off), or null. */
  failBeat: number | null;
  reason: string;
}

/**
 * Put a fresh run at `beat` as if it had run there at rest on the floor
 * (used to check one endless chunk without replaying the ones before it;
 * every block starts at rest, so this is the state the chunk is entered in).
 */
export function runFrom(level: Level, beat: number, opts: { record?: boolean } = {}): Run {
  const run = new Run(level, { record: opts.record ?? false });
  if (beat <= 0) return run;
  const s = run.state;
  const tl = level.timeline;
  s.step = Math.floor(timeAtBeat(tl, beat) * SIM_HZ);
  s.t = s.step / SIM_HZ;
  s.beat = beatAtTime(tl, s.t);
  s.x = xAtBeat(tl, s.beat);
  s.speed = speedAtBeat(tl, s.beat);
  s.lastBeatInt = Math.floor(s.beat);
  return run;
}

function playFrom(level: Level, fromBeat: number, secrets = false): Run {
  if (!fromBeat) return playInputs(level, cueInputs(level, { secrets }));
  const run = runFrom(level, fromBeat);
  for (const e of cueInputs(level, { secrets })) if (e.t > run.state.t) run.input(e.down, e.t);
  const end = timeAtBeat(level.timeline, level.endBeat) + 0.5;
  while (run.state.status === 'running' && run.state.t < end) { run.stepN(SIM_HZ); run.drainEvents(); }
  return run;
}

export function cueBotCheck(level: Level, fromBeat = 0): BotReport {
  const run = playFrom(level, fromBeat);
  const st = run.state;
  if (st.status !== 'complete') return { ok: false, failBeat: st.beat, reason: `${st.status} (${st.deathCause ?? ''}) at ${st.beat.toFixed(2)}` };
  if (st.counts.miss || st.counts.off) {
    // find the first missed / off cue from a replay with events
    const r2 = runFrom(level, fromBeat);
    for (const e of cueInputs(level)) if (e.t > r2.state.t) r2.input(e.down, e.t);
    const end = timeAtBeat(level.timeline, level.endBeat) + 0.5;
    while (r2.state.status === 'running' && r2.state.t < end) {
      r2.stepN(SIM_HZ / 4);
      for (const ev of r2.drainEvents()) {
        if (ev.type === 'judge' && (ev.grade === 'miss' || ev.grade === 'off')) {
          return { ok: false, failBeat: r2.state.beat, reason: `${ev.grade} at ${r2.state.beat.toFixed(2)}` };
        }
      }
    }
    return { ok: false, failBeat: null, reason: 'miss/off' };
  }
  if (st.shards !== 0) return { ok: false, failBeat: null, reason: 'cue bot collects a shard' };
  return { ok: true, failBeat: null, reason: '' };
}

/** All three shards are reachable by the cue bot playing the secret cues too. */
export function secretLineCheck(level: Level): boolean {
  return secretShards(level) === 7;
}

/** Bitmask of the shards the cue bot collects playing the secret cues too (0 if it dies). */
export function secretShards(level: Level): number {
  const run = playInputs(level, cueInputs(level, { secrets: true }));
  return run.state.status === 'complete' ? run.state.shards : 0;
}

export interface WindowFail { beat: number; ms: number }

/**
 * Returns the cues whose press cannot be shifted by up to ±maxMs (probed at
 * thirds) without dying within 2.5 beats. Empty = fair.
 */
export function windowCheck(level: Level, maxMs: number, o: { probes?: number[]; stopAfter?: number } = {}): WindowFail[] {
  const probes = o.probes ?? [-maxMs, maxMs, (-2 * maxMs) / 3, (2 * maxMs) / 3, -maxMs / 3, maxMs / 3];
  const stopAfter = o.stopAfter ?? Infinity;
  const base = cueInputs(level);
  const tl = level.timeline;
  const fails: WindowFail[] = [];
  const run = new Run(level, { record: false });
  for (const e of base) run.input(e.down, e.t);
  const cues = level.cues.filter((c) => c.edge === 'press' && !c.secret && (!c.optional || c.action === 'jet'));
  const margin = (maxMs + 20) / 1000;
  for (const c of cues) {
    const snapT = c.t - margin;
    if (snapT <= run.state.t) continue;
    run.advanceTo(snapT);
    run.drainEvents();
    if (run.state.status !== 'running') break;
    const snap = run.snapshot();
    const tNow = run.state.t;
    const iPress = base.findIndex((e) => e.down && Math.abs(e.t - c.t) < 1e-9);
    const rel = base[iPress + 1];
    const tapLen = rel && !rel.down ? rel.t - c.t : 0.08;
    const endT = timeAtBeat(tl, c.beat + 2.5);
    // every edge not yet applied at the snapshot (inputs apply at the first step at or after their time)
    const edges = base.filter((e) => e.t > tNow + 1e-12 && e.t <= endT + 1);
    for (const ms of probes) {
      run.restore(snap);
      (run as unknown as { pending: InputEdge[] }).pending = [];
      for (const e of edges) {
        if (e === base[iPress]) run.input(true, c.t + ms / 1000);
        else if (e === rel && rel && !rel.down) run.input(false, c.t + ms / 1000 + tapLen);
        else run.input(e.down, e.t);
      }
      run.advanceTo(endT);
      run.drainEvents();
      if ((run.state.status as string) === 'dead') { fails.push({ beat: c.beat, ms: Math.round(ms) }); break; }
    }
    if (fails.length >= stopAfter) break;
    run.restore(snap);
    (run as unknown as { pending: InputEdge[] }).pending = [];
    for (const e of base) if (e.t > tNow + 1e-12) run.input(e.down, e.t);
  }
  return fails;
}
