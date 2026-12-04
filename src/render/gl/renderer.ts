/**
 * WebGL2 renderer (med / high / ultra tiers; also runs a cheap 'low' mode if
 * the app drops quality at run time). Raw WebGL2, no libraries.
 *
 * Frame:
 *   1. events -> GPU particle emitters + feel state (shake, punch, flash...)
 *   2. scene pass into an HDR target at the governor's internal resolution:
 *      background show (one fullscreen shader) -> ambient field particles ->
 *      back particles -> instanced SDF batch (ground, level objects, player)
 *      -> front particles -> in-world text
 *   3. bloom: soft-threshold prefilter + dual-filter down/up chain
 *   4. composite: chroma split, radial speed blur, speed lines, ACES tone
 *      map, flash/inversion (rate limited), scanlines, vignette, grain
 *
 * Budgets scale with the tier and a frame-time governor (resolution, bloom
 * levels, particle limit, background detail). Context loss: waits for a
 * restore, then falls back to the Canvas 2D renderer on a fresh canvas.
 */
import { ghostSplit } from '../ghost';
import type { SimEvent } from '../../sim/events';
import { beatBlockStateAt, boltPosAt, corridorAtX, crusherStateAt, pulseStateAt, motionOffset, type LevelObject, type PlayMode, type PortalObj } from '../../sim/level';
import { BossTracker, type BossPose } from '../boss';
import { xAtBeat } from '../../sim/timeline';
import { Canvas2DRenderer } from '../canvas2d/renderer';
import { COLORS, hexToF, hslHex, skinId, themeFor, trailId, type Palette, type SkinId, type Theme, type TrailId } from '../palette';
import type { Quality, Renderer, RenderStats, ViewState } from '../types';
import { ShapeBatch } from './batch';
import { Emitters, emitEvent, K, rgbOf, STREAK_K, type FxHost, type RGB } from './fx';
import { compile, createTarget, deleteTarget, pickFormat, type Program, type Target, type TargetFormat } from './glutil';
import { GpuParticles } from './particles';
import {
  BG_FS, BLOOM_DOWN_FS, BLOOM_PRE_FS, BLOOM_UP_FS, COMPOSITE_FS, COPY_FS, FIELD_FS, FIELD_VS, FULLSCREEN_VS,
  PARTICLE_FS, PARTICLE_VS, Shape, SHAPE_FS, SHAPE_VS,
} from './shaders';
import { TextAtlas } from './text';
import { BANNER_PRI, BannerQueue, bannerFade, bannerY } from '../banner';

interface Tier {
  dprCap: number;
  /** Max internal scene pixels (the governor scales below this). */
  maxPx: number;
  bloom: number;
  particles: number;
  field: number;
  lasers: number;
  layers: number;
  fx: number;
  chroma: boolean;
}

const TIERS: Record<Quality, Tier> = {
  low: { dprCap: 1, maxPx: 0.6e6, bloom: 2, particles: 4096, field: 250, lasers: 3, layers: 1, fx: 0.35, chroma: false },
  med: { dprCap: 1.5, maxPx: 1.6e6, bloom: 4, particles: 8192, field: 700, lasers: 6, layers: 2, fx: 0.6, chroma: true },
  high: { dprCap: 2, maxPx: 3.7e6, bloom: 5, particles: 24576, field: 1800, lasers: 10, layers: 3, fx: 1, chroma: true },
  ultra: { dprCap: 3, maxPx: 8.5e6, bloom: 6, particles: 163840, field: 6000, lasers: 14, layers: 3, fx: 4, chroma: true },
};

const WEATHER_KIND: Record<string, number> = { dust: 0, embers: 1, rain: 2, sparks: 3, data: 4, ash: 5 };
const SUN_KIND: Record<string, number> = { stripes: 0, ring: 1, eclipse: 2, core: 3 };
const MODE_LABEL: Record<PlayMode, string> = { runner: 'RUN', jet: 'JET', flip: 'FLIP', zig: 'ZIG', hop: 'HOP' };

interface Popup {
  active: boolean;
  text: string;
  col: RGB;
  x: number;
  y: number;
  age: number;
  life: number;
  size: number;
  /** screen-space (fractions of the view) instead of world */
  screen: boolean;
  big: boolean;
}

const POPUPS = 24;
/** The race ghost's own colour (lavender; never used for gameplay). */
const GHOST_COL = new Float32Array([0.71, 0.55, 1.0]);
const GHOSTS = 8;
const TRAIL_N = 40;

