/**
 * Music theory helpers shared by the track synth and the SFX director:
 * scale degrees, diatonic chords per bar and a compact melody notation.
 */
import type { SongChart } from '../../sim/song';

/** Semitone offset (from the chart tonic) of an absolute scale degree (may be negative / > 6). */
export function degSemi(scale: number[], d: number): number {
  const n = scale.length;
  const o = Math.floor(d / n);
  return scale[((d % n) + n) % n] + 12 * o;
}

/** Scale degree whose pitch is the chord root `semi` (nearest degree if not diatonic). */
export function semiToDeg(scale: number[], semi: number): number {
  const o = Math.floor(semi / 12);
  const pc = ((semi % 12) + 12) % 12;
  let best = 0;
  let bestD = 99;
  for (let i = 0; i < scale.length; i++) {
    const d = Math.abs(scale[i] - pc);
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  return best + o * scale.length;
}

/** Chord root semitone (from tonic) for a bar. */
export function chordSemiAt(chart: SongChart, bar: number): number {
  const p = chart.progression.length ? chart.progression : [0];
  return p[((bar % p.length) + p.length) % p.length];
}

/** Chord root as an absolute scale degree for a bar. */
export function chordDegAt(chart: SongChart, bar: number): number {
  return semiToDeg(chart.scale, chordSemiAt(chart, bar));
}

/** Semitones (from tonic) of the diatonic triad (+7th if `seventh`) on a bar's chord, root position. */
export function chordTones(chart: SongChart, bar: number, seventh = false): number[] {
  const c = chordDegAt(chart, bar);
  const ds = seventh ? [0, 2, 4, 6] : [0, 2, 4];
  return ds.map((d) => degSemi(chart.scale, c + d));
}

/** Fold a MIDI note into [lo, lo+12). */
export function fold(m: number, lo: number): number {
  while (m < lo) m += 12;
  while (m >= lo + 12) m -= 12;
  return m;
}

export interface MelNote {
  /** Beat from the start of the phrase. */
  beat: number;
  /** Absolute scale degree. */
  deg: number;
  len: number;
  accent: boolean;
}

/**
 * Parse melody notation: whitespace-separated tokens `deg:len` (len in
 * beats, defaults to the previous length), `r:len` for rests, `!` suffix for
 * an accent; `|` separates bars (purely visual, checked by tests to sum to 4).
 * Example: "4:.75 4 2:.5 0:1 2 | ..."
 */
export function parseMelody(src: string): MelNote[] {
  const out: MelNote[] = [];
  let beat = 0;
  let len = 1;
  for (const tok of src.split(/\s+/)) {
    if (!tok || tok === '|') continue;
    const acc = tok.endsWith('!');
    const body = acc ? tok.slice(0, -1) : tok;
    const [d, l] = body.split(':');
    if (l !== undefined) len = parseFloat(l);
    if (d !== 'r') out.push({ beat, deg: parseInt(d, 10), len, accent: acc });
    beat += len;
  }
  return out;
}

/** Bar lengths (in beats) of a melody string, for validation. */
export function melodyBarLengths(src: string): number[] {
  return src.split('|').map((bar) => {
    let len = 1;
    let sum = 0;
    for (const tok of bar.trim().split(/\s+/)) {
      if (!tok) continue;
      const body = tok.endsWith('!') ? tok.slice(0, -1) : tok;
      const l = body.split(':')[1];
      if (l !== undefined) len = parseFloat(l);
      sum += len;
    }
    return sum;
  });
}
