/**
 * Canvas 2D renderer: the low-tier / fallback renderer. Rules for weak
 * hardware: no per-frame shadowBlur (glow is pre-rendered sprites + additive
 * blending), pooled particles, capped DPR, cached colour strings.
 */
import type { SimEvent } from '../../sim/events';
import {
  blockRectAt, pulseStateAt, sawPosAt,
  type Level, type LevelObject, type PlayMode, type PortalObj,
} from '../../sim/level';
import { xAtBeat } from '../../sim/timeline';
import { COLORS, PALETTES, mixHex, rgba, type Palette } from '../palette';
import type { Quality, Renderer, ViewState } from '../types';
import { Particles, PShape } from './particles';
import { glowSprite, makeCanvas, spikeSprite } from './sprites';

// particle colour table (index -> hex)
const PCOL = [
  '#ffffff', COLORS.playerCore, COLORS.perfect, COLORS.great, COLORS.ok, COLORS.miss, COLORS.shard,
  COLORS.pad, '#ff2bd6', '#8a5cff', '#00ffc8', '#ff9a1a', '#ff2b2b',
] as const;
const C_WHITE = 0, C_PLAYER = 1, C_PERFECT = 2, C_GREAT = 3, C_MISS = 5, C_SHARD = 6, C_PAD = 7, C_PINK = 8, C_TEAL = 10, C_ORANGE = 11;

interface Popup { text: string; color: string; x: number; y: number; age: number; life: number; size: number; world: boolean }

const GRADE_COLORS: Record<string, string> = { perfect: COLORS.perfect, great: COLORS.great, ok: COLORS.ok, miss: COLORS.miss, off: COLORS.off };
const MODE_LABEL: Record<PlayMode, string> = { runner: 'RUN', jet: 'JET', flip: 'FLIP', zig: 'ZIG', hop: 'HOP' };

export class Canvas2DRenderer implements Renderer {
  readonly kind = 'canvas2d';
  private canvas!: HTMLCanvasElement;
  private g!: CanvasRenderingContext2D;
  private W = 1;
  private H = 1;
  private dpr = 1;
  private quality: Quality = 'med';
  private parts = new Particles(1200);
  private glows = new Map<string, HTMLCanvasElement>();
  private spikeSpr: HTMLCanvasElement | null = null;
  private spikeSprColor = '';
  private spikeSprTile = 0;
  private skyline: HTMLCanvasElement | null = null;
  private vignette: HTMLCanvasElement | null = null;
  private popups: Popup[] = [];
  private judge: { text: string; sub: string; color: string; age: number } | null = null;
  private banner: { text: string; age: number; color: string } | null = null;
  // feel state
  private trauma = 0;
  private flash = 0;
  private flashColor = '#ffffff';
  private zoomPunch = 0;
  private hitstop = 0;
  private beatEnv = 0;
  private barEnv = 0;
  private speedLines = 0;
  private sx = 1;
  private sy = 1;
  private rot = 0;
  private rotTarget: number | null = null;
  private trail: Float32Array = new Float32Array(2 * 24);
  private trailN = 0;
  private trailHead = 0;
  private serial = -1;
  private palette: Palette = { ...PALETTES.intro };
  private palFrom: Palette = PALETTES.intro;
  private palTo: Palette = PALETTES.intro;
  private palT = 1;
  private noiseT = 0;
  private judgedCues = new Map<number, { grade: string; age: number }>();
  private lastFlashT = -1;

  init(canvas: HTMLCanvasElement, quality: Quality): boolean {
    const g = canvas.getContext('2d', { alpha: false, desynchronized: true } as CanvasRenderingContext2DSettings) as CanvasRenderingContext2D | null;
    if (!g) return false;
    this.canvas = canvas;
    this.g = g;
    this.setQuality(quality);
    return true;
  }

  setQuality(q: Quality): void {
    this.quality = q;
    this.parts = new Particles(q === 'low' ? 400 : 1400);
  }

  resize(cssW: number, cssH: number, dpr: number): void {
    const cap = this.quality === 'low' ? 1 : this.quality === 'med' ? 1.5 : 2;
    this.dpr = Math.min(dpr, cap);
    this.W = Math.max(1, Math.round(cssW * this.dpr));
    this.H = Math.max(1, Math.round(cssH * this.dpr));
    this.canvas.width = this.W;
    this.canvas.height = this.H;
    this.skyline = null;
    this.vignette = null;
    this.spikeSpr = null;
  }

  dispose(): void {
    this.glows.clear();
  }

  // ------------------------------------------------------------------ helpers

  private glow(color: string): HTMLCanvasElement {
    let s = this.glows.get(color);
    if (!s) {
      s = glowSprite(color, 64);
      this.glows.set(color, s);
    }
    return s;
  }

  private drawGlow(color: string, x: number, y: number, r: number, a: number): void {
    if (a <= 0.01 || r <= 0) return;
    const g = this.g;
    g.globalAlpha = Math.min(1, a);
    g.drawImage(this.glow(color), x - r, y - r, r * 2, r * 2);
  }

  // ------------------------------------------------------------------ frame

  render(v: ViewState, _alpha: number, events: readonly SimEvent[]): void {
    const g = this.g;
    const dt = Math.min(0.05, v.dt);
    if (v.runSerial !== this.serial) this.resetRun(v);
    const scale = this.H / v.camera.viewH;
    const tile = scale;
    if (!this.spikeSpr || this.spikeSprTile !== Math.round(tile) || this.spikeSprColor !== PALETTES.intro.hazard) {
      this.spikeSpr = spikeSprite(PALETTES.intro.hazard, Math.round(tile));
      this.spikeSprTile = Math.round(tile);
      this.spikeSprColor = PALETTES.intro.hazard;
    }

    this.handleEvents(v, events, tile);

    // envelopes (beat attack is instant, release by time constant)
    const frozen = this.hitstop > 0;
    if (this.hitstop > 0) this.hitstop--;
    this.beatEnv *= Math.exp(-dt / 0.15);
    this.barEnv *= Math.exp(-dt / 0.3);
    this.trauma = Math.max(0, this.trauma - 1.3 * dt);
    this.flash = Math.max(0, this.flash - dt * 6);
    this.zoomPunch *= Math.exp(-dt / 0.12);
    this.speedLines = Math.max(0, this.speedLines - dt * 1.6);
    this.palT = Math.min(1, this.palT + dt / 0.45);
    this.palette = lerpPalette(this.palFrom, this.palTo, easeInOut(this.palT));
    if (!frozen) this.parts.update(dt);
    this.noiseT += dt;

    // camera + shake
    const shakeAmt = v.settings.shake * this.trauma * this.trauma;
    const maxOff = 0.035 * this.H;
    const shx = shakeAmt * maxOff * noise1(this.noiseT * 31);
    const shy = shakeAmt * maxOff * noise1(this.noiseT * 29 + 17);
    const zoom = 1 + this.zoomPunch + 0.012 * this.beatEnv * (v.settings.reducedFlash ? 0.3 : 1);
    const cam = v.camera;
    const s = scale * zoom;
    const W = this.W;
    const H = this.H;
    const wx = (x: number) => (x - cam.x) * s + W / 2 + shx;
    const wy = (y: number) => H / 2 - (y - cam.y) * s + shy;

    g.globalAlpha = 1;
    g.globalCompositeOperation = 'source-over';
    this.drawBackground(v, cam.x, wy(0));
    this.drawGround(v, wx, wy, s, cam);
    this.drawObjects(v, wx, wy, s, cam);
    this.drawPlayer(v, wx, wy, s, dt, frozen);
    this.drawParticles(wx, wy, s);
    this.drawPopups(v, wx, wy, s, dt);
    this.drawOverlay(v, dt);
  }

