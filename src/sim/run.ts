/**
 * Deterministic run simulation. Pure TypeScript: no DOM, no audio, no unseeded randomness.
 *
 *   const run = createRun(level, { practice: false });
 *   run.input(true, songTimeSec);   // queue a press edge (exact song time)
 *   run.advanceTo(songTimeSec);     // step at SIM_HZ until caught up
 *   const events = run.drainEvents();
 *   const snap = run.snapshot(); ... run.restore(snap);
 *
 * Player x is a pure function of song time (timeline). Only the vertical axis,
 * mode, gravity, size and scoring evolve as state.
 */
import {
  BEAT_SURVIVAL_SCORE, COMBO_MILESTONES, COYOTE_SEC, DT, GRADE_SCORE, HYPE, JUDGE_WINDOWS, JUMP_BUFFER_SEC,
  LAND_SNAP, PHYS, PLAYER_FOOT_SCALE, PLAYER_HAZARD_SCALE, PLAYER_SIZE, PLAYER_SIZE_MINI, RING_BUFFER_SEC,
  SHARD_SCORE, SIM_HZ, TILES_PER_BEAT, WORLD_MAX_Y, WORLD_MIN_Y,
} from './constants';
import type { DeathCause, Grade, RunResults, SimEvent } from './events';
import { accuracyOf, gradeForOffset, multiplierForCombo, rankFor } from './judge';
import {
  blockRectAt, corridorAtX, pulseStateAt, sawPosAt,
  type Cue, type Level, type LevelObject, type PlayMode, type PortalEffect, type RingObj,
} from './level';
import { sectionIndexAtBar } from './song';
import { beatAtTime, speedAtBeat, timeAtBeat, xAtBeat } from './timeline';

export interface PlayerState {
  /** Bottom edge (tiles). */
  y: number;
  /** Vertical velocity, tiles per beat, world up positive. */
  vy: number;
  mode: PlayMode;
  /** 1 = gravity pulls down, -1 = pulls up. */
  gravity: 1 | -1;
  mini: boolean;
  grounded: boolean;
  /** Seconds of coyote time left after walking off a ledge. */
  coyote: number;
  /** Seconds a buffered press stays valid. */
  buffer: number;
  holding: boolean;
  /** Beats of dash glide left. */
  dashLeft: number;
  /** Visual rotation hint in turns (renderers may use or ignore). */
  airTime: number;
}

export interface RunState {
  step: number;
  t: number;
  beat: number;
  x: number;
  speed: number;
  player: PlayerState;
  /** Previous step's player y (for render interpolation). */
  prevY: number;
  /** One-shot flags per object id (pads, rings, portals, shards, checkpoints). */
  used: Uint8Array;
  /** Per cue: 0 pending, 1 judged, 2 skipped (optional cue never hit). */
  cueState: Uint8Array;
  nextCue: number;
  score: number;
  combo: number;
  maxCombo: number;
  multiplier: number;
  hype: number;
  overdriveLeft: number;
  counts: Record<Grade, number>;
  offsetSum: number;
  offsetN: number;
  shards: number;
  section: number;
  lastBeatInt: number;
  objLo: number;
  status: 'running' | 'dead' | 'complete';
  deathCause: DeathCause | null;
  deathObj: number;
  /** Input edges recorded this run (for replays/ghosts). */
  inputsRecorded: number;
}

export interface InputEdge { down: boolean; t: number }

export interface RunOptions {
  practice?: boolean;
  /** Record every input edge (for ghosts/replays). Default true. */
  record?: boolean;
}

export interface Snapshot {
  state: RunState;
  pending: InputEdge[];
  recordedLen: number;
}

/** Grounded players stick to a surface that drops at most this far in one step (moving platforms). */
const STICK = 0.12;

const EMPTY_COUNTS = (): Record<Grade, number> => ({ perfect: 0, great: 0, ok: 0, miss: 0, off: 0 });

