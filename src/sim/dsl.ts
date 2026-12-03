/**
 * Level builder DSL. Levels are authored in BEATS; the builder converts beats
 * to x through the speed timeline, so every obstacle stays on the beat grid
 * at any speed. Cue-producing helpers (jump, ring, flip, hop, zig, hold, tap)
 * author the INPUT moment and place geometry relative to it.
 *
 *   const L = new LevelBuilder({ id: 'x', name: 'X', song, startMode: 'runner' });
 *   L.at(8).jump('spike');            // press on beat 8, spike under the apex (beat 8.5)
 *   L.at(16).portal({ mode: 'jet' }).corridor(32, 9);
 *   L.at(32).speed(1.3);
 *   const level = L.build();
 */
import { PHYS, PLAYER_SIZE, PLAYER_SIZE_MINI, SIM_HZ, TILES_PER_BEAT } from './constants';
import type {
  BeatBlockObj, BlockObj, BoltObj, BossObj, CheckpointObj, Corridor, CrusherObj, Cue, DecoObj, Level, LevelObject, Motion, PadObj, PitObj, PlayMode,
  PortalEffect, PortalObj, PulseObj, RailObj, RingKind, RingObj, SawObj, ShardObj, SpikeObj, TeleportObj,
} from './level';
import type { SongChart } from './song';
import { chartLengthBeats } from './song';
import { buildTimeline, timeAtBeat, xAtBeat, type Timeline } from './timeline';
import { Run } from './run';
import { cueInputs } from './solver';

type Dist<T> = T extends unknown ? Omit<T, 'id' | 'xMin' | 'xMax'> : never;
type Draft = Dist<LevelObject>;

export interface LevelMeta {
  id: string;
  name: string;
  song: SongChart;
  startMode?: PlayMode;
  difficulty?: number;
  author?: string;
  accent?: string;
  /** Level ends at this beat (default: song length minus one bar). */
  endBeat?: number;
  /** Judgement grid subdivisions per beat the validator allows (default 2). */
  grid?: number;
  /** Add a practice checkpoint at every section start (default true). */
  autoCheckpoints?: boolean;
}

/** What a ground jump clears, placed under the apex (cue beat + 0.5). */
export type JumpOver = 'none' | 'spike' | 'spike2' | 'spike3' | 'halfspike' | 'saw' | 'pit' | 'gap' | 'block' | 'step';

interface Ctx { tl: Timeline; x: (beat: number) => number }

export interface Trace {
  /** Beat of death when playing the cues, or null if the cue bot clears. */
  diedAt: number | null;
  /** Player centre y at a beat (NaN after death). */
  y(beat: number): number;
  /** Min/max player centre y over a beat range. */
  range(from: number, to: number): { lo: number; hi: number };
}
type Op = (ctx: Ctx, out: Draft[]) => void;

interface PendingCue { beat: number; edge: 'press' | 'release'; action: Cue['action']; optional: boolean; hint: boolean; secret: boolean; pair?: number; style?: boolean }

export class LevelBuilder {
  private ops: Op[] = [];
  private cues: PendingCue[] = [];
  private speedChanges: Array<{ beat: number; mult: number }> = [];
  private corridorsDraft: Array<{ fromBeat: number; toBeat: number; ceilY: number }> = [];
  readonly meta: LevelMeta;

  constructor(meta: LevelMeta) {
    this.meta = meta;
  }

  /** Anchor subsequent placements at a beat. */
  at(beat: number): At {
    return new At(this, beat);
  }

  /** @internal */ pushOp(op: Op): void { this.ops.push(op); }
  /** @internal */ pushCue(c: PendingCue): number { this.cues.push(c); return this.cues.length - 1; }
  /** @internal */ pushSpeed(beat: number, mult: number): void { this.speedChanges.push({ beat, mult }); }
  /** @internal */ pushCorridor(fromBeat: number, toBeat: number, ceilY: number): void { this.corridorsDraft.push({ fromBeat, toBeat, ceilY }); }

