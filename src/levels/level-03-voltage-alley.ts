/**
 * Level 3: VOLTAGE ALLEY (136 BPM, ~72 s). HARD.
 *
 *  bars  0- 8  INTRO   runner, teaches jump / step / pad / ring by doing
 *  bars  8-12  BUILD   denser runner, first pad+ring combo, staircase
 *  bars 12-16  BUILD   JET section (tunnel fitted to an on-beat hold path)
 *  bars 16-20  DROP    speed 1.3x, runner with rings, dash ring
 *  bars 20-24  DROP    FLIP lane
 *  bars 24-28  DROP    runner: moving platforms, upside-down running
 *  bars 28-32  BREAK   speed 1.0x, calm JET with beat lasers
 *  bars 32-36  DROP 2  speed 1.4x, ZIG tunnel
 *  bars 36-40  DROP 2  runner finale
 *  bars 40-41  OUTRO
 */
import { LevelBuilder } from '../sim/dsl';
import type { Level } from '../sim/level';
import { VOLTAGE_ALLEY } from '../songs/voltage-alley';

export function buildVoltageAlley(): Level {
  const L = new LevelBuilder({
    id: 'voltage-alley',
    name: 'VOLTAGE ALLEY',
    song: VOLTAGE_ALLEY,
    startMode: 'runner',
    difficulty: 3,
    accent: '#ff2bd6',
  });

  // ---------------- INTRO (beats 0-32): one idea at a time, all on the beat
  L.at(8).jump('spike', { hint: true });
  L.at(12).jump('spike', { hint: true });
  L.at(16).jump('spike');
  L.at(18).jump('spike');
  L.at(20).jump('spike');
  L.at(22).jump('spike');
  L.at(24).jump('step', { len: 3 }); // up onto a 1-high step (24.5 .. 27.5)
  L.at(25).cue('press', 'jump', { secret: true }); // secret: an extra on-beat hop reaches shard 0
  L.at(25.5).shard(0, { y: 4.1 });
  L.at(26).jump('spike', { y: 1 });
  L.at(28).pad(); // pads need no input: launch over a spike row
  L.at(28.75).spike({ count: 3 });
  L.at(30).jump('spike');

  // ---------------- BUILD part 1 (32-48)
  L.at(32).jump('spike');
  L.at(33).jump('spike');
  L.at(34).jump('spike');
  L.at(35).jump('spike');
  L.at(36).jump('saw');
  // pad -> ring: the pad sits at the edge of a pit far too wide to jump, so the
  // ring is plainly the way across (a jumpable-looking pit under a pad read as
  // "jump it" and killed)
  L.at(37.25).pad(); // pad apex lands exactly on beat 38
  L.at(38).ring('jump', { y: 5.65, hint: true });
  L.at(37.45).pit(1.6);
  L.at(40).jump('spike');
  L.at(41).jump('spike');
  L.at(42).jump('spike');
  L.at(43).jump('spike');
  // staircase into the jet portal
  L.at(44).jump('step', { len: 2.5 }); // y 1 from 44.5 to 47
  L.at(45).jump('spike', { y: 1 });
  L.at(46).jump('step', { y: 1, h: 1, len: 1.5 }); // second stair (top 2) from 46.5 to 48

  // ---------------- BUILD part 2: JET (48-64)
  L.at(48).portal({ mode: 'jet' }).corridor(64, 7);
  // judged jet: press on the beat to climb, release on the beat to dive
  const jetHolds: Array<[number, number]> = [
    [48, 1.5], [50.5, 1], // A: long climb, short answer
    [52, 1], [53.5, 1.5], // B: climb, dive, long climb
    [56, 1.5], [58.5, 1], // A
    [60, 1], [61.5, 1.5], // B
  ];
  for (const [b, len] of jetHolds) L.at(b).hold(len, 'jet', { optional: false });
  L.at(64).portal({ mode: 'runner' }).speed(1.3);

  // ---------------- DROP part 1 (64-80) at 1.3x
  L.at(65).jump('spike2');
  L.at(66).jump('gap', { len: 0.7 });
  L.at(67).jump('spike2');
  L.at(68).jump('step', { len: 2.5 }); // 68.5 .. 71 at y 1
  L.at(70).jump('spike', { y: 1 });
  L.at(72).jump('none');
  L.at(72.5).ring('jump', { y: 2.8 }); // over safe floor: an on-beat jump without the ring tap must not die
  L.at(74).jump('gap', { len: 0.7 });
  L.at(75).jump('spike2');
  L.at(76).jump('spike2');
  L.at(77).jump('spike');
  L.at(78).jump('none');
  L.at(78.5).ring('dash', { y: 2.8, hint: true });
  L.at(78.75).spike({ count: 5, dx: 1.5 });

  // ---------------- DROP part 2: FLIP (80-96)
  L.at(80).portal({ mode: 'flip' }).corridor(96, 6);
  // syncopated: three on the beat, three on the off-beat, and so on (no rest)
  for (const b of [81, 82, 83.5, 84.5, 85.5, 87, 88, 89, 90.5, 91.5, 93, 94]) L.at(b).flip();
  L.at(96).portal({ mode: 'runner' });

  // ---------------- DROP part 3 (96-112): moving platforms, upside down
  L.at(97).jump('spike2');
  L.at(98).jump('none');
  // a bobbing platform over a pit: ride it, leave it on the beat
  L.at(98.5).platform(100.5, { y: 0, h: 1.2, move: { amp: 0.5, periodBeats: 2, phaseBeats: 0.5, shape: 'smooth' } });
  L.at(98.4).pit(2.2);
  L.at(100).jump('spike', { y: 1.2 });
  L.at(101).jump('spike');
  L.at(102).jump('gap', { len: 0.7 });
  L.at(103).jump('spike');
  L.at(104).portal({ gravity: 'reverse' }).corridor(112, 7);
  L.at(105).jump('spike', { ceil: 7 });
  L.at(106).jump('spike', { ceil: 7 });
  L.at(107).jump('spike2', { ceil: 7 });
  L.at(108).portal({ gravity: 'normal' });
  L.at(109).jump('spike');
  L.at(110).jump('gap', { len: 0.7 });
  L.at(111).jump('spike');

  // ---------------- BREAK (112-128): calm jet, beat lasers
  L.at(112).portal({ mode: 'jet' }).speed(1).corridor(128, 8);
  const breakHolds: Array<[number, number]> = [[113, 1.5], [115.5, 1], [117, 1.5], [119.5, 1], [121, 1.5], [123.5, 1], [125, 1.5]];
  for (const [b, len] of breakHolds) L.at(b).hold(len, 'jet', { optional: false });

  // ---------------- DROP 2 (128-160) at 1.4x: ZIG tunnel, then runner finale
  L.at(128).portal({ mode: 'zig' }).speed(1.4).corridor(144, 9);
  // zig-zag: long-short bars and an even eighth-note bar, every press on the half-beat grid
  const zigs: Array<[number, number]> = [
    [128, 0.5], [129, 1], [130.5, 0.5],
    [132, 0.5], [133, 0.5], [134, 0.5], [135, 0.5],
    [136, 0.5], [137, 1], [138.5, 0.5],
    [140, 0.5], [141, 0.5], [142, 1],
  ];
  for (const [b, len] of zigs) L.at(b).zig(len);
  L.at(144).portal({ mode: 'runner' });
  L.at(145).jump('spike2');
  L.at(146).jump('spike2');
  L.at(147).jump('saw');
  L.at(148.25).pad();
  L.at(149).ring('jump', { y: 5.65 });
  L.at(148.45).pit(1.55); // plainly unjumpable: the pad + ring is the way across
  L.at(151).jump('gap', { len: 0.7 });
  L.at(152).jump('spike3');
  L.at(153).jump('spike2');
  L.at(154).jump('spike');
  L.at(155).jump('spike2');
  L.at(156).jump('none');
  L.at(156.5).ring('dash', { y: 2.8 });
  L.at(156.75).spike({ count: 5, dx: 1.5 });
  L.at(158).jump('gap', { len: 0.7 });
  L.at(159).jump('spike');
  L.at(160).jump('spike');
  // optional style cues: on-beat victory hops in the outro
  for (const b of [161, 162]) L.at(b).cue('press', 'jump', { optional: true });

  // ---- fitted geometry: tunnels around the traced on-beat paths
  // wave 2: beat flourishes (optional style cues) and dark beat blocks to run through
  for (const b of [14, 28]) L.at(b).flourish();
  L.at(10.25).beatBlock(10.75, { ab: 'B', role: 'hazard', h: 1.2 });
  const tr1 = L.trace();
  L.hazardLane(48.75, 63.5, tr1, { ceil: 7, slack: 0.5, clear: 1.6 });
  //L.gates([53.75, 61.75], tr1, { ceil: 7, gap: 3.6, slack: 0.25 });
  L.hazardLane(80.5, 95.75, tr1, { ceil: 6, slack: 0.27, clear: 1.2, every: 0.125 });
  L.beatLasers(114, 127, tr1, { ceil: 8, every: 1, on: 0.5, margin: 2.2 });
  L.tunnel(128.5, 143.5, tr1, { gap: 2.6, ceil: 9, every: 0.5 });
  L.hazardLane(128.5, 143.5, tr1, { ceil: 9, slack: 0.3, clear: 1.2, sides: 'floor', scale: 0.65 });
  void tr1;

  // shard 1: mid-air above the floor dip of the jet lane (an extra tap)
  L.at(50.5).shard(1, { y: 3.4 });
  // shard 2: low in the zig tunnel at a turn
  L.at(139.5).shard(2, { y: 1 });

  return L.build();
}
