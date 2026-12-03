/**
 * Pooled struct-of-arrays particles for the Canvas 2D tier (no allocation
 * per frame). When full, the oldest slot is overwritten (ring cursor).
 */
export const enum PShape { Dot = 0, Square = 1, Line = 2, Ring = 3 }

export class Particles {
  readonly cap: number;
  n = 0;
  private cursor = 0;
  x: Float32Array; y: Float32Array; vx: Float32Array; vy: Float32Array;
  life: Float32Array; max: Float32Array; size: Float32Array; rot: Float32Array; vr: Float32Array; grav: Float32Array; drag: Float32Array;
  color: Uint8Array; shape: Uint8Array;

  constructor(cap: number) {
    this.cap = cap;
    this.x = new Float32Array(cap); this.y = new Float32Array(cap);
    this.vx = new Float32Array(cap); this.vy = new Float32Array(cap);
    this.life = new Float32Array(cap); this.max = new Float32Array(cap);
    this.size = new Float32Array(cap); this.rot = new Float32Array(cap); this.vr = new Float32Array(cap);
    this.grav = new Float32Array(cap); this.drag = new Float32Array(cap);
    this.color = new Uint8Array(cap); this.shape = new Uint8Array(cap);
  }

  clear(): void { this.n = 0; this.cursor = 0; }

  spawn(x: number, y: number, vx: number, vy: number, life: number, size: number, color: number, shape: PShape = PShape.Dot, grav = 0, drag = 0, vr = 0): void {
    let i = this.n;
    if (i >= this.cap) {
      i = this.cursor;
      this.cursor = (this.cursor + 1) % this.cap;
    } else this.n++;
    this.x[i] = x; this.y[i] = y; this.vx[i] = vx; this.vy[i] = vy;
    this.life[i] = life; this.max[i] = life; this.size[i] = size; this.color[i] = color; this.shape[i] = shape;
    this.grav[i] = grav; this.drag[i] = drag; this.rot[i] = Math.random() * 6.283; this.vr[i] = vr;
  }

  update(dt: number): void {
    let i = 0;
    while (i < this.n) {
      this.life[i] -= dt;
      if (this.life[i] <= 0) {
        const j = --this.n;
        this.x[i] = this.x[j]; this.y[i] = this.y[j]; this.vx[i] = this.vx[j]; this.vy[i] = this.vy[j];
        this.life[i] = this.life[j]; this.max[i] = this.max[j]; this.size[i] = this.size[j]; this.color[i] = this.color[j];
        this.shape[i] = this.shape[j]; this.grav[i] = this.grav[j]; this.drag[i] = this.drag[j]; this.rot[i] = this.rot[j]; this.vr[i] = this.vr[j];
        if (this.cursor > this.n) this.cursor = 0;
        continue;
      }
      const d = 1 - this.drag[i] * dt;
      this.vx[i] *= d;
      this.vy[i] = this.vy[i] * d - this.grav[i] * dt;
      this.x[i] += this.vx[i] * dt;
      this.y[i] += this.vy[i] * dt;
      this.rot[i] += this.vr[i] * dt;
      i++;
    }
  }
}
