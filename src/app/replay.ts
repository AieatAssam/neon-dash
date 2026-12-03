/**
 * Input logs for ghosts and replays.
 *
 * The sim is deterministic, so a run is fully described by its level and the
 * input edges it processed. We record edges from the sim's own `input` events
 * (the step that applied each edge and its exact song time), and play them
 * back with a feeder that queues each edge right before the step that applied
 * it live. Live inputs are quantized to a 10 µs grid before they reach the sim
 * (`quantizeInputT`), so the stored integer reproduces the exact same double
 * and a replay reproduces score, counts, combo and offsets exactly.
 *
 * Encoding (compact, URL-safe): 'a' + base64url(bytes), per edge:
 *   varint(step delta) | varint(flags: bit0 down, bit1 clamped) | [varint(zigzag(dq))]
 * where clamped edges (queued behind the sim, so applied at the step's start)
 * carry no time (t = (step - 1) * DT) and dq is the 10 µs tick delta.
 */
import { DT, SIM_HZ } from '../sim/constants';
import type { Level } from '../sim/level';
import { hashString } from '../sim/rng';
import { Run } from '../sim/run';
import type { SimEvent } from '../sim/events';
import { timeAtBeat } from '../sim/timeline';

export const INPUT_TICK = 1e5; // ticks per second (10 µs)

/** Round an input time onto the replay grid (applied to every live and bot input). */
export function quantizeInputT(t: number): number {
  return Math.round(t * INPUT_TICK) / INPUT_TICK;
}

export interface LoggedEdge {
  /** Sim step that applied the edge. */
  step: number;
  down: boolean;
  /** Exact song time the sim judged it at. */
  t: number;
}

/** Collects the applied edges from a run's event stream. */
export class InputLog {
  edges: LoggedEdge[] = [];
  reset(): void { this.edges = []; }
  note(events: readonly SimEvent[]): void {
    for (const e of events) if (e.type === 'input') this.edges.push({ step: e.step, down: e.down, t: e.inputT });
  }
}

// ------------------------------------------------------------------ encoding

function pushVar(out: number[], v: number): void {
  v = Math.max(0, Math.floor(v));
  while (v >= 0x80) { out.push((v & 0x7f) | 0x80); v = Math.floor(v / 128); }
  out.push(v);
}
const zz = (v: number) => (v < 0 ? -2 * v - 1 : 2 * v);
const unzz = (v: number) => (v & 1 ? -(v + 1) / 2 : v / 2);

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

function toB64(bytes: number[]): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    const k = Math.min(4, Math.ceil(((bytes.length - i) * 8) / 6));
    for (let j = 0; j < k; j++) s += B64[(n >> (18 - 6 * j)) & 63];
  }
  return s;
}

function fromB64(s: string): number[] {
  const out: number[] = [];
  let acc = 0;
  let bits = 0;
  for (const ch of s) {
    const v = B64.indexOf(ch);
    if (v < 0) throw new Error('bad input log');
    acc = (acc << 6) | v;
    bits += 6;
    if (bits >= 8) { bits -= 8; out.push((acc >> bits) & 0xff); }
  }
  return out;
}

const isClamped = (e: LoggedEdge) => e.t === (e.step - 1) * DT;

export function encodeInputs(edges: readonly LoggedEdge[]): string {
  const b: number[] = [];
  let step = 0;
  let q = 0;
  for (const e of edges) {
    pushVar(b, e.step - step);
    step = e.step;
    const cl = isClamped(e);
    pushVar(b, (e.down ? 1 : 0) | (cl ? 2 : 0));
    if (!cl) {
      const n = Math.round(e.t * INPUT_TICK);
      pushVar(b, zz(n - q));
      q = n;
    }
  }
  return 'a' + toB64(b);
}

export function decodeInputs(s: string): LoggedEdge[] {
  if (!s || s[0] !== 'a') throw new Error('unknown input log version');
  const b = fromB64(s.slice(1));
  let i = 0;
  const rd = () => {
    let v = 0;
    let m = 1;
    for (;;) {
      if (i >= b.length) throw new Error('truncated input log');
      const c = b[i++];
      v += (c & 0x7f) * m;
      if (c < 0x80) return v;
      m *= 128;
    }
  };
  const out: LoggedEdge[] = [];
  let step = 0;
  let q = 0;
  while (i < b.length) {
    step += rd();
    const f = rd();
    let t: number;
    if (f & 2) t = (step - 1) * DT;
    else { q += unzz(rd()); t = q / INPUT_TICK; }
    out.push({ step, down: !!(f & 1), t });
  }
  return out;
}

// ------------------------------------------------------------------ playback

/** Feeds logged edges into a run exactly at the steps that applied them live. */
export class ReplayFeeder {
  private i = 0;
  constructor(readonly edges: readonly LoggedEdge[]) {}
  reset(): void { this.i = 0; }
  /** Same contract as Run.advanceTo, but queues each edge just before its step. */
  advance(run: Run, t: number): void {
    const target = Math.floor(t * SIM_HZ + 1e-9);
    const E = this.edges;
    while (run.state.status === 'running' && run.state.step < target) {
      const k = run.state.step + 1;
      while (this.i < E.length && E[this.i].step <= k) {
        const e = E[this.i++];
        if (e.step === k) run.input(e.down, Math.min(e.t, k * DT));
      }
      run.stepOnce();
    }
  }
  get done(): boolean { return this.i >= this.edges.length; }
}

/** Headless: play a log to the end of the level (or death). */
export function playLog(level: Level, edges: readonly LoggedEdge[]): Run {
  const run = new Run(level, { record: false });
  const f = new ReplayFeeder(edges);
  const end = timeAtBeat(level.timeline, level.endBeat) + 1;
  f.advance(run, end);
  run.drainEvents();
  return run;
}

// ------------------------------------------------------------------ level hash

const hashCache = new WeakMap<Level, string>();

/** Content hash of everything that affects a run (ghosts of another version are invalid). */
export function levelHash(level: Level): string {
  let h = hashCache.get(level);
  if (h) return h;
  const song = level.song;
  const body = JSON.stringify({
    c: level.cues, o: level.objects, e: level.endBeat, x: level.endX, m: level.startMode,
    s: [song.id, song.bpm, song.offsetSec, song.beatsPerBar, song.lengthBars],
    k: (level as unknown as { corridors?: unknown }).corridors ?? null,
    tl: level.timeline,
  });
  h = (hashString(body) >>> 0).toString(36) + body.length.toString(36);
  hashCache.set(level, h);
  return h;
}
