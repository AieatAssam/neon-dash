/**
 * Object-kind catalogue: the single source the editor's palette, param sheet,
 * timeline drawing, hit testing, (de)serialisation clamps and compiler read.
 *
 * Add a kind with `registerKind({...})`: a label, a group, an icon, default
 * params with a schema, a timeline drawing, a hit box and `compile`, which
 * writes the object through the level DSL (src/sim/dsl.ts), so editor levels
 * have exactly the same semantics as authored ones. Kinds a document names
 * that are not registered are kept, drawn as a "?" tile and skipped on compile.
 */
import type { LevelBuilder } from '../sim/dsl';
import type { LevelObject, PlayMode, RingKind } from '../sim/level';
import { PLAY_MODES } from '../sim/level';

export type Group = 'hazards' | 'platforms' | 'pads' | 'portals' | 'speed' | 'collect' | 'input' | 'new';

export const GROUPS: Array<{ id: Group; label: string }> = [
  { id: 'hazards', label: 'Hazards' },
  { id: 'platforms', label: 'Platforms' },
  { id: 'pads', label: 'Pads & rings' },
  { id: 'portals', label: 'Modes' },
  { id: 'speed', label: 'Speed & size' },
  { id: 'collect', label: 'Shards & marks' },
  { id: 'input', label: 'Taps' },
  { id: 'new', label: 'New' },
];

export interface ParamSpec {
  key: string;
  label: string;
  type: 'number' | 'int' | 'enum' | 'bool';
  default: number | string | boolean;
  min?: number;
  max?: number;
  step?: number;
  options?: string[];
  /** Unit shown after the value ('beats', 'tiles', 'x'). */
  unit?: string;
}

/** What a kind sees while compiling. */
export interface CompileCtx {
  L: LevelBuilder;
  /** Play mode in effect at a beat (start mode + mode portals). */
  modeAt(beat: number): PlayMode;
  /** Beat of the next mode portal after `beat` (or the level end). */
  nextModeBeat(beat: number): number;
  /** Queue an input cue (deduplicated by beat; the action follows the mode). */
  tap(beat: number, o?: { hold?: number; secret?: boolean; optional?: boolean; hint?: boolean; ring?: boolean; style?: boolean }): void;
  /** Push a raw level object draft (x is computed from the beat through the speed map). */
  raw(beat: number, make: (x: (b: number) => number) => Record<string, unknown>): void;
  endBeat: number;
  /** Rings marked "boss strike" in a beat range (boss fights). */
  countStrikes?(from: number, to: number): number;
}

/** Timeline drawing context (pixels). */
export interface DrawView {
  g: CanvasRenderingContext2D;
  px(beat: number): number;
  py(y: number): number;
  /** Pixels per tile, vertical. */
  tile: number;
  /** Pixels per beat. */
  ppb: number;
  /** Horizontal tiles per beat at a beat (speed map). */
  tpb(beat: number): number;
  selected: boolean;
  /** 0..1 flash as the playhead passes. */
  flash: number;
  /** Ceiling y in tiles at a beat (corridor) or null. */
  ceilAt(beat: number): number | null;
}

/** Hit box in beat/tile space. */
export interface Box { b0: number; b1: number; y0: number; y1: number }

export interface ObjLike { kind: string; beat: number; y: number; p: Record<string, number | string | boolean> }

export interface KindDef {
  kind: string;
  label: string;
  group: Group;
  /** One-line help shown in the param sheet. */
  hint: string;
  color: string;
  /** Vertical position range (tiles) or null when the kind has no height (taps, portals, pits). */
  y: { default: number; min: number; max: number } | null;
  /** Param key holding a length in beats (drawn as a span, resizable). */
  span?: string;
  /** 'bar': placed on bar lines; 'half': on half beats. Default: the editor's snap. */
  snap?: 'bar' | 'half';
  /** Lives in the input lane under the world view. */
  lane?: boolean;
  params: ParamSpec[];
  icon(g: CanvasRenderingContext2D, s: number): void;
  draw(v: DrawView, o: ObjLike): void;
  box(o: ObjLike, tpb: (beat: number) => number): Box;
  compile(c: CompileCtx, o: ObjLike): void;
  /** Read a sim level object of `fromLevel` kind back into editor fields (decompile; remix of any level). */
  fromLevel?: { kind: string; read(o: Record<string, unknown>, c: DecompileCtx): { beat: number; y: number; p: Record<string, number | string | boolean> } | null };
}

/** What `fromLevel.read` gets: beat of a world x through the level's speed map. */
export interface DecompileCtx { beatAt(x: number): number; xAt(beat: number): number }

const registry = new Map<string, KindDef>();

export function registerKind(d: KindDef): void {
  registry.set(d.kind, d);
}

export function kindDef(kind: string): KindDef | undefined {
  return registry.get(kind);
}

export function catalogue(): KindDef[] {
  return [...registry.values()];
}

