/**
 * Editor document: what the level editor edits, stores, shares and compiles.
 *
 * Every object is authored in BEATS (`beat`) plus a height in tiles (`y`) and
 * a bag of kind-specific params (`p`). The schema of each kind lives in the
 * catalogue (src/editor/catalogue.ts); `normalizeDoc` clamps every value
 * against it, so anything decoded from a link or a file is safe to compile.
 * Kinds the catalogue does not know (made with a newer build) are kept as-is
 * (bounded) and skipped by the compiler.
 */
import type { PlayMode } from '../sim/level';
import { PLAY_MODES } from '../sim/level';
import { SONGS } from '../songs/index';
import { catalogue, kindDef, type ParamSpec } from './catalogue';
// wave-2 mechanics (beat blocks, teleports, rails, crushers, twin, boss) register themselves
import './kinds-wave2';

export type ParamValue = number | string | boolean;

export interface DocObject {
  /** Stable id inside one document (selection, undo, validation mapping). */
  id: number;
  kind: string;
  /** Anchor beat (left edge / centre per kind, see the catalogue). */
  beat: number;
  /** Height in tiles (ignored by kinds without a vertical position). */
  y: number;
  p: Record<string, ParamValue>;
}

export interface EditorDoc {
  v: 1;
  name: string;
  /** Free text, local only (never verified). */
  author: string;
  songId: string;
  /** Visual theme (a key of THEMES in src/render/palette.ts), '' = the song's. */
  themeId: string;
  startMode: PlayMode;
  /** Author's difficulty claim 1-5, 0 = use the estimate. */
  difficulty: number;
  /** Level end beat; 0 = song length minus one bar. */
  endBeat: number;
  objects: DocObject[];
  nextId: number;
}

/** Hard limits (decoding, the library and the UI enforce them). */
export const LIMITS = {
  objects: 3000,
  name: 40,
  author: 32,
  params: 16,
  stringLen: 48,
  maxBeat: 1024,
  minY: -2,
  maxY: 24,
} as const;

/** Every number in a document lives on this grid (1/960 beat or tile: exact for tenths and 1/64ths): the codec stores integers. */
export const QUANT = 960;
export const quant = (v: number): number => Math.round(v * QUANT) / QUANT;

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const finite = (v: unknown, d: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : d);

export const DEFAULT_SONG = 'first-spark';

export function emptyDoc(songId = DEFAULT_SONG): EditorDoc {
  return { v: 1, name: 'UNTITLED', author: '', songId, themeId: '', startMode: 'runner', difficulty: 0, endBeat: 0, objects: [], nextId: 1 };
}

export function cloneDoc(d: EditorDoc): EditorDoc {
  return { ...d, objects: d.objects.map((o) => ({ ...o, p: { ...o.p } })) };
}

/** Plain text only: no control characters, trimmed and capped. */
export function cleanText(s: unknown, max: number): string {
  if (typeof s !== 'string') return '';
  // eslint-disable-next-line no-control-regex
  return s.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029<>]/g, '').trim().slice(0, max);
}

/** Songs the editor can use (looping charts excluded). */
export function editorSongIds(): string[] {
  return Object.values(SONGS).filter((s) => !(s.parts as { loop?: boolean } | undefined)?.loop).map((s) => s.id);
}

/** Clamp one param value against its spec (unknown keys are dropped by the caller). */
export function clampParam(spec: ParamSpec, v: unknown): ParamValue {
  switch (spec.type) {
    case 'bool': return typeof v === 'boolean' ? v : spec.default as boolean;
    case 'enum': return typeof v === 'string' && spec.options!.includes(v) ? v : spec.default as string;
    case 'int': return clamp(Math.round(finite(v, spec.default as number)), spec.min ?? -1e6, spec.max ?? 1e6);
    case 'number': default: {
      // `step` is the UI stepper increment only: imported levels keep their exact values (on the 1/960 grid)
      return quant(clamp(finite(v, spec.default as number), spec.min ?? -1e6, spec.max ?? 1e6));
    }
  }
}

/** Default params of a kind. */
export function defaultParams(kind: string): Record<string, ParamValue> {
  const def = kindDef(kind);
  const p: Record<string, ParamValue> = {};
  if (def) for (const s of def.params) p[s.key] = s.default;
  return p;
}

