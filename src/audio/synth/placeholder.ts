/**
 * Phase-1 placeholder track synth (pure PCM): a simple but real rave
 * skeleton driven by the chart (bpm, progression, section kinds/energy).
 * Replace with full tracks behind the TrackSynth interface.
 *
 * main stem: kick, claps, hats, sidechained saw bass, drop stabs, pad chords,
 *            snare roll + riser into drops, impacts
 * hype stem: 16th arp + 16th hats (faded in by the game on hype/overdrive)
 */
import type { SongChart, SongSection } from '../../sim/song';
import type { StemSpec, TrackSynth } from '../types';
import { midiHz, noiseTable, softClip, SVF } from './dsp';

function sectionAt(chart: SongChart, bar: number): SongSection {
  for (const s of chart.sections) if (bar >= s.startBar && bar < s.endBar) return s;
  return chart.sections[chart.sections.length - 1];
}

interface Bus { L: Float32Array; R: Float32Array; sr: number }

const NOISE = noiseTable(1 << 16, 4242);

function kick(b: Bus, t: number, vel: number): void {
  const sr = b.sr;
  const i0 = Math.round(t * sr);
  const n = Math.floor(0.36 * sr);
  let ph = 0;
  for (let k = 0; k < n && i0 + k < b.L.length; k++) {
    if (i0 + k < 0) continue;
    const tt = k / sr;
    const f = 45 + 125 * Math.exp(-tt / 0.03);
    ph += f / sr;
    const env = Math.exp(-tt / 0.12) * Math.min(1, tt / 0.002);
    const click = k < 0.004 * sr ? NOISE[k & 0xffff] * 0.3 * (1 - k / (0.004 * sr)) : 0;
    const v = (Math.sin(ph * Math.PI * 2) * env + click) * vel;
    b.L[i0 + k] += v;
    b.R[i0 + k] += v;
  }
}

function noiseHit(b: Bus, t: number, o: { mode: 'hp' | 'bp' | 'lp'; freq: number; res?: number; vel: number; decay: number; pan?: number; seed?: number }): void {
  const sr = b.sr;
  const i0 = Math.round(t * sr);
  const n = Math.floor(o.decay * 5 * sr);
  const f = new SVF();
  f.set(o.freq, sr, o.res ?? 0.7);
  const pan = o.pan ?? 0;
  const gl = Math.min(1, 1 - pan);
  const gr = Math.min(1, 1 + pan);
  const off = ((o.seed ?? i0) * 7919) & 0xffff;
  for (let k = 0; k < n && i0 + k < b.L.length; k++) {
    if (i0 + k < 0) continue;
    f.tick(NOISE[(off + k) & 0xffff]);
    const x = o.mode === 'hp' ? f.high : o.mode === 'bp' ? f.band : f.low;
    const env = Math.exp(-k / (o.decay * sr)) * Math.min(1, k / (0.001 * sr));
    const v = x * env * o.vel;
    b.L[i0 + k] += v * gl;
    b.R[i0 + k] += v * gr;
  }
}

function clap(b: Bus, t: number, vel: number): void {
  for (let r = 0; r < 3; r++) noiseHit(b, t + r * 0.011, { mode: 'bp', freq: 1400, res: 1.2, vel: vel * (r === 2 ? 1 : 0.6), decay: r === 2 ? 0.07 : 0.01, seed: r * 13 + Math.round(t * 100) });
}

/** Saw/square/triangle note through a lowpass, with a simple AR envelope. */
function note(b: Bus, t: number, dur: number, hz: number, o: { wave: 'saw' | 'square' | 'tri'; vel: number; cutoff: number; res?: number; attack?: number; release?: number; pan?: number; envCut?: number; duck?: Float32Array }): void {
  const sr = b.sr;
  const i0 = Math.round(t * sr);
  const a = Math.max(1, Math.floor((o.attack ?? 0.004) * sr));
  const rl = Math.max(1, Math.floor((o.release ?? 0.04) * sr));
  const n = Math.floor(dur * sr) + rl;
  const f = new SVF();
  const pan = o.pan ?? 0;
  const gl = Math.min(1, 1 - pan);
  const gr = Math.min(1, 1 + pan);
  let ph = 0;
  const inc = hz / sr;
  const susEnd = Math.floor(dur * sr);
  for (let k = 0; k < n && i0 + k < b.L.length; k++) {
    if (i0 + k < 0) continue;
    ph += inc;
    ph -= Math.floor(ph);
    let x: number;
    if (o.wave === 'saw') x = 2 * ph - 1;
    else if (o.wave === 'square') x = ph < 0.5 ? 1 : -1;
    else x = 4 * Math.abs(ph - 0.5) - 1;
    if ((k & 31) === 0) {
      const ec = o.envCut ? o.cutoff + o.envCut * Math.exp(-k / (0.05 * sr)) : o.cutoff;
      f.set(ec, sr, o.res ?? 0.8);
    }
    f.tick(x);
    let env = k < a ? k / a : 1;
    if (k > susEnd) env *= 1 - (k - susEnd) / rl;
    let v = f.low * env * o.vel;
    if (o.duck) v *= o.duck[i0 + k];
    b.L[i0 + k] += v * gl;
    b.R[i0 + k] += v * gr;
  }
}

function riser(b: Bus, t: number, dur: number, vel: number): void {
  const sr = b.sr;
  const i0 = Math.round(t * sr);
  const n = Math.floor(dur * sr);
  const f = new SVF();
  for (let k = 0; k < n && i0 + k < b.L.length; k++) {
    if (i0 + k < 0) continue;
    const u = k / n;
    if ((k & 31) === 0) f.set(300 * Math.pow(30, u), sr, 2);
    f.tick(NOISE[(k * 3) & 0xffff]);
    const v = f.band * u * u * vel;
    b.L[i0 + k] += v;
    b.R[i0 + k] += v * 0.8;
  }
}

