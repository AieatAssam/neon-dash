import { LevelBuilder } from '../src/sim/dsl';
import type { PlayMode } from '../src/sim/level';
import type { SongChart } from '../src/sim/song';

export function testSong(bpm = 120, bars = 16): SongChart {
  return {
    id: 'test', title: 'test', artist: 'test', bpm, beatsPerBar: 4, offsetSec: 0, lengthBars: bars, rootMidi: 45,
    scale: [0, 2, 3, 5, 7, 8, 10], progression: [0], synth: 'placeholder',
    sections: [
      { name: 'A', kind: 'intro', startBar: 0, endBar: bars / 2, energy: 0.3 },
      { name: 'B', kind: 'drop', startBar: bars / 2, endBar: bars, energy: 1 },
    ],
  };
}

export function builder(o: { bpm?: number; bars?: number; mode?: PlayMode } = {}): LevelBuilder {
  return new LevelBuilder({ id: 't', name: 'T', song: testSong(o.bpm ?? 120, o.bars ?? 16), startMode: o.mode ?? 'runner', autoCheckpoints: false });
}

/** Song time (s) of a beat at bpm (offset 0). */
export const tb = (beat: number, bpm = 120) => (beat * 60) / bpm;
