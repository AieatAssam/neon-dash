/**
 * Level 8: FINAL FREQUENCY (164 BPM, ~94 s). INSANE+. The finale and the
 * hardest level in the game: every mechanic, then the Conductor.
 *
 *  bars  0- 8  INTRO     runner: beat blocks, stepping stones, a teleport ledge
 *  bars  8-12  BUILD     TWIN, syncopated (a hit every 1.25 beats)
 *  bars 12-16  BUILD     1.1x short rail grinds with jumps between
 *  bars 16-20  DROP 1    1.2x JET
 *  bars 20-24  DROP 1    runner: stones, a gravity-flip gate onto the ceiling
 *  bars 24-28  DROP 1    TWIN, syncopated
 *  bars 28-32  BREAK     1.0x crushers slam on the beat: stay down when they fall.
 *                        The Conductor rises on the right.
 *  bars 32-48  BOSS PHASE 1 (THE CONDUCTOR): four call-and-response phrases,
 *                        each a six-bolt call that is more syncopated than the
 *                        last. Call (bars 32-33, 36-37, 40-41, 44-45): the baton
 *                        fires a bolt on each call note; each lands 2.5
 *                        beats later, at the apex of your jump (from the second phrase
 *                        on, over a spike). Answer (the next 2 bars): play the
 *                        same rhythm back over spikes, lit beat blocks and gaps.
 *  bars 48-59  BOSS PHASE 2 (FORTISSIMO) 1.15x JET: every bar the baton fires
 *                        two bolts on beats 1-2; on beats 3-4 they land where
 *                        you would be had you not answered (thrust on 3, let go
 *                        right after). The fight's peak.
 *  bar  59     SILENCE   back to runner
 *  bars 60-62  FINISHER (CODA): eight strike rings, one per beat. Each on-beat
 *                        press lands a blow; the eighth ends him.
 *  bars 62-64  VICTORY (the level ends two bars in, under the fireworks)
 *
 * From bar 30 to the end of FORTISSIMO there is no rest of two beats.
 *
 * Shards: 0 (easy) one extra jump on the teleport ledge; 1 (medium) a ring at
 * the apex of the first rail launch; 2 (devious) under the ceiling in
 * FORTISSIMO: hold the thrust a little longer than the beat asks.
 */
import { LevelBuilder } from '../sim/dsl';
import type { Level } from '../sim/level';
import { FINAL_FREQUENCY } from '../songs/final-frequency';
import { stones } from './level-06-glass-circuit';

type Hold = [beat: number, len: number];
type TwinHit = 'f' | 'c' | 'b' | 'f2' | 'c2' | 'b2' | 'f3' | 'c3' | 'b3';

function twin(L: LevelBuilder, ceil: number, hits: Array<[beat: number, hit: TwinHit]>): void {
  for (const [b, h] of hits) {
    const n = h.endsWith('3') ? 3 : h.endsWith('2') ? 2 : 1;
    L.at(b).jump('none');
    if (h[0] === 'f' || h[0] === 'b') L.at(b + 0.5).spike({ count: n });
    if (h[0] === 'c' || h[0] === 'b') L.at(b + 0.5).spike({ y: ceil, dir: -1, count: n });
  }
}

function grind(L: LevelBuilder, b: number, len: number): void {
  L.at(b + 0.5).rail(b + len + 0.5, { y: 1.2 });
  L.at(b + 1).pit(len - 0.5);
  L.at(b).grind(len);
  L.at(b + len + 0.75).spike({ count: 2 });
}

/**
 * A boss bolt dodged by an on-beat jump at `jump` (it lands at the apex, fired
 * 2 beats before the jump). `under` adds a ground hazard below the bolt, which
 * tightens the jump to that hazard's window.
 */
function dodge(L: LevelBuilder, jump: number, under: 'none' | 'spike2' | 'gap' = 'none'): void {
  if (under === 'gap') L.at(jump).jump('gap', { len: 0.8 });
  else L.at(jump).jump(under);
  L.at(jump + 0.5).bolt({ lead: 2.5 });
}

/** FORTISSIMO jet answers per bar: [offset from the bar line, hold length] in beats. */
const P2_HOLDS: Hold[] = [[0, 0.5], [2, 0.5]];

