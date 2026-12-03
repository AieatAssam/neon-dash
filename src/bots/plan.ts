/**
 * The ideal input plan of a level: exactly the edges `cueInputs()` produces for
 * the metronome bot (secret cues skipped), annotated for the human model.
 * Times are ideal song times in seconds. Tests check they match cueInputs().
 */
import type { Cue, Level } from '../sim/level';
import { timeAtBeat } from '../sim/timeline';

export type EdgeKind = 'press' | 'release' | 'tap';

export interface PlanEdge {
  /** Index in time order (also the index into every per-attempt array). */
  i: number;
  down: boolean;
  /** Ideal song time, seconds. */
  t: number;
  /**
   * press: a press cue. release: explicit release cue (hold modes).
   * tap: the implicit release that ends a tap press (not a cue, never a MISS).
   */
  kind: EdgeKind;
  /** Level cue id. Tap edges carry the cue id of the press they end. */
  cueId: number;
  /** Cue beat (tap edges: the beat of their press). */
  beat: number;
  /** Cue action (jump, jet, zig, ...). */
  action: Cue['action'];
  /** Optional cues never MISS (jet holds). */
  optional: boolean;
  /** Hold cue (jet or zig): its release is noisier and can over- or under-hold. */
  hold: boolean;
  /** Plan index of the press this release/tap belongs to, or -1. */
  pressI: number;
  /** For a press: plan index of its implicit tap release, or -1. */
  tapI: number;
  /** Ideal gap to the previous plan edge, ms. */
  gapMs: number;
  /**
   * Ideal gap to the previous judged edge (press or hold release), ms. The tempo
   * term uses this one: the implicit end of a tap is not a timed action.
   */
  cueGapMs: number;
  /** SD multiplier from a mode/speed/gravity change within the next 3 press cues (>= 1). */
  surprise: number;
  /**
   * Syncopated: the cue beat is off the eighth-note grid (e.g. x.25, x.75).
   * Such a cue cannot be anticipated from the pulse alone on first sight.
   */
  offGrid: boolean;
  /**
   * Judged edges since the last rest (a gap of at least REST_BEATS between
   * judged edges), counting this one. Drives the fatigue term of the human model.
   */
  chain: number;
}

/** A gap of at least this many beats between judged edges is a rest (resets the fatigue chain). */
export const REST_BEATS = 2;

/** A plan edge is a real cue edge (judged) rather than an implicit tap release. */
export function isJudged(e: PlanEdge): boolean {
  return e.kind !== 'tap';
}

const SURPRISE_MULT = [1.5, 1.25, 1.1] as const;

export function buildPlan(level: Level): PlanEdge[] {
  const cues = level.cues.filter((c) => !c.secret);
  const releaseFor = new Set<number>();
  for (const c of cues) if (c.edge === 'release' && c.pairOf !== undefined) releaseFor.add(c.pairOf);

  interface Raw {
    down: boolean;
    t: number;
    kind: EdgeKind;
    cueId: number;
    beat: number;
    action: Cue['action'];
    optional: boolean;
    hold: boolean;
    press: Raw | null;
    tap: Raw | null;
  }
  const raws: Raw[] = [];
  const pressById = new Map<number, Raw>();
  for (let i = 0; i < cues.length; i++) {
    const c = cues[i];
    // jet/zig holds, and authored holds in runner (boost rail grinds: press, hold, release to launch)
    const hold = c.action === 'jet' || c.action === 'zig' || (c.action === 'jump' && (releaseFor.has(c.id) || (c.edge === 'release' && c.pairOf !== undefined)));
    if (c.edge === 'release') {
      const press = c.pairOf !== undefined ? pressById.get(c.pairOf) ?? null : null;
      raws.push({ down: false, t: c.t, kind: 'release', cueId: c.id, beat: c.beat, action: c.action, optional: c.optional, hold, press, tap: null });
      continue;
    }
    const pr: Raw = { down: true, t: c.t, kind: 'press', cueId: c.id, beat: c.beat, action: c.action, optional: c.optional, hold, press: null, tap: null };
    raws.push(pr);
    pressById.set(c.id, pr);
    if (!releaseFor.has(c.id)) {
      // same rule as cueInputs(): release after 0.25 beats or just before the next press cue
      let relBeat = c.beat + 0.25;
      for (let j = i + 1; j < cues.length; j++) {
        if (cues[j].edge === 'press') { relBeat = Math.min(relBeat, cues[j].beat - 0.05); break; }
      }
      const tap: Raw = {
        down: false, t: timeAtBeat(level.timeline, relBeat), kind: 'tap', cueId: c.id, beat: c.beat,
        action: c.action, optional: false, hold: false, press: pr, tap: null,
      };
      pr.tap = tap;
      raws.push(tap);
    }
  }
  // stable sort by time, like cueInputs()
  raws.sort((a, b) => a.t - b.t);
  const index = new Map<Raw, number>();
  raws.forEach((r, i) => index.set(r, i));

  const edges: PlanEdge[] = raws.map((r, i) => ({
    i,
    down: r.down,
    t: r.t,
    kind: r.kind,
    cueId: r.cueId,
    beat: r.beat,
    action: r.action,
    optional: r.optional,
    hold: r.hold,
    pressI: r.press ? index.get(r.press)! : -1,
    tapI: r.tap ? index.get(r.tap)! : -1,
    gapMs: i === 0 ? 1e9 : (r.t - raws[i - 1].t) * 1000,
    cueGapMs: 1e9,
    surprise: 1,
    offGrid: Math.abs(r.beat * 2 - Math.round(r.beat * 2)) > 1e-6,
    chain: 0,
  }));
  let lastJudged = -Infinity;
  let lastJudgedBeat = -Infinity;
  let chain = 0;
  for (const e of edges) {
    e.cueGapMs = Number.isFinite(lastJudged) ? (e.t - lastJudged) * 1000 : 1e9;
    if (e.kind !== 'tap') {
      // release cues carry the beat of their own cue; taps inherit their press's chain below
      chain = e.beat - lastJudgedBeat >= REST_BEATS ? 1 : chain + 1;
      e.chain = chain;
      lastJudged = e.t;
      lastJudgedBeat = e.beat;
    }
  }

  // surprise: the first press cues after a mode / speed / gravity portal
  const presses = edges.filter((e) => e.kind === 'press');
  for (const o of level.objects) {
    if (o.kind !== 'portal') continue;
    const eff = o.portal;
    if (eff.type !== 'mode' && eff.type !== 'speed' && eff.type !== 'gravity') continue;
    const after = presses.filter((e) => e.beat >= o.beat - 1e-9).slice(0, SURPRISE_MULT.length);
    after.forEach((e, k) => { e.surprise = Math.max(e.surprise, SURPRISE_MULT[k]); });
    // the release that ends a hold cue inherits its press's surprise
    for (const e of after) for (const r of edges) if (r.pressI === e.i && r.kind === 'release') r.surprise = Math.max(r.surprise, e.surprise);
  }
  for (const e of edges) {
    if (e.kind === 'tap' && e.pressI >= 0) {
      e.surprise = edges[e.pressI].surprise;
      e.chain = edges[e.pressI].chain;
    }
  }
  return edges;
}
