/**
 * Particle emitters for every sim event plus the continuous emitters (player
 * trails per mode and cosmetic, ambient splashes, hazard sparks, fireworks).
 * Writes straight into the GPU particle rings; no allocation per call.
 * Counts scale with `scale` (tier x governor).
 */
import type { SimEvent } from '../../sim/events';
import { COLORS, deathId, hexToRgb } from '../palette';
import type { TrailId } from '../palette';
import type { ViewState } from '../types';
import { GpuParticles, PS } from './particles';

/** Colour as 0..1 floats (HDR boost applied at emit time). */
export type RGB = Float32Array;

export function rgbOf(hex: string): RGB {
  const [r, g, b] = hexToRgb(hex);
  return new Float32Array([r / 255, g / 255, b / 255]);
}

export const K = {
  white: rgbOf('#ffffff'),
  perfect: rgbOf(COLORS.perfect),
  great: rgbOf(COLORS.great),
  ok: rgbOf(COLORS.ok),
  miss: rgbOf(COLORS.miss),
  off: rgbOf(COLORS.off),
  pad: rgbOf(COLORS.pad),
  ringJump: rgbOf(COLORS.ringJump),
  ringFlip: rgbOf(COLORS.ringFlip),
  ringDash: rgbOf(COLORS.ringDash),
  ringDrop: rgbOf(COLORS.ringDrop),
  overdrive: rgbOf(COLORS.overdrive),
  pink: rgbOf('#ff2bd6'),
  teal: rgbOf('#00ffc8'),
  violet: rgbOf('#8a5cff'),
  orange: rgbOf('#ff8a1a'),
  flame: rgbOf('#ff5a14'),
  smoke: rgbOf('#5a4a78'),
  twin: rgbOf(COLORS.twin),
  rail: rgbOf(COLORS.rail),
  teleport: rgbOf(COLORS.teleport),
  beatA: rgbOf(COLORS.beatA),
  beatB: rgbOf(COLORS.beatB),
  boss: rgbOf(COLORS.boss),
  bossRage: rgbOf(COLORS.bossRage),
  mode: {
    runner: rgbOf(COLORS.mode.runner), jet: rgbOf(COLORS.mode.jet), flip: rgbOf(COLORS.mode.flip),
    zig: rgbOf(COLORS.mode.zig), hop: rgbOf(COLORS.mode.hop),
  },
};

const TAU = Math.PI * 2;
const rnd = Math.random;
/** PERFECT streak tier colours (ON BEAT, IN THE POCKET, LOCKED IN, PURE SIGNAL). */
export const STREAK_K = [rgbOf('#ffe600'), rgbOf('#ff9a1a'), rgbOf('#ff2bd6'), rgbOf('#ffffff')];
const tmpCol = new Float32Array(3);

export interface FxHost {
  /** fx clock (s): particle time base. */
  now: number;
  scale: number;
  front: GpuParticles;
  back: GpuParticles;
  /** player colour (current) and the theme's colours (live, blended). */
  playerCol: RGB;
  accent: RGB;
  accent2: RGB;
  horizon: RGB;
  hazard: RGB;
  shard: RGB;
  reducedMotion: boolean;
  /**
   * Brightness scale for the big celebration bursts (section, combo, overdrive):
   * follows Settings 'Effects intensity' so they never wash out the gameplay band.
   */
  burstK?: number;
}

/** Emit n particles in a radial burst. */
export function burst(
  h: FxHost, ps: GpuParticles, n: number, x: number, y: number,
  sp0: number, sp1: number, life: number, s0: number, s1: number,
  c: RGB, inten: number, shape: PS, drag = 2, grav = 0, a0 = 0, a1 = TAU, spin = 0, delay = 0,
): void {
  for (let i = 0; i < n; i++) {
    const a = a0 + (a1 - a0) * rnd();
    const sp = sp0 + (sp1 - sp0) * rnd();
    const l = life * (0.6 + 0.4 * rnd());
    ps.emit(h.now, x, y, Math.cos(a) * sp, Math.sin(a) * sp, l, s0, s1, c[0] * inten, c[1] * inten, c[2] * inten, 1, shape, drag, grav, spin * (rnd() - 0.5), delay);
  }
}

/** Expanding shockwave ring. */
export function ring(h: FxHost, ps: GpuParticles, x: number, y: number, r0: number, r1: number, life: number, c: RGB, inten: number, delay = 0): void {
  ps.emit(h.now, x, y, 0, 0, life, r0, r1, c[0] * inten, c[1] * inten, c[2] * inten, 1, PS.Ring, 0, 0, 0, delay);
}

function n(h: FxHost, base: number): number {
  return Math.max(1, Math.round(base * h.scale));
}