// ------------------------------------------------------------------ colours
export const C = {
  hazard: '#ff2350',
  hazardCore: '#2a0312',
  solid: '#22f0ff',
  glass: '#9ff6ff',
  pad: '#ffd23f',
  ring: '#ff2bd6',
  portal: '#9b5cff',
  speed: '#b6ff2e',
  shard: '#ffffff',
  tap: '#22f0ff',
  mark: '#b4a6d4',
};

const num = (v: unknown, d = 0) => (typeof v === 'number' ? v : d);
const str = (v: unknown, d = '') => (typeof v === 'string' ? v : d);

// ------------------------------------------------------------------ drawing helpers
function glow(g: CanvasRenderingContext2D, v: DrawView, color: string): void {
  g.strokeStyle = v.selected ? '#ffffff' : color;
  g.lineWidth = v.selected ? 2.5 : 1.6;
  if (v.flash > 0) {
    g.globalAlpha = 1;
    g.lineWidth += v.flash * 2;
  }
}

function tri(g: CanvasRenderingContext2D, cx: number, base: number, w: number, h: number): void {
  g.beginPath();
  g.moveTo(cx - w / 2, base);
  g.lineTo(cx, base - h);
  g.lineTo(cx + w / 2, base);
  g.closePath();
}

function hazardFill(g: CanvasRenderingContext2D, v: DrawView): void {
  g.fillStyle = v.flash > 0 ? `rgba(255,35,80,${0.25 + v.flash * 0.6})` : C.hazardCore;
  g.fill();
}

const motionParams = (): ParamSpec[] => [
  { key: 'move', label: 'Motion', type: 'enum', default: 'none', options: ['none', 'y', 'x'] },
  { key: 'amp', label: 'Travel', type: 'number', default: 1, min: 0, max: 6, step: 0.25, unit: 'tiles' },
  { key: 'period', label: 'Period', type: 'number', default: 2, min: 0.5, max: 16, step: 0.5, unit: 'beats' },
  { key: 'shape', label: 'Feel', type: 'enum', default: 'smooth', options: ['smooth', 'tri', 'bounce'] },
];

function motionOf(o: ObjLike): { axis: 'x' | 'y'; amp: number; periodBeats: number; phaseBeats: number; shape: 'tri' | 'smooth' | 'bounce' } | undefined {
  const m = str(o.p.move, 'none');
  if (m !== 'x' && m !== 'y' || num(o.p.amp) <= 0) return undefined;
  return { axis: m, amp: num(o.p.amp, 1), periodBeats: num(o.p.period, 2), phaseBeats: num(o.p.phase, 0), shape: str(o.p.shape, 'smooth') as 'tri' };
}

function drawMotion(v: DrawView, o: ObjLike, x: number, y: number): void {
  const m = motionOf(o);
  if (!m) return;
  const g = v.g;
  g.save();
  g.setLineDash([3, 3]);
  g.strokeStyle = 'rgba(255,255,255,.45)';
  g.lineWidth = 1;
  g.beginPath();
  if (m.axis === 'y') { g.moveTo(x, y - m.amp * v.tile); g.lineTo(x, y + m.amp * v.tile); }
  else { const d = (m.amp / v.tpb(o.beat)) * v.ppb; g.moveTo(x - d, y); g.lineTo(x + d, y); }
  g.stroke();
  g.restore();
}

/** Width in beats of `tiles` horizontal tiles at a beat. */
const tb = (tpb: (b: number) => number, beat: number, tiles: number) => tiles / tpb(beat);

/** Runner/hop modes jump over ground hazards; other modes steer. */
const jumpMode = (m: PlayMode) => m === 'runner' || m === 'hop';

// ------------------------------------------------------------------ built-in kinds

registerKind({
  kind: 'spike', label: 'Spike', group: 'hazards', color: C.hazard,
  hint: 'Kills on touch. With "Jump tap" on, a tap half a beat before clears it.',
  y: { default: 0, min: 0, max: 20 },
  params: [
    { key: 'dir', label: 'Points', type: 'enum', default: 'up', options: ['up', 'down'] },
    { key: 'count', label: 'Count', type: 'int', default: 1, min: 1, max: 3 },
    { key: 'scale', label: 'Size', type: 'number', default: 1, min: 0.4, max: 1.5, step: 0.1 },
    { key: 'tap', label: 'Jump tap', type: 'bool', default: true },
  ],
  icon(g, s) { tri(g, 0, s * 0.36, s * 0.7, s * 0.72); g.fillStyle = C.hazardCore; g.fill(); g.strokeStyle = C.hazard; g.lineWidth = 2; g.stroke(); },
  draw(v, o) {
    const g = v.g; const n = num(o.p.count, 1); const sc = num(o.p.scale, 1);
    const wpx = (sc / v.tpb(o.beat)) * v.ppb; const hpx = sc * v.tile; const up = o.p.dir !== 'down';
    for (let i = 0; i < n; i++) {
      const cx = v.px(o.beat) + (i - (n - 1) / 2) * wpx;
      const base = v.py(o.y);
      g.beginPath(); g.moveTo(cx - wpx / 2, base); g.lineTo(cx, base - (up ? hpx : -hpx)); g.lineTo(cx + wpx / 2, base); g.closePath();
      hazardFill(g, v); glow(g, v, C.hazard); g.stroke();
    }
  },
  box(o, tpb) {
    const n = num(o.p.count, 1); const sc = num(o.p.scale, 1); const hw = tb(tpb, o.beat, (n * sc) / 2);
    return o.p.dir === 'down' ? { b0: o.beat - hw, b1: o.beat + hw, y0: o.y - sc, y1: o.y } : { b0: o.beat - hw, b1: o.beat + hw, y0: o.y, y1: o.y + sc };
  },
  compile(c, o) {
    c.L.at(o.beat).spike({ y: o.y, dir: o.p.dir === 'down' ? -1 : 1, count: num(o.p.count, 1), scale: num(o.p.scale, 1) });
    if (o.p.tap && jumpMode(c.modeAt(o.beat - 0.5))) c.tap(o.beat - 0.5);
  },
});

