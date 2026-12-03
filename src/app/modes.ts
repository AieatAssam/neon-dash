/**
 * Registers the generated modes with the menu (src/ui/modes.ts):
 * DAILY REMIX (`daily-<local date>`), ENDLESS (`endless-<seed>`, a new seed
 * per run) and REMIX of a cleared campaign level (`remix-<id>-<seed>`).
 */
import { registerModeLauncher, registerRemixLauncher } from '../ui/modes';
import type { Game } from './game';
import { dailyId, endlessId, generatedEntry, loadGenerator, peekGenerated, randomSeed, remixId } from './levels';
import { dayKey } from './progress';

export function installModes(game: Game): void {
  const dailySubtitle = () => {
    const e = peekGenerated(dailyId());
    const day = dayKey();
    if (!e) return `A new remix every day · ${day}`;
    return `${e.modifierLabel ? `Today: ${e.modifierLabel}` : 'Today: CLASSIC'} · ${e.bpm} BPM · ${day}`;
  };
  const daily = {
    start: (g: Game, mode: 'normal' | 'practice') => g.start(dailyId(), mode),
    subtitle: dailySubtitle,
  };
  registerModeLauncher('daily', daily);
  registerModeLauncher('endless', {
    start: (g) => g.start(endlessId(randomSeed()), 'normal'),
    subtitle: () => 'Generated forever from the beat. It only gets faster.',
  });
  registerRemixLauncher((g, levelId, mode) => g.start(remixId(levelId, randomSeed()), mode));
  // build today's level when the menu is idle so the card can show its modifier
  // and the daily starts without a generation pause; then refresh the card
  const warm = async () => {
    if (game.screen !== 'menu') { setTimeout(warm, 2000); return; }
    try { await loadGenerator(); } catch { return; }
    if (game.screen !== 'menu') { setTimeout(warm, 2000); return; }
    try { generatedEntry(dailyId()); } catch { return; }
    registerModeLauncher('daily', daily);
  };
  const idle = (globalThis as { requestIdleCallback?: (f: () => void, o?: { timeout: number }) => void }).requestIdleCallback;
  setTimeout(() => (idle ? idle(() => void warm(), { timeout: 3000 }) : void warm()), 1200);
}