  /**
   * Build the level as authored so far, play it with the cue bot and return
   * the player's path. Use it to fit geometry around a rhythmic path
   * (see tunnel()). `diedAt` is the beat of death, or null.
   */
  trace(): Trace {
    const level = this.build();
    const run = new Run(level, { record: false });
    for (const e of cueInputs(level)) run.input(e.down, e.t);
    const ys: number[] = [];
    const end = timeAtBeat(level.timeline, level.endBeat) + 0.5;
    while (run.state.status === 'running' && run.state.t < end) {
      run.stepOnce();
      const p = run.state.player;
      ys[run.state.step] = p.y + (p.mini ? PLAYER_SIZE_MINI : PLAYER_SIZE) / 2;
    }
    run.drainEvents();
    const tl = level.timeline;
    const diedAt = run.state.status === 'dead' ? run.state.beat : null;
    const y = (beat: number) => {
      const v = ys[Math.round(timeAtBeat(tl, beat) * SIM_HZ)];
      return v === undefined ? NaN : v;
    };
    return {
      diedAt,
      y,
      range(from: number, to: number) {
        let lo = Infinity, hi = -Infinity;
        for (let b = from; b <= to + 1e-9; b += 1 / 32) {
          const v = y(b);
          if (Number.isNaN(v)) continue;
          lo = Math.min(lo, v);
          hi = Math.max(hi, v);
        }
        return { lo, hi };
      },
    };
  }

  /**
   * Fit a tunnel of blocks around a traced path between two beats: a floor
   * wall below and a ceiling wall above the path, leaving `gap` tiles of
   * clearance (centre-to-wall is gap/2). Segments are `every` beats wide.
   */
  tunnel(from: number, to: number, tr: Trace, o: { gap: number; floor?: number; ceil: number; every?: number; style?: 'solid' | 'glass' }): this {
    const every = o.every ?? 0.5;
    const floor = o.floor ?? 0;
    for (let b = from; b < to - 1e-9; b += every) {
      const { lo, hi } = tr.range(b - every * 0.5, b + every * 1.5);
      if (!Number.isFinite(lo)) continue;
      const bottomTop = lo - o.gap / 2;
      const topBottom = hi + o.gap / 2;
      if (bottomTop > floor + 0.25) this.at(b).platform(b + every, { y: floor, h: bottomTop - floor, style: o.style });
      if (topBottom < o.ceil - 0.25) this.at(b).platform(b + every, { y: topBottom, h: o.ceil - topBottom, style: o.style });
    }
    return this;
  }

  /**
   * Beat lasers fitted to a traced path: every `every` beats from `from` to
   * `to`, a full-width laser band fires for `on` beats on the half of the
   * corridor the path is NOT in (telegraphed one beat ahead).
   */
  beatLasers(from: number, to: number, tr: Trace, o: { ceil: number; every?: number; on?: number; margin?: number; reach?: number }): this {
    const every = o.every ?? 2;
    const on = o.on ?? 0.5;
    const margin = o.margin ?? 1.3;
    const reach = o.reach ?? 3;
    for (let b = from; b < to - 1e-9; b += every) {
      const { lo, hi } = tr.range(b - 0.1, b + on + 0.1);
      if (!Number.isFinite(lo)) continue;
      const mid = (lo + hi) / 2;
      const above = mid < o.ceil / 2; // path is low -> laser above
      const y0 = above ? hi + margin : 0;
      const y1 = above ? o.ceil : lo - margin;
      if (y1 - y0 < 0.6) continue;
      this.at(b - reach / 2).pulse(b + on, { y: y0, h: y1 - y0, span: b + reach / 2, every: 1000, on, phase: b, warn: 1 });
    }
    return this;
  }

