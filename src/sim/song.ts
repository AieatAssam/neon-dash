/**
 * Song chart format. A chart is pure data shared by the level (sections,
 * tempo), the audio track renderer (notes, energy) and the visuals (energy,
 * section kind). Agent C extends `parts` for full tracks; the sim only reads
 * bpm, beatsPerBar, offsetSec, lengthBars and sections.
 */

export type SectionKind = 'intro' | 'verse' | 'build' | 'drop' | 'break' | 'outro';

export interface SongSection {
  /** Display name, e.g. "DROP 1". */
  name: string;
  kind: SectionKind;
  /** Inclusive start bar, exclusive end bar (bar 0 starts at beat 0). */
  startBar: number;
  endBar: number;
  /** 0..1 musical intensity; drives visuals and music layers. */
  energy: number;
}

/** Note in a pattern, positioned in beats from the start of the pattern. */
export interface ChartNote {
  beat: number;
  /** Semitones relative to chart.rootMidi. */
  note: number;
  /** Length in beats. */
  len: number;
  vel?: number;
}

export interface SongChart {
  id: string;
  title: string;
  /** Free text, e.g. "Neon Dash original". */
  artist: string;
  bpm: number;
  beatsPerBar: 4;
  /** Audio time (s) at which beat 0 sounds. Usually 0. */
  offsetSec: number;
  lengthBars: number;
  /** MIDI note of the tonic, e.g. 45 = A2. */
  rootMidi: number;
  /** Scale degrees in semitones, e.g. natural minor [0,2,3,5,7,8,10]. */
  scale: number[];
  /** Chord roots (semitones from root) cycling one per bar. */
  progression: number[];
  sections: SongSection[];
  /**
   * Which synth renders this chart (see src/audio/tracks). 'placeholder' is
   * the phase-1 renderer. Unknown ids fall back to 'placeholder'.
   */
  synth: string;
  /** Free-form per-synth data (melodies, drum patterns, sound design). */
  parts?: Record<string, unknown>;
}

export function chartBeatSec(chart: SongChart): number {
  return 60 / chart.bpm;
}

export function chartLengthBeats(chart: SongChart): number {
  return chart.lengthBars * chart.beatsPerBar;
}

export function chartDurationSec(chart: SongChart): number {
  return chart.offsetSec + chartLengthBeats(chart) * chartBeatSec(chart);
}

/** Section index containing a bar (clamped). */
export function sectionIndexAtBar(chart: SongChart, bar: number): number {
  const s = chart.sections;
  for (let i = s.length - 1; i >= 0; i--) if (bar >= s[i].startBar) return i;
  return 0;
}
