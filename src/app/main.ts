/** Entry point: boot the game shell, DOM UI, generated modes, the test harness and offline support. */
import { detectQuality } from '../render/gl/index'; // registers the WebGL2 renderer (tiers med+)
import { Game, setQualityDetector } from './game';
import { installHarness } from './harness';
import { installModes } from './modes';
import { installDebugOverlay } from './debug';
import { registerServiceWorker } from './sw-register';
import { DomUI } from '../ui/dom';
import { takeChallengeFromUrl } from './share';
import { seedTitlesSeen } from './meta';
import { LEVELS } from '../levels/index';
import { installEditor } from '../editor/entry';

setQualityDetector(() => detectQuality().quality);
// titles earned by older saves are not announced as new
seedTitlesSeen(LEVELS.map((l) => l.id));
const canvas = document.getElementById('game') as HTMLCanvasElement;
const surface = document.getElementById('app') as HTMLElement;
const game = new Game(canvas, surface, new DomUI());
installModes(game);
// a challenge link (?challenge=...) sets a target score (and a rival ghost) for that level
game.challenge = takeChallengeFromUrl();
if (game.challenge) game.ui.showMenu(game.menuModel());
installHarness(game);
installEditor(game);
if (/[?&]debug=1\b/.test(location.search)) installDebugOverlay(game);
registerServiceWorker();
