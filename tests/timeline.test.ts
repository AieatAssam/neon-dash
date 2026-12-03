import test from 'node:test';
import assert from 'node:assert/strict';
import { beatAtTime, beatAtX, buildTimeline, speedAtBeat, timeAtBeat, xAtBeat, xAtTime } from '../src/sim/timeline';
import { TILES_PER_BEAT } from '../src/sim/constants';

test('beat <-> time round trip with offset', () => {
  const tl = buildTimeline(128, 0.25, []);
  for (const b of [0, 1, 7.5, 100]) assert.ok(Math.abs(beatAtTime(tl, timeAtBeat(tl, b)) - b) < 1e-9);
  assert.equal(timeAtBeat(tl, 0), 0.25);
  assert.ok(Math.abs(timeAtBeat(tl, 128) - (0.25 + 60)) < 1e-9);
});

test('x is piecewise linear in beats and continuous across speed changes', () => {
  const tl = buildTimeline(120, 0, [{ beat: 8, mult: 1.5 }, { beat: 16, mult: 0.8 }]);
  assert.equal(xAtBeat(tl, 8), 8 * TILES_PER_BEAT);
  assert.equal(xAtBeat(tl, 16), 8 * TILES_PER_BEAT + 8 * TILES_PER_BEAT * 1.5);
  assert.ok(Math.abs(xAtBeat(tl, 20) - (xAtBeat(tl, 16) + 4 * TILES_PER_BEAT * 0.8)) < 1e-9);
  assert.equal(speedAtBeat(tl, 7.99), 1);
  assert.equal(speedAtBeat(tl, 8), 1.5);
  // continuity
  assert.ok(Math.abs(xAtBeat(tl, 8 - 1e-9) - xAtBeat(tl, 8)) < 1e-6);
  // inverse
  for (const b of [0.5, 9.25, 18, 30]) assert.ok(Math.abs(beatAtX(tl, xAtBeat(tl, b)) - b) < 1e-9);
  // x as a function of song time
  assert.ok(Math.abs(xAtTime(tl, 5) - xAtBeat(tl, 10)) < 1e-9);
});

test('objects authored in beats keep their beat at any speed', () => {
  const slow = buildTimeline(140, 0, [{ beat: 4, mult: 0.8 }]);
  const fast = buildTimeline(140, 0, [{ beat: 4, mult: 1.6 }]);
  for (const b of [6, 10, 33.5]) {
    assert.ok(Math.abs(beatAtX(slow, xAtBeat(slow, b)) - b) < 1e-9);
    assert.ok(Math.abs(beatAtX(fast, xAtBeat(fast, b)) - b) < 1e-9);
  }
});
