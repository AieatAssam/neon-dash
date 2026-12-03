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
  SHARD_SCORE, SIM_HZ, SPIKE_HITBOX, STYLE, TILES_PER_BEAT, WORLD_MAX_Y, WORLD_MIN_Y,
} from './constants';
import type { DeathCause, Grade, RunResults, SimEvent, StyleSummary } from './events';
import { accuracyOf, gradeForOffset, multiplierForCombo, rankFor } from './judge';
import {
  beatBlockStateAt, blockRectAt, boltPosAt, corridorAtX, crusherStateAt, pulseStateAt, sawPosAt,
  type BoltObj, type BossObj, type Cue, type Level, type LevelObject, type PlayMode, type PortalEffect, type RingObj,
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
  /** The current press was a beat flourish: no auto-jump while it is held. */
  noAuto: boolean;
  /** Boost rail being ground (object id), or -1. */
  rail: number;
}

/** Style scoring state (plain data, cloned by snapshot()). */
export interface StyleState {
  score: number;
  closeCalls: number;
  flawless: number;
  /** Current consecutive PERFECT streak, its tier (0..4) and the best streak/tier. */
  streak: number;
  tier: number;
  bestStreak: number;
  bestTier: number;
  flourishes: number;
  /** Current section: still clean (PERFECT/GREAT only) and judged cues so far. */
  secClean: boolean;
  secJudged: number;
}

/** The mirrored second runner of TWIN mode (bottom edge y, gravity opposite the player's). */
export interface TwinState {
  y: number;
  vy: number;
  prevY: number;
  grounded: boolean;
  coyote: number;
  buffer: number;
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
  style: StyleState;
  /** Per object: closest true hitbox clearance to the player so far (tiles); 99 = none yet, -1 = settled. */
  near: Float32Array;
  /** TWIN mode runner, or null. */
  twin: TwinState | null;
  /** Boss: current phase index of the active boss (-1 none), finishing blows landed, next bolt to announce. */
  bossPhase: number;
  bossHits: number;
  boltNext: number;
  /**
   * The active boss as the HUD shows it (null before it appears and after it
   * leaves). Plain data, snapshotted, so seek, practice restore, replays and
   * ghosts all read the right bar.
   */
  boss: BossState | null;
}

/** HUD-facing boss state (`RunState.boss`). */
export interface BossState {
  id: number;
  name: string;
  /** Current phase index and its name; `phases` is the phase count. */
  phase: number;
  phaseName: string;
  phases: number;
  /** Finishing blows landed and needed. */
  hits: number;
  total: number;
  /** False once the last blow has landed. */
  alive: boolean;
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

/** Beat-block ticks start this many beats before a block reaches the player. */
const BEAT_FLIP_AHEAD = 6;

/** Grounded players stick to a surface that drops at most this far in one step (moving platforms). */
const STICK = 0.12;

const EMPTY_COUNTS = (): Record<Grade, number> => ({ perfect: 0, great: 0, ok: 0, miss: 0, off: 0 });

export function initialState(level: Level): RunState {
  const tl = level.timeline;
  const t = 0;
  const beat = beatAtTime(tl, t);
  return {
    step: 0, t, beat, x: xAtBeat(tl, beat), speed: speedAtBeat(tl, beat),
    player: { y: 0, vy: 0, mode: level.startMode, gravity: 1, mini: false, grounded: true, coyote: 0, buffer: 0, holding: false, dashLeft: 0, airTime: 0, noAuto: false, rail: -1 },
    prevY: 0,
    used: new Uint8Array(level.objects.length),
    cueState: new Uint8Array(level.cues.length),
    nextCue: 0,
    score: 0, combo: 0, maxCombo: 0, multiplier: 1, hype: 0, overdriveLeft: 0,
    counts: EMPTY_COUNTS(), offsetSum: 0, offsetN: 0,
    shards: 0, section: -1, lastBeatInt: Math.floor(beat) - 1, objLo: 0,
    status: 'running', deathCause: null, deathObj: -1, inputsRecorded: 0,
    style: { score: 0, closeCalls: 0, flawless: 0, streak: 0, tier: 0, bestStreak: 0, bestTier: 0, flourishes: 0, secClean: true, secJudged: 0 },
    near: new Float32Array(level.objects.length).fill(99),
    twin: null,
    bossPhase: -1, bossHits: 0, boltNext: 0, boss: null,
  };
}

export function cloneState(s: RunState): RunState {
  return {
    ...s, player: { ...s.player }, used: s.used.slice(), cueState: s.cueState.slice(), counts: { ...s.counts },
    style: { ...s.style }, near: s.near.slice(), twin: s.twin ? { ...s.twin } : null,
    boss: s.boss ? { ...s.boss } : null,
  };
}


/** One vertically simulated runner body (the player, or the twin). */
interface Body { y: number; vy: number; prevY: number; grounded: boolean; coyote: number; g: 1 | -1 }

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
  /** Bolts sorted by fire beat (bossFire events) and bosses (phase events). */
  private readonly bolts: BoltObj[];
  private readonly bosses: BossObj[];
  /** Integer beats that flip beat blocks near the player (`beatFlip` ticks). */
  private readonly flipBeats: Set<number>;
  /** Integer beat -> boss id: one beat before the first bolt of a call phrase (`bossCall`). */
  private readonly callBeats: Map<number, number>;
  /** Bolt ids that open a call phrase (their `bossFire` carries `first`). */
  private readonly firstBolts: Set<number>;

