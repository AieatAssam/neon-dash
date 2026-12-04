/**
 * Level 2: CHROME HEARTBEAT (128 BPM, ~88 s). NORMAL.
 *
 *  bars  0- 8  INTRO   runner; first beat lasers fire overhead (harmless)
 *  bars  8-16  VERSE   rings, a bobbing platform, first gravity portal
 *                      (run on the ceiling), lasers you jump on the beat
 *  bars 16-20  BUILD   first FLIP lane: two safe flips, then armed
 *  bars 20-32  DROP    speed 1.15x. Signature HEARTBEAT MONITOR: HOP over
 *                      the void in a lub-dub rhythm (hop, hop, land) on
 *                      bobbing slabs while lasers trace the pulse; then a
 *                      runner phrase with gravity flips, then a flip lane
 *  bars 32-36  BREAK   speed 1.0x, calm runner: pads and moving platforms
 *  bars 36-44  DROP 2  speed 1.25x. Synthesis: high road / low road
 *                      (the high road has extra rings), flip, hop finale
 *  bars 44-48  OUTRO
 *
 * Shards: 0 (easy) an extra jump on a step; 1 (medium) a third hop in the
 * heartbeat section, above the lasers; 2 (devious) the low road of drop 2,
 * under the high road's ledge, between floor spikes.
 */
import { LevelBuilder } from '../sim/dsl';
import type { Level } from '../sim/level';
import { CHROME_HEARTBEAT } from '../songs/chrome-heartbeat';

