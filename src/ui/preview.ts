/**
 * Self-drawn locker preview of a skin + trail + hue (Canvas 2D). An
 * approximation of what the in-game renderers draw for each cosmetic id.
 */
export interface PreviewOpts { skin: string; trail: string; hue: number; t: number; still: boolean; /** Small locker tile: no floor, centred. */ tile?: boolean }

const BASE = '#22f0ff';
const PINK = '#ff2bd6';

function hsl(h: number, s = 100, l = 60): string {
  return `hsl(${h}, ${s}%, ${l}%)`;
}

export function drawPreview(cv: HTMLCanvasElement, o: PreviewOpts): void {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const W = cv.clientWidth || cv.width;
  const H = cv.clientHeight || cv.height;
  if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) {
    cv.width = Math.round(W * dpr);
    cv.height = Math.round(H * dpr);
  }
  const g = cv.getContext('2d');
  if (!g) return;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, W, H);
  const col = o.hue >= 0 ? hsl(o.hue) : BASE;
  const col2 = o.hue >= 0 ? hsl((o.hue + 300) % 360) : PINK;
  if (o.tile) {
    const size = H * 0.42;
    const cx = o.trail && o.trail !== 'none' ? W * 0.66 : W / 2;
    const pts: Array<[number, number]> = [];
    for (let k = 0; k < 14; k++) pts.push([cx - k * (W / 22), H / 2 + Math.sin(k * 0.5) * H * 0.08]);
    if (o.trail && o.trail !== 'none') drawTrail(g, o.trail, pts, size, col, col2, 0.3);
    g.save();
    g.translate(cx, H / 2);
    drawSkin(g, o.skin, size, col, col2, 0, 0.3);
    g.restore();
    return;
  }
  // floor grid
  const floorY = H * 0.74;
  g.strokeStyle = 'rgba(155,92,255,.35)';
  g.lineWidth = 1;
  for (let i = -2; i < 16; i++) {
    const x = ((i * 40 - (o.still ? 0 : (o.t * 160) % 40)) | 0) + 0.5;
    g.beginPath();
    g.moveTo(x, floorY);
    g.lineTo(x - 50, H);
    g.stroke();
  }
  g.strokeStyle = 'rgba(34,240,255,.7)';
  g.lineWidth = 2;
  g.beginPath();
  g.moveTo(0, floorY);
  g.lineTo(W, floorY);
  g.stroke();
  // runner: hops once per beat (120 BPM)
  const beat = o.still ? 0.5 : (o.t * 2) % 1;
  const size = Math.min(46, H * 0.24);
  const hop = 4 * beat * (1 - beat);
  const cx = W * 0.6;
  const cy = floorY - size / 2 - hop * size * 1.3;
  const rot = o.still ? 0 : beat * Math.PI / 2;
  // trail (history of the same arc)
  const pts: Array<[number, number]> = [];
  for (let k = 0; k < 26; k++) {
    const b = beat - k * 0.03;
    const bb = ((b % 1) + 1) % 1;
    pts.push([cx - k * 9, floorY - size / 2 - 4 * bb * (1 - bb) * size * 1.3]);
  }
  drawTrail(g, o.trail, pts, size, col, col2, o.t);
  g.save();
  g.translate(cx, cy);
  drawSkin(g, o.skin, size, col, col2, rot, o.t);
  g.restore();
}

function drawTrail(g: CanvasRenderingContext2D, trail: string, p: Array<[number, number]>, size: number, col: string, col2: string, t: number): void {
  g.save();
  g.lineCap = 'round';
  g.lineJoin = 'round';
  g.globalCompositeOperation = 'lighter';
  const n = p.length;
  if (trail === 'ribbon' || trail === 'comet' || trail === 'laser' || trail === 'rainbow') {
    for (let k = 1; k < n; k++) {
      const u = 1 - k / n;
      g.globalAlpha = u * (trail === 'laser' ? 1 : 0.75);
      g.strokeStyle = trail === 'rainbow' ? hsl((k * 18 + t * 200) % 360) : k % 2 && trail === 'ribbon' ? col2 : col;
      g.lineWidth = trail === 'laser' ? 2.5 : trail === 'comet' ? size * 0.75 * u : size * 0.45 * (trail === 'rainbow' ? 1 : u);
      g.beginPath();
      g.moveTo(p[k - 1][0], p[k - 1][1]);
      g.lineTo(p[k][0], p[k][1]);
      g.stroke();
    }
    if (trail === 'comet') {
      g.globalAlpha = 0.5;
      g.fillStyle = col2;
      g.beginPath();
      g.arc(p[0][0], p[0][1], size * 0.5, 0, Math.PI * 2);
      g.fill();
    }
  } else if (trail === 'sparks') {
    for (let k = 1; k < n; k += 1) {
      const u = 1 - k / n;
      const j = Math.sin(k * 12.9898 + Math.floor(t * 8)) * 43758.5453;
      const r = (j - Math.floor(j)) - 0.5;
      g.globalAlpha = u;
      g.fillStyle = k % 3 ? col : '#fff';
      g.fillRect(p[k][0] + r * 8, p[k][1] + r * size * 0.9, 3, 3);
    }
  } else if (trail === 'pixels') {
    for (let k = 2; k < n; k += 2) {
      const u = 1 - k / n;
      const s = Math.max(3, size * 0.35 * u);
      g.globalAlpha = u * (Math.floor(t * 4 + k) % 3 ? 1 : 0.35);
      g.fillStyle = k % 4 ? col : col2;
      g.fillRect(Math.round(p[k][0] - s / 2), Math.round(p[k][1] - s / 2), Math.round(s), Math.round(s));
    }
  }
  g.restore();
}

