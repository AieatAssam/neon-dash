/**
 * Catalogue entries for the wave-2 mechanics (src/sim: beat blocks, teleport
 * gates, boost rails, crushers, twin mode, boss + bolts). Each compiles through
 * its DSL method and reads itself back from a level for remixing.
 */
import { C, registerKind, type DrawView, type ObjLike } from './catalogue';

const num = (v: unknown, d = 0) => (typeof v === 'number' ? v : d);
const FONT = '900 11px "Bahnschrift Condensed", "Roboto Condensed", "Arial Narrow", sans-serif';

function stroke(v: DrawView, col: string): void {
  v.g.strokeStyle = v.selected ? '#fff' : col;
  v.g.lineWidth = (v.selected ? 2.5 : 1.6) + v.flash * 2;
}

function label(v: DrawView, x: number, y: number, text: string, col: string): void {
  const g = v.g;
  g.font = FONT; g.textAlign = 'left'; g.textBaseline = 'top';
  const w = g.measureText(text).width + 8;
  g.fillStyle = col; g.fillRect(x, y, w, 15);
  g.fillStyle = '#07020f'; g.fillText(text, x + 4, y + 2);
}

const rect = (v: DrawView, b0: number, b1: number, y0: number, y1: number) => {
  const x0 = v.px(b0), x1 = v.px(b1), py0 = v.py(y0), py1 = v.py(y1);
  return { x: x0, y: py1, w: x1 - x0, h: py0 - py1 };
};

// ------------------------------------------------------------------ beat block
registerKind({
  kind: 'beatblock', label: 'Beat block', group: 'new', color: C.speed, span: 'w',
  hint: 'On every other beat: A on even beats, B on odd. A platform catches you while on; a hazard kills while on.',
  y: { default: 0, min: -1, max: 20 },
  params: [
    { key: 'w', label: 'Length', type: 'number', default: 1, min: 0.125, max: 32, step: 0.25, unit: 'beats' },
    { key: 'h', label: 'Height', type: 'number', default: 0.6, min: 0.25, max: 12, step: 0.25, unit: 'tiles' },
    { key: 'ab', label: 'Beat', type: 'enum', default: 'A', options: ['A', 'B'] },
    { key: 'role', label: 'Role', type: 'enum', default: 'platform', options: ['platform', 'hazard'] },
    { key: 'from', label: 'Active from', type: 'number', default: 0, min: 0, max: 1e6, step: 1, unit: 'beat' },
    { key: 'to', label: 'Active to', type: 'number', default: 1e6, min: 0, max: 1e6, step: 1, unit: 'beat' },
  ],
  icon(g, s) {
    g.strokeStyle = C.speed; g.lineWidth = 2; g.setLineDash([3, 2]); g.strokeRect(-s * 0.38, -s * 0.05, s * 0.36, s * 0.3); g.setLineDash([]);
    g.fillStyle = C.speed; g.fillRect(s * 0.04, -s * 0.05, s * 0.34, s * 0.3);
  },
  draw(v, o) {
    const r = rect(v, o.beat, o.beat + num(o.p.w, 1), o.y, o.y + num(o.p.h, 0.6));
    const hz = o.p.role === 'hazard';
    const col = hz ? C.hazard : C.speed;
    v.g.fillStyle = hz ? 'rgba(255,35,80,.25)' : 'rgba(182,255,46,.18)';
    v.g.fillRect(r.x, r.y, r.w, r.h);
    stroke(v, col); v.g.setLineDash([5, 3]); v.g.strokeRect(r.x, r.y, r.w, r.h); v.g.setLineDash([]);
    v.g.fillStyle = col; v.g.font = FONT; v.g.textAlign = 'center'; v.g.textBaseline = 'middle';
    if (r.w > 14) v.g.fillText(String(o.p.ab), r.x + r.w / 2, r.y + r.h / 2);
  },
  box(o) { return { b0: o.beat, b1: o.beat + num(o.p.w, 1), y0: o.y, y1: o.y + num(o.p.h, 0.6) }; },
  compile(c, o) {
    c.L.at(o.beat).beatBlock(o.beat + num(o.p.w, 1), {
      y: o.y, h: num(o.p.h, 0.6), ab: o.p.ab === 'B' ? 'B' : 'A', role: o.p.role === 'hazard' ? 'hazard' : 'platform', from: num(o.p.from, 0), to: num(o.p.to, 1e6),
    });
  },
  fromLevel: {
    kind: 'beatblock',
    read(o, c) {
      const b = c.beatAt(num(o.x));
      return { beat: b, y: num(o.y), p: { w: c.beatAt(num(o.x) + num(o.w)) - b, h: num(o.h, 0.6), ab: o.ab === 'B' ? 'B' : 'A', role: o.role === 'hazard' ? 'hazard' : 'platform', from: num(o.fromBeat), to: num(o.toBeat, 1e6) } };
    },
  },
});