function renderMain(chart: SongChart, spec: StemSpec, length: number): Float32Array[] {
  const sr = spec.sampleRate;
  const b: Bus = { L: new Float32Array(length), R: new Float32Array(length), sr };
  const spb = 60 / chart.bpm;
  const bpb = chart.beatsPerBar;
  const root = chart.rootMidi;
  // sidechain curve: dips on every kick
  const duck = new Float32Array(length).fill(1);
  for (let bar = 0; bar < chart.lengthBars; bar++) {
    const sec = sectionAt(chart, bar);
    if (sec.kind === 'break') continue;
    for (let bt = 0; bt < bpb; bt++) {
      const i0 = Math.round((chart.offsetSec + (bar * bpb + bt) * spb) * sr);
      const n = Math.floor(spb * sr);
      for (let k = 0; k < n && i0 + k < length; k++) duck[i0 + k] = 0.2 + 0.8 * Math.min(1, k / (0.8 * n));
    }
  }
  for (let bar = 0; bar < chart.lengthBars; bar++) {
    const sec = sectionAt(chart, bar);
    const e = sec.energy;
    const chord = chart.progression[bar % chart.progression.length];
    const barT = chart.offsetSec + bar * bpb * spb;
    const next = sectionAt(chart, bar + 1);
    const lastBar = bar === sec.endBar - 1;
    for (let bt = 0; bt < bpb; bt++) {
      const t = barT + bt * spb;
      if (sec.kind !== 'break') kick(b, t, 0.95);
      if (e >= 0.3) noiseHit(b, t + spb / 2, { mode: 'hp', freq: 7500, vel: 0.2 + 0.15 * e, decay: sec.kind === 'drop' ? 0.05 : 0.018, pan: 0.2 });
      if (e >= 0.55 && (bt === 1 || bt === 3)) clap(b, t, 0.55);
      if (sec.kind === 'drop' || sec.kind === 'build') {
        for (let h = 0; h < 2; h++) {
          const n = root + chord + (sec.kind === 'drop' && h === 1 ? 12 : 0);
          note(b, t + (h * spb) / 2, spb / 2 - 0.03, midiHz(n), { wave: 'saw', vel: 0.34, cutoff: 260 + 700 * e, envCut: 900 * e, res: 1.6, release: 0.02, duck });
        }
      }
      if (sec.kind === 'drop') {
        [0, 3, 7].forEach((iv, k) => note(b, t + spb / 2, spb * 0.2, midiHz(root + 24 + chord + iv), { wave: 'saw', vel: 0.07, cutoff: 2600, envCut: 2000, release: 0.06, pan: (k - 1) * 0.5 }));
      }
    }
    // pad chord (minor triad + octave), wide
    [0, 3, 7, 12].forEach((iv, k) => {
      note(b, barT, bpb * spb - 0.05, midiHz(root + 12 + chord + iv) * (k % 2 ? 1.003 : 0.997), { wave: 'tri', vel: 0.06 + 0.04 * (1 - e), cutoff: 1800, attack: 0.25, release: 0.4, pan: k % 2 ? 0.6 : -0.6 });
    });
    if (lastBar && next.kind === 'drop' && next !== sec) {
      for (let k = 0; k < 16; k++) noiseHit(b, barT + (k * spb) / 4, { mode: 'bp', freq: 1600 + k * 110, res: 1.3, vel: 0.18 + k * 0.025, decay: 0.03, seed: k });
      riser(b, barT, bpb * spb, 0.5);
    }
    if (bar === sec.startBar && sec.kind === 'drop') {
      noiseHit(b, barT, { mode: 'lp', freq: 2200, vel: 0.7, decay: 0.25 });
      note(b, barT, 0.6, midiHz(root - 12 + chord), { wave: 'tri', vel: 0.5, cutoff: 400, release: 0.5 });
    }
  }
  softClip(b.L, 1.1);
  softClip(b.R, 1.1);
  return [b.L, b.R];
}

function renderHype(chart: SongChart, spec: StemSpec, length: number): Float32Array[] {
  const sr = spec.sampleRate;
  const b: Bus = { L: new Float32Array(length), R: new Float32Array(length), sr };
  const spb = 60 / chart.bpm;
  const bpb = chart.beatsPerBar;
  const pattern = [0, 7, 12, 3, 7, 12, 15, 12];
  for (let bar = 0; bar < chart.lengthBars; bar++) {
    const sec = sectionAt(chart, bar);
    const chord = chart.progression[bar % chart.progression.length];
    const barT = chart.offsetSec + bar * bpb * spb;
    for (let s = 0; s < bpb * 4; s++) {
      const t = barT + (s * spb) / 4;
      const n = chart.rootMidi + 24 + chord + pattern[s % pattern.length];
      note(b, t, spb / 4 - 0.02, midiHz(n), { wave: 'square', vel: sec.kind === 'break' ? 0.06 : 0.09, cutoff: 1500 + 1500 * sec.energy, envCut: 2500, res: 1.4, release: 0.02 });
      if (s % 2 === 1) noiseHit(b, t, { mode: 'hp', freq: 9000, vel: 0.12, decay: 0.012 });
    }
  }
  softClip(b.L, 1.2);
  return [b.L];
}

export const placeholderSynth: TrackSynth = {
  id: 'placeholder',
  stems(): StemSpec[] {
    return [
      { id: 'main', channels: 2, sampleRate: 44100 },
      { id: 'hype', channels: 1, sampleRate: 32000 },
    ];
  },
  renderPCM(chart, stem, length) {
    return stem.id === 'main' ? renderMain(chart, stem, length) : renderHype(chart, stem, length);
  },
};
