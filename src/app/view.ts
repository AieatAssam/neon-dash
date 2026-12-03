/** Builds the read-only ViewState for renderers from the current run. */
import { DT, PLAYER_SIZE, PLAYER_SIZE_MINI } from '../sim/constants';
import type { Level } from '../sim/level';
import { hypeLevel, type RunState } from '../sim/run';
import { sectionIndexAtBar } from '../sim/song';
import { beatAtTime, speedAtBeat, xAtBeat } from '../sim/timeline';
import type { Camera, HudInsets } from '../render/camera';
import type { Screen, ViewState } from '../render/types';

export interface ViewInputs {
  level: Level;
  run: RunState;
  runSerial: number;
  screen: Screen;
  practice: boolean;
  /** Song time to render at (heard clock). */
  songTime: number;
  camera: Camera;
  aspect: number;
  realTime: number;
  dt: number;
  sinceDeath: number | null;
  sinceComplete: number | null;
  settings: ViewState['settings'];
  energy: number;
  cosmetics?: ViewState['cosmetics'];
  reducedMotion?: boolean;
  /** Where the DOM HUD covers the screen (the camera keeps the lane clear of it). */
  hud?: HudInsets | null;
}

export function buildView(i: ViewInputs): { view: ViewState; alpha: number } {
  const s = i.run;
  const L = i.level;
  const tl = L.timeline;
  const p = s.player;
  const alive = s.status !== 'dead';
  // render time: interpolate inside the last sim step while running
  let tRender: number;
  let alpha = 1;
  if (s.status === 'running' && i.screen === 'play') {
    tRender = Math.max(s.t - DT, Math.min(s.t, i.songTime));
    alpha = (tRender - (s.t - DT)) / DT;
  } else if (s.status === 'complete') {
    tRender = Math.max(s.t, i.songTime);
  } else {
    tRender = s.t;
  }
  const beat = beatAtTime(tl, tRender);
  const x = s.status === 'running' ? xAtBeat(tl, beat) : s.status === 'complete' ? xAtBeat(tl, beat) : s.x;
  const y = s.status === 'running' ? s.prevY + (p.y - s.prevY) * alpha : p.y;
  const size = p.mini ? PLAYER_SIZE_MINI : PLAYER_SIZE;
  const bpb = L.song.beatsPerBar;
  const bar = Math.floor(beat / bpb);
  const si = Math.max(0, sectionIndexAtBar(L.song, Math.max(0, bar)));
  const sec = L.song.sections[si];
  const next = L.song.sections[si + 1] ?? null;
  const secStart = sec.startBar * bpb;
  const secEnd = sec.endBar * bpb;
  const speed = speedAtBeat(tl, beat);
  const camera = i.camera.update(L, x, y, speed, i.aspect, i.dt, i.hud);
  const view: ViewState = {
    level: L,
    run: s,
    runSerial: i.runSerial,
    screen: i.screen,
    practice: i.practice,
    t: tRender,
    beat,
    beatPhase: beat - Math.floor(beat),
    bar,
    barPhase: beat / bpb - bar,
    speed,
    player: { x, y, vy: p.vy, size, mode: p.mode, gravity: p.gravity, mini: p.mini, grounded: p.grounded, holding: p.holding, dashing: p.dashLeft > 0, alive },
    camera,
    section: {
      index: si, kind: sec.kind, name: sec.name, energy: sec.energy,
      progress: Math.max(0, Math.min(1, (beat - secStart) / (secEnd - secStart))),
      beatsToNext: next ? secEnd - beat : Infinity, nextKind: next ? next.kind : null,
    },
    energy: i.energy,
    hype: s.hype,
    hypeLevel: hypeLevel(s.hype),
    overdrive: s.overdriveLeft > 0,
    overdriveLeft: s.overdriveLeft,
    combo: s.combo,
    multiplier: s.multiplier,
    score: s.score,
    progress: Math.max(0, Math.min(1, x / L.endX)),
    sinceDeath: i.sinceDeath,
    sinceComplete: i.sinceComplete,
    realTime: i.realTime,
    dt: i.dt,
    settings: i.settings,
    cosmetics: i.cosmetics,
    reducedMotion: i.reducedMotion,
  };
  return { view, alpha };
}