  /**
   * Flip-mode lane: flip cues on `flips` (beats), the player starts on the
   * floor at `from`. While the player should be on one side, spikes line the
   * other side, so a missed flip is lethal. Corridor and portal are not added.
   */
  flipLane(from: number, to: number, flips: number[], ceil: number, o: { spacing?: number; startOnCeiling?: boolean } = {}): this {
    const spacing = o.spacing ?? 1;
    let onCeil = !!o.startOnCeiling;
    const marks = [from, ...flips, to];
    for (let i = 0; i < marks.length - 1; i++) {
      const a = marks[i];
      const b = marks[i + 1];
      if (i > 0) this.at(a).flip();
      if (i > 0) onCeil = !onCeil;
      if (i === 0) continue;
      // spikes on the opposite side from a + 0.75 to b (inclusive of slack)
      const opp = onCeil ? 'floor' : 'ceil';
      this.pushOp(({ x }, out) => {
        const x0 = x(a + 0.75);
        const x1 = x(b);
        for (let xx = x0; xx <= x1 + 1e-9; xx += spacing) {
          out.push({ kind: 'spike', beat: a + 0.75, x: xx, y: opp === 'floor' ? 0 : ceil, dir: opp === 'floor' ? 1 : -1, scale: 1 });
        }
      });
    }
    return this;
  }

  /**
   * Spikes fitted to a traced path: every `every` beats from `from` to `to`,
   * a floor spike where the path stays at least `clear` tiles (player centre)
   * above the floor, and a ceiling spike where it stays `clear` below the
   * ceiling, over the window [b - slack, b + slack] (slack = timing
   * forgiveness in beats). Use it to arm Jet/Zig/Flip lanes so the floor and
   * ceiling are lethal only where the on-beat line never goes.
   */
  hazardLane(from: number, to: number, tr: Trace, o: { ceil: number; floor?: number; every?: number; slack?: number; clear?: number; sides?: 'both' | 'floor' | 'ceil'; scale?: number }): this {
    const every = o.every ?? 0.25;
    const slack = o.slack ?? 0.25;
    const clear = o.clear ?? 1.35;
    const floor = o.floor ?? 0;
    const sides = o.sides ?? 'both';
    for (let b = from; b < to + 1e-9; b += every) {
      const { lo, hi } = tr.range(b - slack, b + slack);
      if (!Number.isFinite(lo)) continue;
      if (sides !== 'ceil' && lo - floor >= clear) this.at(b).spike({ y: floor, scale: o.scale });
      if (sides !== 'floor' && o.ceil - hi >= clear) this.at(b).spike({ y: o.ceil, dir: -1, scale: o.scale });
    }
    return this;
  }

  /**
   * Beat gates fitted to a traced path: at each beat in `beats`, a thin wall
   * from the floor and from the ceiling with an opening of `gap` tiles around
   * where the on-beat path is during [b - slack, b + slack]. Flying through a
   * gate on the beat is the Jet/Zig equivalent of a jump.
   */
  gates(beats: number[], tr: Trace, o: { ceil: number; floor?: number; gap?: number; slack?: number; w?: number; style?: 'solid' | 'glass' }): this {
    const gap = o.gap ?? 2.6;
    const slack = o.slack ?? 0.2;
    const w = o.w ?? 0.6;
    const floor = o.floor ?? 0;
    for (const b of beats) {
      const { lo, hi } = tr.range(b - slack, b + slack);
      if (!Number.isFinite(lo)) continue;
      const bottomTop = lo - gap / 2;
      const topBottom = hi + gap / 2;
      // no slivers: a wall shorter than 0.8 tiles would only snag a player sliding on the floor/ceiling
      if (bottomTop > floor + 0.8) this.at(b).block({ dx: -w / 2, w, y: floor, h: bottomTop - floor, style: o.style });
      if (topBottom < o.ceil - 0.8) this.at(b).block({ dx: -w / 2, w, y: topBottom, h: o.ceil - topBottom, style: o.style });
      this.at(b).deco('gate', { y: (lo + hi) / 2 });
    }
    return this;
  }