// ------------------------------------------------------------------ teleport
registerKind({
  kind: 'teleport', label: 'Teleport gate', group: 'new', color: C.portal,
  hint: 'Full-height gate: moves the runner to "Exit height", optionally flipping gravity.',
  y: { default: 1, min: 0, max: 20 },
  params: [
    { key: 'toY', label: 'Exit height', type: 'number', default: 5, min: 0, max: 20, step: 0.5, unit: 'tiles' },
    { key: 'flip', label: 'Flip gravity', type: 'bool', default: false },
  ],
  icon(g, s) {
    g.strokeStyle = C.portal; g.lineWidth = 2.5; g.beginPath(); g.ellipse(-s * 0.15, s * 0.12, s * 0.1, s * 0.26, 0, 0, Math.PI * 2); g.stroke();
    g.strokeStyle = C.ring; g.beginPath(); g.ellipse(s * 0.2, -s * 0.12, s * 0.1, s * 0.26, 0, 0, Math.PI * 2); g.stroke();
  },
  draw(v, o) {
    const g = v.g; const x = v.px(o.beat);
    stroke(v, C.portal);
    g.beginPath(); g.ellipse(x, v.py(o.y + 0.5), 6, v.tile * 0.8, 0, 0, Math.PI * 2); g.stroke();
    const ty = v.py(num(o.p.toY, 5) + 0.5);
    g.strokeStyle = C.ring; g.beginPath(); g.ellipse(x + 10, ty, 6, v.tile * 0.8, 0, 0, Math.PI * 2); g.stroke();
    g.setLineDash([3, 3]); g.beginPath(); g.moveTo(x, v.py(o.y + 0.5)); g.lineTo(x + 10, ty); g.stroke(); g.setLineDash([]);
    if (o.p.flip) label(v, x + 18, ty - 7, 'FLIP', C.ring);
  },
  box(o) { const a = Math.min(o.y, num(o.p.toY, 5)); const b = Math.max(o.y, num(o.p.toY, 5)); return { b0: o.beat - 0.15, b1: o.beat + 0.35, y0: a - 0.3, y1: b + 1.3 }; },
  compile(c, o) { c.L.at(o.beat).teleport(num(o.p.toY, 5), { flip: !!o.p.flip, y: o.y }); },
  fromLevel: { kind: 'teleport', read(o, c) { return { beat: c.beatAt(num(o.x)), y: num(o.y, 1), p: { toY: num(o.toY), flip: !!o.flip } }; } },
});

// ------------------------------------------------------------------ rail
registerKind({
  kind: 'rail', label: 'Boost rail', group: 'new', color: C.pad, span: 'w',
  hint: 'Hold to grind it, release to launch. Pair it with a held tap that lands on the rail.',
  y: { default: 1.5, min: 0, max: 20 },
  params: [{ key: 'w', label: 'Length', type: 'number', default: 2, min: 0.25, max: 32, step: 0.25, unit: 'beats' }],
  icon(g, s) { g.strokeStyle = C.pad; g.lineWidth = 3; g.beginPath(); g.moveTo(-s * 0.42, 0); g.lineTo(s * 0.42, 0); g.stroke(); g.lineWidth = 1.5; for (const x of [-0.3, 0, 0.3]) { g.beginPath(); g.moveTo(x * s, 0); g.lineTo(x * s, s * 0.3); g.stroke(); } },
  draw(v, o) {
    const g = v.g; const x0 = v.px(o.beat), x1 = v.px(o.beat + num(o.p.w, 2)), y = v.py(o.y);
    stroke(v, C.pad); g.lineWidth += 1.5;
    g.beginPath(); g.moveTo(x0, y); g.lineTo(x1, y); g.stroke();
    g.lineWidth = 1; g.globalAlpha = 0.5;
    for (let x = x0; x < x1; x += 12) { g.beginPath(); g.moveTo(x, y); g.lineTo(x, Math.min(v.py(0), y + v.tile * 0.8)); g.stroke(); }
    g.globalAlpha = 1;
  },
  box(o) { return { b0: o.beat, b1: o.beat + num(o.p.w, 2), y0: o.y - 0.4, y1: o.y + 0.4 }; },
  compile(c, o) { c.L.at(o.beat).rail(o.beat + num(o.p.w, 2), { y: o.y }); },
  fromLevel: { kind: 'rail', read(o, c) { const b = c.beatAt(num(o.x)); return { beat: b, y: num(o.y, 1.5), p: { w: c.beatAt(num(o.x) + num(o.w)) - b } }; } },
});

