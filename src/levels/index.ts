import type { Level } from '../sim/level';
import { buildFirstSpark } from './level-01-first-spark';
import { buildVoltageAlley } from './level-03-voltage-alley';
import { buildChromeHeartbeat } from './level-02-chrome-heartbeat';
import { buildAcidRain } from './level-04-acid-rain';
import { buildOverclock } from './level-05-overclock';
import { buildGlassCircuit } from './level-06-glass-circuit';
import { buildTwinSignal } from './level-07-twin-signal';
import { buildFinalFrequency } from './level-08-final-frequency';
import { buildAfterhours } from './level-09-afterhours';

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
  /** Wave-2 mechanics the level uses (menu chips / tutorials). */
  mechanics?: string[];
  /** Secret level: hidden in the menu until unlocked. */
  secret?: boolean;
  /** Unlock rule for secret levels: total campaign shards. */
  unlock?: { shards: number };
  /** Boss level (the Conductor): the boss-defeat cosmetic keys off this. */
  boss?: boolean;
  /** Three level missions (kinds and values as in src/app/missions.ts MissionSpec). */
  missions?: Array<{ kind: string; value?: number; label?: string }>;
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
    id: 'glass-circuit', name: 'GLASS CIRCUIT', build: buildGlassCircuit,
    difficulty: 3, difficultyLabel: 'HARD', bpm: 132, songId: 'glass-circuit', themeId: 'glass-circuit',
    tagline: 'Step on the lit glass. Gates take you up.', modes: ['runner', 'jet', 'flip'], mechanics: ['beatblock', 'teleport'],
    missions: [{ kind: 'accuracy', value: 0.9 }, { kind: 'shards', value: 3 }, { kind: 'flawlessSections', value: 2 }],
  },
  {
    id: 'acid-rain', name: 'ACID RAIN', build: buildAcidRain,
    difficulty: 4, difficultyLabel: 'HARDER', bpm: 144, songId: 'acid-rain', themeId: 'acid-rain',
    tagline: 'Zig through the drops. Mind the off-beat.', modes: ['runner', 'jet', 'zig'],
  },
  {
    id: 'twin-signal', name: 'TWIN SIGNAL', build: buildTwinSignal,
    difficulty: 4, difficultyLabel: 'HARDER', bpm: 140, songId: 'twin-signal', themeId: 'twin-signal',
    tagline: 'Two runners, one tap. Grind and launch.', modes: ['runner'], mechanics: ['twin', 'rail'],
    missions: [{ kind: 'accuracy', value: 0.9 }, { kind: 'shards', value: 3 }, { kind: 'perfectStreak', value: 25 }],
  },
  {
    id: 'overclock', name: 'OVERCLOCK', build: buildOverclock,
    difficulty: 5, difficultyLabel: 'INSANE', bpm: 156, songId: 'overclock', themeId: 'overclock',
    tagline: 'Every mode, every phrase. Then silence.', modes: ['runner', 'flip', 'hop', 'zig', 'jet'],
  },
  {
    id: 'final-frequency', name: 'FINAL FREQUENCY', build: buildFinalFrequency,
    difficulty: 5, difficultyLabel: 'INSANE+', bpm: 164, songId: 'final-frequency', themeId: 'final-frequency',
    tagline: 'Answer the Conductor. Land the final blow.', modes: ['runner', 'jet'],
    mechanics: ['beatblock', 'teleport', 'twin', 'rail', 'crusher', 'boss'], boss: true,
    missions: [{ kind: 'bossNoHit' }, { kind: 'shards', value: 3 }, { kind: 'fullCombo' }],
  },
  {
    id: 'afterhours', name: 'AFTERHOURS', build: buildAfterhours,
    difficulty: 2, difficultyLabel: 'EASY-NORMAL', bpm: 124, songId: 'afterhours', themeId: 'afterhours',
    tagline: 'After the campaign: ride it out till dawn.', modes: ['runner', 'jet'],
    mechanics: ['beatblock', 'teleport', 'rail', 'twin'], secret: true, unlock: { shards: 12 },
    missions: [{ kind: 'accuracy', value: 0.95 }, { kind: 'perfectStreak', value: 50 }, { kind: 'flawlessSections', value: 4 }],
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