  constructor(level: Level, opts: RunOptions = {}) {
    this.level = level;
    this.practice = !!opts.practice;
    this.record = opts.record !== false;
    this.state = initialState(level);
    this.pits = level.objects.filter((o) => o.kind === 'pit').map((o) => ({ x0: o.x, x1: o.x + (o as { w: number }).w }));
    this.sectionStartBars = new Set(level.song.sections.map((s) => s.startBar));
    this.bolts = level.objects.filter((o): o is BoltObj => o.kind === 'bolt').sort((a, b) => a.fireBeat - b.fireBeat || a.id - b.id);
    this.flipBeats = new Set();
    for (const o of level.objects) {
      if (o.kind !== 'beatblock') continue;
      // audible while the block is on its way in or under the player (about a screen ahead)
      const lo = Math.max(Math.ceil(o.fromBeat), Math.ceil(o.beat - BEAT_FLIP_AHEAD));
      const hi = Math.min(Math.ceil(o.toBeat) - 1, Math.floor(o.beat + 1));
      for (let b = lo; b <= hi; b++) this.flipBeats.add(b);
    }
    this.callBeats = new Map();
    this.firstBolts = new Set();
    let prevFire = -Infinity;
    for (const o of this.bolts) {
      if (o.fireBeat - prevFire >= 2) this.firstBolts.add(o.id);
      if (o.fireBeat - prevFire >= 4) this.callBeats.set(Math.ceil(o.fireBeat) - 1, o.boss);
      prevFire = o.fireBeat;
    }
    this.bosses = level.objects.filter((o): o is BossObj => o.kind === 'boss').sort((a, b) => a.fromBeat - b.fromBeat);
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
    this.state.player.noAuto = false;
    if (this.state.twin) this.state.twin.buffer = 0;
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
    if (s.twin) s.twin.prevY = s.twin.y;
    const dtb = s.beat - prevBeat; // beats per step
    const step = s.step;
    const t = s.t;

    this.beatEvents();
    if (this.bosses.length) this.bossEvents();

    // ---- inputs falling in this step
    while (this.pending.length && this.pending[0].t <= t + 1e-12) {
      const e = this.pending.shift()!;
      this.emit({ type: 'input', step, t, down: e.down, inputT: e.t });
      if (e.down) {
        if (p.holding) continue; // ignore duplicate downs
        p.holding = true;
        p.buffer = Math.max(JUMP_BUFFER_SEC, RING_BUFFER_SEC);
        const flourish = this.judgeEdge('press', e.t, false);
        if (flourish) {
          // a trick instead of the mode action: no jump, flip, hop or ring, and no auto-jump while held
          p.buffer = 0;
          p.noAuto = true;
          continue;
        }
        if (s.twin) s.twin.buffer = JUMP_BUFFER_SEC;
        if (p.mode === 'hop' && p.dashLeft <= 0 && !this.ringAvailable()) {
          p.vy = (p.mini ? PHYS.hopMini.hopVel : PHYS.hop.hopVel) * p.gravity;
          p.grounded = false;
          p.buffer = 0;
          this.emit({ type: 'jump', step, t, kind: 'hop', x: s.x, y: p.y });
        }
      } else {
        if (!p.holding) continue;
        p.holding = false;
        p.noAuto = false;
        this.judgeEdge('release', e.t, false);
        if (p.rail >= 0) this.railLaunch();
      }
    }

    // ---- rings (priority over ground actions)
    if (p.buffer > 0) this.tryRing();

    // ---- mode actions
    const canGround = p.grounded || p.coyote > 0;
    if (p.mode === 'runner' && canGround && p.dashLeft <= 0 && p.rail < 0) {
      const fresh = p.buffer > 0;
      if (fresh || (p.holding && !p.noAuto)) {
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
    // twin: the mirrored runner jumps on the same input (its own buffer, same held state)
    const tw = s.twin;
    if (tw && (tw.grounded || tw.coyote > 0) && (tw.buffer > 0 || (p.holding && !p.noAuto && p.rail < 0))) {
      const g = -p.gravity;
      tw.vy = (p.mini ? PHYS.runnerMini.jumpVel : PHYS.runner.jumpVel) * g;
      tw.grounded = false;
      tw.coyote = 0;
      tw.buffer = 0;
    }

    // ---- integrate vertical motion
    this.integrate(dtb);
    if (tw) this.integrateTwin(tw, dtb);

    // ---- surfaces and solids
    const size = p.mini ? PLAYER_SIZE_MINI : PLAYER_SIZE;
    this.collideSurfaces(size, dtb);
    if (s.status !== 'running') return;
    if (s.twin) {
      this.collideTwin(s.twin, size);
      if (s.status !== 'running') return;
    }

    // ---- objects: hazards, pads, portals, shards, checkpoints
    this.interact(size);
    if (s.status !== 'running') return;

    // ---- world bounds
    if (p.y < WORLD_MIN_Y || p.y > WORLD_MAX_Y) {
      this.die('fall', -1);
      return;
    }
    if (s.twin && (s.twin.y < WORLD_MIN_Y || s.twin.y > WORLD_MAX_Y)) {
      this.die('fall', -1, true);
      return;
    }

    // ---- timers
    if (p.coyote > 0) p.coyote = Math.max(0, p.coyote - DT);
    if (p.buffer > 0) p.buffer = Math.max(0, p.buffer - DT);
    if (s.twin) {
      const w = s.twin;
      if (w.coyote > 0) w.coyote = Math.max(0, w.coyote - DT);
      if (w.buffer > 0) w.buffer = Math.max(0, w.buffer - DT);
    }
    if (!p.grounded) p.airTime += dtb;
    else p.airTime = 0;

    // ---- cues that can no longer be hit
    this.expireCues();

    // ---- completion
    if (s.beat >= L.endBeat) {
      this.finishSection();
      this.finale();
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
      if (this.flipBeats.has(b)) this.emit({ type: 'beatFlip', step: s.step, t: s.t, beat: b, ab: b % 2 === 0 ? 'A' : 'B' });
      const call = this.callBeats.get(b);
      if (call !== undefined) this.emit({ type: 'bossCall', step: s.step, t: s.t, objId: call, beat: b });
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
          this.finishSection();
          s.section = si;
          const sec = L.song.sections[si];
          this.emit({ type: 'section', step: s.step, t: s.t, index: si, kind: sec.kind, name: sec.name, energy: sec.energy });
        }
      }
    }
  }

