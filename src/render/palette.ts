/**
 * Neon punk palettes: one theme per level (keyed by level id, then song id),
 * each with a palette per song-section kind. Shared by both renderers.
 *
 * Colour language (readability rules, see docs/DESIGN.md section 9):
 * - `hazard` is the only colour used for things that kill. Hazards always draw
 *   as a dark matte core with a bright hazard rim; decoration never has a dark
 *   core, so silhouettes alone separate danger from decor.
 * - `accent` is safe geometry (floor, blocks, ceilings); `accent2` is beams
 *   and decor; `shard` is reserved for collectibles.
 */
import type { SectionKind } from '../sim/song';

export interface Palette {
  skyTop: string;
  skyBottom: string;
  horizon: string;
  /** Main accent: safe geometry outlines, grid. */
  accent: string;
  /** Secondary accent: beams, decor. */
  accent2: string;
  ground: string;
  hazard: string;
}

export type Weather = 'dust' | 'embers' | 'rain' | 'sparks' | 'data' | 'ash';
export type SunStyle = 'stripes' | 'ring' | 'eclipse' | 'core';

export interface Theme {
  id: string;
  name: string;
  /** Palette per section kind. */
  sections: Record<SectionKind, Palette>;
  /** Collectible colour (kept away from the theme's accents). */
  shard: string;
  /** Ambient particles of this level. */
  weather: Weather;
  /** Big horizon light. */
  sun: SunStyle;
  /** 0..1 skyline density. */
  skyline: number;
  /** Laser fan count multiplier. */
  lasers: number;
}

const HAZARD = '#ff2350';

interface ThemeBase {
  id: string;
  name: string;
  skyTop: string;
  skyBottom: string;
  horizon: string;
  accent: string;
  accent2: string;
  ground: string;
  hazard?: string;
  shard?: string;
  weather: Weather;
  sun: SunStyle;
  skyline?: number;
  lasers?: number;
}

function mixHexHex(a: string, b: string, t: number): string {
  const A = hexToRgb(a);
  const B = hexToRgb(b);
  const c = (i: number) => Math.max(0, Math.min(255, Math.round(A[i] + (B[i] - A[i]) * t)));
  return '#' + ((1 << 24) | (c(0) << 16) | (c(1) << 8) | c(2)).toString(16).slice(1);
}

/** Derive the six section palettes from a level's base look. */
function makeTheme(b: ThemeBase): Theme {
  const hazard = b.hazard ?? HAZARD;
  const base: Palette = { skyTop: b.skyTop, skyBottom: b.skyBottom, horizon: b.horizon, accent: b.accent, accent2: b.accent2, ground: b.ground, hazard };
  const dim = (p: Palette, k: number): Palette => ({ ...p, skyTop: mixHexHex(p.skyTop, '#000000', k), skyBottom: mixHexHex(p.skyBottom, '#000000', k) });
  const sections: Record<SectionKind, Palette> = {
    intro: dim(base, 0.25),
    verse: base,
    build: { ...base, skyBottom: mixHexHex(b.skyBottom, b.accent, 0.18), horizon: mixHexHex(b.horizon, b.accent, 0.5) },
    drop: {
      ...base,
      skyTop: mixHexHex(b.skyTop, b.accent2, 0.06),
      skyBottom: mixHexHex(b.skyBottom, b.accent2, 0.28),
      horizon: b.accent2,
      accent2: b.horizon,
    },
    break: { ...base, skyTop: mixHexHex(b.skyTop, '#000a10', 0.5), skyBottom: mixHexHex(b.skyBottom, '#00323a', 0.45), horizon: mixHexHex(b.horizon, '#00ffc8', 0.45) },
    outro: dim(base, 0.15),
  };
  return {
    id: b.id, name: b.name, sections, shard: b.shard ?? '#b6ff00', weather: b.weather, sun: b.sun,
    skyline: b.skyline ?? 0.7, lasers: b.lasers ?? 1,
  };
}

