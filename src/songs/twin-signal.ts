import type { SongChart } from '../sim/song';

/**
 * 140 BPM, E minor call-and-response: two lead voices panned hard left and
 * right answer each other (the level has two mirrored runners). 52 bars
 * (~89 s). Calls alternate per bar in SIGNAL and every half bar in the drops.
 * Section bars and bpm are frozen: levels map onto them.
 */
export const TWIN_SIGNAL: SongChart = {
  id: 'twin-signal',
  title: 'TWIN SIGNAL',
  artist: 'Neon Dash original',
  bpm: 140,
  beatsPerBar: 4,
  offsetSec: 0,
  lengthBars: 52,
  rootMidi: 40, // E2
  scale: [0, 2, 3, 5, 7, 8, 10],
  progression: [0, -4, 3, -2], // Em C G D
  synth: 'neon',
  sections: [
    { name: 'INTRO', kind: 'intro', startBar: 0, endBar: 8, energy: 0.3 },
    { name: 'SIGNAL', kind: 'verse', startBar: 8, endBar: 16, energy: 0.5 },
    { name: 'BUILD', kind: 'build', startBar: 16, endBar: 20, energy: 0.7 },
    { name: 'DROP', kind: 'drop', startBar: 20, endBar: 32, energy: 1 },
    { name: 'BREAK', kind: 'break', startBar: 32, endBar: 36, energy: 0.35 },
    { name: 'BUILD 2', kind: 'build', startBar: 36, endBar: 40, energy: 0.75 },
    { name: 'DROP 2', kind: 'drop', startBar: 40, endBar: 48, energy: 1 },
    { name: 'OUTRO', kind: 'outro', startBar: 48, endBar: 52, energy: 0.4 },
  ],
};
