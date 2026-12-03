/**
 * Player settings, persisted through the guarded storage wrapper.
 * Unknown/missing fields fall back to defaults, so older saves migrate by merge.
 */
import type { QualitySetting } from '../render/types';
import { loadJSON, saveJSON } from './storage';

export const SETTINGS_VERSION = 3;

export interface Settings {
  /** Music (master) volume 0..1. */
  volume: number;
  /** Sound-effect volume 0..1 (relative to the music volume). */
  sfxVolume: number;
  muted: boolean;
  /** ms; positive when sound reaches the player late (Bluetooth). */
  audioOffsetMs: number;
  /** No full-screen flashes, gentler beat pulses. */
  reducedFlash: boolean;
  /** No shake / zoom punch, calmer UI animation. */
  reducedMotion: boolean;
  /** 0..1 screen shake intensity (0 when reducedMotion). */
  shake: number;
  quality: QualitySetting;
  haptics: boolean;
  showCueMarkers: boolean;
  /**
   * Timing guide (a ring closing onto each of the next cues): 'auto' = on in
   * level 1 and in practice, off elsewhere; 'on' / 'off' everywhere. New verbs
   * are always guided once, whatever this says.
   */
  timingGuide: 'auto' | 'on' | 'off';
  /** 0..1 post-FX intensity (bloom boost, flashes, chroma, blur, strobes); gameplay readability is kept at any value. */
  fxIntensity: number;
  /** v3: race a ghost of your best run, your last run, or none. */
  ghost: 'off' | 'best' | 'last';
  /** v3: play the focused card's song on the level select (after the first gesture). */
  songPreview: boolean;
  /** Bumped when the schema changes. */
  v: number;
}

function prefersReducedMotion(): boolean {
  try {
    return globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
  } catch {
    return false;
  }
}

export function defaultSettings(): Settings {
  const reduced = prefersReducedMotion();
  return {
    volume: 0.8, sfxVolume: 0.9, muted: false, audioOffsetMs: 0, reducedFlash: reduced, reducedMotion: reduced,
    shake: reduced ? 0 : 1, quality: 'auto', haptics: true, showCueMarkers: true, timingGuide: 'auto', fxIntensity: 0.8, ghost: 'best', songPreview: true, v: SETTINGS_VERSION,
  };
}

const clamp = (v: unknown, lo: number, hi: number, d: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d);
const QUALITIES: QualitySetting[] = ['auto', 'low', 'med', 'high', 'ultra'];

/** Validate and migrate any stored shape into a full Settings object. */
export function migrateSettings(raw: unknown): Settings {
  const d = defaultSettings();
  if (!raw || typeof raw !== 'object') return d;
  const r = raw as Partial<Settings>;
  const s: Settings = {
    volume: clamp(r.volume, 0, 1, d.volume),
    sfxVolume: clamp(r.sfxVolume, 0, 1, d.sfxVolume),
    muted: typeof r.muted === 'boolean' ? r.muted : d.muted,
    audioOffsetMs: Math.round(clamp(r.audioOffsetMs, -300, 300, d.audioOffsetMs)),
    reducedFlash: typeof r.reducedFlash === 'boolean' ? r.reducedFlash : d.reducedFlash,
    // v1 tied reduced motion to the reduced-flash checkbox
    reducedMotion: typeof r.reducedMotion === 'boolean' ? r.reducedMotion : typeof r.reducedFlash === 'boolean' ? r.reducedFlash : d.reducedMotion,
    shake: clamp(r.shake, 0, 1, d.shake),
    quality: QUALITIES.includes(r.quality as QualitySetting) ? (r.quality as QualitySetting) : d.quality,
    haptics: typeof r.haptics === 'boolean' ? r.haptics : d.haptics,
    showCueMarkers: typeof r.showCueMarkers === 'boolean' ? r.showCueMarkers : d.showCueMarkers,
    timingGuide: r.timingGuide === 'on' || r.timingGuide === 'off' ? r.timingGuide : 'auto',
    fxIntensity: clamp(r.fxIntensity, 0, 1, d.fxIntensity),
    ghost: r.ghost === 'off' || r.ghost === 'last' ? r.ghost : 'best',
    songPreview: typeof r.songPreview === 'boolean' ? r.songPreview : d.songPreview,
    v: SETTINGS_VERSION,
  };
  if (s.reducedMotion) s.shake = 0;
  return s;
}

export function loadSettings(): Settings {
  return migrateSettings(loadJSON<unknown>('settings', null));
}

export function saveSettings(s: Settings): void {
  saveJSON('settings', { ...s, v: SETTINGS_VERSION });
}
