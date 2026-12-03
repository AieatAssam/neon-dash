/** SFX rendering and the in-key SFX director. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ALL_SFX_NAMES, EVENT_SFX_NAMES, renderSfxPCM, SFX_NAMES, SfxDirector } from '../src/audio/sfx';
import { chordTones } from '../src/audio/synth/theory';
import { SONGS } from '../src/songs/index';
import type { SfxName } from '../src/audio/types';

const SR = 48000;

test('every SFX renders: finite, <= 0 dBFS, instant attack, short', () => {
  const long: Partial<Record<SfxName, number>> = {
    complete: 1.7, overdrive: 1, combo4: 0.8,
    flawless: 1.5, streak50: 1, streak100: 1.6, bossTelegraph: 0.8, bossAttack: 0.9, bossHit: 1, bossPhase: 1.8, bossDefeat: 2.9, streak25: 0.7,
  };
  assert.equal(new Set(ALL_SFX_NAMES).size, SFX_NAMES.length + EVENT_SFX_NAMES.length, 'no duplicate SFX names');
  for (const name of ALL_SFX_NAMES) {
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
  // boss SFX are heavy: real low end and loud
  for (const name of ['bossHit', 'bossAttack', 'bossPhase', 'bossDefeat'] as SfxName[]) {
    const x = renderSfxPCM(name, SR);
    let lo = 0;
    let all = 0;
    let z = 0;
    const a = Math.exp((-2 * Math.PI * 150) / SR);
    for (let i = 0; i < x.length; i++) {
      z = x[i] + a * (z - x[i]);
      lo += z * z;
      all += x[i] * x[i];
    }
    assert.ok(lo / all > 0.2, `${name} low-end share ${(lo / all).toFixed(2)}`);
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

test('wave 2 event SFX are tonal where musical: the director retunes them onto the chord', () => {
  const chart = SONGS['final-frequency'];
  const d = new SfxDirector();
  const t = (60 / chart.bpm) * 4 + 0.01; // bar 1
  const rootPc = (chart.rootMidi + chordTones(chart, 1)[0]) % 12;
  for (const n of ['flawless', 'streak10', 'streak100', 'bossHit', 'bossPhase', 'bossDefeat', 'twin', 'beatBlock'] as SfxName[]) {
    const shift = d.pitchFor(n, chart, t);
    assert.equal((((9 + shift) % 12) + 12) % 12, rootPc, `${n} lands on the chord root`);
  }
  assert.equal(d.pitchFor('teleport', chart, t), 0, 'noise-like SFX are not retuned');
});

test('SFX packs: every Locker pack is real, renders its own jump/land, and the engine can switch to it', async () => {
  const { SFX_PACK_IDS, isSfxPack } = await import('../src/audio/sfx');
  const { SFX_PACKS } = await import('../src/app/cosmetics');
  for (const c of SFX_PACKS) assert.ok(isSfxPack(c.id), `Locker pack ${c.id} has no sounds`);
  assert.ok(SFX_PACK_IDS.length >= 3);
  for (const pack of SFX_PACK_IDS) {
    for (const name of ['jump', 'land'] as SfxName[]) {
      const x = renderSfxPCM(name, SR, undefined, pack);
      let pk = 0;
      let first = -1;
      for (let i = 0; i < x.length; i++) { assert.ok(Number.isFinite(x[i])); pk = Math.max(pk, Math.abs(x[i])); }
      for (let i = 0; i < x.length; i++) if (Math.abs(x[i]) > pk * 0.1) { first = i; break; }
      assert.ok(pk > 0.05 && pk <= 1, `${pack}/${name} peak ${pk}`);
      assert.ok(x.length / SR <= 0.15 && first / SR < 0.005, `${pack}/${name} short with an instant attack`);
      assert.ok(Math.abs(x[x.length - 1]) < 1e-3, `${pack}/${name} ends with a click`);
      if (pack !== 'classic') {
        const base = renderSfxPCM(name, SR);
        assert.ok(x.length !== base.length || x.some((v, i) => Math.abs(v - base[i]) > 1e-3), `${pack}/${name} differs from classic`);
      }
    }
  }
  const { AudioEngine } = await import('../src/audio/engine');
  assert.equal(typeof (AudioEngine.prototype as unknown as { setSfxPack?: unknown }).setSfxPack, 'function');
});
