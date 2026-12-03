/**
 * Editor document <-> sim Level.
 *
 * compileDoc() writes every object through the level DSL (LevelBuilder), the
 * same path the campaign levels use, so a custom level has exactly the
 * semantics of an authored one. Taps become cues (action from the mode in
 * effect: jump / hop / flip / jet / zig, or ring). decompileLevel() turns any
 * Level (e.g. a campaign level, for remixing) back into raw editor objects;
 * compile(decompile(L)) reproduces L's objects, cues and corridors.
 */
import { LevelBuilder } from '../sim/dsl';
import type { Cue, Level, PlayMode } from '../sim/level';
import { hashString } from '../sim/rng';
import { beatAtX, xAtBeat } from '../sim/timeline';
import { SONGS } from '../songs/index';
import { catalogue, DECOS, kindDef, SPEEDS, type CompileCtx } from './catalogue';
import { DEFAULT_SONG, docEndBeat, editorSongIds, normalizeDoc, quant, type DocObject, type EditorDoc, type ParamValue } from './doc';

export interface CompileResult {
  level: Level;
  /** Editor-level notes (unknown kinds skipped, ...). */
  notes: string[];
}

export interface CompileOpts {
  /** Extra practice checkpoint (the playtest-from-playhead start). */
  checkpointAt?: number;
  /** Override the level id (default: custom-<content hash>). */
  id?: string;
}

/** Stable content id: the same document always compiles to the same level id. */
export function docLevelId(doc: EditorDoc): string {
  const key = JSON.stringify([doc.songId, doc.startMode, doc.endBeat, doc.objects.map((o) => [o.kind, o.beat, o.y, o.p])]);
  return `custom-${hashString(key).toString(36)}`;
}

const ACTION: Record<PlayMode, Cue['action']> = { runner: 'jump', hop: 'hop', flip: 'flip', jet: 'jet', zig: 'zig' };

export function compileDoc(doc: EditorDoc, opts: CompileOpts = {}): CompileResult {
  const song = SONGS[doc.songId] ?? SONGS[DEFAULT_SONG];
  const endBeat = docEndBeat(doc);
  const notes: string[] = [];
  const L = new LevelBuilder({
    id: opts.id ?? docLevelId(doc), name: doc.name || 'UNTITLED', song, startMode: doc.startMode,
    difficulty: doc.difficulty || 3, author: doc.author || 'Anonymous', accent: '#ff2bd6', endBeat, grid: 4,
  });
  const objs = doc.objects.filter((o) => o.beat <= endBeat + 1);
  const modes = objs.filter((o) => o.kind === 'mode').map((o) => ({ beat: o.beat, mode: String(o.p.mode) as PlayMode })).sort((a, b) => a.beat - b.beat);
  const modeAt = (b: number): PlayMode => {
    let m = doc.startMode;
    for (const p of modes) if (p.beat <= b + 1e-9) m = p.mode;
    return m;
  };
  const nextModeBeat = (b: number) => modes.find((p) => p.beat > b + 1e-9)?.beat ?? endBeat;
  const taps = new Map<number, { beat: number; hold: number; secret: boolean; optional: boolean; hint: boolean; ring: boolean; style: boolean }>();
  const ctx: CompileCtx = {
    L, modeAt, nextModeBeat, endBeat,
    countStrikes: (a, b) => objs.filter((o) => o.kind === 'ring' && o.p.strike === true && o.beat >= a && o.beat < b).length,
    tap(beat, o = {}) {
      if (beat < 0 || beat > endBeat) return;
      const k = Math.round(beat * 960);
      const prev = taps.get(k);
      const t = { beat, hold: o.hold ?? 0, secret: !!o.secret, optional: !!o.optional, hint: !!o.hint, ring: !!o.ring, style: !!o.style };
      if (prev) {
        // two sources for one beat: one cue; a required tap wins over a secret/optional one
        prev.hold = Math.max(prev.hold, t.hold);
        prev.secret = prev.secret && t.secret;
        prev.optional = prev.optional && t.optional;
        prev.hint ||= t.hint;
        prev.ring ||= t.ring;
        prev.style = prev.style && t.style;
      } else taps.set(k, t);
    },
    raw(_beat, make) {
      L.pushOp(({ x }, out) => { out.push(make(x) as never); });
    },
  };
  const unknown = new Map<string, number>();
  for (const o of objs) {
    const def = kindDef(o.kind);
    if (!def) { unknown.set(o.kind, (unknown.get(o.kind) ?? 0) + 1); continue; }
    def.compile(ctx, o);
  }
  for (const [k, n] of unknown) notes.push(`${n} object${n > 1 ? 's' : ''} of unknown kind "${k}" skipped (made with a newer version?)`);
  if (opts.checkpointAt !== undefined && opts.checkpointAt > 0) L.at(opts.checkpointAt).checkpoint();
  for (const t of [...taps.values()].sort((a, b) => a.beat - b.beat)) {
    const mode = modeAt(t.beat);
    if (t.style && t.hold <= 0) {
      L.at(t.beat).flourish({ hint: t.hint });
    } else if (t.hold > 0) {
      L.at(t.beat).hold(t.hold, mode === 'jet' ? 'jet' : mode === 'zig' ? 'zig' : 'jump', { optional: t.optional || t.secret, hint: t.hint });
    } else {
      L.at(t.beat).cue('press', t.ring ? 'ring' : ACTION[mode], { optional: t.optional, hint: t.hint, secret: t.secret });
    }
  }
  return { level: L.build(), notes };
}

