/**
 * Renderer contract. A renderer draws one frame from a read-only ViewState
 * plus the sim events drained since the previous frame. It never mutates
 * game state and never feeds back into the sim, so any number of renderers
 * (Canvas 2D low tier, WebGL2 high tier) can sit behind this interface.
 */
import type { SimEvent } from '../sim/events';
import type { Level, PlayMode } from '../sim/level';
import type { RunState } from '../sim/run';
import type { SectionKind } from '../sim/song';

export type Quality = 'low' | 'med' | 'high' | 'ultra';
export type QualitySetting = Quality | 'auto';

export interface CameraView {
  /** World-space point at the centre of the screen (tiles). */
  x: number;
  y: number;
  /** Visible world size in tiles (already includes zoom). */
  viewW: number;
  viewH: number;
  /** 1 = default framing; < 1 shows more (zoomed out). */
  zoom: number;
}

export interface PlayerView {
  x: number;
  /** Bottom edge, interpolated. */
  y: number;
  vy: number;
  size: number;
  mode: PlayMode;
  gravity: 1 | -1;
  mini: boolean;
  grounded: boolean;
  holding: boolean;
  dashing: boolean;
  alive: boolean;
}

export interface SectionView {
  index: number;
  kind: SectionKind;
  name: string;
  energy: number;
  /** 0..1 through the current section. */
  progress: number;
  /** Beats until the next section starts (Infinity in the last one). */
  beatsToNext: number;
  nextKind: SectionKind | null;
}

export type Screen = 'menu' | 'loading' | 'play' | 'dead' | 'paused' | 'complete';

export interface ViewState {
  level: Level;
  /** Current sim state. Read-only: renderers must not mutate it. */
  run: Readonly<RunState>;
  /** Increments on every (re)start/restore; clear trails/particles when it changes. */
  runSerial: number;
  screen: Screen;
  practice: boolean;
  /** Render song time (s), fractional beat/bar and phases (0..1). */
  t: number;
  beat: number;
  beatPhase: number;
  bar: number;
  barPhase: number;
  /** Current speed multiplier. */
  speed: number;
  player: PlayerView;
  camera: CameraView;
  section: SectionView;
  /** Smoothed (crossfaded) section energy 0..1. */
  energy: number;
  /** Hype 0..1, tier 0..4, overdrive flag and beats left. */
  hype: number;
  hypeLevel: number;
  overdrive: boolean;
  overdriveLeft: number;
  combo: number;
  multiplier: number;
  score: number;
  /** 0..1 level progress. */
  progress: number;
  /** Real seconds since death (null while alive). */
  sinceDeath: number | null;
  /** Real seconds since completion (null otherwise). */
  sinceComplete: number | null;
  /** performance.now()/1000 for decorative animation; dt = real frame delta (s). */
  realTime: number;
  dt: number;
  /** fxIntensity (optional, 0..1, default 0.8): one scale for post FX (bloom boost, flashes, chroma, blur, strobes). */
  settings: { reducedFlash: boolean; shake: number; showCueMarkers: boolean; fxIntensity?: number };
  /**
   * Optional player cosmetics (populated by the app from src/app/cosmetics.ts).
   * skin: 'core'|'prism'|'glitch'|'halo'|'fang'|'ghost'|'nova'|'vector';
   * trail: 'ribbon'|'sparks'|'pixels'|'comet'|'rainbow'|'laser';
   * hue: player tint in degrees 0..360 (negative = use the per-mode colours).
   * Wave 2 adds skins 'crown'|'circuit'|'eclipse' and trails 'chord'|'static'|'aurora'.
   * death (optional): death effect 'shatter'|'pixel'|'implode'|'confetti'.
   * Unknown ids fall back to 'core' / 'ribbon' / 'shatter'.
   */
  cosmetics?: { skin: string; trail: string; hue: number; death?: string };
  /** Optional: true when the OS/user asks for reduced motion (renderers cut decorative motion). */
  reducedMotion?: boolean;
  /**
   * Optional timing guide (built by the app, null when off): the next few cues
   * (at most 3). Renderers draw a faint target circle at (x, y) and a ring
   * that closes onto it exactly on `beat`, so the player sees WHEN to press.
   */
  guide?: GuideView | null;
  /**
   * Optional ghost runner (the app races a recorded run in a second headless
   * sim; absent when ghosts are off or there is no ghost for this level).
   * Same units as `player` (x, bottom-edge y in tiles); `rot` in radians.
   * Draw it faint and behind the live player; `alive: false` = the ghost died
   * (fade it out where it fell).
   */
  ghost?: { x: number; y: number; mode: PlayMode; gravity: 1 | -1; mini: boolean; rot: number; alive: boolean };
}

export interface GuideCue {
  /** World position of the input (x of the cue beat, y = player centre on the reference path). */
  x: number;
  y: number;
  beat: number;
  /** A release edge (hold modes): drawn smaller and in the accent colour. */
  release: boolean;
  /** Onboarding emphasis: brighter and thicker. */
  strong: boolean;
}

export interface GuideView {
  /** Fixed pool; only the first `n` entries are live (no per-frame allocation). */
  cues: readonly GuideCue[];
  n: number;
}

/** Hardware-independent per-frame numbers a renderer may expose (perf scripts, debug HUD). */
export interface RenderStats {
  kind: string;
  quality: Quality;
  /** Draw calls issued in the last frame. */
  drawCalls: number;
  /** Instances (shapes + particles) drawn in the last frame. */
  instances: number;
  /** Live GPU/CPU particles. */
  particles: number;
  /** JS time spent inside render() for the last frame (ms) and its running average. */
  jsMs: number;
  jsMsAvg: number;
  /** Internal resolution scale chosen by the governor (1 = full). */
  resScale: number;
  /** Bloom mip levels in use (0 = off). */
  bloomLevels: number;
  /** Particle budget currently allowed. */
  particleBudget: number;
  /** Estimated display refresh (Hz) and smoothed frame time (ms). */
  refreshHz: number;
  frameMs: number;
}

export interface Renderer {
  readonly kind: string;
  /** Returns false if this renderer cannot run here (caller falls back). */
  init(canvas: HTMLCanvasElement, quality: Quality): boolean;
  /** CSS pixel size and the device pixel ratio the renderer may use (already capped). */
  resize(cssW: number, cssH: number, dpr: number): void;
  setQuality(q: Quality): void;
  /** alpha = sub-step interpolation factor in [0,1) (ViewState is already interpolated). */
  render(view: ViewState, alpha: number, events: readonly SimEvent[]): void;
  dispose(): void;
  /** Optional: last-frame stats (draw calls, JS time, governor state). */
  stats?(): RenderStats;
}
