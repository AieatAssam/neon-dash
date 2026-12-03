/**
 * Stateless GPU particles. Each particle is written ONCE at spawn (start
 * position, velocity, birth time, life, drag, gravity, sizes, colour) into a
 * ring buffer; the vertex shader evaluates its closed-form motion at the
 * current time. JS cost is the spawn write only, the GPU cost is bounded by
 * the live window of the ring (only blocks that may hold live particles are
 * drawn). Births may lie in the future (scheduled bursts, fireworks).
 */
export const P_FLOATS = 16;
const BLOCK = 256;

export const enum PS {
  Dot = 0, Square = 1, Streak = 2, Ring = 3, Tri = 4, Pixel = 5, Sparkle = 6,
}

export class GpuParticles {
  readonly cap: number;
  private data: Float32Array;
  private head = 0;
  /** Dirty spans in particle indices since the last upload: current [lo, hi) and one saved span before a wrap. */
  private lo = 0;
  private hi = 0;
  private sLo = 0;
  private sHi = 0;
  private full = false;
  /** Latest death time of any particle written to each block. */
  private blockDeath: Float64Array;
  private vao: WebGLVertexArrayObject;
  private vbo: WebGLBuffer;
  /** Live instance count drawn last frame (approximate: whole blocks). */
  drawn = 0;
  spawned = 0;
  /** Budget fraction allowed by the governor (0..1 of cap). */
  limit = 1;

  constructor(private gl: WebGL2RenderingContext, cap: number) {
    cap = Math.max(BLOCK, Math.ceil(cap / BLOCK) * BLOCK);
    this.cap = cap;
    this.data = new Float32Array(cap * P_FLOATS);
    this.blockDeath = new Float64Array(cap / BLOCK).fill(-1);
    this.vao = gl.createVertexArray()!;
    this.vbo = gl.createBuffer()!;
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
    gl.bufferData(gl.ARRAY_BUFFER, this.data.byteLength, gl.DYNAMIC_DRAW);
    for (let i = 0; i < 4; i++) {
      gl.enableVertexAttribArray(i);
      gl.vertexAttribDivisor(i, 1);
    }
    this.bindAt(0);
    gl.bindVertexArray(null);
  }

  private bindAt(first: number): void {
    const gl = this.gl;
    const stride = P_FLOATS * 4;
    const base = first * stride;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
    for (let i = 0; i < 4; i++) gl.vertexAttribPointer(i, 4, gl.FLOAT, false, stride, base + i * 16);
  }

  /**
   * Spawn one particle. Units: tiles, seconds. g = downward acceleration,
   * drag = linear drag per second, spin = rad/s. Colour may be HDR (> 1).
   */
  emit(
    now: number, x: number, y: number, vx: number, vy: number, life: number,
    size0: number, size1: number, r: number, g: number, b: number, a: number,
    shape: PS, drag = 0, grav = 0, spin = 0, delay = 0,
  ): void {
    const i = this.head;
    // effective capacity under the governor: wrap early
    const capNow = Math.max(BLOCK, Math.floor((this.cap * this.limit) / BLOCK) * BLOCK);
    this.head = i + 1 >= capNow ? 0 : i + 1;
    const d = this.data;
    const o = i * P_FLOATS;
    const birth = now + delay;
    d[o] = x; d[o + 1] = y; d[o + 2] = vx; d[o + 3] = vy;
    d[o + 4] = birth; d[o + 5] = life; d[o + 6] = drag; d[o + 7] = grav;
    d[o + 8] = size0; d[o + 9] = size1; d[o + 10] = spin; d[o + 11] = shape;
    d[o + 12] = r; d[o + 13] = g; d[o + 14] = b; d[o + 15] = a;
    const blk = (i / BLOCK) | 0;
    const death = birth + life;
    if (death > this.blockDeath[blk]) this.blockDeath[blk] = death;
    if (this.hi === this.lo) {
      this.lo = i;
      this.hi = i + 1;
    } else if (i === this.hi) {
      this.hi++;
    } else if (this.sHi === this.sLo) {
      this.sLo = this.lo;
      this.sHi = this.hi;
      this.lo = i;
      this.hi = i + 1;
    } else {
      this.full = true;
    }
    this.spawned++;
  }

  /** Mark everything dead (respawn): cheap, the shader also gates on u_minBirth. */
  clear(): void {
    this.blockDeath.fill(-1);
  }

  /** Upload the spans written since the last call. */
  upload(): void {
    if (this.hi === this.lo && !this.full) return;
    const gl = this.gl;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
    if (this.full) {
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.data);
    } else {
      gl.bufferSubData(gl.ARRAY_BUFFER, this.lo * P_FLOATS * 4, this.data, this.lo * P_FLOATS, (this.hi - this.lo) * P_FLOATS);
      if (this.sHi > this.sLo) gl.bufferSubData(gl.ARRAY_BUFFER, this.sLo * P_FLOATS * 4, this.data, this.sLo * P_FLOATS, (this.sHi - this.sLo) * P_FLOATS);
    }
    this.lo = this.hi = this.sLo = this.sHi = 0;
    this.full = false;
  }

  /** Draw the live blocks (1 or 2 instanced draws). Returns draw calls issued. */
  draw(now: number): number {
    const nb = this.blockDeath.length;
    const bd = this.blockDeath;
    // live blocks; ranges of consecutive live blocks are drawn together
    const gl = this.gl;
    gl.bindVertexArray(this.vao);
    let calls = 0;
    let drawn = 0;
    let runStart = -1;
    for (let b = 0; b <= nb; b++) {
      const live = b < nb && bd[b] > now;
      if (live && runStart < 0) runStart = b;
      else if (!live && runStart >= 0) {
        const first = runStart * BLOCK;
        const count = (b - runStart) * BLOCK;
        this.bindAt(first);
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, count);
        calls++;
        drawn += count;
        runStart = -1;
      }
    }
    gl.bindVertexArray(null);
    this.drawn = drawn;
    return calls;
  }

  dispose(): void {
    this.gl.deleteBuffer(this.vbo);
    this.gl.deleteVertexArray(this.vao);
  }
}
