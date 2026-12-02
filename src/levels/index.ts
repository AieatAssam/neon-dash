import type { Level } from '../sim/level';
import { buildFirstSpark } from './level-01-first-spark';
import { buildVoltageAlley } from './level-03-voltage-alley';
import { buildChromeHeartbeat } from './level-02-chrome-heartbeat';
import { buildAcidRain } from './level-04-acid-rain';
import { buildOverclock } from './level-05-overclock';

export interface LevelEntry {
  id: string;
  name: string;
  /** Build lazily: compiling a level is cheap but not free. */
  build: () => Level;
  /** Difficulty in stars, 1 (easy) .. 5 (insane). */
  difficulty?: number;
  /** Menu label for the difficulty. */
  difficultyLabel?: string;
  bpm?: number;
  /** Song chart id (src/songs). */
  songId?: string;
  /** Visual theme id (renderers/UI); equals the level id. */
  themeId?: string;
  /** One-line menu tagline. */
  tagline?: string;
  /** Play modes used, in order of appearance. */
  modes?: string[];
}

/** Ordered level list (menu order, rising difficulty). */
export const LEVELS: LevelEntry[] = [
  {
    id: 'first-spark', name: 'FIRST SPARK', build: buildFirstSpark,
    difficulty: 1, difficultyLabel: 'EASY', bpm: 118, songId: 'first-spark', themeId: 'first-spark',
    tagline: 'Jump on the beat. Climb the ring ladder.', modes: ['runner', 'jet'],
  },
  {
    id: 'chrome-heartbeat', name: 'CHROME HEARTBEAT', build: buildChromeHeartbeat,
    difficulty: 2, difficultyLabel: 'NORMAL', bpm: 128, songId: 'chrome-heartbeat', themeId: 'chrome-heartbeat',
    tagline: 'Hop the void to a lub-dub pulse.', modes: ['runner', 'flip', 'hop'],
  },
  {
    id: 'voltage-alley', name: 'VOLTAGE ALLEY', build: buildVoltageAlley,
    difficulty: 3, difficultyLabel: 'HARD', bpm: 136, songId: 'voltage-alley', themeId: 'voltage-alley',
    tagline: 'Fly the wire, flip the alley, zig at full voltage.', modes: ['runner', 'jet', 'flip', 'zig'],
  },
  {
    id: 'acid-rain', name: 'ACID RAIN', build: buildAcidRain,
    difficulty: 4, difficultyLabel: 'HARDER', bpm: 144, songId: 'acid-rain', themeId: 'acid-rain',
    tagline: 'Zig through the drops. Mind the off-beat.', modes: ['runner', 'jet', 'zig'],
  },
  {
    id: 'overclock', name: 'OVERCLOCK', build: buildOverclock,
    difficulty: 5, difficultyLabel: 'INSANE', bpm: 156, songId: 'overclock', themeId: 'overclock',
    tagline: 'Every mode, every phrase. Then silence.', modes: ['runner', 'flip', 'hop', 'zig', 'jet'],
  },
];

const cache = new Map<string, Level>();
export function getLevel(id: string): Level {
  let l = cache.get(id);
  if (!l) {
    const e = LEVELS.find((x) => x.id === id);
    if (!e) throw new Error(`unknown level ${id}`);
    l = e.build();
    cache.set(id, l);
  }
  return l;
}