registerKind({
  kind: 'saw', label: 'Saw', group: 'hazards', color: C.hazard,
  hint: 'Spinning blade. Can travel on the beat.',
  y: { default: 0.4, min: -1, max: 20 },
  params: [
    { key: 'r', label: 'Radius', type: 'number', default: 0.9, min: 0.4, max: 2.5, step: 0.05, unit: 'tiles' },
    ...motionParams(),
    { key: 'phase', label: 'Phase', type: 'number', default: 0, min: -1024, max: 1024, step: 0.5, unit: 'beats' },
    { key: 'tap', label: 'Jump tap', type: 'bool', default: true },
  ],
  icon(g, s) {
    g.beginPath(); for (let i = 0; i < 16; i++) { const a = (i / 16) * Math.PI * 2; const r = i % 2 ? s * 0.28 : s * 0.4; g.lineTo(Math.cos(a) * r, Math.sin(a) * r); } g.closePath();
    g.fillStyle = C.hazardCore; g.fill(); g.strokeStyle = C.hazard; g.lineWidth = 2; g.stroke();
  },
  draw(v, o) {
    const g = v.g; const x = v.px(o.beat); const y = v.py(o.y); const r = num(o.p.r, 0.9) * v.tile;
    drawMotion(v, o, x, y);
    g.beginPath(); for (let i = 0; i < 20; i++) { const a = (i / 20) * Math.PI * 2; const rr = i % 2 ? r * 0.78 : r; g.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr); } g.closePath();
    hazardFill(g, v); glow(g, v, C.hazard); g.stroke();
  },
  box(o, tpb) { const r = num(o.p.r, 0.9); const hw = tb(tpb, o.beat, r); return { b0: o.beat - hw, b1: o.beat + hw, y0: o.y - r, y1: o.y + r }; },
  compile(c, o) {
    const m = motionOf(o);
    c.L.at(o.beat).saw({ y: o.y, r: num(o.p.r, 0.9), ...(m ? { move: m } : {}) });
    if (o.p.tap && jumpMode(c.modeAt(o.beat - 0.5))) c.tap(o.beat - 0.5);
  },
});

registerKind({
  kind: 'pit', label: 'Pit', group: 'hazards', color: C.hazard,
  hint: 'A hole in the floor. Width in beats.',
  y: null, span: 'len',
  params: [
    { key: 'len', label: 'Width', type: 'number', default: 0.75, min: 0.25, max: 16, step: 0.25, unit: 'beats' },
    { key: 'tap', label: 'Jump tap', type: 'bool', default: true },
  ],
  icon(g, s) {
    g.fillStyle = C.solid; g.fillRect(-s * 0.45, s * 0.1, s * 0.25, s * 0.08); g.fillRect(s * 0.2, s * 0.1, s * 0.25, s * 0.08);
    g.fillStyle = 'rgba(255,35,80,.5)'; g.fillRect(-s * 0.2, s * 0.12, s * 0.4, s * 0.3);
  },
  draw(v, o) {
    const g = v.g; const x0 = v.px(o.beat); const x1 = v.px(o.beat + num(o.p.len, 0.75)); const y = v.py(0);
    const grd = g.createLinearGradient(0, y, 0, y + v.tile * 2);
    grd.addColorStop(0, v.flash > 0 ? 'rgba(255,35,80,.9)' : 'rgba(255,35,80,.55)'); grd.addColorStop(1, 'rgba(255,35,80,0)');
    g.fillStyle = grd; g.fillRect(x0, y - 2, x1 - x0, v.tile * 2);
    g.fillStyle = '#07020f'; g.fillRect(x0, y - 2, x1 - x0, 4);
    if (v.selected) { g.strokeStyle = '#fff'; g.lineWidth = 2; g.strokeRect(x0, y - 4, x1 - x0, v.tile * 1.2); }
  },
  box(o) { return { b0: o.beat, b1: o.beat + num(o.p.len, 0.75), y0: -1.2, y1: 0.4 }; },
  compile(c, o) {
    const len = num(o.p.len, 0.75);
    c.L.at(o.beat).pit(len);
    const mid = o.beat + len / 2;
    if (o.p.tap && jumpMode(c.modeAt(mid - 0.5))) c.tap(Math.round((mid - 0.5) * 4) / 4);
  },
});

