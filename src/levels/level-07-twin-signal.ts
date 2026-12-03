/**
 * Level 7: TWIN SIGNAL (140 BPM, ~87 s). HARDER. Twin mode and boost rails.
 *
 *  bars  0- 8  INTRO    runner. The first rail sits over solid floor (a tap
 *                       just drops you back to the ground); the second spans a
 *                       pit: hold to grind, release on the beat to launch.
 *  bars  8-16  SIGNAL   TWIN: a mirrored runner on the ceiling jumps with you.
 *                       Floor spikes first (yours), then ceiling spikes (the
 *                       twin's), then both at once.
 *  bars 16-20  BUILD    1.2x rail chain: short grinds with jumps between.
 *  bars 20-32  DROP     1.25x twin, syncopated (a hit every 1.25 beats, so
 *                       every other one falls between the eighths), rails,
 *                       twin again.
 *  bars 32-36  BREAK    1.0x, slower but no rest: two short grinds.
 *  bars 36-40  BUILD 2  twin, rising, syncopated.
 *  bars 40-48  DROP 2   1.3x twin, then the rail gauntlet. From bar 20 to
 *                       the end of DROP 2 there is no rest of two beats.
 *  bars 48-52  OUTRO
 *
 * Shards: 0 (easy) an extra jump after the first rail; 1 (medium) a jump on
 * a rest in the first twin phrase; 2 (devious) a ring at the apex of a rail
 * launch.
 */
import { LevelBuilder } from '../sim/dsl';
import type { Level } from '../sim/level';
import { TWIN_SIGNAL } from '../songs/twin-signal';

/** Twin hazards: f = floor spike (player), c = ceiling spike (twin), b = both, f2/c2/b2 doubles. */
type TwinHit = 'f' | 'c' | 'b' | 'f2' | 'c2' | 'b2' | 'f3' | 'c3' | 'b3' | 'n';

function twin(L: LevelBuilder, ceil: number, hits: Array<[beat: number, hit: TwinHit]>): void {
  for (const [b, h] of hits) {
    const n = h.endsWith('3') ? 3 : h.endsWith('2') ? 2 : 1;
    const k = h[0];
    L.at(b).jump('none');
    if (k === 'f' || k === 'b') L.at(b + 0.5).spike({ count: n });
    if (k === 'c' || k === 'b') L.at(b + 0.5).spike({ y: ceil, dir: -1, count: n });
  }
}

/** A grind: press on `b` to jump onto a rail over a pit, release `len` beats later to launch. */
function grind(L: LevelBuilder, b: number, len: number, o: { pit?: boolean; y?: number; tight?: boolean } = {}): void {
  // tight rails end just after the release beat: hold too long and you ride off into the pit
  L.at(b + 0.5).rail(b + len + (o.tight ? 0.2 : 0.5), { y: o.y ?? 1.2 });
  if (o.pit !== false) L.at(b + 1).pit(len - 0.5 + (o.tight ? 0.7 : 0));
  L.at(b).grind(len);
}

