/**
 * The naive reactive player (src/bots/naive.ts): no plan, reacts to what is
 * visible with human timing, jumps gaps at the last moment, ignores the first
 * rings until it has watched two go by. Level 1 must be clearable by it within
 * a few attempts (the first human playtest could not clear it at all).
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getLevel } from '../src/levels/index';
import { naivePlay } from '../src/bots/naive';

test('naive player clears level 1 within 3 attempts (10 players)', () => {
  const L = getLevel('first-spark');
  const att: Array<number | null> = [];
  for (let seed = 1; seed <= 10; seed++) att.push(naivePlay(L, { seed, maxAttempts: 6 }).clearedAt);
  const within3 = att.filter((a) => a !== null && a <= 3).length;
  assert.ok(within3 >= 9, `attempts to clear: ${att.join(',')}`);
});

test('noisy naive player (90 ms sd, 30 ms late) clears level 1 within 10 attempts (>= 16 of 20 players)', () => {
  const L = getLevel('first-spark');
  const att: Array<number | null> = [];
  for (let seed = 1; seed <= 20; seed++) att.push(naivePlay(L, { seed, maxAttempts: 10, params: { sdMs: 90, biasMs: 30 } }).clearedAt);
  assert.ok(att.filter((a) => a !== null).length >= 16, `attempts to clear: ${att.join(',')}`);
});

test('naive player: the first rings in level 1 are not needed (it ignores them and still survives)', () => {
  // ringsBeforeTap: never tap a ring: it must still get past the first 60% of the level
  const L = getLevel('first-spark');
  const r = naivePlay(L, { seed: 3, maxAttempts: 3, params: { ringsBeforeTap: 1e9 } });
  for (const a of r.attempts) assert.ok(a.beat >= L.endBeat * 0.6, `died at beat ${a.beat.toFixed(2)} (${a.cause}, ${a.near}) without tapping rings`);
});

test('naive player clears level 2 within a moderate number of attempts (most players)', () => {
  const L = getLevel('chrome-heartbeat');
  const att: Array<number | null> = [];
  for (let seed = 1; seed <= 6; seed++) att.push(naivePlay(L, { seed, maxAttempts: 30 }).clearedAt);
  assert.ok(att.filter((a) => a !== null).length >= 3, `attempts to clear: ${att.join(',')}`);
});