function glowRect(g: CanvasRenderingContext2D, s: number, col: string): void {
  g.shadowColor = col;
  g.shadowBlur = s * 0.45;
  g.strokeStyle = col;
  g.lineWidth = Math.max(2, s * 0.09);
  g.strokeRect(-s / 2, -s / 2, s, s);
  g.shadowBlur = 0;
}

function drawSkin(g: CanvasRenderingContext2D, skin: string, s: number, col: string, col2: string, rot: number, t: number): void {
  g.rotate(rot);
  const h = s / 2;
  switch (skin) {
    case 'prism': {
      const faces: Array<[number, number, number, number, number, number, string]> = [
        [-h, -h, h, -h, 0, 0, col], [h, -h, h, h, 0, 0, col2], [h, h, -h, h, 0, 0, '#9b5cff'], [-h, h, -h, -h, 0, 0, '#ffffff'],
      ];
      for (const f of faces) {
        g.globalAlpha = 0.55;
        g.fillStyle = f[6];
        g.beginPath(); g.moveTo(f[0], f[1]); g.lineTo(f[2], f[3]); g.lineTo(f[4], f[5]); g.closePath(); g.fill();
      }
      g.globalAlpha = 1;
      glowRect(g, s, '#ffffff');
      break;
    }
    case 'glitch': {
      g.globalCompositeOperation = 'lighter';
      const j = Math.floor(t * 12) % 3 - 1;
      g.fillStyle = 'rgba(255,43,214,.8)'; g.fillRect(-h - 3 + j, -h, s, s);
      g.fillStyle = 'rgba(34,240,255,.8)'; g.fillRect(-h + 3 - j, -h, s, s);
      g.globalCompositeOperation = 'source-over';
      g.fillStyle = '#07020f';
      for (let y = -h + 4; y < h; y += 7) g.fillRect(-h - 4, y, s + 8, 2);
      break;
    }
    case 'halo': {
      g.fillStyle = col; g.globalAlpha = 0.25; g.fillRect(-h, -h, s, s); g.globalAlpha = 1;
      glowRect(g, s, col);
      g.rotate(-rot);
      g.strokeStyle = col2; g.lineWidth = 2.5; g.shadowColor = col2; g.shadowBlur = 10;
      g.beginPath(); g.ellipse(0, -h * 1.45, s * 0.55, s * 0.16, 0, 0, Math.PI * 2); g.stroke();
      g.shadowBlur = 0;
      break;
    }
    case 'fang': {
      g.fillStyle = '#07020f'; g.fillRect(-h, -h, s, s);
      glowRect(g, s, col2);
      g.fillStyle = col2;
      const teeth = 4;
      for (let i = 0; i < teeth; i++) {
        const x0 = -h + (i * s) / teeth;
        g.beginPath(); g.moveTo(x0, h); g.lineTo(x0 + s / teeth / 2, h + s * 0.22); g.lineTo(x0 + s / teeth, h); g.fill();
        g.beginPath(); g.moveTo(x0, -h); g.lineTo(x0 + s / teeth / 2, -h - s * 0.22); g.lineTo(x0 + s / teeth, -h); g.fill();
      }
      g.fillStyle = col; g.fillRect(-h * 0.5, -h * 0.35, s * 0.2, s * 0.2); g.fillRect(h * 0.3, -h * 0.35, s * 0.2, s * 0.2);
      break;
    }
    case 'ghost': {
      for (let k = 2; k >= 0; k--) {
        g.save();
        g.translate(-k * s * 0.35, 0);
        g.globalAlpha = k === 0 ? 0.85 : 0.25 / k;
        g.fillStyle = col; g.fillRect(-h, -h, s, s);
        g.restore();
      }
      g.globalAlpha = 1;
      glowRect(g, s, '#ffffff');
      break;
    }
    case 'nova': {
      g.shadowColor = col2; g.shadowBlur = s * 0.6;
      g.fillStyle = col2;
      g.beginPath();
      for (let i = 0; i < 16; i++) {
        const a = (i / 16) * Math.PI * 2;
        const r = i % 2 ? h * 0.45 : h * 1.15;
        g.lineTo(Math.cos(a) * r, Math.sin(a) * r);
      }
      g.closePath(); g.fill();
      g.shadowBlur = 0;
      g.fillStyle = '#fff'; g.beginPath(); g.arc(0, 0, h * 0.35, 0, Math.PI * 2); g.fill();
      break;
    }
    case 'vector': {
      const c = '#b6ff2e';
      g.strokeStyle = c; g.lineWidth = 2; g.shadowColor = c; g.shadowBlur = 8;
      g.strokeRect(-h, -h, s, s);
      g.strokeRect(-h * 0.45, -h * 0.45, s * 0.45, s * 0.45);
      g.beginPath();
      g.moveTo(-h, -h); g.lineTo(-h * 0.45, -h * 0.45);
      g.moveTo(h, -h); g.lineTo(0, -h * 0.45);
      g.moveTo(h, h); g.lineTo(0, 0);
      g.moveTo(-h, h); g.lineTo(-h * 0.45, 0);
      g.stroke();
      g.shadowBlur = 0;
      break;
    }
    default: {
      g.fillStyle = col; g.globalAlpha = 0.2; g.fillRect(-h, -h, s, s); g.globalAlpha = 1;
      glowRect(g, s, col);
      g.fillStyle = '#fff';
      g.fillRect(-h * 0.36, -h * 0.36, s * 0.36, s * 0.36);
    }
  }
}