export function initialState(level: Level): RunState {
  const tl = level.timeline;
  const t = 0;
  const beat = beatAtTime(tl, t);
  return {
    step: 0, t, beat, x: xAtBeat(tl, beat), speed: speedAtBeat(tl, beat),
    player: { y: 0, vy: 0, mode: level.startMode, gravity: 1, mini: false, grounded: true, coyote: 0, buffer: 0, holding: false, dashLeft: 0, airTime: 0 },
    prevY: 0,
    used: new Uint8Array(level.objects.length),
    cueState: new Uint8Array(level.cues.length),
    nextCue: 0,
    score: 0, combo: 0, maxCombo: 0, multiplier: 1, hype: 0, overdriveLeft: 0,
    counts: EMPTY_COUNTS(), offsetSum: 0, offsetN: 0,
    shards: 0, section: -1, lastBeatInt: Math.floor(beat) - 1, objLo: 0,
    status: 'running', deathCause: null, deathObj: -1, inputsRecorded: 0,
  };
}

export function cloneState(s: RunState): RunState {
  return { ...s, player: { ...s.player }, used: s.used.slice(), cueState: s.cueState.slice(), counts: { ...s.counts } };
}

export class Run {
  readonly level: Level;
  readonly practice: boolean;
  state: RunState;
  /** Practice checkpoints reached so far (most recent last). */
  readonly checkpoints: Array<{ objId: number; beat: number; snap: Snapshot }> = [];
  /** All input edges fed to this run, in order (replay data). */
  readonly recorded: InputEdge[] = [];
  private pending: InputEdge[] = [];
  private events: SimEvent[] = [];
  private readonly record: boolean;
  private readonly pits: Array<{ x0: number; x1: number }>;
  private readonly sectionStartBars: Set<number>;

  constructor(level: Level, opts: RunOptions = {}) {
    this.level = level;
    this.practice = !!opts.practice;
    this.record = opts.record !== false;
    this.state = initialState(level);
    this.pits = level.objects.filter((o) => o.kind === 'pit').map((o) => ({ x0: o.x, x1: o.x + (o as { w: number }).w }));
    this.sectionStartBars = new Set(level.song.sections.map((s) => s.startBar));
  }

  // ------------------------------------------------------------------ API

  /** Queue an input edge at an exact song time. Times earlier than the current step are clamped. */
  input(down: boolean, t: number): void {
    const edge = { down, t: Math.max(t, this.state.t) };
    // keep pending sorted (inputs normally arrive in order)
    let i = this.pending.length;
    while (i > 0 && this.pending[i - 1].t > edge.t) i--;
    this.pending.splice(i, 0, edge);
    if (this.record) this.recorded.push(edge);
  }

  /** Step until the sim time reaches t (or the run ends). Returns steps taken. */
  advanceTo(t: number): number {
    let n = 0;
    const target = Math.floor(t * SIM_HZ + 1e-9);
    while (this.state.status === 'running' && this.state.step < target) {
      this.stepOnce();
      n++;
    }
    return n;
  }

  /** Advance exactly n steps. */
  stepN(n: number): void {
    for (let i = 0; i < n && this.state.status === 'running'; i++) this.stepOnce();
  }

  drainEvents(): SimEvent[] {
    const e = this.events;
    this.events = [];
    return e;
  }

  /** Peek without draining. */
  peekEvents(): readonly SimEvent[] {
    return this.events;
  }

  snapshot(): Snapshot {
    return { state: cloneState(this.state), pending: this.pending.map((e) => ({ ...e })), recordedLen: this.recorded.length };
  }

  restore(s: Snapshot): void {
    this.state = cloneState(s.state);
    this.pending = s.pending.map((e) => ({ ...e }));
    this.recorded.length = Math.min(this.recorded.length, s.recordedLen);
    this.events = [];
  }

  /** Practice: restore the latest checkpoint. Returns its song time, or null if none. */
  restoreCheckpoint(): number | null {
    const cp = this.checkpoints[this.checkpoints.length - 1];
    if (!cp) return null;
    this.restore(cp.snap);
    // a retry starts with the button up
    this.state.player.holding = false;
    this.state.player.buffer = 0;
    this.pending = [];
    return this.state.t;
  }

  results(): RunResults {
    return computeResults(this.level, this.state, this.practice);
  }

  // ------------------------------------------------------------------ step

  private emit(e: SimEvent): void {
    this.events.push(e);
  }

