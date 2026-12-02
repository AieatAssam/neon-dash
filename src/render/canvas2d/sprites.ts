/**
 * Pre-rendered glow sprites (radial gradients drawn once on offscreen
 * canvases). The frame loop never uses shadowBlur.
 */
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

/** Spike sprite: glowing triangle, base at bottom. size = px per tile. */
export function spikeSprite(color: string, tile: number): HTMLCanvasElement {
  const pad = tile * 0.35;
  const c = makeCanvas(tile + pad * 2, tile + pad * 2);
  const g = c.getContext('2d')!;
  const x0 = pad;
  const y0 = pad;
  const tri = () => {
    g.beginPath();
    g.moveTo(x0 + tile * 0.08, y0 + tile);
    g.lineTo(x0 + tile / 2, y0 + tile * 0.06);
    g.lineTo(x0 + tile * 0.92, y0 + tile);
    g.closePath();
  };
  g.shadowColor = color;
  g.shadowBlur = tile * 0.35; // one-time bake
  g.fillStyle = rgba(color, 0.35);
  tri();
  g.fill();
  g.shadowBlur = 0;
  const grad = g.createLinearGradient(0, y0, 0, y0 + tile);
  grad.addColorStop(0, '#ffffff');
  grad.addColorStop(0.35, color);
  grad.addColorStop(1, rgba(color, 0.3));
  g.fillStyle = grad;
  tri();
  g.fill();
  g.lineWidth = Math.max(1.5, tile * 0.06);
  g.strokeStyle = '#ffffff';
  g.globalAlpha = 0.85;
  tri();
  g.stroke();
  return c;
}
