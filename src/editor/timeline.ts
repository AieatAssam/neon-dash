/**
 * The editor's beat-grid timeline: a side view of the level laid out in
 * BEATS (uniform pixels per beat, tiles vertically), with the song's sections
 * and energy on top, the tap lane underneath, the ghost path of the ideal
 * player and the playhead. Canvas 2D; touch (tap, drag, pinch), mouse
 * (click, drag, box select, wheel) and keyboard (via the editor) drive it.
 */
import type { SectionKind } from '../sim/song';
import { SONGS } from '../songs/index';
import { drawUnknown, kindDef, unknownBox, type Box, type DrawView } from './catalogue';
import { PATH_RES, type ProofReport, type QuickReport } from './analysis';
import { DEFAULT_SONG, docEndBeat, type DocObject, type EditorDoc } from './doc';

export type Tool = 'select' | 'place' | 'box' | 'erase';

export interface TimelineHost {
  doc(): EditorDoc;
  report(): QuickReport | null;
  proof(): ProofReport | null;
  readonly sel: Set<number>;
  tool: Tool;
  kind: string | null;
  snap: number;
  playhead: number;
  playing: boolean;
  deathBeat: number | null;
  /** Coach: pulse a target at this beat (on the floor). */
  coachBeat: number | null;
  place(kind: string, beat: number, y: number): number | null;
  select(ids: number[], add: boolean): void;
  moveSelection(dBeat: number, dY: number): void;
  endDrag(): void;
  erase(id: number): void;
  setPlayhead(beat: number, scrub: boolean): void;
  /** A tap in the tap lane at a beat. */
  laneTap(beat: number): void;
  /** Long-press / double-click on an object: open its params. */
  openParams(id: number): void;
}

export const SECTION_COLORS: Record<SectionKind, string> = {
  intro: '#5a7cff', verse: '#22f0ff', build: '#ffd23f', drop: '#ff2bd6', break: '#9b5cff', outro: '#6f6290',
};

const RULER = 34; // section band + bar numbers
const LANE = 44; // tap lane
const BELOW = 1.3; // tiles shown under the floor (pits)
const VIEW_TILES = 11;
const FONT = '"Bahnschrift Condensed", "Roboto Condensed", "Arial Narrow", sans-serif';

interface Ptr { id: number; x: number; y: number; x0: number; y0: number; type: string }

export class Timeline {
  readonly canvas: HTMLCanvasElement;
  private g: CanvasRenderingContext2D;
  private W = 1;
  private H = 1;
  /** Left edge in beats. */
  scroll = -1;
  /** Pixels per beat. */
  ppb = 56;
  private ptrs = new Map<number, Ptr>();
  private mode: 'none' | 'scrub' | 'drag' | 'pan' | 'box' | 'pinch' | 'lane' = 'none';
  private dragAcc = { b: 0, y: 0 };
  private dragApplied = { b: 0, y: 0 };
  private boxRect: { b0: number; b1: number; y0: number; y1: number } | null = null;
  private pinch0 = { d: 1, ppb: 56, mid: 0, beat: 0 };
  private hover: { beat: number; y: number } | null = null;
  private pressTimer = 0;
  private downHit: DocObject | null = null;
  private lastClick = { t: 0, id: -1 };
  dirty = true;
  /** Wall time of the last flash-worthy playhead move (objects glow as it passes). */
  private flashFrom = -1;

