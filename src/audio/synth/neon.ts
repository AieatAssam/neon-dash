/**
 * 'neon' track synth: full offline arrangement of a SongChart straight into
 * PCM (no Web Audio). The arrangement follows the chart's sections:
 *
 *   intro  kick (soft for gentle tracks) + hats + pad + filtered arp
 *   verse  full drums, light bass, pad/stabs, hook preview on a pluck
 *   build  bass + arp opening up, snare roll 1/4 -> 1/8 -> 1/16 -> 1/32,
 *          riser, half-beat gap and a reverse cymbal into the drop
 *   drop   everything: sidechained bass, chords, lead hook (A/B answer,
 *          octave doubling later), open hats/ride, crash + impact on entry
 *   break  no main kick, but a muffled kick + rim + pluck on EVERY beat so
 *          the pulse is always audible; pad + hook on a soft lead; a short
 *          break that leads into a drop gets a mini-build in its last bar
 *   outro  drums thin out, hook B on a pluck, final hit on the last downbeat
 *
 * Every beat has a transient placed at round((offsetSec + beat*60/bpm)*sr),
 * computed from the integer beat index, so there is no drift. Fills land on
 * phrase ends (every 8 bars, smaller ones every 4).
 *
 * Ear candy on phrase ends: risers and reverse cymbals into every 8-bar
 * drop phrase, glitch stutters mid-phrase, soft reverse swells every 4 bars
 * in intros/verses. Drops add a sine sub, a deeper sidechain pump, a bright
 * octave "sparkle" double of the hook and wider stereo (master M/S).
 *
 * Special arrangements, keyed by style: `twin` (call voice hard left, answer
 * voice hard right), `boss` (sections named BOSS PHASE 1/2, SILENCE,
 * FINISHER: see styles.ts), `glitch`, `house`.
 *
 * Master: two-band glue compressor with air lift and per-section width
 * (fx.glue), a section fader with a ~9.5 dB energy range (intros and breaks
 * sit >= 5 dB under the drops), soft knee, then the look-ahead limiter.
 *
 * Stems: main (stereo), hype (mono, lower rate: 16th arp, 16th shaker,
 * octave-up bell hook) and overdrive (mono, lower rate: the track "opening
 * up": octave-up hero lead, off-beat open hats, phrase crashes).
 *
 * Memory (110 s, high quality): main 2 x 44.1 kHz float = 39 MB (as an
 * AudioBuffer), hype 1 x 24 kHz = 10.6 MB, overdrive 1 x 22.05 kHz = 9.7 MB.
 * 'duck' bus writes are sidechained at write time (no separate duck bus);
 * while rendering only the two half-rate sends and their effect returns
 * exist on top of the output (~+40 MB transient at 110 s, freed after). Low quality renders main at 22.05 kHz,
 * hype and overdrive at 16 kHz (19 + 7 + 7 MB).
 */
import type { SongChart, SongSection } from '../../sim/song';
import { chartDurationSec } from '../../sim/song';
import type { StemSpec, TrackSynth } from '../types';
import { addInto, panGains } from './dsp';
import { compress, glue, limit, pingPong, reverb, softKnee, upsampleAdd } from './fx';
import {
  acidBar, bass, chop, clap, crash, downlifter, hat, impact, Kit, kick, lead, pluck, reverseCymbal, rim, ride, riser, snare, stutter, sub, supersaw, toMono, tom,
  type AcidStep, type ChordOpts, type LeadKind, type Mono, type Stereo,
} from './instruments';
import { styleFor, type LeadSound, type Style } from './styles';
import { chordDegAt, chordSemiAt, degSemi, fold, parseMelody, type MelNote } from './theory';

export type AudioQuality = 'high' | 'low';

let quality: AudioQuality | null = null;

/** Force the render quality (null = auto-detect from the device). */
export function setTrackQuality(q: AudioQuality | null): void {
  quality = q;
}

export function trackQuality(): AudioQuality {
  if (quality) return quality;
  const nav = (globalThis as { navigator?: { hardwareConcurrency?: number; deviceMemory?: number } }).navigator;
  if (nav && ((nav.deviceMemory !== undefined && nav.deviceMemory <= 2) || (nav.hardwareConcurrency !== undefined && nav.hardwareConcurrency <= 2))) return 'low';
  return 'high';
}

/** Master ceilings: main + hype at full level still stays at ~1.0 (overdrive adds a quiet top layer). */
export const MAIN_CEILING = 0.79;
export const HYPE_CEILING = 0.25;
export const OD_CEILING = 0.16;

type Bus = 'dry' | 'duck';

/** Group gains (mix balance). The whole mix is then normalized so the loudest section hits MIX_RMS before the master bus. */
const G = { kick: 0.86, bass: 0.6, acid: 0.8, hats: 2.0, chords: 1.35, lead: 1.6 };
const MIX_RMS = 0.2;
/** Loudest-section RMS of the finished main stem (before the soft knee and limiter). */
const MASTER_RMS = 0.235;

/**
 * Sidechain envelope, known before any 'duck' bus write (drums render first):
 * kick start samples (sorted, deduped, loop-wrapped) with their pump depth.
 */
interface DuckEnv { starts: Int32Array; depths: Float32Array; shape: Float32Array }

/**
 * Mix buses. 'duck' writes are multiplied by the sidechain gain at write
 * time and land in the dry bus, so there is no separate duck bus to keep
 * (saves 2 full-length float buffers: ~39 MB for a 110 s song at 44.1 kHz).
 */
class Mixer {
  readonly dryL: Float32Array;
  readonly dryR: Float32Array;
  readonly rev: Float32Array;
  readonly dly: Float32Array;
  duck: DuckEnv | null = null;
  private gs = new Float32Array(4096);
  constructor(readonly n: number, readonly sr: number, private spb: number, private offset: number, sends: boolean) {
    this.dryL = new Float32Array(n);
    this.dryR = new Float32Array(n);
    const h = sends ? (n >> 1) + 1 : 1;
    this.rev = new Float32Array(h);
    this.dly = new Float32Array(h);
  }
  /** Sample index of a beat (float beats allowed; computed from the beat, never accumulated). */
  at(beat: number): number {
    return Math.round((this.offset + beat * this.spb) * this.sr);
  }
  private send(buf: Float32Array, src: Float32Array, at: number, g: number): void {
    if (g === 0 || buf.length <= 1) return;
    const k0 = Math.max(0, -at);
    const k1 = Math.min(src.length, 2 * buf.length - at - 2);
    const gg = g * 0.5;
    for (let k = k0; k < k1; k++) buf[(at + k) >> 1] += src[k] * gg;
  }
  /** Sidechain gains for samples [at, at + len) (scratch buffer, valid until the next call). */
  private gains(at: number, len: number): Float32Array {
    const d = this.duck;
    if (!d) throw new Error('duck bus written before the sidechain envelope was set');
    if (this.gs.length < len) this.gs = new Float32Array(len + (len >> 1));
    const g = this.gs;
    const st = d.starts;
    let lo = 0;
    let hi = st.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (st[mid] <= at) lo = mid + 1;
      else hi = mid;
    }
    let j = lo - 1;
    const sl = d.shape.length;
    for (let k = 0; k < len; k++) {
      const i = at + k;
      while (j + 1 < st.length && st[j + 1] <= i) j++;
      let v = 1;
      if (j >= 0) {
        const off = i - st[j];
        if (off < sl) v = 1 - d.depths[j] * d.shape[off];
      }
      g[k] = v;
    }
    return g;
  }
  private put(dst: Float32Array, src: Float32Array, at: number, gain: number, g: Float32Array | null): void {
    if (!g) {
      addInto(dst, src, at, gain);
      return;
    }
    const k0 = Math.max(0, -at);
    const k1 = Math.min(src.length, dst.length - at);
    for (let k = k0; k < k1; k++) dst[at + k] += src[k] * g[k] * gain;
  }
  mono(src: Mono, beat: number, gain: number, pan: number, bus: Bus, rev = 0, dly = 0): void {
    const at = this.at(beat);
    const [gl, gr] = panGains(pan);
    const g = bus === 'duck' ? this.gains(at, src.length) : null;
    this.put(this.dryL, src, at, gain * gl, g);
    this.put(this.dryR, src, at, gain * gr, g);
    this.send(this.rev, src, at, gain * rev);
    this.send(this.dly, src, at, gain * dly);
  }
  stereo(src: Stereo, beat: number, gain: number, bus: Bus, rev = 0, dly = 0, width = 1): void {
    const at = this.at(beat);
    const a = (1 + width) / 2;
    const b = (1 - width) / 2;
    const g = bus === 'duck' ? this.gains(at, src[0].length) : null;
    this.put(this.dryL, src[0], at, gain * a, g);
    this.put(this.dryR, src[1], at, gain * a, g);
    if (b !== 0) {
      this.put(this.dryL, src[1], at, gain * b, g);
      this.put(this.dryR, src[0], at, gain * b, g);
    }
    this.send(this.rev, src[0], at, gain * rev * 0.5);
    this.send(this.rev, src[1], at, gain * rev * 0.5);
    this.send(this.dly, src[0], at, gain * dly);
  }
}

