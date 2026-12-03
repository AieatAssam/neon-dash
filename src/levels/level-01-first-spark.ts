/**
 * Level 1: FIRST SPARK (118 BPM, ~79 s). EASY. Teaches by doing, no text.
 *
 *  bars  0- 8  INTRO   runner: single spikes on the beat, a block, a pad
 *  bars  8-16  VERSE   hold-to-chain triplets (3+1), first ring (harmless),
 *                      then a ring over a pit, pits
 *  bars 16-20  BUILD   denser runner; ends on the signature RING LADDER:
 *                      four rings in eighth notes on the drum fill climb to
 *                      a high road that the drop starts on
 *  bars 20-32  DROP    speed 1.2x, high road / low road, pads, rings
 *  bars 32-36  BREAK   a short, safe JET taste (wide lane, big gates)
 *  bars 36-40  OUTRO   runner cool-down, then optional on-beat victory hops
 *
 * Shards: 0 (easy) a visible spare ring after the first pad; 1 (medium)
 * hidden on the low road under the ledge (skip the ladder to find it);
 * 2 (devious) top of the jet lane, a dive back down between two gates.
 */
import { LevelBuilder } from '../sim/dsl';
import type { Level } from '../sim/level';
import { FIRST_SPARK } from '../songs/first-spark';

export function buildFirstSpark(): Level {
  const L = new LevelBuilder({
    id: 'first-spark',
    name: 'FIRST SPARK',
    song: FIRST_SPARK,
    startMode: 'runner',
    difficulty: 1,
    accent: '#ffd23f',
  });

  // ---------------- INTRO (0-32): one spike per jump, lots of air
  L.at(8).jump('spike', { hint: true });
  L.at(12).jump('spike', { hint: true });
  L.at(16).jump('spike');
  L.at(18).jump('spike');
  L.at(20).cue('press', 'jump', { optional: true }); // style cue: a free on-beat hop
  L.at(22).jump('block', { len: 1.5 }); // hop up onto a block, walk off
  // the first pad: no input, it launches you over three spikes
  L.at(26.25).pad();
  L.at(27).spike({ count: 3 });
  // shard 0: a spare ring at the pad's apex (secret cue) lifts you to it
  L.at(27).ring('jump', { y: 5.7, secret: true });
  L.at(27.5).shard(0, { y: 8.2 });
  L.at(30).jump('spike');

  // ---------------- VERSE (32-64): hold to chain, rings, pits
  L.at(32).jump('spike', { hint: true }); // holding through 32-34 chains the jumps
  L.at(33).jump('spike');
  L.at(34).jump('spike');
  L.at(36).jump('pit');
  L.at(40).jump('spike');
  L.at(42).jump('step', { len: 2.5 }); // 42.5 .. 45 at y 1
  // first ring: harmless if missed (nothing below)
  L.at(46).jump('none');
  L.at(46.5).ring('jump', { y: 2.8, hint: true });
  // second ring: carries you over a pit
  L.at(50).jump('none');
  L.at(50.5).ring('jump', { y: 2.8 });
  L.at(50.65).pit(0.85);
  L.at(54.25).pad();
  L.at(55).spike({ count: 3 });
  L.at(57).jump('spike');
  L.at(58).jump('spike');
  L.at(59).jump('spike');
  L.at(61).jump('pit');

  // ---------------- BUILD (64-80)
  L.at(64).jump('spike');
  L.at(65).cue('press', 'jump', { optional: true }); // style cue: a free on-beat hop
  L.at(68).jump('step', { len: 3 }); // 68.5 .. 71.5 at y 1
  L.at(70).jump('spike', { y: 1 });
  L.at(74).jump('pit');
  // signature: the RING LADDER on the drum fill (78, 78.5, 79, 79.5)
  L.at(78).jump('none', { hint: true });
  L.at(78.5).ring('jump', { y: 2.8 });
  L.at(79).ring('jump', { y: 5.1 });
  L.at(79.5).ring('jump', { y: 7.4 });

  // ---------------- DROP (80-128) at 1.2x
  // high road: a glass ledge at y 7 from 80 to 88; the low road runs under it
  L.at(80).speed(1.2);
  L.at(80).platform(88, { y: 7, h: 0.6, style: 'glass' });
  // the same beats on both roads: spikes on the ledge and on the floor
  for (const b of [82, 84, 86]) {
    L.at(b).jump('spike', { y: 7.6 });
    L.at(b + 0.5).spike();
  }
  L.at(88).jump('none'); // step off / hop
  L.at(91).cue('press', 'jump', { optional: true }); // style cue: a free on-beat hop
  L.at(92).jump('block', { len: 1.5 });
  L.at(94.75).pad();
  L.at(95.5).spike({ count: 3 });
  // bar phrase 96-112: rings and pits, call and response
  L.at(97).jump('spike');
  L.at(100).jump('none');
  L.at(100.5).ring('jump', { y: 2.8 });
  L.at(100.65).pit(0.85);
  L.at(104).jump('spike');
  L.at(105).jump('pit');
  L.at(106.25).pad();
  L.at(107).spike({ count: 3 });
  L.at(109).cue('press', 'jump', { optional: true }); // style cue: a free on-beat hop
  // 112-128: steps and a pad-ring
  L.at(112).jump('step', { len: 3 }); // 112.5 .. 115.5 at y 1
  L.at(114).jump('spike', { y: 1 });
  L.at(116).jump('spike');
  L.at(118).cue('press', 'jump', { optional: true }); // style cue: a free on-beat hop
  L.at(120.25).pad();
  L.at(121).ring('jump', { y: 5.7 });
  L.at(121.1).pit(0.9);
  L.at(124).jump('spike');

  // ---------------- BREAK (128-144): a gentle JET taste
  L.at(128).speed(1).portal({ mode: 'jet' }).corridor(144, 8);
  const jet: Array<[number, number]> = [[129, 1], [131, 1], [133, 1.5], [137, 1], [139, 1], [141, 0.5]];
  for (const [b, len] of jet) L.at(b).hold(len, 'jet', { optional: false });
  L.at(144).portal({ mode: 'runner' });

  // ---------------- OUTRO (144-156): victory hops. Optional style cues: nothing to
  // clear, nothing to lose, but each one hit on the beat counts toward an S+.
  L.at(146).jump('spike');
  for (const b of [148, 149, 150, 152]) L.at(b).cue('press', 'jump', { optional: true });

  // wave 2: beat flourishes (optional style cues) and a dark beat block to run through
  for (const b of [14, 48, 94, 126]) L.at(b).flourish();
  L.at(52.25).beatBlock(52.75, { ab: 'B', role: 'hazard', h: 1.2 });
  L.at(53.25).beatBlock(53.75, { ab: 'A', role: 'hazard', h: 1.2 });
  const tr = L.trace();
  L.gates([130, 132, 134, 138, 140], tr, { ceil: 8, gap: 4.2, slack: 0.3 });
  // shard 2: tucked under the ceiling between two gates
  L.at(135.5).shard(2, { y: 7.2 });
  // shard 1: on the LOW road under the ledge (skip the ladder to find it)
  L.at(87).shard(1, { y: 0.6 });

  return L.build();
}
