import type { SongChart } from '../sim/song';
import { VOLTAGE_ALLEY } from './voltage-alley';

/** All song charts by id. */
export const SONGS: Record<string, SongChart> = {
  [VOLTAGE_ALLEY.id]: VOLTAGE_ALLEY,
};
