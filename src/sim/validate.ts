/**
 * Level validator: authoring rules every level must pass (tests run it on
 * every registered level). Errors fail the build; warnings are advisory.
 */
import { COYOTE_SEC, PLAYER_FOOT_SCALE, PLAYER_SIZE, SIM_HZ, TILES_PER_BEAT } from './constants';
import type { Level } from './level';
import { Run, type InputEdge } from './run';
import { beatAtX, speedAtBeat, timeAtBeat } from './timeline';
import { chartLengthBeats } from './song';
import { cueInputs, cueSurvivalWindows, playInputs } from './solver';

export interface ValidationReport { errors: string[]; warnings: string[] }

const near = (a: number, b: number) => Math.abs(a - b) < 1e-6;

/** Survival windows narrower than this (ms, either side) are flagged as unfair. */
export const MIN_SURVIVAL_WINDOW_MS = 90;

/**
 * Fairness target per level difficulty (stars): ±110 ms for 1 star, ±90 ms up
 * to 3 stars, ±70 ms for the hardest levels.
 */
export function minSurvivalWindowMs(level: Pick<Level, 'difficulty'>): number {
  if (level.difficulty <= 1) return 110;
  if (level.difficulty <= 3) return MIN_SURVIVAL_WINDOW_MS;
  return 70;
}

