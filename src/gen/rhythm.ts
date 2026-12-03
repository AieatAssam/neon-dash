/**
 * Rhythm motifs: the cue rhythm of a phrase comes FIRST, from musical
 * templates, and geometry is fitted to it afterwards (patterns/*), so playing
 * a generated level feels like drumming a groove rather than dodging noise.
 *
 * Notation: one character per half beat. 'x' = an input onset, '.' = rest.
 * "x.x.x.xx" = onsets on beats 0, 1, 2, 3 and 3.5 (four-on-the-floor + pickup).
 */

export interface Motif {
  id: string;
  /** Half-beat cells. Length 4 (2 beats), 8 (4 beats) or 16 (8 beats). */
  cells: string;
  /** Musical family, for variety metrics and the preview. */
  family: 'pulse' | 'offbeat' | 'syncopated' | 'double' | 'callresponse' | 'fill' | 'sparse' | 'clave';
}

/** Onset beats (phrase-local) of a cell string. */
export function onsets(cells: string): number[] {
  const out: number[] = [];
  for (let i = 0; i < cells.length; i++) if (cells[i] === 'x') out.push(i / 2);
  return out;
}

export function beatsOf(cells: string): number {
  return cells.length / 2;
}

/** Base templates (2 and 4 beats). */
const BASE: Motif[] = [
  // 2-beat cells
  { id: 'two-down', cells: 'x...', family: 'sparse' },
  { id: 'two-pulse', cells: 'x.x.', family: 'pulse' },
  { id: 'two-push', cells: '..x.', family: 'offbeat' },
  { id: 'two-dbl', cells: 'xx..', family: 'double' },
  { id: 'two-dotted', cells: 'x..x', family: 'syncopated' },
  // 4-beat cells
  { id: 'four-floor', cells: 'x.x.x.x.', family: 'pulse' },
  { id: 'half-time', cells: 'x...x...', family: 'sparse' },
  { id: 'three-rest', cells: 'x.x.x...', family: 'pulse' },
  { id: 'rest-three', cells: '..x.x.x.', family: 'offbeat' },
  { id: 'backbeat', cells: '..x...x.', family: 'offbeat' },
  { id: 'tresillo', cells: 'x..x..x.', family: 'clave' },
  { id: 'tresillo-push', cells: 'x..x..x.', family: 'clave' },
  { id: 'son-front', cells: 'x..x...x', family: 'clave' },
  { id: 'syncope', cells: 'x.x..x..', family: 'syncopated' },
  { id: 'charleston', cells: 'x..x....', family: 'syncopated' },
  { id: 'dbl-lead', cells: 'xx..x...', family: 'double' },
  { id: 'dbl-tail', cells: 'x...xx..', family: 'double' },
  { id: 'dbl-mid', cells: 'x.xx....', family: 'double' },
  { id: 'gallop', cells: 'xx..xx..', family: 'double' },
  { id: 'offbeats', cells: '.x.x.x.x', family: 'offbeat' },
  { id: 'off-pair', cells: '.x...x..', family: 'offbeat' },
  { id: 'pickup', cells: 'x...x..x', family: 'fill' },
  { id: 'roll-in', cells: '....x.xx', family: 'fill' },
  { id: 'push-pull', cells: 'x..x.x..', family: 'syncopated' },
];

/** Shift every onset by half a beat (wrapping inside the motif). */
function syncopate(cells: string): string {
  return cells[cells.length - 1] + cells.slice(0, -1);
}

/** Add an onset half a beat after the last onset when there is room. */
function doubleLast(cells: string): string {
  const i = cells.lastIndexOf('x');
  if (i < 0 || i + 1 >= cells.length || cells[i + 1] === 'x') return cells;
  return cells.slice(0, i + 1) + 'x' + cells.slice(i + 2);
}

/** Call and response: A followed by a varied A (tail doubled or thinned). */
function callResponse(a: string, vary: 'double' | 'thin' | 'same'): string {
  if (vary === 'same') return a + a;
  if (vary === 'double') return a + doubleLast(a);
  const i = a.lastIndexOf('x');
  const b = i > 0 ? a.slice(0, i) + '.' + a.slice(i + 1) : a;
  return a + b;
}

function build(): Motif[] {
  const out: Motif[] = [];
  const seen = new Set<string>();
  const add = (m: Motif) => {
    if (!m.cells.includes('x')) return;
    const key = m.cells;
    if (seen.has(key)) return;
    seen.add(key);
    out.push(m);
  };
  for (const m of BASE) add(m);
  for (const m of BASE) {
    if (m.cells.length !== 8) continue;
    add({ id: `${m.id}~sync`, cells: syncopate(m.cells), family: 'syncopated' });
    add({ id: `${m.id}~fill`, cells: doubleLast(m.cells), family: 'fill' });
    add({ id: `${m.id}/cr`, cells: callResponse(m.cells, 'double'), family: 'callresponse' });
    add({ id: `${m.id}/ct`, cells: callResponse(m.cells, 'thin'), family: 'callresponse' });
    add({ id: `${m.id}/aa`, cells: callResponse(m.cells, 'same'), family: 'callresponse' });
  }
  return out;
}

/** All motifs (templates plus derived variations), deduplicated by rhythm. */
export const MOTIFS: readonly Motif[] = build();

export function motif(id: string): Motif {
  const m = MOTIFS.find((x) => x.id === id);
  if (!m) throw new Error(`unknown motif ${id}`);
  return m;
}
