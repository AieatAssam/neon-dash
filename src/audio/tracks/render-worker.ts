/**
 * Web Worker that renders one stem off the main thread (the loading screen
 * keeps animating and the next level can be prepared during play).
 * Message in: { id, chart, spec, length }; out: { id, data } with the PCM
 * buffers transferred, or { id, error }.
 */
import type { SongChart } from '../../sim/song';
import type { StemSpec } from '../types';
import { neonSynth } from '../synth/neon';
import { placeholderSynth } from '../synth/placeholder';

interface Req { id: number; chart: SongChart; spec: StemSpec; length: number }

const ctx = self as unknown as { onmessage: ((e: MessageEvent<Req>) => void) | null; postMessage(m: unknown, transfer?: Transferable[]): void };

ctx.onmessage = (e) => {
  const { id, chart, spec, length } = e.data;
  try {
    // (imports the synths directly, not ./index, so the worker does not bundle itself)
    const synth = chart.synth === placeholderSynth.id ? placeholderSynth : neonSynth;
    if (!synth.renderPCM) throw new Error('synth has no renderPCM');
    const data = synth.renderPCM(chart, spec, length);
    ctx.postMessage({ id, data }, data.map((d) => d.buffer as ArrayBuffer));
  } catch (err) {
    ctx.postMessage({ id, error: String(err) });
  }
};
