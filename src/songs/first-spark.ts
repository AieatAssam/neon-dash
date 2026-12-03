import type { SongChart } from '../sim/song';

/** Tutorial track. 118 BPM, F major warm synthwave, 40 bars (~81 s). */
export const FIRST_SPARK: SongChart = {
  id: 'first-spark',
  title: 'First Spark',
  artist: 'Neon Dash original',
  bpm: 118,
  beatsPerBar: 4,
  offsetSec: 0,
  lengthBars: 40,
  rootMidi: 41, // F2
  scale: [0, 2, 4, 5, 7, 9, 11],
  progression: [0, -5, -3, -7], // F C Dm Bb
  synth: 'neon',
  sections: [
    { name: 'INTRO', kind: 'intro', startBar: 0, endBar: 8, energy: 0.25 },
    { name: 'VERSE', kind: 'verse', startBar: 8, endBar: 16, energy: 0.45 },
    { name: 'BUILD', kind: 'build', startBar: 16, endBar: 20, energy: 0.6 },
    { name: 'DROP', kind: 'drop', startBar: 20, endBar: 32, energy: 0.8 },
    { name: 'BREAK', kind: 'break', startBar: 32, endBar: 36, energy: 0.35 },
    { name: 'OUTRO', kind: 'outro', startBar: 36, endBar: 40, energy: 0.3 },
  ],
};