  build(): Level {
    const m = this.meta;
    const song = m.song;
    const tl = buildTimeline(song.bpm, song.offsetSec, this.speedChanges);
    const ctx: Ctx = { tl, x: (b) => xAtBeat(tl, b) };
    const drafts: Draft[] = [];
    for (const op of this.ops) op(ctx, drafts);
    if (m.autoCheckpoints !== false) {
      for (const s of song.sections) {
        if (s.startBar === 0) continue;
        const beat = s.startBar * song.beatsPerBar;
        drafts.push({ kind: 'checkpoint', beat, x: ctx.x(beat) } satisfies Dist<CheckpointObj>);
      }
    }
    const endBeat = m.endBeat ?? chartLengthBeats(song) - song.beatsPerBar;
    const objects = drafts
      .map((d) => ({ ...d, id: 0, ...bounds(d) }) as LevelObject)
      .sort((a, b) => a.xMin - b.xMin || a.beat - b.beat);
    objects.forEach((o, i) => (o.id = i));

    // cues: sort by beat, then remap pair ids
    const order = this.cues.map((c, i) => ({ c, i })).sort((a, b) => a.c.beat - b.c.beat || (a.c.edge === 'release' ? -1 : 1));
    const remap = new Map<number, number>();
    order.forEach((o, newId) => remap.set(o.i, newId));
    const cues: Cue[] = order.map(({ c }, id) => ({
      id, beat: c.beat, t: timeAtBeat(tl, c.beat), edge: c.edge, action: c.action, optional: c.optional || c.secret || !!c.style, hint: c.hint, secret: c.secret,
      ...(c.pair !== undefined ? { pairOf: remap.get(c.pair)! } : {}),
      ...(c.style ? { style: true } : {}),
    }));
    const corridors: Corridor[] = this.corridorsDraft
      .map((c) => ({ ...c, x0: ctx.x(c.fromBeat), x1: ctx.x(c.toBeat) }))
      .sort((a, b) => a.x0 - b.x0);

    return {
      id: m.id, name: m.name, difficulty: m.difficulty ?? 3, song, timeline: tl,
      startMode: m.startMode ?? 'runner', endBeat, endX: ctx.x(endBeat), objects, cues, corridors,
      grid: m.grid ?? 2, author: m.author ?? 'Neon Dash', accent: m.accent ?? '#ff2bd6',
    };
  }
}

function bounds(d: Draft): { xMin: number; xMax: number } {
  switch (d.kind) {
    case 'block': {
      const a = d.move?.axis === 'x' ? Math.abs(d.move.amp) : 0;
      return { xMin: d.x - a, xMax: d.x + d.w + a };
    }
    case 'saw': {
      const a = d.move?.axis === 'x' ? Math.abs(d.move.amp) : 0;
      return { xMin: d.x - d.r - a, xMax: d.x + d.r + a };
    }
    case 'pulse': return { xMin: d.x, xMax: d.x + d.w };
    case 'pit': return { xMin: d.x, xMax: d.x + d.w };
    case 'spike': return { xMin: d.x - 0.5 * d.scale, xMax: d.x + 0.5 * d.scale };
    case 'ring': return { xMin: d.x - 1.2, xMax: d.x + 1.2 };
    case 'beatblock': return { xMin: d.x, xMax: d.x + d.w };
    case 'rail': return { xMin: d.x, xMax: d.x + d.w };
    case 'crusher': return { xMin: d.x, xMax: d.x + d.w };
    case 'boss': return { xMin: d.x, xMax: d.x + 0.5 };
    case 'bolt': {
      // live from fireBeat; it can only reach the player until shortly after hitBeat
      const xa = d.x - (d.fireBeat - d.hitBeat) * d.vel;
      const xb = d.x - 1.5 * d.vel;
      return { xMin: Math.min(xa, xb, d.x) - d.r - 0.5, xMax: Math.max(xa, xb, d.x) + d.r + 0.5 };
    }
    default: return { xMin: d.x - 0.6, xMax: d.x + 0.6 };
  }
}

/** Placement cursor at one beat. All methods return `this` for chaining. */
export class At {
  constructor(private readonly L: LevelBuilder, readonly beat: number) {}

  private add(make: (ctx: Ctx) => Draft | Draft[]): this {
    this.L.pushOp((ctx, out) => {
      const r = make(ctx);
      if (Array.isArray(r)) out.push(...r);
      else out.push(r);
    });
    return this;
  }

  // ---------- raw geometry (no cues) ----------