// ------------------------------------------------------------------ crusher
registerKind({
  kind: 'crusher', label: 'Crusher', group: 'new', color: C.hazard, span: 'w',
  hint: 'Slams down from "Top" to its height every "Every" beats, shaking first. Time your pass under it.',
  y: { default: 0, min: 0, max: 18 },
  params: [
    { key: 'w', label: 'Width', type: 'number', default: 0.5, min: 0.125, max: 8, step: 0.125, unit: 'beats' },
    { key: 'top', label: 'Top', type: 'number', default: 7, min: 2, max: 20, step: 0.5, unit: 'tiles' },
    { key: 'every', label: 'Every', type: 'number', default: 4, min: 1, max: 32, step: 0.5, unit: 'beats' },
    { key: 'phase', label: 'Slam at', type: 'number', default: 0, min: -64, max: 64, step: 0.25, unit: 'beats' },
    { key: 'down', label: 'Stays down', type: 'number', default: 0.5, min: 0.25, max: 4, step: 0.25, unit: 'beats' },
    { key: 'warn', label: 'Telegraph', type: 'number', default: 1, min: 1, max: 4, step: 0.5, unit: 'beats' },
    { key: 'pre', label: 'Starts before', type: 'number', default: 8, min: 0, max: 256, step: 1, unit: 'beats' },
    { key: 'post', label: 'Runs after', type: 'number', default: 8, min: 0, max: 256, step: 1, unit: 'beats' },
  ],
  icon(g, s) {
    g.fillStyle = C.hazardCore; g.fillRect(-s * 0.3, -s * 0.42, s * 0.6, s * 0.46); g.strokeStyle = C.hazard; g.lineWidth = 2; g.strokeRect(-s * 0.3, -s * 0.42, s * 0.6, s * 0.46);
    g.beginPath(); g.moveTo(-s * 0.3, s * 0.2); g.lineTo(s * 0.3, s * 0.2); g.moveTo(0, s * 0.06); g.lineTo(0, s * 0.34); g.stroke();
  },
  draw(v, o) {
    const g = v.g; const r = rect(v, o.beat, o.beat + num(o.p.w, 0.5), o.y, num(o.p.top, 7));
    g.fillStyle = 'rgba(255,35,80,.08)'; g.fillRect(r.x, r.y, r.w, r.h);
    const hb = Math.min(r.h, v.tile * 1.2);
    g.fillStyle = C.hazardCore; g.fillRect(r.x, r.y, r.w, hb);
    stroke(v, C.hazard); g.strokeRect(r.x, r.y, r.w, hb);
    g.setLineDash([2, 4]); g.beginPath(); g.moveTo(r.x + r.w / 2, r.y + hb); g.lineTo(r.x + r.w / 2, r.y + r.h); g.stroke(); g.setLineDash([]);
  },
  box(o) { return { b0: o.beat, b1: o.beat + num(o.p.w, 0.5), y0: o.y, y1: num(o.p.top, 7) }; },
  compile(c, o) {
    const w = num(o.p.w, 0.5);
    c.L.at(o.beat).crusher(o.beat + w, {
      top: num(o.p.top, 7), bottom: o.y, every: num(o.p.every, 4), phase: o.beat + num(o.p.phase), down: num(o.p.down, 0.5), warn: num(o.p.warn, 1),
      from: o.beat - num(o.p.pre, 8), to: o.beat + w + num(o.p.post, 8),
    });
  },
  fromLevel: {
    kind: 'crusher',
    read(o, c) {
      const b = c.beatAt(num(o.x)); const e = c.beatAt(num(o.x) + num(o.w));
      return { beat: b, y: num(o.bottom), p: { w: e - b, top: num(o.top, 7), every: num(o.periodBeats, 4), phase: num(o.phaseBeats) - b, down: num(o.downBeats, 0.5), warn: num(o.warnBeats, 1), pre: b - num(o.fromBeat), post: num(o.toBeat) - e } };
    },
  },
});

