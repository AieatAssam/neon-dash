/** Entry point: boot the game shell, DOM UI, generated modes, the test harness and offline support. */
import { detectQuality } from '../render/gl/index'; // registers the WebGL2 renderer (tiers med+)
import { Game, setQualityDetector } from './game';
import { installHarness } from './harness';
import { installModes } from './modes';
import { installDebugOverlay } from './debug';
import { registerServiceWorker } from './sw-register';
import { DomUI } from '../ui/dom';

setQualityDetector(() => detectQuality().quality);
const canvas = document.getElementById('game') as HTMLCanvasElement;
const surface = document.getElementById('app') as HTMLElement;
const game = new Game(canvas, surface, new DomUI());
installModes(game);
installHarness(game);
if (/[?&]debug=1\b/.test(location.search)) installDebugOverlay(game);
registerServiceWorker();
