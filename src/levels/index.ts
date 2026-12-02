import type { Level } from '../sim/level';
import { buildVoltageAlley } from './level-01-voltage-alley';

export interface LevelEntry {
  id: string;
  name: string;
  /** Build lazily: compiling a level is cheap but not free. */
  build: () => Level;
}

/** Ordered level list (menu order). */
export const LEVELS: LevelEntry[] = [
  { id: 'voltage-alley', name: 'VOLTAGE ALLEY', build: buildVoltageAlley },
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
