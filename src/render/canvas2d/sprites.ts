/**
 * Pre-rendered sprites for the Canvas 2D tier (drawn once on offscreen
 * canvases). The frame loop never uses shadowBlur; blur is baked here.
 */
import type { SunStyle } from '../palette';
import { rgba } from '../palette';

export function makeCanvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.ceil(w));
  c.height = Math.max(1, Math.ceil(h));
  return c;
}

/** Soft round glow, white-hot centre fading to the colour. */
export function glowSprite(color: string, px = 64, core = 0.15): HTMLCanvasElement {
  const c = makeCanvas(px, px);
  const g = c.getContext('2d')!;
  const r = px / 2;
  const grad = g.createRadialGradient(r, r, 0, r, r, r);
  grad.addColorStop(0, 'rgba(255,255,255,0.95)');
  grad.addColorStop(core, rgba(color, 0.85));
  grad.addColorStop(0.45, rgba(color, 0.25));
  grad.addColorStop(1, rgba(color, 0));
  g.fillStyle = grad;
  g.fillRect(0, 0, px, px);
  return c;
}

/**
 * Hazard spike: dark matte core, bright hazard rim with a white-hot edge and
 * a baked glow. Base at the bottom. size = px per tile.
 */
export function spikeSprite(color: string, tile: number): HTMLCanvasElement {
  const pad = tile * 0.35;
  const c = makeCanvas(tile + pad * 2, tile + pad * 2);
  const g = c.getContext('2d')!;
  const x0 = pad;
  const y0 = pad;
  const tri = () => {
    g.beginPath();
    g.moveTo(x0 + tile * 0.08, y0 + tile);
    g.lineTo(x0 + tile / 2, y0 + tile * 0.04);
    g.lineTo(x0 + tile * 0.92, y0 + tile);
    g.closePath();
  };
  g.lineJoin = 'round';
  g.shadowColor = color;
  g.shadowBlur = tile * 0.35; // one-time bake
  g.strokeStyle = color;
  g.lineWidth = Math.max(2, tile * 0.1);
  tri();
  g.stroke();
  g.shadowBlur = 0;
  g.fillStyle = '#0a0006';
  tri();
  g.fill();
  g.strokeStyle = color;
  g.lineWidth = Math.max(1.5, tile * 0.08);
  tri();
  g.stroke();
  g.strokeStyle = 'rgba(255,255,255,0.8)';
  g.lineWidth = Math.max(1, tile * 0.025);
  tri();
  g.stroke();
  return c;
}

/** The big horizon light for a theme (drawn once per palette). */
export function sunSprite(style: SunStyle, px: number, top: string, bottom: string, glow: string): HTMLCanvasElement {
  const c = makeCanvas(px, px);
  const g = c.getContext('2d')!;
  const r = px / 2;
  const R = r * 0.62;
  const halo = g.createRadialGradient(r, r, R * 0.6, r, r, r);
  halo.addColorStop(0, rgba(glow, 0.45));
  halo.addColorStop(1, rgba(glow, 0));
  g.fillStyle = halo;
  g.fillRect(0, 0, px, px);
  if (style === 'stripes' || style === 'core') {
    const grad = g.createLinearGradient(0, r - R, 0, r + R);
    grad.addColorStop(0, top);
    grad.addColorStop(1, bottom);
    g.fillStyle = grad;
    g.beginPath();
    g.arc(r, r, R, 0, Math.PI * 2);
    g.fill();
    if (style === 'stripes') {
      g.globalCompositeOperation = 'destination-out';
      for (let i = 0; i < 7; i++) {
        const y = r + R * (0.1 + i * 0.13);
        g.fillRect(0, y, px, Math.max(1, R * 0.02 * (i + 1)));
      }
      g.globalCompositeOperation = 'source-over';
    } else {
      const core = g.createRadialGradient(r, r, 0, r, r, R);
      core.addColorStop(0, 'rgba(255,255,255,0.95)');
      core.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = core;
      g.fillRect(0, 0, px, px);
    }
  } else if (style === 'eclipse') {
    g.strokeStyle = top;
    g.lineWidth = R * 0.08;
    g.beginPath();
    g.arc(r, r, R, 0, Math.PI * 2);
    g.stroke();
    g.fillStyle = '#000000';
    g.beginPath();
    g.arc(r, r, R * 0.96, 0, Math.PI * 2);
    g.fill();
  } else {
    for (let i = 0; i < 5; i++) {
      g.strokeStyle = rgba(top, 0.8 - i * 0.14);
      g.lineWidth = Math.max(1, R * 0.03);
      g.beginPath();
      g.arc(r, r, R * (0.25 + i * 0.19), 0, Math.PI * 2);
      g.stroke();
    }
    const core = g.createRadialGradient(r, r, 0, r, r, R * 0.4);
    core.addColorStop(0, 'rgba(255,255,255,1)');
    core.addColorStop(1, rgba(bottom, 0));
    g.fillStyle = core;
    g.fillRect(0, 0, px, px);
  }
  return c;
}

/** One parallax skyline layer: silhouettes, lit windows, neon roof edges. */
export function skylineSprite(w: number, h: number, seed: number, body: string, windows: string[], roof: string, density: number, litRate: number): HTMLCanvasElement {
  const c = makeCanvas(w, h);
  const g = c.getContext('2d')!;
  let s = seed;
  const r = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  let x = 0;
  while (x < w) {
    const bw = (0.04 + r() * 0.07) * w / density;
    const bh = (0.25 + 0.75 * r() * r()) * h;
    g.fillStyle = body;
    g.fillRect(x, h - bh, bw, bh);
    if (r() < 0.3) g.fillRect(x + bw * 0.25, h - bh - h * 0.06, bw * 0.5, h * 0.06);
    if (r() < 0.25) g.fillRect(x + bw * 0.5 - 1, h - bh - h * 0.14, 2, h * 0.14);
    if (r() < 0.5) {
      g.fillStyle = roof;
      g.globalAlpha = 0.85;
      g.fillRect(x, h - bh, bw, Math.max(1, h * 0.008));
      g.globalAlpha = 1;
    }
    for (let wy = h - bh + 5; wy < h - 4; wy += 8) {
      for (let wx = x + 3; wx < x + bw - 3; wx += 6) {
        if (r() < litRate) {
          g.globalAlpha = 0.35 + r() * 0.4;
          g.fillStyle = windows[(r() * windows.length) | 0];
          g.fillRect(wx, wy, 2, 3);
          g.globalAlpha = 1;
        }
      }
    }
    x += bw + r() * 4;
  }
  return c;
}
