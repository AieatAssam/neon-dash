/**
 * Level 9 (SECRET): AFTERHOURS (124 BPM, ~106 s). EASY-NORMAL to survive,
 * hard to S+. A long flow level for after the campaign: generous spacing,
 * wide windows, lots of flourishes and long grinds, and every mechanic at its
 * friendliest. Unlocks with 12 campaign shards.
 *
 *  bars  0- 8  INTRO   runner, a spike every other bar, the first flourishes
 *  bars  8-16  GROOVE  stepping stones over solid floor, a teleport ledge
 *  bars 16-20  RISE    a long grind and launch
 *  bars 20-32  DROP    1.1x: rails, stones over short pits, the twin for a phrase
 *  bars 32-40  DRIFT   JET, slow and wide
 *  bars 40-48  DROP 2  1.15x runner: everything once more
 *  bars 48-56  DAWN    flourishes into the sunrise
 *
 * Shards: 0 an extra jump on the ledge; 1 a ring over the long grind's launch;
 * 2 a jump on a rest in the twin phrase.
 */
import { LevelBuilder } from '../sim/dsl';
import type { Level } from '../sim/level';
import { AFTERHOURS } from '../songs/afterhours';
import { stones } from './level-06-glass-circuit';

type Hold = [beat: number, len: number];

function grind(L: LevelBuilder, b: number, len: number, o: { pit?: boolean } = {}): void {
  L.at(b + 0.5).rail(b + len + 0.5, { y: 1.2 });
  if (o.pit !== false) L.at(b + 1).pit(len - 0.5);
  L.at(b).grind(len);
}

export function buildAfterhours(): Level {
  const L = new LevelBuilder({
    id: 'afterhours',
    name: 'AFTERHOURS',
    song: AFTERHOURS,
    startMode: 'runner',
    difficulty: 2,
    accent: '#7aa8ff',
    grid: 2,
  });
  const C = 7;

  // ---------------- INTRO (0-32)
  L.at(8).jump('spike', { hint: true });
  L.at(10).flourish({ hint: true });
  L.at(12).jump('spike');
  L.at(14).flourish();
  L.at(16).jump('spike');
  L.at(18).flourish();
  L.at(20).jump('spike');
  L.at(22).flourish();
  L.at(24).jump('spike');
  L.at(26).jump('spike');
  L.at(28).flourish();
  L.at(30).jump('pit');

  // ---------------- GROOVE (32-64)
  // stepping stones over solid floor: miss one and you just walk on
  for (const b of [33, 34, 35]) L.at(b + 0.2).beatBlock(b + 0.8, { y: 0, h: 0.6, ab: b % 2 === 0 ? 'A' : 'B' });
  for (const b of [32.5, 33.5, 34.5]) L.at(b).jump('none');
  L.at(37).flourish();
  L.at(38).jump('spike');
  L.at(40).jump('spike');
  L.at(41).teleport(4.6).platform(47.5, { y: 4, h: 0.5, style: 'glass' });
  L.at(42).jump('spike', { y: 4.5 });
  L.at(43).cue('press', 'jump', { secret: true }); // shard 0
  L.at(43.5).shard(0, { y: 7.4 });
  L.at(44).jump('spike', { y: 4.5 });
  L.at(46).flourish();
  L.at(47.5).teleport(0);
  L.at(48).jump('spike');
  L.at(50).jump('spike');
  L.at(51).flourish();
  L.at(52).jump('pit');
  L.at(54).jump('spike');
  L.at(55).flourish();
  L.at(56).jump('spike');
  L.at(58).jump('block', { len: 1.5 });
  L.at(60).jump('spike');
  L.at(62).flourish();

  // ---------------- RISE (64-80)
  grind(L, 64, 4, { pit: false }); // over solid floor: a tap just drops you
  L.at(68.75).spike({ count: 2 });
  L.at(70).flourish();
  L.at(72).jump('spike');
  grind(L, 74, 4);                 // release 78
  L.at(79).ring('jump', { y: 6.3, secret: true }); // shard 1: a ring on the launch arc
  L.at(79.5).shard(1, { y: 8.6 });
  L.at(78.75).spike({ count: 2 });

  // ---------------- DROP (80-128) at 1.1x
  L.at(80).speed(1.1);
  L.at(81).flourish();
  L.at(82).jump('spike');
  L.at(84).jump('spike');
  stones(L, 86, 2);                // jumps 85.5, 86.5, 87.5
  L.at(89).flourish();
  L.at(90).jump('spike');
  grind(L, 92, 2);                 // release 94
  L.at(94.75).spike({ count: 2 });
  L.at(96).portal({ twin: true }).corridor(112, C);
  for (const b of [97, 99, 101, 103, 105, 107, 109]) {
    L.at(b).jump('none');
    L.at(b + 0.5).spike(b % 4 === 1 ? {} : { y: C, dir: -1 });
  }
  L.at(104).cue('press', 'jump', { secret: true }); // shard 2: a rest in the twin phrase
  L.at(104.5).shard(2, { y: 3.1 });
  L.at(112).portal({ twin: false });
  L.at(113).flourish();
  L.at(114).jump('spike');
  L.at(116).jump('spike');
  L.at(118).jump('pit');
  L.at(120).flourish();
  L.at(121).jump('spike');
  L.at(123).jump('spike');
  L.at(125).flourish();
  L.at(126).jump('spike');

  // ---------------- DRIFT (128-160): slow wide jet
  L.at(128).portal({ mode: 'jet' }).speed(1).corridor(160, 9);
  const jet: Hold[] = [[129, 2], [133, 2], [137, 2], [141, 2], [145, 2], [149, 2], [153, 2]];
  for (const [b, len] of jet) L.at(b).hold(len, 'jet', { optional: false });

  // ---------------- DROP 2 (160-192) at 1.15x
  L.at(160).portal({ mode: 'runner' }).speed(1.15);
  L.at(161).flourish();
  L.at(162).jump('spike');
  L.at(164).jump('spike');
  stones(L, 166, 2);               // jumps 165.5 .. 167.5
  L.at(169).flourish();
  L.at(170).jump('spike');
  L.at(171).teleport(4.6).platform(177.5, { y: 4, h: 0.5, style: 'glass' });
  L.at(172).jump('spike', { y: 4.5 });
  L.at(174).jump('spike', { y: 4.5 });
  L.at(175).flourish();
  L.at(176).jump('spike', { y: 4.5 });
  L.at(177.5).teleport(0);
  grind(L, 179, 3);                // release 182
  L.at(182.75).spike({ count: 2 });
  L.at(184).flourish();
  L.at(185).jump('spike');
  L.at(187).jump('spike');
  L.at(189).flourish();
  L.at(190).jump('spike');

  // ---------------- DAWN (192-220)
  for (const b of [193, 195, 197, 199, 201, 203.5, 205, 206.5, 208, 210, 212, 214, 216]) L.at(b).flourish();
  L.at(194).jump('spike');
  L.at(198).jump('spike');
  L.at(202).jump('spike');

  // ---- fitted geometry
  const tr = L.trace();
  L.hazardLane(130, 157, tr, { ceil: 9, slack: 0.6, clear: 1.8, every: 1, scale: 0.8 });

  return L.build();
}
