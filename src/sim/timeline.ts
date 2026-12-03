import { TILES_PER_BEAT } from './constants';

/**
 * Beat <-> time <-> x mapping. The music is the master clock:
 *   beat(t) = (t - offsetSec) * bpm / 60
 *   x(beat) = integral of TILES_PER_BEAT * speed(beat)
 * Speed changes only re-map beat -> x, so everything authored in beats stays
 * on the beat grid at any speed.
 */
export interface SpeedSegment {
  /** Beat where this multiplier starts. */
  beat: number;
  mult: number;
  /** x at `beat` (filled by buildTimeline). */
  x: number;
}

export interface Timeline {
  bpm: number;
  offsetSec: number;
  segments: SpeedSegment[];
}

export function buildTimeline(bpm: number, offsetSec: number, changes: Array<{ beat: number; mult: number }>, startMult = 1): Timeline {
  const sorted = [...changes].sort((a, b) => a.beat - b.beat);
  const segments: SpeedSegment[] = [{ beat: -1e9, mult: startMult, x: 0 }];
  let x = 0;
  let prevBeat = 0;
  let prevMult = startMult;
  for (const c of sorted) {
    if (c.beat < 0) throw new Error('speed change before beat 0');
    x += (c.beat - prevBeat) * TILES_PER_BEAT * prevMult;
    segments.push({ beat: c.beat, mult: c.mult, x });
    prevBeat = c.beat;
    prevMult = c.mult;
  }
  // first segment anchored at beat 0, x 0, extends backwards linearly
  segments[0] = { beat: 0, mult: startMult, x: 0 };
  return { bpm, offsetSec, segments };
}

export function beatAtTime(tl: Timeline, t: number): number {
  return ((t - tl.offsetSec) * tl.bpm) / 60;
}

export function timeAtBeat(tl: Timeline, beat: number): number {
  return tl.offsetSec + (beat * 60) / tl.bpm;
}

function segmentIndexAtBeat(tl: Timeline, beat: number): number {
  const s = tl.segments;
  let lo = 0;
  let hi = s.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (s[mid].beat <= beat) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

export function xAtBeat(tl: Timeline, beat: number): number {
  const seg = tl.segments[segmentIndexAtBeat(tl, beat)];
  return seg.x + (beat - seg.beat) * TILES_PER_BEAT * seg.mult;
}

export function speedAtBeat(tl: Timeline, beat: number): number {
  return tl.segments[segmentIndexAtBeat(tl, beat)].mult;
}

export function xAtTime(tl: Timeline, t: number): number {
  return xAtBeat(tl, beatAtTime(tl, t));
}

/** Inverse of xAtBeat (x is strictly increasing). */
export function beatAtX(tl: Timeline, x: number): number {
  const s = tl.segments;
  let i = s.length - 1;
  while (i > 0 && s[i].x > x) i--;
  return s[i].beat + (x - s[i].x) / (TILES_PER_BEAT * s[i].mult);
}