/** Boss-track section roles (style.boss only), keyed by section name. */
type Special = 'boss1' | 'boss2' | 'silence' | 'finisher' | null;

interface BarCtx {
  bar: number;
  sec: SongSection;
  secIdx: number;
  /** Bar index within the section. */
  p: number;
  secLen: number;
  e: number;
  next: SongSection | null;
  prev: SongSection | null;
  last: boolean;
  /** Which occurrence of this section kind (0 = first drop, 1 = second ...). */
  nth: number;
  /** Break that sits between a build and a drop. */
  fakeout: boolean;
  /** Section transitions into a drop at its end. */
  intoDrop: boolean;
  chordSemi: number;
  chordDeg: number;
  sp: Special;
}

function sectionIdx(chart: SongChart, bar: number): number {
  const s = chart.sections;
  for (let i = 0; i < s.length; i++) if (bar >= s[i].startBar && bar < s[i].endBar) return i;
  return -1;
}

function specialOf(st: Style, sec: SongSection): Special {
  if (!st.boss) return null;
  switch (sec.name) {
    case 'BOSS PHASE 1': return 'boss1';
    case 'BOSS PHASE 2': return 'boss2';
    case 'SILENCE': return 'silence';
    case 'FINISHER': return 'finisher';
    default: return null;
  }
}

function barCtx(chart: SongChart, bar: number, loop: boolean, st: Style): BarCtx | null {
  const i = sectionIdx(chart, bar);
  if (i < 0) return null;
  const S = chart.sections;
  const sec = S[i];
  const p = bar - sec.startBar;
  const secLen = sec.endBar - sec.startBar;
  const next = i + 1 < S.length ? S[i + 1] : loop ? S[0] : null;
  const prev = i > 0 ? S[i - 1] : loop ? S[S.length - 1] : null;
  let nth = 0;
  for (let j = 0; j < i; j++) if (S[j].kind === sec.kind) nth++;
  return {
    bar, sec, secIdx: i, p, secLen, e: sec.energy, next, prev, last: p === secLen - 1, nth,
    fakeout: sec.kind === 'break' && prev?.kind === 'build' && next?.kind === 'drop',
    intoDrop: next?.kind === 'drop' && sec.kind !== 'drop',
    chordSemi: chordSemiAt(chart, bar), chordDeg: chordDegAt(chart, bar), sp: specialOf(st, sec),
  };
}

/**
 * Beats of the bar (from, to) in which melodic parts may play. Boss call and
 * response: in BOSS PHASE 1 the first 2 bars of every 4 are the boss call and
 * the next 2 are drums only; in BOSS PHASE 2 beats 1-2 call, 3-4 drums only.
 */
function callWindow(c: BarCtx, bpb: number): [number, number] | null {
  if (c.sp === 'boss1') return c.p % 4 < 2 ? [0, bpb] : null;
  if (c.sp === 'boss2') return [0, bpb / 2];
  if (c.sp === 'silence') return null;
  return [0, bpb];
}

/** Snap a semitone (from tonic) onto the chart's scale. */
function snapScale(scale: number[], semi: number): number {
  const o = Math.floor(semi / 12);
  const pc = semi - o * 12;
  let best = scale[0];
  for (const s of scale) if (Math.abs(s - pc) < Math.abs(best - pc)) best = s;
  return best + o * 12;
}

function parseAcid(src: string): AcidStep[] {
  return src.trim().split(/\s+/).map((t) => {
    if (t === '.') return { note: null, accent: false, slide: false };
    const accent = t.includes('!');
    const slide = t.includes('~');
    return { note: parseInt(t.replace(/[!~]/g, ''), 10), accent, slide };
  });
}

interface Song {
  chart: SongChart;
  st: Style;
  kit: Kit;
  mx: Mixer;
  bpb: number;
  spb: number;
  loop: boolean;
  hookA: MelNote[];
  hookB: MelNote[];
  bossCall: MelNote[];
  bossQuick: MelNote[];
  /** Beats where a sidechaining kick sounds, with the pump depth for each. */
  kicks: number[];
  kickDepth: number[];
}

// ----------------------------------------------------------- arrangement

const PAD: ChordOpts = { voices: 4, detune: 0.13, cutoff: 1100, envCut: 0, envDecay: 1, attack: 0.35, release: 0.7, decay: 0 };

function chordMidis(s: Song, c: BarCtx, lo: number, seventh = false): number[] {
  const { chart } = s;
  const tones = (seventh ? [0, 2, 4, 6] : [0, 2, 4]).map((d) => degSemi(chart.scale, c.chordDeg + d));
  return tones.map((t) => fold(chart.rootMidi + t, lo)).sort((a, b) => a - b);
}

function bassMidi(s: Song, c: BarCtx): number {
  return fold(s.chart.rootMidi + c.chordSemi, s.st.bassLo);
}

function pushKick(s: Song, beat: number, depth: number): void {
  s.kicks.push(beat);
  s.kickDepth.push(depth);
}

