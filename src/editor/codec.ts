/**
 * Share codes for editor documents.
 *
 *   code  = base64url(header + payload)
 *   header: "N" "D" version(1) flags(bit0 deflated, bit1 claims-verified)
 *   payload (deflate-raw when that is smaller and CompressionStream exists):
 *     str name, str author, str songId, str themeId, u8 startMode, u8 difficulty,
 *     uvar endBeat*QUANT, uvar string-table size, strings...,
 *     uvar object count, then per object (sorted by beat):
 *       uvar kind (string index), uvar beat delta*QUANT, svar y*QUANT,
 *       uvar param count, then per param: uvar key (string index), u8 tag, value
 *       tags: 0 number (svar value*QUANT), 1 true, 2 false, 3 string (uvar string index)
 *
 * Decoding is defensive: size caps before and after inflating, bounded
 * varints, object/param/string caps, and everything ends in normalizeDoc(),
 * which clamps against the catalogue. The "verified" bit is only a claim;
 * the preview re-proves the level locally before showing a badge.
 */
import { PLAY_MODES, type PlayMode } from '../sim/level';
import { LIMITS, normalizeDoc, QUANT, type EditorDoc, type ParamValue } from './doc';

export const CODE_VERSION = 1;
/** Links longer than this get a warning in the share sheet (some chat apps cut long URLs). */
export const LINK_WARN_BYTES = 8 * 1024;
/** Hard caps on what the decoder accepts. */
export const MAX_CODE_CHARS = 200_000;
export const MAX_PAYLOAD_BYTES = 512 * 1024;

export class CodecError extends Error {}

// ------------------------------------------------------------------ bytes

class Writer {
  private buf = new Uint8Array(1024);
  len = 0;
  private ensure(n: number) {
    if (this.len + n <= this.buf.length) return;
    let c = this.buf.length * 2;
    while (c < this.len + n) c *= 2;
    const b = new Uint8Array(c);
    b.set(this.buf.subarray(0, this.len));
    this.buf = b;
  }
  u8(v: number) { this.ensure(1); this.buf[this.len++] = v & 255; }
  uvar(v: number) {
    v = Math.max(0, Math.floor(v));
    if (v > Number.MAX_SAFE_INTEGER) throw new CodecError('number too large');
    while (v >= 128) { this.u8((v % 128) | 128); v = Math.floor(v / 128); }
    this.u8(v);
  }
  svar(v: number) { v = Math.round(v); this.uvar(v < 0 ? -2 * v - 1 : 2 * v); }
  bytes(b: Uint8Array) { this.ensure(b.length); this.buf.set(b, this.len); this.len += b.length; }
  str(s: string) { const b = new TextEncoder().encode(s); this.uvar(b.length); this.bytes(b); }
  done(): Uint8Array { return this.buf.slice(0, this.len); }
}

class Reader {
  i = 0;
  constructor(private b: Uint8Array) {}
  u8(): number { if (this.i >= this.b.length) throw new CodecError('truncated'); return this.b[this.i++]; }
  uvar(): number {
    let v = 0, mul = 1;
    for (let k = 0; k < 8; k++) {
      const c = this.u8();
      v += (c & 127) * mul;
      if (!(c & 128)) return v;
      mul *= 128;
    }
    throw new CodecError('varint too long');
  }
  svar(): number { const u = this.uvar(); return u % 2 ? -(u + 1) / 2 : u / 2; }
  str(max: number): string {
    const n = this.uvar();
    if (n > max * 4 || this.i + n > this.b.length) throw new CodecError('bad string');
    const s = new TextDecoder('utf-8', { fatal: false }).decode(this.b.subarray(this.i, this.i + n));
    this.i += n;
    return s;
  }
}

// ------------------------------------------------------------------ base64url

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const B64I = new Int16Array(128).fill(-1);
for (let i = 0; i < 64; i++) B64I[B64.charCodeAt(i)] = i;
B64I['+'.charCodeAt(0)] = 62; B64I['/'.charCodeAt(0)] = 63;

export function toBase64Url(b: Uint8Array): string {
  let s = '';
  for (let i = 0; i < b.length; i += 3) {
    const n = (b[i] << 16) | ((b[i + 1] ?? 0) << 8) | (b[i + 2] ?? 0);
    s += B64[(n >> 18) & 63] + B64[(n >> 12) & 63];
    if (i + 1 < b.length) s += B64[(n >> 6) & 63];
    if (i + 2 < b.length) s += B64[n & 63];
  }
  return s;
}

