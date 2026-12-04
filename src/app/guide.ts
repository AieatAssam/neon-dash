/**
 * Timing guide + onboarding coach (app side, no DOM).
 *
 * - The guide picks the next cues (at most GUIDE_MAX) and hands them to the
 *   renderers as ViewState.guide: each gets a takeoff bar and two arrows that
 *   meet on it on the cue's beat (never a circle: circles are rings, the
 *   "tap while inside" objects). Ring cues get no guide: the ring itself
 *   animates its closing cue and lights up while the player is inside it.
 * - The coach is the one-line prompt the HUD shows for a verb the player has
 *   not performed yet ("TAP", "HOLD TO FLY", ...), anchored at the next cue.
 *
 * Cue positions use the reference path (the cue bot's run), computed once per
 * level. Endless levels grow under the run, so they use the live player y.
 */
import { DT, PLAYER_SIZE, PLAYER_SIZE_MINI } from '../sim/constants';
import type { Cue, Level } from '../sim/level';
import { Run, type RunState } from '../sim/run';
import { cueInputs } from '../sim/solver';
import { timeAtBeat, xAtBeat } from '../sim/timeline';
import type { GuideCue, GuideView } from '../render/types';
import { isLearned, promptFor, verbOf, type Device, type Verb } from './tutorial';

export const GUIDE_MAX = 3;
/** Cues further ahead than this (beats) are not guided yet. */
const AHEAD_BEATS = 3;
/** New-verb prompts show this far ahead (beats). */
export const COACH_AHEAD_BEATS = 6;

const pathCache = new WeakMap<Level, Float32Array>();

/** Player centre y at every cue on the reference (cue bot) path; NaN where the bot never got there. */
export function cuePath(level: Level): Float32Array {
  let ys = pathCache.get(level);
  if (ys) return ys;
  ys = new Float32Array(level.cues.length).fill(NaN);
  const run = new Run(level, { record: false });
  for (const e of cueInputs(level)) run.input(e.down, e.t);
  const end = timeAtBeat(level.timeline, level.endBeat) + 0.2;
  let ci = 0;
  const cues = level.cues;
  while (run.state.status === 'running' && run.state.t < end && ci < cues.length) {
    const s = run.state;
    // the player's position on the step at the cue (before the input acts)
    while (ci < cues.length && cues[ci].t <= s.t + DT / 2) {
      const p = s.player;
      ys[ci] = p.y + (p.mini ? PLAYER_SIZE_MINI : PLAYER_SIZE) / 2;
      ci++;
    }
    run.stepOnce();
  }
  run.drainEvents();
  pathCache.set(level, ys);
  return ys;
}

/** A cue the guide shows: required presses, and releases/optional cues of hold modes. */
function guided(c: Cue): boolean {
  if (c.secret) return false;
  const hold = c.action === 'jet' || c.action === 'zig';
  if (c.edge === 'release') return hold;
  return !c.optional || hold;
}

export interface Coach {
  text: string;
  verb: Verb;
  /** World anchor (the cue's guide position). */
  x: number;
  y: number;
  beat: number;
}

export class Guide {
  private pool: GuideCue[] = Array.from({ length: GUIDE_MAX }, () => ({ x: 0, y: 0, beat: 0, release: false, strong: false }));
  readonly view: GuideView = { cues: this.pool, n: 0 };
  coach: Coach | null = null;
  private coachObj: Coach = { text: '', verb: 'jump', x: 0, y: 0, beat: 0 };
  private path: Float32Array | null = null;
  private level: Level | null = null;

  /** Call when the level object changes (start, endless growth). */
  setLevel(level: Level, usePath: boolean): void {
    this.level = level;
    this.path = usePath ? cuePath(level) : null;
  }

  /**
   * Rebuild for this frame. `show`: the guide setting resolved for this run.
   * Returns the GuideView (or null when nothing is drawn).
   */
  update(run: RunState, beat: number, show: boolean, device: Device): GuideView | null {
    const L = this.level;
    this.coach = null;
    this.view.n = 0;
    if (!L || run.status !== 'running') return null;
    const cues = L.cues;
    const p = run.player;
    const liveY = p.y + (p.mini ? PLAYER_SIZE_MINI : PLAYER_SIZE) / 2;
    const onboarding = !isLearned('jump');
    let n = 0;
    // the coach may anchor further ahead than the guide (the first prompt is up from the count-in;
    // a new verb's prompt is up 6 beats ahead, so a first ring is announced before its pad launches)
    const coachAhead = onboarding ? 10 : COACH_AHEAD_BEATS;
    for (let i = run.nextCue; i < cues.length; i++) {
      const c = cues[i];
      if (c.beat > beat + coachAhead || (n >= GUIDE_MAX && this.coach)) break;
      if (run.cueState[i] !== 0 || !guided(c) || c.beat < beat - 0.3) continue;
      const verb = verbOf(c.action);
      // a new verb: the jump first (onboarding), then each other verb once the jump is known
      const fresh = !isLearned(verb) && (verb === 'jump' || !onboarding);
      const py = this.path ? this.path[i] : NaN;
      const x = xAtBeat(L.timeline, c.beat);
      const y = Number.isFinite(py) ? py : liveY;
      if (fresh && !this.coach && !(verb === 'jump' && c.optional)) {
        const k = this.coachObj;
        k.text = promptFor(c, device);
        k.verb = verb;
        k.x = x;
        k.y = y;
        k.beat = c.beat;
        this.coach = k;
      }
      // a ring animates its own closing cue: never stack a guide marker on it
      if (verb === 'ring') continue;
      if (n >= GUIDE_MAX || c.beat > beat + AHEAD_BEATS) continue;
      if (!show && !fresh && !onboarding) continue;
      const g = this.pool[n++];
      g.x = x;
      g.y = y;
      g.beat = c.beat;
      g.release = c.edge === 'release';
      g.strong = fresh || onboarding;
    }
    this.view.n = n;
    return n ? this.view : null;
  }
}