function drums(s: Song, c: BarCtx): void {
  const { mx, kit, st, bpb } = s;
  const b0 = c.bar * bpb;
  const kind = c.sec.kind;
  const e = c.e;
  const tail = st.tunedKick ? (440 * Math.pow(2, (fold(s.chart.rootMidi, 28) - 69) / 12)) : 0;
  const K = kick(kit, st.kick, tail);
  const depth = kind === 'drop' ? Math.min(0.92, st.duck + 0.12) : st.duck * 0.75;
  if (c.sp === 'silence') {
    // the fake-out: a bar of near silence, only a soft tick on every beat and a
    // reverse swell that sucks into the finisher
    for (let bt = 0; bt < bpb; bt++) mx.mono(rim(kit), b0 + bt, 0.32, 0, 'dry', 0.2);
    const rc = reverseCymbal(kit, s.spb * 2);
    mx.stereo(rc, b0 + bpb - rc[0].length / mx.sr / s.spb, 0.3, 'dry', 0.1);
    return;
  }
  if (c.sp === 'finisher') {
    // eight huge on-beat hits, nothing in between
    for (let bt = 0; bt < bpb; bt++) {
      const beat = b0 + bt;
      mx.mono(K, beat, G.kick * 1.05, 0, 'dry');
      pushKick(s, beat, 0.9);
      mx.mono(impact(kit), beat, 0.3, 0, 'dry', 0.25);
      mx.stereo(crash(kit), beat, 0.2, 'dry', 0.2, 0, 1.3);
      mx.mono(snare(kit, false), beat, 0.4, 0, 'dry', 0.3);
      mx.mono(clap(kit), beat, 0.3, 0.05, 'dry', 0.3);
    }
    return;
  }
  const quietBreak = kind === 'break';
  // --- kick / pulse on every beat
  for (let bt = 0; bt < bpb; bt++) {
    const beat = b0 + bt;
    if (quietBreak) {
      const lastBar = c.last && c.intoDrop;
      mx.mono(kick(kit, 'muffled'), beat, lastBar ? 0.75 : 0.6, 0, 'dry');
      mx.mono(rim(kit), beat, 0.55, 0.1, 'dry', 0.12);
      continue;
    }
    let v = 0.95;
    if (kind === 'intro') v = st.gentle ? 0.55 + 0.25 * (c.p / c.secLen) : 0.8 + 0.15 * (c.p / c.secLen);
    if (kind === 'outro') v = 0.9 - 0.25 * (c.p / c.secLen);
    mx.mono(K, beat, v * G.kick, 0, 'dry');
    pushKick(s, beat, depth);
    if (st.gentle && (kind === 'intro' || kind === 'outro')) mx.mono(rim(kit), beat, 0.18, -0.2, 'dry', 0.1);
  }
  // --- backbeat
  const roll = kind === 'build' && c.p >= Math.floor(c.secLen / 2);
  const backbeat = (kind === 'verse' || kind === 'drop' || kind === 'outro' || (kind === 'build' && !roll) || (kind === 'intro' && c.p >= 4 && !st.gentle) || (kind === 'intro' && st.gentle && c.p >= c.secLen - 2));
  if (backbeat) {
    // boss answers leave space: the backbeat drops back while the boss is silent
    const win = callWindow(c, bpb);
    for (const bt of [1, 3]) {
      const sv = c.sp && (!win || bt >= win[1]) ? 0.5 : 1;
      if (st.snare === 'clap') mx.mono(clap(kit), b0 + bt, (0.5 + 0.1 * e) * sv, 0.05, 'dry', 0.25);
      else if (st.snare === 'gated') mx.mono(snare(kit, true), b0 + bt, 0.5 * sv, 0, 'dry', 0.5);
      else {
        mx.mono(snare(kit, false), b0 + bt, 0.45 * sv, 0, 'dry', 0.2);
        if (kind === 'drop') mx.mono(clap(kit), b0 + bt, 0.25 * sv, 0.1, 'dry', 0.2);
      }
    }
  }
  if (quietBreak) {
    // soft clap on 2 & 4 keeps the groove readable
    for (const bt of [1, 3]) mx.mono(clap(kit), b0 + bt, 0.16, 0.1, 'dry', 0.5);
  }
  // --- hats
  const hatsOn = kind !== 'intro' || c.p >= 2 || !st.gentle;
  if (hatsOn) {
    const sixteenths = (kind === 'drop' && st.hats16) || c.sp === 'boss2';
    for (let st16 = 0; st16 < bpb * 4; st16++) {
      const pos = st16 % 4;
      const beat = b0 + st16 / 4;
      if (pos === 2) {
        const open = (kind === 'drop' && st.openHat) || (st.house && !quietBreak && (kind !== 'intro' || c.p >= 4));
        if (open) mx.mono(hat(kit, true), beat, (st.house ? 0.09 + 0.03 * e : 0.14 + 0.04 * e) * G.hats, 0.25, 'dry', 0.05);
        else mx.mono(hat(kit, false), beat, (quietBreak ? 0.07 : 0.2 + 0.12 * e) * G.hats, 0.25, 'dry');
      } else if (sixteenths || (kind === 'build' && c.p >= c.secLen - 2)) {
        const v = pos === 0 ? 0.1 : 0.15;
        mx.mono(hat(kit, false), beat, (v + ((st16 * 7) % 5) * 0.012) * G.hats, -0.3, 'dry');
      } else if (st.house && pos !== 0 && (kind !== 'intro' || c.p >= 2)) {
        // shaker 16ths: the deep-house shuffle under everything
        mx.mono(hat(kit, false), beat, (quietBreak ? 0.03 : 0.05) * G.hats, -0.35, 'dry');
      }
    }
    // little variation on every 4th bar
    if (c.p % 4 === 3 && kind !== 'break' && kind !== 'build') mx.mono(hat(kit, true), b0 + 3.75, 0.12, -0.35, 'dry', 0.1);
    // glitch: 1/32 hat ratchets (stuttered hats) every other bar
    if (st.glitch && kind !== 'break' && kind !== 'intro' && c.p % 2 === 1) {
      for (let k = 0; k < 4; k++) mx.mono(hat(kit, false), b0 + 2.5 + k / 8, (0.05 + k * 0.012) * G.hats, k % 2 ? 0.5 : -0.5, 'dry');
    }
  }
  // --- ride
  if (kind === 'drop' && (st.ride === 'drop' || (st.ride === 'drop2' && c.nth >= 1) || c.sp === 'boss2')) {
    for (let bt = 0; bt < bpb; bt++) mx.mono(ride(kit), b0 + bt + 0.5, 0.11 * G.hats, 0.4, 'dry', 0.1);
  }
  // --- builds: snare roll + riser + gap + reverse cymbal
  if (kind === 'build' || (c.intoDrop && kind === 'break' && c.last) || (c.intoDrop && kind === 'verse' && c.last)) {
    buildRoll(s, c);
  }
  // --- fills at phrase ends (not where a build roll is running)
  const rolling = kind === 'build' || c.intoDrop && c.last;
  if (!rolling && kind !== 'break' && (c.p % 8 === 7 || (c.last && c.secLen % 8 !== 0))) fill(s, c, true);
  else if (!rolling && kind === 'drop' && c.p % 4 === 3) fill(s, c, false);
  // --- ear candy into the next phrase
  if (kind === 'drop' && c.p % 8 === 7 && !c.last) {
    mx.stereo(riser(kit, s.spb * bpb), b0, 0.13, 'dry', 0.2);
    const rc = reverseCymbal(kit, s.spb);
    mx.stereo(rc, b0 + bpb - rc[0].length / mx.sr / s.spb, 0.22, 'dry', 0.1);
  } else if ((kind === 'verse' || kind === 'outro' || (kind === 'intro' && !st.gentle)) && c.p % 4 === 3 && !c.last) {
    const rc = reverseCymbal(kit, s.spb);
    mx.stereo(rc, b0 + bpb - rc[0].length / mx.sr / s.spb, 0.12, 'dry', 0.2);
  }
  // --- crashes
  if ((kind === 'drop' && c.p % 8 === 0) || (c.p === 0 && (kind === 'verse' || kind === 'outro'))) {
    mx.stereo(crash(kit), b0, kind === 'drop' ? 0.32 : 0.2, 'dry', 0.15, 0, 1.2);
  }
  if (kind === 'drop' && c.p === 0) {
    mx.mono(impact(kit), b0, 0.6, 0, 'dry', 0.35);
    mx.mono(downlifter(kit, s.spb * bpb * 2), b0, 0.18, -0.2, 'dry', 0.3);
  }
  if (kind === 'break' && c.p === 0) {
    mx.stereo(crash(kit), b0, 0.2, 'dry', 0.4);
    mx.mono(downlifter(kit, s.spb * bpb * 2), b0, 0.2, 0.2, 'dry', 0.4);
    if (c.fakeout) mx.mono(chop(kit, s.chart.rootMidi + 24 + 7, s.spb * 0.75, 'e', 'o'), b0, 0.4, 0, 'dry', 0.6, 0.4);
  }
}

function buildRoll(s: Song, c: BarCtx): void {
  const { mx, kit, bpb, st } = s;
  const b0 = c.bar * bpb;
  const isBuild = c.sec.kind === 'build';
  const half = Math.floor(c.secLen / 2);
  if (isBuild && c.p < half) return;
  const rem = isBuild ? c.secLen - c.p : 1; // bars until the drop (1 = last bar)
  const prog = isBuild ? (c.p - half + 1) / Math.max(1, c.secLen - half) : 1;
  const sn = (pitch: number) => (st.snare === 'clap' ? clap(kit) : snare(kit, st.snare === 'gated', pitch));
  const div = rem >= 4 ? 1 : rem === 3 ? 2 : rem === 2 ? 2 : 4;
  for (let bt = 0; bt < bpb; bt++) {
    let d = div;
    if (rem === 2 && bt >= 2) d = 4;
    if (rem === 1 && bt === bpb - 1) d = 8;
    for (let k = 0; k < d; k++) {
      const beat = b0 + bt + k / d;
      if (rem === 1 && bt === bpb - 1 && k / d >= 0.5) continue; // the gap before the drop
      const u = (bt + k / d) / bpb;
      const v = 0.18 + 0.32 * Math.min(1, (prog - 1 / Math.max(1, c.secLen - half)) + u / Math.max(1, c.secLen - half));
      const pitch = Math.round(prog * 6 + u * 2);
      mx.mono(st.snare === 'clap' ? snare(kit, false, pitch) : sn(pitch), beat, v, (k % 2 ? 0.1 : -0.1), 'dry', 0.2);
    }
  }
  if (c.p === half || (!isBuild && c.last)) {
    const bars = isBuild ? c.secLen - half : 1;
    mx.stereo(riser(kit, s.spb * bpb * bars), b0, 0.32, 'dry', 0.2);
  }
  if (c.last) {
    const rc = reverseCymbal(kit, s.spb * 2);
    mx.stereo(rc, b0 + bpb - rc[0].length / mx.sr / s.spb, 0.35, 'dry', 0.1);
  }
}

