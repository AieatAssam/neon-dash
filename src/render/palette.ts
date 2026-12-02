/** Neon punk palettes per section kind, shared by renderers and UI. */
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

export const PALETTES: Record<SectionKind, Palette> = {
  intro: { skyTop: '#07021a', skyBottom: '#24083f', horizon: '#ff2bd6', accent: '#19f6ff', accent2: '#8a5cff', ground: '#0b0518', hazard: '#ff2b6b' },
  verse: { skyTop: '#06061f', skyBottom: '#1a1350', horizon: '#8a5cff', accent: '#19f6ff', accent2: '#ff2bd6', ground: '#09061c', hazard: '#ff2b6b' },
  build: { skyTop: '#040622', skyBottom: '#14235e', horizon: '#3d7bff', accent: '#4dc9ff', accent2: '#ff2bd6', ground: '#070a1f', hazard: '#ff3d5a' },
  drop: { skyTop: '#120018', skyBottom: '#4a0036', horizon: '#ffe600', accent: '#ff2bd6', accent2: '#ffe600', ground: '#12030f', hazard: '#ff2b2b' },
  break: { skyTop: '#000d14', skyBottom: '#003038', horizon: '#00ffc8', accent: '#00ffc8', accent2: '#19f6ff', ground: '#01090c', hazard: '#ff2b8a' },
  outro: { skyTop: '#07021a', skyBottom: '#24083f', horizon: '#ff2bd6', accent: '#19f6ff', accent2: '#8a5cff', ground: '#0b0518', hazard: '#ff2b6b' },
};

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
} as const;

export function hexToRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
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