  stepOnce(): void {
    const s = this.state;
    const L = this.level;
    const tl = L.timeline;
    const p = s.player;
    s.step++;
    s.t = s.step * DT;
    const prevBeat = s.beat;
    s.beat = beatAtTime(tl, s.t);
    s.x = xAtBeat(tl, s.beat);
    s.speed = speedAtBeat(tl, s.beat);
    s.prevY = p.y;
    const dtb = s.beat - prevBeat; // beats per step
    const step = s.step;
    const t = s.t;

    this.beatEvents();

    // ---- inputs falling in this step
    while (this.pending.length && this.pending[0].t <= t + 1e-12) {
      const e = this.pending.shift()!;
      this.emit({ type: 'input', step, t, down: e.down, inputT: e.t });
      if (e.down) {
        if (p.holding) continue; // ignore duplicate downs
        p.holding = true;
        p.buffer = Math.max(JUMP_BUFFER_SEC, RING_BUFFER_SEC);
        this.judgeEdge('press', e.t, false);
        if (p.mode === 'hop' && p.dashLeft <= 0 && !this.ringAvailable()) {
          p.vy = (p.mini ? PHYS.hopMini.hopVel : PHYS.hop.hopVel) * p.gravity;
          p.grounded = false;
          p.buffer = 0;
          this.emit({ type: 'jump', step, t, kind: 'hop', x: s.x, y: p.y });
        }
      } else {
        if (!p.holding) continue;
        p.holding = false;
        this.judgeEdge('release', e.t, false);
      }
    }

    // ---- rings (priority over ground actions)
    if (p.buffer > 0) this.tryRing();

    // ---- mode actions
    const canGround = p.grounded || p.coyote > 0;
    if (p.mode === 'runner' && canGround && p.dashLeft <= 0) {
      const fresh = p.buffer > 0;
      if (fresh || p.holding) {
        const v = p.mini ? PHYS.runnerMini.jumpVel : PHYS.runner.jumpVel;
        p.vy = v * p.gravity;
        p.grounded = false;
        p.coyote = 0;
        p.buffer = 0;
        this.emit({ type: 'jump', step, t, kind: fresh ? 'ground' : 'auto', x: s.x, y: p.y });
        if (!fresh) this.judgeEdge('press', t, true);
      }
    } else if (p.mode === 'flip' && canGround && p.buffer > 0 && p.dashLeft <= 0) {
      p.gravity = (p.gravity === 1 ? -1 : 1) as 1 | -1;
      p.vy = -PHYS.flip.kick * p.gravity; // small push toward the new feet side
      p.grounded = false;
      p.coyote = 0;
      p.buffer = 0;
      this.emit({ type: 'flip', step, t, x: s.x, y: p.y, gravity: p.gravity });
    }

    // ---- integrate vertical motion
    this.integrate(dtb);

    // ---- surfaces and solids
    const size = p.mini ? PLAYER_SIZE_MINI : PLAYER_SIZE;
    this.collideSurfaces(size, dtb);
    if (s.status !== 'running') return;

    // ---- objects: hazards, pads, portals, shards, checkpoints
    this.interact(size);
    if (s.status !== 'running') return;

    // ---- world bounds
    if (p.y < WORLD_MIN_Y || p.y > WORLD_MAX_Y) {
      this.die('fall', -1);
      return;
    }

    // ---- timers
    if (p.coyote > 0) p.coyote = Math.max(0, p.coyote - DT);
    if (p.buffer > 0) p.buffer = Math.max(0, p.buffer - DT);
    if (!p.grounded) p.airTime += dtb;
    else p.airTime = 0;

    // ---- cues that can no longer be hit
    this.expireCues();

    // ---- completion
    if (s.beat >= L.endBeat) {
      s.status = 'complete';
      this.emit({ type: 'complete', step, t, results: this.results() });
    }
  }