function fill(s: Song, c: BarCtx, big: boolean): void {
  const { mx, kit, st, bpb } = s;
  const b0 = c.bar * bpb;
  if (big && st.toms) {
    const base = 90 * Math.pow(2, ((s.chart.rootMidi % 12) - 3) / 12);
    const hz = [base * 2, base * 1.6, base * 1.33, base];
    for (let k = 0; k < 4; k++) mx.mono(tom(kit, hz[k]), b0 + 3 + k / 4, 0.38, 0.4 - k * 0.25, 'dry', 0.25);
  } else if (big) {
    for (let k = 0; k < 4; k++) mx.mono(snare(kit, false, k), b0 + 3 + k / 4, 0.18 + k * 0.06, k % 2 ? 0.2 : -0.2, 'dry', 0.2);
  } else {
    mx.mono(snare(kit, false, 2), b0 + 3.75, 0.2, 0.2, 'dry', 0.15);
  }
}

function bassLine(s: Song, c: BarCtx): void {
  const { mx, kit, st, bpb, spb, chart } = s;
  const kind = c.sec.kind;
  if (kind === 'break' || (kind === 'intro' && (st.bass !== 'acid' || c.p < 4))) return;
  if (kind === 'outro' && c.p >= Math.ceil(c.secLen / 2)) return;
  const win = callWindow(c, bpb);
  if (!win) return;
  const b0 = c.bar * bpb;
  const m = bassMidi(s, c);
  const full = kind === 'drop';
  if (c.sp === 'finisher') {
    for (let bt = 0; bt < bpb; bt++) {
      mx.mono(sub(kit, m, spb * 0.8), b0 + bt, 0.5 * G.bass, 0, 'duck');
      mx.mono(bass(kit, 'saw', m, spb * 0.6, 900, 1), b0 + bt, 0.4 * G.bass, 0, 'duck');
    }
    return;
  }
  const gap = Math.min(win[1], (c.intoDrop && c.last) ? bpb - 0.5 : bpb); // silence before a drop
  const e = c.e;
  const cut = st.bassCutoff * (0.6 + 0.6 * e);
  // drops: a clean sine sub under the bass (pumps with the sidechain)
  if (full) {
    for (let h = win[0]; h < gap; h += 2) mx.mono(sub(kit, m, Math.min(2, gap - h) * spb - 0.01), b0 + h, 0.2 * G.bass, 0, 'duck');
  }
  if (st.bass === 'acid') {
    acid(s, c);
    return;
  }
  // the next chord's root, anticipated on the last 8th/16th of odd bars (harmonic push)
  const nextM = fold(chart.rootMidi + chordSemiAt(chart, c.bar + 1), st.bassLo);
  const push = c.bar % 2 === 1 && (kind === 'drop' || kind === 'verse') && !(c.intoDrop && c.last) && !c.last;
  const put = (beat: number, len: number, midi: number, g: number, env = 1) => {
    const rel = beat - b0;
    if (rel < win[0] || rel >= gap) return;
    mx.mono(bass(kit, st.bassSound, midi, Math.min(len, gap - rel) * spb, cut, env), beat, g * G.bass, 0, 'duck');
  };
  const pat = full ? st.bass : st.bass === 'pulse8' ? 'pulse8' : 'offbeat';
  if (pat === 'pulse8') {
    for (let k = 0; k < bpb * 2; k++) put(b0 + k / 2, 0.42, (push && k === 7 ? nextM : m) + (k % 4 === 3 && full && !(push && k === 7) ? 12 : 0), 0.5);
  } else if (pat === 'offbeat') {
    for (let bt = 0; bt < bpb; bt++) put(b0 + bt + 0.5, 0.42, push && bt === bpb - 1 ? nextM : m, 0.55);
    if (full && c.bar % 2 === 1 && !push) put(b0 + 3.75, 0.2, m + 12, 0.4);
  } else if (pat === 'rolling') {
    for (let k = 0; k < bpb * 4; k++) {
      if (k % 4 === 0) continue;
      const oct = (k === 14 && c.bar % 2 === 1) || (k === 7 && c.bar % 4 === 3) ? 12 : 0;
      put(b0 + k / 4, 0.22, (push && k === 15 ? nextM : m) + oct, 0.5, k % 4 === 2 ? 0.6 : 0.3);
    }
  } else if (pat === 'swell') {
    // hard dance off-beat "reverse" bass: swells into the next kick
    for (let bt = 0; bt < bpb; bt++) put(b0 + bt + 0.45, 0.5, (push && bt === bpb - 1 ? nextM : m) + 12, 0.45);
  }
}

function acid(s: Song, c: BarCtx): void {
  const { mx, kit, st, bpb, spb, chart } = s;
  const kind = c.sec.kind;
  const pats = st.acid ?? [];
  if (!pats.length) return;
  const pi = kind === 'drop' ? (c.p % 4) : (c.p % 2) * 2;
  const steps = parseAcid(pats[pi % pats.length]).map((x) => (x.note === null ? x : { ...x, note: snapScale(chart.scale, c.chordSemi + x.note) - c.chordSemi }));
  if (c.intoDrop && c.last) for (let k = 14; k < 16; k++) steps[k] = { note: null, accent: false, slide: false };
  // cutoff "knob": slow sweep across the section, brighter in drops
  const u = (c.p % 8) / 8;
  const base = kind === 'drop' ? 700 + 1300 * (0.5 - 0.5 * Math.cos(Math.PI * 2 * u)) + 300 * c.nth : kind === 'build' ? 400 + 1000 * (c.p / c.secLen) : kind === 'intro' ? 200 + 60 * c.p : 350;
  const cut = Math.round(base / 50) * 50;
  const reso = kind === 'drop' ? 7 : 5;
  const root = fold(chart.rootMidi + c.chordSemi, st.bassLo);
  const buf = acidBar(kit, root, steps, spb / 4, cut, reso, kind === 'drop' ? 4 : 2.5, 0.16);
  mx.mono(buf, c.bar * bpb, (kind === 'drop' ? 0.42 : 0.34) * G.acid, 0.05, 'duck', 0.08, 0.15);
}

