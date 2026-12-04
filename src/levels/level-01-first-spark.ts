/**
 * Level 1: FIRST SPARK (118 BPM, ~79 s). EASY. Teaches by doing, one verb at
 * a time, each repeated before it is combined or required (first human
 * playtest: a new player on a phone could not tell rings from hints, and a
 * ring over a pit after an on-beat jump read as "jump the gap" and killed).
 *
 *  beats  8-32  INTRO  plain jumps over single spikes on the beat, a block
 *  beats 32-44  VERSE  chains: three spikes in a row, hold to keep jumping
 *               (tapping each works too), then a small pit, edge-safe
 *  beats 44-52  pads: no input, a pad throws you over three spikes (x2)
 *  beats 52-64  rings: a pad throws you into a ring over SAFE floor; the
 *               prompt says TAP IN RING, the ring lights up while you are
 *               inside, a tap flings you higher. Missing one never kills (x3)
 *  beats 64-80  BUILD  plain pits (all clearable by a jump from the very
 *               edge), ends on the RING LADDER into the drop (safe floor)
 *  beats 80-128 DROP   1.2x. One road, no fork. The only ring you need is
 *               after beat 112: a pad at the edge of a pit that is plainly
 *               too wide to jump throws you into it
 *  beats 128-144 BREAK a short, safe JET taste (wide lane, big gates)
 *  beats 144-156 OUTRO cool-down, then optional on-beat victory hops
 *
 * Margins: every spike is a half spike and every walk-up pit is 2 tiles
 * (0.5 beat), so a press anywhere in about -190..+200 ms of the beat
 * survives (pits: -190..+260 ms); a noisy first-timer (90 ms sd, 30 ms late)
 * clears within a few attempts (tests/naive-bot.test.ts).
 *
 * Nothing optional before the drop. Shards (all after the first 60%):
 * 0 (easy) a spare ring at a pad's apex (107); 1 (medium) an extra hop
 * on the step at 111; 2 (devious) top of the jet lane between two gates.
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

  // ---------------- INTRO (8-32): one spike per jump, lots of air
  L.at(8).jump('halfspike', { hint: true });
  L.at(12).jump('halfspike', { hint: true });
  L.at(16).jump('halfspike');
  L.at(18).jump('halfspike');
  L.at(20).jump('halfspike');
  L.at(22).jump('halfspike');
  L.at(24).jump('block', { len: 1.5 }); // hop up onto a block, walk off
  L.at(28).jump('halfspike');
  L.at(30).jump('halfspike');

  // ---------------- VERSE (32-64)
  // chains: three in a row (holding keeps jumping; tapping each works too)
  L.at(32).jump('halfspike', { hint: true });
  L.at(33).jump('halfspike');
  L.at(34).jump('halfspike');
  L.at(37).jump('halfspike');
  L.at(38).jump('halfspike');
  L.at(39).jump('halfspike');
  L.at(41).jump('gap', { len: 0.5 }); // 2 tiles: a jump from the very edge clears it
  // pads: no input, the pad throws you over three spikes
  L.at(44.25).pad();
  L.at(45).spike({ count: 3 });
  L.at(48.25).pad();
  L.at(49).spike({ count: 3 });
  // rings: a pad throws you INTO a ring over safe floor (tap = fly higher; a miss just lands)
  L.at(52.25).pad();
  L.at(53).ring('jump', { y: 5.7, hint: true });
  L.at(56.25).pad();
  L.at(57).ring('jump', { y: 5.7 });
  L.at(60.25).pad();
  L.at(61).ring('jump', { y: 5.7 });

  // ---------------- BUILD (64-80)
  L.at(64).jump('halfspike');
  L.at(66).jump('gap', { len: 0.5 });
  L.at(68).jump('step', { len: 3 }); // 68.5 .. 71.5 at y 1
  L.at(70).jump('halfspike', { y: 1 });
  L.at(73).jump('gap', { len: 0.5 });
  L.at(75).jump('halfspike');
  // signature: the RING LADDER on the drum fill (78, 78.5, 79, 79.5), over safe
  // floor: climb into the sky and fall into the drop (a missed rung just lands)
  L.at(78).jump('none', { hint: true });
  L.at(78.5).ring('jump', { y: 2.8 });
  L.at(79).ring('jump', { y: 5.1 });
  L.at(79.5).ring('jump', { y: 7.4 });

  // ---------------- DROP (80-128) at 1.2x: one road
  L.at(80).speed(1.2);
  L.at(83).jump('halfspike');
  L.at(85).jump('halfspike');
  L.at(87).jump('halfspike');
  L.at(88).jump('block', { len: 1.5 });
  L.at(91).jump('halfspike');
  L.at(92).jump('halfspike');
  L.at(93).jump('halfspike');
  L.at(96.25).pad();
  L.at(97).spike({ count: 3 });
  L.at(100).jump('gap', { len: 0.5 });
  L.at(102).jump('halfspike');
  L.at(104).jump('gap', { len: 0.5 });
  L.at(106.25).pad();
  L.at(107).spike({ count: 3 });
  // shard 0: a spare ring at the pad's apex (secret cue) lifts you to it
  L.at(107).ring('jump', { y: 5.7, secret: true });
  L.at(107.5).shard(0, { y: 8.2 });
  L.at(110).jump('step', { len: 3 }); // 110.5 .. 113.5 at y 1
  // shard 1: an extra on-beat hop on the step (secret cue) reaches it
  L.at(111).cue('press', 'jump', { secret: true });
  L.at(111.5).shard(1, { y: 4.1 });
  L.at(112).jump('halfspike', { y: 1 });
  // the one required ring: a pad at the edge of a pit far too wide to jump
  // (7.7 tiles) throws you into the ring; without the tap the pad falls short
  L.at(116.25).pad();
  L.at(117).ring('jump', { y: 5.7, hint: true });
  L.at(116.45).pit(1.6);
  L.at(120).jump('halfspike');
  L.at(122).jump('halfspike');
  L.at(124).jump('gap', { len: 0.5 });
  L.at(126).flourish(); // a free style cue on flat ground (a trick, not a jump)

  // ---------------- BREAK (128-144): a gentle JET taste
  L.at(128).speed(1).portal({ mode: 'jet' }).corridor(144, 8);
  const jet: Array<[number, number]> = [[129, 1], [131, 1], [133, 1.5], [137, 1], [139, 1], [141, 0.5]];
  for (const [b, len] of jet) L.at(b).hold(len, 'jet', { optional: false });
  L.at(144).portal({ mode: 'runner' });

  // ---------------- OUTRO (144-156): victory hops. Optional style cues: nothing to
  // clear, nothing to lose, but each one hit on the beat counts toward an S+.
  L.at(146).jump('halfspike');
  for (const b of [148, 149, 150, 152]) L.at(b).cue('press', 'jump', { optional: true });

  const tr = L.trace();
  L.gates([130, 132, 134, 138, 140], tr, { ceil: 8, gap: 4.2, slack: 0.3 });
  // shard 2: tucked under the ceiling between two gates
  L.at(135.5).shard(2, { y: 7.2 });

  return L.build();
}
