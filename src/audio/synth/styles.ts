/**
 * Per-track sound design and writing for the 'neon' synth: drum kit, bass
 * pattern, chord treatment, lead sound and the hooks (in scale degrees, see
 * parseMelody). Charts without an entry get a preset picked by tempo with a
 * hook generated from the chart id, so procedurally generated charts also get
 * a full arrangement.
 */
import type { SongChart } from '../../sim/song';
import { hashString, mulberry32 } from '../../sim/rng';
import type { BassStyle, KickStyle, LeadKind } from './instruments';
import { chordDegAt } from './theory';

export type BassPattern = 'pulse8' | 'offbeat' | 'rolling' | 'acid' | 'swell';
export type ChordMode = 'pad' | 'stab' | 'saw';
export type LeadSound = 'supersaw' | 'chop' | LeadKind;

export interface Style {
  kick: KickStyle;
  /** Tune the kick body to the key root (hard dance kicks). */
  tunedKick?: boolean;
  snare: 'clap' | 'snare' | 'gated';
  bass: BassPattern;
  bassSound: BassStyle;
  bassCutoff: number;
  /** Lowest MIDI note for the bass root (bass is folded into [bassLo, bassLo+12)). */
  bassLo: number;
  chords: ChordMode;
  /** 16th-step positions of drop stabs within a bar. */
  stabRhythm: number[];
  lead: LeadSound;
  /** Lead used in the second drop (defaults to lead). */
  lead2?: LeadSound;
  breakLead: LeadSound;
  /** 4-bar hooks (A then answer B). */
  hookA: string;
  hookB: string;
  /** Semitones above rootMidi for hook degree 0. */
  leadOct: number;
  /** Arp: 16 degree offsets from the bar's chord root. */
  arp: number[];
  arpSquare: boolean;
  arpInDrop: boolean;
  hats16: boolean;
  openHat: boolean;
  ride: 'none' | 'drop2' | 'drop';
  toms: boolean;
  /** Sidechain depth 0..1. */
  duck: number;
  revSize: number;
  revMix: number;
  dlyMix: number;
  /** Tutorial-friendly: softer intro kick plus rim on every beat. */
  gentle?: boolean;
  /** Acid bar patterns (16 tokens: semitones from chord root, '.', '!' accent, '~' slide). */
  acid?: string[];
  /** Vowel pairs cycled by the chop lead. */
  vowels?: string[];
  /** Bright octave-up layer doubling the drop hook (default 'glass'). */
  sparkle?: LeadSound;
  /**
   * Call-and-response twin leads (twin-signal): the call voice is panned
   * left, the answer voice right. Verses alternate per bar, drops per half bar.
   */
  twin?: { left: LeadSound; right: LeadSound };
  /**
   * Boss arrangement (final-frequency), keyed by section name: BOSS PHASE 1
   * (2-bar call, 2-bar drums-only answer), BOSS PHASE 2 (half-bar exchanges),
   * SILENCE (ticks only), FINISHER (on-beat hits). Motifs are in degrees
   * relative to the bar's chord root; `call` is 2 bars, `quick` half a bar.
   */
  boss?: { call: string; quick: string; sound: LeadSound };
  /** Glitch ear candy: 1/32 hat ratchets and lead stutters at phrase ends. */
  glitch?: boolean;
  /** Deep-house groove: shaker 16ths, off-beat open hats everywhere, off-beat chord stabs. */
  house?: boolean;
}

const BASE: Style = {
  kick: 'punch', snare: 'clap', bass: 'offbeat', bassSound: 'saw', bassCutoff: 520, bassLo: 31,
  chords: 'stab', stabRhythm: [2, 6, 10, 14], lead: 'supersaw', breakLead: 'bell',
  hookA: '', hookB: '', leadOct: 24, arp: [0, 2, 4, 7, 4, 2, 4, 7, 0, 2, 4, 7, 9, 7, 4, 2], arpSquare: false,
  arpInDrop: true, hats16: true, openHat: true, ride: 'none', toms: false, duck: 0.6, revSize: 0.6, revMix: 0.25, dlyMix: 0.2,
};