registerKind({
  kind: 'laser', label: 'Beat laser', group: 'hazards', color: C.hazard,
  hint: 'Fires on the beat: lethal for "On" beats every "Every" beats, telegraphed first.',
  y: { default: 0, min: -1, max: 20 }, span: 'len',
  params: [
    { key: 'len', label: 'Active for', type: 'number', default: 8, min: 1, max: 128, step: 0.5, unit: 'beats' },
    { key: 'h', label: 'Height', type: 'number', default: 3, min: 0.5, max: 16, step: 0.25, unit: 'tiles' },
    { key: 'w', label: 'Width', type: 'number', default: 1, min: 0.25, max: 16, step: 0.25, unit: 'beats' },
    { key: 'every', label: 'Every', type: 'number', default: 2, min: 0.5, max: 1000, step: 0.5, unit: 'beats' },
    { key: 'on', label: 'On', type: 'number', default: 0.5, min: 0.25, max: 4, step: 0.25, unit: 'beats' },
    { key: 'phase', label: 'Offset', type: 'number', default: 0, min: -64, max: 64, step: 0.25, unit: 'beats' },
    { key: 'shift', label: 'Nudge', type: 'number', default: 0, min: -8, max: 8, step: 0.05, unit: 'tiles' },
    { key: 'warn', label: 'Telegraph', type: 'number', default: 1, min: 1, max: 4, step: 0.5, unit: 'beats' },
  ],
  icon(g, s) {
    g.strokeStyle = C.hazard; g.lineWidth = 2; g.strokeRect(-s * 0.18, -s * 0.4, s * 0.36, s * 0.8);
    g.fillStyle = 'rgba(255,35,80,.6)'; g.fillRect(-s * 0.08, -s * 0.4, s * 0.16, s * 0.8);
  },
  draw(v, o) {
    const g = v.g; const x0 = v.px(o.beat); const x1 = v.px(o.beat + num(o.p.w, 1)); const y0 = v.py(o.y); const y1 = v.py(o.y + num(o.p.h, 3));
    const xe = v.px(o.beat + num(o.p.len, 8));
    g.fillStyle = 'rgba(255,35,80,.07)'; g.fillRect(x0, y1, xe - x0, y0 - y1);
    // active stripes along the active span (pulse x stays at its beat; the timing repeats)
    const every = num(o.p.every, 2), on = num(o.p.on, 0.5), ph = num(o.p.phase, 0);
    g.fillStyle = 'rgba(255,35,80,.28)';
    for (let b = o.beat + ph; b < o.beat + num(o.p.len, 8); b += every) g.fillRect(v.px(b), y1, Math.max(2, v.px(b + on) - v.px(b)), y0 - y1);
    g.fillStyle = v.flash > 0 ? 'rgba(255,35,80,.85)' : 'rgba(255,35,80,.45)';
    g.fillRect(x0, y1, x1 - x0, y0 - y1);
    glow(g, v, C.hazard); g.strokeRect(x0, y1, x1 - x0, y0 - y1);
  },
  box(o) { return { b0: o.beat, b1: o.beat + Math.max(num(o.p.w, 1), 0.25), y0: o.y, y1: o.y + num(o.p.h, 3) }; },
  compile(c, o) {
    const len = num(o.p.len, 8);
    c.L.at(o.beat).pulse(o.beat + len, {
      y: o.y, h: num(o.p.h, 3), dx: num(o.p.shift), span: o.beat + num(o.p.w, 1), every: num(o.p.every, 2), on: num(o.p.on, 0.5),
      phase: o.beat + num(o.p.phase, 0), warn: num(o.p.warn, 1),
    });
  },
});

