/**
 * Level 6: GLASS CIRCUIT (132 BPM, ~85 s). HARD. Beat blocks and teleport gates.
 *
 *  bars  0- 8  INTRO   runner. Teaches beat blocks safely: hazards that blink
 *                      on their beat (pass the ones that are dark, jump the lit
 *                      one), then stepping stones over solid floor (a miss just
 *                      drops you to the ground), then the first teleport gate
 *                      up to a glass ledge and back down.
 *  bars  8-12  BUILD   real stepping stones over a pit on the off-beats, and a
 *                      run through alternating A/B hazard blocks.
 *  bars 12-16  BUILD   JET through a glass wire.
 *  bars 16-28  DROP    1.1x: teleport tower (ledge runs between gates), stones
 *                      at speed, beat blocks riding on the ledges.
 *  bars 28-36  BREAK   FLIP lane, calm and spaced.
 *  bars 36-44  DROP 2  1.2x: stones, a gravity-flipping gate onto the ceiling,
 *                      the last ledge.
 *  bars 44-48  OUTRO   flourishes for the S+ hunters.
 *
 * Shards: 0 (easy) one extra jump on the first glass ledge; 1 (medium) a jump
 * where the main line runs under a dark block on the second ledge; 2 (devious)
 * a hidden ring above the DROP 2 stepping stones that lands you on the next
 * stone exactly as it lights.
 */
import { LevelBuilder } from '../sim/dsl';
import type { Level } from '../sim/level';
import { GLASS_CIRCUIT } from '../songs/glass-circuit';

type Hold = [beat: number, len: number];

/** Stepping stones over a pit: jumps on the off-beats, each stone lit on the beat you land on it. */
export function stones(L: LevelBuilder, from: number, n: number): void {
  // pit from `from` to `from + n` with n stones; n+1 jumps at from-0.5 .. from+n-0.5;
  // jump k lands at from+k+0.5 on a stone lit on beat from+k; the last lands on the ground
  L.at(from).pit(n);
  for (let k = 0; k < n; k++) {
    const b = from + k;
    L.at(b + 0.2).beatBlock(b + 0.8, { y: -0.6, h: 0.6, ab: b % 2 === 0 ? 'A' : 'B' });
  }
  for (let k = 0; k <= n; k++) L.at(from - 0.5 + k).jump('none');
}