/** Level themes keyed by level id (falls back to song id, then DEFAULT_THEME). */
export const THEMES: Record<string, Theme> = {
  'first-spark': makeTheme({
    id: 'first-spark', name: 'Sunset Synth', skyTop: '#140320', skyBottom: '#6a0c4c', horizon: '#ff7a1a',
    accent: '#ff3fd2', accent2: '#ffb21a', ground: '#12031a', weather: 'embers', sun: 'stripes', skyline: 0.55, lasers: 0.7,
  }),
  'chrome-heartbeat': makeTheme({
    id: 'chrome-heartbeat', name: 'Chrome Pulse', skyTop: '#01050e', skyBottom: '#0b3346', horizon: '#9ff6ff',
    accent: '#19f6ff', accent2: '#e8f4ff', ground: '#020a12', weather: 'data', sun: 'ring', skyline: 0.85, lasers: 1,
  }),
  'voltage-alley': makeTheme({
    id: 'voltage-alley', name: 'Voltage', skyTop: '#0a0222', skyBottom: '#33106a', horizon: '#9b6bff',
    accent: '#c58cff', accent2: '#ffe600', ground: '#0b0418', weather: 'sparks', sun: 'core', skyline: 0.8, lasers: 1.2,
  }),
  'acid-rain': makeTheme({
    id: 'acid-rain', name: 'Acid Rain', skyTop: '#010904', skyBottom: '#0d3312', horizon: '#b6ff00',
    accent: '#3dff8b', accent2: '#d9ff1a', ground: '#020c05', shard: '#ff7af5', weather: 'rain', sun: 'eclipse', skyline: 0.9, lasers: 1,
  }),
  overclock: makeTheme({
    id: 'overclock', name: 'Overclock', skyTop: '#0e0000', skyBottom: '#4a0608', horizon: '#ff5a1a',
    accent: '#ffd9c2', accent2: '#ff3a2a', ground: '#0e0203', hazard: '#ff2bd6', weather: 'ash', sun: 'stripes', skyline: 0.75, lasers: 1.5,
  }),
  'glass-circuit': makeTheme({
    id: 'glass-circuit', name: 'Glass Circuit', skyTop: '#010a14', skyBottom: '#0c3a52', horizon: '#e6fdff',
    accent: '#8ff4ff', accent2: '#ffffff', ground: '#02101a', shard: '#ffb21a', weather: 'data', sun: 'ring', skyline: 0.6, lasers: 0.9,
  }),
  'twin-signal': makeTheme({
    id: 'twin-signal', name: 'Twin Signal', skyTop: '#0a0214', skyBottom: '#2a0c3a', horizon: '#2affd5',
    accent: '#2affd5', accent2: '#c86bff', ground: '#08030f', shard: '#ffe600', weather: 'sparks', sun: 'eclipse', skyline: 0.8, lasers: 1.2,
  }),
  'final-frequency': makeTheme({
    id: 'final-frequency', name: 'Final Frequency', skyTop: '#000000', skyBottom: '#1c1102', horizon: '#ffcf4a',
    accent: '#ffd76a', accent2: '#fff1c8', ground: '#050300', hazard: '#ff2350', shard: '#19f6ff', weather: 'embers', sun: 'eclipse', skyline: 0.5, lasers: 1.6,
  }),
  afterhours: makeTheme({
    id: 'afterhours', name: 'Afterhours', skyTop: '#02041a', skyBottom: '#2a1a5e', horizon: '#ff9ac8',
    accent: '#7aa8ff', accent2: '#c49bff', ground: '#03051a', shard: '#b6ff00', weather: 'dust', sun: 'stripes', skyline: 0.65, lasers: 0.6,
  }),
  'endless-grid': makeTheme({
    id: 'endless-grid', name: 'Endless Grid', skyTop: '#06061f', skyBottom: '#1a1350', horizon: '#ff2bd6',
    accent: '#19f6ff', accent2: '#8a5cff', ground: '#09061c', weather: 'dust', sun: 'ring', skyline: 0.7, lasers: 1.2,
  }),
};

export const DEFAULT_THEME: Theme = makeTheme({
  id: 'default', name: 'Neon', skyTop: '#07021a', skyBottom: '#24083f', horizon: '#ff2bd6',
  accent: '#19f6ff', accent2: '#8a5cff', ground: '#0b0518', weather: 'dust', sun: 'stripes',
});