  private resetRun(v: ViewState): void {
    this.serial = v.runSerial;
    this.parts.clear();
    this.trailN = 0;
    this.popups.length = 0;
    this.judge = null;
    this.judgedCues.clear();
    this.rot = 0;
    this.rotTarget = null;
    this.sx = this.sy = 1;
    this.trauma = 0;
    this.hitstop = 0;
    const p = PALETTES[v.section.kind];
    this.palFrom = this.palTo = p;
    this.palT = 1;
  }

  // ------------------------------------------------------------------ events

  private handleEvents(v: ViewState, events: readonly SimEvent[], tile: number): void {
    const p = v.player;
    const reduced = v.settings.reducedFlash;
    for (const e of events) {
      switch (e.type) {
        case 'beat':
          this.beatEnv = 1;
          if (e.inBar === 0) this.barEnv = 1;
          break;
        case 'section':
          this.palFrom = this.palette;
          this.palTo = PALETTES[e.kind];
          this.palT = 0;
          if (e.index > 0) {
            this.banner = { text: e.name, age: 0, color: PALETTES[e.kind].accent2 };
            this.speedLines = e.kind === 'drop' ? 1 : 0.5;
            if (e.kind === 'drop') this.addFlash(v, 0.35, PALETTES.drop.accent2);
          }
          break;
        case 'jump': {
          this.sx = 0.78; this.sy = 1.28;
          const fy = p.gravity === 1 ? e.y : e.y + p.size;
          for (let i = 0; i < 5; i++) this.parts.spawn(e.x - 0.2, fy, -1 - Math.random() * 3, (Math.random() * 2) * p.gravity, 0.3, 0.12, C_PLAYER, PShape.Dot, 0, 3);
          break;
        }
        case 'land': {
          const k = Math.min(1, e.impact / 12);
          this.sx = 1 + 0.32 * k; this.sy = 1 - 0.3 * k;
          this.trauma = Math.min(1, this.trauma + 0.1 * k);
          const fy = p.gravity === 1 ? e.y : e.y + p.size;
          for (let i = 0; i < 7; i++) this.parts.spawn(e.x + (Math.random() - 0.5) * 0.6, fy, (Math.random() - 0.5) * 6, Math.random() * 3 * p.gravity, 0.32, 0.1, i % 2 ? C_WHITE : C_PLAYER, PShape.Dot, 12 * p.gravity, 2);
          // snap rotation to the nearest quarter turn
          this.rotTarget = Math.round(this.rot / (Math.PI / 2)) * (Math.PI / 2);
          break;
        }
        case 'flip':
          this.sx = 1.25; this.sy = 0.8;
          for (let i = 0; i < 10; i++) this.parts.spawn(e.x, e.y + 0.5, (Math.random() - 0.5) * 5, (Math.random() - 0.5) * 8, 0.35, 0.1, C_TEAL, PShape.Dot, 0, 2);
          break;
        case 'judge': {
          const col = COLORS[e.grade];
          if (e.cueId >= 0) this.judgedCues.set(e.cueId, { grade: e.grade, age: 0 });
          if (e.grade === 'perfect') {
            for (let i = 0; i < 12; i++) {
              const a = (i / 12) * Math.PI * 2;
              this.parts.spawn(p.x, p.y + p.size / 2, Math.cos(a) * 7, Math.sin(a) * 7, 0.35, 0.13, C_PERFECT, PShape.Dot, 0, 4);
            }
            this.zoomPunch = Math.max(this.zoomPunch, reduced ? 0 : 0.018);
            this.trauma = Math.min(1, this.trauma + 0.05);
          } else if (e.grade === 'great') {
            for (let i = 0; i < 6; i++) this.parts.spawn(p.x, p.y + p.size / 2, (Math.random() - 0.5) * 8, (Math.random() - 0.5) * 8, 0.3, 0.1, C_GREAT, PShape.Dot, 0, 4);
          }
          if (!e.auto) {
            const label = e.grade === 'off' ? 'OFF' : e.grade.toUpperCase();
            const ms = e.grade === 'miss' || e.grade === 'off' || e.grade === 'perfect' ? '' : `${e.offsetMs >= 0 ? '+' : ''}${Math.round(e.offsetMs)}ms`;
            this.judge = { text: label, sub: ms, color: col, age: 0 };
          }
          break;
        }
        case 'combo':
          this.popups.push({ text: `${e.combo} COMBO`, color: COLORS.perfect, x: 0.5, y: 0.3, age: 0, life: 0.9, size: 0.07, world: false });
          this.trauma = Math.min(1, this.trauma + 0.35);
          this.hitstop = 2;
          for (let i = 0; i < 26; i++) {
            const a = Math.random() * Math.PI * 2;
            const sp = 6 + Math.random() * 10;
            this.parts.spawn(p.x, p.y + 0.5, Math.cos(a) * sp, Math.sin(a) * sp, 0.6, 0.16, i % 2 ? C_PERFECT : C_PINK, PShape.Line, 0, 2.5);
          }
          break;
        case 'multiplier':
          if (e.multiplier > 1) this.popups.push({ text: `x${e.multiplier}`, color: COLORS.perfect, x: p.x + 1.2, y: p.y + 2.2, age: 0, life: 0.8, size: 0.9, world: true });
          break;
        case 'overdrive':
          if (e.on) {
            this.banner = { text: 'OVERDRIVE', age: 0, color: COLORS.overdrive };
            this.addFlash(v, 0.4, COLORS.overdrive);
            this.speedLines = 1;
            for (let i = 0; i < 50; i++) {
              const a = Math.random() * Math.PI * 2;
              const sp = 4 + Math.random() * 14;
              this.parts.spawn(p.x, p.y + 0.5, Math.cos(a) * sp, Math.sin(a) * sp, 0.9, 0.18, i % 3 ? C_PERFECT : C_WHITE, PShape.Line, 0, 1.5);
            }
          }
          break;
        case 'collect':
          for (let i = 0; i < 20; i++) {
            const a = (i / 20) * Math.PI * 2;
            this.parts.spawn(e.x, e.y, Math.cos(a) * 6, Math.sin(a) * 6, 0.5, 0.14, C_SHARD, PShape.Square, 0, 3, 8);
          }
          this.popups.push({ text: 'SHARD!', color: COLORS.shard, x: e.x, y: e.y + 1.4, age: 0, life: 0.9, size: 0.7, world: true });
          this.trauma = Math.min(1, this.trauma + 0.15);
          break;
        case 'pad':
          for (let i = 0; i < 12; i++) this.parts.spawn(e.x + (Math.random() - 0.5), e.y, (Math.random() - 0.5) * 2, 6 + Math.random() * 8, 0.4, 0.1, C_PAD, PShape.Line, 0, 2);
          this.sx = 0.7; this.sy = 1.35;
          break;
        case 'ring': {
          const ci = e.ring === 'jump' ? C_PAD : e.ring === 'flip' ? C_TEAL : e.ring === 'dash' ? C_SHARD : C_ORANGE;
          for (let i = 0; i < 16; i++) {
            const a = (i / 16) * Math.PI * 2;
            this.parts.spawn(e.x + Math.cos(a) * 0.8, e.y + Math.sin(a) * 0.8, Math.cos(a) * 5, Math.sin(a) * 5, 0.35, 0.12, ci, PShape.Dot, 0, 3);
          }
          break;
        }
        case 'portal':
          this.speedLines = Math.max(this.speedLines, 0.6);
          break;
        case 'mode':
          this.popups.push({ text: MODE_LABEL[e.mode], color: COLORS.mode[e.mode], x: 0.5, y: 0.2, age: 0, life: 0.8, size: 0.06, world: false });
          this.addFlash(v, 0.18, COLORS.mode[e.mode]);
          this.rotTarget = 0;
          this.rot = 0;
          break;
        case 'speed':
          this.popups.push({ text: `${e.mult.toFixed(1)}x SPEED`, color: '#ffffff', x: 0.5, y: 0.26, age: 0, life: 0.8, size: 0.045, world: false });
          this.speedLines = 1;
          break;
        case 'gravity':
          this.addFlash(v, 0.12, COLORS.ringFlip);
          break;
        case 'checkpoint':
          if (v.practice) this.popups.push({ text: 'CHECKPOINT', color: COLORS.great, x: e.x, y: 4, age: 0, life: 0.7, size: 0.5, world: true });
          break;
        case 'death': {
          this.trauma = 1;
          this.hitstop = 4;
          this.addFlash(v, 0.6, '#ffffff');
          const cx = e.x;
          const cy = e.y + p.size / 2;
          for (let i = 0; i < 22; i++) {
            const a = Math.random() * Math.PI * 2;
            const sp = 4 + Math.random() * 12;
            this.parts.spawn(cx, cy, Math.cos(a) * sp, Math.sin(a) * sp, 0.6 + Math.random() * 0.4, 0.22 + Math.random() * 0.2, i % 3 ? C_PLAYER : C_WHITE, PShape.Square, 14, 1, (Math.random() - 0.5) * 20);
          }
          for (let i = 0; i < 30; i++) {
            const a = Math.random() * Math.PI * 2;
            const sp = 8 + Math.random() * 16;
            this.parts.spawn(cx, cy, Math.cos(a) * sp, Math.sin(a) * sp, 0.4, 0.1, i % 2 ? C_MISS : C_PINK, PShape.Line, 0, 3);
          }
          break;
        }
        case 'complete':
          this.banner = { text: 'CLEAR!', age: 0, color: COLORS.perfect };
          for (let i = 0; i < 80; i++) {
            const a = Math.random() * Math.PI * 2;
            const sp = 3 + Math.random() * 14;
            this.parts.spawn(p.x + 4, p.y + 4, Math.cos(a) * sp, Math.sin(a) * sp, 1.2, 0.18, [C_PERFECT, C_PINK, C_TEAL, C_SHARD][i % 4], PShape.Line, 4, 1);
          }
          break;
        default:
          break;
      }
    }
    void tile;
  }

