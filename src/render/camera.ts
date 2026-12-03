/**
 * Camera framing shared by all renderers (computed by the app into
 * ViewState.camera).
 *
 * Framing rules:
 * - Look-ahead is time based: at least LOOKAHEAD_SEC of upcoming track is
 *   visible ahead of the player at the current tempo and speed, at any aspect.
 * - Landscape keeps a fixed world height (BASE_VIEW_H) and widens with the
 *   screen. Portrait does NOT letterbox a 20-tile-wide world into a thin
 *   strip: it shows just the width the look-ahead needs (so tiles stay big),
 *   puts the player further left, and fills the extra height with sky above
 *   and floor grid below, with the floor a little under mid-screen.
 * - Corridors are framed, big vertical moves are followed with a critically
 *   damped spring, zoom changes are smoothed.
 */
import { TILES_PER_BEAT } from '../sim/constants';
import { corridorAtX, type Level } from '../sim/level';
import type { CameraView } from './types';

/** Seconds of upcoming obstacles that must be visible ahead of the player. */
export const LOOKAHEAD_SEC = 1.3;
export const MIN_VIEW_W = 13; // tiles, absolute floor
export const BASE_VIEW_H = 12.5; // tiles (landscape)
/** Kept for callers: the landscape player lead (fraction of view width right of the player to the centre). */
export const PLAYER_LEAD = 0.2;

/** Player position from the left edge, as a fraction of the view width. */
function playerFrac(aspect: number): number {
  // 0.3 in landscape, 0.19 in tall portrait
  const t = Math.max(0, Math.min(1, (aspect - 0.5) / 1.1));
  return 0.19 + 0.11 * t;
}

export class Camera {
  private y = 0;
  private vy = 0;
  private viewW = 0;
  private zoom = 1;
  private initialised = false;

  reset(): void {
    this.initialised = false;
  }

  update(level: Level, px: number, py: number, speed: number, aspect: number, dt: number): CameraView {
    aspect = Math.max(0.3, Math.min(4, aspect || 1));
    const pf = playerFrac(aspect);
    const tilesPerSec = (level.song.bpm / 60) * TILES_PER_BEAT * Math.max(0.5, speed);
    // world width needed so the region ahead of the player covers the look-ahead (+ a small margin)
    const needW = Math.max(MIN_VIEW_W, (LOOKAHEAD_SEC * tilesPerSec) / (1 - pf - 0.03));
    // landscape: fixed height; portrait: width just big enough, height follows the aspect
    const targetW = Math.max(needW, BASE_VIEW_H * aspect);
    if (!this.initialised || this.viewW <= 0) this.viewW = targetW;
    else this.viewW += (targetW - this.viewW) * Math.min(1, dt * 2);
    const viewW = this.viewW;
    const viewH = viewW / aspect;
    this.zoom = Math.min(1, (BASE_VIEW_H * aspect) / viewW);
    // floor position from the bottom: lower third in landscape, just under mid-screen in portrait
    const floorFrac = aspect < 1 ? 0.36 : Math.max(0.15, Math.min(0.4, 0.5 - 6 / viewH));
    let target = viewH * (0.5 - floorFrac);
    const cor = corridorAtX(level, px + viewW * 0.25) ?? corridorAtX(level, px);
    // a 10-tile corridor must fit with its floor above the bottom HUD, so the ceiling may sit
    // 0.6 tiles from the top; free jumps keep the player 2.8 tiles clear of the top HUD strip
    const top = target + viewH / 2 - 0.6;
    if (cor && cor.ceilY > top) target += cor.ceilY - top;
    // follow big jumps / reversed gravity
    const headroom = target + viewH / 2 - 2.8;
    if (py + 1 > headroom) target += py + 1 - headroom;
    if (!this.initialised) {
      this.y = target;
      this.vy = 0;
      this.initialised = true;
    }
    // critically damped spring
    const k = 30;
    const c = 2 * Math.sqrt(k);
    const h = Math.min(dt, 0.05);
    const a = k * (target - this.y) - c * this.vy;
    this.vy += a * h;
    this.y += this.vy * h;
    return { x: px + viewW * (0.5 - pf), y: this.y, viewW, viewH, zoom: this.zoom };
  }
}