export function buildTwinSignal(): Level {
  const L = new LevelBuilder({
    id: 'twin-signal',
    name: 'TWIN SIGNAL',
    song: TWIN_SIGNAL,
    startMode: 'runner',
    difficulty: 4,
    accent: '#2affd5',
    grid: 4,
  });
  const C = 7;

  // ---------------- INTRO (0-32)
  L.at(8).jump('spike', { hint: true });
  L.at(10).jump('spike');
  L.at(12).jump('spike2');
  L.at(14).flourish();
  L.at(16).jump('spike');
  L.at(17).jump('spike');
  L.at(18).jump('spike2');
  // the first rail: over solid floor. Hold to grind, release on 24 to launch.
  grind(L, 20, 4, { pit: false });
  L.at(26).jump('spike');
  L.at(27).cue('press', 'jump', { secret: true }); // shard 0
  L.at(27.5).shard(0, { y: 3.2 });
  // the second: over a pit, the launch clears the spikes beyond
  grind(L, 28, 3);
  L.at(31.6).spike({ count: 2 });

  // ---------------- SIGNAL (32-64): TWIN
  L.at(32).portal({ twin: true }).corridor(64, C);
  twin(L, C, [
    [33, 'f'], [34, 'f'], [35.5, 'f'],               // your spikes: the twin just mirrors
    [37, 'c'], [38, 'c'], [39.5, 'c2'],              // the twin's spikes: jump for it
    [41, 'b'], [42.5, 'b'], [43.5, 'f2'], [44.5, 'c'], [46, 'b2'],
  ]);
  L.at(47.5).flourish();
  twin(L, C, [
    [49, 'f2'], [50, 'c2'], [51, 'b2'], [52.5, 'f2'], [53.5, 'c2'],
    [56, 'b2'], [57, 'f2'], [58, 'c2'], [59, 'b2'], [60.5, 'c2'], [61.5, 'f2'], [62.5, 'b2'],
  ]);
  L.at(55).cue('press', 'jump', { secret: true }); // shard 1: jump on the rest
  L.at(55.5).shard(1, { y: 3.1 });

  // ---------------- BUILD (64-80): rail chain at 1.2x, short grinds, no rest between them
  L.at(64).portal({ twin: false }).speed(1.2);
  L.at(65).jump('spike2');
  grind(L, 66, 1.5);           // release 67.5, lands ~69
  L.at(68.25).spike({ count: 2 });
  L.at(69.25).jump('spike2');
  L.at(70.5).jump('spike2');
  grind(L, 71.5, 1.5, { tight: true }); // release 73
  L.at(73.75).spike({ count: 2 });
  L.at(74.75).jump('spike2');
  grind(L, 76, 1.5, { tight: true });   // release 77.5
  L.at(78.25).spike({ count: 2 });
  L.at(79.5).jump('spike');

  // ---------------- DROP (80-128) at 1.25x
  L.at(80).portal({ twin: true }).speed(1.25).corridor(96, C);
  twin(L, C, [
    [81, 'b2'], [82.25, 'f3'], [83.5, 'c3'], [84.75, 'b3'], [86, 'f3'], [87.25, 'c3'], [88.5, 'b3'],
    [89.75, 'f3'], [91, 'c3'], [92.25, 'b3'], [93.5, 'f3'], [94.75, 'c3'],
  ]);
  L.at(96).portal({ twin: false });
  L.at(96.5).jump('spike2');
  grind(L, 98, 1.5, { tight: true });   // release 99.5
  L.at(100.25).spike({ count: 2 });
  L.at(101.25).jump('spike2');
  L.at(102.5).jump('spike2');
  grind(L, 103.5, 1.5, { tight: true }); // release 105
  L.at(105.75).ring('jump', { y: 7.6, secret: true }); // shard 2: ring at the launch apex
  L.at(106.25).shard(2, { y: 9.2 });
  L.at(105.75).spike({ count: 2 });
  L.at(106.75).jump('spike2');
  L.at(108).jump('spike2');
  L.at(109).jump('spike3');
  L.at(110).jump('spike2');
  L.at(111.5).jump('spike2');
  L.at(112).portal({ twin: true }).corridor(128, C);
  twin(L, C, [
    [113, 'f3'], [114.25, 'c3'], [115.5, 'b3'], [116.75, 'f3'], [118, 'c3'], [119.25, 'b3'], [120.5, 'f3'],
    [121.75, 'c3'], [123, 'b3'], [124.25, 'f3'], [125.5, 'c3'], [126.75, 'b3'],
  ]);

  // ---------------- BREAK (128-144): slower, but no rest: two short grinds
  L.at(128).portal({ twin: false }).speed(1);
  L.at(128.25).jump('spike2');
  L.at(129.5).jump('spike2');
  grind(L, 131, 1.5);         // release 132.5
  L.at(133.25).spike({ count: 2 });
  L.at(134.25).jump('spike2');
  grind(L, 135.5, 1.5);       // release 137
  L.at(137.75).spike({ count: 3 });
  L.at(138.75).jump('spike2');
  L.at(140).jump('spike2');
  L.at(141).jump('spike2');
  L.at(142).jump('spike2');
  L.at(143.5).jump('spike2');

  // ---------------- BUILD 2 (144-160): twin, rising
  L.at(144).portal({ twin: true }).speed(1.2).corridor(160, C);
  twin(L, C, [
    [145, 'f3'], [146.25, 'c3'], [147.5, 'b2'], [148.75, 'f3'], [150, 'c2'], [151.25, 'b3'], [152.5, 'f2'],
    [153.75, 'c3'], [155, 'b3'], [156.25, 'f2'], [157.5, 'c3'], [158.75, 'b2'], [159.75, 'f3'],
  ]);

  // ---------------- DROP 2 (160-192) at 1.25x
  L.at(160).speed(1.3).corridor(176, C);
  twin(L, C, [
    // syncopated: a hit every 1.25 beats, so every other one falls between the eighths
    [161, 'b3'], [162.25, 'f3'], [163.5, 'c3'], [164.75, 'b3'], [166, 'f3'], [167.25, 'c3'], [168.5, 'b3'],
    [169.75, 'f3'], [171, 'c3'], [172.25, 'b3'], [173.5, 'f3'], [174.75, 'c3'],
  ]);
  L.at(176).portal({ twin: false });
  L.at(176.25).jump('spike2');
  grind(L, 178, 1.5, { tight: true });  // release 179.5
  L.at(180.25).spike({ count: 2 });
  L.at(181.25).jump('spike2');
  L.at(182.5).jump('spike2');
  grind(L, 183.5, 1.5, { tight: true }); // release 185
  L.at(185.75).spike({ count: 2 });
  L.at(186.75).jump('spike2');
  grind(L, 188, 2, { tight: true });    // release 190
  L.at(190.75).spike({ count: 3 });

  // ---------------- OUTRO (192-204)
  L.at(193).jump('spike');
  L.at(194.5).flourish();
  L.at(196).jump('spike');
  L.at(197.5).flourish();
  L.at(199).jump('spike');
  L.at(200.5).flourish();

  return L.build();
}
