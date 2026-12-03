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
import type { SongChart } from '../../sim/song';
import type { StemSpec, TrackSynth } from '../types';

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

let worker: Worker | null | undefined;
let nextId = 1;
const pending = new Map<number, { resolve: (d: Float32Array[]) => void; reject: (e: unknown) => void }>();

function getWorker(): Worker | null {
  if (worker !== undefined) return worker;
  worker = null;
  try {
    if (typeof Worker === 'undefined') return null;
    const w = new Worker(new URL('./render-worker.ts', import.meta.url), { type: 'module' });
    w.onmessage = (e: MessageEvent<{ id: number; data?: Float32Array[]; error?: string }>) => {
      const p = pending.get(e.data.id);
      if (!p) return;
      pending.delete(e.data.id);
      if (e.data.data) p.resolve(e.data.data);
      else p.reject(new Error(e.data.error ?? 'render failed'));
    };
    w.onerror = () => {
      // worker unusable (blocked, failed to load): reject everything, fall back to sync
      worker = null;
      for (const p of pending.values()) p.reject(new Error('render worker failed'));
      pending.clear();
    };
    worker = w;
  } catch {
    worker = null;
  }
  return worker;
}

/**
 * Render one stem, in a Web Worker when available (falls back to rendering
 * synchronously on this thread, e.g. in Node or if the worker fails).
 */
export async function renderStemPCM(synth: TrackSynth, chart: SongChart, spec: StemSpec, length: number): Promise<Float32Array[]> {
  if (!synth.renderPCM) throw new Error(`synth ${synth.id} has no renderPCM`);
  // the worker knows the built-in synths only
  const w = synth === neonSynth || synth === placeholderSynth ? getWorker() : null;
  if (w) {
    try {
      return await new Promise<Float32Array[]>((resolve, reject) => {
        const id = nextId++;
        pending.set(id, { resolve, reject });
        w.postMessage({ id, chart, spec, length });
      });
    } catch {
      /* fall through to the synchronous path */
    }
  }
  return synth.renderPCM(chart, spec, length);
}