  private beatEvents(): void {
    const s = this.state;
    const L = this.level;
    const bi = Math.floor(s.beat);
    while (s.lastBeatInt < bi) {
      s.lastBeatInt++;
      const b = s.lastBeatInt;
      if (b < 0) continue;
      const bpb = L.song.beatsPerBar;
      const bar = Math.floor(b / bpb);
      const inBar = b - bar * bpb;
      this.emit({ type: 'beat', step: s.step, t: s.t, beat: b, bar, inBar });
      if (b > 0 && b <= L.endBeat) {
        s.score += BEAT_SURVIVAL_SCORE * s.multiplier;
      }
      if (s.overdriveLeft > 0) {
        s.overdriveLeft -= 1;
        s.hype = HYPE.afterOverdrive + (1 - HYPE.afterOverdrive) * (s.overdriveLeft / HYPE.overdriveBeats);
        if (s.overdriveLeft <= 0) this.endOverdrive();
      }
      if (inBar === 0) {
        this.emit({ type: 'bar', step: s.step, t: s.t, bar });
        const si = sectionIndexAtBar(L.song, bar);
        if (si !== s.section && (this.sectionStartBars.has(bar) || s.section === -1)) {
          s.section = si;
          const sec = L.song.sections[si];
          this.emit({ type: 'section', step: s.step, t: s.t, index: si, kind: sec.kind, name: sec.name, energy: sec.energy });
        }
      }
    }
  }

  private integrate(dtb: number): void {
    const p = this.state.player;
    const g = p.gravity;
    if (p.dashLeft > 0) {
      p.vy = 0;
      p.dashLeft -= dtb;
      if (p.dashLeft <= 0) p.dashLeft = 0;
      return;
    }
    let a = 0;
    let vMinRel = -Infinity; // relative to gravity: negative = falling toward feet
    let vMaxRel = Infinity;
    switch (p.mode) {
      case 'runner': {
        const ph = p.mini ? PHYS.runnerMini : PHYS.runner;
        a = -ph.gravity * g;
        vMinRel = -ph.maxFall;
        break;
      }
      case 'jet': {
        const ph = p.mini ? PHYS.jetMini : PHYS.jet;
        a = (p.holding ? ph.thrust : -ph.gravity) * g;
        vMinRel = -ph.maxDown;
        vMaxRel = ph.maxUp;
        break;
      }
      case 'flip':
        a = -PHYS.flip.gravity * g;
        vMinRel = -PHYS.flip.maxFall;
        break;
      case 'hop': {
        const ph = p.mini ? PHYS.hopMini : PHYS.hop;
        a = -ph.gravity * g;
        vMinRel = -ph.maxFall;
        break;
      }
      case 'zig': {
        const slope = (p.mini ? PHYS.zig.slopeMini : PHYS.zig.slope) * TILES_PER_BEAT * this.state.speed;
        p.vy = (p.holding ? slope : -slope) * g;
        p.y += p.vy * dtb;
        return;
      }
    }
    p.y += p.vy * dtb + 0.5 * a * dtb * dtb;
    p.vy += a * dtb;
    const rel = p.vy * g;
    if (rel < vMinRel) p.vy = vMinRel * g;
    else if (rel > vMaxRel) p.vy = vMaxRel * g;
  }

