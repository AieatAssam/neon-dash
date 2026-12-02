import type { SongChart } from '../sim/song';

/**
 * Insane track. 156 BPM, F# minor hard dance, 56 bars (~86 s). Two drops;
 * bars 36-40 are a fake-out break (the build cuts away before DROP 2).
 */
export const OVERCLOCK: SongChart = {
  id: 'overclock',
  title: 'Overclock',
  artist: 'Neon Dash original',
  bpm: 156,
  beatsPerBar: 4,
  offsetSec: 0,
  lengthBars: 56,
  rootMidi: 42, // F#2
  scale: [0, 2, 3, 5, 7, 8, 10],
  progression: [0, -4, -7, -2], // F#m D Bm E
  synth: 'neon',
  sections: [
    { name: 'INTRO', kind: 'intro', startBar: 0, endBar: 8, energy: 0.4 },
    { name: 'BUILD', kind: 'build', startBar: 8, endBar: 16, energy: 0.7 },
    { name: 'DROP', kind: 'drop', startBar: 16, endBar: 28, energy: 1 },
    { name: 'BREAK', kind: 'break', startBar: 28, endBar: 32, energy: 0.4 },
    { name: 'BUILD 2', kind: 'build', startBar: 32, endBar: 36, energy: 0.75 },
    { name: 'FAKE-OUT', kind: 'break', startBar: 36, endBar: 40, energy: 0.5 },
    { name: 'DROP 2', kind: 'drop', startBar: 40, endBar: 52, energy: 1 },
    { name: 'OUTRO', kind: 'outro', startBar: 52, endBar: 56, energy: 0.45 },
  ],
};