export const STYLES: Record<string, Style> = {
  'first-spark': {
    ...BASE,
    kick: 'soft', snare: 'gated', bass: 'pulse8', bassSound: 'saw', bassCutoff: 420, bassLo: 29,
    chords: 'pad', lead: 'warm', breakLead: 'bell', leadOct: 24,
    // F C Dm Bb
    // a 4-note pickup motif (C D F C) sequenced through the chords
    hookA: '4:.5 5:.5 7:1 4:1 2:1 | 4:.5 5:.5 6:1 4:1 1:1 | 5:.5 6:.5 7:1 5:1 4:1 | 3:1.5 4:.5 5:2',
    hookB: '4:.5 5:.5 7:1 4:1 2:1 | 4:.5 5:.5 6:1 4:1 1:1 | 7:.5 8:.5 9:1 7:1 5:1 | 4:1.5 3:.5 2:2',
    arp: [0, 4, 7, 4, 9, 4, 7, 4, 0, 4, 7, 4, 11, 9, 7, 4], arpSquare: false, arpInDrop: true,
    hats16: false, openHat: false, ride: 'none', toms: true, duck: 0.3, revSize: 0.75, revMix: 0.32, dlyMix: 0.26, gentle: true,
  },
  'chrome-heartbeat': {
    ...BASE,
    kick: 'punch', snare: 'clap', bass: 'offbeat', bassSound: 'saw', bassCutoff: 600, bassLo: 31,
    chords: 'stab', stabRhythm: [0, 3, 6, 10, 12], lead: 'chop', lead2: 'supersaw', breakLead: 'chop', leadOct: 24,
    // Gm Cm Eb Dm, syncopated chop hook
    hookA: 'r:.5 4:.25 4:.25 r:.25 2:.5 r:.25 4:.5 r:.5 2:.25 0:.75 | r:.5 2:.25 2:.25 r:.25 0:.5 r:.25 2:.5 r:.5 0:.25 -2:.75 | r:.5 2:.25 2:.25 r:.25 4:.5 r:.25 2:.5 r:.5 0:.25 -2:.75 | r:.5 1:.25 1:.25 r:.25 -1:.5 r:.25 1:.5 r:.5 3:.25 1:.75',
    hookB: 'r:.5 4:.25 4:.25 r:.25 2:.5 r:.25 4:.5 r:.5 2:.25 0:.75 | r:.5 2:.25 2:.25 r:.25 0:.5 r:.25 2:.5 r:.5 0:.25 -2:.75 | r:.5 4:.25 4:.25 r:.25 6:.5 r:.25 4:.5 r:.5 2:.25 4:.75 | r:.5 3:.25 3:.25 r:.25 1:.5 r:.25 -1:.5 r:.5 1:.25 4:.75',
    arp: [0, 7, 4, 7, 2, 7, 4, 7, 0, 7, 4, 7, 9, 7, 4, 2], arpSquare: true, arpInDrop: false,
    hats16: true, openHat: true, ride: 'drop2', toms: false, duck: 0.75, revSize: 0.55, revMix: 0.2, dlyMix: 0.22,
    vowels: ['ao', 'eo', 'au', 'ei'],
  },
  'voltage-alley': {
    ...BASE,
    kick: 'punch', snare: 'clap', bass: 'rolling', bassSound: 'reese', bassCutoff: 700, bassLo: 33,
    chords: 'saw', lead: 'supersaw', breakLead: 'bell', leadOct: 24,
    // Am F C G
    hookA: '4:.75 4:.75 2:.5 0:1 2:1 | 0:.75 0:.75 -2:.5 0:1 2:1 | 4:.75 4:.75 6:.5 4:1 2:1 | 3:.75 1:.75 -1:.5 1:2',
    hookB: '4:.75 4:.75 2:.5 0:1 2:1 | 0:.75 0:.75 -2:.5 0:1 2:1 | 6:.75 7:.75 6:.5 4:1 2:1 | 3:.75 4:.75 3:.5 1:1 -1:1',
    hats16: true, openHat: true, ride: 'drop2', toms: false, duck: 0.65,
  },
  'acid-rain': {
    ...BASE,
    kick: 'rumble', snare: 'clap', bass: 'acid', bassSound: 'saw', bassCutoff: 380, bassLo: 36,
    chords: 'stab', stabRhythm: [3, 11], lead: 'siren', breakLead: 'siren', leadOct: 24,
    // Em Em D F (phrygian): an 8th-note siren riff with the b2 (F) as the hook note
    hookA: '7:.5 7:.5 8:.5 7:.5 4:1 3:1 | 7:.5 7:.5 8:.5 10:.5 9:1 7:1 | 6:.5 6:.5 7:.5 6:.5 3:1 5:1 | 8:1.5 7:.5 8:2',
    hookB: '7:.5 7:.5 8:.5 7:.5 4:1 3:1 | 7:.5 7:.5 8:.5 10:.5 9:1 7:1 | 10:.5 10:.5 9:.5 8:.5 6:1 5:1 | 8:1 7:1 8:1 7:1',
    arp: [0, 7, 12, 7, 0, 7, 12, 13, 0, 7, 12, 7, 0, 12, 10, 7], arpSquare: true, arpInDrop: false,
    hats16: true, openHat: true, ride: 'drop', toms: false, duck: 0.5, revSize: 0.5, revMix: 0.18, dlyMix: 0.3,
    acid: [
      '0! 0 12 0 . 0 3~ 5 0 . 12! 0 7~ 8 0 .',
      '0! 0 12 0 . 0 3~ 5 0 . 13! 12 . 10~ 12 7',
      '0! . 0 12~ 0 0 3 . 0! 7 0 10~ 12 0 3 .',
      '0! 0 12 . 0! 3~ 5 . 0 12~ 13 12 0 7! 10~ 12',
    ],
  },
  overclock: {
    ...BASE,
    kick: 'hard', tunedKick: true, snare: 'snare', bass: 'swell', bassSound: 'swell', bassCutoff: 900, bassLo: 30,
    chords: 'saw', lead: 'screech', lead2: 'supersaw', breakLead: 'supersaw', leadOct: 24,
    // F#m D Bm E, euphoric anthem hook
    hookA: '4:1 2:.5 4:.5 r:.5 4:.5 7:1 | 7:1 6:.5 4:.5 r:.5 2:.5 0:1 | 5:1 4:.5 2:.5 r:.5 2:.5 4:1 | 3:1.5 4:.5 6:1 4:1',
    hookB: '4:1 2:.5 4:.5 r:.5 4:.5 7:1 | 7:1 6:.5 4:.5 r:.5 2:.5 0:1 | 7:1 6:.5 5:.5 r:.5 4:.5 2:1 | 6:1 4:.5 6:.5 8:2',
    arp: [0, 4, 7, 9, 7, 4, 7, 11, 0, 4, 7, 9, 11, 9, 7, 4],
    hats16: true, openHat: true, ride: 'drop', toms: true, duck: 0.55, revSize: 0.7, revMix: 0.24, dlyMix: 0.18,
  },
  'endless-grid': {
    ...BASE,
    kick: 'punch', snare: 'clap', bass: 'rolling', bassSound: 'saw', bassCutoff: 650, bassLo: 31,
    chords: 'stab', stabRhythm: [2, 5, 8, 10, 14], lead: 'supersaw', lead2: 'chop', breakLead: 'warm', leadOct: 36,
    // Cm Ab Fm Bb
    hookA: '4:.75 2:.75 0:.5 2:.5 4:.5 2:1 | 2:.75 0:.75 -2:.5 0:.5 2:.5 4:1 | 2:.75 0:.75 -2:.5 0:.5 2:.5 0:1 | 1:.75 -1:.75 1:.5 3:.5 4:.5 3:1',
    hookB: '4:.75 2:.75 0:.5 2:.5 4:.5 2:1 | 2:.75 0:.75 -2:.5 0:.5 2:.5 4:1 | 5:.75 4:.75 2:.5 4:.5 5:.5 7:1 | 6:.75 4:.75 3:.5 1:.5 3:.5 -1:1',
    hats16: true, openHat: true, ride: 'drop2', toms: false, duck: 0.65,
    vowels: ['ao', 'ei', 'ou', 'ae'],
  },
  'glass-circuit': {
    ...BASE,
    kick: 'punch', snare: 'clap', bass: 'pulse8', bassSound: 'square', bassCutoff: 700, bassLo: 26,
    chords: 'stab', stabRhythm: [0, 3, 6, 8, 11, 14], lead: 'glass', lead2: 'glass', breakLead: 'glass', leadOct: 24, sparkle: 'bell',
    // Dm F C Bb: one bell motif (A D A F# E D) sequenced down the chords
    hookA: '4:.5 7:.5 4:.5 9:.5 8:1 7:1 | 4:.5 9:.5 4:.5 9:.5 8:1 6:1 | 3:.5 6:.5 3:.5 8:.5 7:1 6:1 | 2:.5 5:.5 2:.5 7:.5 6:1 4:1',
    hookB: '4:.5 7:.5 4:.5 9:.5 8:1 7:1 | 4:.5 9:.5 4:.5 9:.5 8:1 6:1 | 8:.5 6:.5 8:.5 10:.5 8:1 7:1 | 7:.5 5:.5 4:.5 2:.5 4:2',
    arp: [0, 7, 4, 9, 7, 11, 9, 14, 0, 7, 4, 9, 11, 9, 7, 4], arpSquare: false, arpInDrop: true,
    hats16: true, openHat: true, ride: 'drop2', toms: false, duck: 0.6, revSize: 0.7, revMix: 0.26, dlyMix: 0.3, glitch: true,
  },
  'twin-signal': {
    ...BASE,
    kick: 'punch', snare: 'clap', bass: 'rolling', bassSound: 'reese', bassCutoff: 650, bassLo: 28,
    chords: 'stab', stabRhythm: [0, 6, 12], lead: 'warm', breakLead: 'bell', leadOct: 24, sparkle: 'glass',
    // Em C G D: every half bar is a call (E E G E) and its echo a 5th lower
    hookA: '7:.5 7:.5 9:.5 7:.5 4:.5 4:.5 6:.5 4:.5 | 7:.5 7:.5 9:.5 7:.5 5:.5 5:.5 7:.5 5:.5 | 6:.5 6:.5 8:.5 6:.5 4:.5 4:.5 6:.5 4:.5 | 8:.5 8:.5 10:.5 8:.5 5:1 6:1',
    hookB: '7:.5 7:.5 9:.5 7:.5 4:.5 4:.5 6:.5 4:.5 | 7:.5 7:.5 9:.5 7:.5 5:.5 5:.5 7:.5 5:.5 | 9:.5 9:.5 11:.5 9:.5 6:.5 6:.5 8:.5 6:.5 | 8:.5 10:.5 12:.5 10:.5 8:1 7:1',
    arp: [0, 4, 7, 4, 0, 4, 7, 11, 0, 4, 7, 4, 9, 7, 4, 2], arpSquare: true, arpInDrop: false,
    hats16: true, openHat: true, ride: 'drop2', toms: false, duck: 0.7, revSize: 0.55, revMix: 0.2, dlyMix: 0.22,
    twin: { left: 'warm', right: 'pulse' },
  },
  'final-frequency': {
    ...BASE,
    kick: 'hard', tunedKick: true, snare: 'snare', bass: 'swell', bassSound: 'swell', bassCutoff: 950, bassLo: 30,
    chords: 'saw', lead: 'supersaw', lead2: 'supersaw', breakLead: 'supersaw', leadOct: 24, sparkle: 'glass',
    // C#m A F#m G# (harmonic minor): heroic theme
    hookA: '7:.75 6:.25 7:.5 9:.5 11:1 9:1 | 7:.75 6:.25 7:.5 9:.5 12:1 11:1 | 10:.75 9:.25 10:.5 12:.5 11:1 9:1 | 8:1.5 6:.5 4:2',
    hookB: '7:.75 6:.25 7:.5 9:.5 11:1 9:1 | 7:.75 6:.25 7:.5 9:.5 12:1 11:1 | 10:.75 9:.25 10:.5 12:.5 11:1 9:1 | 11:1 10:.5 8:.5 6:1 4:1',
    arp: [0, 4, 7, 9, 7, 4, 7, 11, 0, 4, 7, 9, 11, 9, 7, 4], arpInDrop: false,
    hats16: true, openHat: true, ride: 'drop', toms: true, duck: 0.6, revSize: 0.75, revMix: 0.24, dlyMix: 0.18,
    // boss: root-root-root, up a 4th, chromatic slide down to the leading tone
    boss: { call: '0:.5 0:.25 0:.25 3:.5 2:.5 1:.5 0:.5 -1:1 | 4:.5 4:.25 4:.25 3:.5 2:.5 0:1 r:1', quick: '0:.25 0:.25 3:.25 1:.25 0:1', sound: 'boss' },
  },
  afterhours: {
    ...BASE,
    kick: 'punch', snare: 'clap', bass: 'offbeat', bassSound: 'sub', bassCutoff: 480, bassLo: 27,
    chords: 'pad', lead: 'warm', lead2: 'glass', breakLead: 'bell', leadOct: 24, sparkle: 'glass',
    // Ebm Ab Gb Db (dorian): lazy sunrise melody
    hookA: '4:1.5 6:.5 7:1 8:1 | 7:1.5 5:.5 4:2 | 6:1.5 8:.5 9:1 8:1 | 8:1.5 7:.5 5:2',
    hookB: '4:1.5 6:.5 7:1 8:1 | 7:1.5 5:.5 4:2 | 9:1.5 8:.5 6:1 4:1 | 5:1.5 6:.5 7:2',
    arp: [0, 4, 7, 11, 9, 7, 4, 2, 0, 4, 7, 11, 14, 11, 9, 7], arpSquare: false, arpInDrop: true,
    hats16: false, openHat: true, ride: 'none', toms: false, duck: 0.45, revSize: 0.85, revMix: 0.3, dlyMix: 0.28, house: true,
  },
};