  /** Floor, ceiling and block surfaces: landing, bonking, crashing. */
  private collideSurfaces(size: number, dtb: number): void {
    const s = this.state;
    const L = this.level;
    const p = s.player;
    const g = p.gravity;
    const wasGrounded = p.grounded;
    const footHalf = (size * PLAYER_FOOT_SCALE) / 2;
    const x = s.x;
    const yPrev = s.prevY;

    // Collect candidate surfaces: feet-side (landable) and head-side (bonk).
    // For gravity 1 feet surfaces are tops (y = top), for -1 they are bottoms.
    let land = g === 1 ? -Infinity : Infinity;
    let landFound = false;
    let bonk = g === 1 ? Infinity : -Infinity;
    let bonkFound = false;
    const movingTowardFeet = p.vy * g <= 1e-9;

    const consider = (feetLevel: number, headLevel: number) => {
      // feetLevel: surface level the feet can rest on; headLevel: surface the head can hit
      if (g === 1) {
        if (movingTowardFeet && (p.y <= feetLevel || (wasGrounded && p.y - feetLevel <= STICK)) && yPrev >= feetLevel - LAND_SNAP - 1e-9 && feetLevel > land) { land = feetLevel; landFound = true; }
        if (!movingTowardFeet && p.y + size >= headLevel && yPrev + size <= headLevel + 1e-6 && headLevel < bonk) { bonk = headLevel; bonkFound = true; }
      } else {
        const top = p.y + size;
        const prevTop = yPrev + size;
        if (movingTowardFeet && (top >= feetLevel || (wasGrounded && feetLevel - top <= STICK)) && prevTop <= feetLevel + LAND_SNAP + 1e-9 && feetLevel < land) { land = feetLevel; landFound = true; }
        if (!movingTowardFeet && p.y <= headLevel && yPrev >= headLevel - 1e-6 && headLevel > bonk) { bonk = headLevel; bonkFound = true; }
      }
    };

    // floor (y = 0 top) unless over a pit
    const overPit = this.overPit(x, footHalf);
    if (!overPit) {
      if (g === 1) consider(0, Infinity);
      else consider(-Infinity, 0);
    }
    // corridor ceiling
    const cor = corridorAtX(L, x);
    if (cor) {
      if (g === 1) consider(-Infinity, cor.ceilY);
      else consider(cor.ceilY, Infinity);
    }
    // blocks
    const objs = L.objects;
    const lo = this.advanceLo();
    for (let i = lo; i < objs.length; i++) {
      const o = objs[i];
      if (o.xMin > x + 2) break;
      if (o.kind !== 'block' || o.xMax < x - 2) continue;
      const r = blockRectAt(o, s.beat);
      if (x + footHalf <= r.x || x - footHalf >= r.x + r.w) continue;
      if (g === 1) consider(r.y + r.h, r.y);
      else consider(r.y, r.y + r.h);
    }

    if (landFound) {
      const newY = g === 1 ? land : land - size;
      const impact = Math.abs(p.vy);
      p.y = newY;
      p.vy = 0;
      if (!wasGrounded) this.emit({ type: 'land', step: s.step, t: s.t, x, y: p.y, impact });
      p.grounded = true;
      p.coyote = 0;
    } else {
      if (wasGrounded) {
        p.grounded = false;
        // walked off a ledge (not a jump): grant coyote time
        if (p.mode === 'runner' || p.mode === 'flip') p.coyote = COYOTE_SEC;
      }
      p.grounded = false;
    }
    if (bonkFound) {
      p.y = g === 1 ? bonk - size : bonk;
      p.vy = 0;
    }
    // zig/jet slide on floor/ceiling: grounded flag still useful for visuals
    void dtb;

    // crash test: inner hazard box against block interiors
    const hb = hazardBox(x, p.y, size);
    for (let i = lo; i < objs.length; i++) {
      const o = objs[i];
      if (o.xMin > x + 2) break;
      if (o.kind !== 'block' || o.xMax < x - 2) continue;
      const r = blockRectAt(o, s.beat);
      if (hb.x1 > r.x && hb.x0 < r.x + r.w && hb.y1 > r.y && hb.y0 < r.y + r.h) {
        this.die('crash', o.id);
        return;
      }
    }
  }

  private overPit(x: number, half: number): boolean {
    for (const pt of this.pits) if (x - half >= pt.x0 && x + half <= pt.x1) return true;
    return false;
  }

  private advanceLo(): number {
    const s = this.state;
    const objs = this.level.objects;
    while (s.objLo < objs.length && objs[s.objLo].xMax < s.x - 4 && objs[s.objLo].kind !== 'block') s.objLo++;
    // blocks may be long; skip them only once fully behind
    while (s.objLo < objs.length && objs[s.objLo].xMax < s.x - 4) s.objLo++;
    return s.objLo;
  }

  private ringAvailable(): boolean {
    return this.findRing() !== null;
  }

  private findRing(): RingObj | null {
    const s = this.state;
    const p = s.player;
    const size = p.mini ? PLAYER_SIZE_MINI : PLAYER_SIZE;
    const cy = p.y + size / 2;
    const objs = this.level.objects;
    for (let i = s.objLo; i < objs.length; i++) {
      const o = objs[i];
      if (o.xMin > s.x + 2) break;
      if (o.kind !== 'ring' || s.used[o.id]) continue;
      const dx = s.x - o.x;
      const dy = cy - o.y;
      const reach = 0.85 + size / 2;
      if (dx * dx + dy * dy <= reach * reach) return o;
    }
    return null;
  }