export function fromBase64Url(s: string): Uint8Array {
  const clean = s.replace(/[=\s]/g, '');
  if (clean.length > MAX_CODE_CHARS) throw new CodecError('code too long');
  const out = new Uint8Array(Math.floor((clean.length * 3) / 4));
  let o = 0, acc = 0, bits = 0;
  for (let i = 0; i < clean.length; i++) {
    const c = clean.charCodeAt(i);
    const v = c < 128 ? B64I[c] : -1;
    if (v < 0) throw new CodecError('bad character');
    acc = (acc << 6) | v;
    bits += 6;
    if (bits >= 8) { bits -= 8; out[o++] = (acc >> bits) & 255; }
  }
  return out.subarray(0, o);
}

// ------------------------------------------------------------------ deflate

type StreamCtor = new (format: string) => { readable: ReadableStream<Uint8Array>; writable: WritableStream<Uint8Array> };
const CS = (globalThis as { CompressionStream?: StreamCtor }).CompressionStream;
const DS = (globalThis as { DecompressionStream?: StreamCtor }).DecompressionStream;

async function pipe(ctor: StreamCtor, data: Uint8Array, cap: number): Promise<Uint8Array> {
  const s = new ctor('deflate-raw');
  const w = s.writable.getWriter();
  void w.write(data as Uint8Array<ArrayBuffer>).catch(() => {});
  void w.close().catch(() => {});
  const r = s.readable.getReader();
  const chunks: Uint8Array[] = [];
  let n = 0;
  for (;;) {
    const { done, value } = await r.read();
    if (done) break;
    n += value.length;
    if (n > cap) { void r.cancel().catch(() => {}); throw new CodecError('payload too large'); }
    chunks.push(value);
  }
  const out = new Uint8Array(n);
  let o = 0;
  for (const c of chunks) { out.set(c, o); o += c.length; }
  return out;
}

export const canCompress = () => !!CS && !!DS;

// ------------------------------------------------------------------ encode / decode

export function encodePayload(doc: EditorDoc): Uint8Array {
  const strings: string[] = [];
  const sidx = new Map<string, number>();
  const S = (s: string) => {
    let i = sidx.get(s);
    if (i === undefined) { i = strings.length; strings.push(s); sidx.set(s, i); }
    return i;
  };
  const objs = [...doc.objects].sort((a, b) => a.beat - b.beat || a.id - b.id);
  // intern first so the table can precede the objects
  for (const o of objs) {
    S(o.kind);
    for (const [k, v] of Object.entries(o.p)) { S(k); if (typeof v === 'string') S(v); }
  }
  const w = new Writer();
  w.str(doc.name); w.str(doc.author); w.str(doc.songId); w.str(doc.themeId);
  w.u8(Math.max(0, PLAY_MODES.indexOf(doc.startMode)));
  w.u8(doc.difficulty);
  w.uvar(Math.round(doc.endBeat * QUANT));
  w.uvar(strings.length);
  for (const s of strings) w.str(s);
  w.uvar(objs.length);
  let prev = 0;
  for (const o of objs) {
    const bt = Math.round(o.beat * QUANT);
    w.uvar(S(o.kind));
    w.uvar(bt - prev);
    prev = bt;
    w.svar(o.y * QUANT);
    const ent = Object.entries(o.p);
    w.uvar(ent.length);
    for (const [k, v] of ent) {
      w.uvar(S(k));
      if (typeof v === 'number') { w.u8(0); w.svar(v * QUANT); }
      else if (typeof v === 'boolean') w.u8(v ? 1 : 2);
      else { w.u8(3); w.uvar(S(v)); }
    }
  }
  return w.done();
}

