import test from 'node:test';
import assert from 'node:assert/strict';
import { catalogue } from '../src/editor/catalogue';
import { compileDoc, decompileLevel } from '../src/editor/compile';
import { CodecError, decodeDoc, decodePayload, docFromJson, docToJson, encodeDoc, encodePayload, fromBase64Url, toBase64Url } from '../src/editor/codec';
import { defaultParams, emptyDoc, LIMITS, normalizeDoc, type DocObject, type EditorDoc } from '../src/editor/doc';
import { History } from '../src/editor/history';
import { prove, quick } from '../src/editor/analysis';
import { campaignTemplates, TEMPLATES } from '../src/editor/templates';
import { getLevel, LEVELS } from '../src/levels/index';
import type { Level } from '../src/sim/level';
import { mulberry32 } from '../src/sim/rng';

function docWith(objs: Array<Partial<DocObject> & { kind: string; beat: number }>, songId = 'first-spark'): EditorDoc {
  const d = emptyDoc(songId);
  for (const o of objs) d.objects.push({ id: d.nextId++, y: 0, ...o, p: { ...defaultParams(o.kind), ...(o.p ?? {}) } });
  return normalizeDoc(d);
}

/** Document content without ids (share codes renumber objects by beat order). */
const content = (d: EditorDoc) => ({ ...d, nextId: 0, objects: d.objects.map((o) => ({ ...o, id: 0 })) });

const objKey = (o: Record<string, unknown>) => {
  const c: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(o)) if (k !== 'id') c[k] = typeof v === 'number' ? Math.round(v * 1000) / 1000 : v;
  return JSON.stringify(c, Object.keys(c).sort());
};

function sameLevel(a: Level, b: Level, tol = 1e-3): void {
  const ka = a.objects.map((o) => objKey(o as unknown as Record<string, unknown>)).sort();
  const kb = b.objects.map((o) => objKey(o as unknown as Record<string, unknown>)).sort();
  if (tol <= 1e-3) assert.deepEqual(kb, ka);
  const cue = (c: Level['cues'][number]) => `${c.beat}|${c.edge}|${c.optional}|${c.secret}|${c.pairOf ?? ''}`;
  assert.deepEqual(b.cues.map(cue), a.cues.map(cue));
  assert.deepEqual(b.corridors.map((c) => [c.fromBeat, c.toBeat, c.ceilY]), a.corridors.map((c) => [c.fromBeat, c.toBeat, c.ceilY]));
  assert.equal(b.endBeat, a.endBeat);
  assert.equal(b.startMode, a.startMode);
}

// ---------------------------------------------------------------- compile round trip

/** A placement that makes each kind meaningful (portals on bar lines, twin/mode with ceilings). */
function sample(kind: string): Array<Partial<DocObject> & { kind: string; beat: number }> {
  const def = catalogue().find((d) => d.kind === kind)!;
  const base = { kind, beat: def.snap === 'bar' ? 16 : 16.5, y: def.y?.default ?? 0 };
  if (kind === 'tap') return [base, { kind: 'tap', beat: 20, p: { hold: 1.5 } }, { kind: 'tap', beat: 24, p: { style: true } }];
  if (kind === 'ring') return [{ ...base, p: { strike: true } }];
  return [base];
}

for (const def of catalogue()) {
  test(`editor: ${def.kind} compiles through the DSL and round-trips doc -> Level -> doc -> Level`, () => {
    const doc = docWith(sample(def.kind));
    const { level, notes } = compileDoc(doc);
    assert.deepEqual(notes, []);
    // every kind produces something in the level (an object, a cue or a corridor)
    const autoCheckpoints = level.objects.filter((o) => o.kind === 'checkpoint').length;
    const n = level.objects.length - autoCheckpoints + level.cues.length + level.corridors.length;
    assert.ok(n > 0 || def.kind === 'checkpoint', `${def.kind} produced nothing`);
    const again = compileDoc(decompileLevel(level)).level;
    sameLevel(level, again);
    // and the document itself survives the codec unchanged
    assert.deepEqual(content(decodePayload(encodePayload(doc))), content(doc));
  });
}

