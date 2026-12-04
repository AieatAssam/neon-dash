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

/** Seconds of upcoming obstacles that must be visible ahead of the player (landscape). */
export const LOOKAHEAD_SEC = 1.3;
/**
 * Portrait phones: the look-ahead that sets the zoom. 1.3 s made a phone show
 * 13+ tiles across 390 px, a 30 px player and a 70 px jump that read as a hop
 * (first human playtest: "the jumps are very short"). 1.05 s keeps more than a
 * second of track ahead and draws everything ~35% bigger.
 */
export const LOOKAHEAD_SEC_PORTRAIT = 1.05;
export const MIN_VIEW_W = 13; // tiles, absolute floor (landscape)
export const MIN_VIEW_W_PORTRAIT = 9;
export const BASE_VIEW_H = 12.5; // tiles (landscape)
/** Short landscape screens (phones on their side): aim for at least this many CSS px per tile... */
export const MIN_TILE_PX = 40;
/** ...but never show fewer tiles of height than this. */
export const MIN_VIEW_H = 9.5;
/** Kept for callers: the landscape player lead (fraction of view width right of the player to the centre). */
export const PLAYER_LEAD = 0.2;

/** Player position from the left edge, as a fraction of the view width. */
function playerFrac(aspect: number): number {
  // 0.3 in landscape, 0.21 in tall portrait: a ring the player is still inside
  // (up to 1.35 tiles behind it, drawn 0.8 tiles wide when lit) stays on screen
  const t = Math.max(0, Math.min(1, (aspect - 0.5) / 1.1));
  return 0.21 + 0.09 * t;
}

/**
 * Where the DOM HUD covers the playfield, in CSS px (measured by the UI).
 * The camera keeps the floor (and the rhythm-lane markers under it) above the
 * bottom HUD, corridor ceilings and the player below the top HUD; it zooms
 * out a little when a corridor would not fit otherwise.
 */
export interface HudInsets {
  /** Bottom edge of the top row (progress bar, pause). */
  top: number;
  /** Bottom edge and right edge of the top-left column (score, combo). */
  leftBottom: number;
  leftRight: number;
  /** Distance from the bottom of the screen to the top of the bottom HUD (beat ring, hype meter). */
  bottom: number;
  w: number;
  h: number;
}

/** Tiles kept free under the floor line for the beat ticks and cue markers. */
const LANE_MARKS = 0.75;

export class Camera {
  private y = 0;
  private vy = 0;
  private viewW = 0;
  private zoom = 1;
  private initialised = false;

  reset(): void {
    this.initialised = false;
  }

  update(level: Level, px: number, py: number, speed: number, aspect: number, dt: number, hud?: HudInsets | null): CameraView {
    aspect = Math.max(0.3, Math.min(4, aspect || 1));
    const pf = playerFrac(aspect);
    const tilesPerSec = (level.song.bpm / 60) * TILES_PER_BEAT * Math.max(0.5, speed);
    // world width needed so the region ahead of the player covers the look-ahead (+ a small margin)
    const portrait = aspect < 1;
    const look = portrait ? LOOKAHEAD_SEC_PORTRAIT : LOOKAHEAD_SEC;
    const needW = Math.max(portrait ? MIN_VIEW_W_PORTRAIT : MIN_VIEW_W, (look * tilesPerSec) / (1 - pf - 0.03));
    // landscape: fixed height (less on short screens, so tiles stay >= MIN_TILE_PX); portrait: width just big enough
    const baseH = hud && hud.h > 0 && !portrait ? Math.max(MIN_VIEW_H, Math.min(BASE_VIEW_H, hud.h / MIN_TILE_PX)) : BASE_VIEW_H;
    let targetW = Math.max(needW, baseH * aspect);
    // HUD bands as fractions of the screen height (the top-left column only counts when the player is under it)
    let topF = 0;
    let botF = 0;
    if (hud && hud.h > 0) {
      const under = pf * hud.w < hud.leftRight + 24;
      topF = Math.max(0, (under ? Math.max(hud.top, hud.leftBottom) : hud.top) + 6) / hud.h;
      botF = Math.max(0, hud.bottom + 4) / hud.h;
    }
    const cor = corridorAtX(level, px + (this.viewW || targetW) * 0.25) ?? corridorAtX(level, px);
    // a corridor must fit between the bottom HUD (floor + lane marks above it) and the top HUD: zoom out if needed
    if (cor) {
      const needH = (cor.ceilY + LANE_MARKS + 0.2) / Math.max(0.3, 1 - topF - botF);
      targetW = Math.max(targetW, needH * aspect);
    }
    if (!this.initialised || this.viewW <= 0) this.viewW = targetW;
    else this.viewW += (targetW - this.viewW) * Math.min(1, dt * 2);
    const viewW = this.viewW;
    const viewH = viewW / aspect;
    this.zoom = Math.min(1, (baseH * aspect) / viewW);
    // floor position from the bottom: lower third in landscape, a little under mid-screen in portrait
    // (the action band sits around the centre; the bottom HUD and the thumb zone are below it)
    let floorFrac = aspect < 1 ? 0.4 : Math.max(0.15, Math.min(0.4, 0.5 - 6 / viewH));
    floorFrac = Math.max(floorFrac, botF + LANE_MARKS / viewH);
    let target = viewH * (0.5 - floorFrac);
    // corridor ceilings stay under the top HUD (0.6 tiles from the top edge without a HUD)
    const top = target + viewH / 2 - Math.max(0.6, topF * viewH + 0.1);
    if (cor && cor.ceilY > top) target += cor.ceilY - top;
    // follow big jumps / reversed gravity: the player stays clear of the top HUD strip
    const headroom = target + viewH / 2 - Math.max(2.8, topF * viewH + 0.4);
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
    // hard limit: the spring may lag a fast launch (rings, pads, jet), but the player never rises under the top HUD
    const minY = py + 1 + topF * viewH + 0.1 - viewH / 2;
    if (this.y < minY) {
      this.y = minY;
      if (this.vy < 0) this.vy = 0;
    }
    return { x: px + viewW * (0.5 - pf), y: this.y, viewW, viewH, zoom: this.zoom };
  }
}