  /** Spike at this beat. y = base line; dir -1 hangs from a ceiling. dx shifts in tiles. */
  spike(o: { y?: number; dir?: 1 | -1; dx?: number; scale?: number; count?: number } = {}): this {
    const n = o.count ?? 1;
    return this.add(({ x }) => Array.from({ length: n }, (_, i) => ({
      kind: 'spike', beat: this.beat, x: x(this.beat) + (o.dx ?? 0) + (i - (n - 1) / 2) * (o.scale ?? 1),
      y: o.y ?? 0, dir: o.dir ?? 1, scale: o.scale ?? 1,
    }) satisfies Dist<SpikeObj>));
  }

  /** Solid block, left edge at this beat. */
  block(o: { w?: number; h?: number; y?: number; dx?: number; move?: Partial<Motion> & { amp: number }; style?: 'solid' | 'glass' } = {}): this {
    return this.add(({ x }) => ({
      kind: 'block', beat: this.beat, x: x(this.beat) + (o.dx ?? 0), y: o.y ?? 0, w: o.w ?? 1, h: o.h ?? 1,
      ...(o.move ? { move: motion(o.move) } : {}), ...(o.style ? { style: o.style } : {}),
    }) satisfies Dist<BlockObj>);
  }

  /** Block spanning from this beat to `toBeat` (width follows the speed map). */
  platform(toBeat: number, o: { h?: number; y?: number; move?: Partial<Motion> & { amp: number }; style?: 'solid' | 'glass' } = {}): this {
    return this.add(({ x }) => ({
      kind: 'block', beat: this.beat, x: x(this.beat), y: o.y ?? 0, w: x(toBeat) - x(this.beat), h: o.h ?? 1,
      ...(o.move ? { move: motion(o.move) } : {}), ...(o.style ? { style: o.style } : {}),
    }) satisfies Dist<BlockObj>);
  }

  saw(o: { y?: number; r?: number; dx?: number; move?: Partial<Motion> & { amp: number } } = {}): this {
    return this.add(({ x }) => ({
      kind: 'saw', beat: this.beat, x: x(this.beat) + (o.dx ?? 0), y: o.y ?? 0.4, r: o.r ?? 0.9,
      ...(o.move ? { move: motion(o.move) } : {}),
    }) satisfies Dist<SawObj>);
  }

  /** Jump pad on a surface at this beat (touching it launches). */
  pad(o: { kind?: 'jump' | 'flip'; y?: number; dir?: 1 | -1; dx?: number } = {}): this {
    return this.add(({ x }) => ({
      kind: 'pad', beat: this.beat, pad: o.kind ?? 'jump', x: x(this.beat) + (o.dx ?? 0), y: o.y ?? 0, dir: o.dir ?? 1,
    }) satisfies Dist<PadObj>);
  }

  /** Portal at this beat. Mode portals should sit on phrase (4-bar) boundaries. */
  portal(effect: { mode: PlayMode } | { gravity: 'normal' | 'reverse' | 'toggle' } | { size: 'mini' | 'normal' } | { speed: number } | { twin: boolean }, o: { y?: number; h?: number } = {}): this {
    let eff: PortalEffect;
    if ('mode' in effect) eff = { type: 'mode', mode: effect.mode };
    else if ('twin' in effect) eff = { type: 'twin', on: effect.twin };
    else if ('gravity' in effect) eff = { type: 'gravity', gravity: effect.gravity };
    else if ('size' in effect) eff = { type: 'size', mini: effect.size === 'mini' };
    else {
      eff = { type: 'speed', mult: effect.speed };
      this.L.pushSpeed(this.beat, effect.speed);
    }
    return this.add(({ x }) => ({ kind: 'portal', beat: this.beat, portal: eff, x: x(this.beat), y: o.y ?? 2.5, h: o.h ?? 5 }) satisfies Dist<PortalObj>);
  }

  /** Speed change at this beat (places a speed portal). */
  speed(mult: number): this {
    return this.portal({ speed: mult });
  }

  /** Ceiling from this beat to toBeat at height ceilY (needed by Flip/Jet/Zig/Hop sections). */
  corridor(toBeat: number, ceilY: number): this {
    this.L.pushCorridor(this.beat, toBeat, ceilY);
    return this;
  }

  /** Collectible shard (index 0..2). Hide them off the main line. */
  shard(index: number, o: { y?: number; dx?: number } = {}): this {
    return this.add(({ x }) => ({ kind: 'shard', beat: this.beat, index, x: x(this.beat) + (o.dx ?? 0), y: o.y ?? 3 }) satisfies Dist<ShardObj>);
  }

