import type { SongChart } from '../sim/song';
import { ACID_RAIN } from './acid-rain';
import { AFTERHOURS } from './afterhours';
import { CHROME_HEARTBEAT } from './chrome-heartbeat';
import { ENDLESS_GRID } from './endless-grid';
import { FINAL_FREQUENCY } from './final-frequency';
import { FIRST_SPARK } from './first-spark';
import { GLASS_CIRCUIT } from './glass-circuit';
import { OVERCLOCK } from './overclock';
import { TWIN_SIGNAL } from './twin-signal';
import { VOLTAGE_ALLEY } from './voltage-alley';

/** All song charts by id, in campaign order (secret AFTERHOURS after the finale; endless loop last). */
export const SONGS: Record<string, SongChart> = {
  [FIRST_SPARK.id]: FIRST_SPARK,
  [CHROME_HEARTBEAT.id]: CHROME_HEARTBEAT,
  [VOLTAGE_ALLEY.id]: VOLTAGE_ALLEY,
  [ACID_RAIN.id]: ACID_RAIN,
  [OVERCLOCK.id]: OVERCLOCK,
  [GLASS_CIRCUIT.id]: GLASS_CIRCUIT,
  [TWIN_SIGNAL.id]: TWIN_SIGNAL,
  [FINAL_FREQUENCY.id]: FINAL_FREQUENCY,
  [AFTERHOURS.id]: AFTERHOURS,
  [ENDLESS_GRID.id]: ENDLESS_GRID,
};