  private tryRing(): void {
    const s = this.state;
    const p = s.player;
    const o = this.findRing();
    if (!o) return;
    s.used[o.id] = 1;
    p.buffer = 0;
    p.grounded = false;
    p.coyote = 0;
    p.dashLeft = 0;
    switch (o.ring) {
      case 'jump': p.vy = PHYS.ring.jump * p.gravity; break;
      case 'flip':
        p.gravity = (p.gravity === 1 ? -1 : 1) as 1 | -1;
        // push toward the new feet side for a snappy flip
        p.vy = -PHYS.ring.flip * p.gravity;
        this.emit({ type: 'gravity', step: s.step, t: s.t, gravity: p.gravity });
        break;
      case 'dash': p.vy = 0; p.dashLeft = PHYS.dashBeats; break;
      case 'drop': p.vy = -PHYS.ring.drop * p.gravity; break;
    }
    this.emit({ type: 'ring', step: s.step, t: s.t, objId: o.id, ring: o.ring, x: o.x, y: o.y });
  }

  private interact(size: number): void {
    const s = this.state;
    const L = this.level;
    const p = s.player;
    const x = s.x;
    const hb = hazardBox(x, p.y, size);
    const cx = x;
    const cy = p.y + size / 2;
    const objs = L.objects;
    for (let i = s.objLo; i < objs.length; i++) {
      const o = objs[i];
      if (o.xMin > x + 2) break;
      if (o.xMax < x - 2) continue;
      switch (o.kind) {
        case 'spike': {
          // hitbox: narrow rectangle around the spike's core
          const w = 0.3 * o.scale;
          const h = 0.55 * o.scale;
          const y0 = o.dir === 1 ? o.y : o.y - h;
          if (hb.x1 > o.x - w / 2 && hb.x0 < o.x + w / 2 && hb.y1 > y0 && hb.y0 < y0 + h) return this.die('spike', o.id);
          break;
        }
        case 'saw': {
          const c = sawPosAt(o, s.beat);
          const r = o.r * 0.78;
          const nx = Math.max(hb.x0, Math.min(c.x, hb.x1));
          const ny = Math.max(hb.y0, Math.min(c.y, hb.y1));
          if ((nx - c.x) ** 2 + (ny - c.y) ** 2 < r * r) return this.die('saw', o.id);
          break;
        }
        case 'pulse': {
          if (hb.x1 > o.x && hb.x0 < o.x + o.w && hb.y1 > o.y && hb.y0 < o.y + o.h && pulseStateAt(o, s.beat).active) return this.die('pulse', o.id);
          break;
        }
        case 'pad': {
          if (s.used[o.id]) break;
          const py0 = o.dir === 1 ? o.y : o.y - 0.45;
          const footBox = { x0: x - (size * PLAYER_FOOT_SCALE) / 2, x1: x + (size * PLAYER_FOOT_SCALE) / 2, y0: p.y, y1: p.y + size };
          if (footBox.x1 > o.x - 0.45 && footBox.x0 < o.x + 0.45 && footBox.y1 > py0 && footBox.y0 < py0 + 0.45) {
            s.used[o.id] = 1;
            if (o.pad === 'flip') {
              p.gravity = (p.gravity === 1 ? -1 : 1) as 1 | -1;
              p.vy = -PHYS.pad.flip * p.gravity;
              this.emit({ type: 'gravity', step: s.step, t: s.t, gravity: p.gravity });
            } else {
              p.vy = (p.mini ? PHYS.pad.mini : PHYS.pad.jump) * p.gravity;
            }
            p.grounded = false;
            p.coyote = 0;
            p.dashLeft = 0;
            this.emit({ type: 'pad', step: s.step, t: s.t, objId: o.id, pad: o.pad, x: o.x, y: o.y });
          }
          break;
        }
        case 'portal': {
          if (s.used[o.id] || x < o.x) break;
          s.used[o.id] = 1;
          this.applyPortal(o.id, o.portal, o.x);
          break;
        }
        case 'shard': {
          if (s.used[o.id]) break;
          const dx = cx - o.x;
          const dy = cy - o.y;
          if (dx * dx + dy * dy < 0.95 * 0.95) {
            s.used[o.id] = 1;
            s.shards |= 1 << o.index;
            s.score += SHARD_SCORE;
            this.emit({ type: 'collect', step: s.step, t: s.t, objId: o.id, index: o.index, x: o.x, y: o.y });
          }
          break;
        }
        case 'checkpoint': {
          if (s.used[o.id] || x < o.x) break;
          s.used[o.id] = 1;
          this.emit({ type: 'checkpoint', step: s.step, t: s.t, objId: o.id, x: o.x });
          if (this.practice) this.checkpoints.push({ objId: o.id, beat: s.beat, snap: this.snapshot() });
          break;
        }
        default:
          break;
      }
    }
  }