export function validateLevel(level: Level, opts: { playtest?: boolean } = {}): ValidationReport {
  const errors: string[] = [];
  const warnings: string[] = [];
  const song = level.song;
  const bpb = song.beatsPerBar;

  // song structure
  const secs = song.sections;
  if (!secs.length) errors.push('song has no sections');
  for (let i = 0; i < secs.length; i++) {
    const s = secs[i];
    if (i === 0 && s.startBar !== 0) errors.push('first section must start at bar 0');
    if (i > 0 && s.startBar !== secs[i - 1].endBar) errors.push(`section ${s.name} does not start where the previous ends`);
    if (s.endBar <= s.startBar) errors.push(`section ${s.name} is empty`);
    if (s.energy < 0 || s.energy > 1) errors.push(`section ${s.name} energy out of 0..1`);
  }
  if (secs.length && secs[secs.length - 1].endBar !== song.lengthBars) errors.push('sections must cover the whole song');
  if (level.endBeat > chartLengthBeats(song)) errors.push('level ends after the song');

  // cues on grid, spacing
  let lastPress = -Infinity;
  for (const c of level.cues) {
    const g = c.beat * level.grid;
    if (!near(g, Math.round(g))) errors.push(`cue ${c.id} at beat ${c.beat} is off the 1/${level.grid} grid`);
    if (c.beat < 0 || c.beat > level.endBeat) errors.push(`cue ${c.id} outside the level`);
    if (c.edge === 'press') {
      if (c.beat - lastPress < 0.5 - 1e-6) warnings.push(`press cues at beats ${lastPress} and ${c.beat} are closer than half a beat`);
      lastPress = c.beat;
    }
  }
  // beat flourishes: on the beat grid, never in a hold mode, at least one beat from any other press
  const modePortals = level.objects
    .filter((o) => o.kind === 'portal' && o.portal.type === 'mode')
    .map((o) => ({ beat: o.beat, mode: (o as { portal: { mode: string } }).portal.mode }))
    .sort((a, b) => a.beat - b.beat);
  const modeAt = (beat: number) => {
    let m: string = level.startMode;
    for (const mp of modePortals) if (mp.beat <= beat + 1e-6) m = mp.mode;
    return m;
  };
  const presses = level.cues.filter((c) => c.edge === 'press' && !c.style);
  for (const c of level.cues) {
    if (!c.style) continue;
    if (c.edge !== 'press') errors.push(`flourish cue ${c.id} must be a press`);
    const m = modeAt(c.beat);
    if (m === 'jet' || m === 'zig') errors.push(`flourish cue at beat ${c.beat} is in ${m} mode (holding drives the physics there)`);
    for (const q of presses) if (Math.abs(q.beat - c.beat) < 1 - 1e-6) errors.push(`flourish cue at beat ${c.beat} is within a beat of the press cue at ${q.beat}`);
  }
  const firstCue = level.cues.find((c) => !c.optional);
  if (firstCue && firstCue.beat < 8) warnings.push(`first cue at beat ${firstCue.beat}: give players at least 2 bars to settle`);

  // objects
  const shardIdx = new Set<number>();
  for (const o of level.objects) {
    if (o.beat < 0 || o.beat > level.endBeat + 1) errors.push(`${o.kind} #${o.id} at beat ${o.beat} is outside the level`);
    switch (o.kind) {
      case 'portal': {
        const onBar = near(o.beat / bpb, Math.round(o.beat / bpb));
        if (o.portal.type === 'mode' || o.portal.type === 'speed' || o.portal.type === 'twin') {
          if (!onBar) errors.push(`${o.portal.type} portal at beat ${o.beat} is not on a bar line`);
          else if (Math.round(o.beat / bpb) % 4 !== 0 && !level.song.sections.some((sec) => sec.startBar * bpb === Math.round(o.beat))) warnings.push(`${o.portal.type} portal at beat ${o.beat} is not on a 4-bar phrase boundary or a section start`);
        } else if (!near(o.beat * 2, Math.round(o.beat * 2))) errors.push(`portal at beat ${o.beat} off the half-beat grid`);
        if (o.portal.type === 'twin' && o.portal.on && !level.corridors.some((c) => c.fromBeat <= o.beat + 1e-6 && c.toBeat > o.beat)) {
          errors.push(`twin portal at beat ${o.beat} has no corridor ceiling`);
        }
        if (o.portal.type === 'mode' && o.portal.mode !== 'runner') {
          if (!level.corridors.some((c) => c.fromBeat <= o.beat + 1e-6 && c.toBeat > o.beat)) {
            errors.push(`${o.portal.mode} portal at beat ${o.beat} has no corridor ceiling`);
          }
        }
        break;
      }
      case 'pulse':
        if (o.warnBeats < 1) errors.push(`pulse #${o.id} telegraph shorter than one beat`);
        if (!near(o.phaseBeats * 2, Math.round(o.phaseBeats * 2))) errors.push(`pulse #${o.id} phase off the half-beat grid`);
        break;
      case 'block': case 'saw':
        if (o.move && !near(o.move.periodBeats * 2, Math.round(o.move.periodBeats * 2))) errors.push(`${o.kind} #${o.id} motion period not on the beat grid`);
        break;
      case 'shard':
        if (shardIdx.has(o.index)) errors.push(`duplicate shard index ${o.index}`);
        shardIdx.add(o.index);
        break;
      case 'beatblock':
        if (o.w <= 0 || o.h <= 0) errors.push(`beatblock #${o.id} is empty`);
        break;
      case 'crusher':
        if (o.warnBeats < 1) errors.push(`crusher #${o.id} telegraph shorter than one beat`);
        if (!near(o.phaseBeats * 2, Math.round(o.phaseBeats * 2))) errors.push(`crusher #${o.id} phase off the half-beat grid`);
        if (o.bottom >= o.top) errors.push(`crusher #${o.id} bottom above top`);
        break;
      case 'bolt':
        if (o.hitBeat - o.fireBeat < 1 - 1e-6) errors.push(`bolt #${o.id} fired less than a beat before it hits`);
        if (!near(o.hitBeat * 4, Math.round(o.hitBeat * 4))) errors.push(`bolt #${o.id} hit beat ${o.hitBeat} off the quarter-beat grid`);
        break;
      case 'teleport': {
        const cor = level.corridors.find((c) => o.x >= c.x0 && o.x < c.x1);
        if (cor && (o.toY < 0 || o.toY > cor.ceilY - 1)) errors.push(`teleport #${o.id} exit ${o.toY} outside its corridor`);
        if (!near(o.beat * 2, Math.round(o.beat * 2))) errors.push(`teleport at beat ${o.beat} off the half-beat grid`);
        break;
      }
      case 'boss': {
        const strikes = level.objects.filter((r) => r.kind === 'ring' && r.strike && r.beat >= o.fromBeat - 4 && r.beat <= o.toBeat + 4).length;
        if (strikes !== o.strikes) errors.push(`boss #${o.id} expects ${o.strikes} strike rings, found ${strikes}`);
        for (const ph of o.phases) if (!near(ph.beat / bpb, Math.round(ph.beat / bpb))) errors.push(`boss phase ${ph.name} not on a bar line`);
        break;
      }
      default:
        break;
    }
  }
  if (shardIdx.size !== 3 || ![0, 1, 2].every((i) => shardIdx.has(i))) errors.push(`level must have exactly 3 shards (indices 0,1,2), has ${[...shardIdx].join(',') || 'none'}`);

  for (const c of level.corridors) {
    if (c.ceilY < 3) errors.push(`corridor at beat ${c.fromBeat} ceiling too low (${c.ceilY})`);
  }

  if (opts.playtest !== false) {
    const run = playInputs(level, cueInputs(level));
    const st = run.state;
    if (st.status !== 'complete') {
      errors.push(`cue bot did not clear the level: ${st.status} at beat ${st.beat.toFixed(2)} (${st.deathCause ?? ''}, obj ${st.deathObj})`);
    } else {
      const c = st.counts;
      if (c.miss || c.off) errors.push(`cue bot got ${c.miss} misses and ${c.off} off-beat inputs (cues unreachable?)`);
      if (c.great || c.ok) warnings.push(`cue bot got ${c.great} great / ${c.ok} ok (should be all perfect)`);
      if (st.shards !== 0) warnings.push('cue bot collects shards on the main line: hide them off-path');
      const minWin = minSurvivalWindowMs(level);
      for (const w of cueSurvivalWindows(level)) {
        if (-w.earlyMs < minWin || w.lateMs < minWin) {
          warnings.push(`cue at beat ${w.beat}: survival window ${w.earlyMs}/+${w.lateMs} ms is tighter than ±${minWin} ms`);
        }
      }
      // gap fairness: an error in the beginner levels (1-3 stars), advice above
      for (const pc of checkPits(level)) {
        if (pc.ok) continue;
        (level.difficulty <= 3 ? errors : warnings).push(`pit at beat ${pc.beat.toFixed(2)}: ${pc.reason}`);
      }
    }
  }
  return { errors, warnings };
}

