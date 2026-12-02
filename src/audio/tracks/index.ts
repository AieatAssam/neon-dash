/**
 * Track synth registry. chart.synth selects the renderer; unknown ids fall
 * back to the full "neon" synth. Register new synths here.
 *
 * 'neon' is the full arrangement synth (src/audio/synth/neon.ts). Quality:
 * setTrackQuality('low') renders main at 22.05 kHz and the hype layer at
 * 16 kHz (auto-selected on devices with <= 2 GB RAM or <= 2 cores).
 */
import { neonSynth } from '../synth/neon';
import { placeholderSynth } from '../synth/placeholder';
import type { TrackSynth } from '../types';

export { setTrackQuality, trackQuality } from '../synth/neon';

const SYNTHS = new Map<string, TrackSynth>([
  [placeholderSynth.id, placeholderSynth],
  [neonSynth.id, neonSynth],
]);

export function registerSynth(s: TrackSynth): void {
  SYNTHS.set(s.id, s);
}

export function synthFor(id: string): TrackSynth {
  return SYNTHS.get(id) ?? neonSynth;
}