  private applyPortal(objId: number, eff: PortalEffect, x: number): void {
    const s = this.state;
    const p = s.player;
    this.emit({ type: 'portal', step: s.step, t: s.t, objId, effect: eff, x });
    switch (eff.type) {
      case 'mode': {
        if (eff.mode === p.mode) break;
        const prev = p.mode;
        p.mode = eff.mode;
        p.dashLeft = 0;
        if (eff.mode === 'jet' || eff.mode === 'hop') p.vy *= 0.5;
        this.emit({ type: 'mode', step: s.step, t: s.t, mode: eff.mode, prev });
        break;
      }
      case 'gravity': {
        const next: 1 | -1 = eff.gravity === 'normal' ? 1 : eff.gravity === 'reverse' ? -1 : (p.gravity === 1 ? -1 : 1);
        if (next !== p.gravity) {
          p.gravity = next;
          p.vy *= 0.5;
          p.grounded = false;
          this.emit({ type: 'gravity', step: s.step, t: s.t, gravity: next });
        }
        break;
      }
      case 'speed':
        this.emit({ type: 'speed', step: s.step, t: s.t, mult: eff.mult });
        break;
      case 'size':
        if (eff.mini !== p.mini) {
          p.mini = eff.mini;
          this.emit({ type: 'size', step: s.step, t: s.t, mini: eff.mini });
        }
        break;
    }
  }

  // ------------------------------------------------------------------ judgement

  private judgeEdge(edge: 'press' | 'release', inputT: number, auto: boolean): void {
    const s = this.state;
    const cues = this.level.cues;
    const win = JUDGE_WINDOWS.ok / 1000;
    let hit: Cue | null = null;
    for (let i = s.nextCue; i < cues.length; i++) {
      const c = cues[i];
      if (c.t - win > inputT) break;
      if (s.cueState[i] !== 0 || c.edge !== edge) continue;
      if (Math.abs(c.t - inputT) <= win) {
        hit = c;
        break; // first pending cue whose window contains the input
      }
    }
    if (hit) {
      s.cueState[hit.id] = 1;
      const offsetMs = (inputT - hit.t) * 1000;
      const g = auto ? 'ok' : gradeForOffset(offsetMs)!;
      this.applyGrade(g, offsetMs, hit.id, auto);
      this.advanceCuePtr();
      return;
    }
    if (edge === 'press' && !auto && s.player.mode !== 'jet') {
      this.applyGrade('off', 0, -1, false);
    }
  }

  private applyGrade(grade: Grade, offsetMs: number, cueId: number, auto: boolean): void {
    const s = this.state;
    s.counts[grade]++;
    if (grade !== 'off' && grade !== 'miss') {
      s.offsetSum += offsetMs;
      s.offsetN++;
    }
    const prevMult = s.multiplier;
    if (grade === 'perfect' || grade === 'great') s.combo++;
    else if (grade === 'miss') s.combo = 0;
    s.maxCombo = Math.max(s.maxCombo, s.combo);
    s.multiplier = multiplierForCombo(s.combo);
    const od = s.overdriveLeft > 0 ? HYPE.overdriveScore : 1;
    s.score += GRADE_SCORE[grade] * s.multiplier * od;
    this.emit({ type: 'judge', step: s.step, t: s.t, grade, offsetMs, cueId, auto, combo: s.combo, multiplier: s.multiplier });
    if ((grade === 'perfect' || grade === 'great') && (COMBO_MILESTONES as readonly number[]).includes(s.combo)) {
      this.emit({ type: 'combo', step: s.step, t: s.t, combo: s.combo });
    }
    if (s.multiplier !== prevMult) this.emit({ type: 'multiplier', step: s.step, t: s.t, multiplier: s.multiplier });

    // hype / overdrive
    if (s.overdriveLeft > 0) {
      if (grade === 'miss') this.endOverdrive();
      return;
    }
    const before = hypeLevel(s.hype);
    s.hype = Math.max(0, Math.min(1, s.hype + HYPE[grade]));
    if (s.hype >= 1) {
      s.overdriveLeft = HYPE.overdriveBeats;
      this.emit({ type: 'overdrive', step: s.step, t: s.t, on: true });
    }
    const after = hypeLevel(s.hype);
    if (after !== before) this.emit({ type: 'hype', step: s.step, t: s.t, level: after, hype: s.hype });
  }