  checkpoint(): this {
    return this.add(({ x }) => ({ kind: 'checkpoint', beat: this.beat, x: x(this.beat) }) satisfies Dist<CheckpointObj>);
  }

  /** Floor gap from this beat lasting `beats`. */
  pit(beats: number, o: { inset?: number } = {}): this {
    const inset = o.inset ?? 0;
    return this.add(({ x }) => ({ kind: 'pit', beat: this.beat, x: x(this.beat) + inset, w: x(this.beat + beats) - x(this.beat) - 2 * inset }) satisfies Dist<PitObj>);
  }

  /**
   * Beat-synced laser/pulse from this beat to `toBeat`: lethal for `on` beats
   * every `every` beats starting at `phase` (default this beat), telegraphed `warn` beats ahead.
   * Geometry is an x-range [x(beat)+dx, +w] at height y..y+h. With `span` the
   * pulse covers the x range from this beat to `span` instead of w.
   */
  pulse(toBeat: number, o: { y: number; h: number; w?: number; span?: number; dx?: number; every?: number; on?: number; phase?: number; warn?: number }): this {
    return this.add(({ x }) => {
      const x0 = x(this.beat) + (o.dx ?? 0);
      return {
        kind: 'pulse', beat: this.beat, x: x0, y: o.y, h: o.h, w: o.span !== undefined ? x(o.span) - x0 : (o.w ?? 1),
        periodBeats: o.every ?? 2, onBeats: o.on ?? 0.5, phaseBeats: o.phase ?? this.beat, fromBeat: this.beat, toBeat,
        warnBeats: o.warn ?? 1,
      } satisfies Dist<PulseObj>;
    });
  }

  deco(deco: string, o: { y?: number; dx?: number } = {}): this {
    return this.add(({ x }) => ({ kind: 'deco', beat: this.beat, deco, x: x(this.beat) + (o.dx ?? 0), y: o.y ?? 0 }) satisfies Dist<DecoObj>);
  }

  // ---------- wave 2 objects ----------

  /**
   * Beat block from this beat to `toBeat`: on during even beats ('A') or odd
   * beats ('B'). role 'platform' catches the player while on; 'hazard' kills
   * while on. Active between `from` and `to` (default: always).
   */
  beatBlock(toBeat: number, o: { y?: number; h?: number; ab?: 'A' | 'B'; role?: 'platform' | 'hazard'; from?: number; to?: number } = {}): this {
    return this.add(({ x }) => ({
      kind: 'beatblock', beat: this.beat, x: x(this.beat), y: o.y ?? 0, w: x(toBeat) - x(this.beat), h: o.h ?? 0.6,
      ab: o.ab ?? 'A', role: o.role ?? 'platform', fromBeat: o.from ?? 0, toBeat: o.to ?? 1e6,
    }) satisfies Dist<BeatBlockObj>);
  }

  /** Teleport gate at this beat: moves the player's bottom edge to `toY` (optionally flipping gravity). */
  teleport(toY: number, o: { flip?: boolean; y?: number } = {}): this {
    return this.add(({ x }) => ({ kind: 'teleport', beat: this.beat, x: x(this.beat), y: o.y ?? 1, toY, flip: !!o.flip }) satisfies Dist<TeleportObj>);
  }

  /** Boost rail from this beat to `toBeat`, top at y. Pair with grind() cues. */
  rail(toBeat: number, o: { y?: number } = {}): this {
    return this.add(({ x }) => ({ kind: 'rail', beat: this.beat, x: x(this.beat), y: o.y ?? 1.5, w: x(toBeat) - x(this.beat) }) satisfies Dist<RailObj>);
  }

