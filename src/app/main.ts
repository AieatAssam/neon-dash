/** Entry point: boot the game shell, DOM UI and the test harness. */
import { Game } from './game';
import { installHarness } from './harness';
import { DomUI } from '../ui/dom';

const canvas = document.getElementById('game') as HTMLCanvasElement;
const surface = document.getElementById('app') as HTMLElement;
const game = new Game(canvas, surface, new DomUI());
installHarness(game);