export function buildChromeHeartbeat(): Level {
  const L = new LevelBuilder({
    id: 'chrome-heartbeat',
    name: 'CHROME HEARTBEAT',
    song: CHROME_HEARTBEAT,
    startMode: 'runner',
    difficulty: 2,
    accent: '#3df2ff',
  });

  // ---------------- INTRO (0-32)
  L.at(8).jump('spike', { hint: true });
  L.at(10).jump('spike');
  L.at(12).jump('spike');
  L.at(13).jump('spike');
  L.at(16).jump('step', { len: 3 }); // 16.5 .. 19.5 at y 1
  L.at(17).cue('press', 'jump', { secret: true }); // shard 0: an extra jump on the step
  L.at(17.5).shard(0, { y: 4.1 });
  L.at(18).jump('spike', { y: 1 });
  L.at(20).jump('spike');
  L.at(21).jump('spike');
  L.at(22).jump('spike');
  L.at(24).jump('none');
  L.at(24.5).ring('jump', { y: 2.8, hint: true });
  L.at(26).jump('pit');
  L.at(28).jump('spike');
  L.at(30).jump('saw');

  // ---------------- VERSE (32-64)
  // call: three beats, response: a ring over a pit
  L.at(32).jump('spike');
  L.at(33).jump('spike');
  L.at(34).jump('none');
  L.at(34.5).ring('jump', { y: 2.8 }); // over safe floor: the on-beat jump alone must never drop you in a pit
  L.at(36).jump('spike');
  L.at(37).jump('spike2');
  L.at(38).jump('none');
  // a bobbing platform over a pit (the bob follows the half-bar)
  L.at(38.5).platform(40.5, { y: 0, h: 1.2, move: { amp: 0.4, periodBeats: 2, phaseBeats: 0.5, shape: 'smooth' } });
  L.at(38.45).pit(2.1);
  L.at(40).jump('spike', { y: 1.2 });
  L.at(42).jump('spike2');
  // first gravity portal: a pad flips you onto the ceiling, run upside down
  L.at(44).corridor(56, 6);
  L.at(45.25).pad({ kind: 'flip' });
  L.at(47).jump('spike', { ceil: 6 });
  L.at(48).jump('spike', { ceil: 6 });
  L.at(50).jump('spike2', { ceil: 6 });
  L.at(51).jump('spike', { ceil: 6 });
  L.at(52).portal({ gravity: 'normal' });
  L.at(54).jump('spike'); // first press after the gravity flip: a single spike
  // floor lasers that fire on 2 and 4: jump them on the beat
  L.at(56).jump('none');
  L.at(56).pulse(57, { y: 0, h: 0.7, w: 1, dx: 1.6, every: 2, on: 0.25, phase: 56.5, warn: 1.5 });
  L.at(58).jump('none');
  L.at(58).pulse(59, { y: 0, h: 0.7, w: 1, dx: 1.6, every: 2, on: 0.25, phase: 58.5, warn: 1.5 });
  L.at(60).jump('spike');
  L.at(61).jump('spike');
  L.at(62).jump('spike2');

  // ---------------- BUILD (64-80): FLIP
  L.at(64).portal({ mode: 'flip' }).corridor(80, 6);
  const flips = [65, 67, 69, 70, 72, 73, 74, 76, 77, 78];
  for (const b of flips) L.at(b).flip(b === 65 ? { hint: true } : {});
  L.at(80).portal({ mode: 'runner' });

  // ---------------- DROP (80-128) at 1.15x
  // 80-96 signature: HEARTBEAT MONITOR. Hop mode over the void, lub-dub.
  L.at(80).portal({ mode: 'hop' }).speed(1.15).corridor(96, 9);
  const lubs = [81, 83, 85, 87, 89, 91, 93];
  for (const b of lubs) {
    L.at(b).hop();
    L.at(b + 0.5).hop();
  }
  L.at(81).pit(14.6, { inset: 0.3 });
  // shard 1: a third hop on the last pulse reaches it above the lasers
  L.at(94).cue('press', 'hop', { secret: true });
  L.at(94.4).shard(1, { y: 5.4 });
  L.at(96).portal({ mode: 'runner' }).corridor(112, 6);
  // 96-112 runner with gravity flips (pads and portals)
  L.at(97).jump('spike');
  L.at(98).jump('spike');
  L.at(99.25).pad({ kind: 'flip' });
  L.at(101).jump('spike', { ceil: 6 });
  L.at(102).jump('spike2', { ceil: 6 });
  L.at(103).jump('spike', { ceil: 6 });
  L.at(104).portal({ gravity: 'normal' });
  L.at(105).jump('spike');
  L.at(106).jump('none');
  L.at(106.5).ring('flip', { y: 2.8 }); // a flip ring: up to the ceiling mid-jump
  L.at(108).jump('spike', { ceil: 6 });
  L.at(109).jump('spike', { ceil: 6 });
  L.at(110).jump('none', { ceil: 6 });
  L.at(110.5).ring('flip', { y: 3.2 }); // and back down
  // 112-128 flip lane with beat lasers
  L.at(112).portal({ mode: 'flip' }).corridor(128, 6);
  const flips2 = [113, 114, 116, 117, 118, 120, 121, 122, 124, 126];
  for (const b of flips2) L.at(b).flip();

  // ---------------- BREAK (128-144): calm runner, pads and platforms
  L.at(128).portal({ mode: 'runner' }).speed(1);
  L.at(129.25).pad();
  L.at(130).spike({ count: 3 });
  L.at(132).jump('none');
  L.at(132.5).platform(135.5, { y: 0, h: 1, move: { amp: 0.6, periodBeats: 4, phaseBeats: 132.5, shape: 'smooth' } });
  L.at(132.45).pit(3.1);
  L.at(134).jump('spike', { y: 1.6 });
  L.at(137.25).pad();
  L.at(138).spike({ count: 3 });
  L.at(140).jump('spike');
  L.at(142).jump('spike');

  // ---------------- DROP 2 (144-176) at 1.25x
  L.at(144).speed(1.25);
  // fork: a pad launches you to the high road (a glass ledge, top 4.4).
  // Jumping over the pad keeps you on the low road (and finds shard 2).
  L.at(144.25).pad();
  L.at(144.75).platform(152, { y: 3.8, h: 0.6, style: 'glass' });
  for (const b of [146, 148, 150]) {
    L.at(b).jump('spike', { y: 4.4 }); // high road spikes
    L.at(b + 0.5).spike(); // low road spikes on the same beats
    // high-accuracy line: an optional ring at every apex on the high road
    L.at(b + 0.5).ring('jump', { y: 7.2, secret: true });
  }
  L.at(151.5).shard(2, { y: 0.6 });
  L.at(152).jump('none');
  L.at(154).jump('spike');
  L.at(155).jump('spike2');
  // 156-160: gravity portal stretch
  L.at(156).portal({ gravity: 'reverse' }).corridor(176, 6);
  L.at(157).jump('spike', { ceil: 6 });
  L.at(158).jump('spike2', { ceil: 6 });
  L.at(159).jump('spike', { ceil: 6 });
  // 160-176: the heartbeat returns, faster, with a skipped beat (lub-dub-dub)
  L.at(160).portal({ gravity: 'normal' }).portal({ mode: 'hop' }).corridor(176, 9);
  const lubs2 = [161, 163, 165, 167, 170, 172, 175];
  for (const b of lubs2) {
    L.at(b).hop();
    L.at(b + 0.5).hop();
    if (b === 167 || b === 172) L.at(b + 1).hop(); // the extra beat, then a skipped one
  }
  L.at(161).pit(14.6, { inset: 0.3 });
  L.at(176).portal({ mode: 'runner' });

  // ---------------- OUTRO (176-188)
  L.at(178).jump('spike');
  L.at(181).jump('spike');
  // optional style cues: on-beat victory hops (nothing to clear; they only count toward accuracy)
  for (const b of [183, 184, 185]) L.at(b).cue('press', 'jump', { optional: true });

  // heartbeat: slabs under every landing
  slabs(L, lubs, 0.9);
  slabs(L, lubs2, 0.9);

  // ---- fitted geometry around the traced on-beat path
  // wave 2: beat flourishes (optional style cues)
  for (const b of [44, 136]) L.at(b).flourish();
  const tr = L.trace();
  // intro: lasers fire overhead on every other beat (look, don't touch)
  L.beatLasers(4, 31, tr, { ceil: 9, every: 2, on: 0.5, margin: 2.5 });
  // flip lanes
  L.hazardLane(64.75, 79.5, tr, { ceil: 6, slack: 0.3, clear: 1.2 });
  L.hazardLane(112.8125, 127.5, tr, { ceil: 6, slack: 0.26, clear: 1.2, every: 0.125 });
  L.beatLasers(114, 127, tr, { ceil: 6, every: 2, on: 0.5, margin: 1.4, reach: 2 });
  // lasers trace the pulse
  L.beatLasers(82, 95, tr, { ceil: 9, every: 2, on: 0.5, margin: 1.6 });
  L.beatLasers(162, 175, tr, { ceil: 9, every: 2, on: 0.5, margin: 2 });

  return L.build();
}

/** Floating slabs under the landing of each lub-dub hop pair (from lub + 1.45 to the next lub + 0.15). */
function slabs(L: LevelBuilder, lubs: number[], bob: number): void {
  for (let i = 0; i < lubs.length; i++) {
    const b = lubs[i];
    const next = lubs[i + 1] ?? b + 2;
    L.at(b + 1.45).platform(next + 0.15, { y: -0.6, h: 0.6, move: bob ? { amp: 0.15 * bob, periodBeats: 2, phaseBeats: b, shape: 'bounce' } : undefined });
  }
  // a slab under the very first take-off
  L.at(lubs[0] - 1).platform(lubs[0] + 0.2, { y: -0.6, h: 0.6 });
}