// ------------------------------------------------------------------ twin portal
registerKind({
  kind: 'twin', label: 'Twin portal', group: 'new', color: C.ring, snap: 'bar',
  hint: 'A mirrored twin runs on the ceiling and copies every jump. Needs a ceiling: set one here.',
  y: null,
  params: [
    { key: 'on', label: 'Twin', type: 'bool', default: true },
    { key: 'ceil', label: 'Ceiling', type: 'number', default: 8, min: 0, max: 20, step: 0.5, unit: 'tiles' },
    { key: 'len', label: 'Ceiling for', type: 'number', default: 16, min: 1, max: 256, step: 1, unit: 'beats' },
  ],
  icon(g, s) {
    g.strokeStyle = C.ring; g.lineWidth = 2; g.strokeRect(-s * 0.3, s * 0.06, s * 0.24, s * 0.24); g.strokeRect(s * 0.06, -s * 0.3, s * 0.24, s * 0.24);
    g.beginPath(); g.moveTo(-s * 0.42, 0); g.lineTo(s * 0.42, 0); g.stroke();
  },
  draw(v, o) {
    const g = v.g; const x = v.px(o.beat);
    stroke(v, C.ring); g.beginPath(); g.moveTo(x, v.py(10)); g.lineTo(x, v.py(0)); g.stroke();
    label(v, x, v.py(10), o.p.on ? 'TWIN' : 'SOLO', C.ring);
    if (o.p.on && num(o.p.ceil) >= 3) {
      g.strokeStyle = 'rgba(255,43,214,.5)'; g.setLineDash([6, 4]);
      g.beginPath(); g.moveTo(x, v.py(num(o.p.ceil))); g.lineTo(v.px(o.beat + num(o.p.len, 16)), v.py(num(o.p.ceil))); g.stroke(); g.setLineDash([]);
    }
  },
  box(o) { return { b0: o.beat - 0.2, b1: o.beat + 0.35, y0: 0, y1: 10 }; },
  compile(c, o) {
    c.L.at(o.beat).portal({ twin: !!o.p.on });
    const ceil = num(o.p.ceil);
    if (o.p.on && ceil >= 3) c.L.at(o.beat).corridor(o.beat + num(o.p.len, 16), ceil);
  },
  fromLevel: { kind: 'portal:twin', read(o, c) { const e = o.portal as { on?: boolean }; return { beat: c.beatAt(num(o.x)), y: 0, p: { on: !!e.on, ceil: 0, len: 16 } }; } },
});