/** Algorithmic 4-bar hook for charts without hand-written ones: chord tones on strong beats, steps between. */
function generateHook(chart: SongChart, seed: number, answer: boolean): string {
  const rnd = mulberry32(seed);
  const rhythms = [
    [0.75, 0.75, 0.5, 1, 1],
    [1, 0.5, 0.5, 1, 1],
    [1.5, 0.5, 1, 1],
    [0.5, 0.5, 0.5, 0.5, 1, 1],
  ];
  const bars: string[] = [];
  let prev = 4;
  for (let b = 0; b < 4; b++) {
    const r = rhythms[Math.floor(rnd() * rhythms.length)];
    const c = chordDegAt(chart, b);
    const cn = ((c % 7) + 7) % 7;
    const tones = [cn, cn + 2, cn + 4, cn + 7].map((d) => (d > 8 ? d - 7 : d));
    const toks: string[] = [];
    let beat = 0;
    r.forEach((len, i) => {
      let d: number;
      const strong = beat % 1 === 0;
      if (strong) d = tones.reduce((a, t) => (Math.abs(t - prev) < Math.abs(a - prev) ? t : a), tones[0]);
      else d = prev + (rnd() < 0.5 ? 1 : -1);
      if (answer && b >= 2 && i === r.length - 1) d = tones[0];
      prev = d;
      toks.push(`${d}:${len}`);
      beat += len;
    });
    bars.push(toks.join(' '));
  }
  return bars.join(' | ');
}

/** Style for a chart: hand-written entry, else a tempo preset with a generated hook. */
export function styleFor(chart: SongChart): Style {
  const s = STYLES[chart.id];
  if (s) return s;
  const seed = hashString(chart.id);
  let preset: Style;
  if (chart.bpm < 124) preset = STYLES['first-spark'];
  else if (chart.bpm < 133) preset = STYLES['chrome-heartbeat'];
  else if (chart.bpm < 140) preset = STYLES['voltage-alley'];
  else if (chart.bpm < 150) preset = STYLES['acid-rain'];
  else preset = STYLES.overclock;
  return { ...preset, lead: preset.lead === 'chop' ? 'supersaw' : preset.lead, hookA: generateHook(chart, seed, false), hookB: generateHook(chart, seed, true) };
}