/** Per-event emitters. Returns nothing; feel state (shake etc.) is handled by the renderer. */
export function emitEvent(h: FxHost, e: SimEvent, v: ViewState): void {
  const p = v.player;
  const cx = p.x;
  const cy = p.y + p.size / 2;
  const F = h.front;
  const B = h.back;
  switch (e.type) {
    case 'beat': {
      // floor sparks on the kick in high-energy parts (behind gameplay)
      if (v.energy > 0.55 || v.overdrive) {
        const cnt = n(h, v.overdrive ? 40 : 18);
        const w = v.camera.viewW;
        for (let i = 0; i < cnt; i++) {
          const x = v.camera.x - w * 0.6 + rnd() * w * 1.2;
          B.emit(h.now, x, 0, (rnd() - 0.5) * 2, 3 + rnd() * 6, 0.5 + rnd() * 0.4, 0.06, 0.02, h.accent[0] * 2, h.accent[1] * 2, h.accent[2] * 2, 0.8, PS.Streak, 1.5, 9);
        }
      }
      if (e.inBar === 0 && v.energy > 0.4) {
        // bar: a sweeping band of rave dust rising from the horizon
        const cnt = n(h, 30);
        const w = v.camera.viewW;
        for (let i = 0; i < cnt; i++) {
          const x = v.camera.x - w * 0.5 + (i / cnt) * w;
          B.emit(h.now, x, -0.2 - rnd() * 2, 0, 2 + rnd() * 3, 1 + rnd() * 0.5, 0.09, 0.0, h.accent2[0] * 1.6, h.accent2[1] * 1.6, h.accent2[2] * 1.6, 0.7, PS.Dot, 0.8, -1, 0, (i / cnt) * 0.25);
        }
      }
      break;
    }
    case 'section': {
      if (e.index === 0) break;
      const drop = e.kind === 'drop';
      const bk = h.burstK ?? 1;
      const cnt = n(h, drop ? 110 : 40);
      const w = v.camera.viewW;
      const hh = v.camera.viewH;
      for (let i = 0; i < cnt; i++) {
        // confetti cannons from both screen edges (back layer)
        const side = i & 1 ? 1 : -1;
        const x = v.camera.x + side * w * 0.52;
        const y = v.camera.y - hh * 0.3;
        const a = Math.PI / 2 - side * (0.3 + rnd() * 0.6);
        const sp = 8 + rnd() * 14;
        const c = i % 3 === 0 ? h.accent : i % 3 === 1 ? h.accent2 : K.white;
        B.emit(h.now, x, y, Math.cos(a) * sp, Math.sin(a) * sp, 1.4 + rnd(), 0.13, 0.08, c[0] * 1.2 * bk, c[1] * 1.2 * bk, c[2] * 1.2 * bk, 1, i % 2 ? PS.Square : PS.Tri, 1.2, 6, 14);
      }
      if (drop) {
        // shockwaves travel behind the gameplay (back layer), dim enough not to hide hazards
        ring(h, B, cx, cy, 0.4, 14, 0.6, h.accent2, 1.2 * bk);
        ring(h, B, cx, cy, 0.4, 22, 0.9, h.accent, 0.7 * bk, 0.08);
      }
      break;
    }
    case 'jump': {
      const fy = p.gravity === 1 ? e.y : e.y + p.size;
      const g = p.gravity;
      burst(h, F, n(h, e.kind === 'hop' ? 10 : 8), e.x, fy, 1.5, 4, 0.32, 0.09, 0.02, h.playerCol, 1.6, PS.Dot, 4, 0, g === 1 ? Math.PI * 0.95 : -Math.PI * 0.95, g === 1 ? Math.PI * 1.3 : -Math.PI * 1.3);
      if (e.kind === 'hop') ring(h, F, e.x, fy, 0.2, 1.4, 0.3, h.playerCol, 1.5);
      break;
    }
    case 'land': {
      const k = Math.min(1, e.impact / 12);
      const fy = p.gravity === 1 ? e.y : e.y + p.size;
      const cnt = n(h, 6 + 10 * k);
      for (let i = 0; i < cnt; i++) {
        const side = i & 1 ? 1 : -1;
        const sp = 2 + rnd() * 6 * (0.5 + k);
        F.emit(h.now, e.x + side * 0.4, fy, side * sp, p.gravity * (1 + rnd() * 3), 0.35 + rnd() * 0.2, 0.08, 0.02, h.playerCol[0] * 1.6, h.playerCol[1] * 1.6, h.playerCol[2] * 1.6, 1, i % 3 ? PS.Dot : PS.Streak, 3, 14 * p.gravity);
      }
      if (k > 0.3) burst(h, F, n(h, 6), e.x, fy, 3, 9, 0.25, 0.05, 0.01, K.white, 2, PS.Streak, 2, 20 * p.gravity, p.gravity === 1 ? 0.2 : -0.2, p.gravity === 1 ? Math.PI - 0.2 : -Math.PI + 0.2);
      break;
    }
    case 'flip': {
      burst(h, F, n(h, 16), e.x, e.y + 0.5, 2, 8, 0.4, 0.1, 0.02, K.ringFlip, 1.8, PS.Streak, 3, 0, e.gravity === 1 ? -Math.PI * 0.8 : Math.PI * 0.2, e.gravity === 1 ? -Math.PI * 0.2 : Math.PI * 0.8);
      ring(h, F, e.x, e.y + 0.5, 0.3, 2.2, 0.35, K.ringFlip, 1.6);
      break;
    }
    case 'judge': {
      if (e.grade === 'perfect') {
        // PERFECT: double shockwave, gold star burst, white sparkles, a lingering halo
        const bk = h.burstK ?? 1;
        ring(h, F, cx, cy, 0.5, 3.2, 0.32, K.perfect, 2.2 * bk);
        ring(h, F, cx, cy, 0.3, 2.0, 0.26, K.white, 1.6 * bk, 0.05);
        burst(h, F, n(h, 20), cx, cy, 8, 16, 0.36, 0.1, 0.02, K.perfect, 1.9 * bk, PS.Streak, 5, 0);
        burst(h, F, n(h, 10), cx, cy, 2, 6, 0.6, 0.14, 0.0, K.white, 1.6 * bk, PS.Sparkle, 3, -2, 0, TAU, 6);
        burst(h, B, n(h, 24), cx, cy, 1, 4, 0.9, 0.12, 0.0, K.perfect, 1.0 * bk, PS.Dot, 1.5, -1.5);
      } else if (e.grade === 'great') {
        ring(h, F, cx, cy, 0.4, 2.2, 0.3, K.great, 2.2);
        burst(h, F, n(h, 12), cx, cy, 5, 11, 0.32, 0.09, 0.02, K.great, 2, PS.Streak, 5, 0);
      } else if (e.grade === 'ok') {
        burst(h, F, n(h, 6), cx, cy, 2, 5, 0.3, 0.08, 0.02, K.ok, 1.5, PS.Dot, 4, 0);
      } else if (e.grade === 'miss') {
        burst(h, F, n(h, 12), cx, cy, 3, 8, 0.4, 0.12, 0.04, K.miss, 1.8, PS.Pixel, 3, 10, 0, TAU, 8);
      } else {
        burst(h, F, n(h, 5), cx, cy, 1, 3, 0.35, 0.12, 0.04, K.off, 1, PS.Dot, 3, -1);
      }
      break;
    }
    case 'combo': {
      const big = e.combo >= 50;
      const bk = h.burstK ?? 1;
      ring(h, B, cx, cy, 0.5, big ? 7 : 5, 0.5, K.perfect, 1.8 * bk);
      ring(h, B, cx, cy, 0.5, big ? 10 : 7, 0.65, K.pink, 1.4 * bk, 0.07);
      const cnt = n(h, big ? 70 : 40);
      for (let i = 0; i < cnt; i++) {
        const a = (i / cnt) * TAU * 3;
        const sp = 6 + (i / cnt) * 14;
        const c = i % 2 ? K.perfect : K.pink;
        B.emit(h.now, cx, cy, Math.cos(a) * sp, Math.sin(a) * sp, 0.6 + rnd() * 0.2, 0.12, 0.02, c[0] * 1.5 * bk, c[1] * 1.5 * bk, c[2] * 1.5 * bk, 1, PS.Streak, 3.5, 0, 0, (i / cnt) * 0.12);
      }
      break;
    }
    case 'multiplier':
      if (e.multiplier > 1) ring(h, F, cx, cy, 0.6, 3.5, 0.4, K.perfect, 2);
      break;
    case 'hype':
      burst(h, F, n(h, 10 + e.level * 6), cx, cy, 1, 3, 0.8, 0.1, 0.0, e.level >= 3 ? K.perfect : h.accent2, 1.6, PS.Sparkle, 1.5, -2, 0, TAU, 4);
      break;
    case 'overdrive': {
      if (e.on) {
        // the big moment, but behind the gameplay: back layer, HDR kept modest so bloom stays a halo
        const bk = h.burstK ?? 1;
        ring(h, B, cx, cy, 0.5, 18, 0.7, K.overdrive, 1.8 * bk);
        ring(h, B, cx, cy, 0.5, 30, 1.0, K.white, 0.6 * bk, 0.1);
        const cnt = n(h, 100);
        for (let i = 0; i < cnt; i++) {
          const a = rnd() * TAU;
          const sp = 4 + rnd() * 26;
          const c = i % 3 === 0 ? K.white : i % 3 === 1 ? K.overdrive : K.orange;
          B.emit(h.now, cx, cy, Math.cos(a) * sp, Math.sin(a) * sp, 0.5 + rnd() * 0.6, 0.12, 0.02, c[0] * 1.1 * bk, c[1] * 1.1 * bk, c[2] * 1.1 * bk, 1, PS.Streak, 2.5, 0);
        }
      } else {
        ring(h, F, cx, cy, 3, 0.5, 0.5, K.great, 1.5);
        burst(h, B, n(h, 40), cx, cy, 1, 5, 1, 0.12, 0.0, K.great, 1.2, PS.Dot, 2, -2);
      }
      break;
    }
    case 'collect': {
      ring(h, F, e.x, e.y, 0.3, 3, 0.45, h.shard, 3);
      burst(h, F, n(h, 30), e.x, e.y, 4, 10, 0.6, 0.12, 0.03, h.shard, 2.4, PS.Square, 3, 6, 0, TAU, 14);
      burst(h, F, n(h, 16), e.x, e.y, 0.5, 3, 1.1, 0.16, 0.0, K.white, 2, PS.Sparkle, 1, -3, 0, TAU, 4);
      break;
    }
    case 'pad': {
      const c = e.pad === 'flip' ? K.ringFlip : K.pad;
      const up = v.player.gravity;
      const cnt = n(h, 20);
      for (let i = 0; i < cnt; i++) F.emit(h.now, e.x + (rnd() - 0.5) * 0.9, e.y, (rnd() - 0.5) * 2, up * (8 + rnd() * 10), 0.4, 0.09, 0.02, c[0] * 2.2, c[1] * 2.2, c[2] * 2.2, 1, PS.Streak, 3, 0);
      ring(h, F, e.x, e.y, 0.3, 1.8, 0.3, c, 2);
      break;
    }
    case 'ring': {
      const c = e.ring === 'jump' ? K.ringJump : e.ring === 'flip' ? K.ringFlip : e.ring === 'dash' ? K.ringDash : K.ringDrop;
      ring(h, F, e.x, e.y, 0.7, 3, 0.35, c, 1.8 * (h.burstK ?? 1));
      const cnt = n(h, 24);
      for (let i = 0; i < cnt; i++) {
        const a = (i / cnt) * TAU;
        F.emit(h.now, e.x + Math.cos(a) * 0.65, e.y + Math.sin(a) * 0.65, Math.cos(a) * 6, Math.sin(a) * 6, 0.3, 0.08, 0.02, c[0] * 1.6, c[1] * 1.6, c[2] * 1.6, 1, PS.Streak, 4, 0);
      }
      break;
    }
    case 'portal': {
      const cnt = n(h, 40);
      const c = e.effect.type === 'mode' ? K.mode[e.effect.mode] : e.effect.type === 'gravity' ? K.ringFlip : e.effect.type === 'size' ? K.pink : K.white;
      for (let i = 0; i < cnt; i++) {
        const y = rnd() * Math.max(6, v.camera.viewH * 0.5);
        F.emit(h.now, e.x, y, 3 + rnd() * 8, (rnd() - 0.5) * 2, 0.5, 0.1, 0.02, c[0] * 1.4, c[1] * 1.4, c[2] * 1.4, 0.9, PS.Streak, 3, 0);
      }
      break;
    }
    case 'mode': {
      const c = K.mode[e.mode];
      ring(h, F, cx, cy, 0.5, 4, 0.45, c, 2.6);
      burst(h, F, n(h, 36), cx, cy, 4, 12, 0.5, 0.12, 0.02, c, 2.2, PS.Tri, 3, 0, 0, TAU, 12);
      break;
    }
    case 'gravity':
      burst(h, F, n(h, 18), cx, cy, 6, 14, 0.35, 0.08, 0.02, K.ringFlip, 2, PS.Streak, 3, 0, e.gravity === 1 ? -Math.PI * 0.6 : Math.PI * 0.4, e.gravity === 1 ? -Math.PI * 0.4 : Math.PI * 0.6);
      break;
    case 'speed': {
      // horizontal streaks rushing past
      const cnt = n(h, 50);
      const w = v.camera.viewW;
      for (let i = 0; i < cnt; i++) {
        const y = v.camera.y + (rnd() - 0.5) * v.camera.viewH;
        F.emit(h.now, v.camera.x + w * 0.55, y, -(30 + rnd() * 30), 0, 0.5, 0.06, 0.03, 1.6, 1.6, 1.8, 0.5, PS.Streak, 0, 0);
      }
      break;
    }
    case 'size':
      ring(h, F, cx, cy, e.mini ? 2 : 0.4, e.mini ? 0.3 : 2.5, 0.35, K.pink, 2.2);
      break;
    case 'checkpoint': {
      const cnt = n(h, v.practice ? 30 : 10);
      for (let i = 0; i < cnt; i++) B.emit(h.now, e.x, rnd() * 8, 0, 1 + rnd() * 2, 0.8, 0.08, 0.0, K.great[0] * 1.6, K.great[1] * 1.6, K.great[2] * 1.6, 0.8, PS.Dot, 1, 0);
      break;
    }
    case 'death': {
      const x = e.x;
      const y = e.y + p.size / 2;
      const ds = deathId(v.cosmetics?.death);
      if (ds === 'implode') {
        // collapses to a point, then a ring
        const cnt = n(h, 40);
        for (let i = 0; i < cnt; i++) {
          const a = (i / cnt) * TAU;
          const c = i % 3 === 0 ? K.white : h.playerCol;
          F.emit(h.now, x + Math.cos(a) * 2.4, y + Math.sin(a) * 2.4, -Math.cos(a) * 10, -Math.sin(a) * 10, 0.24, 0.14, 0.04, c[0] * 2, c[1] * 2, c[2] * 2, 1, PS.Square, 0, 0);
        }
        ring(h, F, x, y, 0.1, 6, 0.6, h.playerCol, 3, 0.22);
        ring(h, F, x, y, 0.1, 3, 0.5, K.white, 3, 0.26);
        break;
      }
      if (ds === 'pixel') {
        // square crumbs on a grid, falling
        for (let gx = 0; gx < 6; gx++) for (let gy = 0; gy < 6; gy++) {
          const c = (gx + gy) % 3 ? h.playerCol : K.white;
          F.emit(h.now, x + (gx - 2.5) * 0.17, y + (gy - 2.5) * 0.17, (gx - 2.5) * 1.4 + (rnd() - 0.5), 2 + gy * 0.7 + rnd() * 2, 0.9 + rnd() * 0.4, 0.15, 0.15, c[0] * 2, c[1] * 2, c[2] * 2, 1, PS.Pixel, 0.5, 22);
        }
        break;
      }
      if (ds === 'confetti') {
        const cols = [K.perfect, K.pink, K.teal, K.orange, K.violet, K.white];
        const cnt = n(h, 90);
        for (let i = 0; i < cnt; i++) {
          const a = Math.PI * (0.12 + rnd() * 0.76);
          const sp = 8 + rnd() * 12;
          const c = cols[i % cols.length];
          F.emit(h.now, x, y, Math.cos(a) * sp, Math.sin(a) * sp, 1.1 + rnd() * 0.7, 0.12 + rnd() * 0.08, 0.1, c[0] * 2, c[1] * 2, c[2] * 2, 1, i & 1 ? PS.Square : PS.Tri, 1.5, 12, 20);
        }
        ring(h, F, x, y, 0.4, 4, 0.4, K.perfect, 2.4);
        break;
      }
      // body shatters into fragments that keep its colour
      const cnt = n(h, 28);
      for (let i = 0; i < cnt; i++) {
        const a = rnd() * TAU;
        const sp = 4 + rnd() * 12;
        const c = i % 4 === 0 ? K.white : h.playerCol;
        F.emit(h.now, x + (rnd() - 0.5) * 0.8, y + (rnd() - 0.5) * 0.8, Math.cos(a) * sp, Math.sin(a) * sp + 4, 0.8 + rnd() * 0.5, 0.16 + rnd() * 0.12, 0.1, c[0] * 2, c[1] * 2, c[2] * 2, 1, i & 1 ? PS.Tri : PS.Square, 1.2, 22, 18);
      }
      burst(h, F, n(h, 50), x, y, 10, 26, 0.45, 0.1, 0.02, h.hazard, 2.6, PS.Streak, 3, 0);
      burst(h, B, n(h, 60), x, y, 2, 8, 1.2, 0.14, 0.0, h.hazard, 1.2, PS.Dot, 1.5, 2);
      ring(h, F, x, y, 0.5, 5, 0.4, K.white, 3);
      ring(h, F, x, y, 0.5, 9, 0.6, h.hazard, 2.4, 0.06);
      break;
    }
    case 'closeCall': {
      // a cyan-white snap off the player's side: small, fast, readable
      const bk = h.burstK ?? 1;
      burst(h, F, n(h, 18), cx, cy, 8, 18, 0.25, 0.07, 0.01, K.great, 2.2 * bk, PS.Streak, 5, 0, Math.PI * 0.6, Math.PI * 1.4);
      burst(h, F, n(h, 8), cx, cy, 1, 4, 0.4, 0.1, 0.0, K.white, 2 * bk, PS.Sparkle, 3, 0, 0, TAU, 8);
      ring(h, F, cx, cy, 0.4, 1.6, 0.22, K.great, 1.8 * bk);
      break;
    }
    case 'flawless': {
      // a golden curtain rises from the whole floor line and a slow halo wave (behind the gameplay)
      const bk = h.burstK ?? 1;
      const w = v.camera.viewW;
      const cnt = n(h, 160);
      for (let i = 0; i < cnt; i++) {
        const x = v.camera.x - w * 0.55 + (i / cnt) * w * 1.1;
        const c = i % 3 === 0 ? K.white : K.perfect;
        B.emit(h.now, x, 0, (rnd() - 0.5) * 1.5, 5 + rnd() * 9, 1.2 + rnd() * 0.6, 0.12, 0.02, c[0] * 1.6 * bk, c[1] * 1.6 * bk, c[2] * 1.6 * bk, 1, i % 2 ? PS.Sparkle : PS.Streak, 1.2, 3, 0, (i / cnt) * 0.3);
      }
      ring(h, B, cx, cy, 0.5, 16, 0.9, K.perfect, 1.6 * bk);
      ring(h, B, cx, cy, 0.5, 26, 1.2, K.white, 0.7 * bk, 0.12);
      break;
    }
    case 'streak': {
      // rising double helix around the player, denser per tier; PURE SIGNAL goes rainbow
      const bk = h.burstK ?? 1;
      const cnt = n(h, 30 + 30 * e.tier);
      const col = STREAK_K[Math.min(STREAK_K.length - 1, e.tier - 1)];
      for (let i = 0; i < cnt; i++) {
        const a = (i / cnt) * TAU * 3 + (i & 1) * Math.PI;
        const r = 0.9;
        let c = i % 4 === 0 ? K.white : col;
        if (e.tier >= 4) {
          const hue = (i / cnt) % 1;
          c = tmpCol;
          c[0] = 0.5 + 0.5 * Math.cos(TAU * hue);
          c[1] = 0.5 + 0.5 * Math.cos(TAU * (hue - 1 / 3));
          c[2] = 0.5 + 0.5 * Math.cos(TAU * (hue - 2 / 3));
        }
        B.emit(h.now, cx + Math.cos(a) * r, cy + Math.sin(a) * r * 0.5, Math.cos(a) * 2, 4 + (i / cnt) * 8, 0.8, 0.12, 0.0, c[0] * 1.8 * bk, c[1] * 1.8 * bk, c[2] * 1.8 * bk, 1, PS.Sparkle, 1.5, -2, 0, (i / cnt) * 0.25);
      }
      ring(h, B, cx, cy, 0.5, 5 + 2 * e.tier, 0.5, col, 2 * bk);
      break;
    }
    case 'streakLost':
      burst(h, F, n(h, 12), cx, cy, 1, 4, 0.5, 0.08, 0.02, K.ok, 1.3, PS.Pixel, 2, 8, 0, TAU, 6);
      break;
    case 'teleport': {
      const bk = h.burstK ?? 1;
      const c = K.teleport;
      burst(h, F, n(h, 16), e.x, e.fromY + 0.5, 2, 7, 0.35, 0.1, 0.02, c, 2 * bk, PS.Square, 4);
      burst(h, F, n(h, 24), e.x, e.toY + 0.5, 3, 9, 0.4, 0.12, 0.02, c, 2.2 * bk, PS.Sparkle, 4);
      ring(h, F, e.x, e.toY + 0.5, 0.2, 1.6, 0.3, c, 2 * bk);
      // a streak of light along the link
      const steps = n(h, 12);
      for (let i = 0; i < steps; i++) {
        const y = e.fromY + 0.5 + ((e.toY - e.fromY) * i) / steps;
        B.emit(h.now, e.x, y, 0, 0, 0.3, 0.12, 0.02, c[0] * 2, c[1] * 2, c[2] * 2, 1, PS.Dot, 0, 0, 0, (i / steps) * 0.08);
      }
      break;
    }
    case 'rail': {
      const bk = h.burstK ?? 1;
      const c = K.rail;
      if (e.phase === 'launch') {
        ring(h, F, e.x, e.y, 0.3, 2.2, 0.3, c, 2.2 * bk);
        burst(h, F, n(h, 30), e.x, e.y, 4, 12, 0.45, 0.1, 0.02, c, 2.2 * bk, PS.Streak, 3, 10, Math.PI * 0.55, Math.PI * 1.2);
      } else if (e.phase === 'on') {
        burst(h, F, n(h, 14), e.x, e.y, 2, 6, 0.3, 0.08, 0.02, c, 2 * bk, PS.Square, 3, 12, Math.PI * 0.6, Math.PI * 1.0);
      }
      break;
    }
    case 'twin': {
      const bk = h.burstK ?? 1;
      burst(h, F, n(h, 28), e.x, e.y + 0.5, 3, 9, 0.45, 0.12, 0.02, K.twin, 2 * bk, PS.Sparkle, 4);
      ring(h, F, e.x, e.y + 0.5, 0.3, 2.6, 0.35, K.twin, 2 * bk);
      ring(h, F, cx, cy, 0.3, 2.0, 0.3, K.twin, 1.6 * bk, 0.05);
      break;
    }
    case 'bossFire': {
      const bk = h.burstK ?? 1;
      burst(h, F, n(h, 10), e.x, e.y, 2, 6, 0.3, 0.1, 0.02, K.bossRage, 2 * bk, PS.Square, 4);
      break;
    }
    case 'bossHit': {
      const bk = h.burstK ?? 1;
      burst(h, F, n(h, e.defeated ? 120 : 40), e.x, e.y, 4, e.defeated ? 22 : 12, e.defeated ? 1.1 : 0.6, 0.16, 0.03, e.defeated ? K.perfect : K.bossRage, 2.4 * bk, PS.Sparkle, 2, 4);
      ring(h, F, e.x, e.y, 0.3, e.defeated ? 7 : 3, e.defeated ? 0.7 : 0.35, K.perfect, 2.5 * bk);
      if (e.defeated) {
        // the encore: rings and confetti across the screen
        const w = v.camera.viewW;
        for (let r = 0; r < 6; r++) {
          const fx = v.camera.x + (rnd() - 0.2) * w * 0.6;
          const fy = v.camera.y + (rnd() - 0.2) * v.camera.viewH * 0.6;
          ring(h, B, fx, fy, 0.2, 3, 0.6, r % 2 ? K.boss : K.white, 2 * bk, 0.15 + r * 0.12);
          burst(h, B, n(h, 30), fx, fy, 3, 10, 1.2, 0.12, 0.04, r % 2 ? K.boss : K.pink, 1.8 * bk, PS.Square, 1.5, 6, 0, TAU, 8, 0.15 + r * 0.12);
        }
      }
      break;
    }
    case 'flourish': {
      if (e.grade !== 'perfect' && e.grade !== 'great') break;
      // the trick: a star of sparkles flung off the spinning body
      const bk = h.burstK ?? 1;
      const cnt = n(h, 24);
      for (let i = 0; i < cnt; i++) {
        const a = (i / cnt) * TAU;
        const c = i % 2 ? K.perfect : K.pink;
        F.emit(h.now, cx + Math.cos(a) * 0.5, cy + Math.sin(a) * 0.5, Math.cos(a) * 9, Math.sin(a) * 9, 0.4, 0.12, 0.02, c[0] * 2 * bk, c[1] * 2 * bk, c[2] * 2 * bk, 1, PS.Sparkle, 4, 0, 10);
      }
      ring(h, F, cx, cy, 0.3, 2.4, 0.3, K.perfect, 2 * bk);
      break;
    }
    case 'finale': {
      if (!e.fullCombo) break;
      const w = v.camera.viewW;
      const c = e.allPerfect ? K.perfect : K.great;
      for (let r = 0; r < (e.allPerfect ? 8 : 4); r++) {
        const delay = 0.6 + r * 0.15;
        const fx = v.camera.x + (rnd() - 0.5) * w * 0.9;
        const fy = v.camera.y + v.camera.viewH * (0.1 + rnd() * 0.3);
        const cnt = n(h, 60);
        for (let i = 0; i < cnt; i++) {
          const a = (i / cnt) * TAU;
          F.emit(h.now, fx, fy, Math.cos(a) * 9, Math.sin(a) * 9, 1.3, 0.12, 0.02, c[0] * 2.4, c[1] * 2.4, c[2] * 2.4, 1, i % 3 ? PS.Streak : PS.Sparkle, 1.4, 5, 0, delay);
        }
        ring(h, F, fx, fy, 0.3, 5, 0.5, K.white, 2, delay);
      }
      break;
    }
    case 'complete': {
      // fireworks: rockets now, scheduled bursts later (births in the future)
      const w = v.camera.viewW;
      const cols = [K.perfect, K.pink, K.great, h.shard, h.accent2, K.white];
      for (let r = 0; r < 9; r++) {
        const delay = r * 0.18 + rnd() * 0.1;
        const fx = v.camera.x + (rnd() - 0.3) * w * 0.8;
        const fy = v.camera.y + v.camera.viewH * (0.05 + rnd() * 0.3);
        const c = cols[r % cols.length];
        // rocket trail rising to the burst point
        const rise = 0.45;
        F.emit(h.now, fx, fy - 9, 0, 9 / rise + 0.5 * 18 * rise, rise, 0.12, 0.08, 2.5, 2.4, 2.2, 1, PS.Streak, 0, 18, 0, delay);
        const cnt = n(h, 70);
        for (let i = 0; i < cnt; i++) {
          const a = (i / cnt) * TAU + rnd() * 0.1;
          const sp = 7 + rnd() * 4;
          F.emit(h.now, fx, fy, Math.cos(a) * sp, Math.sin(a) * sp, 1.1 + rnd() * 0.4, 0.11, 0.02, c[0] * 2.4, c[1] * 2.4, c[2] * 2.4, 1, i % 4 ? PS.Streak : PS.Sparkle, 1.6, 5, 0, delay + rise);
        }
        ring(h, F, fx, fy, 0.3, 4, 0.4, c, 2.2, delay + rise);
      }
      break;
    }
    default:
      break;
  }
}