export interface PitCheck {
  /** Beat at the pit's near edge. */
  beat: number;
  widthTiles: number;
  kind: 'walk-up' | 'pad' | 'skipped';
  ok: boolean;
  reason: string;
}

/**
 * Gap fairness (first human playtest: "I jumped at the very edge and still
 * missed the other side"). Every pit the runner walks up to on the floor must
 * be cleared by ONE plain press taken anywhere from 150 ms before the edge to
 * the very edge (the last grounded step) and a little into coyote time, with
 * no other input: never require an early jump or a ring for a gap that looks
 * jumpable. A pit reached in the air off a pad must be plainly too wide to
 * jump (>= 1.5 ground jumps) with the pad right at its edge, so the pad + ring
 * reads as the only way across. Hop/jet/flip/zig sections are skipped.
 */
export function checkPits(level: Level): PitCheck[] {
  const out: PitCheck[] = [];
  const tl = level.timeline;
  const base = cueInputs(level);
  const pits = level.objects.filter((o) => o.kind === 'pit').sort((a, b) => a.x - b.x) as Array<{ x: number; w: number }>;
  const pads = level.objects.filter((o) => o.kind === 'pad');
  const run = new Run(level, { record: false });
  for (const e of base) run.input(e.down, e.t);
  const half = (PLAYER_SIZE * PLAYER_FOOT_SCALE) / 2;
  for (const p of pits) {
    const b0 = beatAtX(tl, p.x);
    const jumpTiles = TILES_PER_BEAT * speedAtBeat(tl, b0);
    const pad = pads.find((o) => o.x <= p.x + 0.5 && o.x >= p.x - 2 * jumpTiles);
    // the judged cue must not fight the physics: a plain press exactly on the
    // cue that governs this gap (the last jump cue up to 1.2 beats before the
    // edge) must clear it on its own as well (no ring rescue)
    const cue = [...level.cues].reverse().find((c) => c.edge === 'press' && c.action === 'jump' && !c.secret && !c.optional && c.beat <= b0 + 1e-6 && c.beat >= b0 - 1.2);
    // approach on the cue path up to 2.5 tiles before the edge (or just before that cue)
    const tApproach = Math.min(timeAtBeat(tl, beatAtX(tl, p.x - 2.5)), cue ? cue.t - 0.03 : Infinity);
    if (tApproach <= run.state.t) { out.push({ beat: b0, widthTiles: p.w, kind: 'skipped', ok: true, reason: 'overlaps the previous pit' }); continue; }
    run.advanceTo(tApproach);
    run.drainEvents();
    const st = run.state;
    if (st.status !== 'running') break;
    if (st.player.mode !== 'runner' || st.player.gravity !== 1 || level.corridors.some((c) => p.x >= c.x0 && p.x < c.x1)) {
      out.push({ beat: b0, widthTiles: p.w, kind: 'skipped', ok: true, reason: `${st.player.mode} section` });
      continue;
    }
    const bridge = level.objects.find((o) => (o.kind === 'block' || o.kind === 'beatblock' || o.kind === 'rail' || o.kind === 'teleport')
      && o.xMax > p.x + 0.2 && o.xMin < p.x + p.w - 0.2 && ('y' in o ? (o as { y: number }).y < 3 : true));
    if (bridge) {
      out.push({ beat: b0, widthTiles: p.w, kind: 'skipped', ok: true, reason: `bridged by a ${bridge.kind} (its own mechanic)` });
      continue;
    }
    if (pad) {
      const ok = p.w >= 1.5 * jumpTiles && pad.x >= p.x - 1.5;
      out.push({ beat: b0, widthTiles: p.w, kind: 'pad', ok, reason: ok ? 'pad at the edge of a plainly unjumpable pit' : `pad-driven pit ${p.w.toFixed(1)} tiles wide (needs >= ${(1.5 * jumpTiles).toFixed(1)}) with the pad ${(p.x - pad.x).toFixed(1)} tiles before the edge (needs <= 1.5): it looks jumpable` });
      continue;
    }
    const snap = run.snapshot();
    const tEdge = timeAtBeat(tl, beatAtX(tl, p.x + half)) - 1 / SIM_HZ; // last step with a foot on the floor
    const tFar = timeAtBeat(tl, beatAtX(tl, p.x + p.w + 2));
    const bad: string[] = [];
    const offsets = [-0.15, -0.1, -0.05, 0, COYOTE_SEC * 0.8];
    if (cue && cue.t - tEdge < -0.15) offsets.unshift(cue.t - tEdge);
    for (const dt of offsets) {
      const tj = tEdge + dt;
      run.restore(snap);
      (run as unknown as { pending: InputEdge[] }).pending = [];
      if (tj <= run.state.t) continue;
      run.input(true, tj);
      run.input(false, tj + 0.08);
      for (const e of base) if (e.t > timeAtBeat(tl, beatAtX(tl, p.x + p.w)) && e.t > tj + 0.1) run.input(e.down, e.t);
      run.advanceTo(tFar);
      run.drainEvents();
      if (run.state.status === 'dead') bad.push(`${Math.round(dt * 1000)} ms (${run.state.deathCause} at beat ${run.state.beat.toFixed(2)})${cue && dt === cue.t - tEdge ? ' (on its cue)' : ''}`);
    }
    run.restore(snap);
    (run as unknown as { pending: InputEdge[] }).pending = [];
    for (const e of base) if (e.t > snap.state.t) run.input(e.down, e.t);
    out.push({ beat: b0, widthTiles: p.w, kind: 'walk-up', ok: !bad.length, reason: bad.length ? `a plain jump at ${bad.join(', ')} from the edge dies` : 'clears from 150 ms before the edge to the very edge' });
  }
  return out;
}
