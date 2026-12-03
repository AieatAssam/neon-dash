import type { SongChart } from '../sim/song';

/**
 * The finale. 164 BPM, C# harmonic minor, 72 bars (~105 s) with a boss fight.
 * Section bars and bpm are frozen: the level maps boss phases onto them.
 *
 *   BOSS PHASE 1  bars 32-48: 2-bar boss call (aggressive lead) then a 2-bar
 *                 answer with drums only, x4 (calls on bars 32,36,40,44).
 *   BOSS PHASE 2  bars 48-59: half-bar exchanges (call on beats 1-2, answer
 *                 gap on beats 3-4 of every bar), denser drums.
 *   SILENCE       bar 59: one bar of near-silence (only a soft tick per beat).
 *   FINISHER      bars 60-62: 8 huge on-beat hits.
 *   VICTORY       bars 62-72: victory outro.
 */
export const FINAL_FREQUENCY: SongChart = {
  id: 'final-frequency',
  title: 'FINAL FREQUENCY',
  artist: 'Neon Dash original',
  bpm: 164,
  beatsPerBar: 4,
  offsetSec: 0,
  lengthBars: 72,
  rootMidi: 37, // C#2
  scale: [0, 2, 3, 5, 7, 8, 11], // harmonic minor
  progression: [0, -4, 5, 7], // C#m A F#m G#
  synth: 'neon',
  sections: [
    { name: 'INTRO', kind: 'intro', startBar: 0, endBar: 8, energy: 0.35 },
    { name: 'BUILD', kind: 'build', startBar: 8, endBar: 16, energy: 0.7 },
    { name: 'DROP 1', kind: 'drop', startBar: 16, endBar: 28, energy: 1 },
    { name: 'BREAK', kind: 'break', startBar: 28, endBar: 32, energy: 0.4 },
    { name: 'BOSS PHASE 1', kind: 'drop', startBar: 32, endBar: 48, energy: 0.9 },
    { name: 'BOSS PHASE 2', kind: 'drop', startBar: 48, endBar: 59, energy: 1 },
    { name: 'SILENCE', kind: 'break', startBar: 59, endBar: 60, energy: 0.1 },
    { name: 'FINISHER', kind: 'drop', startBar: 60, endBar: 62, energy: 1 },
    { name: 'VICTORY', kind: 'outro', startBar: 62, endBar: 72, energy: 0.6 },
  ],
};