/** Continuous per-frame emitters (rate based). */
export class Emitters {
  private acc = 0;
  private acc2 = 0;
  private lastZigUp = false;
  private wasDashing = false;

  reset(): void {
    this.acc = 0;
    this.acc2 = 0;
    this.wasDashing = false;
  }

  update(h: FxHost, v: ViewState, dt: number, trail: TrailId, weatherRain: boolean): void {
    const p = v.player;
    const F = h.front;
    const B = h.back;
    if (v.screen === 'play' && p.alive) {
      const cx = p.x;
      const cy = p.y + p.size / 2;
      const rearX = cx - p.size * 0.5;
      const pc = h.playerCol;
      const rate = 60 * h.scale; // particles/s baseline
      this.acc += dt * rate;
      let k = Math.floor(this.acc);
      this.acc -= k;
      k = Math.min(k, 200);
      for (let i = 0; i < k; i++) {
        switch (trail) {
          case 'sparks':
            F.emit(h.now, rearX, cy + (rnd() - 0.5) * 0.5, -2 - rnd() * 4, (rnd() - 0.5) * 4, 0.35, 0.07, 0.01, pc[0] * 2, pc[1] * 2, pc[2] * 2, 1, PS.Streak, 2, 8);
            break;
          case 'pixels': {
            const gx = Math.round((rearX - rnd() * 0.3) * 5) / 5;
            const gy = Math.round((cy + (rnd() - 0.5) * 0.8) * 5) / 5;
            F.emit(h.now, gx, gy, 0, 0, 0.5, 0.09, 0.09, pc[0] * 1.8, pc[1] * 1.8, pc[2] * 1.8, 1, PS.Pixel, 0, 0);
            break;
          }
          case 'comet':
            if (i % 2 === 0) F.emit(h.now, rearX, cy + (rnd() - 0.5) * 0.6, -1 - rnd() * 2, (rnd() - 0.5), 0.6, 0.12, 0.0, pc[0] * 1.6, pc[1] * 1.6, pc[2] * 1.6, 1, PS.Sparkle, 1, 0, 3);
            break;
          case 'rainbow':
            if (i % 3 === 0) {
              const hue = (v.realTime * 0.8 + rnd() * 0.2) % 1;
              const r = 0.5 + 0.5 * Math.cos(TAU * hue);
              const g = 0.5 + 0.5 * Math.cos(TAU * (hue - 1 / 3));
              const b = 0.5 + 0.5 * Math.cos(TAU * (hue - 2 / 3));
              F.emit(h.now, rearX, cy + (rnd() - 0.5) * 0.6, -1, (rnd() - 0.5), 0.5, 0.08, 0.0, r * 2, g * 2, b * 2, 1, PS.Dot, 1, 0);
            }
            break;
          case 'laser':
            if (i % 4 === 0) F.emit(h.now, rearX - rnd() * 2, cy + (rnd() - 0.5) * 0.15, -0.5, (rnd() - 0.5) * 3, 0.25, 0.05, 0.0, 2.5, 2.5, 2.5, 1, PS.Sparkle, 2, 0);
            break;
          default:
            if (i % 4 === 0) F.emit(h.now, rearX, cy + (rnd() - 0.5) * 0.5, -0.5 - rnd(), (rnd() - 0.5), 0.4, 0.06, 0.0, pc[0] * 1.5, pc[1] * 1.5, pc[2] * 1.5, 0.8, PS.Dot, 2, 0);
        }
      }
      // mode-specific continuous effects
      this.acc2 += dt * 90 * Math.min(2, h.scale);
      let m = Math.floor(this.acc2);
      this.acc2 -= m;
      m = Math.min(m, 120);
      const g = p.gravity;
      for (let i = 0; i < m; i++) {
        switch (p.mode) {
          case 'runner':
            if (p.grounded && i % 3 === 0) {
              const fy = g === 1 ? p.y : p.y + p.size;
              F.emit(h.now, cx - 0.45, fy, -2 - rnd() * 3, g * (0.5 + rnd() * 2), 0.25, 0.05, 0.01, 2.2, 2.0, 1.6, 0.7, PS.Streak, 3, 12 * g);
            }
            break;
          case 'jet':
            if (p.holding) {
              const c = rnd() < 0.3 ? K.white : rnd() < 0.5 ? K.perfect : K.flame;
              F.emit(h.now, rearX - 0.1, cy - 0.1 * g, -6 - rnd() * 5, -g * (2 + rnd() * 4), 0.3, 0.14, 0.03, c[0] * 2.4, c[1] * 2.4, c[2] * 2.4, 1, PS.Dot, 4, 0);
            } else if (i % 4 === 0) {
              F.emit(h.now, rearX, cy, -2 - rnd() * 2, (rnd() - 0.5), 0.5, 0.1, 0.25, K.smoke[0], K.smoke[1], K.smoke[2], 0.6, PS.Dot, 2, -1);
            }
            break;
          case 'zig':
            if (i % 2 === 0) F.emit(h.now, rearX, cy + (rnd() - 0.5) * 0.2, -4 - rnd() * 5, (rnd() - 0.5) * 3, 0.22, 0.05, 0.01, K.mode.zig[0] * 2.4, K.mode.zig[1] * 2.4, K.mode.zig[2] * 2.4, 1, PS.Streak, 3, 0);
            break;
          case 'flip':
            if (i % 3 === 0) {
              const a = v.realTime * 9 + i;
              F.emit(h.now, cx + Math.cos(a) * 0.7, cy + Math.sin(a) * 0.7, -1, 0, 0.3, 0.06, 0.0, K.ringFlip[0] * 2, K.ringFlip[1] * 2, K.ringFlip[2] * 2, 1, PS.Dot, 2, 0);
            }
            break;
          case 'hop':
            if (!p.grounded && i % 3 === 0) F.emit(h.now, cx + (rnd() - 0.5) * 0.8, p.y, (rnd() - 0.5) * 2, -g * (3 + rnd() * 3), 0.3, 0.07, 0.02, K.mode.hop[0] * 1.6, K.mode.hop[1] * 1.6, K.mode.hop[2] * 1.6, 0.8, PS.Streak, 3, 0);
            break;
        }
      }
      // zig direction changes: a crackle of sparks
      if (p.mode === 'zig') {
        const up = p.holding;
        if (up !== this.lastZigUp) burst(h, F, n(h, 10), cx, cy, 3, 9, 0.25, 0.06, 0.01, K.white, 2.4, PS.Streak, 3, 0);
        this.lastZigUp = up;
      }
      // dash start
      if (p.dashing && !this.wasDashing) {
        burst(h, F, n(h, 30), cx, cy, 10, 22, 0.35, 0.1, 0.02, K.ringDash, 2.4, PS.Streak, 4, 0, Math.PI * 0.85, Math.PI * 1.15);
        ring(h, F, cx, cy, 0.4, 2.5, 0.3, K.ringDash, 2.2);
      }
      if (p.dashing && rnd() < 0.8) F.emit(h.now, cx, cy + (rnd() - 0.5) * 0.8, -12, 0, 0.25, 0.08, 0.02, K.ringDash[0] * 2, K.ringDash[1] * 2, K.ringDash[2] * 2, 1, PS.Streak, 0, 0);
      this.wasDashing = p.dashing;
    }
    // acid rain: splashes on the floor (behind gameplay)
    if (weatherRain && !h.reducedMotion) {
      const cnt = Math.min(20, Math.round(dt * 40 * h.scale + rnd()));
      const w = v.camera.viewW;
      for (let i = 0; i < cnt; i++) {
        const x = v.camera.x - w * 0.55 + rnd() * w * 1.1;
        B.emit(h.now, x, 0.02, (rnd() - 0.5) * 3, 2 + rnd() * 2.5, 0.3, 0.05, 0.02, h.accent2[0] * 1.3, h.accent2[1] * 1.3, h.accent2[2] * 1.3, 0.7, PS.Dot, 1, 16);
      }
    }
  }
}
