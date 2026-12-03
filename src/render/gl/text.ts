/**
 * Text atlas for in-world popups: strings are baked once into a 2D canvas
 * (R = sharp glyphs, G = soft halo) and uploaded as one texture. New strings
 * are added on demand; when full, the atlas resets (rare: the set of strings
 * is small).
 */
export interface GlyphRect {
  u0: number; v0: number; u1: number; v1: number;
  /** width / height of the baked string. */
  aspect: number;
}

const W = 1024;
const H = 1024;
const ROW = 112;
const FONT_PX = 76;

export class TextAtlas {
  readonly canvas: HTMLCanvasElement;
  private g: CanvasRenderingContext2D;
  private map = new Map<string, GlyphRect>();
  private x = 0;
  private y = 0;
  tex: WebGLTexture;
  private dirty = true;

  constructor(private gl: WebGL2RenderingContext) {
    this.canvas = document.createElement('canvas');
    this.canvas.width = W;
    this.canvas.height = H;
    this.g = this.canvas.getContext('2d', { willReadFrequently: false })!;
    this.tex = gl.createTexture()!;
    this.reset();
  }

  private reset(): void {
    this.map.clear();
    this.x = 0;
    this.y = 0;
    this.g.fillStyle = '#000';
    this.g.fillRect(0, 0, W, H);
    this.dirty = true;
  }

  get(text: string): GlyphRect {
    let r = this.map.get(text);
    if (r) return r;
    const g = this.g;
    let font = `italic 900 ${FONT_PX}px "Arial Black", "Segoe UI", system-ui, sans-serif`;
    g.font = font;
    let tw = Math.ceil(g.measureText(text).width) + 40;
    if (tw > W) {
      // long merged banners: bake at a smaller size instead of clipping the ends
      const px = Math.floor((FONT_PX * (W - 48)) / (tw - 40));
      font = `italic 900 ${px}px "Arial Black", "Segoe UI", system-ui, sans-serif`;
      g.font = font;
      tw = Math.ceil(g.measureText(text).width) + 40;
    }
    const w = Math.min(W, tw);
    if (this.x + w > W) {
      this.x = 0;
      this.y += ROW;
    }
    if (this.y + ROW > H) {
      this.reset();
      return this.get(text);
    }
    const x0 = this.x;
    const y0 = this.y;
    g.save();
    g.beginPath();
    g.rect(x0, y0, w, ROW);
    g.clip();
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.font = font;
    const cx = x0 + w / 2;
    const cy = y0 + ROW / 2 + 4;
    // halo in green (baked blur, one time)
    g.globalCompositeOperation = 'lighter';
    g.shadowColor = '#00ff00';
    g.shadowBlur = 16;
    g.fillStyle = '#00a000';
    g.fillText(text, cx, cy);
    g.shadowBlur = 0;
    // sharp glyphs in red with a dark outline feel (outline drawn as halo boost)
    g.lineWidth = 6;
    g.strokeStyle = '#006000';
    g.strokeText(text, cx, cy);
    g.fillStyle = '#ff0000';
    g.fillText(text, cx, cy);
    g.restore();
    this.x += w;
    r = { u0: x0 / W, v0: y0 / H, u1: (x0 + w) / W, v1: (y0 + ROW) / H, aspect: w / ROW };
    this.map.set(text, r);
    this.dirty = true;
    return r;
  }

  /** Upload if strings were added since the last frame. */
  sync(): void {
    if (!this.dirty) return;
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, this.canvas);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    this.dirty = false;
  }

  /** After a context restore: re-create the texture and re-upload. */
  restore(gl: WebGL2RenderingContext): void {
    this.gl = gl;
    this.tex = gl.createTexture()!;
    this.dirty = true;
  }

  dispose(): void {
    this.gl.deleteTexture(this.tex);
  }
}