function chords(s: Song, c: BarCtx): void {
  const { mx, kit, st, bpb, spb } = s;
  const kind = c.sec.kind;
  const b0 = c.bar * bpb;
  const win = callWindow(c, bpb);
  if (!win) return;
  const barSec = bpb * spb;
  const lo = s.chart.rootMidi + 12 + 3;
  const ms = chordMidis(s, c, lo);
  if (c.sp === 'finisher') {
    const o: ChordOpts = { voices: 7, detune: 0.22, cutoff: 5200, envCut: 6000, envDecay: 0.1, attack: 0.002, release: 0.1, decay: 0.35 };
    for (let bt = 0; bt < bpb; bt++) mx.stereo(supersaw(kit, [ms[0] - 12, ...ms, ms[0] + 12], spb * 0.7, o), b0 + bt, 0.5 * G.chords, 'dry', 0.3, 0, 1.3);
    return;
  }
  const padOn = (kind !== 'drop' || st.chords === 'pad') && !c.sp;
  if (padOn) {
    let cutoff = 700 + 900 * c.e;
    if (kind === 'build') cutoff = 600 + 2400 * (c.p + 1) / c.secLen;
    if (kind === 'intro') cutoff = 500 + 900 * (c.p + 1) / c.secLen;
    const opts: ChordOpts = { ...PAD, cutoff: Math.round(cutoff / 300) * 300 };
    const g = (kind === 'drop' ? 0.26 : kind === 'break' ? 0.3 : 0.24) * G.chords;
    // 7th chords in the pads (richer harmony); the bar before a drop stops half a beat early
    const m7 = chordMidis(s, c, lo, true);
    const len = c.intoDrop && c.last ? barSec - 0.5 * spb : barSec - 0.02;
    mx.stereo(supersaw(kit, [...m7, m7[0] + 12], len, opts), b0, g, 'duck', 0.45, 0, 0.9);
  }
  if (kind === 'drop') {
    if (st.chords === 'stab') {
      const o: ChordOpts = { voices: 7, detune: 0.2, cutoff: 3200, envCut: 5000, envDecay: 0.08, attack: 0.004, release: 0.05, decay: 0.18 };
      for (const step of st.stabRhythm) {
        if (step / 4 < win[0] || step / 4 >= win[1]) continue;
        mx.stereo(supersaw(kit, [...ms, ms[0] + 12], spb * 0.22, o), b0 + step / 4, 0.42 * G.chords, 'duck', 0.25, 0.3, 1.3);
      }
    } else if (st.chords === 'saw') {
      const o: ChordOpts = { voices: 7, detune: 0.18, cutoff: 4200 + 600 * c.nth, envCut: 2800, envDecay: 0.15, attack: 0.004, release: 0.08, decay: 0 };
      // two half-bar hits so the pump re-articulates (boss phase 2: the call half only)
      for (const h of [0, 2]) {
        if (h < win[0] || h >= win[1]) continue;
        const notes = c.sp ? [ms[0], ms[0] + 7, ms[0] + 12] : [...ms, ms[0] + 12]; // boss: power chords
        mx.stereo(supersaw(kit, notes, spb * 2 - 0.02, o), b0 + h, 0.3 * G.chords, 'duck', 0.25, 0, 1.3);
      }
    } else {
      // synthwave / deep house: chord stabs on the off-beats on top of the pad
      const o: ChordOpts = { voices: 5, detune: 0.12, cutoff: 2200, envCut: 2800, envDecay: 0.1, attack: st.house ? 0.012 : 0.004, release: 0.08, decay: 0.3 };
      const m7 = st.house ? chordMidis(s, c, lo, true) : ms;
      for (const bt of [0.5, 1.5, 2.5, 3.5]) mx.stereo(supersaw(kit, m7, spb * 0.4, o), b0 + bt, 0.22 * G.chords, 'duck', 0.3, 0.2, 1.3);
    }
  }
  if (kind === 'verse' && st.chords === 'stab' && c.p % 8 >= 4) {
    const o: ChordOpts = { voices: 5, detune: 0.18, cutoff: 900, envCut: 1500, envDecay: 0.06, attack: 0.002, release: 0.05, decay: 0.15 };
    for (const step of st.stabRhythm) mx.stereo(supersaw(kit, ms, spb * 0.2, o), b0 + step / 4, 0.24, 'duck', 0.2, 0.35);
  }
  if (st.house && (kind === 'verse' || (kind === 'outro' && c.p < c.secLen - 2))) {
    // deep-house organ-ish off-beat 7th stabs, darker than in the drops
    const o: ChordOpts = { voices: 3, detune: 0.08, cutoff: 1300, envCut: 1600, envDecay: 0.08, attack: 0.012, release: 0.06, decay: 0.25 };
    const m7 = chordMidis(s, c, lo, true);
    for (const bt of [0.5, 1.5, 2.5, 3.5]) mx.stereo(supersaw(kit, m7, spb * 0.35, o), b0 + bt, 0.16 * G.chords, 'duck', 0.35, 0.25);
  }
}

/** One lead note rendered to mono (for panned voices: twin leads, layers). */
function leadMono(s: Song, sound: LeadSound, midi: number, sec: number, bright: number, idx: number): Mono {
  const { kit, st, spb } = s;
  switch (sound) {
    case 'supersaw': {
      const o: ChordOpts = { voices: 5, detune: 0.16, cutoff: 6000 * bright + 2000, envCut: 4000, envDecay: 0.12, attack: 0.004, release: 0.12, decay: 0 };
      return toMono(kit, `ss:${midi}:${kit.n(sec)}:${bright}`, supersaw(kit, [midi], sec, o));
    }
    case 'chop': {
      const vs = st.vowels ?? ['ao'];
      const v = vs[idx % vs.length];
      return chop(kit, midi, Math.min(sec, spb * 0.9), v[0], v[1] ?? v[0]);
    }
    default:
      return toMono(kit, `lead:${sound}:${midi}:${kit.n(sec)}:${bright}`, lead(kit, sound, midi, sec, bright));
  }
}

function leadNote(s: Song, sound: LeadSound, midi: number, beat: number, len: number, gain: number, idx: number, rev: number, dly: number, bright = 1): void {
  const { mx, kit, spb, st } = s;
  const sec = len * spb;
  switch (sound) {
    case 'supersaw': {
      const o: ChordOpts = { voices: 7, detune: 0.16, cutoff: 6000 * bright + 2000, envCut: 4000, envDecay: 0.12, attack: 0.004, release: 0.12, decay: 0 };
      mx.stereo(supersaw(kit, [midi], sec, o), beat, gain * 0.9, 'duck', rev, dly, 1.2);
      mx.stereo(supersaw(kit, [midi + 12], sec, { ...o, voices: 3, cutoff: 5000 }), beat, gain * 0.28, 'duck', rev, dly, 1.2);
      break;
    }
    case 'chop': {
      const vs = st.vowels ?? ['ao'];
      const v = vs[idx % vs.length];
      mx.mono(chop(kit, midi, Math.min(sec, spb * 0.9), v[0], v[1] ?? v[0]), beat, gain * 1.1, (idx % 3 - 1) * 0.15, 'duck', rev, dly);
      break;
    }
    default:
      mx.stereo(lead(kit, sound, midi, sec, bright), beat, gain, 'duck', rev, dly, sound === 'glass' ? 1.2 : 1);
  }
}

function hook(s: Song, c: BarCtx, notes: MelNote[], sound: LeadSound, gain: number, octave: number, rev: number, dly: number, bright = 1): void {
  const { chart, bpb, st } = s;
  const hb = c.bar % 4;
  const b0 = c.bar * bpb;
  const cut = c.intoDrop && c.last ? bpb - 0.5 : 99;
  notes.forEach((n, idx) => {
    if (n.beat < hb * 4 || n.beat >= hb * 4 + 4) return;
    const rel = n.beat - hb * 4;
    if (rel >= cut) return;
    const midi = chart.rootMidi + st.leadOct + octave + degSemi(chart.scale, n.deg);
    leadNote(s, sound, midi, b0 + rel, Math.min(n.len, cut - rel) * 0.95, gain * (n.accent ? 1.15 : 1), idx, rev, dly, bright);
  });
}

/**
 * Hook with every note on a mono voice at a pan position chosen per note
 * (twin leads: the call voice left, the answer voice right).
 */
function hookPanned(s: Song, c: BarCtx, notes: MelNote[], voice: (rel: number) => [LeadSound, number], gain: number, octave: number, rev: number, dly: number, bright = 1): void {
  const { chart, bpb, st, mx, spb } = s;
  const hb = c.bar % 4;
  const b0 = c.bar * bpb;
  const cut = c.intoDrop && c.last ? bpb - 0.5 : 99;
  notes.forEach((n, idx) => {
    if (n.beat < hb * 4 || n.beat >= hb * 4 + 4) return;
    const rel = n.beat - hb * 4;
    if (rel >= cut) return;
    const [sound, pan] = voice(rel);
    const midi = chart.rootMidi + st.leadOct + octave + degSemi(chart.scale, n.deg);
    const len = Math.min(n.len, cut - rel) * 0.95;
    mx.mono(leadMono(s, sound, midi, len * spb, bright, idx), b0 + rel, gain * (n.accent ? 1.15 : 1), pan, 'duck', rev, dly);
  });
}

function twinMelody(s: Song, c: BarCtx): void {
  const { st } = s;
  const tw = st.twin!;
  const kind = c.sec.kind;
  const notes = (c.p >> 2) % 2 === 1 ? s.hookB : s.hookA;
  const PAN = 0.85;
  const perBar = (): [LeadSound, number] => (c.p % 2 === 0 ? [tw.left, -PAN] : [tw.right, PAN]);
  if (kind === 'drop') {
    // half-bar exchanges: call (left) on beats 1-2, answer (right) on 3-4
    const v = (rel: number): [LeadSound, number] => (rel < 2 ? [tw.left, -PAN] : [tw.right, PAN]);
    hookPanned(s, c, notes, v, 0.36 * G.lead, 0, 0.22, 0.18);
    hookPanned(s, c, notes, (rel) => ['glass', rel < 2 ? -PAN : PAN], 0.12 * G.lead, 12, 0.3, 0.2);
  } else if (kind === 'verse') {
    hookPanned(s, c, notes, perBar, 0.3 * G.lead, 0, 0.3, 0.25, 0.7);
  } else if (kind === 'break') {
    hookPanned(s, c, notes, (rel) => ['bell', rel < 2 ? -0.6 : 0.6], 0.26 * G.lead, 0, 0.5, 0.3);
  } else if (kind === 'build' && c.p < Math.floor(c.secLen / 2)) {
    hookPanned(s, c, s.hookA, perBar, 0.2 * G.lead, 0, 0.4, 0.3, 0.5);
  } else if (kind === 'intro' && c.p >= 4) {
    hookPanned(s, c, s.hookA, (): [LeadSound, number] => ['bell', c.p % 2 === 0 ? -PAN : PAN], 0.14, 0, 0.5, 0.35);
  } else if (kind === 'outro' && c.p < Math.max(2, c.secLen - 2)) {
    hookPanned(s, c, s.hookB, (): [LeadSound, number] => ['bell', c.p % 2 === 0 ? -PAN : PAN], 0.16, 0, 0.5, 0.35);
  }
}