  private addFlash(v: ViewState, a: number, color: string): void {
    if (v.settings.reducedFlash) a *= 0.25;
    // photosensitivity: at most ~3 strong flashes per second
    if (v.realTime - this.lastFlashT < 0.34 && a > 0.2) a = 0.15;
    if (a > 0.2) this.lastFlashT = v.realTime;
    if (a > this.flash) {
      this.flash = a;
      this.flashColor = color;
    }
  }

  // ------------------------------------------------------------------ layers

  private drawBackground(v: ViewState, camX: number, floorY: number): void {
    const g = this.g;
    const W = this.W;
    const H = this.H;
    const pal = this.palette;
    const e = v.energy;
    const hype = v.overdrive ? 1 : v.hype;
    // sky gradient
    const grad = g.createLinearGradient(0, 0, 0, H);
    grad.addColorStop(0, pal.skyTop);
    grad.addColorStop(Math.min(0.95, Math.max(0.3, floorY / H - 0.05)), pal.skyBottom);
    grad.addColorStop(1, pal.skyTop);
    g.globalAlpha = 1;
    g.fillStyle = grad;
    g.fillRect(0, 0, W, H);
    // beat pulse wash (dim; < 10% luminance)
    const pulse = (0.05 + 0.05 * e) * this.beatEnv * (v.settings.reducedFlash ? 0.3 : 1);
    if (pulse > 0.003) {
      g.globalAlpha = pulse;
      g.fillStyle = pal.horizon;
      g.fillRect(0, 0, W, H);
    }
    g.globalCompositeOperation = 'lighter';
    // giant speaker rings behind the horizon
    const cx = W * 0.62 - ((camX * 0.6) % (W * 2)) * 0;
    const cy = Math.min(floorY, H * 0.92);
    const R = Math.min(W, H) * 0.42;
    g.lineWidth = Math.max(2, H * 0.006);
    for (let i = 0; i < 4; i++) {
      const k = (i + (v.beat % 1)) / 4;
      const r = R * (0.35 + k * 0.9) * (1 + 0.04 * this.barEnv);
      g.globalAlpha = (1 - k) * (0.12 + 0.18 * e);
      g.strokeStyle = i % 2 ? pal.accent2 : pal.horizon;
      g.beginPath();
      g.arc(cx, cy, r, Math.PI, Math.PI * 2);
      g.stroke();
    }
    this.drawGlow(pal.horizon, cx, cy, R * (0.9 + 0.08 * this.beatEnv), 0.25 + 0.25 * e);
    // laser beams fanning from the horizon in high-energy parts
    const beamA = (e - 0.45) * 1.2 + hype * 0.6;
    if (this.quality !== 'low' && beamA > 0.02) {
      const n = 6 + Math.round(hype * 6);
      g.lineWidth = Math.max(1.5, H * 0.004);
      for (let i = 0; i < n; i++) {
        const ph = v.beat * 0.25 + i / n;
        const ang = Math.PI + 0.25 + (Math.sin(ph * Math.PI * 2) * 0.5 + 0.5) * (Math.PI - 0.5);
        g.globalAlpha = Math.min(0.5, beamA * 0.35) * (0.6 + 0.4 * this.beatEnv);
        g.strokeStyle = i % 2 ? pal.accent : pal.accent2;
        g.beginPath();
        g.moveTo(cx, cy);
        g.lineTo(cx + Math.cos(ang) * W * 1.5, cy + Math.sin(ang) * W * 1.5);
        g.stroke();
      }
    }
    g.globalCompositeOperation = 'source-over';
    // skyline silhouettes (parallax)
    if (!this.skyline || this.skyline.height !== Math.round(H * 0.45)) this.skyline = buildSkyline(Math.round(W * 1.5), Math.round(H * 0.45), this.quality !== 'low');
    const sk = this.skyline;
    const off = ((camX * this.H * 0.004) % sk.width + sk.width) % sk.width;
    const top = floorY - sk.height * 0.92;
    g.globalAlpha = 0.9;
    g.drawImage(sk, -off, top);
    g.drawImage(sk, sk.width - off, top);
    if (sk.width * 2 - off < W) g.drawImage(sk, sk.width * 2 - off, top);
    // tint the skyline with the section colour
    g.globalCompositeOperation = 'lighter';
    g.globalAlpha = 0.1 + 0.12 * this.beatEnv * e;
    const tint = g.createLinearGradient(0, top + sk.height * 0.3, 0, top + sk.height);
    tint.addColorStop(0, rgba(pal.horizon.startsWith('#') ? pal.horizon : '#ff2bd6', 0));
    tint.addColorStop(1, rgba(pal.horizon.startsWith('#') ? pal.horizon : '#ff2bd6', 1));
    g.fillStyle = tint;
    g.fillRect(0, top, W, sk.height);
    g.globalCompositeOperation = 'source-over';
    // speed lines
    if (this.speedLines > 0.02 && !v.settings.reducedFlash) {
      g.globalCompositeOperation = 'lighter';
      g.strokeStyle = '#ffffff';
      g.lineWidth = Math.max(1, H * 0.003);
      for (let i = 0; i < 14; i++) {
        const y = ((i * 0.618 * H * 3.1) % H);
        const len = W * (0.2 + ((i * 0.37) % 0.3));
        const x = W - ((v.realTime * W * 2.5 + i * 211) % (W + len));
        g.globalAlpha = this.speedLines * 0.25;
        g.beginPath();
        g.moveTo(x, y);
        g.lineTo(x + len, y);
        g.stroke();
      }
      g.globalCompositeOperation = 'source-over';
    }
  }

