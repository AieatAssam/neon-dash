import type { SongChart } from '../sim/song';

/** Normal track. 128 BPM, G minor electro house, 48 bars (~90 s). */
export const CHROME_HEARTBEAT: SongChart = {
  id: 'chrome-heartbeat',
  title: 'Chrome Heartbeat',
  artist: 'Neon Dash original',
  bpm: 128,
  beatsPerBar: 4,
  offsetSec: 0,
  lengthBars: 48,
  rootMidi: 43, // G2
  scale: [0, 2, 3, 5, 7, 8, 10],
  progression: [0, -7, -4, -5], // Gm Cm Eb D
  synth: 'neon',
  sections: [
    { name: 'INTRO', kind: 'intro', startBar: 0, endBar: 8, energy: 0.3 },
    { name: 'VERSE', kind: 'verse', startBar: 8, endBar: 16, energy: 0.5 },
    { name: 'BUILD', kind: 'build', startBar: 16, endBar: 20, energy: 0.65 },
    { name: 'DROP', kind: 'drop', startBar: 20, endBar: 32, energy: 0.95 },
    { name: 'BREAK', kind: 'break', startBar: 32, endBar: 36, energy: 0.35 },
    { name: 'DROP 2', kind: 'drop', startBar: 36, endBar: 44, energy: 1 },
    { name: 'OUTRO', kind: 'outro', startBar: 44, endBar: 48, energy: 0.4 },
  ],
};
