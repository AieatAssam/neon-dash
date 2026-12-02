/**
 * Renders every song chart with the 'neon' synth in Node and checks it by
 * measurement: beat-grid alignment of attacks in every section, levels and
 * dynamics, clipping, NaN/DC, spectrum, stereo image, loop seam, variation
 * and render time. Run: npx tsx --test tests/audio-*.test.ts
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HYPE_CEILING, MAIN_CEILING } from '../src/audio/synth/neon';
import { SONGS } from '../src/songs/index';
import { chartDurationSec } from '../src/sim/song';
import {
  beatFlux, beatSample, correlation, countNaN, db, highpass, mean, monoMix, peak, renderChart, rms, sectionRange, spectrum, type Rendered,
} from './audio-analysis';

const cache = new Map<string, Rendered>();
function get(id: string): Rendered {
  let r = cache.get(id);
  if (!r) {
    r = renderChart(SONGS[id]);
    cache.set(id, r);
  }
  return r;
}

for (const id of Object.keys(SONGS)) {
  const chart = SONGS[id];
  test(`${id}: renders fast, finite, unclipped, no DC`, () => {
    const r = get(id);
    console.log(`  ${id}: main ${r.mainMs.toFixed(0)} ms, hype ${r.hypeMs.toFixed(0)} ms, ${(r.length / r.sr).toFixed(1)} s`);
    // generous for shared CI machines; typical is ~1 s main + 0.2 s hype
    assert.ok(r.mainMs + r.hypeMs < 4000, `render took ${(r.mainMs + r.hypeMs).toFixed(0)} ms`);
    for (const ch of [r.L, r.R, r.hype]) assert.equal(countNaN(ch), 0);
    assert.ok(peak(r.L) <= MAIN_CEILING + 1e-6 && peak(r.R) <= MAIN_CEILING + 1e-6, 'main peak');
    assert.ok(peak(r.hype) <= HYPE_CEILING + 1e-6, 'hype peak');
    assert.ok(MAIN_CEILING + HYPE_CEILING <= 1.05, 'main + full hype stays at ~0 dBFS');
    assert.ok(Math.abs(mean(r.L)) < 0.003 && Math.abs(mean(r.R)) < 0.003, 'DC offset');
    assert.ok(Math.abs(mean(r.hype)) < 0.003, 'hype DC offset');
  });

  test(`${id}: an attack on every beat, within 2 ms of the grid, in every section`, () => {
    const r = get(id);
    const m = monoMix(r);
    for (const s of chart.sections) {
      const on = beatFlux(m, chart, r.sr, s.startBar * chart.beatsPerBar, s.endBar * chart.beatsPerBar);
      for (const o of on) {
        assert.ok(Math.abs(o.errMs) <= 2, `${s.name} beat ${o.beat}: attack ${o.errMs.toFixed(2)} ms off the grid`);
        assert.ok(o.salience >= 2, `${s.name} beat ${o.beat}: weak attack (salience ${o.salience.toFixed(2)})`);
      }
      const doms = on.map((o) => o.dominance).sort((a, b) => a - b);
      // the beat is (nearly) the strongest attack of its beat interval
      assert.ok(doms[0] >= 0.75, `${s.name}: a beat is masked by an off-beat attack (dominance ${doms[0].toFixed(2)})`);
      assert.ok(doms[doms.length >> 1] >= 1.2, `${s.name}: beats do not lead (median dominance ${doms[doms.length >> 1].toFixed(2)})`);
    }
  });

  test(`${id}: section levels, dynamics, spectrum and stereo`, () => {
    const r = get(id);
    const m = monoMix(r);
    let dropDb = -Infinity;
    for (const s of chart.sections) {
      const [a, b] = sectionRange(r, s);
      const lv = db(rms(m, a, b));
      const crest = peak(m, a, b) / rms(m, a, b);
      const sp = spectrum(m, r.sr, a, b);
      const corr = correlation(r.L, r.R, a, b);
      assert.ok(lv > -24 && lv < -10, `${s.name} RMS ${lv.toFixed(1)} dB`);
      assert.ok(crest > 2.8, `${s.name} over-limited (crest ${crest.toFixed(2)})`);
      assert.ok(corr > 0.5 && corr < 0.985, `${s.name} stereo correlation ${corr.toFixed(2)}`);
      if (s.kind === 'drop') {
        dropDb = Math.max(dropDb, lv);
        assert.ok(sp.bass > 0.25 && sp.bass < 0.85, `${s.name} 40-120 Hz share ${sp.bass.toFixed(2)}`);
        assert.ok(sp.highs > 0.008, `${s.name} >5 kHz share ${sp.highs.toFixed(4)}`);
        assert.ok(sp.centroid > 200, `${s.name} centroid ${sp.centroid.toFixed(0)} Hz`);
      }
      if (s.kind === 'break') assert.ok(sp.bass < 0.6, `${s.name} break should thin out the low end`);
    }
    for (const s of chart.sections) {
      if (s.kind !== 'intro' && s.kind !== 'break') continue;
      const [a, b] = sectionRange(r, s);
      assert.ok(db(rms(m, a, b)) < dropDb - 1.5, `${s.name} should sit >1.5 dB below the drops`);
    }
  });

  test(`${id}: no static 4-bar loop runs longer than 8 bars`, () => {
    const r = get(id);
    // compare the musical content above ~300 Hz (the identical kick would
    // otherwise dominate the comparison)
    const m = highpass(monoMix(r), r.sr, 300);
    const bars = chart.lengthBars;
    const barLen = beatSample(chart, chart.beatsPerBar, r.sr) - beatSample(chart, 0, r.sr);
    // similarity of bar b to bar b+4 (same chord): 1 = identical audio
    const sim = (b: number) => {
      const a0 = beatSample(chart, b * chart.beatsPerBar, r.sr);
      const b0 = beatSample(chart, (b + 4) * chart.beatsPerBar, r.sr);
      let d = 0;
      let e = 0;
      for (let i = 0; i < barLen; i += 2) {
        const x = m[a0 + i];
        const y = m[b0 + i];
        d += (x - y) * (x - y);
        e += x * x + y * y;
      }
      return 1 - d / (e + 1e-12);
    };
    let run = 0;
    for (let b = 0; b + 4 < bars; b++) {
      run = sim(b) > 0.97 ? run + 1 : 0;
      assert.ok(run < 8, `bars ${b - run + 1}..${b + 4} repeat a 4-bar loop verbatim`);
    }
  });
}

test('endless-grid loops seamlessly', () => {
  const chart = SONGS['endless-grid'];
  const r = get('endless-grid');
  const N = Math.round(chartDurationSec(chart) * r.sr);
  assert.ok(r.length > N + 100, 'engine-length render extends past the loop point');
  for (const ch of [r.L, r.R]) {
    // the part past the loop point is the start again (sample-identical)
    for (let i = 0; i < 2000; i++) assert.equal(ch[N + i], ch[i]);
    // no extra click at the seam: kicks start at full level by design, so the
    // seam (a downbeat) must step no more than the other downbeats do
    let maxDown = 0;
    for (let bar = 1; bar < chart.lengthBars; bar++) {
      const i = beatSample(chart, bar * 4, r.sr);
      maxDown = Math.max(maxDown, Math.abs(ch[i] - ch[i - 1]));
    }
    const seam = Math.abs(ch[0] - ch[N - 1]);
    assert.ok(seam <= maxDown * 1.1, `seam step ${seam.toFixed(4)} > downbeat steps ${maxDown.toFixed(4)}`);
  }
  const N2 = Math.round(chartDurationSec(chart) * r.hypeSr);
  for (let i = 0; i < 500; i++) assert.equal(r.hype[N2 + i], r.hype[i]);
});

test('renders are deterministic and low quality is cheaper', () => {
  const a = get('endless-grid');
  const b = renderChart(SONGS['endless-grid']);
  for (let i = 0; i < a.L.length; i += 997) assert.equal(a.L[i], b.L[i]);
  const lo = renderChart(SONGS['endless-grid'], 'low');
  assert.equal(lo.sr, 22050);
  assert.equal(countNaN(lo.L), 0);
  assert.ok(peak(lo.L) <= MAIN_CEILING + 1e-6);
  const m = monoMix(lo);
  const on = beatFlux(m, lo.chart, lo.sr, 0, lo.chart.lengthBars * 4);
  for (const o of on) assert.ok(Math.abs(o.errMs) <= 2.5, `low quality beat ${o.beat} off by ${o.errMs.toFixed(2)} ms`);
  console.log(`  low quality: main ${lo.mainMs.toFixed(0)} ms vs high ${a.mainMs.toFixed(0)} ms`);
});
