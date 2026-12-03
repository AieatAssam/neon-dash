/**
 * Level 8: FINAL FREQUENCY (164 BPM, ~94 s). INSANE+. The finale: every
 * mechanic, then the Conductor.
 *
 *  bars  0- 8  INTRO     runner: beat blocks, stepping stones, a teleport ledge
 *  bars  8-12  BUILD     TWIN
 *  bars 12-16  BUILD     1.1x rail chain
 *  bars 16-20  DROP 1    1.2x JET
 *  bars 20-24  DROP 1    runner: stones, a gravity-flip gate onto the ceiling
 *  bars 24-28  DROP 1    TWIN, fast
 *  bars 28-32  BREAK     1.0x crushers slam on the beat: stay down when they fall.
 *                        The Conductor rises on the right.
 *  bars 32-48  BOSS PHASE 1 (THE CONDUCTOR): four call-and-response phrases.
 *                        Call (2 bars): the baton fires bolts on the beat; each
 *                        lands 2.5 beats later, at the apex of your jump.
 *                        Answer (2 bars): you play the same rhythm back over the
 *                        lane. Flourishes on the downbeats sing along.
 *  bars 48-59  BOSS PHASE 2 (FORTISSIMO) 1.15x: every bar, beats 1-2 call and
 *                        beats 3-4 answer; crushers fall on the second beat.
 *  bar  59     SILENCE
 *  bars 60-62  FINISHER (CODA): eight strike rings, one per beat. Each on-beat
 *                        press lands a blow; the eighth ends him.
 *  bars 62-64  VICTORY (the level ends two bars in, under the fireworks)
 *
 * Shards: 0 (easy) one extra jump on the teleport ledge; 1 (medium) a ring at
 * the apex of the first rail launch; 2 (devious) a hidden ring over a bolt
 * dodge in FORTISSIMO.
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

/** A boss bolt dodged by an on-beat jump at `jump` (it lands at the apex, fired 2 beats before the jump). */
function dodge(L: LevelBuilder, jump: number): void {
  L.at(jump).jump('none');
  L.at(jump + 0.5).bolt({ lead: 2.5 });
}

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

  // ---------------- INTRO (0-32)
  L.at(8).jump('spike', { hint: true });
  L.at(9).jump('spike2');
  L.at(10).jump('spike2');
  L.at(11.5).jump('spike2');
  L.at(13).jump('none');
  L.at(13.4).beatBlock(13.6, { ab: 'B', role: 'hazard', h: 0.8 });
  L.at(14.25).beatBlock(14.75, { ab: 'B', role: 'hazard', h: 1.2 }); // dark on 14: run through
  L.at(15).flourish();
  L.at(16).jump('spike2');
  stones(L, 18, 3);               // jumps 17.5 .. 20.5
  L.at(22).jump('spike2');
  L.at(23).teleport(4.6).platform(29.5, { y: 4, h: 0.5, style: 'glass' });
  L.at(24).jump('spike', { y: 4.5 });
  L.at(25.5).jump('spike2', { y: 4.5 });
  L.at(27).jump('spike', { y: 4.5 });
  L.at(28).cue('press', 'jump', { secret: true }); // shard 0
  L.at(28.5).shard(0, { y: 7.4 });
  L.at(29.5).teleport(0);
  L.at(30).jump('spike2');
  L.at(31).jump('spike2');

  // ---------------- BUILD (32-64)
  L.at(32).portal({ twin: true }).corridor(48, C);
  twin(L, C, [
    [33, 'f2'], [34, 'c2'], [35, 'b2'], [36, 'f2'], [37, 'c2'], [38, 'b2'], [39.5, 'f2'], [40.5, 'c2'],
    [41.5, 'b2'], [43, 'f2'], [44, 'c2'], [45, 'b2'], [46, 'f2'], [47, 'c2'],
  ]);
  L.at(48).portal({ twin: false }).speed(1.1);
  L.at(49).jump('spike2');
  grind(L, 50, 2);                // release 52
  L.at(52.75).ring('jump', { y: 7, secret: true }); // shard 1: ring at the launch apex
  L.at(53.25).shard(1, { y: 9.2 });
  grind(L, 54, 2);                // release 56
  L.at(58).jump('spike2');
  grind(L, 59, 3);                // release 62

  // ---------------- DROP 1 (64-112) at 1.2x
  L.at(64).portal({ mode: 'jet' }).speed(1.2).corridor(80, 8);
  const jet: Hold[] = [[64, 1], [65.5, 1], [67, 1.5], [69.5, 1], [71, 1], [72.5, 1.5], [75, 1], [76.5, 1.5]];
  for (const [b, len] of jet) L.at(b).hold(len, 'jet', { optional: false });
  L.at(80).portal({ mode: 'runner' });
  L.at(81).jump('spike2');
  L.at(82).jump('spike2');
  stones(L, 84, 3);               // jumps 83.5 .. 86.5
  L.at(88).teleport(6, { flip: true }).corridor(96, C);
  L.at(89).jump('spike', { ceil: C });
  L.at(90).jump('spike', { ceil: C });
  L.at(91).jump('spike2', { ceil: C });
  L.at(92.5).jump('spike', { ceil: C });
  L.at(93.5).jump('spike', { ceil: C });
  L.at(94.5).teleport(0, { flip: true });
  L.at(95.5).jump('spike2');
  L.at(96).portal({ twin: true }).corridor(112, C);
  twin(L, C, [
    [97, 'b2'], [98, 'f2'], [99, 'c2'], [100, 'b2'], [101.25, 'f2'], [102.25, 'c2'], [103.5, 'b2'],
    [104.5, 'f2'], [105.5, 'c2'], [106.5, 'b2'], [107.75, 'f2'], [108.75, 'c2'], [110, 'b2'], [111, 'f2'],
  ]);

  // ---------------- BREAK (112-128): crushers on the beat. The Conductor arrives.
  L.at(112).portal({ twin: false }).speed(1);
  L.at(113).jump('spike2');
  for (const b of [114, 118, 122]) {
    L.at(b + 0.25).crusher(b + 0.75, { top: 9, bottom: 1.3, every: 4, phase: b, down: 0.5, from: b - 2, to: b + 1 });
  }
  L.at(115).flourish();
  L.at(116).jump('spike2');
  L.at(117).jump('spike2');
  L.at(119).flourish();
  L.at(120).jump('spike2');
  L.at(121).jump('spike2');
  L.at(123).flourish();
  L.at(124).jump('spike2');
  L.at(125).jump('spike2');
  L.at(126).jump('spike2');

  // ---------------- THE CONDUCTOR (128-248)
  L.at(128).boss(248, {
    name: 'THE CONDUCTOR',
    phases: [{ beat: 128, name: 'THE CONDUCTOR' }, { beat: 192, name: 'FORTISSIMO' }, { beat: 240, name: 'CODA' }],
    strikes: 8,
  });
  // PHASE 1: call (2 bars of bolts) and answer (2 bars: play it back)
  const calls: number[][] = [[2, 3, 4, 6], [2, 3, 4.5, 5.5, 6.5], [2, 3, 4, 5, 6, 7], [2, 3.5, 4.5, 5.5, 6.5, 7.5]];
  const answer: Array<'spike' | 'spike2' | 'spike3' | 'saw'> = ['spike2', 'spike2', 'spike2', 'spike2'];
  calls.forEach((rhythm, k) => {
    const c = 128 + 16 * k;
    L.at(c).jump('spike2');
    for (const j of rhythm) dodge(L, c + j);
    L.at(c + 9).jump('spike2');
    rhythm.forEach((j, i) => {
      const b = c + 8 + j;
      if (k >= 2 && i % 2 === 1) {
        // a lit beat block instead of a spike: the same jump
        L.at(b).jump('none');
        const lit = Math.floor(b) % 2 === 0 ? 'A' : 'B';
        L.at(b + 0.4).beatBlock(b + 0.6, { ab: lit, role: 'hazard', h: 0.8 });
      } else L.at(b).jump(answer[k]);
    });
  });
  // PHASE 2 (192-236) at 1.15x: beats 1-2 call, beats 3-4 answer, every bar
  L.at(192).speed(1.15);
  for (let m = 0; m < 11; m++) {
    const b = 192 + 4 * m;
    if (m > 0) L.at(b).jump('spike2');
    if (m % 2 === 1) L.at(b + 1.25).crusher(b + 1.75, { top: 9, bottom: 1.3, every: 4, phase: b + 1, down: 0.5, from: b - 1, to: b + 2 });
    dodge(L, b + 2);
    if (m === 3 || m === 7) {
      // a high bolt: stay on the ground
      L.at(b + 3.5).bolt({ lead: 2.5, y: 2.1 });
    } else dodge(L, b + 3);
  }
  L.at(210.5).ring('jump', { y: 2.8, secret: true }); // shard 2: a hidden ring over a dodge
  L.at(211).shard(2, { y: 5.1 });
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
  L.hazardLane(68, 79.5, tr, { ceil: 8, slack: 0.42, clear: 1.4, every: 0.125, scale: 0.8 });
  L.gates([74.5], tr, { ceil: 8, gap: 4.2, slack: 0.25 });

  return L.build();
}
