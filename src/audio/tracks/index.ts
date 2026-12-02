/**
 * Track synth registry. chart.synth selects the renderer; unknown ids fall
 * back to the placeholder. Register new synths here.
 */
import { placeholderSynth } from '../synth/placeholder';
import type { TrackSynth } from '../types';

const SYNTHS = new Map<string, TrackSynth>([[placeholderSynth.id, placeholderSynth]]);

export function registerSynth(s: TrackSynth): void {
  SYNTHS.set(s.id, s);
}

export function synthFor(id: string): TrackSynth {
  return SYNTHS.get(id) ?? placeholderSynth;
}
