/**
 * Procedural one-shot SFX rendered straight into PCM at startup (cheap, no
 * graph, works the same on every device). Replaceable by richer synthesis
 * behind the same names.
 */
import type { SfxName } from './types';
import { mulberry32 } from '../sim/rng';

type Gen = (t: number, i: number) => number;

function render(ctx: BaseAudioContext, dur: number, gen: Gen): AudioBuffer {
  const sr = ctx.sampleRate;
  const n = Math.max(1, Math.floor(dur * sr));
  const buf = ctx.createBuffer(1, n, sr);
  const d = buf.getChannelData(0);
  for (let i = 0; i < n; i++) d[i] = gen(i / sr, i);
  // de-click tail
  const fade = Math.min(n, Math.floor(0.004 * sr));
  for (let i = 0; i < fade; i++) d[n - 1 - i] *= i / fade;
  return buf;
}

const TAU = Math.PI * 2;
const env = (t: number, a: number, d: number) => (t < a ? t / a : Math.exp(-(t - a) / d));
const hz = (midi: number) => 440 * Math.pow(2, (midi - 69) / 12);

export function buildSfx(ctx: BaseAudioContext): Map<SfxName, AudioBuffer> {
  const rand = mulberry32(1234);
  const noise = new Float32Array(ctx.sampleRate);
  for (let i = 0; i < noise.length; i++) noise[i] = rand() * 2 - 1;
  const nz = (i: number) => noise[i % noise.length];
  const m = new Map<SfxName, AudioBuffer>();
  const chime = (notes: number[], dur: number, bright: number): Gen => (t) => {
    let v = 0;
    for (const n of notes) {
      const f = hz(n);
      v += Math.sin(TAU * f * t) + bright * Math.sin(TAU * f * 2 * t) * Math.exp(-t * 18);
    }
    return (v / notes.length) * env(t, 0.002, dur) * 0.55;
  };
  m.set('perfect', render(ctx, 0.35, chime([88, 95], 0.09, 0.6)));
  m.set('great', render(ctx, 0.25, chime([83], 0.07, 0.4)));
  m.set('ok', render(ctx, 0.18, chime([76], 0.05, 0.2)));
  m.set('off', render(ctx, 0.12, (t, i) => (Math.sin(TAU * 140 * t) * 0.6 + nz(i) * 0.15) * env(t, 0.001, 0.03) * 0.5));
  m.set('miss', render(ctx, 0.2, (t) => Math.sin(TAU * (180 - 300 * t) * t) * env(t, 0.001, 0.06) * 0.5));
  m.set('collect', render(ctx, 0.6, (t) => {
    const step = Math.min(3, Math.floor(t / 0.06));
    const f = hz([84, 88, 91, 96][step]);
    return (Math.sin(TAU * f * t) * 0.6 + Math.sin(TAU * f * 3 * t) * 0.15) * env(t - step * 0.06, 0.002, 0.12) * 0.5;
  }));
  m.set('death', render(ctx, 0.55, (t, i) => {
    const crush = Math.round(nz(Math.floor(i / 6) * 7) * 4) / 4;
    return (crush * 0.7 + Math.sin(TAU * (90 - 60 * t) * t) * 0.6) * env(t, 0.001, 0.14) * 0.6;
  }));
  m.set('pad', render(ctx, 0.3, (t, i) => (Math.sin(TAU * (300 + 1400 * t) * t) * 0.5 + nz(i) * 0.2 * (1 - t / 0.3)) * env(t, 0.004, 0.09) * 0.45));
  m.set('ring', render(ctx, 0.3, (t) => (Math.sin(TAU * hz(81) * t) + 0.5 * Math.sin(TAU * hz(88) * t)) * env(t, 0.001, 0.08) * 0.4));
  m.set('portal', render(ctx, 0.7, (t, i) => {
    const f = 200 * Math.pow(8, t / 0.7);
    return (Math.sin(TAU * f * t) * 0.3 + nz(i) * 0.25) * Math.sin(Math.PI * Math.min(1, t / 0.7)) * 0.5;
  }));
  m.set('checkpoint', render(ctx, 0.4, chime([79, 86], 0.12, 0.3)));
  m.set('combo', render(ctx, 0.5, (t) => {
    const step = Math.min(4, Math.floor(t / 0.05));
    const f = hz([72, 76, 79, 84, 88][step]);
    const s = Math.sin(TAU * f * t) > 0 ? 1 : -1;
    return s * 0.18 * env(t - step * 0.05, 0.001, 0.08);
  }));
  m.set('overdrive', render(ctx, 1.2, (t, i) => {
    const f = 110 * Math.pow(8, t / 1.2);
    const saw = 2 * ((f * t) % 1) - 1;
    return (saw * 0.25 + nz(i) * 0.2 * (t / 1.2)) * Math.min(1, t * 4) * Math.exp(-Math.max(0, t - 1) * 20) * 0.6;
  }));
  m.set('complete', render(ctx, 1.4, (t) => {
    const notes = [69, 72, 76, 81];
    let v = 0;
    notes.forEach((n, k) => { if (t > k * 0.09) v += Math.sin(TAU * hz(n + 12) * t) * env(t - k * 0.09, 0.003, 0.5); });
    return v * 0.22;
  }));
  m.set('ui', render(ctx, 0.06, (t) => Math.sin(TAU * 1200 * t) * env(t, 0.001, 0.012) * 0.4));
  m.set('countdown', render(ctx, 0.15, (t) => Math.sin(TAU * 880 * t) * env(t, 0.001, 0.04) * 0.4));
  return m;
}