registerKind({
  kind: 'block', label: 'Block', group: 'platforms', color: C.solid,
  hint: 'Solid: land on it, run under it. Glass looks lighter, same physics.',
  y: { default: 0, min: -1, max: 20 }, span: 'w',
  params: [
    { key: 'w', label: 'Length', type: 'number', default: 1, min: 0.05, max: 64, step: 0.125, unit: 'beats' },
    { key: 'h', label: 'Height', type: 'number', default: 1, min: 0.25, max: 16, step: 0.25, unit: 'tiles' },
    { key: 'style', label: 'Look', type: 'enum', default: 'solid', options: ['solid', 'glass'] },
    ...motionParams(),
    { key: 'phase', label: 'Phase', type: 'number', default: 0, min: -1024, max: 1024, step: 0.5, unit: 'beats' },
  ],
  icon(g, s) { g.fillStyle = 'rgba(34,240,255,.18)'; g.fillRect(-s * 0.38, -s * 0.1, s * 0.76, s * 0.46); g.strokeStyle = C.solid; g.lineWidth = 2; g.strokeRect(-s * 0.38, -s * 0.1, s * 0.76, s * 0.46); },
  draw(v, o) {
    const g = v.g; const x0 = v.px(o.beat); const x1 = v.px(o.beat + num(o.p.w, 1)); const y0 = v.py(o.y); const y1 = v.py(o.y + num(o.p.h, 1));
    const glass = o.p.style === 'glass';
    drawMotion(v, o, (x0 + x1) / 2, (y0 + y1) / 2);
    g.fillStyle = v.flash > 0 ? `rgba(34,240,255,${0.2 + v.flash * 0.4})` : glass ? 'rgba(159,246,255,.08)' : 'rgba(34,240,255,.16)';
    g.fillRect(x0, y1, x1 - x0, y0 - y1);
    glow(g, v, glass ? C.glass : C.solid);
    g.strokeRect(x0 + 0.5, y1 + 0.5, x1 - x0 - 1, y0 - y1 - 1);
  },
  box(o) { return { b0: o.beat, b1: o.beat + num(o.p.w, 1), y0: o.y, y1: o.y + num(o.p.h, 1) }; },
  compile(c, o) {
    const m = motionOf(o);
    const style = o.p.style === 'glass' ? 'glass' as const : undefined;
    c.L.at(o.beat).platform(o.beat + num(o.p.w, 1), { y: o.y, h: num(o.p.h, 1), ...(m ? { move: m } : {}), ...(style ? { style } : {}) });
  },
});

registerKind({
  kind: 'ceiling', label: 'Ceiling', group: 'platforms', color: C.solid,
  hint: 'A corridor roof. Jet, flip, zig and hop need one; mode portals can add it for you.',
  y: { default: 8, min: 3, max: 20 }, span: 'len',
  params: [{ key: 'len', label: 'Length', type: 'number', default: 16, min: 1, max: 512, step: 0.5, unit: 'beats' }],
  icon(g, s) { g.fillStyle = C.solid; g.fillRect(-s * 0.45, -s * 0.36, s * 0.9, s * 0.1); g.globalAlpha = 0.4; g.fillRect(-s * 0.45, s * 0.3, s * 0.9, s * 0.06); g.globalAlpha = 1; },
  draw(v, o) {
    const g = v.g; const x0 = v.px(o.beat); const x1 = v.px(o.beat + num(o.p.len, 16)); const y = v.py(o.y);
    g.fillStyle = 'rgba(34,240,255,.12)'; g.fillRect(x0, y - v.tile * 0.6, x1 - x0, v.tile * 0.6);
    glow(g, v, C.solid); g.beginPath(); g.moveTo(x0, y); g.lineTo(x1, y); g.stroke();
  },
  box(o) { return { b0: o.beat, b1: o.beat + num(o.p.len, 16), y0: o.y - 0.3, y1: o.y + 0.6 }; },
  compile(c, o) { c.L.at(o.beat).corridor(o.beat + num(o.p.len, 16), o.y); },
});

registerKind({
  kind: 'pad', label: 'Jump pad', group: 'pads', color: C.pad,
  hint: 'Launches the runner when touched. No tap needed.',
  y: { default: 0, min: 0, max: 20 },
  params: [
    { key: 'pad', label: 'Type', type: 'enum', default: 'jump', options: ['jump', 'flip'] },
    { key: 'dir', label: 'Faces', type: 'enum', default: 'up', options: ['up', 'down'] },
  ],
  icon(g, s) { g.fillStyle = C.pad; g.beginPath(); g.ellipse(0, s * 0.28, s * 0.36, s * 0.14, 0, Math.PI, 0); g.fill(); },
  draw(v, o) {
    const g = v.g; const x = v.px(o.beat); const y = v.py(o.y); const w = (0.6 / v.tpb(o.beat)) * v.ppb; const up = o.p.dir !== 'down';
    g.fillStyle = o.p.pad === 'flip' ? C.ring : C.pad;
    g.globalAlpha = v.flash > 0 ? 1 : 0.85;
    g.beginPath(); g.ellipse(x, y, Math.max(5, w), v.tile * 0.35, 0, up ? Math.PI : 0, up ? 0 : Math.PI); g.fill();
    g.globalAlpha = 1;
    if (v.selected) { g.strokeStyle = '#fff'; g.lineWidth = 2; g.stroke(); }
  },
  box(o, tpb) { const hw = tb(tpb, o.beat, 0.6); return o.p.dir === 'down' ? { b0: o.beat - hw, b1: o.beat + hw, y0: o.y - 0.5, y1: o.y } : { b0: o.beat - hw, b1: o.beat + hw, y0: o.y, y1: o.y + 0.5 }; },
  compile(c, o) { c.L.at(o.beat).pad({ kind: o.p.pad === 'flip' ? 'flip' : 'jump', y: o.y, dir: o.p.dir === 'down' ? -1 : 1 }); },
});