  /**
   * Crusher over the x range from this beat to `toBeat` (width), hanging from `top`
   * and slamming to `bottom` every `every` beats at `phase` while phase starts fall
   * in [from, to). Telegraphed `warn` (>= 1) beats ahead.
   */
  crusher(toBeat: number, o: { top: number; bottom?: number; every?: number; phase?: number; down?: number; warn?: number; from?: number; to?: number }): this {
    return this.add(({ x }) => ({
      kind: 'crusher', beat: this.beat, x: x(this.beat), w: x(toBeat) - x(this.beat), top: o.top, bottom: o.bottom ?? 0,
      periodBeats: o.every ?? 4, phaseBeats: o.phase ?? this.beat, downBeats: o.down ?? 0.5, warnBeats: o.warn ?? 1,
      fromBeat: o.from ?? this.beat - 8, toBeat: o.to ?? toBeat + 8,
    }) satisfies Dist<CrusherObj>);
  }

  /** Boss entity from this beat to `toBeat` with named phases; `strikes` = finishing-blow rings. */
  boss(toBeat: number, o: { name?: string; phases: Array<{ beat: number; name: string }>; strikes: number }): this {
    return this.add(({ x }) => ({
      kind: 'boss', beat: this.beat, name: o.name ?? 'THE CONDUCTOR', x: x(this.beat), fromBeat: this.beat, toBeat, phases: o.phases, strikes: o.strikes,
    }) satisfies Dist<BossObj>);
  }

  /**
   * Boss projectile that reaches the player's x exactly on THIS beat at height y,
   * fired `lead` beats earlier from `screen` tiles ahead of the player (the boss).
   */
  bolt(o: { y?: number; r?: number; lead?: number; screen?: number; boss?: number } = {}): this {
    const lead = o.lead ?? 4;
    const screen = o.screen ?? 15;
    return this.add(({ x }) => {
      const xh = x(this.beat);
      const x0 = x(this.beat - lead) + screen;
      return {
        kind: 'bolt', beat: this.beat, x: xh, y: o.y ?? 0.45, r: o.r ?? 0.45, hitBeat: this.beat, fireBeat: this.beat - lead,
        vel: (x0 - xh) / lead, boss: o.boss ?? -1,
      } satisfies Dist<BoltObj>;
    });
  }

  /** Finishing-blow ring against the boss: a ring (press on this beat) that also lands a hit. */
  strike(kind: RingKind = 'jump', o: { y?: number; hint?: boolean } = {}): this {
    this.cue('press', 'ring', { hint: o.hint });
    return this.add(({ x }) => ({ kind: 'ring', beat: this.beat, ring: kind, x: x(this.beat), y: o.y ?? 2.5, strike: true }) satisfies Dist<RingObj>);
  }

  // ---------- cues (author the input moment) ----------

  /**
   * Beat flourish: an optional style cue on this beat. Pressing it does a trick
   * (no jump) and scores STYLE.flourish; skipping it costs nothing. Keep it at
   * least one beat from any other press cue, on safe straights or long air time.
   */
  flourish(o: { hint?: boolean } = {}): this {
    this.L.pushCue({ beat: this.beat, edge: 'press', action: 'tap', optional: true, hint: o.hint ?? false, secret: false, style: true });
    return this;
  }

  /** Boost rail grind: press (jump onto the rail) on this beat, hold, release on beat + `beats` to launch. */
  grind(beats: number, o: { hint?: boolean } = {}): this {
    return this.hold(beats, 'jump', { optional: false, hint: o.hint });
  }

  /** Bare cue: an input edge expected on this beat. */
  cue(edge: 'press' | 'release', action: Cue['action'] = 'tap', o: { optional?: boolean; hint?: boolean; secret?: boolean } = {}): this {
    this.L.pushCue({ beat: this.beat, edge, action, optional: o.optional ?? false, hint: o.hint ?? false, secret: o.secret ?? false });
    return this;
  }