  private drawGround(v: ViewState, wx: (x: number) => number, wy: (y: number) => number, s: number, cam: ViewState['camera']): void {
    const g = this.g;
    const W = this.W;
    const H = this.H;
    const pal = this.palette;
    const L = v.level;
    const left = cam.x - cam.viewW / 2 - 2;
    const right = cam.x + cam.viewW / 2 + 2;
    const fy = wy(0);
    // ground body (minus pits)
    g.globalAlpha = 1;
    g.fillStyle = pal.ground;
    g.fillRect(0, fy, W, H - fy);
    for (const o of L.objects) {
      if (o.kind !== 'pit' || o.x > right || o.x + o.w < left) continue;
      const grad = g.createLinearGradient(0, fy, 0, H);
      grad.addColorStop(0, pal.skyBottom);
      grad.addColorStop(1, '#000000');
      g.fillStyle = grad;
      g.fillRect(wx(o.x), fy - 1, o.w * s, H - fy + 1);
    }
    // perspective grid in the ground
    g.globalCompositeOperation = 'lighter';
    const gridA = 0.18 + 0.25 * this.beatEnv * v.energy;
    g.strokeStyle = pal.accent;
    g.lineWidth = Math.max(1, s * 0.04);
    const vanishX = W * 0.62;
    const depth = H - fy;
    if (depth > 4) {
      const step = 2;
      const first = Math.floor(left / step) * step;
      g.globalAlpha = gridA * 0.7;
      g.beginPath();
      for (let x = first; x <= right; x += step) {
        if (L.objects.length && isInPit(L, x)) continue;
        const sx = wx(x);
        g.moveTo(sx, fy);
        g.lineTo(vanishX + (sx - vanishX) * 2.2, H + depth * 0.2);
      }
      g.stroke();
      for (let i = 1; i < 7; i++) {
        const yy = fy + depth * Math.pow(i / 7, 1.6);
        g.globalAlpha = gridA * (1 - i / 9);
        g.beginPath();
        g.moveTo(0, yy);
        g.lineTo(W, yy);
        g.stroke();
      }
    }
    // floor edge line
    g.globalAlpha = 0.9;
    g.lineWidth = Math.max(2, s * 0.08);
    g.strokeStyle = pal.accent;
    g.beginPath();
    g.moveTo(0, fy);
    g.lineTo(W, fy);
    g.stroke();
    g.globalAlpha = 0.25 + 0.3 * this.beatEnv;
    g.lineWidth = Math.max(4, s * 0.35);
    g.stroke();
    // beat ticks + cue markers along the floor: the rhythm lane
    const tl = L.timeline;
    const b0 = Math.floor(v.beat - cam.viewW / 4);
    const b1 = Math.ceil(v.beat + cam.viewW / 2);
    for (let b = Math.max(0, b0); b <= b1; b++) {
      const x = wx(xAtBeat(tl, b));
      if (x < -10 || x > W + 10) continue;
      const bar = b % 4 === 0;
      g.globalAlpha = bar ? 0.55 : 0.25;
      g.fillStyle = pal.accent;
      g.fillRect(x - 1, fy + s * 0.12, 2, s * (bar ? 0.45 : 0.25));
    }
    if (v.settings.showCueMarkers) {
      const cues = L.cues;
      for (let i = v.run.nextCue > 0 ? Math.max(0, v.run.nextCue - 8) : 0; i < cues.length; i++) {
        const c = cues[i];
        if (c.beat > b1) break;
        if (c.secret || c.edge !== 'press') continue;
        const x = wx(xAtBeat(tl, c.beat));
        if (x < -20 || x > W + 20) continue;
        const judged = this.judgedCues.get(c.id);
        const near = Math.max(0, 1 - Math.abs(v.beat - c.beat) / 1.5);
        const col = judged ? GRADE_COLORS[judged.grade] ?? '#fff' : c.optional ? pal.accent2 : '#ffffff';
        const r = s * (0.16 + 0.1 * near);
        g.globalAlpha = judged ? Math.max(0, 0.9 - judged.age * 2) : c.optional ? 0.35 : 0.55 + 0.45 * near;
        this.drawGlow(col, x, fy + s * 0.35, r * 3.2, g.globalAlpha * 0.8);
        g.globalAlpha = judged ? Math.max(0, 0.9 - judged.age * 2) : c.optional ? 0.35 : 0.55 + 0.45 * near;
        g.fillStyle = col;
        g.beginPath();
        g.moveTo(x, fy + s * 0.2);
        g.lineTo(x + r, fy + s * 0.2 + r * 1.3);
        g.lineTo(x - r, fy + s * 0.2 + r * 1.3);
        g.closePath();
        g.fill();
      }
      for (const [id, j] of this.judgedCues) {
        j.age += v.dt;
        if (j.age > 1) this.judgedCues.delete(id);
      }
    }
    g.globalCompositeOperation = 'source-over';
    // corridor ceilings
    for (const c of L.corridors) {
      if (c.x1 < left || c.x0 > right) continue;
      const x0 = wx(c.x0);
      const x1 = wx(c.x1);
      const cy = wy(c.ceilY);
      g.globalAlpha = 1;
      g.fillStyle = pal.ground;
      g.fillRect(x0, 0, x1 - x0, cy);
      g.globalCompositeOperation = 'lighter';
      g.globalAlpha = 0.9;
      g.strokeStyle = pal.accent;
      g.lineWidth = Math.max(2, s * 0.08);
      g.beginPath();
      g.moveTo(x0, cy);
      g.lineTo(x1, cy);
      g.stroke();
      g.globalAlpha = 0.25 + 0.3 * this.beatEnv;
      g.lineWidth = Math.max(4, s * 0.35);
      g.stroke();
      g.globalCompositeOperation = 'source-over';
    }
  }

