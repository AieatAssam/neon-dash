/**
 * Level validator: authoring rules every level must pass (tests run it on
 * every registered level). Errors fail the build; warnings are advisory.
 */
import type { Level } from './level';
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
  const firstCue = level.cues.find((c) => !c.optional);
  if (firstCue && firstCue.beat < 8) warnings.push(`first cue at beat ${firstCue.beat}: give players at least 2 bars to settle`);

  // objects
  const shardIdx = new Set<number>();
  for (const o of level.objects) {
    if (o.beat < 0 || o.beat > level.endBeat + 1) errors.push(`${o.kind} #${o.id} at beat ${o.beat} is outside the level`);
    switch (o.kind) {
      case 'portal': {
        const onBar = near(o.beat / bpb, Math.round(o.beat / bpb));
        if (o.portal.type === 'mode' || o.portal.type === 'speed') {
          if (!onBar) errors.push(`${o.portal.type} portal at beat ${o.beat} is not on a bar line`);
          else if (Math.round(o.beat / bpb) % 4 !== 0) warnings.push(`${o.portal.type} portal at beat ${o.beat} is not on a 4-bar phrase boundary`);
        } else if (!near(o.beat * 2, Math.round(o.beat * 2))) errors.push(`portal at beat ${o.beat} off the half-beat grid`);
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
    }
  }
  return { errors, warnings };
}