export function decodePayload(b: Uint8Array): EditorDoc {
  const r = new Reader(b);
  const name = r.str(LIMITS.name);
  const author = r.str(LIMITS.author);
  const songId = r.str(LIMITS.stringLen);
  const themeId = r.str(LIMITS.stringLen);
  const sm = r.u8();
  const difficulty = r.u8();
  const endBeat = r.uvar() / QUANT;
  const ns = r.uvar();
  if (ns > 512) throw new CodecError('too many strings');
  const strings: string[] = [];
  for (let i = 0; i < ns; i++) strings.push(r.str(LIMITS.stringLen));
  const S = (i: number) => { if (i >= strings.length) throw new CodecError('bad string index'); return strings[i]; };
  const n = r.uvar();
  if (n > LIMITS.objects) throw new CodecError(`too many objects (${n} > ${LIMITS.objects})`);
  const objects = [];
  let beat = 0;
  for (let i = 0; i < n; i++) {
    const kind = S(r.uvar());
    beat += r.uvar() / QUANT;
    if (beat > LIMITS.maxBeat * 4) throw new CodecError('object beyond the song');
    const y = r.svar() / QUANT;
    const np = r.uvar();
    if (np > LIMITS.params) throw new CodecError('too many params');
    const p: Record<string, ParamValue> = {};
    for (let k = 0; k < np; k++) {
      const key = S(r.uvar());
      const tag = r.u8();
      if (tag === 0) p[key] = r.svar() / QUANT;
      else if (tag === 1) p[key] = true;
      else if (tag === 2) p[key] = false;
      else if (tag === 3) p[key] = S(r.uvar());
      else throw new CodecError('bad param tag');
    }
    objects.push({ id: i + 1, kind, beat, y, p });
  }
  return normalizeDoc({ v: 1, name, author, songId, themeId, startMode: PLAY_MODES[sm] as PlayMode ?? 'runner', difficulty, endBeat, objects, nextId: n + 1 });
}

export interface Encoded { code: string; bytes: number; compressed: boolean }

/** Share code for a document (deflated when that helps and the platform can). */
export async function encodeDoc(doc: EditorDoc, o: { verified?: boolean; compress?: boolean } = {}): Promise<Encoded> {
  const raw = encodePayload(normalizeDoc(doc));
  let body = raw;
  let compressed = false;
  if (o.compress !== false && CS) {
    try {
      const z = await pipe(CS, raw, MAX_PAYLOAD_BYTES * 2);
      if (z.length < raw.length) { body = z; compressed = true; }
    } catch { /* keep raw */ }
  }
  const out = new Uint8Array(4 + body.length);
  out.set([0x4e, 0x44, CODE_VERSION, (compressed ? 1 : 0) | (o.verified ? 2 : 0)]);
  out.set(body, 4);
  const code = toBase64Url(out);
  return { code, bytes: code.length, compressed };
}

export interface Decoded { doc: EditorDoc; claimsVerified: boolean }

/** Decode a share code (or a full URL / `#lvl=` fragment). Throws CodecError on anything malformed. */
export async function decodeDoc(input: string): Promise<Decoded> {
  if (typeof input !== 'string') throw new CodecError('not a code');
  let s = input.trim();
  const m = /[#&?]lvl=([A-Za-z0-9_\-+/=]+)/.exec(s);
  if (m) s = m[1];
  if (!s) throw new CodecError('empty code');
  const b = fromBase64Url(s);
  if (b.length < 5 || b[0] !== 0x4e || b[1] !== 0x44) throw new CodecError('not a Neon Dash level code');
  if (b[2] !== CODE_VERSION) throw new CodecError(`level code version ${b[2]} is not supported by this build`);
  const flags = b[3];
  let body = b.subarray(4);
  if (flags & 1) {
    if (!DS) throw new CodecError('this browser cannot unpack compressed level codes');
    try { body = await pipe(DS, body, MAX_PAYLOAD_BYTES); } catch (e) { throw e instanceof CodecError ? e : new CodecError('corrupt compressed data'); }
  } else if (body.length > MAX_PAYLOAD_BYTES) throw new CodecError('payload too large');
  try {
    return { doc: decodePayload(body), claimsVerified: !!(flags & 2) };
  } catch (e) {
    throw e instanceof CodecError ? e : new CodecError('corrupt level code');
  }
}

/** The share URL for a code (current page + #lvl=). */
export function shareUrl(code: string, base = typeof location !== 'undefined' ? location.href : 'https://neon-dash.local/'): string {
  return `${base.split('#')[0]}#lvl=${code}`;
}

// ------------------------------------------------------------------ JSON files

export const FILE_KIND = 'neon-dash-level';

export function docToJson(doc: EditorDoc): string {
  return JSON.stringify({ kind: FILE_KIND, ...normalizeDoc(doc) }, null, 1);
}

export function docFromJson(text: string): EditorDoc {
  if (typeof text !== 'string' || text.length > MAX_PAYLOAD_BYTES * 4) throw new CodecError('file too large');
  let v: unknown;
  try { v = JSON.parse(text); } catch { throw new CodecError('not a JSON file'); }
  if (!v || typeof v !== 'object' || (v as { kind?: string }).kind !== FILE_KIND) throw new CodecError('not a Neon Dash level file');
  return normalizeDoc(v);
}