  /** Boss phases (from beat positions) and the "call" note of each bolt as it is fired. */
  private bossEvents(): void {
    const s = this.state;
    const beat = s.beat;
    let boss: BossObj | null = null;
    for (const b of this.bosses) if (beat >= b.fromBeat && beat < b.toBeat) boss = b;
    let phase = -1;
    if (boss) for (let i = 0; i < boss.phases.length; i++) if (beat >= boss.phases[i].beat) phase = i;
    if (boss && phase < 0) phase = 0;
    if (phase !== s.bossPhase) {
      const b = boss ?? this.bosses.find((x) => beat >= x.toBeat && beat < x.toBeat + 4) ?? this.bosses[0];
      s.bossPhase = phase;
      s.boss = phase >= 0 && boss
        ? {
          id: boss.id, name: boss.name, phase, phaseName: boss.phases[phase]?.name ?? boss.name, phases: boss.phases.length,
          hits: s.bossHits, total: boss.strikes, alive: s.bossHits < boss.strikes,
        }
        : null;
      this.emit({ type: 'boss', step: s.step, t: s.t, objId: b.id, phase, name: phase >= 0 && boss ? boss.phases[phase]?.name ?? boss.name : '' });
    }
    while (s.boltNext < this.bolts.length && this.bolts[s.boltNext].fireBeat <= beat) {
      const o = this.bolts[s.boltNext++];
      const pos = boltPosAt(o, beat);
      this.emit({ type: 'bossFire', step: s.step, t: s.t, objId: o.boss, boltId: o.id, x: pos.x, y: o.y, hitBeat: o.hitBeat, first: this.firstBolts.has(o.id) });
    }
  }

