import type { SongChart } from '../sim/song';
import { ACID_RAIN } from './acid-rain';
import { CHROME_HEARTBEAT } from './chrome-heartbeat';
import { ENDLESS_GRID } from './endless-grid';
import { FIRST_SPARK } from './first-spark';
import { OVERCLOCK } from './overclock';
import { VOLTAGE_ALLEY } from './voltage-alley';

/** All song charts by id, in campaign order (endless loop last). */
export const SONGS: Record<string, SongChart> = {
  [FIRST_SPARK.id]: FIRST_SPARK,
  [CHROME_HEARTBEAT.id]: CHROME_HEARTBEAT,
  [VOLTAGE_ALLEY.id]: VOLTAGE_ALLEY,
  [ACID_RAIN.id]: ACID_RAIN,
  [OVERCLOCK.id]: OVERCLOCK,
  [ENDLESS_GRID.id]: ENDLESS_GRID,
};
