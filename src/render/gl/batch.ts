/**
 * Instanced SDF shape batch: one draw call per flush, 16 floats per
 * instance, fixed-capacity typed array (no per-frame allocation).
 */
import type { Shape } from './shaders';

export const SHAPE_FLOATS = 16;

export class ShapeBatch {
  readonly cap: number;
  readonly data: Float32Array;
  n = 0;
  private vao: WebGLVertexArrayObject;
  private vbo: WebGLBuffer;

  constructor(private gl: WebGL2RenderingContext, cap: number) {
    this.cap = cap;
    this.data = new Float32Array(cap * SHAPE_FLOATS);
    this.vao = gl.createVertexArray()!;
    this.vbo = gl.createBuffer()!;
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
    gl.bufferData(gl.ARRAY_BUFFER, this.data.byteLength, gl.DYNAMIC_DRAW);
    const stride = SHAPE_FLOATS * 4;
    const attr = (loc: number, size: number, off: number) => {
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, size, gl.FLOAT, false, stride, off * 4);
      gl.vertexAttribDivisor(loc, 1);
    };
    attr(0, 2, 0);
    attr(1, 2, 2);
    attr(2, 2, 4);
    attr(3, 4, 6);
    attr(4, 4, 10);
    attr(5, 2, 14);
    gl.bindVertexArray(null);
  }

  /**
   * Add one shape. (x, y) centre in world tiles, (hw, hh) half size, rot in
   * radians. Colour rgb may exceed 1 (HDR). stroke = rim width, glow = glow
   * radius, core = dark matte fill opacity, extra = shape parameter,
   * fillEm = emissive fill, e1 = shape aux.
   */
  push(
    x: number, y: number, hw: number, hh: number, rot: number, shape: Shape,
    r: number, g: number, b: number, a: number,
    stroke: number, glow: number, core: number, extra: number, fillEm = 0, e1 = 0,
  ): void {
    if (this.n >= this.cap) return;
    const d = this.data;
    const o = this.n++ * SHAPE_FLOATS;
    d[o] = x; d[o + 1] = y; d[o + 2] = hw; d[o + 3] = hh; d[o + 4] = rot; d[o + 5] = shape;
    d[o + 6] = r; d[o + 7] = g; d[o + 8] = b; d[o + 9] = a;
    d[o + 10] = stroke; d[o + 11] = glow; d[o + 12] = core; d[o + 13] = extra; d[o + 14] = fillEm; d[o + 15] = e1;
  }

  /** Uploads and draws everything pushed so far. Returns instances drawn. */
  flush(): number {
    const n = this.n;
    if (!n) return 0;
    const gl = this.gl;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.data, 0, n * SHAPE_FLOATS);
    gl.bindVertexArray(this.vao);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, n);
    gl.bindVertexArray(null);
    this.n = 0;
    return n;
  }

  dispose(): void {
    this.gl.deleteBuffer(this.vbo);
    this.gl.deleteVertexArray(this.vao);
  }
}
