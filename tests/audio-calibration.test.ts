/** Tap calibration maths (the click-track wrapper needs a browser). */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clickPCM, computeCalibration } from '../src/audio/calibration';
import { mulberry32 } from '../src/sim/rng';

const clicks = Array.from({ length: 16 }, (_, i) => 1000 + i * 600);

test('recovers a constant offset through jitter', () => {
  const rnd = mulberry32(7);
  const taps = clicks.map((c) => c + 42 + (rnd() - 0.5) * 30);
  const r = computeCalibration(clicks, taps);
  assert.ok(Math.abs(r.offsetMs - 42) < 6, `offset ${r.offsetMs}`);
  assert.ok(r.reliable);
  assert.equal(r.used, 14, 'first two clicks are warm-up');
});

test('negative offsets (anticipating taps) work too', () => {
  const r = computeCalibration(clicks, clicks.map((c) => c - 25));
  assert.equal(r.offsetMs, -25);
  assert.equal(r.spreadMs, 0);
});

test('ignores stray taps, double taps and missed clicks', () => {
  const taps: number[] = [];
  clicks.forEach((c, i) => {
    if (i % 5 === 3) return; // missed
    taps.push(c + 30);
    if (i % 4 === 1) taps.push(c + 30 + 120); // double tap
  });
  taps.push(clicks[8] + 290); // half-way stray: outside the window
  taps.push(clicks[10] - 170); // early flinch: outlier
  const r = computeCalibration(clicks, taps);
  assert.equal(r.offsetMs, 30);
  assert.ok(r.reliable);
  assert.ok(r.rejected >= 4);
});

test('unreliable when there are too few or too scattered taps', () => {
  assert.equal(computeCalibration(clicks, clicks.slice(2, 5).map((c) => c + 10)).reliable, false);
  const rnd = mulberry32(3);
  const wild = computeCalibration(clicks, clicks.map((c) => c + (rnd() - 0.5) * 400));
  assert.equal(wild.reliable, false);
  assert.equal(computeCalibration([], []).used, 0);
});

test('click sound is short with an instant attack', () => {
  const x = clickPCM(48000, true);
  let pk = 0;
  for (const v of x) pk = Math.max(pk, Math.abs(v));
  assert.ok(pk > 0.3 && pk <= 1);
  assert.ok(Math.abs(x[2]) > 0.1 || Math.abs(x[3]) > 0.1 || Math.abs(x[4]) > 0.1 || Math.abs(x[6]) > 0.1);
});