  private endOverdrive(): void {
    const s = this.state;
    s.overdriveLeft = 0;
    s.hype = HYPE.afterOverdrive;
    this.emit({ type: 'overdrive', step: s.step, t: s.t, on: false });
    this.emit({ type: 'hype', step: s.step, t: s.t, level: hypeLevel(s.hype), hype: s.hype });
  }

  private expireCues(): void {
    const s = this.state;
    const cues = this.level.cues;
    const win = JUDGE_WINDOWS.ok / 1000;
    for (let i = s.nextCue; i < cues.length; i++) {
      const c = cues[i];
      if (c.t + win >= s.t) break;
      if (s.cueState[i] !== 0) continue;
      if (c.optional) s.cueState[i] = 2;
      else {
        s.cueState[i] = 1;
        this.applyGrade('miss', 0, c.id, false);
      }
    }
    this.advanceCuePtr();
  }

  private advanceCuePtr(): void {
    const s = this.state;
    while (s.nextCue < s.cueState.length && s.cueState[s.nextCue] !== 0) s.nextCue++;
  }

  private die(cause: DeathCause, objId: number): void {
    const s = this.state;
    s.status = 'dead';
    s.deathCause = cause;
    s.deathObj = objId;
    this.emit({ type: 'death', step: s.step, t: s.t, cause, objId, x: s.x, y: s.player.y });
  }
}

/** Hype tier 0..4 used by renderers/music (4 = overdrive-ready). */
export function hypeLevel(h: number): number {
  return Math.min(4, Math.floor(h * 4 + 1e-9));
}

function hazardBox(x: number, y: number, size: number): { x0: number; x1: number; y0: number; y1: number } {
  const hs = size * PLAYER_HAZARD_SCALE;
  const pad = (size - hs) / 2;
  return { x0: x - hs / 2, x1: x + hs / 2, y0: y + pad, y1: y + size - pad };
}

export function computeResults(level: Level, s: RunState, practice: boolean): RunResults {
  const accuracy = accuracyOf(s.counts);
  const completed = s.status === 'complete';
  const totalCues = level.cues.filter((c) => !c.optional).length;
  return {
    levelId: level.id,
    completed,
    practice,
    score: s.score,
    accuracy,
    rank: completed && !practice ? rankFor(accuracy, s.counts.miss) : null,
    maxCombo: s.maxCombo,
    counts: { ...s.counts },
    shards: s.shards,
    progress: Math.max(0, Math.min(1, s.x / level.endX)),
    meanOffsetMs: s.offsetN ? s.offsetSum / s.offsetN : 0,
    totalCues,
  };
}

export function createRun(level: Level, opts: RunOptions = {}): Run {
  return new Run(level, opts);
}

/** Run a whole level headlessly with a fixed list of input edges. */
export function simulate(level: Level, inputs: InputEdge[], opts: RunOptions & { untilT?: number } = {}): { run: Run; events: SimEvent[] } {
  const run = new Run(level, opts);
  const sorted = [...inputs].sort((a, b) => a.t - b.t);
  for (const e of sorted) run.input(e.down, e.t);
  const end = opts.untilT ?? timeAtBeat(level.timeline, level.endBeat) + 1;
  const events: SimEvent[] = [];
  while (run.state.status === 'running' && run.state.t < end) {
    run.stepN(SIM_HZ);
    events.push(...run.drainEvents());
  }
  return { run, events };
}

export type { LevelObject };
