/**
 * The small, always-loaded part of endless mode: ids, chunk size, the audio
 * chart for a level and the run migration. The generator itself (src/gen/index)
 * is a lazy chunk; the app shell only needs these.
 */
import type { Cue, Level, LevelObject } from '../sim/level';
import { Run, type RunOptions } from '../sim/run';
import type { SongChart } from '../sim/song';
import { SONGS } from '../songs/index';

export const ENDLESS_SONG_ID = 'endless-grid';
export const CHUNK_BARS = 16;
export const CHUNK_BEATS = CHUNK_BARS * 4;

export const endlessBase = (): SongChart => {
  const s = SONGS[ENDLESS_SONG_ID];
  if (!s) throw new Error('endless-grid song is not registered');
  return s;
};

/** The chart to hand to the audio engine for a level (endless levels play the looping base chart). */
export function audioChartFor(level: Level): SongChart {
  return level.song.id === ENDLESS_SONG_ID ? endlessBase() : level.song;
}

const objKey = (o: LevelObject) => `${o.kind}|${o.beat.toFixed(4)}|${o.xMin.toFixed(3)}|${o.xMax.toFixed(3)}|${'y' in o ? (o as { y: number }).y.toFixed(3) : ''}`;
const cueKey = (c: Cue) => `${c.edge}|${c.action}|${c.beat.toFixed(4)}|${c.secret ? 1 : 0}`;

/**
 * Move a running Run onto a grown endless level (the same chunks plus new
 * ones). Objects and cues are matched by identity, so the per-object flags
 * (rings, pads, shards, checkpoints used) and cue judgements carry over.
 * Pending inputs carry over; the replay log (`recorded`) of the new Run
 * starts empty, so keep the old one if replays/ghosts are needed.
 */
export function migrateRun(old: Run, level: Level, opts: RunOptions = {}): Run {
  const snap = old.snapshot();
  const s = snap.state;
  const oldObjs = old.level.objects;
  const oldCues = old.level.cues;
  const objIdx = new Map<string, number[]>();
  level.objects.forEach((o, i) => { const k = objKey(o); const l = objIdx.get(k); if (l) l.push(i); else objIdx.set(k, [i]); });
  const used = new Uint8Array(level.objects.length);
  oldObjs.forEach((o, i) => {
    const j = objIdx.get(objKey(o))?.shift();
    if (j !== undefined) used[j] = s.used[i];
  });
  const cueIdx = new Map<string, number>();
  level.cues.forEach((c, i) => cueIdx.set(cueKey(c), i));
  const cueState = new Uint8Array(level.cues.length);
  oldCues.forEach((c, i) => { const j = cueIdx.get(cueKey(c)); if (j !== undefined) cueState[j] = s.cueState[i]; });
  let nextCue = 0;
  while (nextCue < cueState.length && cueState[nextCue] !== 0) nextCue++;
  const run = new Run(level, opts);
  // objLo (broad-phase cursor) restarts at 0: the sim advances it past everything behind on the next step
  run.restore({ ...snap, state: { ...s, used, cueState, nextCue, objLo: 0 } });
  return run;
}
