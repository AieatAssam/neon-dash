/**
 * Rules from the first human playtest (a new player on a phone could not
 * clear level 1): gaps are fair to a last-moment jump, level 1 teaches one
 * verb at a time before it is required, and there is no fork or optional
 * clutter in its first 60%.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getLevel } from '../src/levels/index';
import { checkPits } from '../src/sim/validate';
import { Run } from '../src/sim/run';
import { timeAtBeat } from '../src/sim/timeline';

for (const id of ['first-spark', 'chrome-heartbeat', 'voltage-alley']) {
  test(`${id}: every gap is fair (a plain jump up to the very edge clears it; pad gaps are plainly unjumpable)`, () => {
    const pits = checkPits(getLevel(id));
    const bad = pits.filter((p) => !p.ok);
    assert.deepEqual(bad.map((p) => `${p.beat.toFixed(2)}: ${p.reason}`), []);
    assert.ok(pits.some((p) => p.kind === 'walk-up'), 'has walk-up pits to check');
  });
}

const L1 = getLevel('first-spark');
const cutoff = L1.endBeat * 0.6;

test('first-spark: one verb at a time (spikes, chains, pad, ring), each repeated before it is combined', () => {
  const first = (pred: (o: { kind: string }) => boolean) => Math.min(...L1.objects.filter(pred).map((o) => o.beat));
  const firstSpikeCue = L1.cues.find((c) => c.action === 'jump')!.beat;
  const firstPad = first((o) => o.kind === 'pad');
  const firstRing = first((o) => o.kind === 'ring');
  const firstPit = first((o) => o.kind === 'pit');
  assert.ok(firstSpikeCue < firstPit && firstPit < firstPad && firstPad < firstRing, `order: jump ${firstSpikeCue}, pit ${firstPit}, pad ${firstPad}, ring ${firstRing}`);
  // at least 6 plain spike jumps before anything else
  assert.ok(L1.cues.filter((c) => c.action === 'jump' && c.beat < firstPit).length >= 6);
  // pads twice before a ring; the first three rings: one each, after a pad, over safe floor
  assert.ok(L1.objects.filter((o) => o.kind === 'pad' && o.beat < firstRing).length >= 2);
  const rings = L1.objects.filter((o) => o.kind === 'ring' && !L1.cues.some((c) => c.secret && Math.abs(c.beat - o.beat) < 1e-6)).sort((a, b) => a.beat - b.beat);
  const pits = L1.objects.filter((o) => o.kind === 'pit') as Array<{ x: number; w: number }>;
  for (const r of rings.slice(0, 3)) {
    assert.ok(!pits.some((p) => p.x < (r as { x: number }).x + 12 && p.x + p.w > (r as { x: number }).x - 4), `ring at ${r.beat} over safe floor`);
  }
});

test('first-spark: missing the first rings never kills (no ring press at all before the drop)', () => {
  const run = new Run(L1, { record: false });
  // a player who presses on every jump cue but never on a ring
  for (const c of L1.cues) {
    if (c.edge !== 'press' || c.action !== 'jump' || c.secret || c.optional) continue;
    run.input(true, c.t);
    run.input(false, c.t + 0.1);
  }
  run.advanceTo(timeAtBeat(L1.timeline, cutoff));
  assert.equal(run.state.status, 'running', `died at beat ${run.state.beat.toFixed(2)} (${run.state.deathCause})`);
});

test('first-spark: no fork, nothing optional or decorative-interactive in the first 60%', () => {
  const early = L1.cues.filter((c) => c.beat < cutoff);
  assert.deepEqual(early.filter((c) => c.optional || c.style || c.secret).map((c) => c.beat), [], 'optional/style/secret cues');
  const high = L1.objects.filter((o) => o.beat < cutoff && o.kind === 'block' && (o as { y: number }).y >= 2);
  assert.deepEqual(high.map((o) => o.beat), [], 'raised roads (forks)');
  assert.ok(!L1.objects.some((o) => o.beat < cutoff && (o.kind === 'beatblock' || o.kind === 'shard')), 'beat blocks / shards');
});

test('forgiveness works at edges: coyote jump after walking off, buffered press before landing', () => {
  const L = getLevel('first-spark');
  const tl = L.timeline;
  // coyote: walk off the pit edge at beat 41 (no cue press), press 60 ms after the feet leave the floor
  const pit = L.objects.find((o) => o.kind === 'pit' && o.beat > 40)! as unknown as { x: number };
  const run = new Run(L, { record: false });
  for (const c of L.cues) if (c.beat < 40 && c.edge === 'press' && !c.secret && !c.optional) { run.input(true, c.t); run.input(false, c.t + 0.1); }
  let tOff = -1;
  while (run.state.status === 'running' && run.state.t < timeAtBeat(tl, 42.5)) {
    run.stepOnce();
    if (tOff < 0 && run.state.x - 0.45 >= pit.x) tOff = run.state.t;
    if (tOff > 0 && run.state.t >= tOff + 0.06) { run.input(true, run.state.t); run.input(false, run.state.t + 0.1); tOff = 1e9; }
  }
  assert.equal(run.state.status, 'running', 'a press 60 ms after leaving the edge still jumps (coyote)');
  // buffer: in a chain, press 120 ms before landing: it jumps on touchdown
  const r2 = new Run(L, { record: false });
  for (const c of L.cues) if (c.beat < 32 && c.edge === 'press' && !c.secret && !c.optional) { r2.input(true, c.t); r2.input(false, c.t + 0.1); }
  r2.input(true, timeAtBeat(tl, 32)); r2.input(false, timeAtBeat(tl, 32) + 0.1);
  r2.input(true, timeAtBeat(tl, 33) - 0.12); r2.input(false, timeAtBeat(tl, 33) - 0.02);
  r2.advanceTo(timeAtBeat(tl, 33.2));
  const jumps = r2.drainEvents().filter((e) => e.type === 'jump' && e.t > timeAtBeat(tl, 32.9));
  assert.equal(jumps.length, 1, 'the buffered press jumps on landing');
});
