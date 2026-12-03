import type { SongChart } from '../sim/song';

/** Hard track. 144 BPM, E phrygian acid techno, 48 bars (~80 s). */
export const ACID_RAIN: SongChart = {
  id: 'acid-rain',
  title: 'Acid Rain',
  artist: 'Neon Dash original',
  bpm: 144,
  beatsPerBar: 4,
  offsetSec: 0,
  lengthBars: 48,
  rootMidi: 40, // E2
  scale: [0, 1, 3, 5, 7, 8, 10],
  progression: [0, 0, -2, 1], // Em Em D F
  synth: 'neon',
  sections: [
    { name: 'INTRO', kind: 'intro', startBar: 0, endBar: 8, energy: 0.35 },
    { name: 'BUILD', kind: 'build', startBar: 8, endBar: 16, energy: 0.65 },
    { name: 'DROP', kind: 'drop', startBar: 16, endBar: 28, energy: 1 },
    { name: 'BREAK', kind: 'break', startBar: 28, endBar: 32, energy: 0.4 },
    { name: 'BUILD 2', kind: 'build', startBar: 32, endBar: 36, energy: 0.7 },
    { name: 'DROP 2', kind: 'drop', startBar: 36, endBar: 44, energy: 1 },
    { name: 'OUTRO', kind: 'outro', startBar: 44, endBar: 48, energy: 0.45 },
  ],
};