  /**
   * Runner ground jump pressed on this beat, clearing `over` placed under the apex.
   * `y` is the surface the jump starts from (e.g. a block top). A normal jump
   * lasts exactly one beat; mini jumps are shorter.
   */
  jump(over: JumpOver = 'spike', o: { y?: number; ceil?: number; hint?: boolean; len?: number; h?: number } = {}): this {
    const apex = this.beat + 0.5;
    this.cue('press', 'jump', { hint: o.hint });
    const L = this.L;
    // inverted runner (gravity reversed): obstacles hang from the ceiling surface
    const inv = o.ceil !== undefined;
    const y = inv ? o.ceil! : (o.y ?? 0);
    const dir: 1 | -1 = inv ? -1 : 1;
    const h = o.h ?? 1;
    switch (over) {
      case 'none': break;
      case 'spike': L.at(apex).spike({ y, dir }); break;
      case 'halfspike': L.at(apex).spike({ y, dir, scale: 0.6 }); break;
      case 'spike2': L.at(apex).spike({ y, dir, count: 2 }); break;
      case 'spike3': L.at(apex).spike({ y, dir, count: 3 }); break;
      case 'saw': L.at(apex).saw({ y: y + 0.2 * dir, r: 0.75 }); break;
      case 'pit': this.add(({ x }) => {
        const c = x(apex), half = 0.32 * (x(this.beat + 1) - x(this.beat));
        return { kind: 'pit', beat: apex, x: c - half, w: 2 * half } satisfies Dist<PitObj>;
      }); break;
      // a wider pit centred under the apex, `len` beats wide (default 0.7): a precision jump
      case 'gap': this.add(({ x }) => {
        const len = o.len ?? 0.7;
        const x0 = x(apex - len / 2), x1 = x(apex + len / 2);
        return { kind: 'pit', beat: apex - len / 2, x: x0, w: x1 - x0 } satisfies Dist<PitObj>;
      }); break;
      // jump up onto a block that starts under the apex; it lasts `len` beats (default 1.5)
      case 'block': L.at(apex).platform(apex + (o.len ?? 1.5), { y: inv ? y - h : y, h }); break;
      // a longer raised step (default 3 beats)
      case 'step': L.at(apex).platform(apex + (o.len ?? 3), { y: inv ? y - h : y, h }); break;
    }
    return this;
  }

  /** Mid-air ring centred on this beat at height y. Press on this beat. */
  ring(kind: RingKind = 'jump', o: { y?: number; hint?: boolean; dx?: number; secret?: boolean; optional?: boolean } = {}): this {
    this.cue('press', 'ring', { hint: o.hint, secret: o.secret, optional: o.optional });
    return this.add(({ x }) => ({ kind: 'ring', beat: this.beat, ring: kind, x: x(this.beat) + (o.dx ?? 0), y: o.y ?? 2.5 }) satisfies Dist<RingObj>);
  }

  /** Flip-mode gravity flip pressed on this beat. */
  flip(o: { hint?: boolean } = {}): this {
    return this.cue('press', 'flip', o);
  }

  /** Hop-mode tap on this beat. */
  hop(o: { hint?: boolean } = {}): this {
    return this.cue('press', 'hop', o);
  }

  /** Hold from this beat for `beats` (Zig rises while held; Jet thrusts). Adds press + release cues. */
  hold(beats: number, action: 'zig' | 'jet' | 'jump' = 'zig', o: { optional?: boolean; hint?: boolean } = {}): this {
    const optional = o.optional ?? action === 'jet';
    const pressId = this.L.pushCue({ beat: this.beat, edge: 'press', action, optional, hint: o.hint ?? false, secret: false });
    this.L.pushCue({ beat: this.beat + beats, edge: 'release', action, optional, hint: false, secret: false, pair: pressId });
    return this;
  }

  /** Zig: hold for `beats` (rise), then fall. Alias of hold(beats, 'zig'). */
  zig(beats: number, o: { hint?: boolean } = {}): this {
    return this.hold(beats, 'zig', o);
  }
}

function motion(m: Partial<Motion> & { amp: number }): Motion {
  return { axis: m.axis ?? 'y', amp: m.amp, periodBeats: m.periodBeats ?? 4, phaseBeats: m.phaseBeats ?? 0, shape: m.shape ?? 'smooth' };
}

/** Horizontal tiles covered per beat at a speed multiplier (handy when authoring). */
export function tilesPerBeat(mult = 1): number {
  return TILES_PER_BEAT * mult;
}

/** Apex height of a normal ground jump (tiles). */
export const JUMP_HEIGHT = (PHYS.runner.jumpVel * PHYS.runner.jumpVel) / (2 * PHYS.runner.gravity);