// ------------------------------------------------------------------ boss + bolt
export const BOSS_NAMES = ['THE CONDUCTOR', 'BASS TITAN', 'THE MAINFRAME', 'NEON HYDRA', 'SUBWOOFER PRIME'];
registerKind({
  kind: 'boss', label: 'Boss', group: 'new', color: C.ring, span: 'len',
  hint: 'A boss on the right of the screen for its span. Phases follow the song sections; finish it with Ring "Boss strike" taps and throw bolts at the runner.',
  y: null,
  params: [
    { key: 'len', label: 'Fight length', type: 'number', default: 32, min: 4, max: 512, step: 1, unit: 'beats' },
    { key: 'name', label: 'Name', type: 'enum', default: BOSS_NAMES[0], options: BOSS_NAMES },
  ],
  icon(g, s) {
    g.fillStyle = C.hazardCore; g.beginPath(); g.moveTo(-s * 0.36, s * 0.36); g.lineTo(-s * 0.3, -s * 0.2); g.lineTo(0, -s * 0.4); g.lineTo(s * 0.3, -s * 0.2); g.lineTo(s * 0.36, s * 0.36); g.closePath(); g.fill();
    g.strokeStyle = C.ring; g.lineWidth = 2; g.stroke(); g.fillStyle = C.ring; g.fillRect(-s * 0.18, -s * 0.08, s * 0.1, s * 0.08); g.fillRect(s * 0.08, -s * 0.08, s * 0.1, s * 0.08);
  },
  draw(v, o) {
    const g = v.g; const x0 = v.px(o.beat), x1 = v.px(o.beat + num(o.p.len, 32)); const top = v.py(11.5);
    g.fillStyle = 'rgba(255,43,214,.07)'; g.fillRect(x0, top, x1 - x0, v.py(0) - top);
    stroke(v, C.ring); g.beginPath(); g.moveTo(x0, top); g.lineTo(x1, top); g.stroke();
    label(v, x0, top, `BOSS · ${String(o.p.name)}`, C.ring);
  },
  box(o) { return { b0: o.beat, b1: o.beat + num(o.p.len, 32), y0: 10.5, y1: 12 }; },
  compile(c, o) {
    const len = num(o.p.len, 32);
    const song = c.L.meta.song;
    const phases = song.sections.map((s) => ({ beat: s.startBar * song.beatsPerBar, name: s.name })).filter((p) => p.beat >= o.beat && p.beat < o.beat + len);
    if (!phases.length || phases[0].beat > o.beat) phases.unshift({ beat: o.beat, name: 'PHASE 1' });
    c.L.at(o.beat).boss(o.beat + len, { name: String(o.p.name), phases, strikes: c.countStrikes ? c.countStrikes(o.beat, o.beat + len) : 1 });
  },
  fromLevel: { kind: 'boss', read(o) { return { beat: num(o.fromBeat), y: 0, p: { len: num(o.toBeat) - num(o.fromBeat), name: BOSS_NAMES.includes(String(o.name)) ? String(o.name) : BOSS_NAMES[0] } }; } },
});

registerKind({
  kind: 'bolt', label: 'Boss bolt', group: 'new', color: C.hazard,
  hint: 'Thrown by the boss "Lead" beats early; reaches the runner exactly on this beat at this height.',
  y: { default: 0.45, min: 0, max: 18 },
  params: [
    { key: 'r', label: 'Radius', type: 'number', default: 0.45, min: 0.2, max: 1.5, step: 0.05, unit: 'tiles' },
    { key: 'lead', label: 'Lead', type: 'number', default: 4, min: 1, max: 8, step: 0.5, unit: 'beats' },
    { key: 'tap', label: 'Jump tap', type: 'bool', default: true },
  ],
  icon(g, s) { g.fillStyle = C.hazard; g.beginPath(); g.arc(s * 0.1, 0, s * 0.2, 0, Math.PI * 2); g.fill(); g.strokeStyle = C.hazard; g.lineWidth = 2; g.beginPath(); g.moveTo(-s * 0.42, 0); g.lineTo(-s * 0.1, 0); g.stroke(); },
  draw(v, o) {
    const g = v.g; const x = v.px(o.beat), y = v.py(o.y); const r = Math.max(4, num(o.p.r, 0.45) * v.tile);
    g.strokeStyle = 'rgba(255,35,80,.4)'; g.setLineDash([2, 3]); g.beginPath(); g.moveTo(x, y); g.lineTo(v.px(o.beat - num(o.p.lead, 4)), y); g.stroke(); g.setLineDash([]);
    g.fillStyle = v.flash > 0 ? '#fff' : C.hazard; g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
    if (v.selected) { g.strokeStyle = '#fff'; g.lineWidth = 2; g.stroke(); }
  },
  box(o) { const r = num(o.p.r, 0.45); return { b0: o.beat - 0.15, b1: o.beat + 0.15, y0: o.y - r, y1: o.y + r }; },
  compile(c, o) {
    c.L.at(o.beat).bolt({ y: o.y, r: num(o.p.r, 0.45), lead: num(o.p.lead, 4) });
    if (o.p.tap) { const m = c.modeAt(o.beat - 0.5); if (m === 'runner' || m === 'hop') c.tap(o.beat - 0.5); }
  },
  fromLevel: { kind: 'bolt', read(o) { return { beat: num(o.hitBeat), y: num(o.y, 0.45), p: { r: num(o.r, 0.45), lead: num(o.hitBeat) - num(o.fireBeat), tap: false } }; } },
});

export type { ObjLike };
