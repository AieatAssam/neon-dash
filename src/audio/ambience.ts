/**
 * Menu ambience: a short, seamless stereo loop (8 bars at 96 BPM = 20 s) of
 * a slow pad (Am9 Fmaj7 C G6), a soft heartbeat pulse on every beat and
 * sparse glass notes through a wrapped reverb. Rendered lazily on first use,
 * at a low rate (22.05 kHz stereo = 3.5 MB), so it costs nothing until the
 * menu needs it. Pure PCM, deterministic, Node-testable.
 */
import { lead, Kit, supersaw, sub, type ChordOpts } from './synth/instruments';
import { reverb } from './synth/fx';

export const AMBIENCE_BPM = 96;
export const AMBIENCE_BARS = 8;
export const AMBIENCE_SR = 22050;

/** Loop length in samples at `sr`. */
export function ambienceLength(sr = AMBIENCE_SR): number {
  return Math.round(((AMBIENCE_BARS * 4 * 60) / AMBIENCE_BPM) * sr);
}

const CHORDS = [
  [57, 60, 64, 67, 71], // Am9
  [53, 57, 60, 64], // Fmaj7
  [55, 60, 64, 67], // C/G
  [55, 59, 62, 64], // G6
];
const GLASS = [76, 79, 81, 84, 83, 79, 76, 74];

/** Render the loop: [L, R], each `ambienceLength(sr)` samples; sample N would be sample 0 again. */
export function renderAmbiencePCM(sr = AMBIENCE_SR): [Float32Array, Float32Array] {
  const N = ambienceLength(sr);
  const spb = 60 / AMBIENCE_BPM;
  const at = (beat: number) => Math.round(beat * spb * sr) % N;
  const L = new Float32Array(N);
  const R = new Float32Array(N);
  const send = new Float32Array(N);
  const kit = new Kit(sr);
  // circular mix: tails wrap to the start
  const add = (src: Float32Array, beat: number, gl: number, gr: number, rev: number) => {
    const a = at(beat);
    for (let k = 0; k < src.length; k++) {
      const i = (a + k) % N;
      L[i] += src[k] * gl;
      R[i] += src[k] * gr;
      send[i] += src[k] * rev;
    }
  };
  const pad: ChordOpts = { voices: 4, detune: 0.12, cutoff: 900, envCut: 0, envDecay: 1, attack: 1.2, release: 1.6, decay: 0, q: 0.7 };
  for (let bar = 0; bar < AMBIENCE_BARS; bar++) {
    const ch = CHORDS[(bar >> 1) % CHORDS.length];
    if (bar % 2 === 0) {
      const [pl, pr] = supersaw(kit, ch, spb * 8 - 0.05, pad);
      add(pl, bar * 4, 0.32, 0, 0.12);
      add(pr, bar * 4, 0, 0.32, 0.12);
    }
    // heartbeat on every beat (stronger on 1)
    for (let b = 0; b < 4; b++) {
      const s = sub(kit, 33, spb * 0.35);
      add(s, bar * 4 + b, b === 0 ? 0.22 : 0.12, b === 0 ? 0.22 : 0.12, 0);
    }
    // glass notes every 2 beats, alternating sides
    for (let h = 0; h < 2; h++) {
      const m = GLASS[(bar * 2 + h) % GLASS.length];
      const [gl, gr] = lead(kit, 'glass', m, spb * 1.5, 0.7);
      const pan = h ? 0.35 : 1;
      add(gl, bar * 4 + h * 2 + 1, 0.09 * pan, 0, 0.35);
      add(gr, bar * 4 + h * 2 + 1, 0, 0.09 * (h ? 1 : 0.35), 0.35);
    }
  }
  const [rl, rr] = reverb(send, sr, 0.9, 0.5, true);
  let pk = 0;
  for (let i = 0; i < N; i++) {
    L[i] += rl[i] * 2.2;
    R[i] += rr[i] * 2.2;
    pk = Math.max(pk, Math.abs(L[i]), Math.abs(R[i]));
  }
  const g = pk > 0 ? 0.5 / pk : 1;
  for (let i = 0; i < N; i++) {
    L[i] *= g;
    R[i] *= g;
  }
  return [L, R];
}