const RINGS: RingKind[] = ['jump', 'flip', 'dash', 'drop'];
registerKind({
  kind: 'ring', label: 'Ring', group: 'pads', color: C.ring,
  hint: 'Tap while inside it. "Tap": a normal cue; "secret": optional (shard routes).',
  y: { default: 2.8, min: -1, max: 20 },
  params: [
    { key: 'ring', label: 'Type', type: 'enum', default: 'jump', options: RINGS },
    { key: 'cue', label: 'Tap', type: 'enum', default: 'tap', options: ['tap', 'secret', 'none'] },
    { key: 'strike', label: 'Boss strike', type: 'bool', default: false },
  ],
  icon(g, s) { g.strokeStyle = C.ring; g.lineWidth = 3; g.beginPath(); g.arc(0, 0, s * 0.3, 0, Math.PI * 2); g.stroke(); },
  draw(v, o) {
    const g = v.g; const x = v.px(o.beat); const y = v.py(o.y);
    const col = o.p.ring === 'dash' ? C.speed : o.p.ring === 'drop' ? '#ff8a2a' : o.p.ring === 'flip' ? C.portal : C.ring;
    g.strokeStyle = v.selected ? '#fff' : col; g.lineWidth = 3 + v.flash * 3;
    g.beginPath(); g.ellipse(x, y, Math.max(6, (0.55 / v.tpb(o.beat)) * v.ppb), v.tile * 0.55, 0, 0, Math.PI * 2); g.stroke();
    if (o.p.cue === 'secret') { g.setLineDash([2, 3]); g.strokeStyle = 'rgba(255,255,255,.6)'; g.lineWidth = 1; g.stroke(); g.setLineDash([]); }
  },
  box(o, tpb) { const hw = tb(tpb, o.beat, 0.7); return { b0: o.beat - hw, b1: o.beat + hw, y0: o.y - 0.7, y1: o.y + 0.7 }; },
  compile(c, o) {
    const ring = (RINGS.includes(o.p.ring as RingKind) ? o.p.ring : 'jump') as RingKind;
    c.raw(o.beat, (x) => ({ kind: 'ring', beat: o.beat, ring, x: x(o.beat), y: o.y, ...(o.p.strike ? { strike: true } : {}) }));
    if (o.p.cue === 'tap') c.tap(o.beat, { ring: true });
    else if (o.p.cue === 'secret') c.tap(o.beat, { ring: true, secret: true });
  },
});

