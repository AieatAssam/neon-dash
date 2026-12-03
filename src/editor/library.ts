/**
 * Local level library (localStorage through src/app/storage.ts): an index of
 * entries plus one key per document. Works without storage (nothing persists).
 */
import { loadJSON, saveJSON } from '../app/storage';
import { normalizeDoc, type EditorDoc } from './doc';

export interface LibEntry {
  id: string;
  name: string;
  songId: string;
  updated: number;
  objects: number;
  /** Proven on this device for exactly this content (the proof's level id). */
  verifiedId: string;
  stars: number;
}

const INDEX = 'editor-library';
const DOC = (id: string) => `editor-doc-${id}`;
export const MAX_LEVELS = 80;

export function listLevels(): LibEntry[] {
  const v = loadJSON<LibEntry[]>(INDEX, []);
  return Array.isArray(v) ? v.filter((e) => e && typeof e.id === 'string').sort((a, b) => b.updated - a.updated) : [];
}

function saveIndex(list: LibEntry[]): void {
  saveJSON(INDEX, list.slice(0, MAX_LEVELS));
}

export function newLevelId(): string {
  return `${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;
}

export function loadLevel(id: string): EditorDoc | null {
  const raw = loadJSON<unknown>(DOC(id), null);
  return raw ? normalizeDoc(raw) : null;
}

export function saveLevel(id: string, doc: EditorDoc, extra: Partial<Pick<LibEntry, 'verifiedId' | 'stars'>> = {}): LibEntry {
  const list = listLevels();
  const prev = list.find((e) => e.id === id);
  const e: LibEntry = {
    id, name: doc.name, songId: doc.songId, updated: Date.now(), objects: doc.objects.length,
    verifiedId: extra.verifiedId ?? prev?.verifiedId ?? '', stars: extra.stars ?? prev?.stars ?? 0,
  };
  saveJSON(DOC(id), doc);
  saveIndex([e, ...list.filter((x) => x.id !== id)]);
  return e;
}

export function deleteLevel(id: string): void {
  saveIndex(listLevels().filter((e) => e.id !== id));
  try { globalThis.localStorage?.removeItem(`neon-dash:${DOC(id)}`); } catch { /* blocked */ }
}

export function duplicateLevel(id: string): LibEntry | null {
  const d = loadLevel(id);
  if (!d) return null;
  d.name = `${d.name} COPY`.slice(0, 40);
  return saveLevel(newLevelId(), d);
}

export function renameLevel(id: string, name: string): void {
  const d = loadLevel(id);
  if (!d) return;
  d.name = name;
  saveLevel(id, normalizeDoc(d));
}

/** Small per-device editor preferences (coach seen, snap, metronome, last open level). */
export interface EditorPrefs { coached: boolean; snap: number; metronome: boolean; current: string; zoom: number }
export function loadPrefs(): EditorPrefs {
  const p = loadJSON<Partial<EditorPrefs>>('editor-prefs', {});
  return {
    coached: !!p.coached, snap: [1, 2, 4].includes(p.snap as number) ? p.snap! : 4, metronome: p.metronome !== false,
    current: typeof p.current === 'string' ? p.current : '', zoom: typeof p.zoom === 'number' && p.zoom > 0 ? p.zoom : 0,
  };
}
export function savePrefs(p: EditorPrefs): void {
  saveJSON('editor-prefs', p);
}