// ------------------------------------------------------------------ decompile

const near = (a: number, b: number) => Math.abs(a - b) < 1e-6;

type MotionLike = { axis: 'x' | 'y'; amp: number; periodBeats: number; phaseBeats: number; shape: string } | undefined;
function motionParams(m: MotionLike): Record<string, ParamValue> {
  return m ? { move: m.axis, amp: m.amp, period: m.periodBeats, shape: m.shape, phase: m.phaseBeats } : { move: 'none' };
}

/**
 * Raw editor objects for any level: geometry by x (mapped back to beats
 * through the speed map), cues as taps, corridors as ceilings. Section-start
 * checkpoints are left to the compiler (it adds them again).
 */
export function decompileLevel(level: Level, meta: Partial<Pick<EditorDoc, 'name' | 'author' | 'themeId'>> = {}): EditorDoc {
  const tl = level.timeline;
  const song = level.song;
  const sb = (x: number) => beatAtX(tl, x);
  const out: Array<Omit<DocObject, 'id'>> = [];
  const add = (kind: string, beat: number, y: number, p: Record<string, ParamValue>) => out.push({ kind, beat, y, p });
  const motion = motionParams;
  const readers = new Map(catalogue().filter((d) => d.fromLevel).map((d) => [d.fromLevel!.kind, d] as const));
  const dctx = { beatAt: sb, xAt: (b: number) => xAtBeat(tl, b) };
  const sectionStarts = new Set(song.sections.filter((s) => s.startBar > 0).map((s) => s.startBar * song.beatsPerBar));
  for (const o of level.objects) {
    switch (o.kind) {
      case 'block': { const b = sb(o.x); add('block', b, o.y, { w: sb(o.x + o.w) - b, h: o.h, style: o.style ?? 'solid', ...motion(o.move) }); break; }
      case 'spike': add('spike', sb(o.x), o.y, { dir: o.dir === -1 ? 'down' : 'up', count: 1, scale: o.scale, tap: false }); break;
      case 'saw': add('saw', sb(o.x), o.y, { r: o.r, ...motion(o.move), tap: false }); break;
      case 'pad': add('pad', sb(o.x), o.y, { pad: o.pad, dir: o.dir === -1 ? 'down' : 'up' }); break;
      case 'ring': add('ring', sb(o.x), o.y, { ring: o.ring, cue: 'none', strike: !!o.strike }); break;
      case 'portal': {
        const e = o.portal; const b = sb(o.x);
        if (e.type === 'mode') add('mode', b, 0, { mode: e.mode, ceil: 0 });
        else if (e.type === 'gravity') add('gravity', b, 0, { gravity: e.gravity });
        else if (e.type === 'speed') add('speed', b, 0, { mult: SPEEDS.reduce((a, s) => (Math.abs(Number(s) - e.mult) < Math.abs(Number(a) - e.mult) ? s : a), '1') });
        else if (e.type === 'size') add('size', b, 0, { size: e.mini ? 'mini' : 'normal' });
        else {
          const d = readers.get(`portal:${e.type}`);
          const r = d?.fromLevel!.read(o as unknown as Record<string, unknown>, dctx);
          if (d && r) add(d.kind, r.beat, r.y, r.p);
        }
        break;
      }
      case 'shard': add('shard', sb(o.x), o.y, { index: o.index }); break;
      case 'checkpoint': { const b = sb(o.x); if (![...sectionStarts].some((s) => near(s, b))) add('checkpoint', b, 0, {}); break; }
      case 'pulse': {
        const b = o.fromBeat;
        add('laser', b, o.y, {
          len: o.toBeat - o.fromBeat, h: o.h, w: sb(o.x + o.w) - b, every: o.periodBeats, on: o.onBeats,
          phase: o.phaseBeats - b, warn: o.warnBeats, shift: o.x - xAtBeat(tl, b),
        });
        break;
      }
      case 'pit': { const b = sb(o.x); add('pit', b, 0, { len: sb(o.x + o.w) - b, tap: false }); break; }
      case 'deco': add('deco', sb(o.x), o.y, { deco: DECOS.includes(o.deco) ? o.deco : 'arrow' }); break;
      default: {
        const d = readers.get(o.kind);
        const rd = d?.fromLevel!.read(o as unknown as Record<string, unknown>, dctx);
        if (d && rd) { add(d.kind, rd.beat, rd.y, rd.p); break; }
        if (d) break;
        // kinds added after this catalogue: keep their scalar fields so a newer catalogue can read them
        const r = o as unknown as Record<string, unknown> & { x?: number; y?: number };
        const p: Record<string, ParamValue> = {};
        for (const [k, v] of Object.entries(r)) {
          if (['id', 'kind', 'beat', 'xMin', 'xMax', 'x', 'y'].includes(k)) continue;
          if (typeof v === 'number' || typeof v === 'string' || typeof v === 'boolean') p[k] = v;
        }
        add(o.kind, typeof r.x === 'number' ? sb(r.x) : o.beat, typeof r.y === 'number' ? r.y : 0, p);
      }
    }
  }
  // cues -> taps
  const releaseOf = new Map<number, Cue>();
  for (const c of level.cues) if (c.edge === 'release' && c.pairOf !== undefined) releaseOf.set(c.pairOf, c);
  for (const c of level.cues) {
    if (c.edge !== 'press') continue;
    const rel = releaseOf.get(c.id);
    const style = !!(c as Cue & { style?: boolean }).style;
    add('tap', c.beat, 0, { hold: rel ? rel.beat - c.beat : 0, optional: c.optional && !c.secret && !style, secret: c.secret, hint: c.hint, style });
  }
  for (const c of level.corridors) add('ceiling', c.fromBeat, c.ceilY, { len: c.toBeat - c.fromBeat });
  const defEnd = song.lengthBars * song.beatsPerBar - song.beatsPerBar;
  const doc = normalizeDoc({
    v: 1, name: meta.name ?? level.name, author: meta.author ?? level.author, songId: editorSongIds().includes(song.id) ? song.id : DEFAULT_SONG,
    themeId: meta.themeId ?? '', startMode: level.startMode, difficulty: Math.min(5, Math.max(0, Math.round(level.difficulty))),
    endBeat: near(level.endBeat, defEnd) ? 0 : level.endBeat,
    objects: out.map((o, i) => ({ ...o, id: i + 1, beat: quant(o.beat) })), nextId: out.length + 1,
  });
  return doc;
}
