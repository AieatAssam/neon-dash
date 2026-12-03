/**
 * Level 4: ACID RAIN (144 BPM, ~78 s). HARD.
 *
 *  bars  0- 8  INTRO   runner on a syncopated groove: off-beat jumps are
 *                      flagged by acid markers (the 303 line plays them)
 *  bars  8-16  BUILD   saws, dash rings on the "and", a MINI runner phrase,
 *                      then a judged JET lane under acid lasers
 *  bars 16-28  DROP    speed 1.3x: ZIG lane, then the signature ACID RAIN:
 *                      a MINI ZIG through laser drops that fall on the
 *                      off-beats, then a runner phrase with a high/low fork
 *  bars 28-32  BREAK   speed 1.0x, slow JET, wide gates
 *  bars 32-36  BUILD 2 speed 1.15x, runner with a quarter-beat ring flourish
 *  bars 36-44  DROP 2  speed 1.4x: MINI JET squeeze tunnel, then ZIG under
 *                      the rain again (synthesis)
 *  bars 44-48  OUTRO
 *
 * Shards: 0 (easy) an extra off-beat jump on the intro step; 1 (medium) a
 * low pocket in the slow jet; 2 (devious) the low road under the drop's ledge.
 */
import { LevelBuilder, type Trace } from '../sim/dsl';
import type { Level } from '../sim/level';
import { ACID_RAIN } from '../songs/acid-rain';

type Hold = [beat: number, len: number];

