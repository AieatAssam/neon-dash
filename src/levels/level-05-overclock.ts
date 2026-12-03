/**
 * Level 5: OVERCLOCK (156 BPM, ~85 s). INSANE. All five modes.
 *
 *  bars  0- 8  INTRO    runner, dense syncopated groove from the first bar
 *  bars  8-12  BUILD    speed 1.1x FLIP lane, tight
 *  bars 12-16  BUILD    HOP over the void, triplets of hops
 *  bars 16-20  DROP     speed 1.3x ZIG, low ceiling
 *  bars 20-24  DROP     MINI JET threading gates
 *  bars 24-28  DROP     RUNNER dual threat: beat lasers AND spikes
 *  bars 28-32  BREAK    speed 1.0x, FLIP under slow lasers: slower, but syncopated
 *  bars 32-36  BUILD 2  speed 1.15x HOP, rising
 *  bars 36-40  FAKE-OUT the build cuts away: an easy runner bar or two,
 *                       then the SILENCE bar (156-160): nothing at all
 *  bars 40-44  DROP 2   speed 1.4x ZIG tightrope: a floating zigzag lane
 *  bars 44-48  DROP 2   JET, then
 *  bars 48-52  FINAL GAUNTLET runner at 1.4x: pads, rings, dash, gravity
 *  bars 52-56  OUTRO    (ends on optional style hops for the S+ hunters)
 *
 * Shards: 0 (easy) an extra jump in the intro; 1 (medium) a high pocket
 * in the first hop section; 2 (devious) a second ring above the gauntlet's
 * pad, way up, landing just in time for the dash.
 */
import { LevelBuilder } from '../sim/dsl';
import type { Level } from '../sim/level';
import { OVERCLOCK } from '../songs/overclock';

type Hold = [beat: number, len: number];

