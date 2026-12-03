/**
 * Editing tools that make several objects at once (pure document functions,
 * the UI wraps each in one undoable command).
 */
import { PATH_RES } from './analysis';
import { kindDef } from './catalogue';
import { defaultParams, objectSpan, quant, type DocObject, type EditorDoc } from './doc';

/** Min/max of the ghost path over a beat range (NaN-free), or null. */
export function pathRange(path: Float32Array, from: number, to: number): { lo: number; hi: number } | null {
  let lo = Infinity, hi = -Infinity;
  for (let k = Math.max(0, Math.floor(from * PATH_RES)); k <= Math.min(path.length - 1, Math.ceil(to * PATH_RES)); k++) {
    const v = path[k];
    if (Number.isNaN(v)) continue;
    lo = Math.min(lo, v);
    hi = Math.max(hi, v);
  }
  return Number.isFinite(lo) ? { lo, hi } : null;
}

/**
 * Fit floor and ceiling blocks around the ghost path between two beats
 * (the editor's "auto-ground"): `gap` tiles of clearance centred on the path.
 */
export function fitTunnel(doc: EditorDoc, path: Float32Array, from: number, to: number, o: { gap?: number; ceil?: number; every?: number } = {}): DocObject[] {
  const gap = o.gap ?? 4.2, ceil = o.ceil ?? 8, every = o.every ?? 0.5;
  const out: DocObject[] = [];
  for (let b = from; b < to - 1e-9; b += every) {
    const r = pathRange(path, b - every * 0.5, b + every * 1.5);
    if (!r) continue;
    const bottomTop = r.lo - gap / 2;
    const topBottom = r.hi + gap / 2;
    if (bottomTop > 0.25) out.push(mk(doc, 'block', b, 0, { w: every, h: quant(bottomTop) }));
    if (topBottom < ceil - 0.25) out.push(mk(doc, 'block', b, quant(topBottom), { w: every, h: quant(ceil - topBottom), style: 'glass' }));
  }
  return out;
}

export function mk(doc: EditorDoc, kind: string, beat: number, y = kindDef(kind)?.y?.default ?? 0, p: DocObject['p'] = {}): DocObject {
  return { id: doc.nextId++, kind, beat: quant(beat), y: quant(y), p: { ...defaultParams(kind), ...p } };
}

/** Beat range covered by objects (anchor to end of span). */
export function rangeOf(objs: DocObject[]): { lo: number; hi: number } {
  let lo = Infinity, hi = -Infinity;
  for (const o of objs) { lo = Math.min(lo, o.beat); hi = Math.max(hi, o.beat + objectSpan(o)); }
  return { lo, hi };
}

/** Copies of `objs` shifted by `shift` beats with fresh ids. */
export function shifted(doc: EditorDoc, objs: DocObject[], shift: number): DocObject[] {
  return objs.map((o) => ({ ...o, id: doc.nextId++, beat: quant(o.beat + shift), p: { ...o.p } }));
}

/** Mirror in time inside their own range (a phrase played backwards). */
export function mirrored(objs: DocObject[]): DocObject[] {
  const { lo, hi } = rangeOf(objs);
  return objs.map((o) => ({ ...o, beat: quant(lo + hi - o.beat - objectSpan(o)), p: { ...o.p } }));
}

/** Snap a beat to a grid (subdivisions per beat). */
export const snapBeat = (b: number, sub: number) => Math.round(b * sub) / sub;