for (const e of LEVELS) {
  test(`editor: campaign ${e.id} decompiles and recompiles to the same level`, () => {
    const L = getLevel(e.id);
    const R = compileDoc(decompileLevel(L)).level;
    assert.equal(R.objects.length, L.objects.length);
    const used = new Set<number>();
    for (const o of L.objects as unknown as Array<Record<string, number | string>>) {
      const i = (R.objects as unknown as Array<Record<string, number | string>>).findIndex((r, k) => !used.has(k) && r.kind === o.kind
        && Math.abs(Number(r.x ?? 0) - Number(o.x ?? 0)) < 0.01 && Math.abs(Number(r.y ?? 0) - Number(o.y ?? 0)) < 0.01
        && Math.abs(Number(r.w ?? 0) - Number(o.w ?? 0)) < 0.01 && Math.abs(Number(r.h ?? 0) - Number(o.h ?? 0)) < 0.01);
      assert.ok(i >= 0, `unmatched ${JSON.stringify(o)}`);
      used.add(i);
    }
    sameLevel(L, R, 0.01);
  });
}

test('editor: taps follow the mode (jump/hop/flip/jet/zig), rings and holds pair up', () => {
  const doc = docWith([
    { kind: 'tap', beat: 10 },
    { kind: 'mode', beat: 16, p: { mode: 'flip', ceil: 6 } },
    { kind: 'tap', beat: 18 },
    { kind: 'mode', beat: 32, p: { mode: 'jet', ceil: 8 } },
    { kind: 'tap', beat: 33, p: { hold: 1 } },
    { kind: 'ring', beat: 40, y: 2.8 },
  ]);
  const { level } = compileDoc(doc);
  const acts = level.cues.map((c) => `${c.beat}:${c.edge}:${c.action}`);
  assert.deepEqual(acts, ['10:press:jump', '18:press:flip', '33:press:jet', '34:release:jet', '40:press:ring']);
  assert.deepEqual(level.corridors.map((c) => [c.fromBeat, c.toBeat, c.ceilY]), [[16, 32, 6], [32, level.endBeat, 8]]);
});

test('editor: a spike with "Jump tap" adds the press half a beat early; the cue bot clears it', () => {
  const doc = docWith([{ kind: 'spike', beat: 12 }]);
  const { level } = compileDoc(doc);
  assert.deepEqual(level.cues.map((c) => c.beat), [11.5]);
  const q = quick(doc);
  assert.equal(q.diedAt, null);
  assert.ok(Number.isFinite(q.path[12 * 8]) && q.path[12 * 8] > 2, 'the ghost path is in the air over the spike');
  const noTap = docWith([{ kind: 'spike', beat: 12, p: { tap: false } }]);
  assert.ok(quick(noTap).diedAt !== null);
});

test('editor: unknown kinds survive normalisation and the codec, and are skipped with a note', () => {
  const doc = docWith([{ kind: 'spike', beat: 12 }]);
  doc.objects.push({ id: 99, kind: 'hyperdrive', beat: 20, y: 1, p: { power: 3, label: 'X', on: true } });
  const n = normalizeDoc(doc);
  assert.equal(n.objects.find((o) => o.kind === 'hyperdrive')?.p.power, 3);
  assert.deepEqual(content(decodePayload(encodePayload(n))), content(n));
  assert.match(compileDoc(n).notes[0], /unknown kind "hyperdrive"/);
});

test('editor: every template and campaign remix compiles; templates are verified by the prover', () => {
  for (const t of TEMPLATES) {
    const d = t.make('voltage-alley');
    const p = prove(d);
    assert.equal(p.verified, true, `${t.id}: ${p.reason}`);
  }
  for (const t of campaignTemplates()) assert.equal(quick(t.make('')).diedAt, null, t.id);
});

// ---------------------------------------------------------------- codec

test('codec: share codes round-trip (compressed and raw) and stay small', async () => {
  for (const d of [...TEMPLATES.map((t) => t.make('acid-rain')), campaignTemplates()[0].make('')]) {
    for (const compress of [true, false]) {
      const e = await encodeDoc(d, { compress, verified: true });
      assert.match(e.code, /^[A-Za-z0-9_-]+$/);
      const back = await decodeDoc(`https://x.example/#lvl=${e.code}`);
      assert.deepEqual(content(back.doc), content(normalizeDoc(d)));
      assert.equal(back.claimsVerified, true);
    }
  }
  const campaign = await encodeDoc(campaignTemplates()[0].make(''));
  assert.ok(campaign.compressed && campaign.bytes < 8 * 1024, `first-spark remix code is ${campaign.bytes} chars`);
});