function portalIcon(col: string, mark: string) {
  return (g: CanvasRenderingContext2D, s: number) => {
    g.strokeStyle = col; g.lineWidth = 2.5; g.beginPath(); g.ellipse(0, 0, s * 0.16, s * 0.42, 0, 0, Math.PI * 2); g.stroke();
    g.fillStyle = col; g.font = `900 ${Math.round(s * 0.34)}px sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(mark, 0, 1);
  };
}

function drawPortal(v: DrawView, o: ObjLike, col: string, label: string): void {
  const g = v.g; const x = v.px(o.beat); const top = v.py(10); const bot = v.py(0);
  const grd = g.createLinearGradient(x - 10, 0, x + 10, 0);
  grd.addColorStop(0, 'transparent'); grd.addColorStop(0.5, col); grd.addColorStop(1, 'transparent');
  g.globalAlpha = 0.25 + v.flash * 0.5; g.fillStyle = grd; g.fillRect(x - 10, top, 20, bot - top); g.globalAlpha = 1;
  g.strokeStyle = v.selected ? '#fff' : col; g.lineWidth = v.selected ? 3 : 2;
  g.beginPath(); g.moveTo(x, top); g.lineTo(x, bot); g.stroke();
  g.font = '900 11px "Bahnschrift Condensed", "Roboto Condensed", "Arial Narrow", sans-serif';
  g.textBaseline = 'top'; g.textAlign = 'left';
  const tw = g.measureText(label).width + 8;
  g.fillStyle = col; g.fillRect(x, top, tw, 15);
  g.fillStyle = '#07020f'; g.fillText(label, x + 4, top + 2);
}

const portalBox = (o: ObjLike): Box => ({ b0: o.beat - 0.2, b1: o.beat + 0.35, y0: 0, y1: 10 });

registerKind({
  kind: 'mode', label: 'Mode portal', group: 'portals', color: C.portal, snap: 'bar',
  hint: 'Switches the play mode. Put it on a bar line (4-bar phrases feel best). Non-runner modes get a ceiling.',
  y: null,
  params: [
    { key: 'mode', label: 'Mode', type: 'enum', default: 'jet', options: [...PLAY_MODES] },
    { key: 'ceil', label: 'Ceiling', type: 'number', default: 8, min: 0, max: 20, step: 0.5, unit: 'tiles' },
  ],
  icon: portalIcon(C.portal, 'M'),
  draw(v, o) { drawPortal(v, o, C.portal, String(o.p.mode).toUpperCase()); },
  box: portalBox,
  compile(c, o) {
    const mode = (PLAY_MODES.includes(o.p.mode as PlayMode) ? o.p.mode : 'runner') as PlayMode;
    c.L.at(o.beat).portal({ mode });
    const ceil = num(o.p.ceil, 0);
    if (ceil >= 3 && mode !== 'runner') c.L.at(o.beat).corridor(c.nextModeBeat(o.beat), ceil);
  },
});

registerKind({
  kind: 'gravity', label: 'Gravity portal', group: 'portals', color: C.ring, snap: 'half',
  hint: 'Flips gravity: the runner falls up to the ceiling.',
  y: null,
  params: [{ key: 'gravity', label: 'Gravity', type: 'enum', default: 'toggle', options: ['toggle', 'reverse', 'normal'] }],
  icon: portalIcon(C.ring, 'G'),
  draw(v, o) { drawPortal(v, o, C.ring, o.p.gravity === 'reverse' ? 'UPSIDE' : o.p.gravity === 'normal' ? 'DOWN' : 'FLIP G'); },
  box: portalBox,
  compile(c, o) { c.L.at(o.beat).portal({ gravity: (['normal', 'reverse', 'toggle'].includes(String(o.p.gravity)) ? o.p.gravity : 'toggle') as 'toggle' }); },
});

export const SPEEDS = ['0.8', '0.9', '1', '1.1', '1.15', '1.2', '1.25', '1.3', '1.4', '1.5', '1.6'];
registerKind({
  kind: 'speed', label: 'Speed portal', group: 'speed', color: C.speed, snap: 'bar',
  hint: 'Changes how fast the world scrolls. The beat never changes.',
  y: null,
  params: [{ key: 'mult', label: 'Speed', type: 'enum', default: '1.2', options: SPEEDS, unit: 'x' }],
  icon: portalIcon(C.speed, '»'),
  draw(v, o) { drawPortal(v, o, C.speed, `${o.p.mult}x`); },
  box: portalBox,
  compile(c, o) { c.L.at(o.beat).speed(Number(SPEEDS.includes(String(o.p.mult)) ? o.p.mult : '1')); },
});

registerKind({
  kind: 'size', label: 'Size portal', group: 'speed', color: C.pad, snap: 'half',
  hint: 'Mini runners jump lower and fit through tighter gaps.',
  y: null,
  params: [{ key: 'size', label: 'Size', type: 'enum', default: 'mini', options: ['mini', 'normal'] }],
  icon: portalIcon(C.pad, 's'),
  draw(v, o) { drawPortal(v, o, C.pad, o.p.size === 'mini' ? 'MINI' : 'BIG'); },
  box: portalBox,
  compile(c, o) { c.L.at(o.beat).portal({ size: o.p.size === 'normal' ? 'normal' : 'mini' }); },
});

registerKind({
  kind: 'shard', label: 'Shard', group: 'collect', color: C.shard,
  hint: 'Up to three per level. Hide them off the main path.',
  y: { default: 3, min: -1, max: 20 },
  params: [{ key: 'index', label: 'Number', type: 'int', default: 0, min: 0, max: 2 }],
  icon(g, s) { g.fillStyle = C.shard; g.beginPath(); g.moveTo(0, -s * 0.4); g.lineTo(s * 0.26, 0); g.lineTo(0, s * 0.4); g.lineTo(-s * 0.26, 0); g.closePath(); g.fill(); },
  draw(v, o) {
    const g = v.g; const x = v.px(o.beat); const y = v.py(o.y); const r = v.tile * 0.5;
    g.fillStyle = v.selected ? '#fff' : 'rgba(255,255,255,.85)';
    g.beginPath(); g.moveTo(x, y - r); g.lineTo(x + r * 0.62, y); g.lineTo(x, y + r); g.lineTo(x - r * 0.62, y); g.closePath(); g.fill();
    g.strokeStyle = C.ring; g.lineWidth = 1.5 + v.flash * 3; g.stroke();
    g.fillStyle = '#07020f'; g.font = `900 ${Math.max(8, Math.round(r * 0.9))}px sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(String(num(o.p.index) + 1), x, y + 1);
  },
  box(o, tpb) { const hw = tb(tpb, o.beat, 0.6); return { b0: o.beat - hw, b1: o.beat + hw, y0: o.y - 0.6, y1: o.y + 0.6 }; },
  compile(c, o) { c.L.at(o.beat).shard(num(o.p.index), { y: o.y }); },
});

