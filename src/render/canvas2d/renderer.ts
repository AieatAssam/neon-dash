/**
 * Canvas 2D renderer: the low tier and the fallback when WebGL2 is missing
 * or lost. Rules for weak hardware: no shadowBlur in the frame loop (glow is
 * pre-rendered sprites + 'lighter' blending), cached sprites per theme and
 * palette (sky strip, sun, skyline layers, spikes), pooled typed-array
 * particles, procedural ambient weather (no state), capped DPR, cached
 * colour strings, no judgement text (the DOM HUD shows it).
 */
import { ghostSplit } from '../ghost';
import type { SimEvent } from '../../sim/events';
import { beatBlockStateAt, boltPosAt, corridorAtX, crusherStateAt, pulseStateAt, motionOffset, type LevelObject, type PlayMode, type PortalObj } from '../../sim/level';
import { BossTracker, type BossPose } from '../boss';
import { xAtBeat } from '../../sim/timeline';
import { COLORS, deathId, hslHex, mixHex, skinId, themeFor, trailId, type Palette, type SkinId, type Theme, type TrailId } from '../palette';
import type { Quality, Renderer, RenderStats, ViewState } from '../types';
import { Particles, PShape } from './particles';
import { BANNER_PRI, BannerQueue, bannerFade, bannerY } from '../banner';
import { glowSprite, makeCanvas, skylineSprite, spikeSprite, sunSprite } from './sprites';

// particle colour table (index -> colour); slots 13.. are live theme/player colours
const PCOL: string[] = [
  '#ffffff', COLORS.playerCore, COLORS.perfect, COLORS.great, COLORS.ok, COLORS.miss, COLORS.shard,
  COLORS.pad, '#ff2bd6', '#8a5cff', '#00ffc8', '#ff9a1a', '#ff2b2b',
  '#19f6ff', '#ff2bd6', '#ff2350', '#19f6ff',
];
const C_WHITE = 0, C_PERFECT = 2, C_GREAT = 3, C_OK = 4, C_MISS = 5, C_PAD = 7, C_PINK = 8, C_TEAL = 10, C_ORANGE = 11;
const C_PLAYER = 13, C_ACCENT2 = 14, C_HAZARD = 15, C_SHARD = 16;

interface Popup { text: string; color: string; x: number; y: number; age: number; life: number; size: number; world: boolean }

/** The race ghost's own colour (never used for gameplay). */
const GHOST_COLOR = '#b48cff';

const MODE_LABEL: Record<PlayMode, string> = { runner: 'RUN', jet: 'JET', flip: 'FLIP', zig: 'ZIG', hop: 'HOP' };
const GRADE_COLORS: Record<string, string> = { perfect: COLORS.perfect, great: COLORS.great, ok: COLORS.ok, miss: COLORS.miss, off: COLORS.off };
const RAINBOW = ['#ff2b6b', '#ff9a1a', '#ffe600', '#7dff3a', '#19f6ff', '#8a5cff'];
/** PERFECT streak tier colours (ON BEAT, IN THE POCKET, LOCKED IN, PURE SIGNAL). */
const STREAK_COLORS = ['#ffe600', '#ff9a1a', '#ff2bd6', '#ffffff'];
const GHOSTS = 6;
const TRAIL = 24;