export function buildAcidRain(): Level {
  const L = new LevelBuilder({
    id: 'acid-rain',
    name: 'ACID RAIN',
    song: ACID_RAIN,
    startMode: 'runner',
    difficulty: 4,
    accent: '#b6ff2e',
    grid: 4,
  });
  /** Off-beat cue marker: the acid line plays these. */
  const acid = (b: number) => L.at(b).deco('acid', { y: 3.5 });

  // ---------------- INTRO (0-32): syncopated runner
  L.at(8).jump('spike', { hint: true });
  L.at(10).jump('spike');
  L.at(11).jump('spike');
  L.at(12.5).jump('spike', { hint: true }); acid(12.5);
  L.at(14).jump('spike2');
  L.at(16).jump('saw');
  L.at(17).jump('spike');
  L.at(18.5).jump('spike'); acid(18.5);
  L.at(20).jump('none');
  L.at(20.5).ring('dash', { y: 2.8, hint: true }); acid(20.5);
  L.at(20.75).spike({ count: 4, dx: 1.5 });
  L.at(24).jump('step', { len: 3 }); // 24.5 .. 27.5 at y 1
  L.at(25.5).jump('spike', { y: 1 }); acid(25.5);
  L.at(26.5).cue('press', 'jump', { secret: true }); // shard 0: one more off-beat jump on the step
  L.at(27).shard(0, { y: 4 });
  L.at(28).jump('none');
  L.at(28.5).ring('jump', { y: 2.8 }); acid(28.5);
  L.at(28.65).pit(0.85);
  L.at(30.5).jump('spike'); acid(30.5);

  // ---------------- BUILD (32-64)
  L.at(32).jump('saw');
  L.at(33).jump('spike');
  L.at(34.5).jump('spike2'); acid(34.5);
  L.at(36).jump('none');
  L.at(36.5).ring('dash', { y: 2.8 }); acid(36.5);
  L.at(36.75).spike({ count: 4, dx: 1.5 });
  L.at(38.5).jump('spike'); acid(38.5);
  L.at(39.5).jump('spike'); acid(39.5);
  // MINI runner: short hops over half spikes
  L.at(40).portal({ size: 'mini' });
  for (const b of [41, 42, 43.5, 44.5, 46]) {
    L.at(b).jump('halfspike');
    if (b % 1) acid(b);
  }
  L.at(47).portal({ size: 'normal' });
  // JET lane (48-64): press on the beat, release on the beat
  L.at(48).portal({ mode: 'jet' }).corridor(64, 7);
  const jet1: Hold[] = [[48, 1.5], [50.5, 1], [52, 1], [53.5, 1.5], [56, 1.5], [58.5, 0.5], [59.5, 1.5], [62, 1]];
  for (const [b, len] of jet1) L.at(b).hold(len, 'jet', { optional: false });
  L.at(64).portal({ mode: 'zig' }).speed(1.3).corridor(80, 4);

  // ---------------- DROP (64-112) at 1.3x
  // 64-80 ZIG lane
  const zig1: Hold[] = [
    [64, 0.5], [65, 0.5], [66, 1], // zig, zag, ZIIIG
    [68, 0.5], [69, 0.5], [70, 1],
    [72, 0.5], [73, 0.5], [74, 0.25], [74.5, 0.25], [75, 1], // with a stutter
    [77, 0.5], [78, 0.5], [79, 0.5],
  ];
  for (const [b, len] of zig1) L.at(b).zig(len);
  // 80-96 signature: ACID RAIN, mini zig through falling laser drops
  L.at(80).portal({ size: 'mini' }).corridor(96, 3.5);
  const zig2: Hold[] = [
    [80, 0.5], [81, 0.5], [82, 0.5], [82.75, 0.25], [83.5, 0.25],
    [84, 0.5], [85, 0.5], [86, 1], [87.5, 0.25],
    [88, 0.5], [89, 0.5], [90, 0.5], [90.75, 0.25], [91.5, 0.25],
    [92, 0.5], [93, 0.5], [94, 1], [95.5, 0.25],
  ];
  for (const [b, len] of zig2) L.at(b).zig(len);
  L.at(96).portal({ mode: 'runner' }).portal({ size: 'normal' });
  // 96-112 runner with a fork: a pad to a high ledge, or stay low
  L.at(97).jump('spike2');
  L.at(98.25).pad();
  L.at(98.75).platform(106, { y: 3.8, h: 0.6, style: 'glass' });
  for (const b of [100, 101.5, 103, 104.5]) {
    L.at(b).jump('spike', { y: 4.4 });
    L.at(b + 0.5).spike();
    if (b % 1) acid(b);
  }
  L.at(105.5).shard(2, { y: 0.6 });
  L.at(106).jump('none');
  L.at(108).jump('saw');
  L.at(109).jump('none');
  L.at(109.5).ring('dash', { y: 2.8 }); acid(109.5);
  L.at(109.75).spike({ count: 5, dx: 1.5 });

  // ---------------- BREAK (112-128): slow jet, wide gates
  L.at(112).portal({ mode: 'jet' }).speed(1).corridor(128, 8);
  const jet2: Hold[] = [[113, 1.5], [116, 1], [117.5, 1.5], [120, 1.5], [123, 1], [124.5, 1.5]];
  for (const [b, len] of jet2) L.at(b).hold(len, 'jet', { optional: false });
  L.at(128).portal({ mode: 'runner' }).speed(1.15);

  // ---------------- BUILD 2 (128-144) at 1.15x
  L.at(129).jump('spike');
  L.at(130).jump('spike2');
  L.at(131.5).jump('spike'); acid(131.5);
  L.at(132.5).jump('saw'); acid(132.5);
  L.at(134).jump('step', { len: 2.5 });
  L.at(135.5).jump('spike', { y: 1 }); acid(135.5);
  // quarter-beat flourish: a pad, then three rings on 137, 137.25, 137.5
  L.at(136.75).pad();
  L.at(137.5).ring('jump', { y: 5.7 });
  L.at(137.75).ring('jump', { y: 7.4 });
  L.at(138).ring('jump', { y: 8.9 });
  L.at(140.5).jump('spike'); acid(140.5);
  L.at(141.5).jump('spike'); acid(141.5);
  L.at(142.5).jump('spike2'); acid(142.5);

  // ---------------- DROP 2 (144-176) at 1.4x
  // 144-160 MINI JET squeeze tunnel
  L.at(144).portal({ mode: 'jet' }).speed(1.4).portal({ size: 'mini' }).corridor(160, 7);
  const jet3: Hold[] = [[144, 1], [145.5, 1], [147, 1], [148.5, 1.5], [150.5, 1], [152, 1], [153.5, 1], [155, 1.5], [157, 1]];
  for (const [b, len] of jet3) L.at(b).hold(len, 'jet', { optional: false });
  // 160-176 ZIG under the rain (normal size)
  L.at(160).portal({ mode: 'zig' }).portal({ size: 'normal' }).corridor(176, 3.6);
  const zig3: Hold[] = [
    [160, 0.5], [161, 0.5], [162, 1],
    [164, 0.5], [165, 0.5], [166, 0.25], [166.5, 0.25], [167, 0.5],
    [168, 0.5], [169, 0.5], [170, 1],
    [172, 0.25], [172.5, 0.25], [173, 0.5], [174, 1],
  ];
  for (const [b, len] of zig3) L.at(b).zig(len);
  L.at(176).portal({ mode: 'runner' }).speed(1);

  // ---------------- OUTRO (176-188)
  L.at(178).jump('spike');
  L.at(180).jump('spike');
  L.at(182.5).jump('spike'); acid(182.5);
  // optional style cues: off-beat victory hops on the acid line
  for (const b of [184.5, 185.5, 186.5]) { L.at(b).cue('press', 'jump', { optional: true }); acid(b); }

  // ---- fitted geometry
  // wave 2: beat flourishes (optional style cues)
  for (const b of [22, 176]) L.at(b).flourish();
  const tr = L.trace();
  // jet lanes: lethal floor/ceiling only where the beat line never goes
  L.hazardLane(48.75, 63.5, tr, { ceil: 7, slack: 0.5, clear: 1.7 });
  L.beatLasers(50, 58, tr, { ceil: 7, every: 2, on: 0.5, margin: 2.5 });
  L.gates([51, 56.5, 59.5, 62.5], tr, { ceil: 7, gap: 3.2, slack: 0.15 });
  L.hazardLane(113.5, 127.5, tr, { ceil: 8, slack: 0.5, clear: 2 });
  L.gates([115, 119, 122, 126], tr, { ceil: 8, gap: 4, slack: 0.3 });
  // zig lanes: floor/ceiling spikes away from every turn, rain drops on the off-beats
  // (the quarter-beat stutters are left unarmed: they are a flourish, not a trap)
  for (const [a, b] of [[64.5, 73.5], [75.75, 79.75]]) {
    L.hazardLane(a, b, tr, { ceil: 4, slack: 0.3, clear: 1.1, every: 0.125, sides: 'floor' });
    L.hazardLane(a, b, tr, { ceil: 4, slack: 0.42, clear: 1.1, every: 0.125, sides: 'ceil' });
  }
  rain(L, tr, 80.5, 95.5, 3.5);
  L.hazardLane(80.5, 95.75, tr, { ceil: 3.5, slack: 0.3, clear: 0.85, every: 0.125, scale: 0.7 });
  L.hazardLane(144.5, 159.5, tr, { ceil: 7, slack: 0.36, clear: 1.25, every: 0.125, scale: 0.8 });
  for (const [a, b] of [[160.5, 165.5], [167.75, 171.5], [173.75, 175.75]]) {
    L.hazardLane(a, b, tr, { ceil: 3.6, slack: 0.3, clear: 1.1, every: 0.125, sides: 'floor' });
    L.hazardLane(a, b, tr, { ceil: 3.6, slack: 0.42, clear: 1.1, every: 0.125, sides: 'ceil' });
  }
  for (const [a, b] of [[160.5, 165.5], [168, 171.5], [174, 175.5]]) rain(L, tr, a, b, 3.6);
  // shard 1: a low pocket in the slow jet (dive early)
  L.at(119.5).shard(1, { y: 1.4 });

  return L.build();
}

/** Acid rain: narrow laser drops on every off-beat, on the side of the lane the path is not on. */
function rain(L: LevelBuilder, tr: Trace, from: number, to: number, ceil: number): void {
  L.beatLasers(from, to, tr, { ceil, every: 1, on: 0.25, margin: 0.9, reach: 0.6 });
}