export function buildOverclock(): Level {
  const L = new LevelBuilder({
    id: 'overclock',
    name: 'OVERCLOCK',
    song: OVERCLOCK,
    startMode: 'runner',
    difficulty: 5,
    accent: '#ff3b3b',
    grid: 4,
  });

  // ---------------- INTRO (0-32)
  L.at(8).jump('spike', { hint: true });
  L.at(9).jump('spike');
  L.at(10).jump('spike2');
  L.at(11.5).jump('spike');
  L.at(12.5).jump('spike');
  L.at(14).jump('saw');
  L.at(15).jump('spike');
  L.at(16).jump('step', { len: 3 }); // 16.5 .. 19.5 at y 1
  L.at(17).jump('spike', { y: 1 });
  L.at(18).cue('press', 'jump', { secret: true }); // shard 0: one more jump on the step
  L.at(18.5).shard(0, { y: 4.1 });
  L.at(20).jump('none');
  L.at(20.5).ring('jump', { y: 2.8 });
  L.at(20.65).pit(0.85);
  L.at(22).jump('spike2');
  L.at(23).jump('spike');
  L.at(24).jump('none');
  L.at(24.5).ring('dash', { y: 2.8 });
  L.at(24.75).spike({ count: 4, dx: 1.5 });
  L.at(26.5).jump('spike');
  L.at(27.5).jump('spike');
  L.at(28.5).jump('saw');
  L.at(29.5).jump('spike2');
  L.at(30.5).jump('spike');

  // ---------------- BUILD (32-64)
  // 32-48 FLIP lane at 1.1x
  L.at(32).portal({ mode: 'flip' }).speed(1.1).corridor(48, 6);
  const flips = [33, 34, 35, 36.5, 37.5, 39, 40, 41, 42.5, 43.5, 45, 46.5];
  for (const b of flips) L.at(b).flip();
  // 48-64 HOP over the void, lub-dub and lub-dub-dub
  L.at(48).portal({ mode: 'hop' }).corridor(64, 9);
  const hops: Array<[number, number]> = [[49, 2], [51, 2], [53, 3], [56, 2], [58, 3], [61, 2]];
  for (const [b, n] of hops) for (let i = 0; i < n; i++) L.at(b + i * 0.5).hop();
  L.at(49).pit(13.6, { inset: 0.3 });
  L.at(54.5).cue('press', 'hop', { secret: true }); // shard 1: a fourth hop
  L.at(55).shard(1, { y: 7.4 });

  // ---------------- DROP (64-112)
  // 64-80 ZIG at 1.3x, low ceiling
  L.at(64).portal({ mode: 'zig' }).speed(1.3).corridor(80, 4);
  const zig1: Hold[] = [
    [64, 0.5], [65, 0.5], [66, 1],
    [68, 0.5], [68.75, 0.25], [69.5, 0.5], [70.5, 1],
    [72.5, 0.5], [73.5, 0.5], [74.5, 0.5], [75.5, 0.5],
    [76.5, 0.25], [77, 0.5], [78, 1],
  ];
  for (const [b, len] of zig1) L.at(b).zig(len);
  // 80-96 MINI JET through gates
  L.at(80).portal({ mode: 'jet' }).portal({ size: 'mini' }).corridor(96, 7);
  // the WIRE: a dotted-quarter pulse (3 against 4), never touching the floor
  const jet1: Hold[] = [];
  for (let b = 80; b < 95; b += 1.5) jet1.push([b, 1]);
  for (const [b, len] of jet1) L.at(b).hold(len, 'jet', { optional: false });
  // 96-112 RUNNER, dual threat: spikes on the ground, lasers in the air
  L.at(96).portal({ mode: 'runner' }).portal({ size: 'normal' });
  const dual = [97, 98, 99.5, 100.5, 102, 103, 104.5, 105.5, 107, 108, 109.5, 110.5];
  for (const b of dual) L.at(b).jump(b === 102 || b === 108 ? 'spike2' : 'spike');

  // ---------------- BREAK (112-128): slow flip under lasers, but off-beat flips keep you working
  L.at(112).portal({ mode: 'flip' }).speed(1).corridor(128, 6);
  const flips2 = [113, 114.5, 115.5, 117, 118, 119.5, 121, 122.5, 123.5, 125, 126, 127];
  for (const b of flips2) L.at(b).flip();

  // ---------------- BUILD 2 (128-144): hop, rising, 1.15x
  L.at(128).portal({ mode: 'hop' }).speed(1.15).corridor(144, 9);
  // rising: the groups crowd together (lub-dub-dub, then pairs that start on the off-beat)
  const hops2: Array<[number, number]> = [[129, 2], [131, 3], [133.5, 2], [135.5, 2], [137.5, 3], [140, 2]];
  for (const [b, n] of hops2) for (let i = 0; i < n; i++) L.at(b + i * 0.5).hop();
  L.at(129).pit(13.6, { inset: 0.3 });

  // ---------------- FAKE-OUT (144-160): it all falls away
  L.at(144).portal({ mode: 'runner' }).speed(1);
  L.at(146).jump('spike');
  L.at(150).jump('spike');
  L.at(152).jump('spike');
  L.at(153).jump('spike');
  // 156-160: the SILENCE bar. Nothing. The drop lands on 160.
  L.at(156).deco('silence', { y: 3 });

  // ---------------- DROP 2 (160-208)
  // 160-176 ZIG at 1.4x: the TIGHTROPE. The lane floats mid-air, no floor or
  // ceiling to lean on: keep your zig-zag even or drift into the walls. The
  // walls sit 4 tiles apart, so hold LENGTH matters (a release survives about
  // +70 ms late) while the phrase as a whole may drift (presses are wide).
  L.at(160).portal({ mode: 'zig' }).speed(1.4).corridor(176, 9);
  const zig2: Hold[] = [[160, 0.75]];
  for (const b of [161, 162, 163, 164, 165, 166]) zig2.push([b, 0.5]);
  zig2.push([167, 0.25], [167.5, 0.5], [168.25, 0.25], [169, 0.5]); // the wobble
  for (const b of [170, 171, 172, 173]) zig2.push([b, 0.5]);
  zig2.push([173.75, 0.25], [174.5, 0.5]);
  for (const [b, len] of zig2) L.at(b).zig(len);
  // 176-192 JET at 1.4x (normal size)
  L.at(176).portal({ mode: 'jet' }).portal({ size: 'normal' }).corridor(192, 7);
  const jet2: Hold[] = [[176, 1.5], [178.5, 1], [180, 1], [181.5, 1.5], [184, 1.5], [186.5, 1], [188, 1], [189.5, 1]];
  for (const [b, len] of jet2) L.at(b).hold(len, 'jet', { optional: false });
  // 192-208 FINAL GAUNTLET: runner at 1.4x
  L.at(192).portal({ mode: 'runner' });
  L.at(193).jump('spike2');
  L.at(194).jump('spike3');
  L.at(195.25).pad();
  L.at(196).ring('jump', { y: 5.7 });
  L.at(196.1).pit(1.2);
  L.at(196.5).ring('jump', { y: 8, secret: true }); // shard 2: a second ring, way up
  L.at(197).shard(2, { y: 10.3 });
  L.at(198).jump('none');
  L.at(198.5).ring('dash', { y: 2.8 });
  L.at(198.75).spike({ count: 6, dx: 2 });
  L.at(200).portal({ gravity: 'reverse' }).corridor(208, 6);
  L.at(201).jump('spike2', { ceil: 6 });
  L.at(202).jump('spike', { ceil: 6 });
  L.at(203).jump('spike2', { ceil: 6 });
  L.at(204).portal({ gravity: 'normal' });
  L.at(205).jump('spike2');
  L.at(206).jump('spike3');
  L.at(207).jump('spike2');
  L.at(208).portal({ mode: 'runner' }).speed(1);

  // ---------------- OUTRO (208-220)
  L.at(210).jump('spike');
  L.at(212).jump('spike');
  L.at(214).jump('spike');
  // optional style cues: a last syncopated flourish over nothing
  for (const b of [215.5, 216.5, 217]) L.at(b).cue('press', 'jump', { optional: true });

  // ---- fitted geometry
  slabs(L, hops, 49, 62.6);
  slabs(L, hops2, 129, 142.6);
  // wave 2: a beat flourish in the fake-out, right before the silence
  L.at(148).flourish();
  const tr = L.trace();
  // flip lanes: armed close to every flip
  L.hazardLane(32.8125, 47.75, tr, { ceil: 6, slack: 0.25, clear: 1.2, every: 0.125 });
  L.hazardLane(112.75, 127.75, tr, { ceil: 6, slack: 0.27, clear: 1.2, every: 0.125 });
  L.beatLasers(114, 127, tr, { ceil: 6, every: 2, on: 0.5, margin: 1.4, reach: 2 });
  // hop: lasers on the pulse
  L.beatLasers(50, 62, tr, { ceil: 9, every: 2, on: 0.5, margin: 2 });
  L.beatLasers(130, 142, tr, { ceil: 9, every: 2, on: 0.5, margin: 2 });
  // zig lanes
  for (const [a, b] of [[64.5, 67.75], [70, 76], [77.75, 79.75]]) {
    L.hazardLane(a, b, tr, { ceil: 4, slack: 0.3, clear: 1.1, every: 0.125, sides: 'floor' });
    L.hazardLane(a, b, tr, { ceil: 4, slack: 0.42, clear: 1.1, every: 0.125, sides: 'ceil' });
  }
  L.tunnel(160.5, 175.5, tr, { gap: 4.2, ceil: 9, every: 0.25 });
  // jet lanes
  L.hazardLane(80.5, 95.5, tr, { ceil: 7, slack: 0.38, clear: 1.3, every: 0.125, scale: 0.8 });
  L.hazardLane(176.5, 191.5, tr, { ceil: 7, slack: 0.42, clear: 1.4, every: 0.125, scale: 0.8 });
  L.gates([179, 182, 187, 190], tr, { ceil: 7, gap: 3.8, slack: 0.22 });
  // dual threat: lasers fire just above every jump apex on the off-beats
  L.beatLasers(97, 111, tr, { ceil: 9, every: 1, on: 0.25, margin: 1.3, reach: 1.2 });

  return L.build();
}

/** Floating slabs under each hop group's landing, over the void from `from` to `to`. */
function slabs(L: LevelBuilder, groups: Array<[number, number]>, from: number, to: number): void {
  L.at(from - 1).platform(from + 0.2, { y: -0.6, h: 0.6 });
  for (let i = 0; i < groups.length; i++) {
    const [b, n] = groups[i];
    const next = groups[i + 1]?.[0] ?? to + 1;
    const land = b + (n - 1) * 0.5 + 1.1;
    L.at(land - 0.1).platform(next + 0.15, { y: -0.6, h: 0.6 });
  }
}
