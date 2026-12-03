/**
 * Renderer factory. Tries renderers in preference order for the quality
 * tier; the Canvas 2D renderer is the always-available fallback.
 * The WebGL2 renderer registers itself via registerRenderer().
 */
import { Canvas2DRenderer } from './canvas2d/renderer';
import type { Quality, Renderer } from './types';

type Factory = { kind: string; minQuality: Quality; create: () => Renderer };
const ORDER: Quality[] = ['low', 'med', 'high', 'ultra'];
const factories: Factory[] = [];

/** Register a renderer used for tiers >= minQuality (later registrations win). */
export function registerRenderer(f: Factory): void {
  factories.unshift(f);
}

export function createRenderer(canvas: HTMLCanvasElement, quality: Quality, prefer?: string): Renderer {
  for (const f of factories) {
    if (prefer && f.kind !== prefer) continue;
    if (ORDER.indexOf(quality) < ORDER.indexOf(f.minQuality)) continue;
    const r = f.create();
    if (r.init(canvas, quality)) return r;
    r.dispose();
  }
  const r = new Canvas2DRenderer();
  r.init(canvas, quality);
  return r;
}

export type { Renderer, Quality } from './types';