  private drawObjects(v: ViewState, wx: (x: number) => number, wy: (y: number) => number, s: number, cam: ViewState['camera']): void {
    const g = this.g;
    const L = v.level;
    const objs = L.objects;
    const left = cam.x - cam.viewW / 2 - 2;
    const right = cam.x + cam.viewW / 2 + 2;
    const beat = v.beat;
    const pal = this.palette;
    const used = v.run.used;
    // binary search: first object whose xMin > left - 40
    let lo = 0;
    let hi = objs.length;
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      if (objs[m].xMin < left - 40) lo = m + 1;
      else hi = m;
    }
    const pulse = 1 + 0.06 * this.beatEnv;
    // pass 1: solids, pass 2: everything else (additive)
    for (let pass = 0; pass < 2; pass++) {
      g.globalCompositeOperation = pass === 0 ? 'source-over' : 'lighter';
      for (let i = lo; i < objs.length; i++) {
        const o = objs[i];
        if (o.xMin > right) break;
        if (o.xMax < left) continue;
        if (pass === 0) {
          if (o.kind === 'block') this.drawBlock(o, beat, wx, wy, s, pal);
          continue;
        }
        this.drawThing(o, v, wx, wy, s, pal, beat, pulse, used);
      }
    }
    g.globalCompositeOperation = 'source-over';
    g.globalAlpha = 1;
  }

  private drawBlock(o: Extract<LevelObject, { kind: 'block' }>, beat: number, wx: (x: number) => number, wy: (y: number) => number, s: number, pal: Palette): void {
    const g = this.g;
    const r = blockRectAt(o, beat);
    const x = wx(r.x);
    const y = wy(r.y + r.h);
    const w = r.w * s;
    const h = r.h * s;
    const glass = o.style === 'glass';
    g.globalAlpha = glass ? 0.55 : 1;
    g.fillStyle = pal.ground;
    g.fillRect(x, y, w, h);
    // inner face gradient
    g.globalAlpha = glass ? 0.12 : 0.18;
    g.fillStyle = pal.accent;
    g.fillRect(x, y, w, Math.min(h, s * 0.5));
    g.globalCompositeOperation = 'lighter';
    g.strokeStyle = pal.accent;
    g.globalAlpha = 0.22 + 0.25 * this.beatEnv;
    g.lineWidth = Math.max(3, s * 0.28);
    g.strokeRect(x, y, w, h);
    g.globalAlpha = 0.95;
    g.lineWidth = Math.max(1.5, s * 0.07);
    g.strokeRect(x, y, w, h);
    if (o.move) {
      g.globalAlpha = 0.6;
      g.strokeStyle = pal.accent2;
      g.strokeRect(x + s * 0.15, y + s * 0.15, w - s * 0.3, h - s * 0.3);
    }
    g.globalCompositeOperation = 'source-over';
  }

  private drawThing(o: LevelObject, v: ViewState, wx: (x: number) => number, wy: (y: number) => number, s: number, pal: Palette, beat: number, pulse: number, used: Uint8Array): void {
    const g = this.g;
    switch (o.kind) {
      case 'spike': {
        const spr = this.spikeSpr!;
        const k = (o.scale * pulse * s) / this.spikeSprTile;
        const w = spr.width * k;
        const h = spr.height * k;
        const pad = this.spikeSprTile * 0.35 * k;
        const x = wx(o.x) - w / 2;
        g.globalAlpha = 1;
        if (o.dir === 1) g.drawImage(spr, x, wy(o.y) - h + pad, w, h);
        else {
          g.save();
          g.translate(wx(o.x), wy(o.y));
          g.scale(1, -1);
          g.drawImage(spr, -w / 2, -h + pad, w, h);
          g.restore();
        }
        break;
      }
      case 'saw': {
        const c = sawPosAt(o, beat);
        const x = wx(c.x);
        const y = wy(c.y);
        const r = o.r * s;
        this.drawGlow(pal.hazard, x, y, r * 2.2, 0.55 + 0.3 * this.beatEnv);
        g.save();
        g.translate(x, y);
        g.rotate(-v.realTime * 9);
        g.globalAlpha = 1;
        g.fillStyle = '#1a0010';
        g.strokeStyle = pal.hazard;
        g.lineWidth = Math.max(1.5, s * 0.07);
        g.beginPath();
        const teeth = 10;
        for (let i = 0; i <= teeth * 2; i++) {
          const a = (i / (teeth * 2)) * Math.PI * 2;
          const rr = i % 2 ? r * 0.78 : r;
          if (i === 0) g.moveTo(Math.cos(a) * rr, Math.sin(a) * rr);
          else g.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
        }
        g.closePath();
        g.globalCompositeOperation = 'source-over';
        g.fill();
        g.globalCompositeOperation = 'lighter';
        g.stroke();
        g.beginPath();
        g.arc(0, 0, r * 0.3, 0, Math.PI * 2);
        g.stroke();
        g.restore();
        break;
      }
      case 'pad': {
        if (used[o.id] && v.screen === 'play') {
          // spent pad glows dim
        }
        const x = wx(o.x);
        const y = wy(o.y);
        const col = o.pad === 'flip' ? COLORS.ringFlip : COLORS.pad;
        this.drawGlow(col, x, y, s * 1.1 * pulse, 0.8);
        g.globalAlpha = 1;
        g.fillStyle = col;
        g.beginPath();
        g.ellipse(x, y, s * 0.45, s * 0.2, 0, Math.PI, 0, o.dir === 1);
        g.fill();
        // chevrons
        g.strokeStyle = col;
        g.lineWidth = Math.max(1.5, s * 0.06);
        for (let k = 0; k < 2; k++) {
          const yy = y - o.dir * s * (0.45 + k * 0.3 + ((v.realTime * 1.5) % 0.3));
          g.globalAlpha = 0.7 - k * 0.3;
          g.beginPath();
          g.moveTo(x - s * 0.25, yy + o.dir * s * 0.15);
          g.lineTo(x, yy);
          g.lineTo(x + s * 0.25, yy + o.dir * s * 0.15);
          g.stroke();
        }
        break;
      }
      case 'ring': {
        const col = o.ring === 'jump' ? COLORS.ringJump : o.ring === 'flip' ? COLORS.ringFlip : o.ring === 'dash' ? COLORS.ringDash : COLORS.ringDrop;
        const x = wx(o.x);
        const y = wy(o.y);
        const isUsed = used[o.id] === 1;
        const r = s * 0.62 * (isUsed ? 1.4 : pulse);
        this.drawGlow(col, x, y, r * 2.4, isUsed ? 0.2 : 0.7);
        g.globalAlpha = isUsed ? 0.3 : 1;
        g.strokeStyle = col;
        g.lineWidth = Math.max(2, s * 0.12);
        g.beginPath();
        g.arc(x, y, r, 0, Math.PI * 2);
        g.stroke();
        g.lineWidth = Math.max(1, s * 0.05);
        g.beginPath();
        g.arc(x, y, r * 0.55, 0, Math.PI * 2);
        g.stroke();
        if (o.ring === 'dash') {
          g.beginPath();
          g.moveTo(x - r * 0.3, y - r * 0.3);
          g.lineTo(x + r * 0.15, y);
          g.lineTo(x - r * 0.3, y + r * 0.3);
          g.stroke();
        }
        // approach circle closes exactly on the cue beat
        const dtb = o.beat - beat;
        if (!isUsed && dtb > 0 && dtb < 2) {
          g.globalAlpha = Math.min(1, (2 - dtb) * 0.8);
          g.lineWidth = Math.max(1.5, s * 0.06);
          g.beginPath();
          g.arc(x, y, r * (1 + dtb * 1.6), 0, Math.PI * 2);
          g.stroke();
        }
        break;
      }
      case 'portal':
        this.drawPortal(o, v, wx, wy, s);
        break;
      case 'shard': {
        if (used[o.id]) break;
        const x = wx(o.x);
        const y = wy(o.y + Math.sin(v.realTime * 3 + o.index) * 0.12);
        this.drawGlow(COLORS.shard, x, y, s * 1.3 * pulse, 0.85);
        g.save();
        g.translate(x, y);
        g.rotate(v.realTime * 1.6);
        g.globalAlpha = 1;
        g.fillStyle = COLORS.shard;
        g.strokeStyle = '#ffffff';
        g.lineWidth = Math.max(1, s * 0.05);
        const r = s * 0.32;
        g.beginPath();
        g.moveTo(0, -r * 1.3);
        g.lineTo(r, 0);
        g.lineTo(0, r * 1.3);
        g.lineTo(-r, 0);
        g.closePath();
        g.fill();
        g.stroke();
        g.restore();
        break;
      }
      case 'pulse': {
        const st = pulseStateAt(o, beat);
        if (!st.active && st.warn <= 0) break;
        const x = wx(o.x);
        const y = wy(o.y + o.h);
        const w = o.w * s;
        const h = o.h * s;
        if (st.active) {
          g.globalAlpha = 0.35;
          g.fillStyle = pal.hazard;
          g.fillRect(x, y, w, h);
          g.globalAlpha = 0.95;
          g.fillStyle = '#ffffff';
          const core = Math.max(2, s * 0.12);
          for (let k = 0; k < 3; k++) g.fillRect(x, y + (h * (k + 0.5)) / 3 - core / 2, w, core);
        } else {
          g.globalAlpha = 0.15 + 0.45 * st.warn * (0.6 + 0.4 * Math.sin(v.realTime * 40));
          g.strokeStyle = pal.hazard;
          g.lineWidth = Math.max(1, s * 0.05);
          g.setLineDash([s * 0.3, s * 0.2]);
          g.strokeRect(x, y, w, h);
          g.setLineDash([]);
          g.globalAlpha = 0.08 + 0.12 * st.warn;
          g.fillStyle = pal.hazard;
          g.fillRect(x, y, w, h);
        }
        break;
      }
      case 'checkpoint': {
        if (!v.practice) break;
        const x = wx(o.x);
        g.globalAlpha = used[o.id] ? 0.5 : 0.25;
        g.fillStyle = COLORS.great;
        g.fillRect(x - 1, 0, 2, this.H);
        break;
      }
      default:
        break;
    }
  }

  private drawPortal(o: PortalObj, v: ViewState, wx: (x: number) => number, wy: (y: number) => number, s: number): void {
    const g = this.g;
    const eff = o.portal;
    let col = '#ffffff';
    let label = '';
    switch (eff.type) {
      case 'mode': col = COLORS.mode[eff.mode]; label = MODE_LABEL[eff.mode]; break;
      case 'gravity': col = COLORS.ringFlip; label = eff.gravity === 'reverse' ? '↑' : eff.gravity === 'normal' ? '↓' : '⇅'; break;
      case 'size': col = '#ff2bd6'; label = eff.mini ? 'MINI' : 'BIG'; break;
      case 'speed': col = '#ffffff'; label = eff.mult > 1 ? '>'.repeat(Math.min(4, Math.round((eff.mult - 1) / 0.2) + 1)) : '<'; break;
    }
    // portals span the playfield height for readability
    const cor = v.level.corridors.find((c) => o.x >= c.x0 && o.x < c.x1);
    const top = cor ? cor.ceilY : Math.max(o.y + o.h / 2, 6);
    const x = wx(o.x);
    const y0 = wy(top);
    const y1 = wy(0);
    const h = y1 - y0;
    const w = s * 0.7;
    g.globalAlpha = 0.18;
    g.fillStyle = col;
    g.fillRect(x - w / 2, y0, w, h);
    g.globalAlpha = 0.95;
    g.strokeStyle = col;
    g.lineWidth = Math.max(2, s * 0.1);
    g.beginPath();
    g.ellipse(x, (y0 + y1) / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
    g.stroke();
    // flowing dashes
    g.lineWidth = Math.max(1, s * 0.05);
    for (let k = 0; k < 6; k++) {
      const yy = y0 + (((v.realTime * 0.8 + k / 6) % 1) * h);
      g.globalAlpha = 0.6;
      g.beginPath();
      g.moveTo(x - w * 0.3, yy);
      g.lineTo(x + w * 0.3, yy);
      g.stroke();
    }
    this.drawGlow(col, x, (y0 + y1) / 2, Math.max(w * 3, s * 2), 0.5);
    if (label) {
      g.globalAlpha = 1;
      g.fillStyle = col;
      g.font = `900 ${Math.round(s * 0.55)}px system-ui, sans-serif`;
      g.textAlign = 'center';
      g.textBaseline = 'bottom';
      g.fillText(label, x, y0 - s * 0.15);
    }
  }

  private drawPlayer(v: ViewState, wx: (x: number) => number, wy: (y: number) => number, s: number, dt: number, frozen: boolean): void {
    const g = this.g;
    const p = v.player;
    const size = p.size;
    const cx = p.x;
    const cy = p.y + size / 2;
    // trail ring buffer (world coords)
    if (!frozen && p.alive) {
      this.trail[this.trailHead * 2] = cx;
      this.trail[this.trailHead * 2 + 1] = cy;
      this.trailHead = (this.trailHead + 1) % 24;
      this.trailN = Math.min(24, this.trailN + 1);
    }
    const od = v.overdrive;
    const core = od ? COLORS.overdrive : COLORS.mode[p.mode] ?? COLORS.playerCore;
    // ribbon trail
    if (this.trailN > 2) {
      g.globalCompositeOperation = 'lighter';
      g.lineCap = 'round';
      g.lineJoin = 'round';
      for (let pass = 0; pass < 2; pass++) {
        g.strokeStyle = pass ? '#ffffff' : core;
        g.lineWidth = pass ? Math.max(1, s * 0.08) : s * size * (p.mode === 'zig' || p.mode === 'jet' ? 0.45 : 0.3);
        g.globalAlpha = pass ? 0.5 : 0.35;
        g.beginPath();
        for (let k = 0; k < this.trailN; k++) {
          const idx = (this.trailHead - 1 - k + 24) % 24;
          const x = wx(this.trail[idx * 2]);
          const y = wy(this.trail[idx * 2 + 1]);
          if (k === 0) g.moveTo(x, y);
          else g.lineTo(x, y);
        }
        g.stroke();
      }
      g.globalCompositeOperation = 'source-over';
    }
    if (!p.alive) return;
    // squash/stretch recovery (easeOutBack-ish spring)
    if (!frozen) {
      const k = 1 - Math.exp(-dt / 0.06);
      this.sx += (1 - this.sx) * k;
      this.sy += (1 - this.sy) * k;
      // rotation
      if (p.mode === 'runner') {
        if (!p.grounded) {
          this.rotTarget = null;
          this.rot += p.gravity * -Math.PI * dt * (v.level.song.bpm / 60) * 0.5 * 2;
        } else if (this.rotTarget !== null) {
          this.rot += (this.rotTarget - this.rot) * Math.min(1, dt / 0.06);
        }
      } else if (p.mode === 'flip') {
        this.rot += -p.gravity * dt * 8;
      } else if (p.mode === 'jet') {
        const target = -Math.atan2(p.vy, 4 * v.speed) * 0.8;
        this.rot += (target - this.rot) * Math.min(1, dt * 18);
      } else if (p.mode === 'zig') {
        this.rot = p.holding === (p.gravity === 1) ? -Math.PI / 4 : Math.PI / 4;
        if (p.grounded) this.rot = 0;
      } else {
        this.rot += (-p.vy * 0.03 - this.rot) * Math.min(1, dt * 10);
      }
    }
    const x = wx(cx);
    const y = wy(cy);
    const half = (size * s) / 2;
    this.drawGlow(core, x, y, half * (od ? 5 : 3.6) * (1 + 0.1 * this.beatEnv), od ? 0.9 : 0.6);
    g.save();
    g.translate(x, y);
    g.rotate(this.rot);
    g.scale(this.sx, this.sy * (p.gravity === -1 && p.mode !== 'runner' ? -1 : 1));
    g.globalAlpha = 1;
    g.lineJoin = 'round';
    const lw = Math.max(2, s * 0.09);
    g.lineWidth = lw;
    g.strokeStyle = '#ffffff';
    g.fillStyle = '#10051f';
    switch (p.mode) {
      case 'runner': {
        roundRect(g, -half, -half, half * 2, half * 2, half * 0.22);
        g.fill();
        g.strokeStyle = core;
        g.stroke();
        g.fillStyle = core;
        roundRect(g, -half * 0.45, -half * 0.45, half * 0.9, half * 0.9, half * 0.12);
        g.fill();
        g.fillStyle = '#ffffff';
        g.fillRect(-half * 0.15, -half * 0.15, half * 0.3, half * 0.3);
        break;
      }
      case 'jet': {
        g.beginPath();
        g.moveTo(half * 1.25, 0);
        g.lineTo(-half * 0.9, -half * 0.8);
        g.lineTo(-half * 0.5, 0);
        g.lineTo(-half * 0.9, half * 0.8);
        g.closePath();
        g.fill();
        g.strokeStyle = core;
        g.stroke();
        if (p.holding) this.drawGlow(COLORS.ringDrop, -half * 0.9, 0, half * 1.4, 0.9);
        break;
      }
      case 'flip': {
        g.beginPath();
        g.arc(0, 0, half, 0, Math.PI * 2);
        g.fill();
        g.strokeStyle = core;
        g.stroke();
        g.beginPath();
        g.moveTo(-half, 0);
        g.lineTo(half, 0);
        g.moveTo(0, -half);
        g.lineTo(0, half);
        g.stroke();
        break;
      }
      case 'zig': {
        g.beginPath();
        g.moveTo(half * 1.2, 0);
        g.lineTo(-half * 0.8, -half * 0.75);
        g.lineTo(-half * 0.8, half * 0.75);
        g.closePath();
        g.fill();
        g.strokeStyle = core;
        g.stroke();
        break;
      }
      case 'hop': {
        g.beginPath();
        g.ellipse(0, half * 0.15, half * 1.1, half * 0.45, 0, 0, Math.PI * 2);
        g.fill();
        g.strokeStyle = core;
        g.stroke();
        g.beginPath();
        g.arc(0, -half * 0.05, half * 0.5, Math.PI, 0);
        g.stroke();
        break;
      }
    }
    g.restore();
    if (p.dashing) {
      g.globalCompositeOperation = 'lighter';
      for (let k = 1; k < 5; k++) this.drawGlow(COLORS.ringDash, x - k * s * 0.5, y, half * 1.5, 0.3);
      g.globalCompositeOperation = 'source-over';
    }
  }

  private drawParticles(wx: (x: number) => number, wy: (y: number) => number, s: number): void {
    const g = this.g;
    const P = this.parts;
    g.globalCompositeOperation = 'lighter';
    for (let i = 0; i < P.n; i++) {
      const a = P.life[i] / P.max[i];
      const x = wx(P.x[i]);
      const y = wy(P.y[i]);
      const r = P.size[i] * s;
      const col = PCOL[P.color[i]];
      g.globalAlpha = a;
      switch (P.shape[i]) {
        case PShape.Dot:
          g.drawImage(this.glow(col), x - r * 2, y - r * 2, r * 4, r * 4);
          break;
        case PShape.Square:
          g.fillStyle = col;
          g.save();
          g.translate(x, y);
          g.rotate(P.rot[i]);
          g.fillRect(-r, -r, r * 2, r * 2);
          g.restore();
          break;
        case PShape.Line: {
          g.strokeStyle = col;
          g.lineWidth = Math.max(1, r * 0.6);
          g.beginPath();
          g.moveTo(x, y);
          g.lineTo(x - P.vx[i] * s * 0.03, y + P.vy[i] * s * 0.03);
          g.stroke();
          break;
        }
        default:
          break;
      }
    }
    g.globalCompositeOperation = 'source-over';
    g.globalAlpha = 1;
  }

  private drawPopups(v: ViewState, wx: (x: number) => number, wy: (y: number) => number, s: number, dt: number): void {
    const g = this.g;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    if (this.judge) {
      const j = this.judge;
      j.age += dt;
      const life = 0.5;
      if (j.age > life) this.judge = null;
      else {
        const k = j.age / life;
        const pop = k < 0.12 ? 0.7 + (k / 0.12) * 0.45 : 1.15 - Math.min(0.15, (k - 0.12));
        const p = v.player;
        const above = p.gravity === 1 ? 2.6 : -1.6;
        const x = wx(p.x - 1.2);
        const y = wy(p.y + p.size / 2 + above + k * 0.4);
        const size = 0.62 * s * pop;
        g.font = `italic 900 ${Math.round(size)}px system-ui, sans-serif`;
        g.globalAlpha = (k < 0.7 ? 1 : 1 - (k - 0.7) / 0.3) * 0.5;
        g.fillStyle = '#000000';
        g.fillText(j.text, x + size * 0.06, y + size * 0.06);
        g.globalAlpha = k < 0.7 ? 1 : 1 - (k - 0.7) / 0.3;
        g.fillStyle = j.color;
        g.fillText(j.text, x, y);
        if (j.sub) {
          g.font = `800 ${Math.round(size * 0.45)}px system-ui, sans-serif`;
          g.fillText(j.sub, x, y + size * 0.7);
        }
      }
    }
    let stack = 0;
    for (let i = this.popups.length - 1; i >= 0; i--) {
      const p = this.popups[i];
      p.age += dt;
      if (p.age >= p.life) {
        this.popups.splice(i, 1);
        continue;
      }
      const k = p.age / p.life;
      const pop = k < 0.15 ? 0.6 + (k / 0.15) * 0.55 : 1.15 - Math.min(0.15, (k - 0.15) * 0.5);
      const a = k < 0.7 ? 1 : 1 - (k - 0.7) / 0.3;
      let x: number;
      let y: number;
      let size: number;
      if (p.world) {
        x = wx(p.x);
        y = wy(p.y + k * 0.8);
        size = p.size * s * pop;
      } else {
        size = p.size * Math.min(this.W, this.H * 1.6) * pop;
        x = p.x * this.W;
        y = p.y * this.H + stack * size * 1.15;
        stack++;
      }
      g.font = `900 ${Math.round(size)}px system-ui, sans-serif`;
      g.globalAlpha = a * 0.5;
      g.fillStyle = '#000000';
      g.fillText(p.text, x + size * 0.06, y + size * 0.06);
      g.globalAlpha = a;
      g.fillStyle = p.color;
      g.fillText(p.text, x, y);
    }
    // section / overdrive banner
    if (this.banner) {
      const b = this.banner;
      b.age += dt;
      const life = 1.1;
      if (b.age > life) this.banner = null;
      else {
        const k = b.age / life;
        const size = Math.min(this.W * 0.16, this.H * 0.22);
        const x = this.W * (0.5 + (k - 0.5) * 0.15);
        g.font = `italic 900 ${Math.round(size)}px system-ui, sans-serif`;
        g.globalCompositeOperation = 'lighter';
        g.globalAlpha = Math.sin(Math.PI * k) * 0.55;
        g.fillStyle = b.color;
        g.fillText(b.text, x, this.H * 0.42);
        g.globalCompositeOperation = 'source-over';
      }
    }
    g.globalAlpha = 1;
    void v;
  }

  private drawOverlay(v: ViewState, dt: number): void {
    const g = this.g;
    const W = this.W;
    const H = this.H;
    // overdrive frame
    if (v.overdrive || v.hypeLevel >= 3) {
      const a = (v.overdrive ? 0.5 : 0.2) * (0.6 + 0.4 * this.beatEnv);
      g.globalCompositeOperation = 'lighter';
      const t = Math.max(4, H * 0.012);
      g.globalAlpha = a;
      g.fillStyle = v.overdrive ? COLORS.overdrive : this.palette.accent2;
      g.fillRect(0, 0, W, t);
      g.fillRect(0, H - t, W, t);
      g.globalCompositeOperation = 'source-over';
    }
    // vignette
    if (!this.vignette) {
      const c = makeCanvas(256, 256);
      const vg = c.getContext('2d')!;
      const grad = vg.createRadialGradient(128, 128, 60, 128, 128, 182);
      grad.addColorStop(0, 'rgba(0,0,0,0)');
      grad.addColorStop(1, 'rgba(0,0,0,0.55)');
      vg.fillStyle = grad;
      vg.fillRect(0, 0, 256, 256);
      this.vignette = c;
    }
    g.globalAlpha = 1;
    g.drawImage(this.vignette, 0, 0, W, H);
    // death: desaturating dark veil
    if (v.sinceDeath !== null) {
      g.globalAlpha = Math.min(0.45, v.sinceDeath * 1.5);
      g.fillStyle = '#05000c';
      g.fillRect(0, 0, W, H);
    }
    if (this.flash > 0.01) {
      g.globalCompositeOperation = 'lighter';
      g.globalAlpha = this.flash * 0.6;
      g.fillStyle = this.flashColor;
      g.fillRect(0, 0, W, H);
      g.globalCompositeOperation = 'source-over';
    }
    g.globalAlpha = 1;
    void dt;
  }
}

