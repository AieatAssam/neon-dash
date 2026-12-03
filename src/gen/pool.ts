/**
 * The daily / remix song pool, split from the generator so the menu can ask
 * `canRemix` without loading the generator chunk.
 */
import { LEVELS } from '../levels/index';

/**
 * Songs a daily / remix can use: an explicit allow-list of the regular level
 * charts (4-bar sections). Not the endless loop, not final-frequency (boss
 * sections of 1-2 bars), not the secret afterhours.
 */
export const DAILY_SONG_IDS = [
  'first-spark', 'chrome-heartbeat', 'voltage-alley', 'glass-circuit', 'acid-rain', 'twin-signal', 'overclock',
] as const;

/** Whether a hand-made level can be remixed (its song is on the daily/remix allow-list). */
export function canRemix(levelId: string): boolean {
  const src = LEVELS.find((l) => l.id === levelId);
  return !!src && (DAILY_SONG_IDS as readonly string[]).includes(src.songId ?? src.id);
}
