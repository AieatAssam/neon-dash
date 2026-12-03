import type { SongChart } from '../sim/song';

/**
 * 132 BPM, D minor crystalline glitch electro (bells, plucks, stuttered
 * hats), 48 bars (~87 s). Section bars and bpm are frozen: levels map onto them.
 */
export const GLASS_CIRCUIT: SongChart = {
  id: 'glass-circuit',
  title: 'GLASS CIRCUIT',
  artist: 'Neon Dash original',
  bpm: 132,
  beatsPerBar: 4,
  offsetSec: 0,
  lengthBars: 48,
  rootMidi: 38, // D2
  scale: [0, 2, 3, 5, 7, 8, 10],
  progression: [0, 3, -2, -4], // Dm F C Bb
  synth: 'neon',
  sections: [
    { name: 'INTRO', kind: 'intro', startBar: 0, endBar: 8, energy: 0.3 },
    { name: 'BUILD', kind: 'build', startBar: 8, endBar: 16, energy: 0.65 },
    { name: 'DROP', kind: 'drop', startBar: 16, endBar: 28, energy: 1 },
    { name: 'BREAK', kind: 'break', startBar: 28, endBar: 36, energy: 0.35 },
    { name: 'DROP 2', kind: 'drop', startBar: 36, endBar: 44, energy: 1 },
    { name: 'OUTRO', kind: 'outro', startBar: 44, endBar: 48, energy: 0.4 },
  ],
};
