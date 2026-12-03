/**
 * Hook point for the generated modes (DAILY REMIX, ENDLESS).
 *
 * The level-select shows both as cards. They stay in a disabled "coming soon"
 * state until something registers a launcher, e.g. in src/app/main.ts:
 *
 *   registerModeLauncher('daily', {
 *     start: (game, mode) => game.startLevel(buildDaily(dayKey()), mode),
 *   });
 *
 * Generated runs should use level ids `daily-YYYY-MM-DD` / `endless-<seed>` so
 * progress.recordRun() files them under the daily streak / endless records.
 */
import type { Game, PlayMode } from '../app/game';

export type GenMode = 'daily' | 'endless';

export interface ModeLauncher {
  /** Start the mode (called from a user gesture). */
  start(game: Game, mode: PlayMode): void | Promise<void>;
  /** Optional subtitle for the card (e.g. today's seed name). */
  subtitle?(): string;
}

const launchers: Partial<Record<GenMode, ModeLauncher>> = {};
const listeners = new Set<() => void>();

export function registerModeLauncher(kind: GenMode, l: ModeLauncher): void {
  launchers[kind] = l;
  for (const f of listeners) f();
}

export function modeLauncher(kind: GenMode): ModeLauncher | null {
  return launchers[kind] ?? null;
}

export function onModesChanged(f: () => void): void {
  listeners.add(f);
}

/** Starts a remix of a cleared campaign level (registered by the app; the level card shows REMIX). */
export type RemixLauncher = (game: Game, levelId: string, mode: PlayMode) => void | Promise<void>;
let remix: RemixLauncher | null = null;

export function registerRemixLauncher(f: RemixLauncher): void {
  remix = f;
  for (const l of listeners) l();
}

export function remixLauncher(): RemixLauncher | null {
  return remix;
}

/**
 * Extra menu entries (e.g. the level EDITOR). Each becomes a nav button next to
 * LOCKER / STATS / SETTINGS, inserted at the `<!-- editor-entry -->` slot
 * (`#menuEntrySlot`) in index.html. Register from anywhere, before or after boot:
 *
 *   registerMenuEntry({ id: 'editor', label: 'EDITOR', onClick: (game) => openEditor(game) });
 *
 * `icon` is optional inline SVG markup (24x24 viewBox, stroked like the others).
 */
export interface MenuEntry {
  id: string;
  label: string;
  icon?: string;
  onClick(game: Game): void;
}
const entries = new Map<string, MenuEntry>();

export function registerMenuEntry(e: MenuEntry): void {
  entries.set(e.id, e);
  for (const f of listeners) f();
}

export function menuEntries(): MenuEntry[] {
  return [...entries.values()];
}
