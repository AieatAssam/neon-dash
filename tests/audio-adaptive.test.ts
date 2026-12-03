/**
 * Wave 2 music checks by measurement: boss call/answer contrast, twin-signal
 * L/R alternation, the overdrive layer, level-select previews, menu
 * ambience, memory budget and long-track beat accuracy in low quality.
 * Run: npx tsx --test tests/audio-*.test.ts
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ambienceLength, renderAmbiencePCM } from '../src/audio/ambience';
import { previewBars, previewChart, renderMain, renderOverdrive, renderHype } from '../src/audio/synth/neon';
import { SONGS } from '../src/songs/index';
import { chartDurationSec } from '../src/sim/song';
import { bandEnergy, beatFlux, beatSample, countNaN, db, peak, rms } from './audio-analysis';

const SR = 44100;
const FF = SONGS['final-frequency'];

function mainOf(id: string, sr = SR): { L: Float32Array; R: Float32Array; n: number } {
  const chart = SONGS[id];
  const n = Math.ceil((chartDurationSec(chart) + (4 * 60) / chart.bpm) * sr);
  const [L, R] = renderMain(chart, { id: 'main', channels: 2, sampleRate: sr }, n);
  return { L, R, n };
}

let ff: { L: Float32Array; R: Float32Array; n: number } | null = null;
const ffMain = () => (ff ??= mainOf('final-frequency'));

function mono(L: Float32Array, R: Float32Array): Float32Array {
  const m = new Float32Array(L.length);
  for (let i = 0; i < m.length; i++) m[i] = (L[i] + R[i]) * 0.5;
  return m;
}

const bars = (chart: typeof FF, a: number, b: number, sr = SR): [number, number] => [beatSample(chart, a * 4, sr), beatSample(chart, b * 4, sr)];

test('final-frequency: the boss sections are where the level designer expects them', () => {
  const names = FF.sections.map((s) => `${s.name} ${s.startBar}-${s.endBar}`);
  assert.deepEqual(names, [
    'INTRO 0-8', 'BUILD 8-16', 'DROP 1 16-28', 'BREAK 28-32', 'BOSS PHASE 1 32-48', 'BOSS PHASE 2 48-59', 'SILENCE 59-60', 'FINISHER 60-62', 'VICTORY 62-72',
  ]);
  assert.equal(FF.bpm, 164);
  const d = chartDurationSec(FF);
  assert.ok(d >= 100 && d <= 115, `${d.toFixed(1)} s`);
});

test('final-frequency BOSS PHASE 1: lead-band (0.7-3.5 kHz) energy high in call bars, low in answer bars', () => {
  const { L, R } = ffMain();
  const m = mono(L, R);
  const ratios: number[] = [];
  for (let b = 32; b < 48; b += 4) {
    const call = bandEnergy(m, SR, ...bars(FF, b, b + 2), 700, 3500);
    const ans = bandEnergy(m, SR, ...bars(FF, b + 2, b + 4), 700, 3500);
    ratios.push(10 * Math.log10(call / ans));
  }
  console.log(`  call/answer lead-band ratio per 4 bars: ${ratios.map((x) => x.toFixed(1)).join(', ')} dB`);
  for (const r of ratios) assert.ok(r >= 6, `boss call only ${r.toFixed(1)} dB over its answer`);
});

test('final-frequency BOSS PHASE 2: half-bar exchanges (call on beats 1-2, drums on 3-4)', () => {
  const { L, R } = ffMain();
  const m = mono(L, R);
  const ratios: number[] = [];
  for (let b = 48; b < 59; b++) {
    const a0 = beatSample(FF, b * 4, SR);
    const a1 = beatSample(FF, b * 4 + 2, SR);
    const a2 = beatSample(FF, b * 4 + 4, SR);
    ratios.push(10 * Math.log10(bandEnergy(m, SR, a0, a1, 700, 3500) / bandEnergy(m, SR, a1, a2, 700, 3500)));
  }
  const med = [...ratios].sort((x, y) => x - y)[ratios.length >> 1];
  console.log(`  phase 2 call/answer median ${med.toFixed(1)} dB (min ${Math.min(...ratios).toFixed(1)})`);
  assert.ok(med >= 4, `phase 2 call/answer median ${med.toFixed(1)} dB`);
  assert.ok(Math.min(...ratios) >= 2, 'every phase 2 bar exchanges');
});

test('final-frequency: SILENCE is a near-silent fake-out with a tick on every beat; FINISHER hits on the beats', () => {
  const { L, R } = ffMain();
  const m = mono(L, R);
  const [s0, s1] = bars(FF, 59, 60);
  const [d0, d1] = bars(FF, 48, 59);
  const [f0, f1] = bars(FF, 60, 62);
  const sil = db(rms(m, s0, s1));
  const boss = db(rms(m, d0, d1));
  const fin = db(rms(m, f0, f1));
  console.log(`  BOSS PHASE 2 ${boss.toFixed(1)} dB, SILENCE ${sil.toFixed(1)} dB, FINISHER ${fin.toFixed(1)} dB`);
  assert.ok(sil < boss - 15, 'the silence is >= 15 dB under the boss fight');
  assert.ok(fin > boss - 1.5, 'the finisher is as big as the fight');
  for (const o of beatFlux(m, FF, SR, 59 * 4, 62 * 4)) {
    assert.ok(Math.abs(o.errMs) <= 2 && o.salience >= 2, `beat ${o.beat}: ${o.errMs.toFixed(2)} ms, salience ${o.salience.toFixed(1)}`);
    assert.ok(o.dominance >= 1.2, `beat ${o.beat} dominance ${o.dominance.toFixed(2)}`);
  }
});

test('twin-signal: the two lead voices alternate left / right', () => {
  const chart = SONGS['twin-signal'];
  const { L, R } = mainOf('twin-signal');
  // drops: half-bar exchanges (call left on beats 1-2, answer right on 3-4)
  let right = 0;
  let tot = 0;
  const call: number[] = [];
  const ans: number[] = [];
  for (const s of chart.sections.filter((x) => x.kind === 'drop')) {
    for (let b = s.startBar; b < s.endBar; b++) {
      for (const h of [0, 1]) {
        const a = beatSample(chart, b * 4 + h * 2, SR);
        const e = beatSample(chart, b * 4 + h * 2 + 2, SR);
        const lr = 10 * Math.log10(bandEnergy(L, SR, a, e, 400, 4000) / bandEnergy(R, SR, a, e, 400, 4000));
        (h ? ans : call).push(lr);
        if ((h === 0 && lr > 0) || (h === 1 && lr < 0)) right++;
        tot++;
      }
    }
  }
  const avg = (x: number[]) => x.reduce((p, q) => p + q, 0) / x.length;
  console.log(`  drops: call halves L/R ${avg(call).toFixed(1)} dB, answer halves ${avg(ans).toFixed(1)} dB, ${right}/${tot} on the right side`);
  assert.ok(avg(call) > 2 && avg(ans) < -2, 'call left, answer right');
  assert.ok(right / tot >= 0.85, `alternation holds in ${right}/${tot} half bars`);
  // SIGNAL verse: one voice per bar
  const sig = chart.sections.find((x) => x.name === 'SIGNAL')!;
  let ok = 0;
  for (let b = sig.startBar; b < sig.endBar; b++) {
    const [a, e] = bars(chart, b, b + 1);
    const lr = bandEnergy(L, SR, a, e, 400, 4000) / bandEnergy(R, SR, a, e, 400, 4000);
    if ((b - sig.startBar) % 2 === 0 ? lr > 1 : lr < 1) ok++;
  }
  assert.ok(ok >= 7, `SIGNAL alternates per bar (${ok}/8)`);
});

test('overdrive layer: opens up the drops, silent in SILENCE and the boss call/answer', () => {
  const chart = FF;
  const sr = 22050;
  const n = Math.ceil((chartDurationSec(chart) + 1.5) * sr);
  const [od] = renderOverdrive(chart, { id: 'overdrive', channels: 1, sampleRate: sr }, n);
  const [hy] = renderHype(chart, { id: 'hype', channels: 1, sampleRate: sr }, n);
  const [d0, d1] = bars(chart, 16, 28, sr);
  const [s0, s1] = bars(chart, 59, 60, sr);
  const drop = db(rms(od, d0, d1));
  // the silent bar: no layer content beyond decaying tails from the bar before
  const half = Math.round((s1 - s0) / 2);
  const silOd = db(rms(od, s0 + half, s1));
  const silHy = db(rms(hy, s0 + half, s1));
  console.log(`  overdrive drop ${drop.toFixed(1)} dB, SILENCE overdrive ${silOd.toFixed(1)} dB, hype ${silHy.toFixed(1)} dB`);
  assert.ok(drop > -36, 'overdrive layer audible in drops');
  assert.ok(silOd < drop - 25 && silHy < -45, 'layers keep the silence silent');
  assert.equal(countNaN(od), 0);
});

test('level-select previews: ~10 s seamless loops of the drop, beat-accurate, cheap', () => {
  const sr = 22050;
  for (const chart of Object.values(SONGS)) {
    const pc = previewChart(chart);
    const N = Math.round(chartDurationSec(pc) * sr);
    const dur = N / sr;
    assert.ok(dur >= 5.8 && dur <= 16, `${chart.id} preview ${dur.toFixed(1)} s`);
    assert.equal(pc.lengthBars, previewBars(chart));
    const t0 = performance.now();
    const [L, R] = renderMain(pc, { id: 'main', channels: 2, sampleRate: sr }, 2 * N);
    const ms = performance.now() - t0;
    assert.ok(ms < 1500, `${chart.id} preview render ${ms.toFixed(0)} ms`);
    for (let i = 0; i < 1000; i++) assert.equal(L[N + i], L[i], `${chart.id} loop seam`);
    assert.ok(peak(L) <= 0.8 && countNaN(R) === 0);
    const m = mono(L.subarray(0, N), R.subarray(0, N));
    for (const o of beatFlux(m, pc, sr, 1, pc.lengthBars * 4 - 1)) assert.ok(Math.abs(o.errMs) <= 2.5 && o.salience >= 2, `${chart.id} preview beat ${o.beat}`);
    // memory: one preview is a few MB at most
    assert.ok(N * 2 * 4 < 3e6, `${chart.id} preview ${(N * 8 / 1e6).toFixed(1)} MB`);
  }
});

test('menu ambience: a seamless, quiet 20 s loop rendered cheaply', () => {
  const t0 = performance.now();
  const [L, R] = renderAmbiencePCM();
  const ms = performance.now() - t0;
  const N = ambienceLength();
  console.log(`  ambience: ${(N / 22050).toFixed(1)} s, render ${ms.toFixed(0)} ms, ${((N * 8) / 1e6).toFixed(1)} MB`);
  assert.equal(L.length, N);
  assert.ok(ms < 1500, `ambience render ${ms.toFixed(0)} ms`);
  assert.equal(countNaN(L) + countNaN(R), 0);
  assert.ok(peak(L) <= 0.5 + 1e-6 && peak(R) <= 0.5 + 1e-6 && rms(L) > 0.02, 'quiet but present');
  // seam: the wrap step is no bigger than typical sample-to-sample steps
  let maxStep = 0;
  for (let i = 1; i < N; i++) maxStep = Math.max(maxStep, Math.abs(L[i] - L[i - 1]));
  assert.ok(Math.abs(L[0] - L[N - 1]) <= maxStep, 'no click at the loop seam');
});

test('memory budget: the longest charts stay within the per-chart stem budget', () => {
  for (const id of ['final-frequency', 'afterhours']) {
    const chart = SONGS[id];
    const dur = chartDurationSec(chart) + (4 * 60) / chart.bpm;
    const hi = dur * (44100 * 2 + 24000 + 22050) * 4;
    const lo = dur * (22050 * 2 + 16000 + 16000) * 4;
    console.log(`  ${id}: ${dur.toFixed(1)} s, stems ${(hi / 1e6).toFixed(1)} MB high / ${(lo / 1e6).toFixed(1)} MB low`);
    assert.ok(hi < 62e6 && lo < 36e6, `${id} stems ${(hi / 1e6).toFixed(1)} MB`);
  }
});

test('final-frequency in low quality: every beat still on the grid', () => {
  const chart = FF;
  const sr = 22050;
  const n = Math.ceil((chartDurationSec(chart) + 1.5) * sr);
  const [L, R] = renderMain(chart, { id: 'main', channels: 2, sampleRate: sr }, n);
  const m = mono(L, R);
  for (const o of beatFlux(m, chart, sr, 0, chart.lengthBars * 4)) assert.ok(Math.abs(o.errMs) <= 2.5, `low quality beat ${o.beat} off by ${o.errMs.toFixed(2)} ms`);
});
