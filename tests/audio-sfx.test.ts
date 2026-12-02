/** SFX rendering and the in-key SFX director. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { renderSfxPCM, SFX_NAMES, SfxDirector } from '../src/audio/sfx';
import { chordTones } from '../src/audio/synth/theory';
import { SONGS } from '../src/songs/index';
import type { SfxName } from '../src/audio/types';

const SR = 48000;

test('every SFX renders: finite, <= 0 dBFS, instant attack, short', () => {
  const long: Partial<Record<SfxName, number>> = { complete: 1.7, overdrive: 1, combo4: 0.8 };
  for (const name of SFX_NAMES) {
    const x = renderSfxPCM(name, SR);
    let pk = 0;
    let first = -1;
    for (let i = 0; i < x.length; i++) {
      assert.ok(Number.isFinite(x[i]), `${name} NaN`);
      const a = Math.abs(x[i]);
      if (a > pk) pk = a;
    }
    for (let i = 0; i < x.length; i++) if (Math.abs(x[i]) > pk * 0.1) { first = i; break; }
    assert.ok(pk <= 1 && pk > 0.05, `${name} peak ${pk}`);
    assert.ok(x.length / SR <= (long[name] ?? 0.6), `${name} too long`);
    // judged/movement SFX must be audible within ~5 ms so they feel on time
    if (!['portal', 'overdrive', 'speed', 'dash', 'complete', 'mode'].includes(name)) assert.ok(first / SR < 0.005, `${name} attack at ${(first / SR * 1000).toFixed(1)} ms`);
    assert.ok(Math.abs(x[x.length - 1]) < 1e-3, `${name} ends with a click`);
  }
  const death = renderSfxPCM('death', SR);
  assert.ok(death.length / SR <= 0.35, 'death stays short');
});

test('director pitches tonal SFX onto the playing chord', () => {
  const chart = SONGS['voltage-alley']; // A minor: Am F C G
  const d = new SfxDirector();
  const bar = (b: number) => (b * 4 * 60) / chart.bpm + 0.01;
  for (let b = 0; b < 4; b++) {
    const shift = d.pitchFor('ok', chart, bar(b));
    const rootPc = (chart.rootMidi + chordTones(chart, b)[0]) % 12;
    assert.equal((((9 + shift) % 12) + 12) % 12, rootPc, `bar ${b}`);
    assert.ok(shift >= -6 && shift <= 5);
  }
  assert.equal(d.pitchFor('ui', chart, bar(1)), 0, 'UI sounds are not retuned');
  assert.equal(d.pitchFor('ok', null, 0), 0, 'no chart, no shift');
});

test('consecutive PERFECTs climb the chord arpeggio; a GREAT resets it', () => {
  const chart = SONGS['first-spark']; // F major
  const d = new SfxDirector();
  const t = 0.01;
  const tones = chordTones(chart, 0);
  const ladder = [0, 1, 2, 3, 4, 5].map(() => d.pitchFor('perfect', chart, t));
  for (let i = 1; i < 5; i++) assert.ok(ladder[i] > ladder[i - 1], `rises: ${ladder.join(',')}`);
  assert.equal(ladder[5], ladder[4], 'caps at the top');
  for (const s of ladder) {
    const pc = ((((9 + s) % 12) + 12) % 12);
    assert.ok(tones.map((x) => (chart.rootMidi + x) % 12).includes(pc), `perfect lands on a chord tone (${s})`);
    assert.ok(s >= -15 && s <= 12, 'playback rate stays sane');
  }
  d.pitchFor('great', chart, t);
  assert.equal(d.pitchFor('perfect', chart, t), ladder[0], 'ladder restarts');
});