export function buildGlassCircuit(): Level {
  const L = new LevelBuilder({
    id: 'glass-circuit',
    name: 'GLASS CIRCUIT',
    song: GLASS_CIRCUIT,
    startMode: 'runner',
    difficulty: 3,
    accent: '#8ff4ff',
    grid: 2,
  });

  // ---------------- INTRO (0-32)
  L.at(8).jump('spike', { hint: true });
  L.at(10).jump('spike');
  L.at(12).jump('spike2');
  L.at(14).flourish({ hint: true });
  // beat blocks blink on their beat: the dark ones are safe to run through
  L.at(16.25).beatBlock(16.75, { ab: 'B', role: 'hazard', h: 1.2 });
  L.at(17.25).beatBlock(17.75, { ab: 'A', role: 'hazard', h: 1.2 });
  L.at(18).jump('none', { hint: true });
  L.at(18.4).beatBlock(18.6, { ab: 'A', role: 'hazard', h: 0.8 });
  // stepping stones over solid floor: miss one and you just drop to the ground
  for (const [b, ab] of [[21, 'B'], [22, 'A'], [23, 'B']] as const) L.at(b + 0.2).beatBlock(b + 0.8, { y: 0, h: 0.6, ab });
  for (const b of [20.5, 21.5, 22.5]) L.at(b).jump('none');
  L.at(24).jump('spike');
  // the first teleport gate: up to a glass ledge, then back down
  L.at(25).teleport(4.6).platform(29.5, { y: 4, h: 0.5, style: 'glass' });
  L.at(26).jump('spike', { y: 4.5 });
  L.at(27).cue('press', 'jump', { secret: true }); // shard 0: one more jump on the ledge
  L.at(27.5).shard(0, { y: 7.4 });
  L.at(28).jump('spike2', { y: 4.5 });
  L.at(29.5).teleport(0);
  L.at(30).jump('spike');
  L.at(31).flourish();

  // ---------------- BUILD (32-64)
  L.at(32).jump('spike');
  L.at(33).jump('spike');
  L.at(34).jump('spike');
  stones(L, 36, 5);   // jumps 35.5 .. 40.5, lands 41.5 on the ground
  L.at(42).jump('spike');
  L.at(43).jump('spike');
  // hazard blocks: A lit on even beats, B on odd. Jump the lit ones, run the dark.
  L.at(44).jump('none');
  L.at(44.4).beatBlock(44.6, { ab: 'A', role: 'hazard', h: 0.8 });
  L.at(45.25).beatBlock(45.75, { ab: 'A', role: 'hazard', h: 1.2 });
  L.at(46.25).beatBlock(46.75, { ab: 'B', role: 'hazard', h: 1.2 });
  L.at(47).jump('none');
  L.at(47.4).beatBlock(47.6, { ab: 'B', role: 'hazard', h: 0.8 });
  // JET through the glass wire
  L.at(48).portal({ mode: 'jet' }).corridor(64, 8);
  const jet: Hold[] = [[48, 1], [49.5, 1], [51, 1], [52.5, 1.5], [54.5, 1], [56, 1], [57.5, 1.5], [59.5, 1], [61, 1], [62.5, 1]];
  for (const [b, len] of jet) L.at(b).hold(len, 'jet', { optional: false });

  // ---------------- DROP (64-112) at 1.1x
  L.at(64).portal({ mode: 'runner' }).speed(1.25);
  L.at(65).jump('gap', { len: 0.74 });
  L.at(66).jump('gap', { len: 0.74 });
  L.at(67).jump('gap', { len: 0.74 });
  // the teleport tower: a ledge with a gap
  L.at(68).teleport(4.6).platform(70.15, { y: 4, h: 0.5, style: 'glass' });
  L.at(70.85).platform(76, { y: 4, h: 0.5, style: 'glass' });
  L.at(69).jump('spike2', { y: 4.5 });
  L.at(70).jump('none');
  L.at(71.5).jump('spike2', { y: 4.5 });
  L.at(72.5).jump('spike2', { y: 4.5 });
  L.at(73.5).jump('spike2', { y: 4.5 });
  L.at(74.5).jump('spike2', { y: 4.5 });
  L.at(75.5).teleport(0);
  L.at(76).jump('gap', { len: 0.74 });
  L.at(77).jump('gap', { len: 0.74 });
  L.at(78).jump('gap', { len: 0.74 });
  L.at(79).jump('gap', { len: 0.74 });
  L.at(80).jump('gap', { len: 0.74 });
  stones(L, 82, 4);   // jumps 81.5 .. 85.5
  L.at(87).jump('gap', { len: 0.74 });
  // second ledge with blocks blinking on it
  L.at(88).teleport(3.6).platform(95.5, { y: 3, h: 0.5, style: 'glass' });
  L.at(89).jump('none');
  L.at(89.4).beatBlock(89.6, { ab: 'B', role: 'hazard', h: 0.8, y: 3.5 });
  L.at(90.25).beatBlock(90.75, { ab: 'B', role: 'hazard', h: 1.2, y: 3.5 }); // dark on 90: run under it
  L.at(90).cue('press', 'jump', { secret: true }); // shard 1: jump where you would run
  L.at(90.5).shard(1, { y: 6.6 });
  L.at(91).jump('none');
  L.at(91.4).beatBlock(91.6, { ab: 'B', role: 'hazard', h: 0.8, y: 3.5 });
  L.at(92.5).jump('spike2', { y: 3.5 });
  L.at(93.5).jump('spike2', { y: 3.5 });
  L.at(94.5).jump('spike2', { y: 3.5 });
  L.at(95.5).teleport(0);
  L.at(96).jump('gap', { len: 0.74 });
  L.at(97.5).jump('gap', { len: 0.74 });
  stones(L, 99, 4);   // jumps 98.5 .. 102.5
  L.at(104).jump('gap', { len: 0.74 });
  L.at(105).jump('gap', { len: 0.74 });
  L.at(106).jump('gap');
  L.at(107).jump('gap', { len: 0.74 });
  L.at(108).jump('gap', { len: 0.74 });
  L.at(109.5).jump('gap', { len: 0.74 });
  L.at(111).jump('gap', { len: 0.74 });

  // ---------------- BREAK (112-144): flip lane
  L.at(112).portal({ mode: 'flip' }).speed(1).corridor(144, 6);
  const flips = [112.5, 113.5, 115, 116.5, 117.5, 119, 120, 121, 122, 123.5, 124.5, 126, 127.5, 129, 130.5, 131.5, 133, 134, 135, 136, 137.5, 138.5, 140, 141, 142, 143];
  for (const b of flips) L.at(b).flip();

  // ---------------- DROP 2 (144-176) at 1.2x
  L.at(144).portal({ mode: 'runner' }).speed(1.25);
  L.at(144.5).jump('spike');
  L.at(145.5).jump('gap', { len: 0.74 });
  L.at(146.5).jump('gap', { len: 0.74 });
  stones(L, 148, 3);  // jumps 147.5 .. 150.5
  L.at(149).ring('jump', { y: 2.8, secret: true }); // shard 2: a hidden ring over the stones
  L.at(149.5).shard(2, { y: 5.6 });
  L.at(152).jump('spike');
  // a gravity-flipping gate onto the ceiling, and back
  L.at(153).teleport(6, { flip: true }).corridor(160, 7);
  L.at(153.5).jump('spike', { ceil: 7 });
  L.at(154.5).jump('spike', { ceil: 7 });
  L.at(155.5).jump('spike', { ceil: 7 });
  L.at(156.5).jump('spike2', { ceil: 7 });
  L.at(157.5).jump('spike', { ceil: 7 });
  L.at(158.5).jump('spike', { ceil: 7 });
  L.at(159).teleport(0, { flip: true });
  L.at(160).jump('gap', { len: 0.74 });
  L.at(161).jump('gap', { len: 0.74 });
  L.at(162).jump('gap', { len: 0.74 });
  L.at(163).jump('gap', { len: 0.74 });
  L.at(164).jump('spike');
  L.at(164.5).teleport(4.6).platform(171, { y: 4, h: 0.5, style: 'glass' });
  L.at(165.5).jump('spike2', { y: 4.5 });
  L.at(166.5).jump('none');
  L.at(166.9).beatBlock(167.1, { ab: 'B', role: 'hazard', h: 0.8, y: 4.5 });
  L.at(168).jump('spike2', { y: 4.5 });
  L.at(169).jump('spike2', { y: 4.5 });
  L.at(170).jump('spike2', { y: 4.5 });
  L.at(170.5).teleport(0);
  L.at(171.5).jump('gap', { len: 0.74 });
  L.at(172.5).jump('gap', { len: 0.74 });
  L.at(173.5).jump('gap', { len: 0.74 });
  L.at(174.5).jump('gap', { len: 0.74 });

  // ---------------- OUTRO (176-188)
  L.at(177).jump('spike');
  L.at(178.5).flourish();
  L.at(180).jump('spike');
  L.at(181.5).flourish();
  L.at(183).jump('spike');
  L.at(184.5).flourish();

  // ---- fitted geometry
  const tr = L.trace();
  L.hazardLane(48.75, 63.5, tr, { ceil: 8, slack: 0.47, clear: 1.5, scale: 0.8 });
  L.gates([50, 53, 56.5, 62.75], tr, { ceil: 8, gap: 3.4, slack: 0.25, style: 'glass' });
  L.hazardLane(112.75, 143.5, tr, { ceil: 6, slack: 0.27, clear: 1.2, every: 0.125 });

  return L.build();
}