export function themeFor(levelId: string, songId?: string): Theme {
  return THEMES[levelId] ?? (songId ? THEMES[songId] : undefined) ?? DEFAULT_THEME;
}

/** Default palettes per section kind (kept for callers that have no level). */
export const PALETTES: Record<SectionKind, Palette> = DEFAULT_THEME.sections;

export const COLORS = {
  player: '#e9fdff',
  playerCore: '#19f6ff',
  overdrive: '#ffe600',
  pad: '#ffe600',
  ringJump: '#ffe600',
  ringFlip: '#19f6ff',
  ringDash: '#7dff3a',
  ringDrop: '#ff7a1a',
  shard: '#b6ff00',
  perfect: '#ffe600',
  great: '#19f6ff',
  ok: '#b18cff',
  miss: '#ff2b6b',
  off: '#7a6a90',
  mode: { runner: '#7dff3a', jet: '#ff9a1a', flip: '#19f6ff', zig: '#ff2bd6', hop: '#ffe600' },
  /** Wave 2: twin runner, boost rails, teleport gates, beat-block phases (A/B), boss. */
  twin: '#ff4fd8',
  rail: '#ffd23a',
  teleport: '#c9a8ff',
  beatA: '#19f6ff',
  beatB: '#ff7af5',
  boss: '#ffcf4a',
  bossRage: '#ff2b4a',
} as const;

/** Cosmetic ids rendered by both renderers (catalogue lives in src/app/cosmetics.ts). */
export const SKINS = ['core', 'prism', 'glitch', 'halo', 'fang', 'ghost', 'nova', 'vector', 'crown', 'circuit', 'eclipse'] as const;
export const TRAILS = ['ribbon', 'sparks', 'pixels', 'comet', 'rainbow', 'laser', 'chord', 'static', 'aurora'] as const;
/** Death effect styles (ViewState.cosmetics.death); unknown ids fall back to 'shatter'. */
export const DEATHS = ['shatter', 'implode', 'pixel', 'confetti'] as const;
export type DeathId = (typeof DEATHS)[number];
export function deathId(s: string | undefined): DeathId {
  return (DEATHS as readonly string[]).includes(s ?? '') ? (s as DeathId) : 'shatter';
}
export type SkinId = (typeof SKINS)[number];
export type TrailId = (typeof TRAILS)[number];

export function skinId(s: string | undefined): SkinId {
  return (SKINS as readonly string[]).includes(s ?? '') ? (s as SkinId) : 'core';
}

export function trailId(s: string | undefined): TrailId {
  return (TRAILS as readonly string[]).includes(s ?? '') ? (s as TrailId) : 'ribbon';
}

export function hexToRgb(hex: string): [number, number, number] {
  if (hex.startsWith('rgb')) {
    const m = hex.match(/[\d.]+/g);
    return m ? [+m[0], +m[1], +m[2]] : [255, 255, 255];
  }
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** Write a colour as linear-ish 0..1 floats into out[o..o+2]. */
export function hexToF(hex: string, out: Float32Array | number[], o = 0): void {
  const [r, g, b] = hexToRgb(hex);
  out[o] = r / 255;
  out[o + 1] = g / 255;
  out[o + 2] = b / 255;
}

/** HSL (h in degrees) to a '#rrggbb' string. */
export function hslHex(h: number, s: number, l: number): string {
  h = ((h % 360) + 360) % 360;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  const f = (v: number) => Math.round((v + m) * 255);
  return '#' + ((1 << 24) | (f(r) << 16) | (f(g) << 8) | f(b)).toString(16).slice(1);
}

export function mixHex(a: string, b: string, t: number): string {
  const A = hexToRgb(a);
  const B = hexToRgb(b);
  const c = (i: number) => Math.round(A[i] + (B[i] - A[i]) * t);
  return `rgb(${c(0)},${c(1)},${c(2)})`;
}

export function rgba(hex: string, a: number): string {
  const [r, g, b] = hexToRgb(hex);
  return `rgba(${r},${g},${b},${a})`;
}