test('codec: base64url round-trips every byte value', () => {
  const b = new Uint8Array(256 * 3 + 1).map((_, i) => (i * 7) & 255);
  assert.deepEqual(fromBase64Url(toBase64Url(b)), b);
});

test('codec: malformed, truncated and fuzzed codes fail cleanly or decode to a safe document', async () => {
  const good = (await encodeDoc(TEMPLATES[1].make('first-spark'), { compress: false })).code;
  const goodZ = (await encodeDoc(campaignTemplates()[2].make(''))).code;
  const rand = mulberry32(1234);
  const bad = ['', 'lvl=', '%%%%', 'TkQB', 'TkQCAA', 'not base64 !', 'A'.repeat(300_000)];
  let decoded = 0, rejected = 0;
  const attempt = async (code: string) => {
    try {
      const { doc } = await decodeDoc(code);
      decoded++;
      assert.ok(doc.objects.length <= LIMITS.objects);
      for (const o of doc.objects) {
        assert.ok(Number.isFinite(o.beat) && Number.isFinite(o.y));
        for (const v of Object.values(o.p)) assert.ok(typeof v !== 'number' || Number.isFinite(v));
      }
      compileDoc(doc); // must not throw
    } catch (e) {
      if (!(e instanceof CodecError)) throw e;
      rejected++;
    }
  };
  for (const c of bad) await attempt(c);
  for (const src of [good, goodZ]) {
    const bytes = fromBase64Url(src);
    for (let i = 0; i < 150; i++) {
      const m = bytes.slice();
      const kind = i % 3;
      if (kind === 0) for (let k = 0; k < 1 + (i % 5); k++) { const j = 4 + Math.floor(rand() * (m.length - 4)); m[j] = Math.floor(rand() * 256); }
      const cut = kind === 1 ? m.subarray(0, 4 + Math.floor(rand() * (m.length - 4))) : m;
      const out = kind === 2 ? Uint8Array.from({ length: 4 + Math.floor(rand() * 200) }, (_, k) => (k < 4 ? m[k] : Math.floor(rand() * 256))) : cut;
      await attempt(toBase64Url(out));
    }
  }
  assert.ok(rejected > 0 && decoded + rejected === bad.length + 300);
});

test('codec: hostile payloads hit the caps (object count, deflate bomb, huge varints)', async () => {
  // a header claiming a million objects
  const hdr = encodePayload(emptyDoc());
  const many = new Uint8Array([...hdr.subarray(0, hdr.length - 1), 0xc0, 0x84, 0x3d]);
  await assert.rejects(decodeDoc(toBase64Url(new Uint8Array([0x4e, 0x44, 1, 0, ...many]))), CodecError);
  // 4 MB of zeros, deflated: far past the inflate cap
  const z = new CompressionStream('deflate-raw');
  const w = z.writable.getWriter();
  void w.write(new Uint8Array(4 * 1024 * 1024));
  void w.close();
  const bomb = new Uint8Array(await new Response(z.readable).arrayBuffer());
  await assert.rejects(decodeDoc(toBase64Url(new Uint8Array([0x4e, 0x44, 1, 1, ...bomb]))), /too large|corrupt/);
  // an endless varint
  await assert.rejects(decodeDoc(toBase64Url(new Uint8Array([0x4e, 0x44, 1, 0, ...new Array(40).fill(0xff)]))), CodecError);
  // wrong version
  await assert.rejects(decodeDoc(toBase64Url(new Uint8Array([0x4e, 0x44, 9, 0, 0, 0]))), /version/);
});

