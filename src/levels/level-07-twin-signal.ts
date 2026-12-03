/**
 * Level 7: TWIN SIGNAL (140 BPM, ~87 s). HARDER. Twin mode and boost rails.
 *
 *  bars  0- 8  INTRO    runner. The first rail sits over solid floor (a tap
 *                       just drops you back to the ground); the second spans a
 *                       pit: hold to grind, release on the beat to launch.
 *  bars  8-16  SIGNAL   TWIN: a mirrored runner on the ceiling jumps with you.
 *                       Floor spikes first (yours), then ceiling spikes (the
 *                       twin's), then both at once.
 *  bars 16-20  BUILD    1.1x rail chain over the void.
 *  bars 20-32  DROP     1.15x twin, rails, twin again with off-beats.
 *  bars 32-36  BREAK    calm runner, a long slow grind and flourishes.
 *  bars 36-40  BUILD 2  twin, rising.
 *  bars 40-48  DROP 2   1.25x twin, then the rail gauntlet.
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
type TwinHit = 'f' | 'c' | 'b' | 'f2' | 'c2' | 'b2' | 'n';

function twin(L: LevelBuilder, ceil: number, hits: Array<[beat: number, hit: TwinHit]>): void {
  for (const [b, h] of hits) {
    const two = h.endsWith('2');
    const k = h[0];
    L.at(b).jump('none');
    if (k === 'f' || k === 'b') L.at(b + 0.5).spike({ count: two ? 2 : 1 });
    if (k === 'c' || k === 'b') L.at(b + 0.5).spike({ y: ceil, dir: -1, count: two ? 2 : 1 });
  }
}

/** A grind: press on `b` to jump onto a rail over a pit, release `len` beats later to launch. */
function grind(L: LevelBuilder, b: number, len: number, o: { pit?: boolean; y?: number } = {}): void {
  L.at(b + 0.5).rail(b + len + 0.5, { y: o.y ?? 1.2 });
  if (o.pit !== false) L.at(b + 1).pit(len - 0.5);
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
    [41, 'b'], [42.5, 'b'], [43.5, 'f'], [44.5, 'c'], [46, 'b2'],
  ]);
  L.at(47.5).flourish();
  twin(L, C, [
    [49, 'f'], [50, 'c'], [51, 'b'], [52.5, 'f2'], [53.5, 'c'],
    [56, 'b'], [57, 'f'], [58, 'c2'], [59, 'b'], [60.5, 'c'], [61.5, 'f'], [62.5, 'b2'],
  ]);
  L.at(55).cue('press', 'jump', { secret: true }); // shard 1: jump on the rest
  L.at(55.5).shard(1, { y: 3.1 });

  // ---------------- BUILD (64-80): rail chain at 1.1x
  L.at(64).portal({ twin: false }).speed(1.1);
  L.at(65).jump('spike');
  grind(L, 66, 3);            // release 69, lands ~70.6
  L.at(69.75).spike({ count: 2 });
  L.at(71).jump('spike');
  grind(L, 72, 2);            // release 74
  L.at(74.75).spike({ count: 2 });
  grind(L, 76, 2);            // release 78, lands ~79.6
  L.at(78.75).spike({ count: 2 });

  // ---------------- DROP (80-128) at 1.15x
  L.at(80).portal({ twin: true }).speed(1.15).corridor(96, C);
  twin(L, C, [
    [81, 'b'], [82, 'f'], [83, 'c'], [84.5, 'b'], [85.5, 'f2'], [86.5, 'c'],
    [88, 'b'], [89.25, 'f'], [90.25, 'c'], [91.5, 'b2'], [92.5, 'f'], [93.5, 'c'], [94.5, 'b'],
  ]);
  L.at(96).portal({ twin: false });
  L.at(97).jump('spike');
  grind(L, 98, 2);            // release 100
  L.at(100.75).spike({ count: 2 });
  L.at(102).jump('spike2');
  grind(L, 103, 3);           // release 106
  L.at(106.75).ring('jump', { y: 7.6, secret: true }); // shard 2: ring at the launch apex
  L.at(107.25).shard(2, { y: 9.2 });
  L.at(109).jump('spike');
  L.at(110).flourish();
  L.at(111).jump('spike');
  L.at(112).portal({ twin: true }).corridor(128, C);
  twin(L, C, [
    [113, 'f'], [114, 'c'], [115, 'b'], [116.25, 'f'], [117.25, 'c2'], [118.5, 'b'],
    [119.5, 'f'], [120.5, 'c'], [121.5, 'b'], [122.5, 'f'], [124, 'b2'], [125, 'c'], [126, 'f'], [127, 'b'],
  ]);

  // ---------------- BREAK (128-144): calm
  L.at(128).portal({ twin: false }).speed(1);
  L.at(129).jump('spike');
  L.at(131).flourish();
  grind(L, 132, 4);           // the long slow grind, release 136
  L.at(136.75).spike({ count: 3 });
  L.at(138).jump('spike');
  L.at(139.5).flourish();
  L.at(141).jump('spike');
  L.at(142).jump('spike');

  // ---------------- BUILD 2 (144-160): twin, rising
  L.at(144).portal({ twin: true }).speed(1.1).corridor(160, C);
  twin(L, C, [
    [145, 'f'], [146, 'c'], [147, 'b'], [148, 'f'], [149, 'c'], [150, 'b'], [151, 'f2'],
    [152, 'c'], [153.25, 'f'], [154.25, 'b'], [155.5, 'c'], [156.5, 'f'], [157.5, 'b'], [158.5, 'c2'],
  ]);

  // ---------------- DROP 2 (160-192) at 1.25x
  L.at(160).speed(1.25).corridor(176, C);
  twin(L, C, [
    [161, 'b'], [162, 'f2'], [163, 'c'], [164.25, 'b'], [165.25, 'f'], [166.25, 'c'], [167.5, 'b2'],
    [168.5, 'f'], [169.5, 'c'], [170.5, 'b'], [171.5, 'f'], [172.5, 'c2'], [173.5, 'b'], [174.5, 'f'],
  ]);
  L.at(176).portal({ twin: false });
  L.at(177).jump('spike');
  grind(L, 178, 2);           // release 180
  L.at(180.75).spike({ count: 2 });
  L.at(182).jump('spike2');
  grind(L, 183, 2);           // release 185
  L.at(185.75).spike({ count: 2 });
  grind(L, 187, 3);           // release 190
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
