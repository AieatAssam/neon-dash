import type { SongChart } from '../sim/song';

/** Level 1 track. 136 BPM, A minor, 42 bars (~74 s). */
export const VOLTAGE_ALLEY: SongChart = {
  id: 'voltage-alley',
  title: 'Voltage Alley',
  artist: 'Neon Dash original',
  bpm: 136,
  beatsPerBar: 4,
  offsetSec: 0,
  lengthBars: 42,
  rootMidi: 45, // A2
  scale: [0, 2, 3, 5, 7, 8, 10],
  progression: [0, -4, 3, -2], // Am F C G
  synth: 'placeholder',
  sections: [
    { name: 'INTRO', kind: 'intro', startBar: 0, endBar: 8, energy: 0.3 },
    { name: 'BUILD', kind: 'build', startBar: 8, endBar: 16, energy: 0.6 },
    { name: 'DROP', kind: 'drop', startBar: 16, endBar: 28, energy: 1 },
    { name: 'BREAK', kind: 'break', startBar: 28, endBar: 32, energy: 0.35 },
    { name: 'DROP 2', kind: 'drop', startBar: 32, endBar: 40, energy: 1 },
    { name: 'OUTRO', kind: 'outro', startBar: 40, endBar: 42, energy: 0.4 },
  ],
};
