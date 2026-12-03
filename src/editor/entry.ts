/**
 * The editor's single hook into the app: an EDITOR menu entry and the
 * #lvl= share-link handler. The editor itself is loaded on demand.
 */
import type { Game } from '../app/game';
import { registerMenuEntry } from '../ui/modes';

const ICON_EDITOR = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 18h18M3 12h4l2-5 3 10 2-5h7"/></svg>';

export function installEditor(game: Game): void {
  registerMenuEntry({
    id: 'editor',
    label: 'EDITOR',
    icon: ICON_EDITOR,
    onClick: (g) => { void import('./ui').then((m) => m.openEditor(g)); },
  });
  const check = () => {
    if (!/[#&]lvl=/.test(location.hash)) return;
    void import('./share').then((m) => m.showSharedLevel(game));
  };
  window.addEventListener('hashchange', check);
  check();
}