/** The boss: an aggressive, low motif in the call windows only (answers are drums only). */
function bossLead(s: Song, c: BarCtx): void {
  const { st, chart, bpb } = s;
  const boss = st.boss!;
  const b0 = c.bar * bpb;
  let notes: MelNote[];
  let from: number;
  if (c.sp === 'boss1') {
    if (c.p % 4 >= 2) return;
    notes = s.bossCall;
    from = (c.p % 2) * 4;
  } else {
    notes = s.bossQuick;
    from = 0;
  }
  notes.forEach((n) => {
    if (n.beat < from || n.beat >= from + 4) return;
    const rel = n.beat - from;
    const midi = chart.rootMidi + 12 + degSemi(chart.scale, c.chordDeg + n.deg);
    const len = n.len * 0.92;
    // on the dry bus: the boss does not pump with the sidechain, it bulldozes through it
    const sec = len * s.spb;
    s.mx.stereo(lead(s.kit, boss.sound as LeadKind, midi, sec), b0 + rel, 0.5 * G.lead, 'dry', 0.15, 0.1, 1.2);
    s.mx.stereo(lead(s.kit, boss.sound as LeadKind, midi + 12, sec), b0 + rel, 0.2 * G.lead, 'dry', 0.15, 0.1, 1.2);
  });
}

function melody(s: Song, c: BarCtx): void {
  const { st, mx, kit, bpb, chart } = s;
  const kind = c.sec.kind;
  if (c.sp === 'silence' || c.sp === 'finisher') return;
  if (c.sp === 'boss1' || c.sp === 'boss2') {
    bossLead(s, c);
    return;
  }
  if (st.twin) {
    twinMelody(s, c);
    return;
  }
  const answer = (c.p >> 2) % 2 === 1;
  const notes = answer ? s.hookB : s.hookA;
  if (kind === 'drop') {
    const sound = c.nth >= 1 && st.lead2 ? st.lead2 : st.lead;
    const g = (sound === 'chop' ? 0.4 : sound === 'screech' ? 0.26 : sound === 'glass' ? 0.42 : 0.3) * G.lead;
    hook(s, c, notes, sound, g, 0, 0.25, 0.22);
    // bright octave sparkle on the hook from the first bar; extra bell lift later
    hook(s, c, notes, st.sparkle ?? 'glass', 0.09 * G.lead, 12, 0.3, 0.3);
    if (c.p >= 8 || c.nth >= 1) hook(s, c, notes, 'bell', 0.12, 12, 0.3, 0.3);
    // glitch stutter of a high chord tone mid-phrase (ear candy)
    if (c.p % 8 === 3 || (st.glitch && c.p % 4 === 1)) {
      const midi = chart.rootMidi + 24 + degSemi(chart.scale, c.chordDeg + 4);
      const src = toMono(kit, `lead:glass:${midi}:st`, lead(kit, 'glass', midi, s.spb * 0.5));
      mx.mono(stutter(kit, `g${midi}`, src, s.spb / 8, 4), c.bar * bpb + 3.5, 0.16, 0.3, 'duck', 0.2, 0.3);
    }
  } else if (kind === 'break') {
    const g = (st.breakLead === 'chop' ? 0.3 : st.breakLead === 'supersaw' ? 0.22 : 0.26) * G.lead;
    const bright = c.fakeout ? 0.3 : 0.6;
    hook(s, c, notes, st.breakLead, g, 0, 0.5, 0.3, bright);
  } else if (kind === 'verse' && c.p % 8 >= 4) {
    hook(s, c, notes, st.house ? 'warm' : 'bell', st.house ? 0.13 : 0.16, 0, 0.4, 0.3, 0.5);
  } else if (kind === 'outro' && st.boss && c.p < 6) {
    // victory: the hero theme returns, bright
    hook(s, c, s.hookB, 'supersaw', 0.26 * G.lead, 0, 0.35, 0.25);
    hook(s, c, s.hookB, 'glass', 0.1 * G.lead, 12, 0.4, 0.3);
  } else if (kind === 'outro' && c.p < Math.max(2, c.secLen - 2)) {
    hook(s, c, s.hookB, 'bell', 0.14, 0, 0.5, 0.35);
  } else if (kind === 'build' && c.p < Math.floor(c.secLen / 2)) {
    hook(s, c, s.hookA, 'bell', 0.12, 0, 0.4, 0.3);
  }
}

function arp(s: Song, c: BarCtx): void {
  const { mx, kit, st, bpb, spb, chart } = s;
  const kind = c.sec.kind;
  if (c.sp) return;
  const b0 = c.bar * bpb;
  const cn = ((c.chordDeg % 7) + 7) % 7;
  const base = chart.rootMidi + 12;
  if (kind === 'break') {
    // quarter-note pluck pulse: one chord tone per beat
    for (let bt = 0; bt < bpb; bt++) {
      const d = cn + [0, 2, 4, 2][bt];
      mx.mono(pluck(kit, base + 12 + degSemi(chart.scale, d), spb * 0.5, 0.5), b0 + bt, 0.2, bt % 2 ? 0.3 : -0.3, 'duck', 0.3, 0.3);
    }
    return;
  }
  let gain = 0;
  let bright = 0.5;
  if (kind === 'intro' && (c.p >= 2 || st.gentle)) {
    gain = 0.13;
    bright = 0.15 + 0.5 * (c.p / c.secLen);
  } else if (kind === 'verse') {
    gain = 0.13;
    bright = 0.5;
  } else if (kind === 'build') {
    gain = 0.15;
    bright = 0.3 + 0.7 * ((c.p + 1) / c.secLen);
  } else if (kind === 'drop' && st.arpInDrop) {
    gain = 0.09;
    bright = 0.8;
  } else if (kind === 'outro') {
    gain = 0.1;
    bright = 0.4;
  }
  if (!gain) return;
  const gap = c.intoDrop && c.last ? bpb * 4 - 2 : bpb * 4;
  for (let k = 0; k < gap; k++) {
    const d = cn + st.arp[k % st.arp.length];
    const midi = base + degSemi(chart.scale, d);
    const acc = k % 4 === 0 ? 1.25 : 1;
    mx.mono(pluck(kit, midi, spb * 0.22, bright, st.arpSquare), b0 + k / 4, gain * acc, k % 2 ? 0.35 : -0.35, 'duck', 0.15, 0.25);
  }
}

function finalHit(s: Song): void {
  const { mx, kit, st, bpb, chart } = s;
  const beat = chart.lengthBars * bpb;
  const c = barCtx(chart, chart.lengthBars - 1, false, st);
  if (!c) return;
  mx.mono(kick(kit, st.kick), beat, 0.9, 0, 'dry');
  mx.stereo(crash(kit), beat, 0.32, 'dry', 0.3);
  mx.mono(impact(kit), beat, 0.4, 0, 'dry', 0.4);
  const ms = chordMidis(s, { ...c, chordDeg: chordDegAt(chart, 0), chordSemi: chordSemiAt(chart, 0) }, chart.rootMidi + 15);
  mx.stereo(supersaw(kit, [...ms, ms[0] + 12], s.spb * 3, { ...PAD, attack: 0.005, cutoff: 2400, envCut: 2000, envDecay: 0.3, decay: 0.8, release: 0.5 }), beat, 0.3, 'dry', 0.5);
}

// ----------------------------------------------------------- render