test('codec: params are clamped and text is sanitised on the way in', () => {
  const evil = {
    kind: 'neon-dash-level', name: '<img src=x onerror=alert(1)>\u0000' + 'A'.repeat(200), author: { toString: () => 'x' }, songId: '../../etc', startMode: 'warp',
    difficulty: 99, endBeat: 1e12, nextId: -5,
    objects: [
      { id: 1, kind: 'spike', beat: -50, y: 1e9, p: { count: 1e6, scale: NaN, dir: 'sideways', tap: 'yes', extra: 1 } },
      { id: 1, kind: 'block', beat: 1e9, y: -1e9, p: { w: Infinity, h: -3 } },
      { kind: 'tap', beat: 'x', p: null },
      null, 7, { kind: 42 },
    ],
  };
  const d = docFromJson(JSON.stringify(evil));
  assert.ok(!/[<>\u0000]/.test(d.name) && d.name.length <= LIMITS.name);
  assert.equal(d.author, '');
  assert.equal(d.songId, 'first-spark');
  assert.equal(d.startMode, 'runner');
  assert.equal(d.difficulty, 5);
  const [spike, tap, block] = [d.objects.find((o) => o.kind === 'spike')!, d.objects.find((o) => o.kind === 'tap')!, d.objects.find((o) => o.kind === 'block')!];
  assert.deepEqual([spike.beat, spike.y, spike.p.count, spike.p.scale, spike.p.dir, spike.p.tap, 'extra' in spike.p], [0, 20, 3, 1, 'up', true, false]);
  assert.equal(tap.beat, 0);
  assert.ok(block.p.w === 1 && block.p.h === 0.25 && block.y === -1, JSON.stringify(block));
  assert.equal(new Set(d.objects.map((o) => o.id)).size, d.objects.length, 'ids made unique');
  assert.throws(() => docFromJson('{"kind":"other"}'), CodecError);
  assert.throws(() => docFromJson('{nope'), CodecError);
  assert.deepEqual(docFromJson(docToJson(d)), d);
});

// ---------------------------------------------------------------- history

test('history: undo/redo invariants over random edits', () => {
  const rand = mulberry32(7);
  const h = new History(emptyDoc());
  const states: string[] = [JSON.stringify(h.doc)];
  for (let i = 0; i < 120; i++) {
    const r = rand();
    if (r < 0.55) {
      h.apply('place', (d) => { d.objects.push({ id: d.nextId++, kind: 'spike', beat: Math.floor(rand() * 64), y: 0, p: defaultParams('spike') }); });
      states.length = h.depth;
      states.push(JSON.stringify(h.doc));
    } else if (r < 0.7 && h.doc.objects.length) {
      const id = h.doc.objects[Math.floor(rand() * h.doc.objects.length)].id;
      h.apply('delete', (d) => { d.objects = d.objects.filter((o) => o.id !== id); });
      states.length = h.depth;
      states.push(JSON.stringify(h.doc));
    } else if (r < 0.85) {
      const before = JSON.stringify(h.doc);
      if (h.undo()) { assert.equal(JSON.stringify(h.doc), states[h.depth]); assert.ok(h.canRedo); }
      else assert.equal(JSON.stringify(h.doc), before);
    } else {
      if (h.redo()) assert.equal(JSON.stringify(h.doc), states[h.depth]);
    }
  }
  while (h.undo());
  assert.equal(JSON.stringify(h.doc), states[0]);
  // a no-op edit is not a command; a new edit clears redo
  assert.equal(h.apply('noop', () => {}), false);
  h.redo();
  h.undo();
  h.apply('place', (d) => { d.objects.push({ id: d.nextId++, kind: 'tap', beat: 9, y: 0, p: defaultParams('tap') }); });
  assert.equal(h.canRedo, false);
  // merged drags are one command
  const depth = h.depth;
  for (let k = 0; k < 5; k++) h.apply('move', (d) => { d.objects[d.objects.length - 1].beat += 0.25; }, 'drag');
  assert.equal(h.depth, depth + 1);
  h.undo();
  assert.equal(h.doc.objects[h.doc.objects.length - 1].beat, 9);
});

// ---------------------------------------------------------------- verified flag

test('verified: the flag in a link is never trusted; the prover recomputes it', async () => {
  const deadly = docWith([{ kind: 'spike', beat: 12, p: { tap: false } }]);
  const liar = await encodeDoc(deadly, { verified: true });
  const got = await decodeDoc(liar.code);
  assert.equal(got.claimsVerified, true);
  const p = prove(got.doc);
  assert.equal(p.verified, false);
  assert.match(p.reason, /dies at beat/);
  assert.ok(p.suggestedTaps && p.suggestedTaps.some((t) => Math.abs(t.beat - 11.5) <= 0.5), 'the solver suggests a tap before the spike');

  const fine = docWith([{ kind: 'spike', beat: 12 }, { kind: 'spike', beat: 16 }]);
  const modest = await decodeDoc((await encodeDoc(fine, { verified: false })).code);
  assert.equal(modest.claimsVerified, false);
  const p2 = prove(modest.doc);
  assert.equal(p2.verified, true, p2.reason);
  assert.ok(p2.windows.length === 2 && p2.stars >= 1 && p2.stars <= 5);
});
