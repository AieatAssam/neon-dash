import type { SongChart } from '../sim/song';

/**
 * Secret chill level. 124 BPM, Eb dorian deep house / synthwave dawn, 56 bars
 * (~108 s): steady four-on-the-floor groove for long combos, gentle arc.
 * Section bars and bpm are frozen: levels map onto them.
 */
export const AFTERHOURS: SongChart = {
  id: 'afterhours',
  title: 'AFTERHOURS',
  artist: 'Neon Dash original',
  bpm: 124,
  beatsPerBar: 4,
  offsetSec: 0,
  lengthBars: 56,
  rootMidi: 39, // Eb2
  scale: [0, 2, 3, 5, 7, 9, 10], // dorian
  progression: [0, 5, 3, -2], // Ebm7 Ab Gb Db
  synth: 'neon',
  sections: [
    { name: 'INTRO', kind: 'intro', startBar: 0, endBar: 8, energy: 0.3 },
    { name: 'GROOVE', kind: 'verse', startBar: 8, endBar: 16, energy: 0.5 },
    { name: 'RISE', kind: 'build', startBar: 16, endBar: 20, energy: 0.6 },
    { name: 'DROP', kind: 'drop', startBar: 20, endBar: 32, energy: 0.85 },
    { name: 'DRIFT', kind: 'break', startBar: 32, endBar: 40, energy: 0.35 },
    { name: 'DROP 2', kind: 'drop', startBar: 40, endBar: 48, energy: 0.9 },
    { name: 'DAWN', kind: 'outro', startBar: 48, endBar: 56, energy: 0.4 },
  ],
};