/**
 * Sidechain envelope from the kick beats (sample-accurate), deeper pump in
 * drops. Loops: the previous loop's last kick ducks the start, and kicks
 * repeat past the loop point so the tail (folded back later) matches.
 */
function duckEnv(s: Song, loopN: number): DuckEnv {
  const { mx } = s;
  const sr = mx.sr;
  const relN = Math.round(s.spb * 0.55 * sr);
  const attN = Math.max(1, Math.round(0.003 * sr));
  const shape = new Float32Array(relN);
  for (let k = 0; k < relN; k++) {
    const u = k / relN;
    const down = k < attN ? k / attN : 1;
    const rec = u < 0.12 ? 0 : Math.pow((u - 0.12) / 0.88, 1.6);
    shape[k] = down * (1 - rec);
  }
  const byStart = new Map<number, number>();
  s.kicks.forEach((b, j) => {
    const at = mx.at(b);
    byStart.set(at, Math.max(byStart.get(at) ?? 0, s.kickDepth[j]));
  });
  let starts = [...byStart.keys()].sort((a, b) => a - b);
  if (loopN > 0 && starts.length) {
    const base = starts.filter((a) => a < loopN);
    starts = [base[base.length - 1] - loopN, ...base, ...base.map((a) => a + loopN)];
    for (const a of base) byStart.set(a + loopN, byStart.get(a)!);
    byStart.set(base[base.length - 1] - loopN, byStart.get(base[base.length - 1])!);
  }
  return { starts: Int32Array.from(starts), depths: Float32Array.from(starts.map((a) => byStart.get(a)!)), shape };
}

/** Section fader level for an energy: ~9.5 dB from energy 0 to 1. */
function faderLevel(e: number): number {
  return Math.pow(10, (-9.5 * (1 - Math.min(1, Math.max(0, e)))) / 20);
}

/** Start and end fader level of a section (builds swell towards the drop). */
function faderEnds(sec: SongSection): [number, number] {
  const g0 = faderLevel(sec.energy);
  return [g0, sec.kind === 'build' ? faderLevel(sec.energy + 0.25) : g0];
}

/**
 * Post-compressor section fader (see faderLevel), so intros and breaks really
 * sit >= 5 dB below the drops even though the bus compressor evens things
 * out. Builds ramp up across the section; level changes ramp over one beat,
 * except into a drop, which hits at full level on its downbeat.
 */
function sectionFader(s: Song, L: Float32Array, R: Float32Array, n: number): void {
  const { chart, mx } = s;
  const beatN = Math.round(s.spb * mx.sr);
  for (let k = 0; k < chart.sections.length; k++) {
    const sec = chart.sections[k];
    const a = Math.max(0, mx.at(sec.startBar * s.bpb));
    const b = Math.min(n, k === chart.sections.length - 1 && !s.loop ? n : mx.at(sec.endBar * s.bpb));
    const secEnd = mx.at(sec.endBar * s.bpb);
    const [g0, g1] = faderEnds(sec);
    const prev = k > 0 ? chart.sections[k - 1] : s.loop ? chart.sections[chart.sections.length - 1] : sec;
    const p1 = faderEnds(prev)[1];
    const ramp = sec.kind === 'drop' ? 32 : beatN;
    const span = Math.max(1, secEnd - a);
    for (let i = a; i < b; i++) {
      const base = g0 + (g1 - g0) * Math.min(1, (i - a) / span);
      const gg = i - a < ramp ? p1 + (base - p1) * ((i - a) / ramp) : base;
      L[i] *= gg;
      R[i] *= gg;
    }
  }
}

/** Per-1024-sample-block M/S width of the high band: wide drops, slightly wider builds/breaks. */
function widthMap(s: Song, n: number): Float32Array {
  const w = new Float32Array((n >> 10) + 2).fill(1);
  for (const sec of s.chart.sections) {
    const v = sec.kind === 'drop' ? 1.4 : sec.kind === 'build' ? 1.15 : sec.kind === 'break' ? 1.08 : 1.05;
    const a = Math.max(0, s.mx.at(sec.startBar * s.bpb)) >> 10;
    const b = Math.min(n, s.mx.at(sec.endBar * s.bpb)) >> 10;
    for (let i = a; i <= b && i < w.length; i++) w[i] = v;
  }
  return w;
}

function newSong(chart: SongChart, sr: number, n: number, sends: boolean): Song {
  const st = styleFor(chart);
  const spb = 60 / chart.bpm;
  return {
    chart, st, kit: new Kit(sr), mx: new Mixer(n, sr, spb, chart.offsetSec, sends), bpb: chart.beatsPerBar, spb,
    loop: !!(chart.parts && (chart.parts as { loop?: boolean }).loop),
    hookA: parseMelody(st.hookA), hookB: parseMelody(st.hookB),
    bossCall: st.boss ? parseMelody(st.boss.call) : [], bossQuick: st.boss ? parseMelody(st.boss.quick) : [],
    kicks: [], kickDepth: [],
  };
}

/** Fold everything past loopN back onto the start (circular buffer). */
function foldTail(buf: Float32Array, loopN: number): void {
  for (let i = loopN; i < buf.length; i++) buf[i - loopN] += buf[i];
}

function finish(s: Song, out: Float32Array[], length: number, loopN: number, ceiling: number, channels: number, mixSends: boolean): Float32Array[] {
  const { mx } = s;
  const sr = mx.sr;
  const n = loopN > 0 ? loopN : mx.n;
  if (loopN > 0) {
    foldTail(mx.dryL, loopN);
    foldTail(mx.dryR, loopN);
    const h = (loopN + 1) >> 1;
    foldTail(mx.rev, h);
    foldTail(mx.dly, h);
  }
  const L = mx.dryL.subarray(0, n);
  const R = mx.dryR.subarray(0, n);
  if (mixSends) {
    const half = loopN > 0 ? (loopN + 1) >> 1 : mx.rev.length;
    const [rl, rr] = reverb(mx.rev.subarray(0, half), sr / 2, s.st.revSize, 0.45, loopN > 0);
    upsampleAdd(L, rl, s.st.revMix * 2.4);
    upsampleAdd(R, rr, s.st.revMix * 2.4);
    const [dl, dr] = pingPong(mx.dly.subarray(0, half), sr / 2, s.spb * 0.75, 0.38, 3500, loopN > 0);
    upsampleAdd(L, dl, s.st.dlyMix * 1.2);
    upsampleAdd(R, dr, s.st.dlyMix * 1.2);
  }
  // gain staging: loudest section -> MIX_RMS (keeps relative section dynamics)
  const loud = loudestSection(s, L, R, n);
  const norm = loud > 0 ? (mixSends ? MIX_RMS : MIX_RMS * 0.32) / loud : 1;
  for (let i = 0; i < n; i++) {
    L[i] *= norm;
    R[i] *= norm;
  }
  if (mixSends) glue(L, R, sr, widthMap(s, n), 1.0, 1.3, loopN > 0 ? Math.max(0, n - sr) : -1);
  else compress(L, R, sr, 0.3, 2.5, 0.01, 0.15, 1.3, loopN > 0 ? Math.max(0, n - sr) : -1);
  sectionFader(s, L, R, n);
  if (mixSends) {
    // loudness: the loudest section to MASTER_RMS after the fader, then a soft knee into the limiter
    const g = MASTER_RMS / Math.max(1e-6, loudestSection(s, L, R, n));
    for (let i = 0; i < n; i++) {
      L[i] *= g;
      R[i] *= g;
    }
    softKnee(L, R, ceiling * 0.8, ceiling * 1.25);
  }
  limit(L, R, sr, ceiling, 0.0015, 0.08, loopN > 0);
  // write output (loops repeat to fill the requested length)
  if (loopN === 0 && channels === 2 && mx.dryL.length === length) return [mx.dryL, mx.dryR];
  for (let c = 0; c < channels; c++) {
    const o = out[c] ?? (out[c] = new Float32Array(length));
    const src = channels === 2 ? (c === 0 ? L : R) : null;
    if (!src) for (let j = 0; j < n; j++) L[j] = (L[j] + R[j]) * 0.5;
    const from = src ?? L;
    for (let i = 0; i < length; i += n) o.set(from.subarray(0, Math.min(n, length - i)), i);
  }
  return out;
}