function easeOutBack(t: number): number {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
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

/** Palette as packed floats: skyTop, skyBottom, horizon, accent, accent2, ground, hazard. */
function palF(p: Palette): Float32Array {
  const out = new Float32Array(21);
  hexToF(p.skyTop, out, 0);
  hexToF(p.skyBottom, out, 3);
  hexToF(p.horizon, out, 6);
  hexToF(p.accent, out, 9);
  hexToF(p.accent2, out, 12);
  hexToF(p.ground, out, 15);
  hexToF(p.hazard, out, 18);
  return out;
}

export class GLRenderer implements Renderer {
  readonly kind = 'webgl2';
  private canvas!: HTMLCanvasElement;
  private gl!: WebGL2RenderingContext;
  private quality: Quality = 'high';
  private tier: Tier = TIERS.high;
  private cssW = 1;
  private cssH = 1;
  private dprIn = 1;
  private W = 1;
  private H = 1;
  private SW = 1;
  private SH = 1;
  // resources
  private fmt!: TargetFormat;
  private hdr = false;
  private pShape!: Program;
  private pPart!: Program;
  private pField!: Program;
  private pBg!: Program;
  private pPre!: Program;
  private pDown!: Program;
  private pUp!: Program;
  private pComp!: Program;
  private pCopy!: Program;
  private emptyVao!: WebGLVertexArrayObject;
  private scene: Target | null = null;
  private bloom: Target[] = [];
  private batch!: ShapeBatch;
  private textBatch!: ShapeBatch;
  private front!: GpuParticles;
  private back!: GpuParticles;
  private atlas!: TextAtlas;
  // lifecycle
  private lost = false;
  private lostAt = 0;
  private fallback: Canvas2DRenderer | null = null;
  private fallbackCanvas: HTMLCanvasElement | null = null;
  private onLost = (e: Event) => { e.preventDefault(); this.lost = true; this.lostAt = performance.now(); };
  private onRestored = () => { try { this.initResources(); this.lost = false; } catch { /* fall back on next frame */ } };
  // theme / palette
  private theme: Theme = themeFor('');
  private themeLevel = '';
  private palFrom = new Float32Array(21);
  private palTo = new Float32Array(21);
  private pal = new Float32Array(21);
  private palT = 1;
  private shardCol = new Float32Array(3);
  // feel state
  private serial = -1;
  private fxNow = 0;
  private trauma = 0;
  private flash = 0;
  private flashCol = new Float32Array(3);
  private invert = 0;
  private lastStrongFlash = -10;
  private zoomPunch = 0;
  private chroma = 0;
  private hitstop = 0;
  private beatEnv = 0;
  private barEnv = 0;
  private speedLines = 0;
  private drop = 0;
  private strobe = 0;
  private lineFlash = 0;
  private exposurePulse = 0;
  private sx = 1;
  private sy = 1;
  private svx = 0;
  private svy = 0;
  private rot = 0;
  private rotFrom = 0;
  private rotTo = 0;
  private rotSnapT = 1;
  private wasGrounded = true;
  /** Beat-flourish spin: extra rotation easing from a full turn to 0. */
  private spin = 0;
  private spinT = 1;
  private boss = new BossTracker();
  private alpha = 1;
  private spawnT = 0;
  private eq = new Float32Array(24);
  private eqTarget = new Float32Array(24);
  // player history
  private ghosts = new Float32Array(GHOSTS * 6);
  private ghostN = 0;
  private ghostHead = 0;
  private ghostAcc = 0;
  private trail = new Float32Array(TRAIL_N * 2);
  private trailN = 0;
  private trailHead = 0;
  private trailAcc = 0;
  private popups: Popup[] = [];
  /** One screen banner at a time (merged / queued, src/render/banner.ts). */
  private banners = new BannerQueue<RGB>();
  private judged = new Map<number, number>();
  private judgedCol = new Map<number, RGB>();
  private emitters = new Emitters();
  private host: FxHost;
  private playerCol = new Float32Array(3);
  /** Post-FX scale from ViewState.settings.fxIntensity. */
  private fxK = 0.8;
  /** Gameplay band (uv y0, y1) for background dimming and post-FX protection. */
  private band = new Float32Array(2);
  private accentF = new Float32Array(3);
  private accent2F = new Float32Array(3);
  private horizonF = new Float32Array(3);
  private hazardF = new Float32Array(3);
  private hueCache = { hue: -999, col: new Float32Array(3) };
  private skin: SkinId = 'core';
  private trailKind: TrailId = 'ribbon';
  // governor
  private resScale = 1;
  private govLevel = 0;
  private bloomLevels = 0;
  private fieldCount = 0;
  private lasers = 0;
  private frameMs = 16.7;
  private refreshHz = 60;
  private dtSamples = new Float32Array(90);
  private dtN = 0;
  private slowFor = 0;
  private fastFor = 0;
  private govCooldown = 0;
  // stats
  private st: RenderStats = {
    kind: 'webgl2', quality: 'high', drawCalls: 0, instances: 0, particles: 0, jsMs: 0, jsMsAvg: 0,
    resScale: 1, bloomLevels: 0, particleBudget: 0, refreshHz: 60, frameMs: 16.7,
  };
  private calls = 0;
  private inst = 0;
  // view transform (per frame)
  private camX = 0;
  private camY = 0;
  private scaleX = 1;
  private scaleY = 1;
  private shakeX = 0;
  private shakeY = 0;
  private pxPerTile = 1;
  private viewW = 1;
  private viewH = 1;

  constructor() {
    this.host = {
      now: 0, scale: 1, front: null as unknown as GpuParticles, back: null as unknown as GpuParticles,
      playerCol: this.playerCol, accent: this.accentF, accent2: this.accent2F, horizon: this.horizonF, hazard: this.hazardF,
      shard: this.shardCol, reducedMotion: false,
    };
    for (let i = 0; i < POPUPS; i++) this.popups.push({ active: false, text: '', col: K.white, x: 0, y: 0, age: 0, life: 1, size: 1, screen: false, big: false });
  }

  // ------------------------------------------------------------------ lifecycle

  init(canvas: HTMLCanvasElement, quality: Quality): boolean {
    let gl: WebGL2RenderingContext | null = null;
    try {
      gl = canvas.getContext('webgl2', {
        alpha: false, antialias: false, depth: false, stencil: false, premultipliedAlpha: true,
        preserveDrawingBuffer: false, powerPreference: 'high-performance',
      }) as WebGL2RenderingContext | null;
    } catch {
      gl = null;
    }
    if (!gl) return false;
    this.canvas = canvas;
    this.gl = gl;
    this.quality = quality;
    this.tier = TIERS[quality];
    try {
      this.initResources();
    } catch (err) {
      console.warn('[render] WebGL2 init failed, falling back', err);
      return false;
    }
    canvas.addEventListener('webglcontextlost', this.onLost, false);
    canvas.addEventListener('webglcontextrestored', this.onRestored, false);
    return true;
  }

  private initResources(): void {
    const gl = this.gl;
    const f = pickFormat(gl);
    this.fmt = f.fmt;
    this.hdr = f.hdr;
    this.pShape = compile(gl, SHAPE_VS, SHAPE_FS, 'shape');
    this.pPart = compile(gl, PARTICLE_VS, PARTICLE_FS, 'particles');
    this.pField = compile(gl, FIELD_VS, FIELD_FS, 'field');
    this.pBg = compile(gl, FULLSCREEN_VS, BG_FS, 'bg');
    this.pPre = compile(gl, FULLSCREEN_VS, BLOOM_PRE_FS, 'bloomPre');
    this.pDown = compile(gl, FULLSCREEN_VS, BLOOM_DOWN_FS, 'bloomDown');
    this.pUp = compile(gl, FULLSCREEN_VS, BLOOM_UP_FS, 'bloomUp');
    this.pComp = compile(gl, FULLSCREEN_VS, COMPOSITE_FS, 'composite');
    this.pCopy = compile(gl, FULLSCREEN_VS, COPY_FS, 'copy');
    this.emptyVao = gl.createVertexArray()!;
    this.batch = new ShapeBatch(gl, 6000);
    this.textBatch = new ShapeBatch(gl, 256);
    if (this.atlas) this.atlas.restore(gl);
    else this.atlas = new TextAtlas(gl);
    this.scene = null;
    this.bloom = [];
    this.allocParticles();
    this.applyTier();
  }

  private allocParticles(): void {
    this.front?.dispose();
    this.back?.dispose();
    const n = this.tier.particles;
    this.front = new GpuParticles(this.gl, Math.round(n * 0.7));
    this.back = new GpuParticles(this.gl, Math.round(n * 0.3));
    this.host.front = this.front;
    this.host.back = this.back;
  }

  setQuality(q: Quality): void {
    if (this.fallback) {
      this.fallback.setQuality(q);
      return;
    }
    if (q === this.quality) return;
    this.quality = q;
    this.tier = TIERS[q];
    this.govLevel = 0;
    if (this.gl && !this.lost) {
      this.allocParticles();
      this.applyTier();
    }
  }

  resize(cssW: number, cssH: number, dpr: number): void {
    this.cssW = cssW;
    this.cssH = cssH;
    this.dprIn = dpr;
    if (this.fallback) {
      this.fallback.resize(cssW, cssH, dpr);
      return;
    }
    this.applyTier();
  }

  /** Recompute sizes and budgets from tier + governor level; (re)allocate targets. */
  private applyTier(): void {
    if (!this.gl || this.lost) return;
    const t = this.tier;
    const dpr = Math.min(this.dprIn, t.dprCap);
    this.W = Math.max(1, Math.round(this.cssW * dpr));
    this.H = Math.max(1, Math.round(this.cssH * dpr));
    if (this.canvas.width !== this.W) this.canvas.width = this.W;
    if (this.canvas.height !== this.H) this.canvas.height = this.H;
    const g = this.govLevel;
    const px = this.W * this.H;
    const base = Math.min(1, Math.sqrt(t.maxPx / px));
    this.resScale = Math.max(0.4, base * Math.pow(0.85, g));
    this.bloomLevels = Math.max(1, t.bloom - Math.floor((g + 1) / 2));
    const lim = Math.max(0.2, Math.pow(0.65, Math.floor(g / 2)));
    this.front.limit = lim;
    this.back.limit = lim;
    this.host.scale = t.fx * lim;
    this.fieldCount = Math.round(t.field * Math.pow(0.7, g));
    this.lasers = Math.max(2, t.lasers - g);
    const sw = Math.max(1, Math.round(this.W * this.resScale));
    const sh = Math.max(1, Math.round(this.H * this.resScale));
    if (!this.scene || this.scene.w !== sw || this.scene.h !== sh || this.bloom.length !== this.bloomLevels) {
      const gl = this.gl;
      deleteTarget(gl, this.scene);
      for (const b of this.bloom) deleteTarget(gl, b);
      this.scene = createTarget(gl, sw, sh, this.fmt);
      this.bloom = [];
      let bw = sw >> 1;
      let bh = sh >> 1;
      for (let i = 0; i < this.bloomLevels && bw >= 2 && bh >= 2; i++) {
        this.bloom.push(createTarget(gl, bw, bh, this.fmt));
        bw >>= 1;
        bh >>= 1;
      }
    }
    this.SW = sw;
    this.SH = sh;
  }

  dispose(): void {
    if (this.canvas) {
      this.canvas.removeEventListener('webglcontextlost', this.onLost);
      this.canvas.removeEventListener('webglcontextrestored', this.onRestored);
    }
    this.fallback?.dispose();
    this.fallbackCanvas?.remove();
    if (!this.gl || this.lost) return;
    const gl = this.gl;
    this.batch?.dispose();
    this.textBatch?.dispose();
    this.front?.dispose();
    this.back?.dispose();
    this.atlas?.dispose();
    deleteTarget(gl, this.scene);
    for (const b of this.bloom) deleteTarget(gl, b);
    for (const p of [this.pShape, this.pPart, this.pField, this.pBg, this.pPre, this.pDown, this.pUp, this.pComp, this.pCopy]) if (p) gl.deleteProgram(p.prog);
  }

  stats(): RenderStats {
    if (this.fallback) {
      const s = this.fallback.stats();
      return { ...s, kind: 'webgl2->canvas2d' };
    }
    return this.st;
  }

  private makeFallback(): void {
    const old = this.canvas;
    const c = document.createElement('canvas');
    c.className = old.className;
    c.setAttribute('aria-label', old.getAttribute('aria-label') ?? '');
    c.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:block;touch-action:none;';
    old.style.visibility = 'hidden';
    old.after(c);
    const r = new Canvas2DRenderer();
    r.init(c, this.quality === 'ultra' ? 'med' : this.quality);
    r.resize(this.cssW, this.cssH, this.dprIn);
    this.fallback = r;
    this.fallbackCanvas = c;
  }

  // ------------------------------------------------------------------ frame

  render(v: ViewState, alpha: number, events: readonly SimEvent[]): void {
    if (this.fallback) {
      this.fallback.render(v, alpha, events);
      return;
    }
    if (this.lost || this.gl.isContextLost()) {
      if (!this.lost) {
        this.lost = true;
        this.lostAt = performance.now();
      }
      if (performance.now() - this.lostAt > 1500) this.makeFallback();
      return;
    }
    const tStart = performance.now();
    const gl = this.gl;
    this.alpha = alpha;
    const dt = Math.min(0.05, Math.max(0, v.dt));
    this.calls = 0;
    this.inst = 0;
    if (v.level.id !== this.themeLevel) this.setTheme(v);
    if (v.runSerial !== this.serial) this.resetRun(v);
    this.updateCosmetics(v);
    const reduced = v.settings.reducedFlash || !!v.reducedMotion;
    this.host.reducedMotion = reduced;
    this.host.burstK = 0.55 + 0.45 * Math.max(0, Math.min(1, v.settings.fxIntensity ?? 0.8));

    // fx clock (frozen during hit-stop so the burst hangs for a beat)
    const frozen = this.hitstop > 0;
    if (frozen) this.hitstop--;
    else this.fxNow += dt;
    this.host.now = this.fxNow;

    // palette crossfade
    this.palT = Math.min(1, this.palT + dt / 0.45);
    const pt = this.palT < 0.5 ? 2 * this.palT * this.palT : 1 - Math.pow(-2 * this.palT + 2, 2) / 2;
    for (let i = 0; i < 21; i++) this.pal[i] = this.palFrom[i] + (this.palTo[i] - this.palFrom[i]) * pt;
    for (let i = 0; i < 3; i++) {
      this.accentF[i] = this.pal[9 + i];
      this.accent2F[i] = this.pal[12 + i];
      this.horizonF[i] = this.pal[6 + i];
      this.hazardF[i] = this.pal[18 + i];
    }

    this.boss.events(v, events);
    for (const e of events) this.onEvent(v, e, reduced);
    this.emitters.update(this.host, v, dt, this.trailKind, this.theme.weather === 'rain');

    // envelopes
    this.beatEnv *= Math.exp(-dt / 0.14);
    this.barEnv *= Math.exp(-dt / 0.3);
    this.trauma = Math.max(0, this.trauma - 1.3 * dt);
    this.flash = Math.max(0, this.flash - dt * 7);
    this.invert = Math.max(0, this.invert - dt * 7);
    this.zoomPunch *= Math.exp(-dt / 0.12);
    this.chroma *= Math.exp(-dt / 0.12);
    this.speedLines = Math.max(0, this.speedLines - dt * 1.2);
    this.strobe *= Math.exp(-dt / 0.06);
    this.lineFlash *= Math.exp(-dt / 0.08);
    this.exposurePulse *= Math.exp(-dt / 0.15);
    const dropTarget = v.section.kind === 'drop' ? 1 : v.overdrive ? 0.8 : 0;
    this.drop += (dropTarget - this.drop) * Math.min(1, dt * 2.5);
    this.updateEq(v, dt);

    // camera transform
    const cam = v.camera;
    const shake = v.settings.shake * this.trauma * this.trauma;
    // one knob for post FX (Settings 'Effects intensity'); 1 = the full show
    this.fxK = Math.max(0, Math.min(1, v.settings.fxIntensity ?? 0.8));
    const zoom = 1 + (this.zoomPunch + 0.012 * this.beatEnv * (reduced ? 0.3 : 1) + (v.overdrive ? 0.01 : 0)) * this.fxK;
    this.viewW = cam.viewW / zoom;
    this.viewH = cam.viewH / zoom;
    this.camX = cam.x;
    this.camY = cam.y;
    this.scaleX = 2 / this.viewW;
    this.scaleY = 2 / this.viewH;
    const maxOff = 0.035;
    this.shakeX = shake * maxOff * noise1(this.fxNow * 31) * 2 * (this.H / this.W);
    this.shakeY = shake * maxOff * noise1(this.fxNow * 29 + 17) * 2;
    this.pxPerTile = this.SH / this.viewH;
    // gameplay band on screen (uv y): floor to well above the jump apex, around the player
    const by0 = Math.min(0, v.player.y) - 1;
    const by1 = Math.max(v.player.y + 1, 0) + 4;
    this.band[0] = ((by0 - this.camY) * this.scaleY + this.shakeY + 1) * 0.5;
    this.band[1] = ((by1 - this.camY) * this.scaleY + this.shakeY + 1) * 0.5;

    this.front.upload();
    this.back.upload();

    // ---------------- scene pass
    const S = this.scene!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, S.fb);
    gl.viewport(0, 0, S.w, S.h);
    gl.disable(gl.BLEND);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
    this.drawBackground(v);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    this.drawField(v);
    // clear zone ahead of the player for particles
    this.drawParticles(this.back, v, 0.3, 0.5, true);
    this.buildWorld(v, dt, frozen);
    this.useShape();
    this.inst += this.batch.flush();
    this.calls++;
    this.drawParticles(this.front, v, 0.15, 0.7);
    // the player always reads on top of the particle storm (outline + body, one extra draw)
    if (this.drawPlayerTop(v)) {
      this.useShape();
      this.inst += this.batch.flush();
      this.calls++;
    }
    // banners belong to the run: none behind the results or the menu
    if (v.screen === 'complete' || v.screen === 'menu') this.banners.clear();
    this.buildText(v, dt);
    if (this.textBatch.n) {
      this.atlas.sync();
      this.useShape();
      this.inst += this.textBatch.flush();
      this.calls++;
    }

    // ---------------- post
    gl.disable(gl.BLEND);
    gl.bindVertexArray(this.emptyVao);
    const useBloom = this.bloom.length > 0;
    if (useBloom) this.runBloom();
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.W, this.H);
    this.composite(v, reduced, useBloom);
    gl.bindVertexArray(null);

    // stats + governor
    const js = performance.now() - tStart;
    const st = this.st;
    st.quality = this.quality;
    st.drawCalls = this.calls;
    st.instances = this.inst;
    st.particles = this.front.drawn + this.back.drawn + this.fieldCount;
    st.jsMs = js;
    st.jsMsAvg += (js - st.jsMsAvg) * 0.05;
    st.resScale = this.resScale;
    st.bloomLevels = this.bloom.length;
    st.particleBudget = Math.round((this.front.cap + this.back.cap) * this.front.limit);
    this.governor(v.dt);
    st.refreshHz = this.refreshHz;
    st.frameMs = this.frameMs;
  }

  // ------------------------------------------------------------------ state

  private setTheme(v: ViewState): void {
    this.themeLevel = v.level.id;
    this.theme = themeFor(v.level.id, v.level.song.id);
    hexToF(this.theme.shard, this.shardCol);
    const p = palF(this.theme.sections[v.section.kind]);
    this.palFrom.set(p);
    this.palTo.set(p);
    this.pal.set(p);
    this.palT = 1;
  }

  private resetRun(v: ViewState): void {
    const first = this.serial < 0;
    this.serial = v.runSerial;
    this.front.clear();
    this.back.clear();
    this.trailN = 0;
    this.ghostN = 0;
    this.judged.clear();
    for (const p of this.popups) p.active = false;
    this.banners.clear();
    this.rot = 0;
    this.rotSnapT = 1;
    this.sx = this.sy = 1;
    this.svx = this.svy = 0;
    this.trauma = 0;
    this.hitstop = 0;
    this.emitters.reset();
    const p = palF(this.theme.sections[v.section.kind]);
    this.palFrom.set(p);
    this.palTo.set(p);
    this.palT = 1;
    if (!first) {
      // respawn: particles implode into the player, grid pulses
      this.spawnT = 0;
      const cx = v.player.x;
      const cy = v.player.y + v.player.size / 2;
      const n = Math.round(40 * Math.min(3, this.host.scale) + 10);
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2;
        const r = 3.2;
        const life = 0.28;
        this.front.emit(this.fxNow, cx + Math.cos(a) * r, cy + Math.sin(a) * r, -Math.cos(a) * r / life, -Math.sin(a) * r / life, life, 0.1, 0.03, this.playerCol[0] * 2, this.playerCol[1] * 2, this.playerCol[2] * 2, 1, 2, 0, 0);
      }
      this.lineFlash = 1;
      this.beatEnv = 1;
    }
  }

  private updateCosmetics(v: ViewState): void {
    const c = v.cosmetics;
    this.skin = skinId(c?.skin);
    this.trailKind = trailId(c?.trail);
    const p = v.player;
    let src: RGB;
    if (v.overdrive) src = K.overdrive;
    else if (c && c.hue >= 0) {
      if (this.hueCache.hue !== c.hue) {
        this.hueCache.hue = c.hue;
        hexToF(hslHex(c.hue, 1, 0.6), this.hueCache.col);
      }
      src = this.hueCache.col;
    } else src = K.mode[p.mode] ?? K.great;
    if (this.skin === 'prism') {
      const h = (v.realTime * 0.25) % 1;
      this.playerCol[0] = 0.55 + 0.45 * Math.cos(6.283 * h);
      this.playerCol[1] = 0.55 + 0.45 * Math.cos(6.283 * (h - 1 / 3));
      this.playerCol[2] = 0.55 + 0.45 * Math.cos(6.283 * (h - 2 / 3));
      if (!v.overdrive) return;
    }
    this.playerCol[0] = src[0];
    this.playerCol[1] = src[1];
    this.playerCol[2] = src[2];
  }

  private popup(text: string, col: RGB, x: number, y: number, size: number, life: number, screen: boolean, big = false): void {
    let slot = this.popups[0];
    let oldest = -1;
    for (const p of this.popups) {
      if (!p.active) {
        slot = p;
        break;
      }
      if (p.age / p.life > oldest) {
        oldest = p.age / p.life;
        slot = p;
      }
    }
    // one judgement popup at a time: replace the previous one
    if (!screen && !big) for (const p of this.popups) if (p.active && !p.screen && !p.big) p.active = false;
    // one screen banner at a time (section / combo / overdrive / mode): the newest wins, no stacking
    if (screen) for (const p of this.popups) if (p.active && p.screen) p.active = false;
    slot.active = true;
    slot.text = text;
    slot.col = col;
    slot.x = x;
    slot.y = y;
    slot.size = size;
    slot.life = life;
    slot.age = 0;
    slot.screen = screen;
    slot.big = big;
    this.atlas.get(text);
  }

  /** Full-screen flash with the photosensitivity limit: strong flashes at most ~3/s. */
  private addFlash(v: ViewState, a: number, c: RGB, reduced: boolean): void {
    if (reduced) a *= 0.2;
    if (a > 0.15) {
      if (v.realTime - this.lastStrongFlash < 0.34) a = 0.12;
      else this.lastStrongFlash = v.realTime;
    }
    if (a > this.flash) {
      this.flash = a;
      this.flashCol[0] = c[0];
      this.flashCol[1] = c[1];
      this.flashCol[2] = c[2];
    }
  }

  private onEvent(v: ViewState, e: SimEvent, reduced: boolean): void {
    const p = v.player;
    emitEvent(this.host, e, v);
    switch (e.type) {
      case 'beat':
        this.beatEnv = 1;
        if (e.inBar === 0) this.barEnv = 1;
        // laser strobe on the off-beat in drops (envelope only; never above 3 Hz full-screen)
        if (!reduced && v.section.kind === 'drop' && e.inBar % 2 === 0) this.strobe = 1;
        break;
      case 'section': {
        this.palFrom.set(this.pal);
        this.palTo.set(palF(this.theme.sections[e.kind]));
        this.palT = 0;
        if (e.index > 0) {
          this.banners.push(e.name, Float32Array.from(this.accent2F), BANNER_PRI.section, 1.0, 0.08, e.t);
          this.speedLines = e.kind === 'drop' ? 1 : 0.4;
          if (e.kind === 'drop') {
            this.zoomPunch = reduced ? 0 : 0.08;
            this.chroma = reduced ? 0 : 6;
            this.addFlash(v, 0.3, this.accent2F, reduced);
            // inversion counts as a strong flash: only when the flash limiter accepted this one
            if (!reduced && this.lastStrongFlash === v.realTime) this.invert = 0.35;
            this.trauma = Math.min(1, this.trauma + 0.4);
          }
        }
        break;
      }
      case 'jump':
        this.sx = 0.74;
        this.sy = 1.3;
        this.svx = this.svy = 0;
        break;
      case 'land': {
        const k = Math.min(1, e.impact / 12);
        this.sx = 1 + 0.34 * k;
        this.sy = 1 - 0.3 * k;
        this.svx = this.svy = 0;
        this.trauma = Math.min(1, this.trauma + 0.12 * k);
        this.lineFlash = Math.max(this.lineFlash, 0.5 * k);
        break;
      }
      case 'flip':
        this.sx = 1.3;
        this.sy = 0.75;
        break;
      case 'judge': {
        if (e.cueId >= 0) {
          this.judged.set(e.cueId, 0);
          this.judgedCol.set(e.cueId, K[e.grade]);
        }
        if (e.grade === 'perfect') {
          this.zoomPunch = Math.max(this.zoomPunch, reduced ? 0 : 0.025);
          this.chroma = Math.max(this.chroma, reduced ? 0 : 2);
          this.exposurePulse = Math.max(this.exposurePulse, 0.25);
          this.trauma = Math.min(1, this.trauma + 0.06);
          this.addFlash(v, 0.08, K.perfect, reduced);
        } else if (e.grade === 'miss') {
          this.chroma = Math.max(this.chroma, reduced ? 0 : 2.5);
        }
        break;
      }
      case 'combo':
        this.banners.push(`${e.combo} COMBO`, K.perfect, BANNER_PRI.combo, 0.85, 0.065, e.t);
        this.trauma = Math.min(1, this.trauma + 0.35);
        this.hitstop = 2;
        this.chroma = Math.max(this.chroma, reduced ? 0 : 4);
        this.zoomPunch = Math.max(this.zoomPunch, reduced ? 0 : 0.04);
        break;
      case 'multiplier':
        if (e.multiplier > 1) this.popup(`x${e.multiplier}`, K.perfect, p.x - 1.6, p.y + (p.gravity === 1 ? 2.4 : -1.4), 0.95, 0.8, false, true);
        break;
      case 'overdrive':
        if (e.on) {
          this.banners.push('OVERDRIVE', K.overdrive, BANNER_PRI.overdrive, 1.1, 0.09, e.t);
          this.addFlash(v, 0.5, K.overdrive, reduced);
          if (!reduced && this.lastStrongFlash === v.realTime) this.invert = 0.4;
          this.speedLines = 1;
          this.zoomPunch = reduced ? 0 : 0.07;
          this.chroma = reduced ? 0 : 6;
          this.trauma = Math.min(1, this.trauma + 0.5);
        } else {
          this.speedLines = Math.max(this.speedLines, 0.3);
        }
        break;
      case 'collect':
        this.popup('SHARD', this.shardCol, e.x, e.y + 1.4, 0.8, 0.9, false, true);
        this.trauma = Math.min(1, this.trauma + 0.15);
        this.addFlash(v, 0.1, this.shardCol, reduced);
        break;
      case 'pad':
        this.sx = 0.7;
        this.sy = 1.35;
        break;
      case 'portal':
        this.speedLines = Math.max(this.speedLines, 0.6);
        this.chroma = Math.max(this.chroma, reduced ? 0 : 2);
        break;
      case 'mode':
        this.banners.push(MODE_LABEL[e.mode], K.mode[e.mode], BANNER_PRI.mode, 0.8, 0.06, e.t);
        this.addFlash(v, 0.18, K.mode[e.mode], reduced);
        this.rot = 0;
        this.rotSnapT = 1;
        break;
      case 'speed':
        this.banners.push(`${e.mult.toFixed(1)}x SPEED`, K.white, BANNER_PRI.speed, 0.8, 0.05, e.t);
        this.speedLines = 1;
        break;
      case 'gravity':
        this.addFlash(v, 0.12, K.ringFlip, reduced);
        break;
      case 'checkpoint':
        if (v.practice) this.popup('CHECKPOINT', K.great, e.x, 4, 0.6, 0.7, false, true);
        break;
      case 'death':
        this.trauma = 1;
        this.hitstop = 4;
        this.chroma = reduced ? 0 : 7;
        this.addFlash(v, 0.6, K.white, reduced);
        break;
      case 'complete':
        this.zoomPunch = reduced ? 0 : 0.05;
        break;
      case 'teleport':
        this.chroma = Math.max(this.chroma, reduced ? 0 : 2);
        if (e.flip) this.banners.push('FLIP', K.teleport, BANNER_PRI.mode, 0.7, 0.06, e.t);
        break;
      case 'rail':
        if (e.phase === 'launch') {
          this.zoomPunch = Math.max(this.zoomPunch, reduced ? 0 : 0.03);
          this.trauma = Math.min(1, this.trauma + 0.12);
        }
        break;
      case 'twin':
        this.banners.push(e.on ? 'TWIN' : 'SOLO', K.twin, BANNER_PRI.mode, 0.8, 0.065, e.t);
        this.chroma = Math.max(this.chroma, reduced ? 0 : 3);
        break;
      case 'boss':
        if (e.phase >= 0) this.banners.push(e.name, K.boss, BANNER_PRI.boss, 1.2, 0.075, e.t);
        if (e.phase > 0) {
          this.addFlash(v, 0.2, K.bossRage, reduced);
          this.trauma = Math.min(1, this.trauma + 0.3);
        }
        break;
      case 'bossHit':
        this.banners.push(e.defeated ? 'CODA' : `HIT ${e.n}/${e.of}`, e.defeated ? K.perfect : K.bossRage, BANNER_PRI.boss, e.defeated ? 1.6 : 0.6, e.defeated ? 0.09 : 0.06, e.t);
        this.trauma = Math.min(1, this.trauma + (e.defeated ? 0.7 : 0.25));
        this.zoomPunch = Math.max(this.zoomPunch, reduced ? 0 : e.defeated ? 0.08 : 0.03);
        this.addFlash(v, e.defeated ? 0.5 : 0.15, K.white, reduced);
        // hit-stop on every finishing blow (2 frames), a longer freeze on the last one
        this.hitstop = Math.max(this.hitstop, e.defeated ? 6 : 2);
        break;
      case 'closeCall':
        this.banners.push('CLOSE CALL', K.great, BANNER_PRI.style, 0.6, 0.05, e.t);
        this.popup('CLOSE!', K.great, p.x + 0.7, p.y + (p.gravity === 1 ? 2 : -1), 0.5, 0.55, false, true);
        this.chroma = Math.max(this.chroma, reduced ? 0 : 2.5);
        this.trauma = Math.min(1, this.trauma + 0.06);
        break;
      case 'flawless':
        this.banners.push('FLAWLESS', K.perfect, BANNER_PRI.style, 1.1, 0.07, e.t);
        this.exposurePulse = Math.max(this.exposurePulse, 0.5);
        this.addFlash(v, 0.14, K.perfect, reduced);
        break;
      case 'streak': {
        const c = STREAK_K[Math.min(STREAK_K.length - 1, e.tier - 1)];
        this.banners.push(e.name, c, BANNER_PRI.style, 1, 0.065, e.t);
        this.zoomPunch = Math.max(this.zoomPunch, reduced ? 0 : 0.03 + 0.01 * e.tier);
        this.chroma = Math.max(this.chroma, reduced ? 0 : 2 + e.tier);
        this.trauma = Math.min(1, this.trauma + 0.12 * e.tier);
        break;
      }
      case 'flourish':
        if (e.grade === 'perfect' || e.grade === 'great') {
          this.spin = Math.PI * 2 * (p.gravity === 1 ? -1 : 1);
          this.spinT = 0;
          this.sx = 1.25;
          this.sy = 1.25;
          this.svx = this.svy = 0;
          this.banners.push('FLOURISH', K.perfect, BANNER_PRI.style, 0.6, 0.05, e.t);
          this.popup(`+${e.bonus}`, K.perfect, p.x - 0.5, p.y + (p.gravity === 1 ? 1.8 : -0.8), 0.5, 0.6, false, true);
        }
        break;
      default:
        break;
    }
  }

  private updateEq(v: ViewState, dt: number): void {
    // synthesised spectrum: kick-heavy lows, hats on the off-beat, energy scales all
    const e = v.energy;
    const bp = v.beatPhase;
    const kick = Math.exp(-bp * 7);
    const hat = Math.exp(-Math.abs(bp - 0.5) * 14);
    for (let i = 0; i < 24; i++) {
      const f = i / 23;
      const n = 0.5 + 0.5 * Math.sin(v.realTime * (3 + i * 0.7) + i * 1.7) * Math.sin(v.realTime * 1.3 + i);
      const target = (kick * (1 - f) * 0.9 + hat * f * 0.6 + n * 0.35) * (0.35 + 0.65 * e) * (v.overdrive ? 1.2 : 1);
      this.eqTarget[i] = target;
      const k = target > this.eq[i] ? 1 : 1 - Math.exp(-dt / 0.12);
      this.eq[i] += (target - this.eq[i]) * k;
    }
  }

  // ------------------------------------------------------------------ passes

  private useShape(): void {
    const gl = this.gl;
    const u = this.pShape.u;
    gl.useProgram(this.pShape.prog);
    gl.uniform4f(u.u_view, this.camX, this.camY, this.scaleX, this.scaleY);
    gl.uniform2f(u.u_shake, this.shakeX, this.shakeY);
    gl.uniform1f(u.u_aa, 1 / this.pxPerTile);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.atlas.tex);
    gl.uniform1i(u.u_atlas, 0);
  }

  private drawBackground(v: ViewState): void {
    const gl = this.gl;
    const u = this.pBg.u;
    const P = this.pal;
    gl.useProgram(this.pBg.prog);
    gl.bindVertexArray(this.emptyVao);
    gl.uniform2f(u.u_res, this.SW, this.SH);
    gl.uniform4f(u.u_view, this.camX, this.camY, this.scaleX, this.scaleY);
    gl.uniform2f(u.u_shake, this.shakeX, this.shakeY);
    gl.uniform1f(u.u_pxPerTile, this.pxPerTile);
    gl.uniform1f(u.u_time, v.realTime % 1000);
    gl.uniform1f(u.u_beat, v.beat);
    gl.uniform1f(u.u_beatEnv, this.beatEnv * (v.settings.reducedFlash ? 0.3 : 1));
    gl.uniform1f(u.u_barEnv, this.barEnv);
    gl.uniform1f(u.u_barPhase, v.barPhase);
    gl.uniform1f(u.u_energy, v.energy);
    gl.uniform1f(u.u_hype, v.overdrive ? 1 : v.hype);
    gl.uniform1f(u.u_drop, this.drop);
    gl.uniform1f(u.u_sun, SUN_KIND[this.theme.sun] ?? 0);
    gl.uniform1f(u.u_skyline, this.theme.skyline);
    gl.uniform1f(u.u_lasers, Math.round(this.lasers * this.theme.lasers * (0.6 + 0.4 * this.drop + (v.overdrive ? 0.3 : 0)) * (0.5 + 0.5 * this.fxK)));
    gl.uniform1f(u.u_layers, this.tier.layers - (this.govLevel >= 4 ? 1 : 0));
    gl.uniform1fv(u.u_eq, this.eq);
    gl.uniform3f(u.u_skyTop, P[0], P[1], P[2]);
    gl.uniform3f(u.u_skyBottom, P[3], P[4], P[5]);
    gl.uniform3f(u.u_horizon, P[6], P[7], P[8]);
    gl.uniform3f(u.u_accent, P[9], P[10], P[11]);
    gl.uniform3f(u.u_accent2, P[12], P[13], P[14]);
    gl.uniform3f(u.u_ground, P[15], P[16], P[17]);
    gl.uniform1f(u.u_strobe, v.settings.reducedFlash ? 0 : this.strobe * this.fxK);
    gl.uniform3f(u.u_lane, this.band[0], this.band[1], 0.3 + 0.25 * this.drop);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindVertexArray(null);
    this.calls++;
  }

  private clearZone(v: ViewState): [number, number, number, number] {
    const p = v.player;
    return [p.x + 1.2, -0.5, this.camX + this.viewW * 0.6, Math.max(p.y + 4, this.camY + this.viewH * 0.25)];
  }

  private drawField(v: ViewState): void {
    if (this.fieldCount <= 0) return;
    const gl = this.gl;
    const u = this.pField.u;
    const P = this.pal;
    gl.useProgram(this.pField.prog);
    gl.bindVertexArray(this.emptyVao);
    gl.uniform4f(u.u_view, this.camX, this.camY, this.scaleX, this.scaleY);
    gl.uniform2f(u.u_viewSize, this.viewW, this.viewH);
    gl.uniform2f(u.u_shake, this.shakeX, this.shakeY);
    gl.uniform1f(u.u_time, this.fxNow % 3600);
    gl.uniform1f(u.u_kind, WEATHER_KIND[this.theme.weather] ?? 0);
    gl.uniform1f(u.u_beatEnv, this.beatEnv);
    gl.uniform1f(u.u_energy, v.energy);
    const w = this.theme.weather;
    if (w === 'embers' || w === 'ash') {
      gl.uniform3f(u.u_colA, 2.2, 0.9, 0.3);
      gl.uniform3f(u.u_colB, P[12] * 1.5, P[13] * 1.5, P[14] * 1.5);
    } else {
      gl.uniform3f(u.u_colA, P[9] * 1.4, P[10] * 1.4, P[11] * 1.4);
      gl.uniform3f(u.u_colB, P[12] * 1.4, P[13] * 1.4, P[14] * 1.4);
    }
    const z = this.clearZone(v);
    gl.uniform4f(u.u_clear, z[0], z[1], z[2], z[3]);
    gl.uniform1f(u.u_speed, 0);
    const count = v.settings.reducedFlash && v.reducedMotion ? Math.round(this.fieldCount * 0.3) : this.fieldCount;
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, count);
    gl.bindVertexArray(null);
    this.calls++;
    this.inst += count;
  }

  private drawParticles(ps: GpuParticles, v: ViewState, clearK: number, gain: number, wholeBand = false): void {
    const gl = this.gl;
    const u = this.pPart.u;
    gl.useProgram(this.pPart.prog);
    gl.uniform4f(u.u_view, this.camX, this.camY, this.scaleX, this.scaleY);
    gl.uniform2f(u.u_shake, this.shakeX, this.shakeY);
    gl.uniform1f(u.u_time, this.fxNow);
    gl.uniform1f(u.u_minBirth, -1e9);
    const z = this.clearZone(v);
    // back layer: the whole gameplay band (behind and ahead of the player) is kept dim, so
    // celebration bursts read as a glow behind the lane instead of a curtain over it
    if (wholeBand) {
      z[0] = this.camX - this.viewW;
      z[1] = Math.min(-1, v.player.y - 1.5);
    }
    gl.uniform4f(u.u_clear, z[0], z[1], z[2], z[3]);
    gl.uniform1f(u.u_clearK, v.screen === 'play' ? clearK : 1);
    gl.uniform1f(u.u_gain, gain);
    gl.uniform1f(u.u_sizeK, 0.8);
    this.calls += ps.draw(this.fxNow);
    this.inst += ps.drawn;
  }

  private runBloom(): void {
    const gl = this.gl;
    const S = this.scene!;
    const B = this.bloom;
    // prefilter: scene -> level 0 (half res)
    gl.useProgram(this.pPre.prog);
    gl.bindFramebuffer(gl.FRAMEBUFFER, B[0].fb);
    gl.viewport(0, 0, B[0].w, B[0].h);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, S.tex);
    gl.uniform1i(this.pPre.u.u_src, 0);
    gl.uniform2f(this.pPre.u.u_texel, 1 / S.w, 1 / S.h);
    gl.uniform1f(this.pPre.u.u_threshold, this.hdr ? 1.0 : 0.7);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    this.calls++;
    // down chain
    gl.useProgram(this.pDown.prog);
    gl.uniform1i(this.pDown.u.u_src, 0);
    for (let i = 1; i < B.length; i++) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, B[i].fb);
      gl.viewport(0, 0, B[i].w, B[i].h);
      gl.bindTexture(gl.TEXTURE_2D, B[i - 1].tex);
      gl.uniform2f(this.pDown.u.u_texel, 1 / B[i - 1].w, 1 / B[i - 1].h);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      this.calls++;
    }
    // up chain, additive into the larger level
    gl.useProgram(this.pUp.prog);
    gl.uniform1i(this.pUp.u.u_src, 0);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    for (let i = B.length - 1; i > 0; i--) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, B[i - 1].fb);
      gl.viewport(0, 0, B[i - 1].w, B[i - 1].h);
      gl.bindTexture(gl.TEXTURE_2D, B[i].tex);
      gl.uniform2f(this.pUp.u.u_texel, 0.5 / B[i].w, 0.5 / B[i].h);
      gl.uniform1f(this.pUp.u.u_weight, 0.9);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      this.calls++;
    }
    gl.disable(gl.BLEND);
  }

  private composite(v: ViewState, reduced: boolean, useBloom: boolean): void {
    const gl = this.gl;
    const u = this.pComp.u;
    gl.useProgram(this.pComp.prog);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.scene!.tex);
    gl.uniform1i(u.u_scene, 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, useBloom ? this.bloom[0].tex : this.scene!.tex);
    gl.uniform1i(u.u_bloom, 1);
    gl.activeTexture(gl.TEXTURE0);
    const hype = v.overdrive ? 1 : v.hype;
    const fxK = this.fxK;
    gl.uniform1f(u.u_bloomK, (0.32 + (0.12 * v.energy + 0.15 * hype + 0.15 * this.beatEnv * v.energy) * fxK) * (this.hdr ? 1 : 0.8));
    // gameplay band: bloom at 55% and post FX at 25% (x fxIntensity) where the player and hazards are
    gl.uniform4f(u.u_band, this.band[0], this.band[1], 0.55, 0.25 * fxK);
    gl.uniform1f(u.u_useBloom, useBloom ? 1 : 0);
    gl.uniform2f(u.u_res, this.W, this.H);
    // focus: the player on screen
    const fx = ((v.player.x - this.camX) * this.scaleX + this.shakeX + 1) * 0.5;
    const fy = ((v.player.y + 0.5 - this.camY) * this.scaleY + this.shakeY + 1) * 0.5;
    gl.uniform2f(u.u_focus, fx, fy);
    const chromaBase = this.tier.chroma && !reduced ? 0.6 + 1.2 * this.drop * this.beatEnv + (v.overdrive ? 1 : 0) : 0;
    gl.uniform1f(u.u_chroma, this.tier.chroma && !reduced ? (chromaBase + this.chroma) * fxK : 0);
    const blur = reduced ? 0 : Math.min(1, this.speedLines * 0.5 + (v.overdrive ? 0.25 : 0)) * fxK;
    gl.uniform1f(u.u_blur, this.tier.layers >= 2 ? blur : 0);
    gl.uniform1f(u.u_lines, reduced ? 0 : Math.min(0.8, this.speedLines * 0.7 + (v.overdrive ? 0.12 : 0)) * fxK);
    gl.uniform1f(u.u_vignette, 0.55 + 0.15 * (v.sinceDeath !== null ? 1 : 0));
    gl.uniform1f(u.u_scan, this.tier.layers >= 2 ? 0.06 : 0);
    const f = this.flash * 0.6 * fxK;
    gl.uniform3f(u.u_flash, this.flashCol[0] * f, this.flashCol[1] * f, this.flashCol[2] * f);
    gl.uniform1f(u.u_invert, reduced ? 0 : Math.min(0.6, this.invert) * fxK);
    gl.uniform1f(u.u_desat, v.sinceDeath !== null ? Math.min(1, v.sinceDeath * 4) : 0);
    gl.uniform1f(u.u_exposure, 1 + (this.exposurePulse + 0.1 * this.beatEnv * v.energy) * fxK);
    gl.uniform1f(u.u_time, v.realTime % 1000);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    this.calls++;
  }

  // ------------------------------------------------------------------ governor

  private governor(dtSec: number): void {
    const ms = dtSec * 1000;
    if (!(ms > 0) || ms > 120) return;
    this.frameMs += (ms - this.frameMs) * 0.08;
    // refresh estimate from the fastest sustained frames
    if (this.dtN < this.dtSamples.length) {
      this.dtSamples[this.dtN++] = ms;
      if (this.dtN === this.dtSamples.length) {
        const s = Array.from(this.dtSamples).sort((a, b) => a - b);
        const fast = s[Math.floor(s.length * 0.2)];
        const hz = 1000 / fast;
        this.refreshHz = [30, 60, 75, 90, 120, 144, 165, 240].reduce((b, x) => (Math.abs(x - hz) < Math.abs(b - hz) ? x : b), 60);
      }
      return;
    }
    if ((globalThis as { __neonGovernor?: boolean }).__neonGovernor === false) return;
    const target = 1000 / this.refreshHz;
    if (this.govCooldown > 0) {
      this.govCooldown -= ms;
      return;
    }
    if (this.frameMs > target * 1.22) {
      this.slowFor += ms;
      this.fastFor = 0;
    } else if (this.frameMs < target * 1.06) {
      this.fastFor += ms;
      this.slowFor = 0;
    } else {
      this.slowFor = Math.max(0, this.slowFor - ms);
    }
    if (this.slowFor > 700 && this.govLevel < 8) {
      this.govLevel++;
      this.slowFor = 0;
      this.govCooldown = 1200;
      this.applyTier();
    } else if (this.fastFor > 5000 && this.govLevel > 0) {
      this.govLevel--;
      this.fastFor = 0;
      this.govCooldown = 2500;
      this.applyTier();
    }
  }

  // ------------------------------------------------------------------ world

  private buildWorld(v: ViewState, dt: number, frozen: boolean): void {
    const b = this.batch;
    const P = this.pal;
    const L = v.level;
    const left = this.camX - this.viewW / 2 - 2;
    const right = this.camX + this.viewW / 2 + 2;
    const bottom = this.camY - this.viewH / 2 - 1;
    const top = this.camY + this.viewH / 2 + 1;
    const be = this.beatEnv;
    const ar = P[9], ag = P[10], ab = P[11];
    const objs = L.objects;
    // ---- ground: floor beam split around pits, pits as dark wells
    let segStart = left;
    let lo = 0;
    let hi = objs.length;
    while (lo < hi) {
      const m = (lo + hi) >> 1;
      if (objs[m].xMin < left - 40) lo = m + 1;
      else hi = m;
    }
    const first = lo;
    const floorI = 1.3 + 0.8 * be * v.energy + this.lineFlash * 1.5;
    for (let i = first; i < objs.length; i++) {
      const o = objs[i];
      if (o.xMin > right) break;
      if (o.kind !== 'pit' || o.x + o.w < left) continue;
      const x0 = Math.max(left, o.x);
      const x1 = Math.min(right, o.x + o.w);
      if (x0 > segStart) b.push((segStart + x0) / 2, 0, (x0 - segStart) / 2, 0.22, 0, Shape.Beam, ar * floorI, ag * floorI, ab * floorI, 1, 0, 0.05, 0, 0.9);
      segStart = Math.max(segStart, o.x + o.w);
      // the well: opaque dark gradient over the floor grid, hazard glow deep down
      const hh = (0 - bottom) / 2;
      b.push((x0 + x1) / 2, -hh, (x1 - x0) / 2, hh, 0, Shape.Grad, P[0] * 0.3, P[1] * 0.3, P[2] * 0.3, 1, 0, 0, 1, 1);
      b.push((x0 + x1) / 2, -1.6, (x1 - x0) / 2, 0.35, 0, Shape.Beam, P[18] * 0.9, P[19] * 0.9, P[20] * 0.9, 0.8, 0, 0.1, 0, 0);
      // pit edges
      b.push(o.x, -0.6, 0.04, 0.6, 0, Shape.Box, ar, ag, ab, 0.8, 0.04, 0.12, 0, 0);
      b.push(o.x + o.w, -0.6, 0.04, 0.6, 0, Shape.Box, ar, ag, ab, 0.8, 0.04, 0.12, 0, 0);
    }
    if (right > segStart) b.push((segStart + right) / 2, 0, (right - segStart) / 2, 0.22, 0, Shape.Beam, ar * floorI, ag * floorI, ab * floorI, 1, 0, 0.05, 0, 0.9);
    // ---- corridor ceilings
    for (const c of L.corridors) {
      if (c.x1 < left || c.x0 > right) continue;
      const x0 = Math.max(left, c.x0);
      const x1 = Math.min(right, c.x1);
      const hh = Math.max(0.5, (top - c.ceilY) / 2);
      b.push((x0 + x1) / 2, c.ceilY + hh, (x1 - x0) / 2, hh, 0, Shape.Grad, P[15], P[16], P[17], 1, 0, 0, 0.75, 0.97);
      b.push((x0 + x1) / 2, c.ceilY, (x1 - x0) / 2, 0.22, 0, Shape.Beam, ar * floorI, ag * floorI, ab * floorI, 1, 0, 0.05, 0, 0.9);
    }
    // ---- rhythm lane: beat ticks + cue markers under the floor line
    const tl = L.timeline;
    const b0 = Math.max(0, Math.floor(v.beat - 2));
    const b1 = Math.ceil(v.beat + this.viewW / 3);
    for (let k = b0; k <= b1; k++) {
      const x = xAtBeat(tl, k);
      if (x < left || x > right) continue;
      const bar = k % 4 === 0;
      const a = bar ? 0.9 : 0.45;
      b.push(x, -0.35, 0.03, bar ? 0.18 : 0.1, 0, Shape.Box, ar, ag, ab, a, 0, 0.06, 0, 0, 1);
    }
    if (v.settings.showCueMarkers) {
      const cues = L.cues;
      for (let i = Math.max(0, v.run.nextCue - 8); i < cues.length; i++) {
        const c = cues[i];
        if (c.beat > b1) break;
        if (c.secret || c.edge !== 'press') continue;
        const x = xAtBeat(tl, c.beat);
        if (x < left || x > right) continue;
        const jAge = this.judged.get(c.id);
        if (jAge !== undefined) {
          // judged: the tick flashes in the grade colour and widens into a bar (no rings: circles are rings)
          const col = this.judgedCol.get(c.id) ?? K.white;
          const a = Math.max(0, 1 - jAge * 2);
          if (a <= 0) continue;
          b.push(x, -0.42, 0.12 + jAge * 0.9, 0.05, 0, Shape.Box, col[0] * 2, col[1] * 2, col[2] * 2, a, 0.02, 0.08, 0, 0.02);
          continue;
        }
        const near = Math.max(0, 1 - Math.abs(v.beat - c.beat) / 1.5);
        const col = c.optional ? this.accent2F : K.white;
        const s = 0.1 + 0.05 * near;
        const a = c.optional ? 0.3 : 0.5 + 0.4 * near;
        // a small upward tick under the floor line: a beat-lane note, not an object
        b.push(x, -0.4, s, s * 1.1, 0, Shape.Tri, col[0] * 1.4, col[1] * 1.4, col[2] * 1.4, a, 0.03, 0.08, 0, 0, 1);
      }
      for (const [id, age] of this.judged) {
        if (age > 1) this.judged.delete(id);
        else this.judged.set(id, age + dt);
      }
    }
    // ---- the Conductor (behind the lane objects)
    const bp = this.boss.pose(v);
    if (bp) this.drawBoss(v, bp);
    // ---- level objects
    const beat = v.beat;
    const used = v.run.used;
    const hzI = 1.6 + 0.5 * be;
    const hr = P[18] * hzI, hg = P[19] * hzI, hb = P[20] * hzI;
    const pulse = 1 + 0.05 * be;
    for (let i = first; i < objs.length; i++) {
      const o = objs[i];
      if (o.xMin > right) break;
      if (o.xMax < left) continue;
      this.drawObject(o, v, beat, used, pulse, hr, hg, hb, top);
    }
    // ---- timing guide (never a circle: circles mean "tap while inside", i.e. rings):
    // a takeoff bar on the player's floor and two arrows that slide in from both
    // sides and meet on it exactly on the cue's beat. Ring cues get no guide: the
    // ring animates its own closing cue.
    const gv = v.guide;
    if (gv) {
      for (let i = 0; i < gv.n; i++) {
        const c = gv.cues[i];
        const d = c.beat - beat;
        if (d < -0.3 || d > 3) continue;
        const col = c.release ? this.accent2F : K.white;
        const k = c.strong ? 1 : 0.65;
        const fade = d > 0 ? Math.min(1, (3 - d) / 1.2) : Math.max(0, 1 + d / 0.3);
        const I = 0.85;
        const fy = c.y - 0.5; // the feet on the reference path
        const gap = 0.32 + 1.1 * Math.max(0, Math.min(2, d));
        const a = (d > 0 ? 0.3 + 0.6 * (1 - Math.min(1, d / 2)) : 1) * k * fade;
        // takeoff bar
        b.push(c.x, fy + 0.04, 0.42, 0.05, 0, Shape.Box, col[0] * I, col[1] * I, col[2] * I, 0.55 * k * fade, 0.02, 0.04, 0, 0.02);
        // arrows pointing at the bar from both sides (press: at foot height; release: higher)
        const ay = fy + (c.release ? 0.9 : 0.42);
        b.push(c.x - gap, ay, 0.2, 0.14, -Math.PI / 2, Shape.Chevron, col[0] * I, col[1] * I, col[2] * I, a, 0, 0.06, 0, 0.03, 1);
        b.push(c.x + gap, ay, 0.2, 0.14, Math.PI / 2, Shape.Chevron, col[0] * I, col[1] * I, col[2] * I, a, 0, 0.06, 0, 0.03, 1);
      }
    }
    // ---- player
    this.drawPlayer(v, dt, frozen);
  }

  private drawObject(o: LevelObject, v: ViewState, beat: number, used: Uint8Array, pulse: number, hr: number, hg: number, hb: number, top: number): void {
    const b = this.batch;
    const P = this.pal;
    const be = this.beatEnv;
    const t = v.realTime;
    switch (o.kind) {
      case 'block': {
        const off = motionOffset(o.move, beat);
        const x = o.x + (o.move?.axis === 'x' ? off : 0);
        const y = o.y + (o.move?.axis === 'y' ? off : 0);
        const glass = o.style === 'glass';
        const I = 0.85 + 0.35 * be;
        const cx = x + o.w / 2;
        const cy = y + o.h / 2;
        // safe solid: tinted panel (never a black core: that is the hazard look) with a crisp rim
        b.push(cx, cy, o.w / 2, o.h / 2, 0, Shape.Box, P[9] * I, P[10] * I, P[11] * I, 1, 0.055, 0.05, glass ? 0.5 : 0.94, 0.05, glass ? 0.05 : 0.07);
        // landing surface highlight
        b.push(cx, y + o.h - 0.03, o.w / 2 - 0.04, 0.06, 0, Shape.Beam, P[9] * I, P[10] * I, P[11] * I, 0.55, 0, 0.04, 0, 0.5);
        if (o.w >= 1.5 && o.h >= 1.5) b.push(cx, cy, o.w / 2 - 0.3, o.h / 2 - 0.3, 0, Shape.Box, P[12], P[13], P[14], 0.35, 0.025, 0, 0, 0.04);
        if (o.move) b.push(cx, cy, Math.max(0.1, o.w / 2 - 0.18), Math.max(0.1, o.h / 2 - 0.18), 0, Shape.Box, P[12] * 1.5, P[13] * 1.5, P[14] * 1.5, 0.8, 0.04, 0.05, 0, 0.03);
        break;
      }
      case 'spike': {
        const s = o.scale * pulse;
        const hh = 0.5 * s;
        const cy = o.y + o.dir * hh;
        b.push(o.x, cy, 0.42 * s, hh, o.dir === 1 ? 0 : Math.PI, Shape.Tri, hr, hg, hb, 1, 0.075, 0.22, 0.97, 0);
        break;
      }
      case 'saw': {
        const off = motionOffset(o.move, beat);
        const x = o.x + (o.move?.axis === 'x' ? off : 0);
        const y = o.y + (o.move?.axis === 'y' ? off : 0);
        const rot = -t * 9;
        b.push(x, y, o.r, o.r, rot, Shape.Saw, hr, hg, hb, 1, 0.08, 0.28, 0.97, 12);
        b.push(x, y, o.r * 0.42, o.r * 0.42, 0, Shape.Ring, hr, hg, hb, 0.9, 0.04, 0.05, 0, 0.05);
        b.push(x, y, o.r * 0.12, o.r * 0.12, 0, Shape.Circle, hr, hg, hb, 1, 0.03, 0.1, 0, 0, 1);
        break;
      }
      case 'pad': {
        const c = o.pad === 'flip' ? K.ringFlip : K.pad;
        const spent = used[o.id] === 1;
        const I = spent ? 0.7 : 2;
        b.push(o.x, o.y, 0.45, 0.45, o.dir === 1 ? 0 : Math.PI, Shape.HalfDisc, c[0] * I, c[1] * I, c[2] * I, 1, 0.05, 0.3, 0, 0, 0.7);
        for (let k = 0; k < 3; k++) {
          const ph = (t * 1.6 + k / 3) % 1;
          const yy = o.y + o.dir * (0.5 + ph * 1.1);
          b.push(o.x, yy, 0.26, 0.12, o.dir === 1 ? 0 : Math.PI, Shape.Chevron, c[0] * 2, c[1] * 2, c[2] * 2, (1 - ph) * 0.9, 0.0, 0.1, 0, 0.03, 1);
        }
        break;
      }
      case 'ring': {
        const c = o.ring === 'jump' ? K.ringJump : o.ring === 'flip' ? K.ringFlip : o.ring === 'dash' ? K.ringDash : K.ringDrop;
        const isUsed = used[o.id] === 1;
        // the player is inside the ring's reach (same test as the sim): it lights up = TAP NOW
        const pl = v.run.player;
        const psz = pl.mini ? 0.6 : 1;
        const rdx = v.run.x - o.x, rdy = pl.y + psz / 2 - o.y, reach = 0.85 + psz / 2;
        const inside = !isUsed && rdx * rdx + rdy * rdy <= reach * reach;
        const r = 0.62 * (isUsed ? 1.4 : inside ? 1.25 : pulse);
        const a = isUsed ? 0.25 : 1;
        if (inside) b.push(o.x, o.y, r * 1.05, r * 1.05, 0, Shape.Circle, c[0] * 1.2, c[1] * 1.2, c[2] * 1.2, 0.45, 0, 0.2, 0, 0, 0.8);
        b.push(o.x, o.y, r, r, 0, Shape.Ring, c[0] * 2, c[1] * 2, c[2] * 2, a, 0.1, 0.3, 0, 0.13);
        // jump ring: an up arrow inside says "tap here, it launches you up"
        if (o.ring === 'jump') {
          b.push(o.x, o.y + 0.06, 0.24, 0.17, 0, Shape.Chevron, c[0] * 2, c[1] * 2, c[2] * 2, a, 0, 0.1, 0, 0.04, 1);
          b.push(o.x, o.y - 0.16, 0.24, 0.17, 0, Shape.Chevron, c[0] * 1.5, c[1] * 1.5, c[2] * 1.5, a * 0.6, 0, 0.1, 0, 0.04, 1);
        }
        if (o.ring !== 'jump') b.push(o.x, o.y, r * 0.55, r * 0.55, 0, Shape.Ring, c[0] * 1.5, c[1] * 1.5, c[2] * 1.5, a, 0.05, 0.1, 0, 0.05);
        if (o.strike && !isUsed) b.push(o.x, o.y, r * 1.45, r * 1.45, t * 2, Shape.Star, K.bossRage[0] * 2, K.bossRage[1] * 2, K.bossRage[2] * 2, 0.8, 0.04, 0.2, 0, 0.3);
        if (o.ring === 'dash') b.push(o.x, o.y, 0.22, 0.14, -Math.PI / 2, Shape.Chevron, c[0] * 2, c[1] * 2, c[2] * 2, a, 0, 0.1, 0, 0.04, 1);
        else if (o.ring === 'flip') b.push(o.x, o.y, 0.18, 0.18, 0, Shape.Cross, c[0] * 2, c[1] * 2, c[2] * 2, a, 0, 0.1, 0, 0, 1);
        else if (o.ring === 'drop') b.push(o.x, o.y, 0.2, 0.12, Math.PI, Shape.Chevron, c[0] * 2, c[1] * 2, c[2] * 2, a, 0, 0.1, 0, 0.04, 1);
        const dtb = o.beat - beat;
        if (!isUsed && dtb > 0 && dtb < 2) {
          const rr = r * (1 + dtb * 1.6);
          b.push(o.x, o.y, rr, rr, 0, Shape.Ring, c[0] * 1.6, c[1] * 1.6, c[2] * 1.6, Math.min(1, (2 - dtb) * 0.8), 0.05, 0.08, 0, 0.05);
        }
        break;
      }
      case 'portal':
        this.drawPortal(o, v, top);
        break;
      case 'shard': {
        if (used[o.id]) break;
        const c = this.shardCol;
        const y = o.y + Math.sin(t * 3 + o.index) * 0.12;
        b.push(o.x, y, 0.32, 0.42, Math.sin(t * 1.6) * 0.3, Shape.Diamond, c[0] * 2.2, c[1] * 2.2, c[2] * 2.2, 1, 0.06, 0.35, 0, 0, 0.9);
        b.push(o.x, y, 0.14, 0.2, 0, Shape.Diamond, 2.5, 2.5, 2.5, 1, 0, 0.1, 0, 0, 1);
        const tw = 0.5 + 0.5 * Math.sin(t * 7 + o.index * 2);
        b.push(o.x + 0.35, y + 0.4, 0.14 * tw, 0.14 * tw, 0, Shape.Star, 2.5, 2.5, 2.5, tw, 0, 0.08, 0, 0, 1);
        break;
      }
      case 'pulse': {
        const st = pulseStateAt(o, beat);
        if (!st.active && st.warn <= 0) break;
        const cx = o.x + o.w / 2;
        const cy = o.y + o.h / 2;
        if (st.active) {
          const horiz = o.w >= o.h;
          const hw = o.w / 2;
          const hh = o.h / 2;
          b.push(cx, cy, hw, hh, 0, Shape.Box, hr, hg, hb, 0.9, 0.05, 0.2, 0.35, 0.02, 0.25);
          b.push(cx, cy, horiz ? hw : hh, horiz ? hh * 0.9 : hw * 0.9, horiz ? 0 : Math.PI / 2, Shape.Beam, hr * 1.5, hg * 1.5, hb * 1.5, 1, 0, 0.05, 0, 1.6);
          // sparks at both ends
          if (Math.random() < 0.5) {
            const ex = horiz ? (Math.random() < 0.5 ? o.x : o.x + o.w) : cx;
            const ey = horiz ? cy : Math.random() < 0.5 ? o.y : o.y + o.h;
            this.front.emit(this.fxNow, ex, ey, (Math.random() - 0.5) * 8, (Math.random() - 0.5) * 8, 0.2, 0.06, 0.01, hr * 1.4, hg * 1.4, hb * 1.4, 1, 2, 3, 8);
          }
        } else {
          const fl = 0.35 + 0.65 * st.warn * (0.6 + 0.4 * Math.sin(t * 40));
          b.push(cx, cy, o.w / 2, o.h / 2, 0, Shape.Box, hr, hg, hb, fl, 0.04, 0.05, 0.12 * st.warn, 0.02);
        }
        break;
      }
      case 'beatblock': {
        const st = beatBlockStateAt(o, beat);
        const c = o.role === 'hazard' ? [hr / 1.6, hg / 1.6, hb / 1.6] : o.ab === 'A' ? K.beatA : K.beatB;
        const cx = o.x + o.w / 2;
        const cy = o.y + o.h / 2;
        if (st.on) {
          const I = 1.4 + 0.4 * be;
          if (o.role === 'hazard') b.push(cx, cy, o.w / 2, o.h / 2, 0, Shape.Box, c[0] * 1.8, c[1] * 1.8, c[2] * 1.8, 1, 0.08, 0.25, 0.97, 0.02);
          else {
            b.push(cx, cy, o.w / 2, o.h / 2, 0, Shape.Box, c[0] * I, c[1] * I, c[2] * I, 1, 0.07, 0.12, 0.85, 0.04, 0.12);
            b.push(cx, o.y + o.h - 0.03, o.w / 2 - 0.04, 0.06, 0, Shape.Beam, c[0] * I, c[1] * I, c[2] * I, 0.7, 0, 0.04, 0, 0.5);
          }
        } else {
          const flick = st.warn > 0 ? (Math.floor(st.warn * 4) % 2 === 0 ? 0.5 : 1) * st.warn : 0;
          b.push(cx, cy, o.w / 2, o.h / 2, 0, Shape.Box, c[0], c[1], c[2], 0.25 + 0.65 * flick, 0.03, 0.04 + 0.1 * flick, 0, 0.04);
          if (st.warn > 0) b.push(cx, o.y + (o.h * st.warn) / 2, o.w / 2, (o.h * st.warn) / 2, 0, Shape.Box, c[0], c[1], c[2], 0.25 * st.warn, 0, 0, 0, 0, 0.3);
        }
        // phase notches (one = A, two = B): never colour alone
        const n = o.ab === 'A' ? 1 : 2;
        for (let k = 0; k < n; k++) b.push(cx + (k - (n - 1) / 2) * 0.22, cy, 0.06, 0.06, Math.PI / 4, Shape.Box, c[0] * 2, c[1] * 2, c[2] * 2, st.on ? 1 : 0.4, 0, 0.05, 0, 0, 1);
        break;
      }
      case 'teleport': {
        const c = K.teleport;
        const isUsed = used[o.id] === 1;
        const k = isUsed ? 0.3 : 1;
        const yIn = o.y;
        const yOut = o.toY + 0.5;
        const n = Math.max(2, Math.floor(Math.abs(yOut - yIn) / 0.35));
        for (let i = 0; i <= n; i++) {
          const f = (i / n + t * 0.8) % 1;
          b.push(o.x, yIn + (yOut - yIn) * f, 0.05, 0.05, 0, Shape.Circle, c[0] * 1.8, c[1] * 1.8, c[2] * 1.8, 0.6 * k, 0, 0.05, 0, 0, 1);
        }
        b.push(o.x, yIn, 0.42, 0.85, 0, Shape.Ring, c[0] * 2, c[1] * 2, c[2] * 2, k, 0.1, 0.3, 0, 0.12);
        b.push(o.x, yOut, 0.34, 0.68, 0, Shape.Ring, c[0] * 1.7, c[1] * 1.7, c[2] * 1.7, 0.85 * k, 0.08, 0.25, 0, 0.1);
        const dir = o.toY > o.y ? 1 : -1;
        for (let i = 0; i < 2; i++) {
          const ph = (t * 1.2 + i / 2) % 1;
          b.push(o.x, yIn + dir * (0.3 + ph * 0.6), 0.2, 0.12, dir === 1 ? 0 : Math.PI, Shape.Chevron, c[0] * 2, c[1] * 2, c[2] * 2, (1 - ph) * k, 0, 0.1, 0, 0.03, 1);
        }
        if (o.flip) b.push(o.x, yOut, 0.18, 0.18, 0, Shape.Cross, c[0] * 2.2, c[1] * 2.2, c[2] * 2.2, k, 0, 0.1, 0, 0, 1);
        break;
      }
      case 'rail': {
        const c = K.rail;
        const grinding = v.run.player.rail === o.id;
        const I = grinding ? 2.6 : 1.8;
        b.push(o.x + o.w / 2, o.y - 0.08, o.w / 2, 0.08, 0, Shape.Box, c[0] * 0.5, c[1] * 0.5, c[2] * 0.5, 0.9, 0.02, 0, 0.95, 0);
        b.push(o.x + o.w / 2, o.y, o.w / 2, grinding ? 0.09 : 0.06, 0, Shape.Beam, c[0] * I, c[1] * I, c[2] * I, 1, 0, 0.12, 0, 1);
        const step = 1.2;
        const off = (t * 4) % step;
        for (let xx = o.x + off; xx < o.x + o.w - 0.2; xx += step) b.push(xx, o.y + 0.15, 0.12, 0.1, -Math.PI / 2, Shape.Chevron, c[0] * 1.6, c[1] * 1.6, c[2] * 1.6, 0.6, 0, 0.06, 0, 0.03, 1);
        for (let xx = o.x; xx <= o.x + o.w + 1e-6; xx += 2) b.push(xx, o.y - 0.35, 0.025, 0.3, 0, Shape.Box, c[0], c[1], c[2], 0.4, 0, 0, 0, 0, 1);
        b.push(o.x, o.y, 0.12, 0.12, 0, Shape.Circle, c[0] * 2.5, c[1] * 2.5, c[2] * 2.5, 1, 0, 0.25, 0, 0, 1);
        b.push(o.x + o.w, o.y, 0.12, 0.12, 0, Shape.Circle, c[0] * 2.5, c[1] * 2.5, c[2] * 2.5, 1, 0, 0.25, 0, 0, 1);
        if (grinding && Math.random() < 0.8) {
          const px = v.player.x;
          this.front.emit(this.fxNow, px, o.y, -3 - Math.random() * 6, Math.random() * 4, 0.25, 0.05, 0.01, c[0] * 2.5, c[1] * 2.5, c[2] * 2.5, 1, 1, 3, 14);
        }
        break;
      }
      case 'crusher': {
        const st = crusherStateAt(o, beat);
        const shake = st.warn > 0 && !st.lethal ? Math.sin(t * 70) * 0.06 * st.warn : 0;
        const x = o.x + o.w / 2 + shake;
        const hh = (o.top - st.y) / 2;
        b.push(x, st.y + hh, o.w / 2, hh, 0, Shape.Box, hr, hg, hb, 1, 0.07, 0.2, 0.97, 0.02);
        const teeth = Math.max(2, Math.round(o.w * 2));
        for (let k = 0; k < teeth; k++) b.push(o.x + shake + ((k + 0.5) / teeth) * o.w, st.y - 0.15, (o.w / teeth) * 0.45, 0.15, Math.PI, Shape.Tri, hr, hg, hb, 1, 0.05, 0.15, 0.97, 0);
        if (st.warn > 0 && !st.lethal) {
          const fl = 0.15 + 0.35 * st.warn * (0.6 + 0.4 * Math.sin(t * 40));
          const zh = (st.y - o.bottom) / 2;
          b.push(x, o.bottom + zh, o.w / 2, zh, 0, Shape.Box, hr, hg, hb, fl, 0.03, 0.04, 0.1 * st.warn, 0.02);
        }
        break;
      }
      case 'bolt': {
        const pos = boltPosAt(o, beat);
        const dtb = o.hitBeat - beat;
        if (pos.live && dtb > -0.3) {
          const k = Math.max(0, Math.min(1, dtb / (o.hitBeat - o.fireBeat)));
          const rr = 0.5 + k * 1.6;
          b.push(o.x, o.y, rr, rr, 0, Shape.Ring, hr, hg, hb, 0.35 + 0.45 * (1 - k), 0.03, 0.06, 0, 0.04);
          b.push(o.x, -0.42, 0.16, 0.16, 0, Shape.Cross, hr, hg, hb, 0.5 + 0.5 * (1 - k), 0, 0.08, 0, 0, 1);
        }
        if (!pos.live) break;
        b.push(pos.x + o.r * 2, pos.y, o.r * 2.5, o.r * 0.35, 0, Shape.Beam, hr, hg, hb, 0.6, 0, 0.1, 0, 0.8);
        b.push(pos.x, pos.y, o.r, o.r, t * 6, Shape.Star, hr * 1.2, hg * 1.2, hb * 1.2, 1, 0.08, 0.35, 0.9, 0);
        b.push(pos.x, pos.y, o.r * 0.95, o.r * 0.95, 0, Shape.Circle, hr, hg, hb, 1, 0.1, 0.3, 0.97, 0);
        break;
      }
      case 'checkpoint': {
        if (!v.practice) break;
        const a = used[o.id] ? 0.6 : 0.3;
        b.push(o.x, this.camY, 0.05, this.viewH / 2 + 1, 0, Shape.Beam, K.great[0], K.great[1], K.great[2], a, 0, 0.05, 0, 0.3);
        break;
      }
      case 'deco': {
        const c = this.accent2F;
        if (o.deco === 'gate') {
          // beat-ring cue: the gate opening closes onto its beat
          const dtb = o.beat - beat;
          const near = Math.max(0, 1 - Math.abs(dtb) / 1.5);
          b.push(o.x, o.y, 0.35, 0.35, Math.PI / 4, Shape.Box, c[0] * 1.6, c[1] * 1.6, c[2] * 1.6, 0.35 + 0.5 * near, 0.04, 0.12, 0, 0.05);
          if (dtb > 0 && dtb < 1.5) {
            const r = 0.35 + dtb * 1.2;
            b.push(o.x, o.y, r, r, Math.PI / 4, Shape.Box, c[0] * 1.4, c[1] * 1.4, c[2] * 1.4, (1.5 - dtb) * 0.5, 0.03, 0.05, 0, 0.05);
          }
        } else if (o.deco === 'arrow') {
          for (let k = 0; k < 3; k++) {
            const ph = (t * 2 + k / 3) % 1;
            b.push(o.x + k * 0.5, o.y + 1, 0.25, 0.2, -Math.PI / 2, Shape.Chevron, c[0] * 2, c[1] * 2, c[2] * 2, 0.4 + 0.6 * (1 - ph), 0, 0.1, 0, 0.05, 1);
          }
        } else if (o.deco === 'speaker') {
          for (let k = 0; k < 3; k++) {
            const r = 0.4 + k * 0.35 + this.beatEnv * 0.15;
            b.push(o.x, o.y + 1.5, r, r, 0, Shape.Ring, c[0] * 1.5, c[1] * 1.5, c[2] * 1.5, 0.8 - k * 0.2, 0.05, 0.1, 0, 0.06);
          }
        } else if (o.deco.startsWith('text:')) {
          const txt = o.deco.slice(5);
          const g = this.atlas.get(txt);
          const hh = 0.6;
          this.textBatch.push(o.x, o.y + 1.2, hh * g.aspect, hh, 0, Shape.Glyph, c[0] * 1.6, c[1] * 1.6, c[2] * 1.6, 0.9, g.u0, g.v0, g.u1, g.v1, 0, 0);
        }
        break;
      }
      default:
        break;
    }
  }

  private drawPortal(o: PortalObj, v: ViewState, top: number): void {
    const b = this.batch;
    const eff = o.portal;
    let c: RGB = K.white;
    let label = '';
    switch (eff.type) {
      case 'mode': c = K.mode[eff.mode]; label = MODE_LABEL[eff.mode]; break;
      case 'gravity': c = K.ringFlip; label = eff.gravity === 'reverse' ? 'UP' : eff.gravity === 'normal' ? 'DOWN' : 'FLIP'; break;
      case 'size': c = K.pink; label = eff.mini ? 'MINI' : 'BIG'; break;
      case 'speed': c = K.white; label = eff.mult > 1 ? '>'.repeat(Math.min(4, Math.round((eff.mult - 1) / 0.2) + 1)) : '<'; break;
    }
    let ceil = Math.max(o.y + o.h / 2, 6);
    for (const cor of v.level.corridors) if (o.x >= cor.x0 && o.x < cor.x1) ceil = cor.ceilY;
    ceil = Math.min(ceil, top);
    const hh = ceil / 2;
    const cy = hh;
    const I = 1.8 + 0.6 * this.beatEnv;
    b.push(o.x, cy, 0.38, hh, 0, Shape.Box, c[0] * I, c[1] * I, c[2] * I, 1, 0.09, 0.35, 0, 0.38, 0.12);
    // energy flowing through
    for (let k = 0; k < 7; k++) {
      const ph = (v.realTime * 0.9 + k / 7) % 1;
      b.push(o.x, ph * ceil, 0.26, 0.05, 0, Shape.Beam, c[0] * 2, c[1] * 2, c[2] * 2, Math.sin(ph * Math.PI), 0, 0.03, 0, 0.8);
    }
    if (label) {
      const g = this.atlas.get(label);
      const s = 0.55;
      this.textBatch.push(o.x, ceil + 0.55, s * g.aspect, s, 0, Shape.Glyph, c[0] * 1.5, c[1] * 1.5, c[2] * 1.5, 1, g.u0, g.v0, g.u1, g.v1, 0, 0);
    }
  }

  // ------------------------------------------------------------------ player

  private drawPlayer(v: ViewState, dt: number, frozen: boolean): void {
    const b = this.batch;
    const p = v.player;
    const half = p.size / 2;
    const cx = p.x;
    const cy = p.y + half;
    const pc = this.playerCol;
    const sk = this.skin;
    // --- animation state (springs on the squash, eased rotation)
    if (!frozen) {
      // anticipation: crouch in the last ~70 ms before a press cue (no input lag: purely visual)
      let antic = 0;
      if (p.mode === 'runner' && p.grounded && v.screen === 'play') {
        const cues = v.level.cues;
        const nc = v.run.nextCue;
        if (nc < cues.length) {
          const c = cues[nc];
          const lead = c.t - v.t;
          if (c.edge === 'press' && lead > 0 && lead < 0.07) antic = 1 - lead / 0.07;
        }
      }
      // spring back to (1,1) with overshoot (k=320, zeta=0.45)
      const k = 320;
      const c = 2 * 0.45 * Math.sqrt(k);
      const tx = 1 + 0.16 * antic;
      const ty = 1 - 0.16 * antic;
      this.svx += (k * (tx - this.sx) - c * this.svx) * dt;
      this.svy += (k * (ty - this.sy) - c * this.svy) * dt;
      this.sx += this.svx * dt;
      this.sy += this.svy * dt;
      if (!p.grounded && p.mode === 'runner') {
        // in-air stretch along the motion
        const st = Math.min(0.12, Math.abs(p.vy) * 0.006);
        this.sy += (1 + st - this.sy) * Math.min(1, dt * 10);
        this.sx += (1 - st * 0.8 - this.sx) * Math.min(1, dt * 10);
      }
      const bps = v.level.song.bpm / 60;
      if (p.mode === 'runner') {
        if (!p.grounded) {
          // half a turn per beat of air, settles onto a quarter turn on landing
          this.rot -= p.gravity * Math.PI * bps * dt;
          this.rotSnapT = 1;
        } else if (!this.wasGrounded) {
          this.rotFrom = this.rot;
          this.rotTo = Math.round(this.rot / (Math.PI / 2)) * (Math.PI / 2);
          this.rotSnapT = 0;
        }
        if (p.grounded && this.rotSnapT < 1) {
          this.rotSnapT = Math.min(1, this.rotSnapT + dt / 0.09);
          this.rot = this.rotFrom + (this.rotTo - this.rotFrom) * easeOutBack(this.rotSnapT);
        }
      } else if (p.mode === 'flip') {
        this.rot += -p.gravity * dt * 8;
      } else if (p.mode === 'jet') {
        const target = Math.atan2(p.vy, 4 * v.speed * 4) * 0.9;
        this.rot += (target - this.rot) * Math.min(1, dt * 16);
      } else if (p.mode === 'zig') {
        const target = p.grounded ? 0 : (p.holding === (p.gravity === 1) ? Math.PI / 4 : -Math.PI / 4) * (p.mini ? 1.3 : 1);
        this.rot += (target - this.rot) * Math.min(1, dt * 30);
      } else {
        this.rot += (p.vy * 0.012 - this.rot) * Math.min(1, dt * 10);
      }
      this.wasGrounded = p.grounded;
      this.spawnT = Math.min(1, this.spawnT + dt / 0.18);
      if (this.spinT < 1) this.spinT = Math.min(1, this.spinT + dt / 0.32);
      // histories
      if (p.alive && v.screen === 'play') {
        this.ghostAcc += dt;
        if (this.ghostAcc >= 1 / 30) {
          this.ghostAcc = 0;
          const o = this.ghostHead * 6;
          const g = this.ghosts;
          g[o] = cx; g[o + 1] = cy; g[o + 2] = this.rot; g[o + 3] = this.sx; g[o + 4] = this.sy; g[o + 5] = 0;
          this.ghostHead = (this.ghostHead + 1) % GHOSTS;
          this.ghostN = Math.min(GHOSTS, this.ghostN + 1);
        }
        this.trailAcc += dt;
        if (this.trailAcc >= 1 / 90 || this.trailN === 0) {
          this.trailAcc = 0;
          this.trail[this.trailHead * 2] = cx;
          this.trail[this.trailHead * 2 + 1] = cy;
          this.trailHead = (this.trailHead + 1) % TRAIL_N;
          this.trailN = Math.min(TRAIL_N, this.trailN + 1);
        }
      }
    }
    // --- trail ribbons (batch)
    this.drawTrail(v, cx, cy);
    this.drawGhost(v, dt);
    this.drawTwin(v);
    if (!p.alive) return;
    // --- afterimages
    const ghostsWanted = sk === 'ghost' ? 7 : v.overdrive || p.dashing ? 6 : !p.grounded ? 4 : 2;
    for (let k = 1; k < Math.min(this.ghostN, ghostsWanted + 1); k++) {
      const idx = ((this.ghostHead - 1 - k + GHOSTS * 2) % GHOSTS) * 6;
      const g = this.ghosts;
      const a = 0.4 * Math.pow(0.68, k) * (sk === 'ghost' ? 1.5 : 1);
      this.drawBody(p.mode, sk, g[idx], g[idx + 1], g[idx + 2], g[idx + 3], g[idx + 4], half, pc, a, true, v);
    }
    // --- glow behind body
    const od = v.overdrive;
    const gs = half * (od ? 2.8 : 2.2) * (1 + 0.08 * this.beatEnv);
    // a modest halo: enough to find the player at a glance, never a blob that hides its shape
    const gk = od ? 0.3 : 0.24;
    b.push(cx, cy, gs, gs, 0, Shape.Glow, pc[0] * gk, pc[1] * gk, pc[2] * gk, 1, 0, 0, 0, 0);
    // respawn fade-in
    const spawnA = this.spawnT;
    this.drawBody(p.mode, sk, cx, cy, this.rot + this.spinNow(), this.sx, this.sy, half, pc, spawnA, false, v);
    // PERFECT streak aura: 2 orbiting stars per tier, below the bloom threshold
    const tier = v.run.style?.tier ?? 0;
    if (tier > 0) {
      const c = STREAK_K[Math.min(STREAK_K.length - 1, tier - 1)];
      const n = tier * 2;
      const rr = half * 2.2;
      for (let k = 0; k < n; k++) {
        const a = v.realTime * 3.2 + (k / n) * Math.PI * 2;
        const depth = Math.sin(a);
        b.push(cx + Math.cos(a) * rr, cy + depth * rr * 0.45, 0.11, 0.11, a, Shape.Star, c[0] * 1.4, c[1] * 1.4, c[2] * 1.4, 0.65 + 0.35 * depth, 0, 0.08, 0, 0, 1);
      }
    }
    if (p.mode === 'jet' && p.holding) {
      const fl = 0.6 + 0.4 * Math.random();
      const ca = Math.cos(this.rot);
      const sa = Math.sin(this.rot);
      b.push(cx - ca * half * 1.1, cy - sa * half * 1.1, half * 0.9 * fl, half * 0.4, this.rot, Shape.Glow, 2.4, 1.2, 0.3, 1, 0, 0, 0, 0);
    }
  }

  /**
   * Readability pass after the front particles: a dark backing disc and the
   * body again with a white rim, so the player is a consistent, crisp shape in
   * drops and overdrive. Returns false when nothing was pushed.
   */
  private drawPlayerTop(v: ViewState): boolean {
    const p = v.player;
    if (!p.alive || v.screen === 'menu') return false;
    const b = this.batch;
    const half = p.size / 2;
    const cx = p.x;
    const cy = p.y + half;
    const r = half * 1.55;
    b.push(cx, cy, r, r, 0, Shape.Circle, 0.02, 0.0, 0.05, 0.55 * this.spawnT, 0, 0, 1, 0);
    const rot = this.rot + this.spinNow();
    b.push(cx, cy, half * 1.08 * this.sx, half * 1.08 * this.sy, rot, Shape.Box, 1.6, 1.6, 1.6, this.spawnT, 0.1, 0, 0, 0);
    this.drawBody(p.mode, this.skin, cx, cy, rot, this.sx, this.sy, half, this.playerCol, this.spawnT, false, v);
    return true;
  }

  /** Best-run ghost: a faint neutral outline behind the live player (no particles, no glow, no bloom). */
  private ghostFade = 0;
  private drawGhost(v: ViewState, dt: number): void {
    const gh = v.ghost;
    if (!gh || v.screen === 'menu') { this.ghostFade = 0; return; }
    this.ghostFade = gh.alive ? 1 : Math.max(0, this.ghostFade - dt * 2.5);
    if (this.ghostFade <= 0.01) return;
    const half = (gh.mini ? 0.6 : 1) / 2;
    const p = v.player;
    // the ghost matters most where it diverges: stronger the further it is from you
    // (on top of you: a faint 0.2 outline; a third of a tile apart and more: up to 0.9 with a GHOST tag)
    const k = ghostSplit(Math.hypot(gh.x - p.x, gh.y - p.y));
    const a = (0.2 + 0.7 * k) * this.ghostFade;
    this.drawBody(gh.mode, 'core', gh.x, gh.y + half, gh.rot, 1.15, 1.15, half, GHOST_COL, a, true, v);
    if (k > 0.25) {
      const g = this.atlas.get('GHOST');
      const hh = 0.17;
      const ty = gh.y + half + (gh.gravity === -1 ? -1 : 1) * half * 2;
      this.textBatch.push(gh.x, ty, hh * g.aspect, hh, 0, Shape.Glyph, GHOST_COL[0] * 1.6, GHOST_COL[1] * 1.6, GHOST_COL[2] * 1.6, Math.min(1, (k - 0.25) * 2.5) * 0.9 * this.ghostFade, g.u0, g.v0, g.u1, g.v1, 0, 0);
    }
  }

  /** The twin: a magenta mirror runner on the opposite surface, tethered to the player. */
  private drawTwin(v: ViewState): void {
    const tw = v.run.twin;
    if (!tw) return;
    const b = this.batch;
    const p = v.player;
    const half = p.size / 2;
    const ty = tw.prevY + (tw.y - tw.prevY) * Math.max(0, Math.min(1, this.alpha)) + half;
    const py = p.y + half;
    const c = K.twin;
    // dotted tether
    const n = Math.max(2, Math.floor(Math.abs(ty - py) / 0.5));
    for (let k = 1; k < n; k++) {
      const yy = py + ((ty - py) * k) / n;
      b.push(p.x, yy, 0.05, 0.05, 0, Shape.Circle, c[0] * 1.2, c[1] * 1.2, c[2] * 1.2, 0.35, 0, 0.03, 0, 0, 1);
    }
    if (!p.alive) return;
    this.drawBody('runner', 'core', p.x, ty, -this.rot, this.sx, this.sy, half, c, 1, false, v);
  }

  /** The Conductor: right side of the screen, behind the lane. */
  private drawBoss(v: ViewState, bp: BossPose): void {
    const b = this.batch;
    const a = bp.alpha * (bp.dead !== null ? Math.max(0, 1 - bp.dead / 2.5) : 1);
    if (a <= 0.01) return;
    const r = bp.r;
    const mix = (i: number) => K.boss[i] + (K.bossRage[i] - K.boss[i]) * bp.rage;
    const hurt = bp.hurt > 0.5;
    const cr = hurt ? 2.5 : mix(0) * 1.6, cg = hurt ? 2.5 : mix(1) * 1.6, cb = hurt ? 2.5 : mix(2) * 1.6;
    const x = bp.x;
    const y = bp.y;
    // aura
    b.push(x, y, r * 1.8, r * 1.8, 0, Shape.Glow, cr * 0.12, cg * 0.12, cb * 0.12, a * (0.6 + 0.4 * bp.beat), 0, 0, 0, 0);
    // coat: a dark panel with a rim, ending well above the jump apex
    b.push(x, y - r * 1.45, r * 0.65, r * 0.62, 0, Shape.Box, cr * 0.6, cg * 0.6, cb * 0.6, a * 0.9, 0.04, 0.05, 0.96, 0.1);
    // head rings + eye
    b.push(x, y, r * 0.8, r * 0.8, 0, Shape.Circle, cr * 0.8, cg * 0.8, cb * 0.8, a, 0.1, 0.15, 0.96, 0);
    b.push(x, y, r * (0.98 + 0.08 * bp.beat), r * (0.98 + 0.08 * bp.beat), v.realTime * 0.5, Shape.Ring, cr, cg, cb, a * 0.6, 0.04, 0.1, 0, 0.04);
    b.push(x + bp.eyeX * r * 0.3, y + bp.eyeY * r * 0.3, r * (0.16 + 0.06 * bp.fire), r * (0.16 + 0.06 * bp.fire), 0, Shape.Circle, cr * 1.5, cg * 1.5, cb * 1.5, a, 0, 0.3, 0, 0, 1);
    // batons
    const sy = y - r * 1.05;
    for (const [ang, firing] of [[bp.armA, bp.fire], [bp.armB, 0]] as const) {
      const L = r * 1.4;
      const tx = x - Math.cos(ang) * L;
      const ty = sy - Math.sin(ang) * L;
      b.push((x + tx) / 2, (sy + ty) / 2, L / 2, 0.06, Math.atan2(ty - sy, tx - x), Shape.Beam, cr, cg, cb, a * (0.7 + 0.3 * firing), 0, 0.1, 0, 0.5);
      const fr = firing > 0 ? K.bossRage : K.boss;
      const tr = r * (0.2 + firing * 0.35);
      b.push(tx, ty, tr, tr, v.realTime * 3, Shape.Star, fr[0] * 2.5, fr[1] * 2.5, fr[2] * 2.5, a, 0, 0.3, 0, 0, 1);
    }
    // finishing blows left: pips under the coat
    for (let k = 0; k < bp.strikes; k++) {
      const px = x + (k - (bp.strikes - 1) / 2) * r * 0.26;
      const on = k < bp.left;
      const c = on ? K.bossRage : K.white;
      b.push(px, y - r * 2.78, r * 0.08, r * 0.08, Math.PI / 4, Shape.Box, c[0] * 2, c[1] * 2, c[2] * 2, a * (on ? 1 : 0.25), 0, 0.1, 0, 0, 1);
    }
  }

  private spinNow(): number {
    if (this.spinT >= 1) return 0;
    const k = this.spinT;
    return this.spin * (1 - (k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2));
  }

  private drawTrail(v: ViewState, cx: number, cy: number): void {
    const n = this.trailN;
    if (n < 2) return;
    const tk = this.trailKind;
    if (tk === 'pixels' || tk === 'sparks') return; // particle-only trails
    const b = this.batch;
    const pc = this.playerCol;
    const p = v.player;
    const wide = p.mode === 'jet' || p.mode === 'zig' ? 1.4 : 1;
    let px = cx;
    let py = cy;
    const len = tk === 'laser' ? n : tk === 'comet' ? Math.min(n, 22) : n;
    for (let k = 0; k < len; k++) {
      const idx = ((this.trailHead - 1 - k + TRAIL_N) % TRAIL_N) * 2;
      const x = this.trail[idx];
      const y = this.trail[idx + 1];
      const f = 1 - k / len;
      if (tk === 'comet') {
        const r = (0.45 * f + 0.05) * wide;
        b.push(x, y, r, r, 0, Shape.Glow, pc[0] * 1.2 * f, pc[1] * 1.2 * f, pc[2] * 1.2 * f, 1, 0, 0, 0, 0);
        continue;
      }
      if (tk === 'static') {
        // crackling noise that settles on the beat
        if (k % 2) continue;
        const amp = 0.35 * (1 - 0.8 * this.beatEnv);
        const j = Math.sin(k * 12.9898 + Math.floor(v.realTime * 30) * 78.233) * 43758.5453;
        const jx = (j - Math.floor(j) - 0.5) * amp;
        const jy = (((j * 7) % 1) - 0.5) * amp * 2;
        const sz = 0.03 + 0.06 * f;
        b.push(x + jx, y + jy, sz, sz, 0, Shape.Box, pc[0] * 2, pc[1] * 2, pc[2] * 2, f, 0, 0.05, 0, 0, 1);
        continue;
      }
      if (tk === 'aurora') {
        // a slow curtain of colour hanging below the path
        if (k % 2) continue;
        const h = (v.realTime * 0.05 + k * 0.006) % 1;
        const ar = 0.3 + 0.3 * Math.cos(6.283 * (h + 0.5)), ag = 0.8 + 0.2 * Math.cos(6.283 * h), ab = 0.6 + 0.4 * Math.cos(6.283 * (h - 0.3));
        const hh = 0.7 + 0.25 * Math.sin(v.realTime * 1.5 + k * 0.2);
        b.push(x, y - hh * 0.4, 0.22, hh, 0, Shape.Glow, ar * 0.5 * f, ag * 0.5 * f, ab * 0.5 * f, 1, 0, 0, 0, 0);
        continue;
      }
      const dx = px - x;
      const dy = py - y;
      const d = Math.hypot(dx, dy);
      if (d > 1e-3 && d < 4) {
        let r = pc[0], g = pc[1], bl = pc[2];
        if (tk === 'rainbow') {
          const h = (v.realTime * 0.6 + k * 0.04) % 1;
          r = 0.5 + 0.5 * Math.cos(6.283 * h);
          g = 0.5 + 0.5 * Math.cos(6.283 * (h - 1 / 3));
          bl = 0.5 + 0.5 * Math.cos(6.283 * (h - 2 / 3));
        }
        if (tk === 'chord') {
          // three stacked beams, one per chord tone
          const tones = [pc, K.white, K.perfect];
          for (let c = 0; c < 3; c++) {
            const off = (c - 1) * 0.3 * (1 - 0.5 * (k / len));
            const tc = tones[c];
            b.push((px + x) / 2, (py + y) / 2 + off, d / 2 + 0.04, 0.04, Math.atan2(dy, dx), Shape.Box, tc[0] * 1.8, tc[1] * 1.8, tc[2] * 1.8, f * 0.8, 0, 0.06, 0, 0.04, 1);
          }
          px = x;
          py = y;
          continue;
        }
        const w = tk === 'laser' ? 0.045 : (0.035 + 0.13 * f) * wide;
        const I = tk === 'laser' ? 2.6 : 1.25;
        b.push((px + x) / 2, (py + y) / 2, d / 2 + w, w, Math.atan2(dy, dx), Shape.Box, r * I, g * I, bl * I, f * f * (tk === 'laser' ? 1 : 0.7), 0, tk === 'laser' ? 0.1 : 0.05, 0, w, 1);
      }
      px = x;
      py = y;
    }
  }

  /** One body (mode shape + skin overlays). ghost = afterimage (outline only). */
  private drawBody(mode: PlayMode, sk: SkinId, x: number, y: number, rot: number, sx: number, sy: number, half: number, pc: RGB, a: number, ghost: boolean, v: ViewState): void {
    const b = this.batch;
    const t = v.realTime;
    const hw = half * sx;
    const hh = half * sy;
    const I = ghost ? 1.4 : 1.8;
    let r = pc[0] * I, g = pc[1] * I, bl = pc[2] * I;
    let core = ghost ? 0 : 0.95;
    let stroke = 0.09;
    let glow = ghost ? 0.05 : 0.22;
    let fillEm = ghost ? 0.08 : 0;
    if (sk === 'ghost' && !ghost) {
      core = 0.25;
      fillEm = 0.12;
      a *= 0.75 + 0.25 * Math.sin(t * 9);
    }
    if (sk === 'eclipse' && !ghost) {
      // a black core with a burning rim
      r = 2.8; g = 1.05; bl = 0.25;
      core = 1;
      stroke = 0.15;
      glow = 0.4;
    }
    if (sk === 'vector') {
      core = ghost ? 0 : 0.6;
      stroke = 0.05;
    }
    let shape: Shape;
    let w = hw;
    let h = hh;
    let ex = 0;
    switch (mode) {
      case 'runner': shape = sk === 'fang' ? Shape.Fang : sk === 'halo' || sk === 'nova' ? Shape.Box : Shape.Box; ex = half * 0.22; break;
      case 'jet': shape = Shape.Jet; w = hw * 1.25; h = hh * 0.85; break;
      case 'flip': shape = Shape.Circle; break;
      case 'zig': shape = Shape.Dart; w = hw * 1.2; h = hh * 0.8; break;
      default: shape = Shape.Drone; w = hw * 1.15; h = hh * 0.9; break;
    }
    if (sk === 'prism' && mode === 'runner') {
      shape = Shape.Hex;
    }
    if (sk === 'glitch' && !ghost) {
      // RGB-split copies jittering at ~15 Hz
      const j = Math.floor(t * 15);
      const jx = (Math.sin(j * 12.9898) * 43758.5453) % 1;
      const jy = (Math.sin(j * 78.233) * 12345.678) % 1;
      const o = 0.07 + 0.05 * this.beatEnv;
      b.push(x - o + jx * 0.04, y + jy * 0.04, w, h, rot, shape, 2.2, 0, 0.1, a * 0.8, stroke, 0.05, 0, ex);
      b.push(x + o - jx * 0.04, y - jy * 0.04, w, h, rot, shape, 0, 1.4, 2.4, a * 0.8, stroke, 0.05, 0, ex);
      if (Math.abs(jx) > 0.7) b.push(x + jx * 0.3, y + jy * half * 0.6, half * 1.3, 0.05, 0, Shape.Box, r, g, bl, a, 0, 0, 0, 0, 1.5);
    }
    b.push(x, y, w, h, rot, shape, r, g, bl, a, stroke, glow, core, ex, fillEm);
    if (ghost) return;
    // inner details per mode
    const cs = Math.cos(rot);
    const sn = Math.sin(rot);
    const W = 1.3;
    switch (mode) {
      case 'runner':
        if (sk === 'nova') {
          b.push(x, y, hw * 0.55, hh * 0.55, rot + t * 2, Shape.Star, r * W, g * W, bl * W, a, 0, 0.08, 0, 0, 1);
        } else if (sk === 'prism') {
          b.push(x, y, hw * 0.4, hh * 0.55, rot, Shape.Diamond, 2.4, 2.4, 2.4, a, 0, 0.06, 0, 0, 1);
        } else if (sk === 'vector') {
          b.push(x, y, hw * 0.5, hh * 0.5, rot, Shape.Box, r, g, bl, a, 0.03, 0, 0, 0);
          for (let k = 0; k < 4; k++) {
            const qx = (k & 1 ? 1 : -1) * hw * 1.25;
            const qy = (k & 2 ? 1 : -1) * hh * 1.25;
            b.push(x + qx * cs - qy * sn, y + qx * sn + qy * cs, 0.09, 0.09, rot, Shape.Cross, r, g, bl, a * 0.8, 0, 0.03, 0, 0, 1);
          }
        } else if (sk === 'eclipse') {
          b.push(x, y, hw * 0.42, hh * 0.42, 0, Shape.Ring, 2.8, 2.2, 1.0, a, 0.05, 0.1, 0, 0.04);
        } else if (sk === 'circuit') {
          // traces from the centre pad to the edges, lit on the beat
          const L = 0.5 + 1.6 * this.beatEnv;
          for (let k = 0; k < 4; k++) {
            const ang = rot + (k * Math.PI) / 2 + 0.35;
            const d = half * 0.5;
            b.push(x + Math.cos(ang) * d, y + Math.sin(ang) * d, half * 0.32, 0.025, ang, Shape.Box, 0.5 * L, 2.4 * L, 1.1 * L, a, 0, 0.05, 0, 0, 1);
          }
          b.push(x, y, hw * 0.18, hh * 0.18, rot, Shape.Box, 0.6, 2.6, 1.3, a, 0, 0.08, 0, 0, 1);
        } else if (sk === 'fang') {
          b.push(x + cs * hw * 0.25, y + sn * hw * 0.25, hw * 0.16, hh * 0.16, rot, Shape.Box, 2.6, 0.4, 0.5, a, 0, 0.1, 0, 0, 1);
        } else {
          b.push(x, y, hw * 0.45, hh * 0.45, rot, Shape.Box, r * W, g * W, bl * W, a, 0, 0.06, 0, half * 0.1, 1);
          b.push(x, y, hw * 0.15, hh * 0.15, rot, Shape.Box, 2.5, 2.5, 2.5, a, 0, 0.05, 0, 0, 1);
        }
        break;
      case 'jet':
        b.push(x + cs * hw * 0.2, y + sn * hw * 0.2, hw * 0.22, hh * 0.18, rot, Shape.Circle, 2.4, 2.4, 2.4, a, 0, 0.08, 0, 0, 1);
        break;
      case 'flip':
        b.push(x, y, hw * 0.55, hh * 0.55, rot, sk === 'nova' ? Shape.Star : Shape.Cross, r * W, g * W, bl * W, a, 0, 0.06, 0, 0, 1);
        break;
      case 'zig':
        b.push(x + cs * hw * 0.15, y + sn * hw * 0.15, hw * 0.25, hh * 0.25, rot, Shape.Diamond, 2.4, 2.4, 2.4, a, 0, 0.06, 0, 0, 1);
        break;
      case 'hop': {
        // propeller (foreshortened spin)
        const pw = hw * 1.1 * Math.abs(Math.cos(t * 30));
        b.push(x - sn * hh * 0.95, y + cs * hh * 0.95, Math.max(0.05, pw), 0.04, rot, Shape.Box, r, g, bl, a, 0, 0.05, 0, 0.04, 1);
        b.push(x, y + hh * 0.05, hw * 0.25, hh * 0.2, rot, Shape.Circle, 2.4, 2.4, 2.4, a, 0, 0.06, 0, 0, 1);
        break;
      }
    }
    // skin extras common to every mode
    if (sk === 'halo') {
      const hy = y + half * 1.35 + Math.sin(t * 4) * 0.05;
      b.push(x, hy, half * 0.6, 0.09, 0, Shape.Box, 2.6, 2.3, 1.2, a, 0.04, 0.15, 0, 0.09);
    } else if (sk === 'nova' && mode !== 'runner') {
      b.push(x, y, half * 0.4, half * 0.4, t * 2, Shape.Star, 2.6, 2.6, 2.6, a, 0, 0.1, 0, 0, 1);
    } else if (sk === 'fang' && mode !== 'runner') {
      b.push(x + cs * hw * 1.2, y + sn * hw * 1.2, hw * 0.25, hh * 0.25, rot - Math.PI / 2, Shape.Tri, r, g, bl, a, 0.04, 0.1, 0.9, 0);
    }
    if (sk === 'crown') {
      // three points above the head, pulsing on every downbeat
      const k = 1 + 0.25 * this.barEnv;
      const gdir = v.player.gravity === -1 ? -1 : 1;
      const cy0 = y + gdir * half * 1.3;
      const cw = half * 0.75 * k;
      b.push(x, cy0, cw, half * 0.16, 0, Shape.Box, 2.6, 2.0, 0.6, a, 0, 0.15 + 0.2 * this.barEnv, 0, 0, 1);
      for (let i = -1; i <= 1; i++) {
        const th = half * (i === 0 ? 0.32 * k : 0.22);
        b.push(x + i * cw * 0.85, cy0 + gdir * (half * 0.12 + th), half * 0.16, th, gdir === 1 ? 0 : Math.PI, Shape.Tri, 2.6, 2.0, 0.6, a, 0, 0.15, 0, 0, 1);
      }
    }
    if (sk === 'nova') {
      const pr = half * (1.4 + 0.5 * this.beatEnv);
      b.push(x, y, pr, pr, 0, Shape.Ring, r, g, bl, 0.5 * this.beatEnv * a, 0.03, 0.1, 0, 0.03);
    }
  }

  // ------------------------------------------------------------------ text

  private buildText(v: ViewState, dt: number): void {
    const tb = this.textBatch;
    for (const p of this.popups) {
      if (!p.active) continue;
      p.age += dt;
      if (p.age >= p.life) {
        p.active = false;
        continue;
      }
      const k = p.age / p.life;
      // pop in with overshoot, hold, fade
      const pop = k < 0.14 ? 0.5 + easeOutBack(k / 0.14) * 0.6 : 1.1 - Math.min(0.1, (k - 0.14) * 0.3);
      const a = k < 0.7 ? 1 : 1 - (k - 0.7) / 0.3;
      const g = this.atlas.get(p.text);
      let x: number;
      let y: number;
      let hh: number;
      if (p.screen) {
        // size relative to the smaller screen side, placed in view fractions
        const minSide = Math.min(this.viewW, this.viewH * 1.6);
        hh = (p.size * minSide * pop) / 2 / Math.max(1, g.aspect / 4.5);
        x = this.camX - this.viewW / 2 + p.x * this.viewW + (k - 0.5) * this.viewW * 0.03;
        y = this.camY + this.viewH / 2 - p.y * this.viewH;
      } else {
        hh = (p.size * pop) / 2;
        x = p.x;
        y = p.y + k * 0.5;
      }
      const hw = hh * g.aspect;
      const c = p.col;
      // screen banners stay below the bloom threshold and translucent: spectacle, never a curtain
      const I = p.screen ? 0.95 : 1.6;
      tb.push(x, y, hw, hh, 0, Shape.Glyph, c[0] * I, c[1] * I, c[2] * I, a * (p.screen ? 0.62 : 1), g.u0, g.v0, g.u1, g.v1, 0, 0);
    }
    // the one screen banner: under the top HUD (or low when the player is up there), fitted to the width
    const bn = this.banners.update(dt);
    if (bn) {
      const k = bn.age / bn.life;
      const pop = k < 0.14 ? 0.5 + easeOutBack(k / 0.14) * 0.6 : 1.1 - Math.min(0.1, (k - 0.14) * 0.3);
      const a = k < 0.7 ? 1 : 1 - (k - 0.7) / 0.3;
      const g = this.atlas.get(bn.text);
      const minSide = Math.min(this.viewW, this.viewH * 1.6);
      const tilePx = this.cssH / this.viewH;
      let hh = Math.min((bn.size * minSide) / 2, 36 / tilePx);
      // fitted between the HUD columns
      hh = Math.min(hh, (this.viewW * (this.cssW < 600 ? 0.45 : 0.31)) / g.aspect) * pop;
      const pv = v.player;
      const fromTop = (this.camY + this.viewH / 2 - (pv.y + pv.size / 2)) / this.viewH;
      const x = this.camX + (k - 0.5) * this.viewW * 0.02;
      const yPx = bannerY(fromTop, this.cssW, this.cssH, hh * 2 * tilePx);
      const y = this.camY + this.viewH / 2 - yPx / tilePx;
      const cor = corridorAtX(v.level, pv.x + 4);
      const fade = bannerFade(cor ? (this.camY + this.viewH / 2 - cor.ceilY) * tilePx : null, yPx + hh * tilePx);
      const c = bn.color;
      tb.push(x, y, hh * g.aspect, hh, 0, Shape.Glyph, c[0] * 0.95, c[1] * 0.95, c[2] * 0.95, a * 0.62 * fade, g.u0, g.v0, g.u1, g.v1, 0, 0);
    }
  }
}

/** Default palette colour helper for other modules. */
export const GL_COLORS = { overdrive: rgbOf(COLORS.overdrive) };