/** Clamp one object in place-free fashion (returns a fresh, valid object). */
export function normalizeObject(o: DocObject, maxBeat: number = LIMITS.maxBeat): DocObject {
  const def = kindDef(o.kind);
  const beat = quant(clamp(finite(o.beat, 0), 0, maxBeat));
  if (!def) {
    // unknown kind: keep a bounded copy so it survives a round trip
    const p: Record<string, ParamValue> = {};
    let n = 0;
    for (const [k, v] of Object.entries(o.p ?? {})) {
      if (n++ >= LIMITS.params) break;
      const key = cleanText(k, LIMITS.stringLen);
      if (!key) continue;
      if (typeof v === 'boolean') p[key] = v;
      else if (typeof v === 'number' && Number.isFinite(v)) p[key] = quant(clamp(v, -1e5, 1e5));
      else if (typeof v === 'string') p[key] = cleanText(v, LIMITS.stringLen);
    }
    return { id: o.id, kind: cleanText(o.kind, LIMITS.stringLen) || 'unknown', beat, y: quant(clamp(finite(o.y, 0), LIMITS.minY, LIMITS.maxY)), p };
  }
  const p: Record<string, ParamValue> = {};
  for (const s of def.params) p[s.key] = clampParam(s, o.p?.[s.key]);
  const yr = def.y;
  const y = yr ? quant(clamp(finite(o.y, yr.default), yr.min, yr.max)) : 0;
  return { id: o.id, kind: def.kind, beat, y, p };
}

/**
 * Validate and clamp a whole document (from storage, a file or a link).
 * Never throws; anything unusable becomes a default.
 */
export function normalizeDoc(raw: unknown): EditorDoc {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<EditorDoc>;
  const songs = editorSongIds();
  const songId = typeof r.songId === 'string' && songs.includes(r.songId) ? r.songId : DEFAULT_SONG;
  const song = SONGS[songId];
  const lenBeats = song.lengthBars * song.beatsPerBar;
  const startMode = PLAY_MODES.includes(r.startMode as PlayMode) ? r.startMode as PlayMode : 'runner';
  const objsIn = Array.isArray(r.objects) ? r.objects.slice(0, LIMITS.objects) : [];
  const objects: DocObject[] = [];
  const seen = new Set<number>();
  let maxId = 0;
  for (const o of objsIn) {
    if (!o || typeof o !== 'object' || typeof (o as DocObject).kind !== 'string') continue;
    let id = Math.round(finite((o as DocObject).id, 0));
    if (id <= 0 || seen.has(id) || id > 1e9) id = 0;
    const n = normalizeObject({ ...(o as DocObject), id }, lenBeats);
    objects.push(n);
    if (n.id) { seen.add(n.id); maxId = Math.max(maxId, n.id); }
  }
  for (const o of objects) if (!o.id) { o.id = ++maxId; seen.add(o.id); }
  objects.sort((a, b) => a.beat - b.beat || a.id - b.id);
  const endBeat = quant(clamp(finite(r.endBeat, 0), 0, lenBeats));
  return {
    v: 1,
    name: cleanText(r.name, LIMITS.name) || 'UNTITLED',
    author: cleanText(r.author, LIMITS.author),
    songId,
    themeId: typeof r.themeId === 'string' ? cleanText(r.themeId, LIMITS.stringLen) : '',
    startMode,
    difficulty: clamp(Math.round(finite(r.difficulty, 0)), 0, 5),
    endBeat: endBeat > 0 && endBeat < 8 ? 8 : endBeat,
    objects,
    nextId: Math.max(maxId + 1, Math.min(1e9, Math.round(finite(r.nextId, 1)))),
  };
}

/** Level end beat of a document. */
export function docEndBeat(d: EditorDoc): number {
  const s = SONGS[d.songId] ?? SONGS[DEFAULT_SONG];
  return d.endBeat > 0 ? d.endBeat : s.lengthBars * s.beatsPerBar - s.beatsPerBar;
}

/** Span of an object in beats (0 for point objects). */
export function objectSpan(o: DocObject): number {
  const def = kindDef(o.kind);
  if (!def?.span) return 0;
  const v = o.p[def.span];
  return typeof v === 'number' ? v : 0;
}

/** Catalogue kinds in palette order (re-exported for UI convenience). */
export function paletteKinds(): string[] {
  return catalogue().map((d) => d.kind);
}