// ---------------------------------------------------------------- utilities

function isInPit(L: Level, x: number): boolean {
  for (const o of L.objects) if (o.kind === 'pit' && x > o.x && x < o.x + o.w) return true;
  return false;
}

function roundRect(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  g.beginPath();
  g.moveTo(x + r, y);
  g.lineTo(x + w - r, y);
  g.quadraticCurveTo(x + w, y, x + w, y + r);
  g.lineTo(x + w, y + h - r);
  g.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  g.lineTo(x + r, y + h);
  g.quadraticCurveTo(x, y + h, x, y + h - r);
  g.lineTo(x, y + r);
  g.quadraticCurveTo(x, y, x + r, y);
  g.closePath();
}

function noise1(t: number): number {
  // cheap smooth value noise in [-1, 1]
  const i = Math.floor(t);
  const f = t - i;
  const h = (n: number) => {
    const s = Math.sin(n * 127.1) * 43758.5453;
    return (s - Math.floor(s)) * 2 - 1;
  };
  const u = f * f * (3 - 2 * f);
  return h(i) * (1 - u) + h(i + 1) * u;
}

function easeInOut(t: number): number {
  return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
}

function lerpPalette(a: Palette, b: Palette, t: number): Palette {
  if (t >= 1) return b;
  if (t <= 0) return a;
  const m = (x: string, y: string) => (x.startsWith('#') && y.startsWith('#') ? mixHex(x, y, t) : t < 0.5 ? x : y);
  return {
    skyTop: m(a.skyTop, b.skyTop), skyBottom: m(a.skyBottom, b.skyBottom), horizon: t < 0.5 ? a.horizon : b.horizon,
    accent: t < 0.5 ? a.accent : b.accent, accent2: t < 0.5 ? a.accent2 : b.accent2, ground: m(a.ground, b.ground), hazard: b.hazard,
  };
}