registerKind({
  kind: 'checkpoint', label: 'Checkpoint', group: 'collect', color: C.mark,
  hint: 'Practice restarts here. Every song section already gets one.',
  y: null, params: [],
  icon(g, s) { g.strokeStyle = C.mark; g.lineWidth = 2; g.beginPath(); g.moveTo(-s * 0.2, s * 0.4); g.lineTo(-s * 0.2, -s * 0.4); g.lineTo(s * 0.3, -s * 0.25); g.lineTo(-s * 0.2, -s * 0.1); g.stroke(); },
  draw(v, o) {
    const g = v.g; const x = v.px(o.beat); g.strokeStyle = v.selected ? '#fff' : C.mark; g.lineWidth = 1.5; g.setLineDash([4, 4]);
    g.beginPath(); g.moveTo(x, v.py(0)); g.lineTo(x, v.py(4)); g.stroke(); g.setLineDash([]);
    g.fillStyle = C.mark; g.beginPath(); g.moveTo(x, v.py(4)); g.lineTo(x + 10, v.py(4) + 5); g.lineTo(x, v.py(4) + 10); g.fill();
  },
  box(o) { return { b0: o.beat - 0.15, b1: o.beat + 0.3, y0: 0, y1: 4 }; },
  compile(c, o) { c.L.at(o.beat).checkpoint(); },
});

export const DECOS = ['arrow', 'speaker', 'gate', 'acid', 'silence', 'text:GO', 'text:DROP', 'text:JUMP', 'text:HOLD', 'text:FLIP', 'text:FLY'];
registerKind({
  kind: 'deco', label: 'Sign', group: 'collect', color: C.mark,
  hint: 'Decoration hint for the renderers. No collision.',
  y: { default: 3, min: -1, max: 20 },
  params: [{ key: 'deco', label: 'Sign', type: 'enum', default: 'arrow', options: DECOS }],
  icon(g, s) { g.strokeStyle = C.mark; g.lineWidth = 2; g.beginPath(); g.moveTo(-s * 0.3, 0); g.lineTo(s * 0.3, 0); g.moveTo(s * 0.1, -s * 0.2); g.lineTo(s * 0.3, 0); g.lineTo(s * 0.1, s * 0.2); g.stroke(); },
  draw(v, o) {
    const g = v.g; const x = v.px(o.beat); const y = v.py(o.y);
    const t = String(o.p.deco).replace('text:', '');
    g.font = '900 12px "Bahnschrift Condensed", "Roboto Condensed", "Arial Narrow", sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillStyle = v.selected ? '#fff' : C.mark; g.fillText(t === 'arrow' ? '➜' : t.toUpperCase(), x, y);
  },
  box(o) { return { b0: o.beat - 0.3, b1: o.beat + 0.3, y0: o.y - 0.5, y1: o.y + 0.5 }; },
  compile(c, o) { c.L.at(o.beat).deco(DECOS.includes(String(o.p.deco)) ? String(o.p.deco) : 'arrow', { y: o.y }); },
});

registerKind({
  kind: 'tap', label: 'Tap', group: 'input', color: C.tap, lane: true,
  hint: 'An input on the beat. "Hold" keeps it down (jet, zig). The action follows the mode.',
  y: null, span: 'hold',
  params: [
    { key: 'hold', label: 'Hold', type: 'number', default: 0, min: 0, max: 32, step: 0.25, unit: 'beats' },
    { key: 'optional', label: 'Optional', type: 'bool', default: false },
    { key: 'secret', label: 'Secret route', type: 'bool', default: false },
    { key: 'hint', label: 'Show hint', type: 'bool', default: false },
    { key: 'style', label: 'Flourish (style trick)', type: 'bool', default: false },
  ],
  icon(g, s) { g.fillStyle = C.tap; g.beginPath(); g.arc(0, 0, s * 0.2, 0, Math.PI * 2); g.fill(); g.strokeStyle = C.tap; g.lineWidth = 1.5; g.beginPath(); g.arc(0, 0, s * 0.36, 0, Math.PI * 2); g.stroke(); },
  draw() { /* drawn by the input lane */ },
  box(o) { return { b0: o.beat - 0.2, b1: o.beat + Math.max(0.2, num(o.p.hold)), y0: 0, y1: 0 }; },
  compile(c, o) { c.tap(o.beat, { hold: num(o.p.hold), optional: !!o.p.optional, secret: !!o.p.secret, hint: !!o.p.hint, style: !!o.p.style }); },
});

/** Generic fallback drawing for kinds the catalogue does not know. */
export function drawUnknown(v: DrawView, o: ObjLike): void {
  const g = v.g; const x = v.px(o.beat); const y = v.py(o.y);
  g.strokeStyle = v.selected ? '#fff' : '#ffd23f'; g.setLineDash([3, 3]); g.lineWidth = 1.5;
  g.strokeRect(x - 9, y - 18, 18, 18); g.setLineDash([]);
  g.fillStyle = '#ffd23f'; g.font = '900 12px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('?', x, y - 9);
}

export const unknownBox = (o: ObjLike): Box => ({ b0: o.beat - 0.15, b1: o.beat + 0.15, y0: o.y, y1: o.y + 1 });

/** Used by tests and decompile: the level object kinds the built-in catalogue covers. */
export const COVERED_LEVEL_KINDS: Array<LevelObject['kind']> = ['block', 'spike', 'saw', 'pad', 'ring', 'portal', 'shard', 'checkpoint', 'pulse', 'pit', 'deco'];

