import type { SongChart } from '../sim/song';

/**
 * Endless/daily loop. 132 BPM, C minor, 32 bars (~58 s) that loop seamlessly:
 * bar 32 is bar 0 again, so there is no intro or outro.
 */
export const ENDLESS_GRID: SongChart = {
  id: 'endless-grid',
  title: 'Endless Grid',
  artist: 'Neon Dash original',
  bpm: 132,
  beatsPerBar: 4,
  offsetSec: 0,
  lengthBars: 32,
  rootMidi: 36, // C2
  scale: [0, 2, 3, 5, 7, 8, 10],
  progression: [0, -4, -7, -2], // Cm Ab F Bb
  synth: 'neon',
  parts: { loop: true },
  sections: [
    { name: 'GRID A', kind: 'verse', startBar: 0, endBar: 8, energy: 0.6 },
    { name: 'GRID B', kind: 'drop', startBar: 8, endBar: 16, energy: 0.9 },
    { name: 'GRID C', kind: 'break', startBar: 16, endBar: 24, energy: 0.5 },
    { name: 'GRID D', kind: 'drop', startBar: 24, endBar: 32, energy: 1 },
  ],
};