function buildSkyline(w: number, h: number, windows: boolean): HTMLCanvasElement {
  const c = makeCanvas(w, h);
  const g = c.getContext('2d')!;
  let seed = 99;
  const r = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  // two rows: far (lighter) and near (darker)
  for (let row = 0; row < 2; row++) {
    let x = 0;
    while (x < w) {
      const bw = (0.03 + r() * 0.06) * w * (row ? 1.2 : 0.8);
      const bh = (0.25 + r() * 0.6) * h * (row ? 0.8 : 1);
      g.fillStyle = row ? '#06020f' : '#120826';
      g.fillRect(x, h - bh, bw, bh);
      if (row === 0 && r() < 0.3) {
        // antenna
        g.fillRect(x + bw * 0.5, h - bh - h * 0.08, 2, h * 0.08);
      }
      if (windows) {
        const cols = ['#ff2bd6', '#19f6ff', '#ffe600', '#8a5cff'];
        for (let wy = h - bh + 6; wy < h - 6; wy += 9) {
          for (let wx = x + 4; wx < x + bw - 4; wx += 7) {
            if (r() < (row ? 0.08 : 0.18)) {
              g.globalAlpha = row ? 0.5 : 0.35;
              g.fillStyle = cols[(r() * cols.length) | 0];
              g.fillRect(wx, wy, 3, 4);
              g.globalAlpha = 1;
            }
          }
        }
      }
      x += bw + r() * 6;
    }
  }
  // neon rooftop edge
  return c;
}

export { rgba };
