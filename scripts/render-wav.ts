/**
 * Render every song (or the ids given as args) to WAV and print an analysis
 * table: per section RMS (dBFS), crest factor, spectral centroid, bass /
 * high energy share, stereo correlation and beat onset alignment.
 *
 *   npx tsx scripts/render-wav.ts [--out DIR] [--low] [id ...]
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { SONGS } from '../src/songs/index';
import { busSoftClip } from '../src/audio/synth/fx';
import { beatFlux, correlation, db, monoMix, peak, renderChart, rms, sectionRange, spectrum } from '../tests/audio-analysis';

function wav(chs: Float32Array[], sr: number): Buffer {
  const n = chs[0].length;
  const c = chs.length;
  const buf = Buffer.alloc(44 + n * c * 2);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + n * c * 2, 4);
  buf.write('WAVEfmt ', 8);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(c, 22);
  buf.writeUInt32LE(sr, 24);
  buf.writeUInt32LE(sr * c * 2, 28);
  buf.writeUInt16LE(c * 2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(n * c * 2, 40);
  let o = 44;
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < c; k++) {
      buf.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(chs[k][i] * 32767))), o);
      o += 2;
    }
  }
  return buf;
}

const args = process.argv.slice(2);
let out = process.env.TMPDIR ? join(process.env.TMPDIR, 'neon-wav') : '/tmp/neon-wav';
const oi = args.indexOf('--out');
if (oi >= 0) {
  out = args[oi + 1];
  args.splice(oi, 2);
}
const low = args.includes('--low');
const ids = args.filter((a) => !a.startsWith('--'));
mkdirSync(out, { recursive: true });

for (const chart of Object.values(SONGS)) {
  if (ids.length && !ids.includes(chart.id)) continue;
  const r = renderChart(chart, low ? 'low' : 'high');
  const m = monoMix(r);
  writeFileSync(join(out, `${chart.id}.wav`), wav([r.L, r.R], r.sr));
  writeFileSync(join(out, `${chart.id}-hype.wav`), wav([r.hype], r.hypeSr));
  // main + hype + overdrive at full level, widened and soft-clipped like the engine (what overdrive sounds like)
  const mix: Float32Array[] = [new Float32Array(r.L.length), new Float32Array(r.L.length)];
  for (let i = 0; i < r.L.length; i++) {
    const h = r.hype[Math.min(r.hype.length - 1, Math.floor((i * r.hypeSr) / r.sr))];
    const o = r.od[Math.min(r.od.length - 1, Math.floor((i * r.odSr) / r.sr))];
    const m = (r.L[i] + r.R[i]) * 0.5 + h + o;
    const sd = (r.L[i] - r.R[i]) * 0.5 * 1.35;
    mix[0][i] = busSoftClip(m + sd);
    mix[1][i] = busSoftClip(m - sd);
  }
  writeFileSync(join(out, `${chart.id}-overdrive.wav`), wav(mix, r.sr));
  console.log(`\n${chart.id}  ${chart.bpm} BPM  ${(r.length / r.sr).toFixed(1)} s  render main ${r.mainMs.toFixed(0)} ms, hype ${r.hypeMs.toFixed(0)} ms, overdrive ${r.odMs.toFixed(0)} ms  peak ${peak(r.L).toFixed(3)}/${peak(r.R).toFixed(3)}  hype peak ${peak(r.hype).toFixed(3)}`);
  console.log('section     kind   bars    RMS dB  crest  centroid  bass%  high%  corr   max|err|ms  salience min/med  dominance min/med');
  for (const s of chart.sections) {
    const [a, b] = sectionRange(r, s);
    const sp = spectrum(m, r.sr, a, b);
    const on = beatFlux(m, chart, r.sr, s.startBar * 4, s.endBar * 4);
    const errs = on.map((o) => Math.abs(o.errMs));
    const ratios = on.map((o) => o.salience).sort((x, y) => x - y);
    const doms = on.map((o) => o.dominance).sort((x, y) => x - y);
    console.log(
      `${s.name.padEnd(11)} ${s.kind.padEnd(6)} ${`${s.startBar}-${s.endBar}`.padEnd(7)} ${db(rms(m, a, b)).toFixed(1).padStart(6)}  ${(peak(m, a, b) / rms(m, a, b)).toFixed(1).padStart(5)}  ${sp.centroid.toFixed(0).padStart(8)}  ${(sp.bass * 100).toFixed(0).padStart(5)}  ${(sp.highs * 100).toFixed(1).padStart(5)}  ${correlation(r.L, r.R, a, b).toFixed(2)}   ${Math.max(...errs).toFixed(2).padStart(6)}    ${ratios[0].toFixed(1).padStart(5)} ${ratios[ratios.length >> 1].toFixed(1).padStart(5)}    ${doms[0].toFixed(2).padStart(5)} ${doms[doms.length >> 1].toFixed(2).padStart(5)}`,
    );
  }
}
console.log(`\nWAVs in ${out}`);