export function buildFinalFrequency(): Level {
  const L = new LevelBuilder({
    id: 'final-frequency',
    name: 'FINAL FREQUENCY',
    song: FINAL_FREQUENCY,
    startMode: 'runner',
    difficulty: 5,
    accent: '#ffcf4a',
    grid: 4,
    endBeat: 256,
  });
  const C = 7;

  // ---------------- INTRO (0-32): one bar to breathe, then no rest
  L.at(8).jump('spike', { hint: true });
  L.at(9).jump('spike2');
  L.at(10).jump('spike2');
  L.at(11.5).jump('spike2');
  L.at(12.5).jump('spike2');
  L.at(13.5).jump('none');
  L.at(13.9).beatBlock(14.1, { ab: 'B', role: 'hazard', h: 0.8 });
  L.at(14.25).beatBlock(14.75, { ab: 'B', role: 'hazard', h: 1.2 }); // dark on 14: run through
  L.at(15).jump('spike2');
  L.at(16).jump('spike2');
  stones(L, 18, 3);               // jumps 17.5 .. 20.5
  L.at(21.5).jump('spike2');
  L.at(22.5).jump('spike');
  L.at(23).teleport(4.6).platform(29.5, { y: 4, h: 0.5, style: 'glass' });
  L.at(24).jump('spike2', { y: 4.5 });
  L.at(25.25).jump('spike2', { y: 4.5 });
  L.at(26.5).jump('spike2', { y: 4.5 });
  L.at(27.5).cue('press', 'jump', { secret: true }); // shard 0
  L.at(28).shard(0, { y: 7.4 });
  L.at(28.5).jump('spike', { y: 4.5 });
  L.at(29.5).teleport(0);
  L.at(30).jump('spike2');
  L.at(31).jump('spike2');

  // ---------------- BUILD (32-64): syncopated TWIN, then short rails
  L.at(32).portal({ twin: true }).corridor(48, C);
  twin(L, C, [
    [33, 'f2'], [34.25, 'c2'], [35.5, 'b2'], [36.75, 'f2'], [38, 'c2'], [39.25, 'b2'], [40.5, 'f2'],
    [41.75, 'c2'], [43, 'b2'], [44.25, 'f2'], [45.5, 'c2'], [46.75, 'b2'],
  ]);
  L.at(48).portal({ twin: false }).speed(1.1);
  L.at(48.25).jump('spike2');
  grind(L, 49.5, 1.5);            // release 51
  L.at(51.75).ring('jump', { y: 7, secret: true }); // shard 1: ring at the launch apex
  L.at(52.25).shard(1, { y: 9.2 });
  L.at(52.75).jump('spike2');
  L.at(54).jump('spike2');
  grind(L, 55, 1.5);              // release 56.5, lands ~58.1
  L.at(58.25).jump('spike2');
  grind(L, 59.5, 1.5);            // release 61, lands ~62.6
  L.at(62.75).jump('spike2');

  // ---------------- DROP 1 (64-112) at 1.2x
  L.at(64).portal({ mode: 'jet' }).speed(1.2).corridor(80, 8);
  const jet: Hold[] = [[64, 1], [65.5, 1], [67, 1.5], [69.5, 1], [71, 1], [72.5, 1.5], [75, 1], [76.5, 1.5], [78.5, 1]];
  for (const [b, len] of jet) L.at(b).hold(len, 'jet', { optional: false });
  L.at(80).portal({ mode: 'runner' });
  L.at(80.5).jump('spike2');
  L.at(81.5).jump('spike2');
  L.at(82.5).jump('spike2');
  stones(L, 84, 3);               // jumps 83.5 .. 86.5
  L.at(87.5).jump('spike2');
  L.at(88).teleport(6, { flip: true }).corridor(96, C);
  L.at(89).jump('spike2', { ceil: C });
  L.at(90).jump('spike2', { ceil: C });
  L.at(91.25).jump('spike2', { ceil: C });
  L.at(92.5).jump('spike', { ceil: C });
  L.at(93.5).jump('spike2', { ceil: C });
  L.at(94.5).teleport(0, { flip: true });
  L.at(95).jump('spike2');
  L.at(96).portal({ twin: true }).corridor(112, C);
  twin(L, C, [
    [97, 'b2'], [98.25, 'f2'], [99.5, 'c2'], [100.75, 'b2'], [102, 'f2'], [103.25, 'c2'], [104.5, 'b2'],
    [105.75, 'f2'], [107, 'c2'], [108.25, 'b2'], [109.5, 'f2'], [110.75, 'c2'],
  ]);

  // ---------------- BREAK (112-128): crushers on the beat. The Conductor arrives.
  L.at(112).portal({ twin: false }).speed(1);
  L.at(112).jump('spike2');
  for (const b of [114, 118, 122]) {
    L.at(b + 0.25).crusher(b + 0.75, { top: 9, bottom: 1.3, every: 4, phase: b, down: 0.5, from: b - 2, to: b + 1 });
  }
  L.at(113).jump('spike2');
  L.at(115).jump('spike2');
  L.at(116).jump('spike2');
  L.at(117).jump('spike2');
  L.at(119).jump('spike2');
  L.at(120).jump('spike2');
  L.at(121).jump('spike2');
  L.at(123).jump('spike2');
  L.at(124).jump('spike2');
  L.at(125).jump('spike2');
  L.at(126.5).jump('spike2');

  // ---------------- THE CONDUCTOR (128-248)
  L.at(128).boss(248, {
    name: 'THE CONDUCTOR',
    phases: [{ beat: 128, name: 'THE CONDUCTOR' }, { beat: 192, name: 'FORTISSIMO' }, { beat: 240, name: 'CODA' }],
    strikes: 8,
  });
  // PHASE 1: four call-and-response phrases. Call (2 bars): the baton fires a
  // bolt on each call beat; each lands 2.5 beats later, at the apex of your
  // jump. Answer (2 bars): play the same rhythm back over the lane. Each call
  // is longer and more syncopated than the last.
  const calls: number[][] = [
    [2, 3, 4, 5, 6, 7],
    [2, 3, 4.25, 5.5, 6.5, 7.5],
    [2, 3.25, 4.5, 5.5, 6.75, 7.75],
    [2, 3.25, 4.25, 5.5, 6.5, 7.5],
  ];
  calls.forEach((rhythm, k) => {
    const c = 128 + 16 * k;
    // the previous answer may run into this bar line: then the phrase opens on its second beat
    if (k === 0 || calls[k - 1][calls[k - 1].length - 1] <= 7) L.at(c).jump('spike2');
    L.at(c + 1).jump('spike2');
    for (const j of rhythm) dodge(L, c + j, k >= 1 ? 'spike2' : 'none');
    if (rhythm[rhythm.length - 1] <= 7) L.at(c + 8).jump('spike2');
    L.at(c + 9).jump('spike2');
    rhythm.forEach((j, i) => {
      const b = c + 8 + j;
      if (k >= 1 && i % 2 === 1) {
        // a lit beat block instead of a spike: the same jump
        L.at(b).jump('none');
        const lit = Math.floor(b + 0.4) % 2 === 0 ? 'A' : 'B';
        L.at(b + 0.4).beatBlock(b + 0.6, { ab: lit, role: 'hazard', h: 0.8 });
      } else L.at(b).jump(k >= 2 ? 'gap' : 'spike2', { len: 0.8 });
    });
  });
  // PHASE 2 FORTISSIMO (192-236) at 1.15x, in JET: every bar, beats 1-2 call
  // (two bolts) and beats 3-4 answer. Each bolt lands where you would be had
  // you not answered: the first under you (thrust on beat 3), the second over
  // you (let go just after). Beats 1-2 you climb back.
  L.at(192).portal({ mode: 'jet' }).speed(1.15).corridor(236, 8);
  const p2: number[] = [];
  for (let m = 0; m < 11; m++) {
    const b = 192 + 4 * m;
    for (const [o, len] of P2_HOLDS) L.at(b + o).hold(len, 'jet', { optional: false });
    p2.push(b);
  }
  L.at(236).portal({ mode: 'runner' });
  // shard 2 (devious): under the ceiling between two answers. Hold the thrust a little longer
  // than the beat asks, then drop back in time for the bolt that follows.
  L.at(213).shard(2, { y: 6.2 });
  // SILENCE (236-240)
  L.at(236).deco('silence', { y: 3 });
  // FINISHER (240-248): eight blows on the beat
  for (let b = 240; b < 248; b++) {
    L.at(b).strike('jump', { y: 0.6, hint: b === 240 });
    L.at(b + 0.5).spike();
  }

  // ---------------- VICTORY (248-256)
  L.at(249).flourish();
  L.at(250.5).flourish();
  L.at(252).flourish();
  L.at(253.5).flourish();

  // ---- fitted geometry
  const tr = L.trace();
  L.hazardLane(68, 78.5, tr, { ceil: 8, slack: 0.42, clear: 1.4, every: 0.125, scale: 0.8 });
  L.gates([74.5], tr, { ceil: 8, gap: 4.2, slack: 0.25 });
  for (const b of p2) {
    // fired on beat 1 and on the and of beat 2, landing on 3-4: under the top of your answer, then over its fall
    L.at(b + 2.75).bolt({ lead: 2.75, y: Math.max(0.45, tr.y(b + 2.75) - 3.0) });
    L.at(b + 3.5).bolt({ lead: 2, y: tr.y(b + 3.5) + 3.1 });
  }
  L.hazardLane(192.5, 235.5, tr, { ceil: 8, slack: 0.4, clear: 1.4, every: 0.125, scale: 0.8 });

  return L.build();
}