  private integrate(dtb: number): void {
    const p = this.state.player;
    const g = p.gravity;
    if (p.rail >= 0) {
      // grinding: glued to the rail (collideSurfaces keeps the feet on it)
      p.vy = 0;
      return;
    }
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

  /** The twin is always a runner with gravity opposite the player's. */
  private integrateTwin(tw: TwinState, dtb: number): void {
    const p = this.state.player;
    const g = -p.gravity;
    const ph = p.mini ? PHYS.runnerMini : PHYS.runner;
    const a = -ph.gravity * g;
    tw.y += tw.vy * dtb + 0.5 * a * dtb * dtb;
    tw.vy += a * dtb;
    if (tw.vy * g < -ph.maxFall) tw.vy = -ph.maxFall * g;
  }

  /**
   * Surface resolution for one body: floor (unless over a pit), corridor ceiling,
   * blocks, beat-block platforms that are on, and (player only, while holding)
   * boost rails. Returns the landing object id (-1 floor/ceiling, -2 none) and
   * whether the body was crushed inside a solid.
   */
  private resolveBody(b: Body, size: number, rails: boolean): { land: number; crash: number } {
    const s = this.state;
    const L = this.level;
    const g = b.g;
    const wasGrounded = b.grounded;
    const footHalf = (size * PLAYER_FOOT_SCALE) / 2;
    const x = s.x;
    const yPrev = b.prevY;
    let land = g === 1 ? -Infinity : Infinity;
    let landFound = false;
    let landObj = -1;
    let bonk = g === 1 ? Infinity : -Infinity;
    let bonkFound = false;
    const movingTowardFeet = b.vy * g <= 1e-9;

    const consider = (feetLevel: number, headLevel: number, obj: number) => {
      if (g === 1) {
        if (movingTowardFeet && (b.y <= feetLevel || (wasGrounded && b.y - feetLevel <= STICK)) && yPrev >= feetLevel - LAND_SNAP - 1e-9 && feetLevel > land) { land = feetLevel; landFound = true; landObj = obj; }
        if (!movingTowardFeet && b.y + size >= headLevel && yPrev + size <= headLevel + 1e-6 && headLevel < bonk) { bonk = headLevel; bonkFound = true; }
      } else {
        const top = b.y + size;
        const prevTop = yPrev + size;
        if (movingTowardFeet && (top >= feetLevel || (wasGrounded && feetLevel - top <= STICK)) && prevTop <= feetLevel + LAND_SNAP + 1e-9 && feetLevel < land) { land = feetLevel; landFound = true; landObj = obj; }
        if (!movingTowardFeet && b.y <= headLevel && yPrev >= headLevel - 1e-6 && headLevel > bonk) { bonk = headLevel; bonkFound = true; }
      }
    };

    // floor (y = 0 top) unless over a pit
    if (!this.overPit(x, footHalf)) {
      if (g === 1) consider(0, Infinity, -1);
      else consider(-Infinity, 0, -1);
    }
    // corridor ceiling
    const cor = corridorAtX(L, x);
    if (cor) {
      if (g === 1) consider(-Infinity, cor.ceilY, -1);
      else consider(cor.ceilY, Infinity, -1);
    }
    // blocks, beat-block platforms, rails
    const objs = L.objects;
    const lo = this.advanceLo();
    for (let i = lo; i < objs.length; i++) {
      const o = objs[i];
      if (o.xMin > x + 2) break;
      if (o.xMax < x - 2) continue;
      if (o.kind === 'block') {
        const r = blockRectAt(o, s.beat);
        if (x + footHalf <= r.x || x - footHalf >= r.x + r.w) continue;
        if (g === 1) consider(r.y + r.h, r.y, o.id);
        else consider(r.y, r.y + r.h, o.id);
      } else if (o.kind === 'beatblock' && o.role === 'platform') {
        if (x + footHalf <= o.x || x - footHalf >= o.x + o.w) continue;
        if (!beatBlockStateAt(o, s.beat).on) continue;
        // catches only: a landable face, never a head bonk or a crush
        if (g === 1) consider(o.y + o.h, Infinity, o.id);
        else consider(o.y, -Infinity, o.id);
      } else if (o.kind === 'rail' && rails) {
        if (x + footHalf <= o.x || x - footHalf >= o.x + o.w) continue;
        if (g === 1) consider(o.y, Infinity, o.id);
        else consider(o.y, -Infinity, o.id);
      }
    }

    if (landFound) {
      b.y = g === 1 ? land : land - size;
      b.vy = 0;
      b.grounded = true;
      b.coyote = 0;
    } else {
      b.grounded = false;
    }
    if (bonkFound) {
      b.y = g === 1 ? bonk - size : bonk;
      b.vy = 0;
    }
    // crash test: inner hazard box against block interiors
    const hb = hazardBox(x, b.y, size);
    for (let i = lo; i < objs.length; i++) {
      const o = objs[i];
      if (o.xMin > x + 2) break;
      if (o.kind !== 'block' || o.xMax < x - 2) continue;
      const r = blockRectAt(o, s.beat);
      if (hb.x1 > r.x && hb.x0 < r.x + r.w && hb.y1 > r.y && hb.y0 < r.y + r.h) return { land: landFound ? landObj : -2, crash: o.id };
    }
    return { land: landFound ? landObj : -2, crash: -1 };
  }

  /** Floor, ceiling and block surfaces for the player: landing, bonking, crashing, rails. */
  private collideSurfaces(size: number, _dtb: number): void {
    const s = this.state;
    const p = s.player;
    const wasGrounded = p.grounded;
    const wasRail = p.rail;
    const body: Body = { y: p.y, vy: p.vy, prevY: s.prevY, grounded: p.grounded, coyote: p.coyote, g: p.gravity };
    const rails = p.mode === 'runner' && p.holding && !p.noAuto;
    const r = this.resolveBody(body, size, rails);
    const impact = Math.abs(p.vy);
    p.y = body.y;
    p.vy = body.vy;
    p.coyote = body.coyote;
    const onRail = r.land >= 0 && this.level.objects[r.land].kind === 'rail';
    if (body.grounded) {
      if (!wasGrounded) this.emit({ type: 'land', step: s.step, t: s.t, x: s.x, y: p.y, impact });
      p.grounded = true;
      if (onRail) {
        if (wasRail !== r.land) {
          p.rail = r.land;
          p.buffer = 0; // the catch consumes a buffered press: grind, don't jump
          p.dashLeft = 0;
          this.emit({ type: 'rail', step: s.step, t: s.t, objId: r.land, phase: 'on', x: s.x, y: p.y });
        }
      } else if (wasRail >= 0) {
        p.rail = -1;
      }
    } else {
      if (wasRail >= 0) {
        // rode off the end of the rail while holding: drop, no jump until the button is released
        p.rail = -1;
        p.noAuto = true;
        p.grounded = false;
        p.coyote = 0;
        this.emit({ type: 'rail', step: s.step, t: s.t, objId: wasRail, phase: 'off', x: s.x, y: p.y });
      } else if (wasGrounded) {
        p.grounded = false;
        // walked off a ledge (not a jump): grant coyote time
        if (p.mode === 'runner' || p.mode === 'flip') p.coyote = COYOTE_SEC;
      }
      p.grounded = false;
    }
    if (r.crash >= 0) this.die('crash', r.crash);
  }

  private collideTwin(tw: TwinState, size: number): void {
    const s = this.state;
    const wasGrounded = tw.grounded;
    const body: Body = { y: tw.y, vy: tw.vy, prevY: tw.prevY, grounded: tw.grounded, coyote: tw.coyote, g: (-s.player.gravity) as 1 | -1 };
    const r = this.resolveBody(body, size, false);
    tw.y = body.y;
    tw.vy = body.vy;
    tw.coyote = body.coyote;
    tw.grounded = body.grounded;
    if (!tw.grounded && wasGrounded && tw.vy * body.g <= 1e-9) tw.coyote = COYOTE_SEC;
    if (r.crash >= 0) this.die('crash', r.crash, true);
  }

  /** Release while grinding: launch off the rail. */
  private railLaunch(): void {
    const s = this.state;
    const p = s.player;
    const id = p.rail;
    p.rail = -1;
    p.vy = PHYS.rail.launch * p.gravity;
    p.grounded = false;
    p.coyote = 0;
    p.buffer = 0;
    this.emit({ type: 'rail', step: s.step, t: s.t, objId: id, phase: 'launch', x: s.x, y: p.y });
    this.emit({ type: 'jump', step: s.step, t: s.t, kind: 'ground', x: s.x, y: p.y });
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
    p.rail = -1;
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
    if (o.strike) {
      s.bossHits++;
      const boss = this.bosses.find((b) => o.beat >= b.fromBeat - 4 && o.beat <= b.toBeat + 4) ?? this.bosses[0];
      const of = boss ? boss.strikes : s.bossHits;
      if (s.boss) s.boss = { ...s.boss, hits: s.bossHits, alive: s.bossHits < s.boss.total };
      this.emit({ type: 'bossHit', step: s.step, t: s.t, objId: boss ? boss.id : -1, n: s.bossHits, of, defeated: s.bossHits >= of, x: o.x, y: o.y });
    }
  }

  /**
   * Lethal-shape test for the hazards: returns the death cause when the hazard
   * box overlaps the hazard's hitbox now, else null, and writes the true
   * clearance (tiles, >= 0) into `clr.d` (Infinity when the hazard is inactive).
   */
  private hazardTest(o: LevelObject, hb: { x0: number; x1: number; y0: number; y1: number }, beat: number, clr: { d: number }): DeathCause | null {
    clr.d = Infinity;
    switch (o.kind) {
      case 'spike': {
        // hitbox: narrow rectangle around the spike's core
        const w = SPIKE_HITBOX.w * o.scale;
        const h = SPIKE_HITBOX.h * o.scale;
        const y0 = o.dir === 1 ? o.y : o.y - h;
        clr.d = rectGap(hb, o.x - w / 2, o.x + w / 2, y0, y0 + h);
        if (hb.x1 > o.x - w / 2 && hb.x0 < o.x + w / 2 && hb.y1 > y0 && hb.y0 < y0 + h) return 'spike';
        return null;
      }
      case 'saw': {
        const c = sawPosAt(o, beat);
        const r = o.r * 0.78;
        const nx = Math.max(hb.x0, Math.min(c.x, hb.x1));
        const ny = Math.max(hb.y0, Math.min(c.y, hb.y1));
        const d2 = (nx - c.x) ** 2 + (ny - c.y) ** 2;
        clr.d = Math.max(0, Math.sqrt(d2) - r);
        return d2 < r * r ? 'saw' : null;
      }
      case 'pulse': {
        if (!pulseStateAt(o, beat).active) return null;
        clr.d = rectGap(hb, o.x, o.x + o.w, o.y, o.y + o.h);
        return hb.x1 > o.x && hb.x0 < o.x + o.w && hb.y1 > o.y && hb.y0 < o.y + o.h ? 'pulse' : null;
      }
      case 'beatblock': {
        if (o.role !== 'hazard' || !beatBlockStateAt(o, beat).on) return null;
        clr.d = rectGap(hb, o.x, o.x + o.w, o.y, o.y + o.h);
        return hb.x1 > o.x && hb.x0 < o.x + o.w && hb.y1 > o.y && hb.y0 < o.y + o.h ? 'beatblock' : null;
      }
      case 'crusher': {
        const st = crusherStateAt(o, beat);
        if (!st.lethal) return null;
        clr.d = rectGap(hb, o.x, o.x + o.w, st.y, o.top);
        return hb.x1 > o.x && hb.x0 < o.x + o.w && hb.y1 > st.y && hb.y0 < o.top ? 'crusher' : null;
      }
      case 'bolt': {
        const c = boltPosAt(o, beat);
        if (!c.live) return null;
        const r = o.r * 0.8;
        const nx = Math.max(hb.x0, Math.min(c.x, hb.x1));
        const ny = Math.max(hb.y0, Math.min(c.y, hb.y1));
        const d2 = (nx - c.x) ** 2 + (ny - c.y) ** 2;
        clr.d = Math.max(0, Math.sqrt(d2) - r);
        return d2 < r * r ? 'bolt' : null;
      }
      default:
        return null;
    }
  }

  private interact(size: number): void {
    const s = this.state;
    const L = this.level;
    const p = s.player;
    const x = s.x;
    const hb = hazardBox(x, p.y, size);
    const tw = s.twin;
    const thb = tw ? hazardBox(x, tw.y, size) : null;
    const cx = x;
    const cy = p.y + size / 2;
    const objs = L.objects;
    const clr = { d: Infinity };
    const near = s.near;
    for (let i = s.objLo; i < objs.length; i++) {
      const o = objs[i];
      if (o.xMin > x + 2) break;
      const k = o.kind;
      const hazard = k === 'spike' || k === 'saw' || k === 'pulse' || k === 'beatblock' || k === 'crusher' || k === 'bolt';
      if (hazard && near[o.id] >= 0 && (k === 'bolt' ? s.beat > (o as BoltObj).hitBeat + 0.75 : o.xMax < x - 1.2)) {
        // passed: an honest close call if the true clearance ever dropped under the threshold
        if (near[o.id] < STYLE.closeCallTiles) this.closeCall(o.id, near[o.id]);
        near[o.id] = -1;
      }
      if (o.xMax < x - 2) continue;
      if (hazard) {
        if (near[o.id] < 0) continue;
        const cause = this.hazardTest(o, hb, s.beat, clr);
        if (cause) return this.die(cause, o.id);
        let d = clr.d;
        if (thb) {
          const c2 = this.hazardTest(o, thb, s.beat, clr);
          if (c2) return this.die(c2, o.id, true);
          d = Math.min(d, clr.d);
        }
        if (d < near[o.id]) near[o.id] = d;
        continue;
      }
      switch (o.kind) {
        case 'pad': {
          if (s.used[o.id]) break;
          // pads fire when the player's centre reaches them (on the pad's beat), feet near the surface
          const py0 = o.dir === 1 ? o.y : o.y - 0.45;
          if (x >= o.x - 0.15 && x <= o.x + 0.5 && p.y + size > py0 && p.y < py0 + 0.45) {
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
            p.rail = -1;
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
        case 'teleport': {
          if (s.used[o.id] || x < o.x) break;
          s.used[o.id] = 1;
          this.teleport(o.id, o.x, o.toY, o.flip, size);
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

  private teleport(objId: number, x: number, toY: number, flip: boolean, size: number): void {
    const s = this.state;
    const p = s.player;
    const fromY = p.y;
    p.y = toY;
    p.vy = 0;
    p.grounded = false;
    p.coyote = 0;
    p.rail = -1;
    p.dashLeft = 0;
    s.prevY = p.y;
    if (flip) {
      p.gravity = (p.gravity === 1 ? -1 : 1) as 1 | -1;
      this.emit({ type: 'gravity', step: s.step, t: s.t, gravity: p.gravity });
    }
    if (s.twin) {
      // the twin is mirrored about the corridor's middle
      const cor = corridorAtX(this.level, x);
      const ceil = cor ? cor.ceilY : 8;
      s.twin.y = ceil - size - toY;
      s.twin.prevY = s.twin.y;
      s.twin.vy = 0;
      s.twin.grounded = false;
    }
    this.emit({ type: 'teleport', step: s.step, t: s.t, objId, x, fromY, toY, flip });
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
        p.rail = -1;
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
          p.rail = -1;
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
      case 'twin': {
        if (eff.on && !s.twin) {
          const size = p.mini ? PLAYER_SIZE_MINI : PLAYER_SIZE;
          const cor = corridorAtX(this.level, x + 0.01);
          const ceil = cor ? cor.ceilY : 8;
          // the twin appears mirrored about the corridor's middle (on the ceiling when the player is on the floor)
          const y = p.gravity === 1 ? ceil - size - p.y : ceil - size - p.y;
          s.twin = { y, vy: -p.vy, prevY: y, grounded: p.grounded, coyote: 0, buffer: 0 };
          this.emit({ type: 'twin', step: s.step, t: s.t, on: true, x, y });
        } else if (!eff.on && s.twin) {
          const y = s.twin.y;
          s.twin = null;
          this.emit({ type: 'twin', step: s.step, t: s.t, on: false, x, y });
        }
        break;
      }
    }
  }

  // ------------------------------------------------------------------ judgement

  /** Judges an input edge. Returns true when it hit a beat-flourish (style) cue. */
  private judgeEdge(edge: 'press' | 'release', inputT: number, auto: boolean): boolean {
    const s = this.state;
    const cues = this.level.cues;
    const win = JUDGE_WINDOWS.ok / 1000;
    let hit: Cue | null = null;
    for (let i = s.nextCue; i < cues.length; i++) {
      const c = cues[i];
      if (c.t - win > inputT) break;
      if (s.cueState[i] !== 0 || c.edge !== edge) continue;
      if (auto && c.style) continue; // a held auto-jump never counts as a trick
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
      if (hit.style && !auto) {
        this.flourish(hit.id, g);
        return true;
      }
      return false;
    }
    if (edge === 'press' && !auto && s.player.mode !== 'jet') {
      this.applyGrade('off', 0, -1, false);
    }
    return false;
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
    this.styleGrade(grade, cueId, auto, od);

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

  // ------------------------------------------------------------------ style scoring

  private addStyle(points: number): number {
    const s = this.state;
    const v = Math.round(points);
    s.score += v;
    s.style.score += v;
    return v;
  }

  /** PERFECT streak tiers and the flawless-section bookkeeping for one judgement. */
  private styleGrade(grade: Grade, cueId: number, auto: boolean, od: number): void {
    const s = this.state;
    const st = s.style;
    if (cueId >= 0) st.secJudged++;
    if (grade !== 'perfect' && grade !== 'great') st.secClean = false;
    if (grade === 'perfect' && !auto) {
      st.streak++;
      if (st.streak > st.bestStreak) st.bestStreak = st.streak;
      const tiers = STYLE.streakTiers;
      if (st.tier < tiers.length && st.streak >= tiers[st.tier].at) {
        const tier = tiers[st.tier];
        st.tier++;
        if (st.tier > st.bestTier) st.bestTier = st.tier;
        const bonus = this.addStyle(tier.bonus * od);
        this.emit({ type: 'streak', step: s.step, t: s.t, tier: st.tier, name: tier.name, streak: st.streak, bonus });
      } else if (st.tier > 0) {
        this.addStyle(tiers[st.tier - 1].perPerfect * od);
      }
    } else if (grade !== 'perfect') {
      if (st.tier > 0) this.emit({ type: 'streakLost', step: s.step, t: s.t, streak: st.streak, tier: st.tier });
      st.streak = 0;
      st.tier = 0;
    }
  }

  private flourish(cueId: number, grade: Grade): void {
    const s = this.state;
    const p = s.player;
    const base = grade === 'perfect' ? STYLE.flourish.perfect : grade === 'great' ? STYLE.flourish.great : STYLE.flourish.ok;
    const bonus = this.addStyle(base * s.multiplier * (s.overdriveLeft > 0 ? HYPE.overdriveScore : 1));
    if (grade === 'perfect' || grade === 'great') s.style.flourishes++;
    this.emit({ type: 'flourish', step: s.step, t: s.t, cueId, grade, x: s.x, y: p.y, bonus });
  }

  private closeCall(objId: number, dist: number): void {
    const s = this.state;
    s.style.closeCalls++;
    const bonus = this.addStyle(STYLE.closeCallScore * s.multiplier);
    this.emit({ type: 'closeCall', step: s.step, t: s.t, objId, x: s.x, y: s.player.y, dist, bonus });
  }

  /** Close the current section: FLAWLESS when every judged cue in it was PERFECT/GREAT. */
  private finishSection(): void {
    const s = this.state;
    const st = s.style;
    if (s.section >= 0 && st.secClean && st.secJudged >= STYLE.flawlessMinCues) {
      st.flawless++;
      const sec = this.level.song.sections[s.section];
      const bonus = this.addStyle(STYLE.flawlessPerCue * st.secJudged);
      this.emit({ type: 'flawless', step: s.step, t: s.t, index: s.section, name: sec.name, cues: st.secJudged, bonus });
    }
    st.secClean = true;
    st.secJudged = 0;
  }

  private finale(): void {
    const s = this.state;
    const c = s.counts;
    const fullCombo = c.miss === 0 && c.off === 0;
    const allPerfect = fullCombo && c.great === 0 && c.ok === 0 && c.perfect > 0;
    let bonus = 0;
    if (fullCombo) bonus += this.addStyle(STYLE.fullCombo);
    if (allPerfect) bonus += this.addStyle(STYLE.allPerfect);
    this.emit({ type: 'finale', step: s.step, t: s.t, fullCombo, allPerfect, bonus });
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

  private die(cause: DeathCause, objId: number, twin = false): void {
    const s = this.state;
    s.status = 'dead';
    s.deathCause = cause;
    s.deathObj = objId;
    const y = twin && s.twin ? s.twin.y : s.player.y;
    this.emit({ type: 'death', step: s.step, t: s.t, cause, objId, x: s.x, y, ...(twin ? { twin: true } : {}) });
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

/** Euclidean gap between a box and a rectangle (0 when they touch or overlap). */
function rectGap(b: { x0: number; x1: number; y0: number; y1: number }, x0: number, x1: number, y0: number, y1: number): number {
  const dx = Math.max(0, x0 - b.x1, b.x0 - x1);
  const dy = Math.max(0, y0 - b.y1, b.y0 - y1);
  return Math.sqrt(dx * dx + dy * dy);
}

export function styleSummary(s: RunState): StyleSummary {
  const st = s.style;
  return { score: st.score, closeCalls: st.closeCalls, flawless: st.flawless, bestStreak: st.bestStreak, bestTier: st.bestTier, flourishes: st.flourishes, bossHits: s.bossHits };
}

export function computeResults(level: Level, s: RunState, practice: boolean): RunResults {
  const accuracy = accuracyOf(s.counts);
  const completed = s.status === 'complete';
  const totalCues = level.cues.filter((c) => !c.optional).length;
  const c = s.counts;
  const fullCombo = completed && c.miss === 0 && c.off === 0;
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
    fullCombo,
    allPerfect: fullCombo && c.great === 0 && c.ok === 0 && c.perfect > 0,
    style: styleSummary(s),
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