/** RMS of the loudest section (every 4th sample). */
function loudestSection(s: Song, L: Float32Array, R: Float32Array, n: number): number {
  let loud = 0;
  for (const sec of s.chart.sections) {
    const a = Math.max(0, s.mx.at(sec.startBar * s.bpb));
    const b = Math.min(n, s.mx.at(sec.endBar * s.bpb));
    let ss = 0;
    for (let i = a; i < b; i += 4) ss += L[i] * L[i] + R[i] * R[i];
    loud = Math.max(loud, Math.sqrt((4 * ss) / Math.max(1, 2 * (b - a))));
  }
  return loud;
}

function renderBuffers(chart: SongChart, sr: number, length: number, sends: boolean): { s: Song; loopN: number } {
  const loop = !!(chart.parts && (chart.parts as { loop?: boolean }).loop);
  const loopN = loop ? Math.round(chartDurationSec(chart) * sr) : 0;
  const n = loop ? loopN + Math.round(2.5 * sr) : length;
  return { s: newSong(chart, sr, n, sends), loopN };
}

export function renderMain(chart: SongChart, spec: StemSpec, length: number): Float32Array[] {
  const { s, loopN } = renderBuffers(chart, spec.sampleRate, length, true);
  // drums first (dry bus only): they define the sidechain envelope
  for (let bar = 0; bar < chart.lengthBars; bar++) {
    const c = barCtx(chart, bar, s.loop, s.st);
    if (c) drums(s, c);
  }
  s.mx.duck = duckEnv(s, loopN);
  for (let bar = 0; bar < chart.lengthBars; bar++) {
    const c = barCtx(chart, bar, s.loop, s.st);
    if (!c) continue;
    bassLine(s, c);
    chords(s, c);
    melody(s, c);
    arp(s, c);
  }
  if (!s.loop) finalHit(s);
  return finish(s, [], length, loopN, MAIN_CEILING, spec.channels, true);
}

/** Layers pump with the main kick: every beat outside breaks and the SILENCE bar. */
function layerKicks(s: Song, loopN: number): void {
  for (let bar = 0; bar < s.chart.lengthBars; bar++) {
    const c = barCtx(s.chart, bar, s.loop, s.st);
    if (!c || c.sec.kind === 'break') continue;
    for (let bt = 0; bt < s.bpb; bt++) pushKick(s, bar * s.bpb + bt, s.st.duck);
  }
  s.mx.duck = duckEnv(s, loopN);
}

/** Hype layer: 16th arp, 16th shaker, octave-up bell hook. Mono. Silent in the boss answers and SILENCE. */
export function renderHype(chart: SongChart, spec: StemSpec, length: number): Float32Array[] {
  const { s, loopN } = renderBuffers(chart, spec.sampleRate, length, false);
  const { mx, kit, bpb, spb } = s;
  layerKicks(s, loopN);
  for (let bar = 0; bar < chart.lengthBars; bar++) {
    const c = barCtx(chart, bar, s.loop, s.st);
    if (!c || c.sp === 'silence') continue;
    const kind = c.sec.kind;
    const b0 = bar * bpb;
    const lvl = kind === 'drop' ? 1 : kind === 'break' || kind === 'intro' ? 0.6 : 0.8;
    const win = callWindow(c, bpb);
    const cn = ((c.chordDeg % 7) + 7) % 7;
    const pattern = [0, 4, 7, 9, 11, 9, 7, 4, 2, 4, 7, 11, 14, 11, 9, 7];
    for (let k = 0; k < bpb * 4; k++) {
      if (c.intoDrop && c.last && k >= bpb * 4 - 2) break;
      const inCall = !!win && k / 4 >= win[0] && k / 4 < win[1] && c.sp !== 'finisher';
      if (inCall) {
        const d = cn + pattern[(k + (bar % 2) * 4) % 16];
        const midi = chart.rootMidi + 24 + degSemi(chart.scale, d);
        mx.mono(pluck(kit, midi, spb * 0.2, 0.9, true), b0 + k / 4, 0.3 * lvl * (k % 4 === 0 ? 1.2 : 1), 0, 'duck');
      }
      if (k % 2 === 1 || kind === 'drop') mx.mono(hat(kit, false), b0 + k / 4, (k % 4 === 2 ? 0.35 : 0.22) * lvl, 0, 'dry');
    }
    if ((kind === 'drop' || kind === 'break') && !c.sp) {
      hook(s, c, (c.p >> 2) % 2 ? s.hookB : s.hookA, 'bell', 0.3 * lvl, 12, 0, 0);
    }
  }
  return finish(s, [], length, loopN, HYPE_CEILING, 1, false);
}

/**
 * Overdrive layer, the track "opening up" (mono, lower rate): the hero hook an
 * octave up on a bright lead, open hats on every off-beat, crashes on phrase
 * starts. Silent in the boss calls/answers and SILENCE (the boss owns those).
 * The engine also widens the music bus while this layer is up.
 */
export function renderOverdrive(chart: SongChart, spec: StemSpec, length: number): Float32Array[] {
  const { s, loopN } = renderBuffers(chart, spec.sampleRate, length, false);
  const { mx, kit, bpb, st } = s;
  layerKicks(s, loopN);
  for (let bar = 0; bar < chart.lengthBars; bar++) {
    const c = barCtx(chart, bar, s.loop, st);
    if (!c || c.sp === 'silence') continue;
    const kind = c.sec.kind;
    const b0 = bar * bpb;
    const lvl = kind === 'drop' ? 1 : kind === 'build' ? 0.8 : kind === 'verse' ? 0.7 : 0.55;
    const gapAt = c.intoDrop && c.last ? bpb - 0.5 : bpb;
    for (let bt = 0; bt < bpb; bt++) {
      if (bt + 0.5 >= gapAt || c.sp === 'finisher') continue;
      mx.mono(hat(kit, true), b0 + bt + 0.5, (kind === 'break' ? 0.12 : 0.24) * lvl, 0, 'dry');
    }
    if (c.p % 8 === 0 && kind !== 'break') mx.mono(toMono(kit, 'crash', crash(kit)), b0, 0.3 * lvl, 0, 'dry');
    if (c.sp) continue;
    const notes = (c.p >> 2) % 2 === 1 ? s.hookB : s.hookA;
    if (kind === 'drop') hookPanned(s, c, notes, () => ['supersaw', 0], 0.3, 12, 0, 0, 1);
    else if (kind === 'break' || kind === 'verse') hookPanned(s, c, notes, () => ['glass', 0], 0.22 * lvl, 12, 0, 0, 1);
  }
  return finish(s, [], length, loopN, OD_CEILING, 1, false);
}

/** Bars of a ~10 s level-select preview loop at this tempo (4 or 8). */
export function previewBars(chart: SongChart): number {
  const bar = (chart.beatsPerBar * 60) / chart.bpm;
  return 4 * bar >= 7.5 ? 4 : 8;
}

/**
 * A short, seamlessly looping chart made of the first bars of a section
 * (default: the first drop) for the level-select preview. Section starts are
 * multiples of 4 bars, so chords and hooks line up with the full song.
 */
export function previewChart(chart: SongChart, sectionName?: string): SongChart {
  const sec = chart.sections.find((x) => x.name === sectionName) ?? chart.sections.find((x) => x.kind === 'drop') ?? chart.sections[0];
  const bars = previewBars(chart);
  const shift = sec.startBar;
  return {
    ...chart,
    lengthBars: bars,
    offsetSec: 0,
    progression: chart.progression.map((_, i) => chart.progression[(i + shift) % chart.progression.length]),
    sections: [{ ...sec, startBar: 0, endBar: bars }],
    parts: { ...(chart.parts ?? {}), loop: true, preview: true },
  };
}

export const neonSynth: TrackSynth = {
  id: 'neon',
  stems(): StemSpec[] {
    const low = trackQuality() === 'low';
    return [
      { id: 'main', channels: 2, sampleRate: low ? 22050 : 44100 },
      { id: 'hype', channels: 1, sampleRate: low ? 16000 : 24000 },
      { id: 'overdrive', channels: 1, sampleRate: low ? 16000 : 22050 },
    ];
  },
  renderPCM(chart, stem, length) {
    if (stem.id === 'hype') return renderHype(chart, stem, length);
    if (stem.id === 'overdrive') return renderOverdrive(chart, stem, length);
    return renderMain(chart, stem, length);
  },
};