export class Canvas2DRenderer implements Renderer {
  readonly kind = 'canvas2d';
  private canvas!: HTMLCanvasElement;
  private g!: CanvasRenderingContext2D;
  private W = 1;
  private H = 1;
  private dpr = 1;
  private quality: Quality = 'med';
  private parts = new Particles(400);
  private glows = new Map<string, HTMLCanvasElement>();
  private spikeSpr: HTMLCanvasElement | null = null;
  private spikeKey = '';
  private spikeTile = 1;
  private skyCan: HTMLCanvasElement = makeCanvas(1, 128);
  private skyKey = '';
  private sunSpr: HTMLCanvasElement | null = null;
  private sunKey = '';
  private skyFar: HTMLCanvasElement | null = null;
  private skyNear: HTMLCanvasElement | null = null;
  private skylineKey = '';
  private vignette: HTMLCanvasElement | null = null;
  private popups: Popup[] = [];
  /** One screen banner at a time (merged / queued, src/render/banner.ts). */
  private banners = new BannerQueue<string>();
  private playerFromTop = 0.5;
  /** The banner drawn last frame (text, centre y and text height in CSS px; read by tests). */
  lastBanner: { text: string; y: number; h: number; playerY: number } | null = null;
  private ceilFromTop: number | null = null;
  // feel state
  private trauma = 0;
  private flash = 0;
  private flashColor = '#ffffff';
  private zoomPunch = 0;
  private hitstop = 0;
  private beatEnv = 0;
  private barEnv = 0;
  private speedLines = 0;
  /** Post-FX scale from ViewState.settings.fxIntensity. */
  private fxK = 0.8;
  private lineFlash = 0;
  private sx = 1;
  private sy = 1;
  private svx = 0;
  private svy = 0;
  private rot = 0;
  private rotTarget: number | null = null;
  /** Beat-flourish spin: extra rotation that eases from a full turn to 0. */
  private spin = 0;
  private spinT = 1;
  private boss = new BossTracker();
  private alpha = 1;
  private trail = new Float32Array(2 * TRAIL);
  private trailN = 0;
  private trailHead = 0;
  private ghosts = new Float32Array(GHOSTS * 3);
  private ghostN = 0;
  private ghostHead = 0;
  private ghostAcc = 0;
  private serial = -1;
  private theme: Theme = themeFor('');
  private themeLevel = '';
  private palette: Palette = { ...this.theme.sections.intro };
  private palFrom: Palette = this.theme.sections.intro;
  private palTo: Palette = this.theme.sections.intro;
  private palT = 1;
  private noiseT = 0;
  private judgedCues = new Map<number, { grade: string; age: number }>();
  private lastFlashT = -1;
  private spawnT = 1;
  private emitAcc = 0;
  private skin: SkinId = 'core';
  private trailKind: TrailId = 'ribbon';
  private playerCol = '#19f6ff';
  private hueKey = -999;
  private hueCol = '#19f6ff';
  private st: RenderStats = { kind: 'canvas2d', quality: 'low', drawCalls: 0, instances: 0, particles: 0, jsMs: 0, jsMsAvg: 0, resScale: 1, bloomLevels: 0, particleBudget: 0, refreshHz: 60, frameMs: 16.7 };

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
    this.parts = new Particles(q === 'low' ? 450 : 1400);
    this.st.quality = q;
    this.st.particleBudget = this.parts.cap;
  }

  resize(cssW: number, cssH: number, dpr: number): void {
    const cap = this.quality === 'low' ? 1 : this.quality === 'med' ? 1.5 : 2;
    this.dpr = Math.min(dpr, cap);
    this.W = Math.max(1, Math.round(cssW * this.dpr));
    this.H = Math.max(1, Math.round(cssH * this.dpr));
    this.canvas.width = this.W;
    this.canvas.height = this.H;
    this.skylineKey = '';
    this.sunKey = '';
    this.vignette = null;
    this.spikeSpr = null;
  }

  dispose(): void {
    this.glows.clear();
  }

  stats(): RenderStats {
    return this.st;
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

  render(v: ViewState, alpha: number, events: readonly SimEvent[]): void {
    const t0 = performance.now();
    this.alpha = alpha;
    const g = this.g;
    const dt = Math.min(0.05, v.dt);
    if (v.level.id !== this.themeLevel) {
      this.themeLevel = v.level.id;
      this.theme = themeFor(v.level.id, v.level.song.id);
      this.palFrom = this.palTo = this.theme.sections[v.section.kind];
      this.palette = { ...this.palTo };
      this.skylineKey = '';
      this.sunKey = '';
      PCOL[C_SHARD] = this.theme.shard;
    }
    if (v.runSerial !== this.serial) this.resetRun(v);
    this.updateCosmetics(v);
    const scale = this.H / v.camera.viewH;
    const tile = Math.round(scale);
    const hz = this.palette.hazard;
    if (!this.spikeSpr || this.spikeTile !== tile || this.spikeKey !== hz) {
      this.spikeSpr = spikeSprite(hz.startsWith('#') ? hz : '#ff2350', Math.max(4, tile));
      this.spikeTile = Math.max(4, tile);
      this.spikeKey = hz;
    }

    // one knob for post FX (Settings 'Effects intensity'): flashes, zoom punch, speed lines
    this.fxK = Math.max(0, Math.min(1, v.settings.fxIntensity ?? 0.8));
    this.boss.events(v, events);
    this.handleEvents(v, events);

    // envelopes (beat attack is instant, release by time constant)
    const frozen = this.hitstop > 0;
    if (this.hitstop > 0) this.hitstop--;
    this.beatEnv *= Math.exp(-dt / 0.15);
    this.barEnv *= Math.exp(-dt / 0.3);
    this.trauma = Math.max(0, this.trauma - 1.3 * dt);
    this.flash = Math.max(0, this.flash - dt * 6);
    this.zoomPunch *= Math.exp(-dt / 0.12);
    this.speedLines = Math.max(0, this.speedLines - dt * 1.6);
    this.lineFlash *= Math.exp(-dt / 0.08);
    this.palT = Math.min(1, this.palT + dt / 0.45);
    this.palette = lerpPalette(this.palFrom, this.palTo, easeInOut(this.palT));
    PCOL[C_ACCENT2] = this.palette.accent2.startsWith('#') ? this.palette.accent2 : this.palTo.accent2;
    PCOL[C_HAZARD] = this.palTo.hazard;
    if (!frozen) {
      this.parts.update(dt);
      this.emitContinuous(v, dt);
    }
    this.noiseT += dt;

    // camera + shake
    const shakeAmt = v.settings.shake * this.trauma * this.trauma;
    const maxOff = 0.035 * this.H;
    const shx = shakeAmt * maxOff * noise1(this.noiseT * 31);
    const shy = shakeAmt * maxOff * noise1(this.noiseT * 29 + 17);
    const zoom = 1 + (this.zoomPunch + 0.012 * this.beatEnv * (v.settings.reducedFlash ? 0.3 : 1)) * this.fxK;
    const cam = v.camera;
    const s = scale * zoom;
    const W = this.W;
    const H = this.H;
    const wx = (x: number) => (x - cam.x) * s + W / 2 + shx;
    const wy = (y: number) => H / 2 - (y - cam.y) * s + shy;
    this.playerFromTop = wy(v.player.y + v.player.size / 2) / H;
    // banners belong to the run: none behind the results or the menu
    if (v.screen === 'complete' || v.screen === 'menu') this.banners.clear();
    const corAhead = corridorAtX(v.level, v.player.x + 4);
    this.ceilFromTop = corAhead ? wy(corAhead.ceilY) : null;

    g.globalAlpha = 1;
    g.globalCompositeOperation = 'source-over';
    this.drawBackground(v, cam.x, wy(0), s);
    this.drawGround(v, wx, wy, s, cam);
    const bp = this.boss.pose(v);
    if (bp) this.drawBoss(v, bp, wx, wy, s);
    this.drawObjects(v, wx, wy, s, cam);
    this.drawGuide(v, wx, wy, s);
    this.drawPlayer(v, wx, wy, s, dt, frozen);
    this.drawParticles(wx, wy, s);
    this.drawPopups(wx, wy, s, dt);
    this.drawOverlay(v);
    const js = performance.now() - t0;
    this.st.jsMs = js;
    this.st.jsMsAvg += (js - this.st.jsMsAvg) * 0.05;
    this.st.particles = this.parts.n;
    this.st.frameMs += (v.dt * 1000 - this.st.frameMs) * 0.08;
  }

  private resetRun(v: ViewState): void {
    const first = this.serial < 0;
    this.serial = v.runSerial;
    this.parts.clear();
    this.trailN = 0;
    this.ghostN = 0;
    this.popups.length = 0;
    this.banners.clear();
    this.judgedCues.clear();
    this.rot = 0;
    this.rotTarget = null;
    this.sx = this.sy = 1;
    this.svx = this.svy = 0;
    this.trauma = 0;
    this.hitstop = 0;
    const p = this.theme.sections[v.section.kind];
    this.palFrom = this.palTo = p;
    this.palT = 1;
    if (!first) {
      // respawn: sparks implode into the player, the floor line pulses
      this.spawnT = 0;
      const cx = v.player.x;
      const cy = v.player.y + v.player.size / 2;
      for (let i = 0; i < 18; i++) {
        const a = (i / 18) * Math.PI * 2;
        this.parts.spawn(cx + Math.cos(a) * 2.6, cy + Math.sin(a) * 2.6, -Math.cos(a) * 9, -Math.sin(a) * 9, 0.28, 0.08, C_PLAYER, PShape.Line, 0, 0);
      }
      this.lineFlash = 1;
    }
  }

  private updateCosmetics(v: ViewState): void {
    const c = v.cosmetics;
    this.skin = skinId(c?.skin);
    this.trailKind = trailId(c?.trail);
    if (v.overdrive) this.playerCol = COLORS.overdrive;
    else if (this.skin === 'prism') this.playerCol = RAINBOW[Math.floor(v.realTime * 3) % RAINBOW.length];
    else if (c && c.hue >= 0) {
      if (c.hue !== this.hueKey) {
        this.hueKey = c.hue;
        this.hueCol = hslHex(c.hue, 1, 0.6);
      }
      this.playerCol = this.hueCol;
    } else this.playerCol = COLORS.mode[v.player.mode] ?? COLORS.playerCore;
    PCOL[C_PLAYER] = this.playerCol;
  }

  // ------------------------------------------------------------------ events

  private handleEvents(v: ViewState, events: readonly SimEvent[]): void {
    const p = v.player;
    const P = this.parts;
    const reduced = v.settings.reducedFlash || !!v.reducedMotion;
    const R = Math.random;
    for (const e of events) {
      switch (e.type) {
        case 'beat':
          this.beatEnv = 1;
          if (e.inBar === 0) this.barEnv = 1;
          break;
        case 'section':
          this.palFrom = this.palette;
          this.palTo = this.theme.sections[e.kind];
          this.palT = 0;
          if (e.index > 0) {
            this.banners.push(e.name, this.palTo.accent2, BANNER_PRI.section, 1.1, 1, e.t);
            this.speedLines = e.kind === 'drop' ? 1 : 0.5;
            if (e.kind === 'drop') {
              this.addFlash(v, 0.3, this.palTo.accent2);
              this.zoomPunch = reduced ? 0 : 0.05;
              for (let i = 0; i < 24; i++) {
                const side = i & 1 ? 1 : -1;
                const a = Math.PI / 2 - side * (0.3 + R() * 0.6);
                const sp = 8 + R() * 12;
                P.spawn(v.camera.x + side * v.camera.viewW * 0.5, v.camera.y - v.camera.viewH * 0.3, Math.cos(a) * sp, Math.sin(a) * sp, 1.3, 0.12, i % 3 ? C_ACCENT2 : C_WHITE, PShape.Square, 6, 1.2, 14);
              }
            }
          }
          break;
        case 'jump': {
          this.sx = 0.76; this.sy = 1.28; this.svx = this.svy = 0;
          const fy = p.gravity === 1 ? e.y : e.y + p.size;
          for (let i = 0; i < 5; i++) P.spawn(e.x - 0.2, fy, -1 - R() * 3, R() * 2 * p.gravity, 0.3, 0.12, C_PLAYER, PShape.Dot, 0, 3);
          break;
        }
        case 'land': {
          const k = Math.min(1, e.impact / 12);
          this.sx = 1 + 0.32 * k; this.sy = 1 - 0.3 * k; this.svx = this.svy = 0;
          this.trauma = Math.min(1, this.trauma + 0.1 * k);
          this.lineFlash = Math.max(this.lineFlash, 0.5 * k);
          const fy = p.gravity === 1 ? e.y : e.y + p.size;
          for (let i = 0; i < 7; i++) P.spawn(e.x + (R() - 0.5) * 0.6, fy, (R() - 0.5) * 6, R() * 3 * p.gravity, 0.32, 0.1, i % 2 ? C_WHITE : C_PLAYER, PShape.Dot, 12 * p.gravity, 2);
          this.rotTarget = Math.round(this.rot / (Math.PI / 2)) * (Math.PI / 2);
          break;
        }
        case 'flip':
          this.sx = 1.25; this.sy = 0.8;
          for (let i = 0; i < 10; i++) P.spawn(e.x, e.y + 0.5, (R() - 0.5) * 5, (R() - 0.5) * 8, 0.35, 0.1, C_TEAL, PShape.Dot, 0, 2);
          break;
        case 'judge': {
          if (e.cueId >= 0) this.judgedCues.set(e.cueId, { grade: e.grade, age: 0 });
          const cx = p.x;
          const cy = p.y + p.size / 2;
          if (e.grade === 'perfect') {
            P.spawn(cx, cy, 0, 0, 0.35, 0.4, C_PERFECT, PShape.Ring, 0, 0, 9);
            for (let i = 0; i < 14; i++) {
              const a = (i / 14) * Math.PI * 2;
              P.spawn(cx, cy, Math.cos(a) * 9, Math.sin(a) * 9, 0.35, 0.13, i % 2 ? C_WHITE : C_PERFECT, PShape.Line, 0, 5);
            }
            this.zoomPunch = Math.max(this.zoomPunch, reduced ? 0 : 0.02);
            this.trauma = Math.min(1, this.trauma + 0.05);
          } else if (e.grade === 'great') {
            P.spawn(cx, cy, 0, 0, 0.3, 0.35, C_GREAT, PShape.Ring, 0, 0, 7);
            for (let i = 0; i < 6; i++) P.spawn(cx, cy, (R() - 0.5) * 8, (R() - 0.5) * 8, 0.3, 0.1, C_GREAT, PShape.Dot, 0, 4);
          } else if (e.grade === 'ok') {
            for (let i = 0; i < 4; i++) P.spawn(cx, cy, (R() - 0.5) * 5, (R() - 0.5) * 5, 0.3, 0.1, C_OK, PShape.Dot, 0, 4);
          } else if (e.grade === 'miss') {
            for (let i = 0; i < 6; i++) P.spawn(cx, cy, (R() - 0.5) * 7, (R() - 0.5) * 7, 0.4, 0.1, C_MISS, PShape.Square, 8, 3, 8);
          }
          break;
        }
        case 'combo':
          this.banners.push(`${e.combo} COMBO`, COLORS.perfect, BANNER_PRI.combo, 0.9, 0.8, e.t);
          this.trauma = Math.min(1, this.trauma + 0.35);
          this.hitstop = 2;
          P.spawn(p.x, p.y + 0.5, 0, 0, 0.5, 0.5, C_PERFECT, PShape.Ring, 0, 0, 12);
          for (let i = 0; i < 26; i++) {
            const a = R() * Math.PI * 2;
            const sp = 6 + R() * 10;
            P.spawn(p.x, p.y + 0.5, Math.cos(a) * sp, Math.sin(a) * sp, 0.6, 0.16, i % 2 ? C_PERFECT : C_PINK, PShape.Line, 0, 2.5);
          }
          break;
        case 'multiplier':
          if (e.multiplier > 1) this.popups.push({ text: `x${e.multiplier}`, color: COLORS.perfect, x: p.x - 1.6, y: p.y + (p.gravity === 1 ? 2.2 : -1.2), age: 0, life: 0.8, size: 0.9, world: true });
          break;
        case 'overdrive':
          if (e.on) {
            this.banners.push('OVERDRIVE', COLORS.overdrive, BANNER_PRI.overdrive, 1.1, 1, e.t);
            this.addFlash(v, 0.4, COLORS.overdrive);
            this.speedLines = 1;
            P.spawn(p.x, p.y + 0.5, 0, 0, 0.7, 0.6, C_PERFECT, PShape.Ring, 0, 0, 18);
            for (let i = 0; i < 50; i++) {
              const a = R() * Math.PI * 2;
              const sp = 4 + R() * 14;
              P.spawn(p.x, p.y + 0.5, Math.cos(a) * sp, Math.sin(a) * sp, 0.9, 0.18, i % 3 ? C_PERFECT : C_WHITE, PShape.Line, 0, 1.5);
            }
          }
          break;
        case 'collect':
          P.spawn(e.x, e.y, 0, 0, 0.45, 0.4, C_SHARD, PShape.Ring, 0, 0, 6);
          for (let i = 0; i < 20; i++) {
            const a = (i / 20) * Math.PI * 2;
            P.spawn(e.x, e.y, Math.cos(a) * 6, Math.sin(a) * 6, 0.5, 0.14, C_SHARD, PShape.Square, 0, 3, 8);
          }
          this.popups.push({ text: 'SHARD', color: this.theme.shard, x: e.x, y: e.y + 1.4, age: 0, life: 0.9, size: 0.7, world: true });
          this.trauma = Math.min(1, this.trauma + 0.15);
          break;
        case 'pad':
          for (let i = 0; i < 12; i++) P.spawn(e.x + (R() - 0.5), e.y, (R() - 0.5) * 2, p.gravity * (6 + R() * 8), 0.4, 0.1, e.pad === 'flip' ? C_TEAL : C_PAD, PShape.Line, 0, 2);
          this.sx = 0.7; this.sy = 1.35; this.svx = this.svy = 0;
          break;
        case 'ring': {
          const ci = e.ring === 'jump' ? C_PAD : e.ring === 'flip' ? C_TEAL : e.ring === 'dash' ? C_SHARD : C_ORANGE;
          P.spawn(e.x, e.y, 0, 0, 0.35, 0.5, ci, PShape.Ring, 0, 0, 7);
          for (let i = 0; i < 14; i++) {
            const a = (i / 14) * Math.PI * 2;
            P.spawn(e.x + Math.cos(a) * 0.8, e.y + Math.sin(a) * 0.8, Math.cos(a) * 5, Math.sin(a) * 5, 0.35, 0.12, ci, PShape.Dot, 0, 3);
          }
          break;
        }
        case 'portal':
          this.speedLines = Math.max(this.speedLines, 0.6);
          for (let i = 0; i < 12; i++) P.spawn(e.x, R() * 6, 4 + R() * 6, (R() - 0.5) * 2, 0.45, 0.1, C_WHITE, PShape.Line, 0, 2);
          break;
        case 'mode':
          this.banners.push(MODE_LABEL[e.mode], COLORS.mode[e.mode], BANNER_PRI.mode, 0.8, 0.8, e.t);
          this.addFlash(v, 0.18, COLORS.mode[e.mode]);
          P.spawn(p.x, p.y + 0.5, 0, 0, 0.45, 0.5, C_PLAYER, PShape.Ring, 0, 0, 8);
          this.rotTarget = 0;
          this.rot = 0;
          break;
        case 'speed':
          this.banners.push(`${e.mult.toFixed(1)}x SPEED`, '#ffffff', BANNER_PRI.speed, 0.8, 0.7, e.t);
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
          const dstyle = deathId(v.cosmetics?.death);
          if (dstyle === 'implode') {
            // collapses to a point, then a ring
            for (let i = 0; i < 24; i++) {
              const a = (i / 24) * Math.PI * 2;
              P.spawn(cx + Math.cos(a) * 2.2, cy + Math.sin(a) * 2.2, -Math.cos(a) * 9, -Math.sin(a) * 9, 0.24, 0.12, i % 2 ? C_PLAYER : C_WHITE, PShape.Square, 0, 0);
            }
            P.spawn(cx, cy, 0, 0, 0.6, 0.2, C_PLAYER, PShape.Ring, 0, 0, 14);
            P.spawn(cx, cy, 0, 0, 0.8, 0.1, C_WHITE, PShape.Ring, 0, 0, 9);
            break;
          }
          if (dstyle === 'pixel') {
            // square crumbs on a grid, falling
            for (let gx = 0; gx < 5; gx++) for (let gy = 0; gy < 5; gy++) {
              P.spawn(cx + (gx - 2) * 0.2, cy + (gy - 2) * 0.2, (gx - 2) * 1.5 + (R() - 0.5), 2 + gy * 0.8 + R() * 2, 0.8 + R() * 0.4, 0.17, (gx + gy) % 3 ? C_PLAYER : C_WHITE, PShape.Square, 22, 0.5, 0);
            }
            break;
          }
          if (dstyle === 'confetti') {
            const cols = [C_PERFECT, C_PINK, C_TEAL, C_ORANGE, C_PLAYER, C_WHITE];
            for (let i = 0; i < 40; i++) {
              const a = Math.PI * (0.15 + R() * 0.7);
              const sp = 8 + R() * 10;
              P.spawn(cx, cy, Math.cos(a) * sp, Math.sin(a) * sp, 1 + R() * 0.6, 0.12 + R() * 0.08, cols[i % cols.length], PShape.Square, 12, 1.5, (R() - 0.5) * 30);
            }
            P.spawn(cx, cy, 0, 0, 0.4, 0.4, C_PERFECT, PShape.Ring, 0, 0, 8);
            break;
          }
          P.spawn(cx, cy, 0, 0, 0.45, 0.6, C_WHITE, PShape.Ring, 0, 0, 10);
          for (let i = 0; i < 22; i++) {
            const a = R() * Math.PI * 2;
            const sp = 4 + R() * 12;
            P.spawn(cx, cy, Math.cos(a) * sp, Math.sin(a) * sp + 3, 0.6 + R() * 0.4, 0.18 + R() * 0.16, i % 3 ? C_PLAYER : C_WHITE, PShape.Square, 18, 1, (R() - 0.5) * 20);
          }
          for (let i = 0; i < 26; i++) {
            const a = R() * Math.PI * 2;
            const sp = 8 + R() * 16;
            P.spawn(cx, cy, Math.cos(a) * sp, Math.sin(a) * sp, 0.4, 0.1, i % 2 ? C_HAZARD : C_PINK, PShape.Line, 0, 3);
          }
          break;
        }
        case 'closeCall': {
          // honest near miss: a cyan snap of sparks off the side that nearly touched
          this.banners.push('CLOSE CALL', '#7dfcff', BANNER_PRI.style, 0.6, 0.6, e.t);
          this.popups.push({ text: 'CLOSE!', color: '#7dfcff', x: p.x + 0.6, y: p.y + (p.gravity === 1 ? 1.9 : -0.9), age: 0, life: 0.55, size: 0.45, world: true });
          const cy = p.y + p.size / 2;
          for (let i = 0; i < 10; i++) P.spawn(p.x, cy + (R() - 0.5) * 0.6, -6 - R() * 7, (R() - 0.5) * 7, 0.28, 0.08, i % 3 ? C_TEAL : C_WHITE, PShape.Line, 0, 3);
          this.trauma = Math.min(1, this.trauma + 0.06);
          break;
        }
        case 'teleport': {
          for (const [yy, n] of [[e.fromY + 0.5, 10], [e.toY + 0.5, 14]] as const) {
            for (let i = 0; i < n; i++) {
              const a = (i / n) * Math.PI * 2;
              P.spawn(e.x, yy, Math.cos(a) * 5, Math.sin(a) * 5, 0.35, 0.12, i % 2 ? 9 : C_WHITE, PShape.Square, 0, 3);
            }
          }
          P.spawn(e.x, e.toY + 0.5, 0, 0, 0.35, 0.5, 9, PShape.Ring, 0, 0, 10);
          if (e.flip) this.banners.push('FLIP', COLORS.teleport, BANNER_PRI.mode, 0.7, 0.6, e.t);
          break;
        }
        case 'rail': {
          if (e.phase === 'launch') {
            P.spawn(e.x, e.y, 0, 0, 0.35, 0.4, C_ORANGE, PShape.Ring, 0, 0, 9);
            for (let i = 0; i < 14; i++) P.spawn(e.x, e.y, -2 - R() * 6, (R() - 0.3) * 9, 0.4, 0.1, i % 2 ? C_ORANGE : C_WHITE, PShape.Line, 8, 2);
            this.trauma = Math.min(1, this.trauma + 0.12);
          } else if (e.phase === 'on') {
            for (let i = 0; i < 8; i++) P.spawn(e.x, e.y, -3 - R() * 5, R() * 4, 0.3, 0.08, C_ORANGE, PShape.Square, 14, 2);
          }
          break;
        }
        case 'twin': {
          for (let i = 0; i < 16; i++) {
            const a = (i / 16) * Math.PI * 2;
            P.spawn(e.x, e.y + 0.5, Math.cos(a) * 6, Math.sin(a) * 6, 0.4, 0.12, i % 2 ? C_PINK : C_WHITE, PShape.Square, 0, 3);
          }
          this.banners.push(e.on ? 'TWIN' : 'SOLO', COLORS.twin, BANNER_PRI.mode, 0.8, 0.6, e.t);
          break;
        }
        case 'boss': {
          const b = this.boss.active;
          if (e.phase >= 0) this.banners.push(e.name, COLORS.boss, BANNER_PRI.boss, 1.2, 0.9, e.t);
          if (b && e.phase > 0) {
            this.addFlash(v, 0.2, COLORS.bossRage);
            this.trauma = Math.min(1, this.trauma + 0.3);
          }
          break;
        }
        case 'bossFire': {
          for (let i = 0; i < 6; i++) P.spawn(e.x, e.y, -4 - R() * 4, (R() - 0.5) * 4, 0.3, 0.1, C_HAZARD, PShape.Square, 0, 3);
          break;
        }
        case 'bossHit': {
          this.banners.push(e.defeated ? 'CODA' : `HIT ${e.n}/${e.of}`, e.defeated ? COLORS.perfect : COLORS.bossRage, BANNER_PRI.boss, e.defeated ? 1.6 : 0.6, 0.6, e.t);
          for (let i = 0; i < (e.defeated ? 60 : 20); i++) {
            const a = R() * Math.PI * 2;
            const sp = 4 + R() * (e.defeated ? 14 : 8);
            P.spawn(e.x, e.y, Math.cos(a) * sp, Math.sin(a) * sp, 0.6, 0.14, i % 3 ? C_ORANGE : C_PERFECT, PShape.Square, 4, 1.5);
          }
          P.spawn(e.x, e.y, 0, 0, 0.5, 0.6, C_PERFECT, PShape.Ring, 0, 0, e.defeated ? 30 : 12);
          this.trauma = Math.min(1, this.trauma + (e.defeated ? 0.7 : 0.25));
          this.addFlash(v, e.defeated ? 0.5 : 0.15, '#ffffff');
          this.hitstop = Math.max(this.hitstop, e.defeated ? 6 : 2);
          break;
        }
        case 'flawless': {
          this.banners.push('FLAWLESS', COLORS.perfect, BANNER_PRI.style, 1.1, 0.9, e.t);
          P.spawn(p.x, p.y + 0.5, 0, 0, 0.6, 0.6, C_PERFECT, PShape.Ring, 0, 0, 16);
          const w = v.camera.viewW;
          for (let i = 0; i < 36; i++) {
            const x = v.camera.x - w * 0.5 + (i / 36) * w;
            P.spawn(x, 0, (R() - 0.5) * 2, 6 + R() * 8, 0.9, 0.1, i % 2 ? C_PERFECT : C_WHITE, PShape.Square, 6, 1, 10);
          }
          this.addFlash(v, 0.15, COLORS.perfect);
          break;
        }
        case 'streak': {
          const col = STREAK_COLORS[Math.min(STREAK_COLORS.length - 1, e.tier - 1)];
          this.banners.push(e.name, col, BANNER_PRI.style, 1, 0.8, e.t);
          P.spawn(p.x, p.y + 0.5, 0, 0, 0.5, 0.5, C_PERFECT, PShape.Ring, 0, 0, 8 + 3 * e.tier);
          const n = 10 + 8 * e.tier;
          for (let i = 0; i < n; i++) {
            const a = (i / n) * Math.PI * 4;
            P.spawn(p.x + Math.cos(a) * 0.8, p.y + 0.5 + Math.sin(a) * 0.8, Math.cos(a) * 3, 3 + (i / n) * 6, 0.7, 0.1, i % 2 ? C_PERFECT : C_PINK, PShape.Dot, 0, 1);
          }
          this.trauma = Math.min(1, this.trauma + 0.15);
          break;
        }
        case 'streakLost':
          for (let i = 0; i < 8; i++) P.spawn(p.x, p.y + 0.5, (R() - 0.5) * 4, (R() - 0.5) * 4, 0.4, 0.08, C_OK, PShape.Square, 10, 2, 6);
          break;
        case 'flourish': {
          if (e.grade === 'perfect' || e.grade === 'great') {
            this.spin = Math.PI * 2 * (p.gravity === 1 ? -1 : 1);
            this.spinT = 0;
            this.sx = 1.2; this.sy = 1.2; this.svx = this.svy = 0;
            const cy = p.y + p.size / 2;
            for (let i = 0; i < 12; i++) {
              const a = (i / 12) * Math.PI * 2;
              P.spawn(p.x, cy, Math.cos(a) * 7, Math.sin(a) * 7, 0.35, 0.12, i % 2 ? C_PERFECT : C_WHITE, PShape.Square, 0, 4, 12);
            }
            this.banners.push('FLOURISH', COLORS.perfect, BANNER_PRI.style, 0.6, 0.6, e.t);
            this.popups.push({ text: `+${e.bonus}`, color: COLORS.perfect, x: p.x - 0.4, y: p.y + (p.gravity === 1 ? 1.7 : -0.7), age: 0, life: 0.6, size: 0.42, world: true });
          }
          break;
        }
        case 'finale':
          if (e.fullCombo) {
            for (let r = 0; r < (e.allPerfect ? 4 : 2); r++) {
              const fx = v.camera.x + (R() - 0.5) * v.camera.viewW * 0.8;
              const fy = v.camera.y + v.camera.viewH * (0.1 + R() * 0.25);
              P.spawn(fx, fy, 0, 0, 0.7, 0.7, e.allPerfect ? C_PERFECT : C_TEAL, PShape.Ring, 0, 0, 12);
              for (let i = 0; i < 24; i++) {
                const a = (i / 24) * Math.PI * 2;
                P.spawn(fx, fy, Math.cos(a) * 8, Math.sin(a) * 8, 1.1, 0.14, i % 2 ? C_PERFECT : C_WHITE, PShape.Line, 4, 1.4);
              }
            }
          }
          break;
        case 'complete':
          for (let r = 0; r < 4; r++) {
            const fx = v.camera.x + (R() - 0.3) * v.camera.viewW * 0.7;
            const fy = v.camera.y + v.camera.viewH * (0.05 + R() * 0.25);
            const c = [C_PERFECT, C_PINK, C_TEAL, C_SHARD][r];
            P.spawn(fx, fy, 0, 0, 0.6, 0.6, c, PShape.Ring, 0, 0, 10);
            for (let i = 0; i < 26; i++) {
              const a = (i / 26) * Math.PI * 2;
              const sp = 6 + R() * 4;
              P.spawn(fx, fy, Math.cos(a) * sp, Math.sin(a) * sp, 1.2, 0.14, c, PShape.Line, 4, 1.4);
            }
          }
          break;
        default:
          break;
      }
    }
  }

  /** Per-frame emitters: trail cosmetics and mode effects (rate limited, tiny counts). */
  private emitContinuous(v: ViewState, dt: number): void {
    const p = v.player;
    if (v.screen !== 'play' || !p.alive) return;
    const P = this.parts;
    const R = Math.random;
    this.emitAcc += dt * (this.quality === 'low' ? 30 : 60);
    let k = Math.floor(this.emitAcc);
    this.emitAcc -= k;
    k = Math.min(k, 6);
    const cy = p.y + p.size / 2;
    const rear = p.x - p.size * 0.5;
    for (let i = 0; i < k; i++) {
      if (this.trailKind === 'sparks') P.spawn(rear, cy + (R() - 0.5) * 0.5, -2 - R() * 4, (R() - 0.5) * 4, 0.3, 0.07, C_PLAYER, PShape.Line, 8, 2);
      else if (this.trailKind === 'pixels') P.spawn(Math.round(rear * 5) / 5, Math.round((cy + (R() - 0.5) * 0.8) * 5) / 5, 0, 0, 0.45, 0.08, C_PLAYER, PShape.Square, 0, 0, 0);
      if (p.mode === 'jet' && p.holding) P.spawn(rear - 0.1, cy, -6 - R() * 4, -p.gravity * (2 + R() * 3), 0.25, 0.12, R() < 0.5 ? C_PERFECT : C_ORANGE, PShape.Dot, 0, 4);
      else if (p.mode === 'zig' && i % 2 === 0) P.spawn(rear, cy, -4 - R() * 4, (R() - 0.5) * 3, 0.2, 0.06, C_PINK, PShape.Line, 0, 3);
      else if (p.dashing) P.spawn(p.x, cy + (R() - 0.5) * 0.8, -12, 0, 0.22, 0.08, C_SHARD, PShape.Line, 0, 0);
    }
  }

  private addFlash(v: ViewState, a: number, color: string): void {
    if (v.settings.reducedFlash) a *= 0.25;
    a *= this.fxK;
    // photosensitivity: at most ~3 strong flashes per second
    if (v.realTime - this.lastFlashT < 0.34 && a > 0.2) a = 0.15;
    if (a > 0.2) this.lastFlashT = v.realTime;
    if (a > this.flash) {
      this.flash = a;
      this.flashColor = color;
    }
  }

  // ------------------------------------------------------------------ layers

  private ensureBgCaches(): void {
    const pal = this.palette;
    const key = pal.skyTop + pal.skyBottom;
    if (key !== this.skyKey) {
      this.skyKey = key;
      const g = this.skyCan.getContext('2d')!;
      const grad = g.createLinearGradient(0, 0, 0, 128);
      grad.addColorStop(0, '#000000');
      grad.addColorStop(0.35, pal.skyTop);
      grad.addColorStop(1, pal.skyBottom);
      g.fillStyle = grad;
      g.fillRect(0, 0, 1, 128);
    }
    const H = this.H;
    const sunKey = this.theme.id + this.palTo.horizon + this.palTo.accent2 + H;
    if (sunKey !== this.sunKey && this.palT >= 1) {
      this.sunKey = sunKey;
      const px = Math.round(Math.min(this.W, H) * 0.9);
      this.sunSpr = sunSprite(this.theme.sun, Math.max(16, px), this.palTo.accent2, this.palTo.horizon, this.palTo.horizon);
    }
    const skKey = this.theme.id + H + this.W;
    if (skKey !== this.skylineKey) {
      this.skylineKey = skKey;
      const t = this.theme.sections.verse;
      const hh = Math.round(Math.min(this.W, H) * 0.5);
      const wins = [t.accent, t.accent2, t.horizon];
      const rich = this.quality !== 'low';
      this.skyFar = skylineSprite(Math.round(this.W * 1.6), hh, 7 + this.theme.id.length, mixHex(t.skyBottom, '#000000', 0.35), wins, t.horizon, this.theme.skyline + 0.4, rich ? 0.12 : 0.05);
      this.skyNear = skylineSprite(Math.round(this.W * 1.6), Math.round(hh * 0.62), 31 + this.theme.id.length, mixHex(t.ground, '#000000', 0.2), wins, t.accent, this.theme.skyline + 0.2, rich ? 0.18 : 0.08);
    }
  }

  private drawBackground(v: ViewState, camX: number, floorY: number, s: number): void {
    const g = this.g;
    const W = this.W;
    const H = this.H;
    const pal = this.palette;
    const e = v.energy;
    const hype = v.overdrive ? 1 : v.hype;
    const reduced = v.settings.reducedFlash || !!v.reducedMotion;
    this.ensureBgCaches();
    // sky (cached 1px strip, stretched)
    g.globalAlpha = 1;
    g.drawImage(this.skyCan, 0, 0, W, Math.max(1, floorY));
    const pulse = (0.04 + 0.04 * e) * this.beatEnv * (reduced ? 0.3 : 1);
    g.globalCompositeOperation = 'lighter';
    const low = this.quality === 'low';
    if (pulse > 0.003 && !low) {
      g.globalAlpha = pulse;
      g.fillStyle = pal.horizon;
      g.fillRect(0, 0, W, floorY);
    }
    const minSide = Math.min(W, H);
    const cx = W * 0.62;
    const cy = floorY;
    // sun / speaker
    if (this.sunSpr) {
      // no clip: the ground is painted over the lower half afterwards;
      // low tier blits 1:1 at integer positions (no per-frame resampling)
      g.globalAlpha = 0.9;
      g.globalCompositeOperation = 'source-over';
      if (low) g.drawImage(this.sunSpr, Math.round(cx - this.sunSpr.width / 2), Math.round(cy - this.sunSpr.height / 2));
      else {
        const sz = this.sunSpr.width * (1 + 0.03 * this.barEnv);
        g.drawImage(this.sunSpr, cx - sz / 2, cy - sz / 2, sz, sz);
      }
      g.globalCompositeOperation = 'lighter';
    }
    // speaker shockwave on the bar
    const R = minSide * 0.36;
    g.lineWidth = Math.max(1.5, H * 0.004);
    const wave = v.barPhase;
    g.globalAlpha = (1 - wave) * (0.1 + 0.25 * e);
    g.strokeStyle = pal.accent2;
    g.beginPath();
    g.arc(cx, cy, R * (0.9 + wave * 2.2), Math.PI, Math.PI * 2);
    g.stroke();
    // laser fans in high-energy parts
    const beamA = (e - 0.4) * 1.2 + hype * 0.6;
    if (beamA > 0.02) {
      const n = this.quality === 'low' ? 3 : 6 + Math.round(hype * 4);
      g.lineWidth = Math.max(1, H * 0.003);
      for (let side = 0; side < 2; side++) {
        const ox = side ? W * 0.9 : W * 0.1;
        for (let i = 0; i < n; i++) {
          const fi = i / Math.max(1, n - 1);
          const sweep = Math.sin((v.beat * 0.125 + fi * 0.5 + side * 0.37) * Math.PI * 2);
          const ang = -Math.PI / 2 + (fi - 0.5) * 1.6 + sweep * 0.5;
          g.globalAlpha = Math.min(0.45, beamA * 0.3) * (0.6 + 0.4 * this.beatEnv);
          g.strokeStyle = side ? pal.accent2 : pal.accent;
          g.beginPath();
          g.moveTo(ox, cy);
          g.lineTo(ox + Math.cos(ang) * H * 2, cy + Math.sin(ang) * H * 2);
          g.stroke();
        }
      }
    }
    // equalizer bars on the horizon
    if (this.quality !== 'low') {
      const n = 24;
      const bw = W / n;
      const kick = Math.exp(-v.beatPhase * 7);
      g.globalAlpha = 0.18 + 0.2 * e;
      g.fillStyle = pal.accent;
      for (let i = 0; i < n; i++) {
        const f = i / (n - 1);
        const lvl = (kick * (1 - f) * 0.8 + 0.3 * (0.5 + 0.5 * Math.sin(v.realTime * (3 + i * 0.7) + i))) * (0.4 + 0.6 * e);
        const h = lvl * minSide * 0.16;
        g.fillRect(i * bw + bw * 0.15, cy - h, bw * 0.7, h);
      }
    }
    g.globalCompositeOperation = 'source-over';
    // skyline parallax layers
    const camPx = camX * s;
    for (let layer = low ? 1 : 0; layer < 2; layer++) {
      const sk = layer ? this.skyNear : this.skyFar;
      if (!sk) continue;
      const k = layer ? 0.18 : 0.08;
      const off = Math.round((((camPx * k) % sk.width) + sk.width) % sk.width);
      const top = Math.round(cy - sk.height);
      g.globalAlpha = 1;
      g.drawImage(sk, -off, top);
      if (sk.width - off < W) g.drawImage(sk, sk.width - off, top);
    }
    // ambient weather (procedural: positions are a pure function of time)
    this.drawWeather(v, floorY);
    // speed lines
    if (this.speedLines > 0.02 && !reduced) {
      g.globalCompositeOperation = 'lighter';
      g.strokeStyle = '#ffffff';
      g.lineWidth = Math.max(1, H * 0.003);
      g.globalAlpha = this.speedLines * 0.25 * this.fxK;
      g.beginPath();
      for (let i = 0; i < 12; i++) {
        const y = (i * 0.618 * H * 3.1) % H;
        const len = W * (0.2 + ((i * 0.37) % 0.3));
        const x = W - ((v.realTime * W * 2.5 + i * 211) % (W + len));
        g.moveTo(x, y);
        g.lineTo(x + len, y);
      }
      g.stroke();
      g.globalCompositeOperation = 'source-over';
    }
  }

  private drawWeather(v: ViewState, floorY: number): void {
    const g = this.g;
    const W = this.W;
    const H = this.H;
    const n = this.quality === 'low' ? 28 : 70;
    const w = this.theme.weather;
    const t = v.realTime;
    g.globalCompositeOperation = 'lighter';
    g.fillStyle = w === 'embers' || w === 'ash' ? '#ff8a3a' : this.palette.accent.startsWith('#') ? this.palette.accent : this.palTo.accent;
    g.strokeStyle = g.fillStyle;
    g.lineWidth = Math.max(1, H * 0.002);
    const cam = v.camera.x * 6;
    if (w === 'rain') {
      g.globalAlpha = 0.28;
      g.beginPath();
      for (let i = 0; i < n; i++) {
        const h1 = frac(Math.sin(i * 12.9898) * 43758.5453);
        const h2 = frac(Math.sin(i * 78.233) * 12345.678);
        const x = mod(h1 * W * 1.2 - cam * (0.5 + h2) - t * W * 0.1, W * 1.2) - W * 0.1;
        const y = mod(h2 * H - t * H * (1.4 + h1), H);
        g.moveTo(x, y);
        g.lineTo(x - H * 0.01, y + H * 0.05);
      }
      g.stroke();
    } else {
      for (let i = 0; i < n; i++) {
        const h1 = frac(Math.sin(i * 12.9898) * 43758.5453);
        const h2 = frac(Math.sin(i * 78.233) * 12345.678);
        const rise = w === 'embers' ? -0.06 : w === 'ash' || w === 'data' ? 0.05 : 0.01;
        const x = mod(h1 * W * 1.2 - cam * (0.3 + h2) - t * W * 0.02, W * 1.2) - W * 0.1;
        const y = mod(h2 * H + t * H * rise * (1 + h1), H);
        if (y > floorY) continue;
        const tw = w === 'sparks' ? Math.max(0, Math.sin(t * (3 + h2 * 9) + i * 3)) ** 8 : 0.5 + 0.5 * Math.sin(t * 2 + i);
        g.globalAlpha = 0.12 + 0.35 * tw * h2;
        const sz = Math.max(1, H * (0.002 + 0.003 * h2));
        g.fillRect(x, y, sz, w === 'data' ? sz * 2 : sz);
      }
    }
    g.globalCompositeOperation = 'source-over';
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
    g.globalAlpha = 1;
    g.fillStyle = pal.ground;
    g.fillRect(0, fy, W, H - fy);
    // perspective grid in the ground
    g.globalCompositeOperation = 'lighter';
    const gridA = 0.2 + 0.3 * this.beatEnv * v.energy;
    g.strokeStyle = pal.accent;
    g.lineWidth = Math.max(1, s * 0.035);
    const vanishX = W * 0.62;
    const depth = H - fy;
    if (depth > 4) {
      const step = 2;
      const first = Math.floor(left / step) * step;
      g.globalAlpha = gridA * 0.7;
      g.beginPath();
      for (let x = first; x <= right; x += step) {
        const sx = wx(x);
        g.moveTo(sx, fy);
        g.lineTo(vanishX + (sx - vanishX) * 3.4, H);
      }
      g.stroke();
      g.beginPath();
      for (let i = 1; i < 8; i++) {
        const yy = fy + depth * Math.pow(i / 8, 1.6);
        g.moveTo(0, yy);
        g.lineTo(W, yy);
      }
      g.globalAlpha = gridA * 0.6;
      g.stroke();
      // kick wave travelling toward the viewer
      const kw = v.beatPhase;
      g.globalAlpha = (1 - kw) * 0.35 * v.energy;
      g.fillStyle = pal.accent;
      g.fillRect(0, fy + depth * kw * kw, W, Math.max(1, s * 0.06));
    }
    // pits: dark wells
    g.globalCompositeOperation = 'source-over';
    for (const o of L.objects) {
      if (o.kind !== 'pit' || o.x > right || o.x + o.w < left) continue;
      g.globalAlpha = 1;
      g.fillStyle = '#020005';
      g.fillRect(wx(o.x), fy - 1, o.w * s, H - fy + 1);
      g.globalCompositeOperation = 'lighter';
      g.globalAlpha = 0.35;
      g.fillStyle = PCOL[C_HAZARD];
      g.fillRect(wx(o.x), fy + s * 1.4, o.w * s, Math.max(1, s * 0.12));
      g.globalCompositeOperation = 'source-over';
    }
    // floor edge line
    g.globalCompositeOperation = 'lighter';
    g.globalAlpha = 0.9;
    g.lineWidth = Math.max(2, s * 0.08);
    g.strokeStyle = pal.accent;
    g.beginPath();
    g.moveTo(0, fy);
    g.lineTo(W, fy);
    g.stroke();
    g.globalAlpha = Math.min(1, 0.25 + 0.3 * this.beatEnv + 0.5 * this.lineFlash);
    g.lineWidth = Math.max(4, s * 0.35);
    g.stroke();
    // beat ticks + cue markers along the floor: the rhythm lane
    const tl = L.timeline;
    const b0 = Math.floor(v.beat - cam.viewW / 4);
    const b1 = Math.ceil(v.beat + cam.viewW / 2);
    g.fillStyle = pal.accent;
    for (let b = Math.max(0, b0); b <= b1; b++) {
      const x = wx(xAtBeat(tl, b));
      if (x < -10 || x > W + 10) continue;
      const bar = b % 4 === 0;
      g.globalAlpha = bar ? 0.55 : 0.25;
      g.fillRect(x - 1, fy + s * 0.12, 2, s * (bar ? 0.45 : 0.25));
    }
    if (v.settings.showCueMarkers) {
      const cues = L.cues;
      for (let i = Math.max(0, v.run.nextCue - 8); i < cues.length; i++) {
        const c = cues[i];
        if (c.beat > b1) break;
        if (c.secret || c.edge !== 'press') continue;
        const x = wx(xAtBeat(tl, c.beat));
        if (x < -20 || x > W + 20) continue;
        const judged = this.judgedCues.get(c.id);
        const near = Math.max(0, 1 - Math.abs(v.beat - c.beat) / 1.5);
        const col = judged ? GRADE_COLORS[judged.grade] ?? '#fff' : c.optional ? pal.accent2 : '#ffffff';
        // a small upward tick under the floor line (a beat-lane note; no glow disc, no ring: circles are rings)
        const r = s * (0.1 + 0.05 * near) * (judged ? 1 + judged.age * 3 : 1);
        const a = judged ? Math.max(0, 0.9 - judged.age * 2) : c.optional ? 0.3 : 0.5 + 0.4 * near;
        g.globalAlpha = a;
        g.fillStyle = col;
        g.beginPath();
        g.moveTo(x, fy + s * 0.22);
        g.lineTo(x + r, fy + s * 0.22 + r * 1.3);
        g.lineTo(x - r, fy + s * 0.22 + r * 1.3);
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
      g.globalAlpha = 0.94;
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
    const objs = v.level.objects;
    const left = cam.x - cam.viewW / 2 - 2;
    const right = cam.x + cam.viewW / 2 + 2;
    const beat = v.beat;
    const pal = this.palette;
    const used = v.run.used;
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
    const off = motionOffset(o.move, beat);
    const bx = o.x + (o.move?.axis === 'x' ? off : 0);
    const by = o.y + (o.move?.axis === 'y' ? off : 0);
    const x = wx(bx);
    const y = wy(by + o.h);
    const w = o.w * s;
    const h = o.h * s;
    const glass = o.style === 'glass';
    // safe solid: tinted panel + crisp rim (hazards are the black-core shapes)
    g.globalAlpha = glass ? 0.55 : 1;
    g.fillStyle = pal.ground;
    g.fillRect(x, y, w, h);
    g.globalAlpha = glass ? 0.1 : 0.14;
    g.fillStyle = pal.accent;
    g.fillRect(x, y, w, h);
    g.globalCompositeOperation = 'lighter';
    g.strokeStyle = pal.accent;
    g.globalAlpha = 0.15 + 0.2 * this.beatEnv;
    g.lineWidth = Math.max(3, s * 0.2);
    g.strokeRect(x, y, w, h);
    g.globalAlpha = 0.95;
    g.lineWidth = Math.max(1.5, s * 0.06);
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
        const k = (o.scale * pulse * s) / this.spikeTile;
        const w = spr.width * k;
        const h = spr.height * k;
        const pad = this.spikeTile * 0.35 * k;
        g.globalAlpha = 1;
        g.globalCompositeOperation = 'source-over';
        if (o.dir === 1) g.drawImage(spr, wx(o.x) - w / 2, wy(o.y) - h + pad, w, h);
        else {
          g.save();
          g.translate(wx(o.x), wy(o.y));
          g.scale(1, -1);
          g.drawImage(spr, -w / 2, -h + pad, w, h);
          g.restore();
        }
        g.globalCompositeOperation = 'lighter';
        break;
      }
      case 'saw': {
        const off = motionOffset(o.move, beat);
        const x = wx(o.x + (o.move?.axis === 'x' ? off : 0));
        const y = wy(o.y + (o.move?.axis === 'y' ? off : 0));
        const r = o.r * s;
        this.drawGlow(pal.hazard, x, y, r * 2, 0.45 + 0.3 * this.beatEnv);
        g.save();
        g.translate(x, y);
        g.rotate(-v.realTime * 9);
        g.globalAlpha = 1;
        g.fillStyle = '#0a0006';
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
        const x = wx(o.x);
        const y = wy(o.y);
        const col = o.pad === 'flip' ? COLORS.ringFlip : COLORS.pad;
        this.drawGlow(col, x, y, s * 1.1 * pulse, used[o.id] ? 0.4 : 0.8);
        g.globalAlpha = 1;
        g.fillStyle = col;
        g.beginPath();
        g.ellipse(x, y, s * 0.45, s * 0.2, 0, Math.PI, 0, o.dir === -1);
        g.fill();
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
        // the player is inside the ring's reach (same test as the sim): it lights up = TAP NOW
        const pl = v.run.player;
        const psz = pl.mini ? 0.6 : 1;
        const rdx = v.run.x - o.x, rdy = pl.y + psz / 2 - o.y, reach = 0.85 + psz / 2;
        const inside = !isUsed && rdx * rdx + rdy * rdy <= reach * reach;
        const r = s * 0.62 * (isUsed ? 1.4 : inside ? 1.25 : pulse);
        this.drawGlow(col, x, y, r * 2.4, isUsed ? 0.2 : inside ? 1 : 0.7);
        if (inside) {
          g.globalAlpha = 0.4;
          g.fillStyle = col;
          g.beginPath();
          g.arc(x, y, r, 0, Math.PI * 2);
          g.fill();
        }
        g.globalAlpha = isUsed ? 0.3 : 1;
        g.strokeStyle = col;
        g.lineWidth = Math.max(2, s * 0.12);
        g.beginPath();
        g.arc(x, y, r, 0, Math.PI * 2);
        g.stroke();
        if (o.ring === 'jump') {
          // an up arrow inside: "tap here, it launches you up"
          g.lineWidth = Math.max(2, s * 0.1);
          g.lineCap = 'round';
          g.lineJoin = 'round';
          for (const [dy, al] of [[-0.06, 1], [0.16, 0.6]] as const) {
            g.globalAlpha = (isUsed ? 0.3 : 1) * al;
            g.beginPath();
            g.moveTo(x - r * 0.38, y + (dy + 0.12) * s);
            g.lineTo(x, y + (dy - 0.12) * s);
            g.lineTo(x + r * 0.38, y + (dy + 0.12) * s);
            g.stroke();
          }
          g.lineCap = 'butt';
          g.globalAlpha = isUsed ? 0.3 : 1;
        } else {
          g.lineWidth = Math.max(1, s * 0.05);
          g.beginPath();
          g.arc(x, y, r * 0.55, 0, Math.PI * 2);
          g.stroke();
        }
        if (o.strike && !isUsed) {
          // finishing blow: a star of blades around the ring
          g.strokeStyle = COLORS.bossRage;
          g.lineWidth = Math.max(1.5, s * 0.07);
          g.beginPath();
          for (let k = 0; k < 8; k++) {
            const a = (k / 8) * Math.PI * 2 + v.realTime * 2;
            g.moveTo(x + Math.cos(a) * r * 1.15, y + Math.sin(a) * r * 1.15);
            g.lineTo(x + Math.cos(a) * r * 1.55, y + Math.sin(a) * r * 1.55);
          }
          g.stroke();
          g.strokeStyle = col;
        }
        if (o.ring === 'dash') {
          g.beginPath();
          g.moveTo(x - r * 0.3, y - r * 0.3);
          g.lineTo(x + r * 0.15, y);
          g.lineTo(x - r * 0.3, y + r * 0.3);
          g.stroke();
        }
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
        const col = this.theme.shard;
        this.drawGlow(col, x, y, s * 1.3 * pulse, 0.85);
        g.save();
        g.translate(x, y);
        g.rotate(Math.sin(v.realTime * 1.6) * 0.3);
        g.globalAlpha = 1;
        g.fillStyle = col;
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
          g.strokeRect(x, y, w, h);
          g.globalAlpha = 0.08 + 0.12 * st.warn;
          g.fillStyle = pal.hazard;
          g.fillRect(x, y, w, h);
        }
        break;
      }
      case 'beatblock': {
        const st = beatBlockStateAt(o, beat);
        const x = wx(o.x);
        const y = wy(o.y + o.h);
        const w = o.w * s;
        const h = o.h * s;
        const col = o.role === 'hazard' ? pal.hazard : o.ab === 'A' ? COLORS.beatA : COLORS.beatB;
        g.globalCompositeOperation = 'source-over';
        if (st.on) {
          g.globalAlpha = 1;
          g.fillStyle = o.role === 'hazard' ? '#0a0006' : pal.ground;
          g.fillRect(x, y, w, h);
          g.globalAlpha = o.role === 'hazard' ? 0.25 : 0.3;
          g.fillStyle = col;
          g.fillRect(x, y, w, h);
          g.globalCompositeOperation = 'lighter';
          g.globalAlpha = 1;
          g.strokeStyle = col;
          g.lineWidth = Math.max(2, s * 0.1);
          g.strokeRect(x, y, w, h);
        } else {
          // off: a dashed ghost outline that pre-flashes on the 8ths of the beat before it turns on
          g.globalCompositeOperation = 'lighter';
          const flick = st.warn > 0 ? (Math.floor(st.warn * 4) % 2 === 0 ? 0.5 : 1) * st.warn : 0;
          g.globalAlpha = 0.22 + 0.6 * flick;
          g.strokeStyle = col;
          g.lineWidth = Math.max(1, s * 0.05);
          g.setLineDash([Math.max(2, s * 0.18), Math.max(2, s * 0.12)]);
          g.strokeRect(x, y, w, h);
          g.setLineDash([]);
          if (st.warn > 0) {
            g.globalAlpha = 0.18 * st.warn;
            g.fillStyle = col;
            g.fillRect(x, y + h * (1 - st.warn), w, h * st.warn);
          }
        }
        // phase marks: one notch (A) or two (B) so colour is never the only cue
        g.globalAlpha = st.on ? 0.95 : 0.4;
        g.fillStyle = col;
        const n = o.ab === 'A' ? 1 : 2;
        for (let k = 0; k < n; k++) g.fillRect(x + w / 2 - s * 0.06 + (k - (n - 1) / 2) * s * 0.22, y + h / 2 - s * 0.06, s * 0.12, s * 0.12);
        break;
      }
      case 'teleport': {
        const x = wx(o.x);
        const yIn = wy(o.y);
        const yOut = wy(o.toY + 0.5);
        const col = COLORS.teleport;
        const isUsed = used[o.id] === 1;
        g.globalCompositeOperation = 'lighter';
        // the link: a dotted beam from the entry to the exit with travelling sparks
        g.globalAlpha = isUsed ? 0.2 : 0.55;
        g.strokeStyle = col;
        g.lineWidth = Math.max(1.5, s * 0.07);
        g.setLineDash([Math.max(2, s * 0.12), Math.max(2, s * 0.12)]);
        g.lineDashOffset = -v.realTime * s * 2;
        g.beginPath();
        g.moveTo(x, yIn);
        g.lineTo(x, yOut);
        g.stroke();
        g.setLineDash([]);
        g.lineDashOffset = 0;
        for (const [yy, rr, a] of [[yIn, 0.75, 1], [yOut, 0.6, 0.85]] as const) {
          this.drawGlow(col, x, yy, s * 1.6, (isUsed ? 0.2 : 0.6) * a);
          g.globalAlpha = (isUsed ? 0.3 : 1) * a;
          g.lineWidth = Math.max(2, s * 0.11);
          g.beginPath();
          g.ellipse(x, yy, s * rr * 0.55, s * rr * 1.1, 0, 0, Math.PI * 2);
          g.stroke();
        }
        // arrow toward the exit
        const dir = o.toY > o.y ? -1 : 1;
        g.globalAlpha = isUsed ? 0.25 : 0.9;
        g.beginPath();
        for (let k = 0; k < 2; k++) {
          const ay = yIn + dir * s * (0.35 + k * 0.3 + ((v.realTime * 1.2) % 0.3));
          g.moveTo(x - s * 0.22, ay - dir * s * 0.14);
          g.lineTo(x, ay);
          g.lineTo(x + s * 0.22, ay - dir * s * 0.14);
        }
        g.stroke();
        if (o.flip) {
          g.font = `900 ${Math.round(s * 0.45)}px system-ui, sans-serif`;
          g.textAlign = 'center';
          g.textBaseline = 'middle';
          g.fillStyle = col;
          g.fillText('FLIP', x, yOut + (o.toY > o.y ? -1 : 1) * s * 1);
        }
        break;
      }
      case 'rail': {
        const x0 = wx(o.x);
        const x1 = wx(o.x + o.w);
        const y = wy(o.y);
        const col = COLORS.rail;
        const grinding = v.run.player.rail === o.id;
        g.globalCompositeOperation = 'source-over';
        g.globalAlpha = 0.9;
        g.fillStyle = '#140c00';
        g.fillRect(x0, y, x1 - x0, s * 0.18);
        g.globalCompositeOperation = 'lighter';
        g.globalAlpha = grinding ? 1 : 0.85;
        g.strokeStyle = col;
        g.lineWidth = Math.max(2, s * (grinding ? 0.16 : 0.11));
        g.beginPath();
        g.moveTo(x0, y);
        g.lineTo(x1, y);
        g.stroke();
        // flowing chevrons along the rail and posts every 2 tiles
        g.lineWidth = Math.max(1, s * 0.05);
        g.globalAlpha = 0.6;
        const step = s * 1.2;
        const off = (v.realTime * s * 4) % step;
        g.beginPath();
        for (let xx = x0 + off; xx < x1 - s * 0.2; xx += step) {
          g.moveTo(xx - s * 0.12, y - s * 0.16);
          g.lineTo(xx + s * 0.04, y - s * 0.05);
          g.lineTo(xx - s * 0.12, y + s * 0.06);
        }
        g.stroke();
        g.globalAlpha = 0.35;
        for (let xx = x0; xx <= x1; xx += s * 2) g.fillRect(xx - 1, y, 2, s * 0.6);
        this.drawGlow(col, x0, y, s * 0.6, 0.6);
        this.drawGlow(col, x1, y, s * 0.6, 0.6);
        break;
      }
      case 'crusher': {
        const st = crusherStateAt(o, beat);
        const shake = st.warn > 0 && !st.lethal ? Math.sin(v.realTime * 70) * s * 0.06 * st.warn : 0;
        const x = wx(o.x) + shake;
        const y0 = wy(o.top);
        const y1 = wy(st.y);
        const w = o.w * s;
        g.globalCompositeOperation = 'source-over';
        g.globalAlpha = 1;
        g.fillStyle = '#0a0006';
        g.fillRect(x, y0, w, y1 - y0);
        g.globalCompositeOperation = 'lighter';
        g.strokeStyle = pal.hazard;
        g.lineWidth = Math.max(2, s * 0.09);
        g.strokeRect(x, y0, w, y1 - y0);
        // teeth on the slamming face
        g.beginPath();
        const teeth = Math.max(2, Math.round(o.w * 2));
        for (let k = 0; k <= teeth; k++) {
          const xx = x + (k / teeth) * w;
          if (k === 0) g.moveTo(xx, y1);
          else { g.lineTo(xx - w / teeth / 2, y1 + s * 0.3); g.lineTo(xx, y1); }
        }
        g.stroke();
        if (st.warn > 0 && !st.lethal) {
          // the landing zone lights up: where it will slam
          g.globalAlpha = 0.12 + 0.3 * st.warn * (0.6 + 0.4 * Math.sin(v.realTime * 40));
          g.fillStyle = pal.hazard;
          g.fillRect(x, y1, w, wy(o.bottom) - y1);
        }
        break;
      }
      case 'bolt': {
        const pos = boltPosAt(o, beat);
        // the landing reticle on the lane: visible from the fire beat, closes on the hit beat
        const dtb = o.hitBeat - beat;
        if (pos.live && dtb > -0.3) {
          const hx = wx(o.x);
          const hy = wy(o.y);
          const k = Math.max(0, Math.min(1, dtb / (o.hitBeat - o.fireBeat)));
          g.globalCompositeOperation = 'lighter';
          g.globalAlpha = 0.35 + 0.4 * (1 - k);
          g.strokeStyle = pal.hazard;
          g.lineWidth = Math.max(1, s * 0.05);
          g.beginPath();
          g.arc(hx, hy, s * (0.5 + k * 1.6), 0, Math.PI * 2);
          g.stroke();
        }
        if (!pos.live) break;
        const x = wx(pos.x);
        const y = wy(pos.y);
        const r = o.r * s;
        this.drawGlow(pal.hazard, x, y, r * 2.6, 0.7);
        g.globalCompositeOperation = 'source-over';
        g.globalAlpha = 1;
        g.fillStyle = '#0a0006';
        g.beginPath();
        g.arc(x, y, r, 0, Math.PI * 2);
        g.fill();
        g.globalCompositeOperation = 'lighter';
        g.strokeStyle = pal.hazard;
        g.lineWidth = Math.max(2, s * 0.1);
        g.stroke();
        // comet tail back toward the boss
        g.globalAlpha = 0.5;
        g.beginPath();
        g.moveTo(x + r, y);
        g.lineTo(x + r * 4, y);
        g.stroke();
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
      case 'deco': {
        if (o.deco !== 'gate') break;
        const dtb = o.beat - beat;
        const near = Math.max(0, 1 - Math.abs(dtb) / 1.5);
        const x = wx(o.x);
        const y = wy(o.y);
        const r = s * 0.35;
        g.strokeStyle = pal.accent2;
        g.lineWidth = Math.max(1, s * 0.05);
        g.globalAlpha = 0.35 + 0.5 * near;
        g.strokeRect(x - r, y - r, r * 2, r * 2);
        if (dtb > 0 && dtb < 1.5) {
          const rr = r * (1 + dtb * 3.4);
          g.globalAlpha = (1.5 - dtb) * 0.4;
          g.strokeRect(x - rr, y - rr, rr * 2, rr * 2);
        }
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
      case 'gravity': col = COLORS.ringFlip; label = eff.gravity === 'reverse' ? 'UP' : eff.gravity === 'normal' ? 'DOWN' : 'FLIP'; break;
      case 'size': col = '#ff2bd6'; label = eff.mini ? 'MINI' : 'BIG'; break;
      case 'speed': col = '#ffffff'; label = eff.mult > 1 ? '>'.repeat(Math.min(4, Math.round((eff.mult - 1) / 0.2) + 1)) : '<'; break;
    }
    let top = Math.max(o.y + o.h / 2, 6);
    for (const c of v.level.corridors) if (o.x >= c.x0 && o.x < c.x1) top = c.ceilY;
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
    g.lineWidth = Math.max(1, s * 0.05);
    g.globalAlpha = 0.6;
    g.beginPath();
    for (let k = 0; k < 6; k++) {
      const yy = y0 + ((v.realTime * 0.8 + k / 6) % 1) * h;
      g.moveTo(x - w * 0.3, yy);
      g.lineTo(x + w * 0.3, yy);
    }
    g.stroke();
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
    const core = this.playerCol;
    if (!frozen && p.alive) {
      this.trail[this.trailHead * 2] = cx;
      this.trail[this.trailHead * 2 + 1] = cy;
      this.trailHead = (this.trailHead + 1) % TRAIL;
      this.trailN = Math.min(TRAIL, this.trailN + 1);
      this.ghostAcc += dt;
      if (this.ghostAcc >= 1 / 30) {
        this.ghostAcc = 0;
        const o = this.ghostHead * 3;
        this.ghosts[o] = cx;
        this.ghosts[o + 1] = cy;
        this.ghosts[o + 2] = this.rot;
        this.ghostHead = (this.ghostHead + 1) % GHOSTS;
        this.ghostN = Math.min(GHOSTS, this.ghostN + 1);
      }
    }
    this.drawTrail(v, wx, wy, s, core);
    this.drawGhost(v, wx, wy, s);
    this.drawTwin(v, wx, wy, s);
    if (!p.alive) return;
    // squash/stretch: damped spring with a little overshoot
    if (!frozen) {
      const k = 320;
      const c = 2 * 0.45 * Math.sqrt(k);
      this.svx += (k * (1 - this.sx) - c * this.svx) * dt;
      this.svy += (k * (1 - this.sy) - c * this.svy) * dt;
      this.sx += this.svx * dt;
      this.sy += this.svy * dt;
      if (p.mode === 'runner') {
        if (!p.grounded) {
          this.rotTarget = null;
          this.rot += p.gravity * -Math.PI * dt * (v.level.song.bpm / 60);
        } else if (this.rotTarget !== null) {
          this.rot += (this.rotTarget - this.rot) * Math.min(1, dt / 0.05);
        }
      } else if (p.mode === 'flip') {
        this.rot += -p.gravity * dt * 8;
      } else if (p.mode === 'jet') {
        const target = -Math.atan2(p.vy, 16 * v.speed) * 0.9;
        this.rot += (target - this.rot) * Math.min(1, dt * 18);
      } else if (p.mode === 'zig') {
        this.rot = p.grounded ? 0 : p.holding === (p.gravity === 1) ? -Math.PI / 4 : Math.PI / 4;
      } else {
        this.rot += (-p.vy * 0.012 - this.rot) * Math.min(1, dt * 10);
      }
      this.spawnT = Math.min(1, this.spawnT + dt / 0.18);
      if (this.spinT < 1) this.spinT = Math.min(1, this.spinT + dt / 0.32);
    }
    const half = (size * s) / 2;
    const spinNow = this.spinT < 1 ? this.spin * (1 - easeInOut(this.spinT)) : 0;
    // afterimages (outline only)
    const want = this.skin === 'ghost' ? 5 : v.overdrive || p.dashing ? 4 : !p.grounded ? 3 : 1;
    g.globalCompositeOperation = 'lighter';
    for (let k = 1; k < Math.min(this.ghostN, want + 1); k++) {
      const o = ((this.ghostHead - 1 - k + GHOSTS * 2) % GHOSTS) * 3;
      g.globalAlpha = 0.35 * Math.pow(0.7, k);
      g.save();
      g.translate(wx(this.ghosts[o]), wy(this.ghosts[o + 1]));
      g.rotate(this.ghosts[o + 2]);
      g.strokeStyle = core;
      g.lineWidth = Math.max(1.5, s * 0.06);
      this.bodyPath(p.mode, half);
      g.stroke();
      g.restore();
    }
    g.globalCompositeOperation = 'source-over';
    const x = wx(cx);
    const y = wy(cy);
    const od = v.overdrive;
    this.drawGlow(core, x, y, half * (od ? 4.4 : 3.2) * (1 + 0.1 * this.beatEnv), (od ? 0.85 : 0.5) * this.spawnT);
    const sk = this.skin;
    if (sk === 'glitch') {
      const j = Math.floor(v.realTime * 15);
      const jx = frac(Math.sin(j * 12.9898) * 43758.5453) - 0.5;
      g.globalCompositeOperation = 'lighter';
      for (let c = 0; c < 2; c++) {
        g.save();
        g.translate(x + (c ? 1 : -1) * s * (0.07 + jx * 0.06), y);
        g.rotate(this.rot);
        g.globalAlpha = 0.7 * this.spawnT;
        g.strokeStyle = c ? '#19f6ff' : '#ff2b6b';
        g.lineWidth = Math.max(1.5, s * 0.07);
        this.bodyPath(p.mode, half);
        g.stroke();
        g.restore();
      }
      g.globalCompositeOperation = 'source-over';
    }
    g.save();
    g.translate(x, y);
    g.rotate(this.rot + spinNow);
    g.scale(this.sx, this.sy * (p.gravity === -1 && p.mode !== 'runner' ? -1 : 1));
    g.globalAlpha = (sk === 'ghost' ? 0.6 + 0.2 * Math.sin(v.realTime * 9) : 1) * this.spawnT;
    g.lineJoin = 'round';
    g.lineWidth = Math.max(2, s * (sk === 'vector' ? 0.05 : sk === 'eclipse' ? 0.14 : 0.09));
    g.fillStyle = sk === 'eclipse' ? '#000000' : '#10051f';
    g.strokeStyle = sk === 'eclipse' ? '#ff8a1a' : core;
    if (sk === 'eclipse') this.drawGlow('#ff5a14', 0, 0, half * 2.6, 0.7);
    this.bodyPath(p.mode, half, sk === 'fang', sk === 'prism');
    if (sk !== 'vector' && sk !== 'ghost') g.fill();
    g.stroke();
    // inner details
    g.fillStyle = core;
    if (p.mode === 'runner') {
      if (sk === 'nova') starPath(g, half * 0.6, v.realTime * 2);
      else if (sk === 'prism') {
        g.beginPath();
        g.moveTo(0, -half * 0.55);
        g.lineTo(half * 0.35, 0);
        g.lineTo(0, half * 0.55);
        g.lineTo(-half * 0.35, 0);
        g.closePath();
        g.fillStyle = '#ffffff';
      } else if (sk === 'vector') {
        g.beginPath();
        g.rect(-half * 0.5, -half * 0.5, half, half);
        g.stroke();
        g.beginPath();
      } else if (sk === 'eclipse') {
        g.beginPath();
        g.arc(0, 0, half * 0.42, 0, Math.PI * 2);
        g.fillStyle = '#000000';
        g.strokeStyle = '#ffd27a';
        g.lineWidth = Math.max(1, s * 0.05);
        g.stroke();
      } else if (sk === 'circuit') {
        // traces from the centre pad to the edges, lit by the beat
        g.strokeStyle = '#7dffb0';
        g.globalAlpha *= 0.55 + 0.45 * this.beatEnv;
        g.lineWidth = Math.max(1, s * 0.045);
        g.beginPath();
        g.moveTo(-half * 0.8, -half * 0.4); g.lineTo(-half * 0.3, -half * 0.4); g.lineTo(-half * 0.1, -half * 0.15);
        g.moveTo(half * 0.8, half * 0.35); g.lineTo(half * 0.25, half * 0.35); g.lineTo(half * 0.1, half * 0.15);
        g.moveTo(half * 0.2, -half * 0.8); g.lineTo(half * 0.2, -half * 0.3);
        g.moveTo(-half * 0.25, half * 0.8); g.lineTo(-half * 0.25, half * 0.3);
        g.stroke();
        g.beginPath();
        g.rect(-half * 0.18, -half * 0.18, half * 0.36, half * 0.36);
        g.fillStyle = '#7dffb0';
      } else roundRect(g, -half * 0.45, -half * 0.45, half * 0.9, half * 0.9, half * 0.12);
      g.fill();
      if (sk === 'core' || sk === 'glitch' || sk === 'halo') {
        g.fillStyle = '#ffffff';
        g.fillRect(-half * 0.15, -half * 0.15, half * 0.3, half * 0.3);
      }
    } else if (p.mode === 'flip') {
      g.beginPath();
      g.moveTo(-half, 0);
      g.lineTo(half, 0);
      g.moveTo(0, -half);
      g.lineTo(0, half);
      g.stroke();
    } else if (p.mode === 'hop') {
      g.beginPath();
      g.arc(0, -half * 0.05, half * 0.5, Math.PI, 0);
      g.stroke();
      const pw = half * 1.1 * Math.abs(Math.cos(v.realTime * 30));
      g.fillRect(-pw, -half * 0.95, pw * 2, Math.max(1, s * 0.05));
    } else if (sk === 'nova') {
      starPath(g, half * 0.45, v.realTime * 2);
      g.fill();
    }
    g.restore();
    // skin extras
    if (sk === 'halo') {
      g.globalCompositeOperation = 'lighter';
      g.globalAlpha = 0.9;
      g.strokeStyle = '#ffe9a0';
      g.lineWidth = Math.max(1.5, s * 0.06);
      g.beginPath();
      g.ellipse(x, y - half * 1.45 + Math.sin(v.realTime * 4) * s * 0.05, half * 0.65, half * 0.16, 0, 0, Math.PI * 2);
      g.stroke();
      g.globalCompositeOperation = 'source-over';
    } else if (sk === 'crown') {
      // a three-point crown above the body, pulsing on every downbeat
      const k = 1 + 0.25 * this.barEnv;
      const cw = half * 0.75 * k;
      const cy0 = y - half * (p.gravity === 1 ? 1.25 : -1.25);
      const dir = p.gravity === 1 ? 1 : -1;
      g.globalCompositeOperation = 'lighter';
      this.drawGlow('#ffcf4a', x, cy0, half * 1.2 * k, 0.4 + 0.4 * this.barEnv);
      g.globalAlpha = 1;
      g.fillStyle = '#ffcf4a';
      g.beginPath();
      g.moveTo(x - cw, cy0 + dir * half * 0.2);
      g.lineTo(x - cw, cy0 - dir * half * 0.25);
      g.lineTo(x - cw * 0.5, cy0 - dir * half * 0.02);
      g.lineTo(x, cy0 - dir * half * 0.45 * k);
      g.lineTo(x + cw * 0.5, cy0 - dir * half * 0.02);
      g.lineTo(x + cw, cy0 - dir * half * 0.25);
      g.lineTo(x + cw, cy0 + dir * half * 0.2);
      g.closePath();
      g.fill();
      g.globalCompositeOperation = 'source-over';
    } else if (sk === 'vector') {
      g.globalAlpha = 0.8;
      g.fillStyle = core;
      const q = half * 1.3;
      for (let k = 0; k < 4; k++) g.fillRect(x + (k & 1 ? q : -q) - 2, y + (k & 2 ? q : -q) - 2, 4, 4);
    }
    if (p.mode === 'jet' && p.holding) this.drawGlow(COLORS.ringDrop, x - Math.cos(this.rot) * half * 1.1, y - Math.sin(this.rot) * half * 1.1, half * 1.4, 0.9);
    // PERFECT streak aura: 2 orbiting sparks per tier (cheap glow sprites)
    const tier = v.run.style?.tier ?? 0;
    if (tier > 0) {
      const col = STREAK_COLORS[Math.min(STREAK_COLORS.length - 1, tier - 1)];
      const n = tier * 2;
      const rr = half * 2.1;
      g.globalCompositeOperation = 'lighter';
      for (let k = 0; k < n; k++) {
        const a = v.realTime * 3.2 + (k / n) * Math.PI * 2;
        this.drawGlow(col, x + Math.cos(a) * rr, y + Math.sin(a) * rr * 0.55, s * 0.32, 0.75);
      }
      g.globalCompositeOperation = 'source-over';
    }
    if (p.dashing) {
      g.globalCompositeOperation = 'lighter';
      for (let k = 1; k < 5; k++) this.drawGlow(COLORS.ringDash, x - k * s * 0.5, y, half * 1.5, 0.3);
      g.globalCompositeOperation = 'source-over';
    }
  }

  /** Best-run ghost: a faint dashed outline behind the live player, no particles, no glow. */
  private ghostFade = 0;
  /** The twin: a magenta mirror runner (upside down on the opposite surface) tethered to the player. */
  private drawTwin(v: ViewState, wx: (x: number) => number, wy: (y: number) => number, s: number): void {
    const tw = v.run.twin;
    if (!tw) return;
    const g = this.g;
    const p = v.player;
    const size = p.size;
    const ty = tw.prevY + (tw.y - tw.prevY) * Math.max(0, Math.min(1, this.alpha));
    const x = wx(p.x);
    const y = wy(ty + size / 2);
    const half = (size * s) / 2;
    const col = COLORS.twin;
    // tether: a faint dotted line between the two bodies
    g.globalCompositeOperation = 'lighter';
    g.globalAlpha = 0.3;
    g.strokeStyle = col;
    g.lineWidth = Math.max(1, s * 0.04);
    g.setLineDash([Math.max(2, s * 0.1), Math.max(3, s * 0.2)]);
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(wx(p.x), wy(p.y + size / 2));
    g.stroke();
    g.setLineDash([]);
    if (!p.alive) return;
    this.drawGlow(col, x, y, half * 3, 0.5);
    g.globalCompositeOperation = 'source-over';
    g.save();
    g.translate(x, y);
    g.rotate(-this.rot);
    g.scale(this.sx, -this.sy);
    g.globalAlpha = 1;
    g.lineJoin = 'round';
    g.lineWidth = Math.max(2, s * 0.09);
    g.fillStyle = '#1f0518';
    g.strokeStyle = col;
    this.bodyPath('runner', half);
    g.fill();
    g.stroke();
    g.globalCompositeOperation = 'lighter';
    g.globalAlpha = 0.8;
    g.fillStyle = col;
    g.fillRect(-half * 0.3, -half * 0.3, half * 0.6, half * 0.6);
    g.restore();
  }

  /** The Conductor: drawn behind the lane, on the right of the screen. */
  private drawBoss(_v: ViewState, b: BossPose, wx: (x: number) => number, wy: (y: number) => number, s: number): void {
    const g = this.g;
    const x = wx(b.x);
    const y = wy(b.y);
    const r = b.r * s;
    const col = b.hurt > 0.5 ? '#ffffff' : mixHex(COLORS.boss, COLORS.bossRage, b.rage);
    const a = b.alpha * (b.dead !== null ? Math.max(0, 1 - b.dead / 2.5) : 1);
    if (a <= 0.01) return;
    g.globalCompositeOperation = 'lighter';
    this.drawGlow(col, x, y, r * (2 + 0.3 * b.beat), 0.25 * a);
    // body: a long coat (trapezoid) below the head ring
    g.globalCompositeOperation = 'source-over';
    g.globalAlpha = 0.9 * a;
    g.fillStyle = '#07030c';
    g.beginPath();
    g.moveTo(x - r * 0.45, y + r * 0.85);
    g.lineTo(x + r * 0.45, y + r * 0.85);
    g.lineTo(x + r * 0.8, y + r * 2.1);
    g.lineTo(x - r * 0.8, y + r * 2.1);
    g.closePath();
    g.fill();
    g.globalCompositeOperation = 'lighter';
    g.globalAlpha = 0.7 * a;
    g.strokeStyle = col;
    g.lineWidth = Math.max(2, s * 0.08);
    g.stroke();
    // head: double ring with a single eye looking at the player
    g.globalCompositeOperation = 'source-over';
    g.globalAlpha = a;
    g.fillStyle = '#07030c';
    g.beginPath();
    g.arc(x, y, r * 0.8, 0, Math.PI * 2);
    g.fill();
    g.globalCompositeOperation = 'lighter';
    g.strokeStyle = col;
    g.lineWidth = Math.max(2, s * 0.12);
    g.stroke();
    g.globalAlpha = 0.45 * a;
    g.lineWidth = Math.max(1, s * 0.05);
    g.beginPath();
    g.arc(x, y, r * (0.95 + 0.08 * b.beat), 0, Math.PI * 2);
    g.stroke();
    g.globalAlpha = a;
    g.fillStyle = col;
    g.beginPath();
    g.arc(x + b.eyeX * r * 0.3, y - b.eyeY * r * 0.3, r * (0.16 + 0.06 * b.fire), 0, Math.PI * 2);
    g.fill();
    // batons
    const shoulderY = y + r * 1.05;
    for (const [ang, firing] of [[b.armA, b.fire], [b.armB, 0]] as const) {
      const L = r * 1.4;
      const tx = x - Math.cos(ang) * L;
      const ty = shoulderY + Math.sin(ang) * L;
      g.globalAlpha = (0.7 + 0.3 * firing) * a;
      g.strokeStyle = col;
      g.lineWidth = Math.max(2, s * 0.1);
      g.beginPath();
      g.moveTo(x, shoulderY);
      g.lineTo(tx, ty);
      g.stroke();
      this.drawGlow(firing > 0 ? COLORS.bossRage : col, tx, ty, r * (0.35 + firing * 0.6), (0.5 + firing * 0.5) * a);
    }
    // finishing blows left: pips under the coat
    if (b.strikes > 0) {
      for (let k = 0; k < b.strikes; k++) {
        const px = x + (k - (b.strikes - 1) / 2) * r * 0.26;
        g.globalAlpha = (k < b.left ? 0.9 : 0.2) * a;
        g.fillStyle = k < b.left ? COLORS.bossRage : '#ffffff';
        g.fillRect(px - r * 0.08, y + r * 2.7, r * 0.16, r * 0.16);
      }
    }
    g.globalCompositeOperation = 'source-over';
    g.globalAlpha = 1;
  }

  private drawGhost(v: ViewState, wx: (x: number) => number, wy: (y: number) => number, s: number): void {
    const gh = v.ghost;
    if (!gh || v.screen === 'menu') { this.ghostFade = 0; return; }
    this.ghostFade = gh.alive ? 1 : Math.max(0, this.ghostFade - Math.min(0.05, v.dt) * 2.5);
    if (this.ghostFade <= 0.01) return;
    const g = this.g;
    const size = gh.mini ? 0.6 : 1;
    const p = v.player;
    // the ghost matters most where it diverges: stronger the further it is from you
    // (on top of you: a faint 0.2 outline; a third of a tile apart and more: up to 0.9 with a GHOST tag)
    const k = ghostSplit(Math.hypot(gh.x - p.x, gh.y - p.y));
    const half = (size * s) / 2 * 1.15;
    const gx = wx(gh.x);
    const gy = wy(gh.y + size / 2);
    g.save();
    g.translate(gx, gy);
    g.rotate(gh.rot);
    g.scale(1, gh.gravity === -1 && gh.mode !== 'runner' ? -1 : 1);
    g.globalAlpha = (0.2 + 0.7 * k) * this.ghostFade;
    g.globalCompositeOperation = 'source-over';
    g.fillStyle = 'rgba(180,140,255,0.12)';
    g.strokeStyle = GHOST_COLOR;
    g.lineWidth = Math.max(1.5, s * 0.06);
    g.setLineDash([Math.max(2, s * 0.14), Math.max(2, s * 0.1)]);
    this.bodyPath(gh.mode, half);
    g.fill();
    g.stroke();
    g.setLineDash([]);
    g.restore();
    // a small tag of its own, once it has separated from you
    if (k > 0.25) {
      g.globalAlpha = Math.min(1, (k - 0.25) * 2.5) * 0.9 * this.ghostFade;
      g.font = `800 ${Math.max(9, Math.round(s * 0.32))}px system-ui, sans-serif`;
      g.textAlign = 'center';
      g.textBaseline = 'bottom';
      g.fillStyle = GHOST_COLOR;
      g.fillText('GHOST', gx, gy - half * 1.25 * (gh.gravity === -1 ? -1 : 1));
    }
    g.globalAlpha = 1;
  }

  /** Body outline path for a mode (current transform, centred). */
  private bodyPath(mode: PlayMode, half: number, fang = false, prism = false): void {
    const g = this.g;
    g.beginPath();
    switch (mode) {
      case 'runner':
        if (prism) {
          for (let i = 0; i < 6; i++) {
            const a = (i / 6) * Math.PI * 2;
            if (i === 0) g.moveTo(Math.cos(a) * half * 1.1, Math.sin(a) * half * 1.1);
            else g.lineTo(Math.cos(a) * half * 1.1, Math.sin(a) * half * 1.1);
          }
          g.closePath();
        } else if (fang) {
          g.moveTo(-half, half);
          g.lineTo(-half, -half * 0.7);
          for (let i = 0; i < 4; i++) {
            g.lineTo(-half + (i + 0.5) * half * 0.5, -half * 1.15);
            g.lineTo(-half + (i + 1) * half * 0.5, -half * 0.7);
          }
          g.lineTo(half, half);
          g.closePath();
        } else roundRect(g, -half, -half, half * 2, half * 2, half * 0.22);
        break;
      case 'jet':
        g.moveTo(half * 1.25, 0);
        g.lineTo(-half * 0.9, -half * 0.8);
        g.lineTo(-half * 0.5, 0);
        g.lineTo(-half * 0.9, half * 0.8);
        g.closePath();
        break;
      case 'flip':
        g.arc(0, 0, half, 0, Math.PI * 2);
        break;
      case 'zig':
        g.moveTo(half * 1.2, 0);
        g.lineTo(-half * 0.8, -half * 0.75);
        g.lineTo(-half * 0.8, half * 0.75);
        g.closePath();
        break;
      default:
        g.ellipse(0, half * 0.15, half * 1.1, half * 0.45, 0, 0, Math.PI * 2);
        break;
    }
  }

  private drawTrail(v: ViewState, wx: (x: number) => number, wy: (y: number) => number, s: number, core: string): void {
    if (this.trailN <= 2) return;
    const tk = this.trailKind;
    if (tk === 'sparks' || tk === 'pixels') return;
    const g = this.g;
    const p = v.player;
    g.globalCompositeOperation = 'lighter';
    g.lineCap = 'round';
    g.lineJoin = 'round';
    if (tk === 'comet') {
      for (let k = 0; k < this.trailN; k += 2) {
        const idx = (this.trailHead - 1 - k + TRAIL) % TRAIL;
        const f = 1 - k / this.trailN;
        this.drawGlow(core, wx(this.trail[idx * 2]), wy(this.trail[idx * 2 + 1]), s * (0.2 + 0.5 * f), 0.5 * f);
      }
    } else if (tk === 'chord') {
      // three stacked beams, one per chord tone
      const tones = [core, '#ffffff', COLORS.perfect];
      for (let c = 0; c < 3; c++) {
        g.strokeStyle = tones[c];
        g.lineWidth = Math.max(1.5, s * 0.08);
        g.globalAlpha = 0.6;
        const off = (c - 1) * s * p.size * 0.3;
        g.beginPath();
        for (let k = 0; k < this.trailN; k++) {
          const idx = (this.trailHead - 1 - k + TRAIL) % TRAIL;
          const x = wx(this.trail[idx * 2]);
          const y = wy(this.trail[idx * 2 + 1]) + off * (1 - k / this.trailN * 0.5);
          if (k === 0) g.moveTo(x, y);
          else g.lineTo(x, y);
        }
        g.stroke();
      }
    } else if (tk === 'static') {
      // crackling noise that settles on the beat
      const amp = s * 0.35 * (1 - this.beatEnv * 0.8);
      g.fillStyle = core;
      for (let k = 0; k < this.trailN; k += 2) {
        const idx = (this.trailHead - 1 - k + TRAIL) % TRAIL;
        const f = 1 - k / this.trailN;
        const j = Math.sin(k * 12.9898 + Math.floor(v.realTime * 30) * 78.233) * 43758.5453;
        const jx = (j - Math.floor(j) - 0.5) * amp;
        const jy = (((j * 7) % 1) - 0.5) * amp * 2;
        g.globalAlpha = 0.8 * f;
        const sz = Math.max(1.5, s * 0.1 * f);
        g.fillRect(wx(this.trail[idx * 2]) + jx, wy(this.trail[idx * 2 + 1]) + jy, sz, sz);
      }
    } else if (tk === 'aurora') {
      // a slow curtain of colour hanging below the path
      for (let k = 0; k < this.trailN; k += 2) {
        const idx = (this.trailHead - 1 - k + TRAIL) % TRAIL;
        const f = 1 - k / this.trailN;
        const h = (v.realTime * 0.05 + k * 0.006) % 1;
        g.fillStyle = hslHex(160 + h * 160, 0.9, 0.55);
        g.globalAlpha = 0.16 * f;
        const x = wx(this.trail[idx * 2]);
        const y = wy(this.trail[idx * 2 + 1]);
        const hh = s * (1.4 + 0.5 * Math.sin(v.realTime * 1.5 + k * 0.2));
        g.fillRect(x - s * 0.2, y - hh * 0.3, s * 0.4, hh);
      }
    } else if (tk === 'rainbow') {
      g.lineWidth = s * p.size * 0.3;
      g.globalAlpha = 0.55;
      const seg = Math.ceil(this.trailN / RAINBOW.length);
      for (let c = 0; c < RAINBOW.length; c++) {
        g.strokeStyle = RAINBOW[(c + Math.floor(v.realTime * 6)) % RAINBOW.length];
        g.beginPath();
        for (let k = c * seg; k <= Math.min(this.trailN - 1, (c + 1) * seg); k++) {
          const idx = (this.trailHead - 1 - k + TRAIL) % TRAIL;
          const x = wx(this.trail[idx * 2]);
          const y = wy(this.trail[idx * 2 + 1]);
          if (k === c * seg) g.moveTo(x, y);
          else g.lineTo(x, y);
        }
        g.stroke();
      }
    } else {
      const laser = tk === 'laser';
      for (let pass = 0; pass < 2; pass++) {
        g.strokeStyle = pass ? '#ffffff' : core;
        g.lineWidth = pass ? Math.max(1, s * (laser ? 0.05 : 0.07)) : s * p.size * (laser ? 0.12 : p.mode === 'zig' || p.mode === 'jet' ? 0.4 : 0.28);
        g.globalAlpha = pass ? (laser ? 0.9 : 0.45) : 0.32;
        g.beginPath();
        for (let k = 0; k < this.trailN; k++) {
          const idx = (this.trailHead - 1 - k + TRAIL) % TRAIL;
          const x = wx(this.trail[idx * 2]);
          const y = wy(this.trail[idx * 2 + 1]);
          if (k === 0) g.moveTo(x, y);
          else g.lineTo(x, y);
        }
        g.stroke();
      }
    }
    g.globalCompositeOperation = 'source-over';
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
        case PShape.Square: {
          g.fillStyle = col;
          const c = Math.cos(P.rot[i]);
          const sn = Math.sin(P.rot[i]);
          g.setTransform(c, sn, -sn, c, x, y);
          g.fillRect(-r, -r, r * 2, r * 2);
          g.setTransform(1, 0, 0, 1, 0, 0);
          break;
        }
        case PShape.Line:
          g.strokeStyle = col;
          g.lineWidth = Math.max(1, r * 0.6);
          g.beginPath();
          g.moveTo(x, y);
          g.lineTo(x - P.vx[i] * s * 0.03, y + P.vy[i] * s * 0.03);
          g.stroke();
          break;
        case PShape.Ring: {
          // expanding shockwave: size = start radius, vr = expansion (tiles/s)
          const k = 1 - a;
          g.strokeStyle = col;
          g.lineWidth = Math.max(1, s * 0.08 * a);
          g.beginPath();
          g.arc(x, y, r + P.vr[i] * k * P.max[i] * s, 0, Math.PI * 2);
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

  /**
   * Timing guide: a takeoff bar at each upcoming cue and two arrows that meet
   * on it exactly on the cue's beat (at most 3, app-built; ring cues excluded).
   */
  private drawGuide(v: ViewState, wx: (x: number) => number, wy: (y: number) => number, s: number): void {
    const gv = v.guide;
    if (!gv || !gv.n) return;
    const g = this.g;
    g.globalCompositeOperation = 'lighter';
    // never a circle (circles mean "tap while inside": rings). A takeoff bar on the
    // player's floor and two arrows that slide in and meet on it on the cue's beat.
    g.lineCap = 'round';
    g.lineJoin = 'round';
    for (let i = 0; i < gv.n; i++) {
      const c = gv.cues[i];
      const d = c.beat - v.beat; // beats until the cue
      if (d < -0.3 || d > 3) continue;
      const x = wx(c.x);
      const fy = wy(c.y - 0.5);
      const col = c.release ? this.palTo.accent2 : '#ffffff';
      const k = c.strong ? 1 : 0.65;
      const fade = d > 0 ? Math.min(1, (3 - d) / 1.2) : Math.max(0, 1 + d / 0.3);
      g.strokeStyle = col.startsWith('#') ? col : '#ffffff';
      g.fillStyle = g.strokeStyle;
      g.globalAlpha = 0.55 * k * fade;
      g.fillRect(x - s * 0.42, fy - s * 0.09, s * 0.84, s * 0.09);
      const gap = s * (0.32 + 1.1 * Math.max(0, Math.min(2, d)));
      const ay = fy - s * (c.release ? 0.9 : 0.42);
      const h = s * 0.16;
      const w = s * 0.13;
      g.globalAlpha = (d > 0 ? 0.3 + 0.6 * (1 - Math.min(1, d / 2)) : 1) * k * fade;
      g.lineWidth = Math.max(2, s * (c.strong ? 0.1 : 0.07));
      g.beginPath();
      g.moveTo(x - gap - w, ay - h);
      g.lineTo(x - gap + w, ay);
      g.lineTo(x - gap - w, ay + h);
      g.moveTo(x + gap + w, ay - h);
      g.lineTo(x + gap - w, ay);
      g.lineTo(x + gap + w, ay + h);
      g.stroke();
    }
    g.lineCap = 'butt';
    g.globalAlpha = 1;
    g.globalCompositeOperation = 'source-over';
  }

  private drawPopups(wx: (x: number) => number, wy: (y: number) => number, s: number, dt: number): void {
    const g = this.g;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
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
      g.font = `italic 900 ${Math.round(size)}px system-ui, sans-serif`;
      g.globalAlpha = a * 0.5;
      g.fillStyle = '#000000';
      g.fillText(p.text, x + size * 0.06, y + size * 0.06);
      g.globalAlpha = a;
      g.fillStyle = p.color;
      g.fillText(p.text, x, y);
    }
    // the one screen banner: under the top HUD (low when the player is up there), fitted to the width
    const b = this.banners.update(dt);
    this.lastBanner = null;
    if (b) {
      const k = b.age / b.life;
      const a0 = k < 0.15 ? k / 0.15 : k < 0.7 ? 1 : 1 - (k - 0.7) / 0.3;
      let size = Math.min(this.W * 0.075, this.H * 0.1, 72) * b.size;
      g.font = `italic 900 ${Math.round(size)}px system-ui, sans-serif`;
      // fitted between the HUD columns
      const maxW = this.W * (this.W < 600 ? 0.9 : 0.62);
      const w = g.measureText(b.text).width;
      if (w > maxW) {
        size *= maxW / w;
        g.font = `italic 900 ${Math.round(size)}px system-ui, sans-serif`;
      }
      const x = this.W * (0.5 + (k - 0.5) * 0.04);
      const y = bannerY(this.playerFromTop, this.W, this.H, size);
      const a = a0 * bannerFade(this.ceilFromTop, y + size * 0.6);
      this.lastBanner = { text: b.text, y, h: size, playerY: this.playerFromTop * this.H };
      g.globalAlpha = a * 0.45;
      g.fillStyle = '#000000';
      g.fillText(b.text, x + size * 0.05, y + size * 0.05);
      g.globalCompositeOperation = 'lighter';
      g.globalAlpha = a * 0.85;
      g.fillStyle = b.color;
      g.fillText(b.text, x, y);
      g.globalCompositeOperation = 'source-over';
    }
    g.globalAlpha = 1;
  }

  private drawOverlay(v: ViewState): void {
    const g = this.g;
    const W = this.W;
    const H = this.H;
    if (v.overdrive || v.hypeLevel >= 3) {
      const a = (v.overdrive ? 0.5 : 0.2) * (0.6 + 0.4 * this.beatEnv);
      g.globalCompositeOperation = 'lighter';
      const t = Math.max(4, H * 0.012);
      g.globalAlpha = a;
      g.fillStyle = v.overdrive ? COLORS.overdrive : this.palTo.accent2;
      g.fillRect(0, 0, W, t);
      g.fillRect(0, H - t, W, t);
      g.globalCompositeOperation = 'source-over';
    }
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
    if (this.quality !== 'low') g.drawImage(this.vignette, 0, 0, W, H);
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
  }
}

// ---------------------------------------------------------------- utilities

function frac(x: number): number {
  return x - Math.floor(x);
}

function mod(a: number, m: number): number {
  return ((a % m) + m) % m;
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

function starPath(g: CanvasRenderingContext2D, r: number, rot: number): void {
  g.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = rot + (i / 10) * Math.PI * 2 - Math.PI / 2;
    const rr = i % 2 ? r * 0.45 : r;
    if (i === 0) g.moveTo(Math.cos(a) * rr, Math.sin(a) * rr);
    else g.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
  }
  g.closePath();
}

function noise1(t: number): number {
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

