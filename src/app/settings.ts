import type { QualitySetting } from '../render/types';
import { loadJSON, saveJSON } from './storage';

export interface Settings {
  volume: number;
  muted: boolean;
  /** ms; positive when sound reaches the player late (Bluetooth). */
  audioOffsetMs: number;
  reducedFlash: boolean;
  /** 0..1 screen shake intensity. */
  shake: number;
  quality: QualitySetting;
  haptics: boolean;
  showCueMarkers: boolean;
}

export function defaultSettings(): Settings {
  let reduced = false;
  try {
    reduced = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
  } catch { /* ignore */ }
  return { volume: 0.8, muted: false, audioOffsetMs: 0, reducedFlash: reduced, shake: reduced ? 0 : 1, quality: 'auto', haptics: true, showCueMarkers: true };
}

export function loadSettings(): Settings {
  return { ...defaultSettings(), ...loadJSON<Partial<Settings>>('settings', {}) };
}

export function saveSettings(s: Settings): void {
  saveJSON('settings', s);
}