  constructor(private host: TimelineHost) {
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'ed-canvas';
    this.canvas.setAttribute('aria-label', 'Level timeline. Arrow keys move the selection, Space plays.');
    this.canvas.tabIndex = 0;
    this.g = this.canvas.getContext('2d')!;
    const c = this.canvas;
    c.addEventListener('pointerdown', (e) => this.down(e));
    c.addEventListener('pointermove', (e) => this.move(e));
    c.addEventListener('pointerup', (e) => this.up(e));
    c.addEventListener('pointercancel', (e) => this.up(e, true));
    c.addEventListener('pointerleave', () => { this.hover = null; this.dirty = true; });
    c.addEventListener('wheel', (e) => this.wheel(e), { passive: false });
    c.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  // ------------------------------------------------------------------ geometry

  resize(): void {
    const r = this.canvas.getBoundingClientRect();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    this.W = Math.max(1, r.width);
    this.H = Math.max(1, r.height);
    const w = Math.round(this.W * dpr), h = Math.round(this.H * dpr);
    if (this.canvas.width !== w || this.canvas.height !== h) { this.canvas.width = w; this.canvas.height = h; }
    this.g.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.dirty = true;
  }

  get worldTop(): number { return RULER; }
  get worldBottom(): number { return this.H - LANE; }
  get tile(): number { return Math.max(8, (this.worldBottom - this.worldTop - 6) / (VIEW_TILES + BELOW)); }
  get floorY(): number { return this.worldBottom - BELOW * this.tile; }
  px(beat: number): number { return (beat - this.scroll) * this.ppb; }
  beatAt(px: number): number { return this.scroll + px / this.ppb; }
  py(y: number): number { return this.floorY - y * this.tile; }
  yAt(py: number): number { return (this.floorY - py) / this.tile; }
  get visibleBeats(): number { return this.W / this.ppb; }

  private song() { return SONGS[this.host.doc().songId] ?? SONGS[DEFAULT_SONG]; }

  /** Tiles per beat at a beat, from the document's speed portals. */
  tpb = (beat: number): number => {
    let m = 1;
    for (const o of this.host.doc().objects) {
      if (o.kind === 'speed' && o.beat <= beat + 1e-9) m = Number(o.p.mult) || 1;
      if (o.beat > beat) break;
    }
    return 4 * m;
  };

  /** Scroll so a beat is in view (centred when it is off screen or `center`). */
  reveal(beat: number, center = false): void {
    const vis = this.visibleBeats;
    if (center || beat < this.scroll + vis * 0.08 || beat > this.scroll + vis * 0.85) this.scroll = beat - vis * (center ? 0.4 : 0.3);
    this.clampScroll();
    this.dirty = true;
  }

  clampScroll(): void {
    const end = docEndBeat(this.host.doc()) + 4;
    this.scroll = Math.max(-2, Math.min(end - this.visibleBeats * 0.5, this.scroll));
  }

  zoomBy(f: number, aroundPx = this.W * 0.4): void {
    const b = this.beatAt(aroundPx);
    this.ppb = Math.max(10, Math.min(260, this.ppb * f));
    this.scroll = b - aroundPx / this.ppb;
    this.clampScroll();
    this.dirty = true;
  }

  // ------------------------------------------------------------------ hit testing

  private boxOf(o: DocObject): Box {
    const d = kindDef(o.kind);
    return d ? d.box(o, this.tpb) : unknownBox(o);
  }

  /** Topmost object under a point (lane objects only in the lane). */
  hit(px: number, py: number): DocObject | null {
    const b = this.beatAt(px);
    const inLane = py > this.worldBottom;
    const y = this.yAt(py);
    const slopB = 8 / this.ppb;
    const slopY = 8 / this.tile;
    const objs = this.host.doc().objects;
    let best: DocObject | null = null;
    let bestArea = Infinity;
    for (let i = objs.length - 1; i >= 0; i--) {
      const o = objs[i];
      const lane = !!kindDef(o.kind)?.lane;
      if (lane !== inLane) continue;
      const bx = this.boxOf(o);
      if (b < bx.b0 - slopB || b > bx.b1 + slopB) continue;
      if (!lane && (y < bx.y0 - slopY || y > bx.y1 + slopY)) continue;
      const area = (bx.b1 - bx.b0) * this.ppb * ((bx.y1 - bx.y0) * this.tile + 1);
      if (area < bestArea) { best = o; bestArea = area; }
    }
    return best;
  }

  private snapB(b: number, kind?: string | null): number {
    const d = kind ? kindDef(kind) : null;
    const sub = d?.snap === 'bar' ? 0.25 : d?.snap === 'half' ? Math.min(2, this.host.snap) : this.host.snap;
    return Math.max(0, Math.round(b * sub) / sub);
  }

  private snapY(y: number, kind?: string | null): number {
    const d = kind ? kindDef(kind) : null;
    if (!d?.y) return 0;
    const v = Math.round(y * 2) / 2;
    const s = v < 0.5 && d.y.min <= 0 ? 0 : v;
    return Math.max(d.y.min, Math.min(d.y.max, s));
  }

  // ------------------------------------------------------------------ pointer input

  private local(e: PointerEvent | WheelEvent): { x: number; y: number } {
    const r = this.canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  private down(e: PointerEvent): void {
    this.canvas.focus({ preventScroll: true });
    const p = this.local(e);
    try { this.canvas.setPointerCapture(e.pointerId); } catch { /* synthetic */ }
    this.ptrs.set(e.pointerId, { id: e.pointerId, x: p.x, y: p.y, x0: p.x, y0: p.y, type: e.pointerType });
    clearTimeout(this.pressTimer);
    if (this.ptrs.size === 2) {
      const [a, b] = [...this.ptrs.values()];
      const mid = (a.x + b.x) / 2;
      this.pinch0 = { d: Math.max(20, Math.abs(a.x - b.x)), ppb: this.ppb, mid, beat: this.beatAt(mid) };
      if (this.mode === 'drag') this.host.endDrag();
      this.mode = 'pinch';
      return;
    }
    if (this.ptrs.size > 2) return;
    const h = this.host;
    if (e.button === 1 || e.button === 2) { this.mode = 'pan'; return; }
    if (p.y < RULER) {
      this.mode = 'scrub';
      h.setPlayhead(this.snapB(this.beatAt(p.x)), true);
      return;
    }
    if (p.y > this.worldBottom) {
      const hit = this.hit(p.x, p.y);
      if (hit) {
        if (h.tool === 'erase') { h.erase(hit.id); this.mode = 'none'; return; }
        if (!h.sel.has(hit.id)) h.select([hit.id], e.shiftKey);
        this.beginDrag(hit);
      } else this.mode = 'lane';
      return;
    }
    const hit = this.hit(p.x, p.y);
    this.downHit = hit;
    if (h.tool === 'erase') { if (hit) h.erase(hit.id); this.mode = 'pan'; return; }
    if (h.tool === 'place' && h.kind && !(hit && h.sel.has(hit.id))) {
      const def = kindDef(h.kind);
      if (def?.lane) { this.mode = 'none'; h.laneTap(this.snapB(this.beatAt(p.x))); return; }
      const id = h.place(h.kind, this.snapB(this.beatAt(p.x), h.kind), this.snapY(this.yAt(p.y), h.kind));
      if (id !== null) { this.mode = 'drag'; this.dragAcc = { b: 0, y: 0 }; this.dragApplied = { b: 0, y: 0 }; }
      return;
    }
    if (hit) {
      if (!h.sel.has(hit.id)) h.select([hit.id], e.shiftKey || e.metaKey || e.ctrlKey);
      else if (e.shiftKey || e.metaKey || e.ctrlKey) { h.sel.delete(hit.id); h.select([...h.sel], false); }
      const now = performance.now();
      if (this.lastClick.id === hit.id && now - this.lastClick.t < 380) h.openParams(hit.id);
      this.lastClick = { t: now, id: hit.id };
      this.beginDrag(hit);
      if (e.pointerType !== 'mouse') this.pressTimer = window.setTimeout(() => { if (this.mode === 'drag' && !this.dragApplied.b && !this.dragApplied.y) h.openParams(hit.id); }, 520);
      return;
    }
    // empty space
    if (h.tool === 'box' || (e.pointerType === 'mouse' && h.tool === 'select')) {
      if (!e.shiftKey) h.select([], false);
      this.mode = 'box';
      const b = this.beatAt(p.x), y = this.yAt(p.y);
      this.boxRect = { b0: b, b1: b, y0: y, y1: y };
    } else {
      this.mode = 'pan';
    }
  }

  private beginDrag(_hit: DocObject): void {
    this.mode = 'drag';
    this.dragAcc = { b: 0, y: 0 };
    this.dragApplied = { b: 0, y: 0 };
  }

  private move(e: PointerEvent): void {
    const p = this.local(e);
    const ptr = this.ptrs.get(e.pointerId);
    if (!ptr) {
      if (e.pointerType === 'mouse' && this.host.tool === 'place' && this.host.kind && p.y > RULER && p.y < this.worldBottom) {
        this.hover = { beat: this.snapB(this.beatAt(p.x), this.host.kind), y: this.snapY(this.yAt(p.y), this.host.kind) };
        this.dirty = true;
      } else if (this.hover) { this.hover = null; this.dirty = true; }
      return;
    }
    const dx = p.x - ptr.x, dy = p.y - ptr.y;
    ptr.x = p.x; ptr.y = p.y;
    if (Math.hypot(p.x - ptr.x0, p.y - ptr.y0) > 6) clearTimeout(this.pressTimer);
    const h = this.host;
    switch (this.mode) {
      case 'pinch': {
        const [a, b] = [...this.ptrs.values()];
        if (!a || !b) return;
        const d = Math.max(20, Math.abs(a.x - b.x));
        const mid = (a.x + b.x) / 2;
        this.ppb = Math.max(10, Math.min(260, this.pinch0.ppb * (d / this.pinch0.d)));
        this.scroll = this.pinch0.beat - mid / this.ppb;
        this.clampScroll();
        this.dirty = true;
        break;
      }
      case 'scrub': h.setPlayhead(this.snapB(this.beatAt(p.x)), true); break;
      case 'pan': case 'lane':
        if (this.mode === 'lane' && Math.abs(p.x - ptr.x0) < 8) break;
        this.mode = 'pan';
        this.scroll -= dx / this.ppb;
        this.clampScroll();
        this.dirty = true;
        break;
      case 'drag': {
        this.dragAcc.b += dx / this.ppb;
        this.dragAcc.y -= dy / this.tile;
        const sub = this.host.snap;
        const nb = Math.round(this.dragAcc.b * sub) / sub;
        const ny = Math.round(this.dragAcc.y * 2) / 2;
        if (nb !== this.dragApplied.b || ny !== this.dragApplied.y) {
          h.moveSelection(nb - this.dragApplied.b, ny - this.dragApplied.y);
          this.dragApplied = { b: nb, y: ny };
        }
        // edge auto-scroll
        if (p.x > this.W - 24) { this.scroll += 0.25; this.dirty = true; }
        if (p.x < 24 && this.scroll > -2) { this.scroll -= 0.25; this.dirty = true; }
        break;
      }
      case 'box': {
        if (!this.boxRect) break;
        this.boxRect.b1 = this.beatAt(p.x);
        this.boxRect.y1 = this.yAt(p.y);
        this.dirty = true;
        break;
      }
      default: break;
    }
  }

  private up(e: PointerEvent, cancel = false): void {
    const ptr = this.ptrs.get(e.pointerId);
    this.ptrs.delete(e.pointerId);
    clearTimeout(this.pressTimer);
    const h = this.host;
    if (this.mode === 'pinch') {
      if (this.ptrs.size === 0) this.mode = 'none';
      else this.mode = 'pan';
      return;
    }
    if (this.mode === 'drag') h.endDrag();
    if (this.mode === 'lane' && ptr && !cancel) h.laneTap(this.snapB(this.beatAt(ptr.x)));
    if (this.mode === 'pan' && ptr && !cancel && Math.hypot(ptr.x - ptr.x0, ptr.y - ptr.y0) < 8 && h.tool === 'select' && !this.downHit) h.select([], false);
    if (this.mode === 'box' && this.boxRect) {
      const r = this.boxRect;
      const b0 = Math.min(r.b0, r.b1), b1 = Math.max(r.b0, r.b1), y0 = Math.min(r.y0, r.y1), y1 = Math.max(r.y0, r.y1);
      const tiny = (b1 - b0) * this.ppb < 6 && (y1 - y0) * this.tile < 6;
      if (!tiny) {
        const ids = h.doc().objects.filter((o) => {
          const bx = this.boxOf(o);
          const lane = !!kindDef(o.kind)?.lane;
          // taps are picked by beat when the box reaches the floor
          if (lane) return bx.b0 + 0.2 <= b1 && bx.b0 + 0.2 >= b0 && y0 <= 0.5;
          return bx.b1 >= b0 && bx.b0 <= b1 && bx.y1 >= y0 && bx.y0 <= y1;
        }).map((o) => o.id);
        h.select(ids, e.shiftKey);
      }
      this.boxRect = null;
      this.dirty = true;
    }
    this.downHit = null;
    this.mode = this.ptrs.size ? 'pan' : 'none';
  }

  private wheel(e: WheelEvent): void {
    e.preventDefault();
    const p = this.local(e);
    if (e.ctrlKey || e.metaKey) this.zoomBy(Math.exp(-e.deltaY * 0.004), p.x);
    else {
      const d = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      this.scroll += d / this.ppb;
      this.clampScroll();
      this.dirty = true;
    }
  }

  /** Objects flash as the playhead passes them (call when the playhead jumps or plays). */
  flash(): void { this.flashFrom = performance.now(); }

  // ------------------------------------------------------------------ drawing

  draw(): void {
    this.dirty = false;
    const g = this.g, W = this.W, H = this.H, h = this.host;
    const doc = h.doc();
    const song = this.song();
    const bpb = song.beatsPerBar;
    const end = docEndBeat(doc);
    const lenBeats = song.lengthBars * bpb;
    const b0 = this.scroll, b1 = this.scroll + W / this.ppb;
    g.clearRect(0, 0, W, H);
    // world backdrop
    const bg = g.createLinearGradient(0, RULER, 0, this.worldBottom);
    bg.addColorStop(0, '#0c0420');
    bg.addColorStop(1, '#16072c');
    g.fillStyle = bg;
    g.fillRect(0, RULER, W, this.worldBottom - RULER);

    // sections: tinted columns + band
    for (const s of song.sections) {
      const sb = s.startBar * bpb, se = s.endBar * bpb;
      if (se < b0 || sb > b1) continue;
      const col = SECTION_COLORS[s.kind];
      const x0 = this.px(sb), x1 = this.px(se);
      g.globalAlpha = 0.05 + s.energy * 0.05;
      g.fillStyle = col;
      g.fillRect(x0, RULER, x1 - x0, this.worldBottom - RULER);
      g.globalAlpha = 1;
      g.fillStyle = col;
      g.globalAlpha = 0.85;
      g.fillRect(x0, 0, x1 - x0, 4);
      g.globalAlpha = 1;
      g.font = `900 12px ${FONT}`;
      g.textBaseline = 'top';
      g.textAlign = 'left';
      g.fillStyle = col;
      g.fillText(s.name, Math.max(x0, 0) + 4, 6);
    }
    // energy strip (waveform-ish): per-16th bar from the section energy with beat accents
    g.fillStyle = 'rgba(255,255,255,.16)';
    const step = this.ppb >= 40 ? 0.25 : this.ppb >= 18 ? 0.5 : 1;
    for (let b = Math.max(0, Math.floor(b0 / step) * step); b < Math.min(b1, lenBeats); b += step) {
      const bar = Math.floor(b / bpb);
      const sec = song.sections.find((s) => bar >= s.startBar && bar < s.endBar);
      const e = sec?.energy ?? 0.3;
      const inBeat = b - Math.floor(b);
      const accent = inBeat === 0 ? (b % bpb === 0 ? 1 : 0.8) : inBeat === 0.5 ? 0.55 : 0.35;
      const hgt = 4 + 12 * e * accent * (sec?.kind === 'break' ? 0.6 : 1);
      g.fillRect(this.px(b) + 0.5, RULER - 2 - hgt, Math.max(1, step * this.ppb - 1.5), hgt);
    }
    // grid
    const sub = h.snap;
    const fine = this.ppb / sub >= 10;
    for (let b = Math.floor(b0 * sub) / sub; b <= b1; b += 1 / sub) {
      if (b < 0) continue;
      const x = Math.round(this.px(b)) + 0.5;
      const isBar = Math.abs(b / bpb - Math.round(b / bpb)) < 1e-6;
      const isBeat = Math.abs(b - Math.round(b)) < 1e-6;
      if (!isBeat && !fine) continue;
      if (!isBar && !isBeat && this.ppb < 30) continue;
      g.strokeStyle = isBar ? 'rgba(190,160,255,.34)' : isBeat ? 'rgba(190,160,255,.14)' : 'rgba(190,160,255,.06)';
      g.lineWidth = 1;
      g.beginPath(); g.moveTo(x, RULER); g.lineTo(x, H); g.stroke();
      if (isBar) {
        const bar = Math.round(b / bpb);
        const every = this.ppb * bpb < 36 ? 4 : this.ppb * bpb < 70 ? 2 : 1;
        if (bar % every === 0) {
          g.fillStyle = '#b4a6d4';
          g.font = `700 10px ${FONT}`;
          g.textAlign = 'left';
          g.textBaseline = 'bottom';
          g.fillText(String(bar + 1), x + 3, RULER - 1);
        }
      }
    }
    // tile rows
    g.strokeStyle = 'rgba(190,160,255,.05)';
    for (let y = 1; y <= VIEW_TILES; y++) { const py = Math.round(this.py(y)) + 0.5; g.beginPath(); g.moveTo(0, py); g.lineTo(W, py); g.stroke(); }
    // past the level end
    if (this.px(end) < W) {
      g.fillStyle = 'rgba(7,2,15,.62)';
      g.fillRect(Math.max(0, this.px(end)), RULER, W, this.worldBottom - RULER);
      g.strokeStyle = '#ff2bd6'; g.setLineDash([6, 4]);
      g.beginPath(); g.moveTo(this.px(end), RULER); g.lineTo(this.px(end), this.worldBottom); g.stroke(); g.setLineDash([]);
      g.fillStyle = '#ff2bd6'; g.font = `900 12px ${FONT}`; g.textAlign = 'left'; g.textBaseline = 'top';
      g.fillText('FINISH', this.px(end) + 5, RULER + 4);
    }
    // ceilings (compiled)
    const rep = h.report();
    if (rep) {
      for (const [fb, tb, cy] of rep.ceilings) {
        if (tb < b0 || fb > b1) continue;
        const x0 = this.px(fb), x1 = this.px(tb), y = this.py(cy);
        g.fillStyle = 'rgba(34,240,255,.07)';
        g.fillRect(x0, RULER, x1 - x0, y - RULER);
        g.strokeStyle = 'rgba(34,240,255,.7)';
        g.lineWidth = 2;
        g.beginPath(); g.moveTo(x0, y); g.lineTo(x1, y); g.stroke();
      }
    }
    // floor
    g.strokeStyle = '#22f0ff';
    g.lineWidth = 2;
    g.beginPath(); g.moveTo(0, this.floorY); g.lineTo(W, this.floorY); g.stroke();
    g.fillStyle = 'rgba(34,240,255,.06)';
    g.fillRect(0, this.floorY, W, this.worldBottom - this.floorY);

    // tight survival windows from the last proof
    const pr = h.proof();
    if (pr) {
      for (const w of pr.windows) {
        if (!w.tight || w.beat < b0 - 1 || w.beat > b1 + 1) continue;
        const x = this.px(w.beat);
        const grd = g.createLinearGradient(x - 14, 0, x + 14, 0);
        grd.addColorStop(0, 'rgba(255,35,80,0)'); grd.addColorStop(0.5, 'rgba(255,35,80,.35)'); grd.addColorStop(1, 'rgba(255,35,80,0)');
        g.fillStyle = grd;
        g.fillRect(x - 14, RULER, 28, this.worldBottom - RULER);
      }
    }

    // objects
    const flashAge = this.flashFrom >= 0 ? (performance.now() - this.flashFrom) / 1000 : 99;
    const view: DrawView = {
      g, px: (b) => this.px(b), py: (y) => this.py(y), tile: this.tile, ppb: this.ppb, tpb: this.tpb, selected: false, flash: 0,
      ceilAt: () => null,
    };
    const bps = song.bpm / 60;
    for (const o of doc.objects) {
      const def = kindDef(o.kind);
      if (def?.lane) continue;
      const bx = def ? def.box(o, this.tpb) : unknownBox(o);
      if (bx.b1 < b0 - 1 || bx.b0 > b1 + 1) continue;
      view.selected = h.sel.has(o.id);
      // flash while the playhead is within a quarter beat past the object's anchor
      const since = h.playhead - o.beat;
      view.flash = (h.playing || flashAge < 0.4) && since >= 0 && since < 0.5 ? 1 - since / 0.5 : 0;
      g.save();
      if (def) def.draw(view, o); else drawUnknown(view, o);
      g.restore();
    }
    void bps;

    // ghost path
    if (rep) this.drawPath(rep, b0, b1);

    // placement preview (mouse hover)
    if (this.hover && h.kind) {
      const def = kindDef(h.kind);
      if (def && !def.lane) {
        g.save();
        g.globalAlpha = 0.45;
        view.selected = false; view.flash = 0;
        def.draw(view, { kind: h.kind, beat: this.hover.beat, y: this.hover.y, p: Object.fromEntries(def.params.map((s) => [s.key, s.default])) });
        g.restore();
      }
    }

    // box selection
    if (this.boxRect) {
      const r = this.boxRect;
      const x0 = this.px(Math.min(r.b0, r.b1)), x1 = this.px(Math.max(r.b0, r.b1));
      const y0 = this.py(Math.max(r.y0, r.y1)), y1 = this.py(Math.min(r.y0, r.y1));
      g.fillStyle = 'rgba(34,240,255,.1)'; g.fillRect(x0, y0, x1 - x0, y1 - y0);
      g.strokeStyle = '#22f0ff'; g.setLineDash([4, 3]); g.lineWidth = 1; g.strokeRect(x0 + 0.5, y0 + 0.5, x1 - x0, y1 - y0); g.setLineDash([]);
    }

    this.drawLane(rep, b0, b1);

    // issue markers in the ruler
    if (rep) {
      for (const it of rep.issues) {
        if (it.beat === null || it.beat < b0 || it.beat > b1 || it.severity === 'info') continue;
        const x = this.px(it.beat);
        g.fillStyle = it.severity === 'error' ? '#ff2350' : '#ffd23f';
        g.beginPath(); g.moveTo(x - 6, RULER - 1); g.lineTo(x + 6, RULER - 1); g.lineTo(x, RULER + 9); g.closePath(); g.fill();
      }
    }

    // coach target
    if (h.coachBeat !== null) {
      const x = this.px(h.coachBeat), y = this.py(0.5);
      const t = (performance.now() / 700) % 1;
      g.strokeStyle = `rgba(255,210,63,${1 - t})`;
      g.lineWidth = 3;
      g.beginPath(); g.arc(x, y, 12 + t * 22, 0, Math.PI * 2); g.stroke();
      g.fillStyle = '#ffd23f'; g.beginPath(); g.arc(x, y, 5, 0, Math.PI * 2); g.fill();
      this.dirty = true;
    }

    // death marker from the last playtest
    if (h.deathBeat !== null && h.deathBeat >= b0 && h.deathBeat <= b1) {
      const x = this.px(h.deathBeat);
      g.strokeStyle = '#ff2350'; g.lineWidth = 2; g.setLineDash([2, 3]);
      g.beginPath(); g.moveTo(x, RULER); g.lineTo(x, this.worldBottom); g.stroke(); g.setLineDash([]);
      g.fillStyle = '#ff2350'; g.font = `900 11px ${FONT}`; g.textAlign = 'center'; g.textBaseline = 'top';
      g.fillText('YOU DIED HERE', x, RULER + 18);
    }

    // playhead
    const phx = this.px(h.playhead);
    if (phx >= -2 && phx <= W + 2) {
      g.strokeStyle = '#ff2bd6';
      g.lineWidth = 2;
      g.beginPath(); g.moveTo(phx, 8); g.lineTo(phx, H); g.stroke();
      g.fillStyle = '#ff2bd6';
      g.beginPath(); g.moveTo(phx - 7, 8); g.lineTo(phx + 7, 8); g.lineTo(phx, 18); g.closePath(); g.fill();
      // ghost runner at the playhead
      if (rep) {
        const k = Math.round(h.playhead * PATH_RES);
        const yv = rep.path[k];
        if (Number.isFinite(yv)) {
          const s = this.tile * 0.9;
          g.fillStyle = '#07020f';
          g.fillRect(phx - s / 2, this.py(yv) - s / 2, s, s);
          g.strokeStyle = '#22f0ff';
          g.lineWidth = 2;
          g.strokeRect(phx - s / 2, this.py(yv) - s / 2, s, s);
        }
      }
    }
    if (h.playing || flashAge < 0.5) this.dirty = true;
  }

  private drawPath(rep: QuickReport, b0: number, b1: number): void {
    const g = this.g;
    const k0 = Math.max(0, Math.floor(b0 * PATH_RES)), k1 = Math.min(rep.path.length - 1, Math.ceil(b1 * PATH_RES));
    g.save();
    g.lineJoin = 'round';
    for (const pass of [0, 1]) {
      g.strokeStyle = pass ? 'rgba(220,255,255,.95)' : 'rgba(34,240,255,.28)';
      g.lineWidth = pass ? 2 : 7;
      g.setLineDash(pass ? [5, 5] : []);
      g.beginPath();
      let pen = false;
      for (let k = k0; k <= k1; k++) {
        const v = rep.path[k];
        if (!Number.isFinite(v)) { pen = false; continue; }
        const x = this.px(k / PATH_RES), y = this.py(v);
        if (pen) g.lineTo(x, y); else { g.moveTo(x, y); pen = true; }
      }
      g.stroke();
    }
    g.setLineDash([]);
    // beat dots: where the runner is on each beat
    g.fillStyle = '#dcffff';
    for (let b = Math.max(0, Math.ceil(b0)); b <= b1; b++) {
      const v = rep.path[b * PATH_RES];
      if (!Number.isFinite(v)) continue;
      g.beginPath(); g.arc(this.px(b), this.py(v), 2.2, 0, Math.PI * 2); g.fill();
    }
    if (rep.diedAt !== null && rep.diedAt >= b0 - 1 && rep.diedAt <= b1 + 1) {
      const k = Math.max(0, Math.floor(rep.diedAt * PATH_RES) - 1);
      let v = rep.path[k];
      for (let j = k; j >= 0 && !Number.isFinite(v); j--) v = rep.path[j];
      const x = this.px(rep.diedAt), y = this.py(Number.isFinite(v) ? v : 0.5);
      g.strokeStyle = '#ff2350';
      g.lineWidth = 3.5;
      g.beginPath(); g.moveTo(x - 8, y - 8); g.lineTo(x + 8, y + 8); g.moveTo(x + 8, y - 8); g.lineTo(x - 8, y + 8); g.stroke();
    }
    g.restore();
  }

  private drawLane(rep: QuickReport | null, b0: number, b1: number): void {
    const g = this.g, W = this.W, top = this.worldBottom, h = this.host;
    g.fillStyle = '#0a0318';
    g.fillRect(0, top, W, LANE);
    g.strokeStyle = 'rgba(34,240,255,.35)';
    g.lineWidth = 1;
    g.beginPath(); g.moveTo(0, top + 0.5); g.lineTo(W, top + 0.5); g.stroke();
    const cy = top + LANE / 2 + 2;
    g.font = `800 10px ${FONT}`;
    g.fillStyle = 'rgba(180,166,212,.55)';
    g.textAlign = 'left';
    g.textBaseline = 'top';
    g.fillText('TAPS', 6, top + 3);
    // explicit taps
    const explicit = new Set<number>();
    for (const o of h.doc().objects) {
      if (o.kind !== 'tap') continue;
      explicit.add(Math.round(o.beat * 960));
      if (o.beat + Number(o.p.hold || 0) < b0 - 1 || o.beat > b1 + 1) continue;
      const x = this.px(o.beat);
      const sel = h.sel.has(o.id);
      const hold = Number(o.p.hold) || 0;
      const col = o.p.secret ? '#b4a6d4' : o.p.style ? '#ffd23f' : '#22f0ff';
      if (hold > 0) {
        g.fillStyle = 'rgba(34,240,255,.25)';
        g.fillRect(x, cy - 6, this.px(o.beat + hold) - x, 12);
        g.strokeStyle = col; g.lineWidth = 1.5;
        g.strokeRect(x + 0.5, cy - 6, this.px(o.beat + hold) - x, 12);
      }
      const since = h.playhead - o.beat;
      const fl = h.playing && since >= 0 && since < 0.35 ? 1 - since / 0.35 : 0;
      g.fillStyle = col;
      g.beginPath(); g.arc(x, cy, 7 + fl * 5, 0, Math.PI * 2); g.fill();
      if (o.p.optional || o.p.secret) { g.fillStyle = '#0a0318'; g.beginPath(); g.arc(x, cy, 3.5, 0, Math.PI * 2); g.fill(); }
      if (sel) { g.strokeStyle = '#fff'; g.lineWidth = 2.5; g.beginPath(); g.arc(x, cy, 10.5, 0, Math.PI * 2); g.stroke(); }
    }
    // taps the level adds by itself (hazards' jump taps, rings)
    if (rep) {
      for (const t of rep.taps) {
        if (explicit.has(Math.round(t.beat * 960)) || t.beat < b0 - 1 || t.beat > b1 + 1) continue;
        const x = this.px(t.beat);
        const since = h.playhead - t.beat;
        const fl = h.playing && since >= 0 && since < 0.35 ? 1 - since / 0.35 : 0;
        g.strokeStyle = t.secret ? 'rgba(180,166,212,.7)' : 'rgba(34,240,255,.85)';
        g.lineWidth = 2;
        g.beginPath(); g.arc(x, cy, 6 + fl * 5, 0, Math.PI * 2); g.stroke();
        if (t.hold > 0) { g.beginPath(); g.moveTo(x + 6, cy); g.lineTo(this.px(t.beat + t.hold), cy); g.stroke(); }
      }
    }
  }
}
