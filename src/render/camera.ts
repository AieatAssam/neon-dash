/**
 * Camera framing shared by all renderers (computed by the app into
 * ViewState.camera). Keeps >= ~1 s of track visible ahead of the player at
 * any aspect ratio, frames corridors, and follows big vertical moves.
 */
import { corridorAtX, type Level } from '../sim/level';
import type { CameraView } from './types';

export const MIN_VIEW_W = 20; // tiles: ~1 s of look-ahead at 1.4x speed
export const BASE_VIEW_H = 12.5; // tiles (landscape)
/** Player sits this fraction of the view width left of centre. */
export const PLAYER_LEAD = 0.2;

export class Camera {
  private y = 0;
  private vy = 0;
  private zoom = 1;
  private initialised = false;

  reset(): void {
    this.initialised = false;
  }

  update(level: Level, px: number, py: number, speed: number, aspect: number, dt: number): CameraView {
    const zTarget = 1 / (1 + 0.12 * Math.max(0, speed - 1));
    this.zoom += (zTarget - this.zoom) * Math.min(1, dt * 2);
    let viewH = BASE_VIEW_H;
    let viewW = viewH * aspect;
    if (viewW < MIN_VIEW_W) {
      viewW = MIN_VIEW_W;
      viewH = viewW / aspect;
    }
    viewW /= this.zoom;
    viewH /= this.zoom;
    const floorFrac = Math.max(0.15, Math.min(0.4, 0.5 - 6 / viewH));
    let target = viewH * (0.5 - floorFrac); // floor at floorFrac from the bottom
    const cor = corridorAtX(level, px + viewW * 0.25) ?? corridorAtX(level, px);
    const top = target + viewH / 2 - 0.6;
    if (cor && cor.ceilY > top) target += cor.ceilY - top;
    // follow big jumps / reversed gravity
    const headroom = target + viewH / 2 - 2;
    if (py + 1 > headroom) target += py + 1 - headroom;
    if (!this.initialised) {
      this.y = target;
      this.vy = 0;
      this.initialised = true;
    }
    // critically damped spring
    const k = 30;
    const c = 2 * Math.sqrt(k);
    const a = k * (target - this.y) - c * this.vy;
    this.vy += a * Math.min(dt, 0.05);
    this.y += this.vy * Math.min(dt, 0.05);
    return { x: px + viewW * PLAYER_LEAD, y: this.y, viewW, viewH, zoom: this.zoom };
  }
}
