/**
 * The level editor screen: top bar, beat-grid timeline, palette dock,
 * object sheet, live checks, playback, playtests, library and sharing.
 * Opened from the menu (EDITOR entry) and returns to it.
 */
import type { Game } from '../app/game';
import { registerCustomLevel } from '../app/levels';
import { THEMES } from '../render/palette';
import { PLAY_MODES } from '../sim/level';
import { SONGS } from '../songs/index';
import { catalogue, GROUPS, kindDef, type Group, type KindDef, type ParamSpec } from './catalogue';
import { AnalysisClient } from './client';
import { decodeDoc, docFromJson, docToJson, encodeDoc, LINK_WARN_BYTES, shareUrl } from './codec';
import { compileDoc, docLevelId } from './compile';
import { clampParam, cloneDoc, docEndBeat, editorSongIds, emptyDoc, LIMITS, normalizeDoc, objectSpan, quant, type DocObject, type EditorDoc } from './doc';
import { History } from './history';
import { confirmBox, drawThumb, el, esc, ICON, modal, toast } from './kit';
import { deleteLevel, duplicateLevel, listLevels, loadLevel, loadPrefs, newLevelId, renameLevel, saveLevel, savePrefs, type EditorPrefs } from './library';
import type { ProofReport, QuickReport } from './analysis';
import { campaignTemplates, songLabel, TEMPLATES } from './templates';
import { Timeline, type TimelineHost, type Tool } from './timeline';
import { fitTunnel, mirrored, rangeOf, shifted } from './tools';


const STATUS_DIES = (b: number) => `Dies at beat ${b.toFixed(1)}`;

export class Editor implements TimelineHost {
  readonly root: HTMLElement;
  private hist: History;
  private tl: Timeline;
  private client = new AnalysisClient();
  readonly sel = new Set<number>();
  tool: Tool = 'select';
  kind: string | null = null;
  snap = 4;
  playhead = 0;
  playing = false;
  deathBeat: number | null = null;
  coachBeat: number | null = null;
  private rep: QuickReport | null = null;
  private proofRep: ProofReport | null = null;
  private proving = false;
  private group: Group = 'hazards';
  private libId: string;
  private prefs: EditorPrefs;
  private clip: DocObject[] = [];
  private visible = false;
  private testing: { levelId: string; died: number | null } | null = null;
  private saveTimer = 0;
  private lastBeatInt = -1;
  private sideTab: 'object' | 'check' = 'object';
  private sideOpen = false;
  private dragging = false;
  private exitChip: HTMLButtonElement;
  private coachStep = -1;
  private raf = 0;
  private audioBusy = false;
  private pickHints = 0;

  constructor(private game: Game) {
    this.prefs = loadPrefs();
    this.snap = this.prefs.snap;
    const cur = this.prefs.current && loadLevel(this.prefs.current);
    this.libId = cur ? this.prefs.current : newLevelId();
    this.hist = new History(cur || TEMPLATES[0].make('first-spark'));
    this.root = el('div', 'ed');
    this.root.id = 'editor';
    this.root.hidden = true;
    this.root.setAttribute('role', 'application');
    this.root.setAttribute('aria-label', 'Level editor');
    this.root.innerHTML = this.template();
    document.body.appendChild(this.root);
    this.tl = new Timeline(this);
    this.q('.ed-stage').prepend(this.tl.canvas);
    if (this.prefs.zoom) this.tl.ppb = this.prefs.zoom;
    this.exitChip = el('button', 'ed-exit', `${ICON.back}<span>EDITOR</span>`);
    this.exitChip.id = 'edExit';
    this.exitChip.hidden = true;
    this.exitChip.setAttribute('aria-label', 'Back to the editor');
    this.exitChip.addEventListener('click', (e) => { e.stopPropagation(); this.game.toMenu(); });
    this.exitChip.addEventListener('pointerdown', (e) => e.stopPropagation());
    document.body.appendChild(this.exitChip);
    this.bind();
    game.menuHooks.add(() => this.onGameMenu());
    new ResizeObserver(() => { this.tl.resize(); this.layoutClass(); }).observe(this.root);
    this.renderPalette();
  }

  // ------------------------------------------------------------------ host API (timeline)

  doc(): EditorDoc { return this.hist.doc; }
  report(): QuickReport | null { return this.rep; }
  proof(): ProofReport | null { return this.proofRep && this.proofRep.levelId === docLevelId(this.hist.doc) ? this.proofRep : null; }

  place(kind: string, beat: number, y: number): number | null {
    if (this.hist.doc.objects.length >= LIMITS.objects) { toast(`A level holds at most ${LIMITS.objects} objects.`, 'warn'); return null; }
    const def = kindDef(kind);
    if (!def) return null;
    let id = 0;
    const p: DocObject['p'] = {};
    for (const s of def.params) p[s.key] = s.default;
    if (kind === 'shard') {
      const used = new Set(this.hist.doc.objects.filter((o) => o.kind === 'shard').map((o) => o.p.index));
      const free = [0, 1, 2].find((i) => !used.has(i));
      if (free === undefined) { toast('All three shards are placed. Move one instead.', 'warn'); return null; }
      p.index = free;
    }
    if ((kind === 'spike' || kind === 'pad') && y > 0) {
      // on a ceiling: hang down
      const ceil = this.rep?.ceilings.find(([a, b]) => beat >= a && beat < b);
      if (ceil && Math.abs(ceil[2] - y) < 0.6) { p.dir = 'down'; y = ceil[2]; }
    }
    this.hist.apply(`Place ${def.label.toLowerCase()}`, (d) => {
      id = d.nextId++;
      d.objects.push({ id, kind, beat: quant(beat), y: quant(def.y ? y : 0), p });
      d.objects.sort((a, b) => a.beat - b.beat || a.id - b.id);
    }, 'place-drag');
    this.sel.clear();
    this.sel.add(id);
    this.dragging = true;
    this.changed();
    this.coachEvent('placed', { kind, beat });
    return id;
  }

  select(ids: number[], add: boolean): void {
    if (!add) this.sel.clear();
    for (const i of ids) this.sel.add(i);
    this.selectionChanged();
  }

  moveSelection(dBeat: number, dY: number): void {
    if (!this.sel.size) return;
    const end = docEndBeat(this.hist.doc) + 8;
    this.hist.apply('Move', (d) => {
      for (const o of d.objects) {
        if (!this.sel.has(o.id)) continue;
        const def = kindDef(o.kind);
        o.beat = quant(Math.max(0, Math.min(end, o.beat + dBeat)));
        if (def?.y) o.y = quant(Math.max(def.y.min, Math.min(def.y.max, o.y + dY)));
      }
      d.objects.sort((a, b) => a.beat - b.beat || a.id - b.id);
    }, this.dragging ? 'place-drag' : 'move');
    this.dragging = true;
    this.changed();
  }

  endDrag(): void {
    this.dragging = false;
    this.hist.seal();
  }

  erase(id: number): void {
    this.hist.apply('Erase', (d) => { d.objects = d.objects.filter((o) => o.id !== id); });
    this.sel.delete(id);
    this.hist.seal();
    this.changed();
  }

  setPlayhead(beat: number, scrub: boolean): void {
    this.playhead = Math.max(0, Math.min(docEndBeat(this.hist.doc) + 2, beat));
    this.tl.flash();
    this.tl.dirty = true;
    if (scrub && this.playing) void this.startPlay();
    this.updatePlayheadLabel();
  }

  laneTap(beat: number): void {
    const existing = this.hist.doc.objects.find((o) => o.kind === 'tap' && Math.abs(o.beat - beat) < 1e-6);
    if (existing) { this.select([existing.id], false); return; }
    this.place('tap', beat, 0);
    this.endDrag();
  }

  openParams(id: number): void {
    this.select([id], false);
    this.openSide('object');
  }

  // ------------------------------------------------------------------ open / close

  open(doc?: EditorDoc, o: { libId?: string } = {}): void {
    if (doc) this.load(doc, o.libId ?? newLevelId());
    this.visible = true;
    this.root.hidden = false;
    this.exitChip.hidden = true;
    this.setGameCanvas(false);
    this.tl.resize();
    this.layoutClass();
    this.changed(false);
    this.root.focus({ preventScroll: true });
    cancelAnimationFrame(this.raf);
    this.raf = requestAnimationFrame(this.frame);
    if (!this.prefs.coached) setTimeout(() => this.startCoach(), 350);
  }

  close(): void {
    this.stopPlay();
    this.flushSave();
    this.visible = false;
    this.root.hidden = true;
    this.setGameCanvas(true);
    this.endCoach(false);
    cancelAnimationFrame(this.raf);
  }

  get isOpen(): boolean { return this.visible; }

  /** Client coordinates of a grid point, scrolled into view (layout tests use this to tap the canvas). */
  pointAt(beat: number, y: number): { x: number; y: number } {
    this.tl.reveal(beat, true);
    this.tl.draw();
    const r = this.tl.canvas.getBoundingClientRect();
    return { x: r.left + this.tl.px(beat), y: r.top + this.tl.py(y) };
  }

  /** A read-only snapshot for tests and debugging. */
  snapshot() {
    return { doc: cloneDoc(this.hist.doc), sel: [...this.sel], undo: this.hist.depth, report: this.rep, proof: this.proof(), playhead: this.playhead, testing: !!this.testing, open: this.visible, libId: this.libId };
  }

  private setGameCanvas(show: boolean): void {
    const c = document.getElementById('game');
    if (c) c.style.visibility = show ? '' : 'hidden';
  }

  load(doc: EditorDoc, libId: string): void {
    this.flushSave();
    this.hist.reset(normalizeDoc(doc));
    this.libId = libId;
    this.prefs.current = libId;
    savePrefs(this.prefs);
    this.sel.clear();
    this.proofRep = null;
    this.rep = null;
    this.deathBeat = null;
    this.playhead = 0;
    this.tl.scroll = -1;
    this.changed();
  }

  // ------------------------------------------------------------------ change pipeline

  private changed(save = true): void {
    for (const id of [...this.sel]) if (!this.hist.doc.objects.some((o) => o.id === id)) this.sel.delete(id);
    this.tl.dirty = true;
    this.client.quick(this.hist.doc, (r, err) => {
      if (!r) { this.setStatus('err', err ?? 'Check failed'); return; }
      this.rep = r;
      this.tl.dirty = true;
      this.renderStatus();
      if (this.sideTab === 'check') this.renderCheck();
    });
    this.renderTop();
    this.renderSelBar();
    if (this.sideTab === 'object' && !this.dragging) this.renderInspector();
    if (this.sideTab === 'check') this.renderCheck();
    if (save) {
      clearTimeout(this.saveTimer);
      this.saveTimer = window.setTimeout(() => this.flushSave(), 500);
    }
  }

  private flushSave(): void {
    clearTimeout(this.saveTimer);
    const p = this.proof();
    saveLevel(this.libId, this.hist.doc, p ? { verifiedId: p.verified ? p.levelId : '', stars: p.stars } : {});
    this.prefs.current = this.libId;
    this.prefs.zoom = this.tl.ppb;
    savePrefs(this.prefs);
  }

  private selectionChanged(): void {
    this.tl.dirty = true;
    this.renderSelBar();
    if (this.sel.size && this.sideTab !== 'object' && this.wide) this.sideTab = 'object';
    this.renderSide();
  }

  private get wide(): boolean { return this.root.classList.contains('wide'); }

  private layoutClass(): void {
    const r = this.root.getBoundingClientRect();
    this.root.classList.toggle('wide', r.width >= 1000);
    this.root.classList.toggle('short', r.height < 560);
    this.root.classList.toggle('narrow', r.width < 560);
  }

  // ------------------------------------------------------------------ frame

  private frame = () => {
    if (!this.visible && !this.testing) return;
    this.raf = requestAnimationFrame(this.frame);
    if (this.testing) {
      const st = this.game.run?.state;
      if (st && st.status === 'dead' && this.game.level.id === this.testing.levelId) this.testing.died = st.beat;
      return;
    }
    if (this.playing) {
      const song = SONGS[this.hist.doc.songId];
      const t = this.game.audio.songTime();
      const beat = ((t - song.offsetSec) * song.bpm) / 60;
      this.playhead = Math.max(0, beat);
      const bi = Math.floor(beat + 1e-6);
      if (bi !== this.lastBeatInt && beat >= 0) {
        this.lastBeatInt = bi;
        if (this.prefs.metronome) this.game.playSfx({ name: 'countdown', gain: bi % 4 === 0 ? 0.42 : 0.2, pitch: bi % 4 === 0 ? 7 : 0 });
        this.updatePlayheadLabel();
      }
      const vis = this.tl.visibleBeats;
      if (this.playhead > this.tl.scroll + vis * 0.6 || this.playhead < this.tl.scroll) { this.tl.scroll = this.playhead - vis * 0.3; this.tl.clampScroll(); }
      if (this.playhead > docEndBeat(this.hist.doc) + 2) this.stopPlay();
      this.tl.dirty = true;
    }
    if (this.tl.dirty) this.tl.draw();
  };

  // ------------------------------------------------------------------ playback

  async togglePlay(): Promise<void> {
    if (this.playing) this.stopPlay();
    else await this.startPlay();
  }

  private async startPlay(): Promise<void> {
    const song = SONGS[this.hist.doc.songId];
    if (!song || this.audioBusy) return;
    const btn = this.q<HTMLButtonElement>('[data-act=play]');
    await this.game.audio.unlock();
    if (!this.game.audio.isPrepared(song.id) || this.game.audio.clockSource !== 'audio') {
      this.audioBusy = true;
      btn.classList.add('busy');
      btn.setAttribute('aria-label', 'Preparing the song');
      try { await this.game.audio.prepare(song); } catch { /* silent clock stands in */ }
      this.audioBusy = false;
      btn.classList.remove('busy');
    }
    const lead = 60 / song.bpm; // one beat of count-in
    const from = song.offsetSec + (this.playhead * 60) / song.bpm - lead;
    this.game.audio.setLayer('hype', 0, 0.01);
    this.game.audio.setLayer('overdrive', 0, 0.01);
    void this.game.audio.play(song, from);
    this.playing = true;
    this.lastBeatInt = Math.floor(this.playhead) - 1;
    btn.innerHTML = ICON.stop;
    btn.setAttribute('aria-label', 'Stop');
    btn.classList.add('on');
    this.coachEvent('played');
  }

  stopPlay(): void {
    if (!this.playing) return;
    this.playing = false;
    this.game.audio.stop(0.05);
    const btn = this.q<HTMLButtonElement>('[data-act=play]');
    btn.innerHTML = ICON.play;
    btn.setAttribute('aria-label', 'Listen from the playhead');
    btn.classList.remove('on');
    this.playhead = Math.max(0, Math.round(this.playhead * this.snap) / this.snap);
    this.tl.dirty = true;
    this.updatePlayheadLabel();
  }

  // ------------------------------------------------------------------ playtest

  /** Play the level in the game: practice from the playhead, or a full normal run. */
  async playtest(full: boolean): Promise<void> {
    this.stopPlay();
    this.flushSave();
    const doc = this.hist.doc;
    const from = full ? 0 : Math.max(0, Math.floor(this.playhead));
    let level;
    try {
      level = compileDoc(doc, from > 1 ? { checkpointAt: from } : {}).level;
    } catch (e) {
      toast(`Cannot build the level: ${e instanceof Error ? e.message : e}`, 'err');
      return;
    }
    registerCustomLevel(level);
    if (doc.themeId && THEMES[doc.themeId]) THEMES[level.id] = THEMES[doc.themeId];
    this.testing = { levelId: level.id, died: null };
    this.visible = false;
    this.root.hidden = true;
    this.setGameCanvas(true);
    this.exitChip.hidden = false;
    this.endCoach(false);
    cancelAnimationFrame(this.raf);
    this.raf = requestAnimationFrame(this.frame);
    if (full || from <= 1) await this.game.start(level.id, full ? 'normal' : 'practice');
    else await this.game.startAt(level.id, from);
  }

  /** The game went back to its menu: come back if a playtest was running. */
  private onGameMenu(): void {
    if (!this.testing) return;
    const died = this.testing.died;
    this.testing = null;
    this.exitChip.hidden = true;
    this.open();
    if (died !== null) {
      this.deathBeat = died;
      this.setPlayhead(Math.max(0, Math.floor(died) - 1), false);
      this.tl.reveal(died, true);
    }
  }

  // ------------------------------------------------------------------ editing commands

  private selected(): DocObject[] { return this.hist.doc.objects.filter((o) => this.sel.has(o.id)); }

  undo(): void { if (this.hist.undo()) { this.changed(); toast(`Undid ${this.hist.redoLabel.toLowerCase()}`); } }
  redo(): void { if (this.hist.redo()) { this.changed(); toast(`Redid ${this.hist.undoLabel.toLowerCase()}`); } }

  deleteSel(): void {
    if (!this.sel.size) return;
    const n = this.sel.size;
    this.hist.apply(n > 1 ? `Delete ${n} objects` : 'Delete', (d) => { d.objects = d.objects.filter((o) => !this.sel.has(o.id)); });
    this.sel.clear();
    this.changed();
  }

  copySel(): void {
    const s = this.selected();
    if (!s.length) return;
    this.clip = s.map((o) => ({ ...o, p: { ...o.p } }));
    toast(`Copied ${s.length} object${s.length > 1 ? 's' : ''}`);
  }

  paste(): void {
    if (!this.clip.length) { toast('Nothing copied yet', 'warn'); return; }
    const { lo } = rangeOf(this.clip);
    this.insert(this.clip, this.playhead - lo, 'Paste');
  }

  duplicateSel(): void {
    const s = this.selected();
    if (!s.length) return;
    const { lo, hi } = rangeOf(s);
    const span = Math.max(1, Math.ceil((hi - lo) * this.snap) / this.snap);
    this.insert(s, span, 'Duplicate');
  }

  /** Repeat the selection right after itself, filling to the next bar line. */
  repeatSel(times = 1): void {
    const s = this.selected();
    if (!s.length) return;
    const { lo, hi } = rangeOf(s);
    const span = Math.max(1, Math.ceil(hi - lo + 1e-6));
    const all: DocObject[] = [];
    this.hist.apply(`Repeat ×${times}`, (d) => {
      for (let k = 1; k <= times; k++) all.push(...shifted(d, s, span * k));
      d.objects.push(...all.slice(0, Math.max(0, LIMITS.objects - d.objects.length)));
      d.objects.sort((a, b) => a.beat - b.beat || a.id - b.id);
    });
    this.select(all.map((o) => o.id), false);
    this.changed();
  }

  private insert(objs: DocObject[], shift: number, label: string): void {
    let ids: number[] = [];
    this.hist.apply(label, (d) => {
      const n = shifted(d, objs, shift).filter((o) => o.beat >= 0).slice(0, Math.max(0, LIMITS.objects - d.objects.length));
      ids = n.map((o) => o.id);
      d.objects.push(...n);
      d.objects.sort((a, b) => a.beat - b.beat || a.id - b.id);
    });
    this.select(ids, false);
    this.changed();
  }

  mirrorSel(): void {
    const s = this.selected();
    if (s.length < 1) return;
    const m = new Map(mirrored(s).map((o) => [o.id, o]));
    this.hist.apply('Mirror', (d) => {
      d.objects = d.objects.map((o) => m.get(o.id) ?? o);
      d.objects.sort((a, b) => a.beat - b.beat || a.id - b.id);
    });
    this.changed();
  }

  nudge(db: number, dy: number): void {
    if (!this.sel.size) { this.setPlayhead(this.playhead + db, false); this.tl.reveal(this.playhead); return; }
    this.moveSelection(db, dy);
    this.dragging = false;
    this.hist.seal();
  }

  /** Auto-ground: fit floor/ceiling blocks around the ghost path over the selection (or the 4 bars at the playhead). */
  fitTunnelHere(): void {
    if (!this.rep) return;
    const s = this.selected();
    const from = s.length ? rangeOf(s).lo : Math.floor(this.playhead);
    const to = s.length ? Math.max(rangeOf(s).hi, from + 2) : from + 16;
    const ceil = this.rep.ceilings.find(([a, b]) => from >= a - 1e-6 && from < b)?.[2] ?? 8;
    const path = this.rep.path;
    let ids: number[] = [];
    const ok = this.hist.apply('Fit tunnel', (d) => {
      const blocks = fitTunnel(d, path, from + 0.5, to, { gap: 4.2, ceil, every: 0.5 }).slice(0, Math.max(0, LIMITS.objects - d.objects.length));
      ids = blocks.map((b) => b.id);
      d.objects.push(...blocks);
      d.objects.sort((a, b) => a.beat - b.beat || a.id - b.id);
    });
    if (!ok || !ids.length) { toast('The path has no room for walls here. Try a flying section.', 'warn'); return; }
    this.select(ids, false);
    this.changed();
    toast(`Added ${ids.length} walls hugging the path`);
  }

  private setParam(key: string, value: unknown, spec: ParamSpec | null): void {
    const ids = [...this.sel];
    const kind = this.selected()[0]?.kind;
    this.hist.apply('Edit', (d) => {
      for (const o of d.objects) {
        if (!ids.includes(o.id) || o.kind !== kind) continue;
        if (key === '@beat') o.beat = quant(Math.max(0, Math.min(docEndBeat(d) + 8, Number(value) || 0)));
        else if (key === '@y') { const def = kindDef(o.kind); if (def?.y) o.y = quant(Math.max(def.y.min, Math.min(def.y.max, Number(value) || 0))); }
        else if (spec) o.p[key] = clampParam(spec, value);
      }
      d.objects.sort((a, b) => a.beat - b.beat || a.id - b.id);
    }, `param:${ids.join(',')}:${key}`);
    this.changed();
  }

  private patchDoc(label: string, fn: (d: EditorDoc) => void): void {
    if (this.hist.apply(label, fn)) this.changed();
  }

  // ------------------------------------------------------------------ proof

  async proveIt(): Promise<ProofReport | null> {
    if (this.proving) return null;
    this.proving = true;
    this.sideTab = 'check';
    this.renderCheck();
    const doc = cloneDoc(this.hist.doc);
    try {
      const p = await this.client.prove(doc);
      this.proofRep = p;
      this.flushSave();
      this.tl.dirty = true;
      return p;
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), 'err');
      return null;
    } finally {
      this.proving = false;
      this.renderCheck();
      this.renderStatus();
    }
  }

  // ------------------------------------------------------------------ DOM

  private q<T extends HTMLElement = HTMLElement>(sel: string): T {
    return this.root.querySelector(sel) as T;
  }

  private template(): string {
    return `
<header class="ed-top">
  <button class="ed-ico" data-act="back" aria-label="Back to the menu">${ICON.back}</button>
  <button class="ed-title" data-act="level" aria-label="Level settings"><b class="ed-name"></b><small class="ed-song"></small></button>
  <div class="ed-top-mid">
    <button class="ed-ico" data-act="undo" aria-label="Undo">${ICON.undo}</button>
    <button class="ed-ico" data-act="redo" aria-label="Redo">${ICON.redo}</button>
  </div>
  <button class="ed-ico ed-play" data-act="play" aria-label="Listen from the playhead">${ICON.play}</button>
  <button class="ed-btn primary ed-test" data-act="test" aria-label="Playtest from the playhead">${ICON.test}<span>TEST</span></button>
  <button class="ed-ico" data-act="more" aria-label="More: library, share, level settings">${ICON.more}</button>
</header>
<div class="ed-main">
  <div class="ed-stage">
    <div class="ed-hud">
      <button class="ed-status" data-act="check" aria-live="polite"><i></i><span>Checking…</span></button>
      <span class="ed-beat" aria-hidden="true"></span>
    </div>
    <div class="ed-tools" role="toolbar" aria-label="Tools">
      <button class="ed-ico" data-tool="select" aria-label="Select and move (V)">${ICON.select}</button>
      <button class="ed-ico" data-tool="box" aria-label="Box select (B)">${ICON.box}</button>
      <button class="ed-ico" data-tool="erase" aria-label="Erase (E)">${ICON.erase}</button>
      <button class="ed-snap" data-act="snap" aria-label="Grid snap">1/4</button>
      <button class="ed-ico" data-act="metro" aria-label="Metronome">${ICON.metro}</button>
    </div>
    <div class="ed-zoom">
      <button class="ed-ico" data-act="zoomout" aria-label="Zoom out">${ICON.zoomOut}</button>
      <button class="ed-ico" data-act="zoomin" aria-label="Zoom in">${ICON.zoomIn}</button>
    </div>
    <div class="ed-selbar" hidden>
      <span class="ed-selcount"></span>
      <button data-act="params">EDIT</button>
      <button data-act="dup">DUPLICATE</button>
      <button data-act="repeat">REPEAT</button>
      <button data-act="mirror">MIRROR</button>
      <button data-act="copy">COPY</button>
      <button data-act="fit">FIT WALLS</button>
      <button data-act="delete" class="danger">DELETE</button>
    </div>
  </div>
  <aside class="ed-side" aria-label="Object and checks">
    <div class="ed-side-tabs" role="tablist">
      <button role="tab" data-side="object">OBJECT</button>
      <button role="tab" data-side="check">CHECK</button>
      <button class="ed-ico ed-side-x" data-act="sidex" aria-label="Close panel">${ICON.x}</button>
    </div>
    <div class="ed-side-body"></div>
  </aside>
</div>
<footer class="ed-dock">
  <div class="ed-groups" role="tablist" aria-label="Object groups"></div>
  <div class="ed-items" role="toolbar" aria-label="Objects"></div>
</footer>`;
  }

  private bind(): void {
    const r = this.root;
    r.tabIndex = -1;
    r.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest('button');
      if (!b || !r.contains(b)) return;
      const act = b.dataset.act;
      if (b.dataset.tool) { this.setTool(b.dataset.tool as Tool); return; }
      if (b.dataset.side) { this.openSide(b.dataset.side as 'object' | 'check'); return; }
      if (b.dataset.group) { this.group = b.dataset.group as Group; this.renderPalette(); return; }
      if (b.dataset.kind) { this.pickKind(b.dataset.kind); return; }
      if (b.dataset.issue !== undefined) { this.jumpToIssue(Number(b.dataset.issue)); return; }
      switch (act) {
        case 'back': this.close(); break;
        case 'undo': this.undo(); break;
        case 'redo': this.redo(); break;
        case 'play': void this.togglePlay(); break;
        case 'test': void this.playtest(false); break;
        case 'more': this.moreMenu(); break;
        case 'level': this.levelSheet(); break;
        case 'check': this.openSide('check'); break;
        case 'snap': this.snap = this.snap === 4 ? 2 : this.snap === 2 ? 1 : 4; this.prefs.snap = this.snap; savePrefs(this.prefs); this.renderTop(); this.tl.dirty = true; break;
        case 'metro': this.prefs.metronome = !this.prefs.metronome; savePrefs(this.prefs); this.renderTop(); toast(this.prefs.metronome ? 'Metronome on' : 'Metronome off'); break;
        case 'zoomin': this.tl.zoomBy(1.35); break;
        case 'zoomout': this.tl.zoomBy(1 / 1.35); break;
        case 'params': this.openSide('object'); break;
        case 'dup': this.duplicateSel(); break;
        case 'repeat': this.repeatSel(1); break;
        case 'mirror': this.mirrorSel(); break;
        case 'copy': this.copySel(); break;
        case 'fit': this.fitTunnelHere(); break;
        case 'delete': this.deleteSel(); break;
        case 'sidex': this.closeSide(); break;
        case 'prove': void this.proveIt(); break;
        case 'applytaps': this.applySuggestedTaps(); break;
        case 'paste': this.paste(); break;
        default: break;
      }
    });
    // keys typed into the editor's own fields never reach the game's shortcuts
    r.addEventListener('keydown', (e) => e.stopPropagation());
    r.addEventListener('keyup', (e) => e.stopPropagation());
    window.addEventListener('keydown', (e) => this.onKey(e), true);
    window.addEventListener('resize', () => { this.tl.resize(); this.layoutClass(); });
  }

  private onKey(e: KeyboardEvent): void {
    if (!this.visible || document.querySelector('.edm')) return;
    const t = e.target as HTMLElement | null;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA')) return;
    const mod = e.ctrlKey || e.metaKey;
    const k = e.key;
    let used = true;
    const big = e.shiftKey ? 4 : 1;
    if (mod && (k === 'z' || k === 'Z')) { if (e.shiftKey) this.redo(); else this.undo(); }
    else if (mod && (k === 'y' || k === 'Y')) this.redo();
    else if (mod && (k === 'c' || k === 'C')) this.copySel();
    else if (mod && (k === 'v' || k === 'V')) this.paste();
    else if (mod && (k === 'd' || k === 'D')) this.duplicateSel();
    else if (mod && (k === 'a' || k === 'A')) this.select(this.hist.doc.objects.map((o) => o.id), false);
    else if (mod) used = false;
    else if (k === ' ') void this.togglePlay();
    else if (k === 'Delete' || k === 'Backspace') this.deleteSel();
    else if (k === 'ArrowLeft') this.nudge(-big / this.snap, 0);
    else if (k === 'ArrowRight') this.nudge(big / this.snap, 0);
    else if (k === 'ArrowUp') { if (this.sel.size) this.nudge(0, 0.5 * big); else used = false; }
    else if (k === 'ArrowDown') { if (this.sel.size) this.nudge(0, -0.5 * big); else used = false; }
    else if (k === 'Escape') { if (this.sideOpen && !this.wide) this.closeSide(); else if (this.kind) this.setTool('select'); else this.select([], false); }
    else if (k === 'm' || k === 'M') this.mirrorSel();
    else if (k === 't' || k === 'T') void this.playtest(e.shiftKey);
    else if (k === 'v' || k === 'V') this.setTool('select');
    else if (k === 'b' || k === 'B') this.setTool('box');
    else if (k === 'e' || k === 'E') this.setTool('erase');
    else if (k === '+' || k === '=') this.tl.zoomBy(1.25);
    else if (k === '-' || k === '_') this.tl.zoomBy(0.8);
    else if (k === 'Enter' && this.sel.size) this.openSide('object');
    else if (k === 'Home') { this.setPlayhead(0, false); this.tl.reveal(0, true); }
    else if (/^[1-9]$/.test(k)) {
      const items = catalogue().filter((d) => d.group === this.group);
      const d = items[Number(k) - 1];
      if (d) this.pickKind(d.kind); else used = false;
    } else used = false;
    if (used) { e.preventDefault(); e.stopPropagation(); }
    else if (!t || !this.root.contains(t)) e.stopPropagation(); // the menu behind must not react
  }

  private setTool(t: Tool): void {
    this.tool = t;
    if (t !== 'place') this.kind = null;
    this.renderPalette();
    this.renderTop();
  }

  private pickKind(kind: string): void {
    if (this.kind === kind) { this.setTool('select'); return; }
    this.kind = kind;
    this.tool = 'place';
    this.renderPalette();
    this.renderTop();
    const d = kindDef(kind);
    // a hint for the first picks only; the chip's highlight says the rest
    if (d && this.pickHints++ < 2 && this.coachStep < 0) toast(d.lane ? 'Tap the lane under the grid to add taps' : `Tap the grid to place: ${d.label.toLowerCase()}`);
    this.coachEvent('picked', { kind });
  }

  private renderTop(): void {
    const d = this.hist.doc;
    this.q('.ed-name').textContent = d.name;
    const s = SONGS[d.songId];
    this.q('.ed-song').textContent = s ? `${s.title} · ${s.bpm} BPM` : d.songId;
    this.q<HTMLButtonElement>('[data-act=undo]').disabled = !this.hist.canUndo;
    this.q<HTMLButtonElement>('[data-act=redo]').disabled = !this.hist.canRedo;
    this.q('[data-act=undo]').setAttribute('aria-label', this.hist.canUndo ? `Undo ${this.hist.undoLabel.toLowerCase()}` : 'Undo');
    for (const b of this.root.querySelectorAll<HTMLButtonElement>('[data-tool]')) b.classList.toggle('on', this.tool === b.dataset.tool);
    this.q('[data-act=snap]').textContent = this.snap === 1 ? '1' : `1/${this.snap}`;
    this.q('[data-act=metro]').classList.toggle('on', this.prefs.metronome);
    this.updatePlayheadLabel();
  }

  private updatePlayheadLabel(): void {
    const b = this.playhead;
    const bar = Math.floor(b / 4) + 1, beat = Math.floor(b % 4) + 1;
    const frac = b - Math.floor(b);
    this.q('.ed-beat').textContent = `BAR ${bar} · BEAT ${beat}${frac > 1e-6 ? `+${frac.toFixed(2).replace(/^0/, '')}` : ''}`;
  }

  private renderPalette(): void {
    const kinds = catalogue();
    const groups = GROUPS.filter((g) => kinds.some((k) => k.group === g.id));
    this.q('.ed-groups').innerHTML = groups.map((g) => `<button role="tab" data-group="${g.id}" aria-selected="${g.id === this.group}" class="${g.id === this.group ? 'on' : ''}">${esc(g.label)}</button>`).join('');
    const items = kinds.filter((k) => k.group === this.group);
    const box = this.q('.ed-items');
    box.innerHTML = items.map((d, i) => `<button class="ed-chip${this.kind === d.kind ? ' on' : ''}" data-kind="${d.kind}" aria-pressed="${this.kind === d.kind}" title="${esc(d.label)}${i < 9 ? ` (${i + 1})` : ''}"><canvas width="40" height="40" aria-hidden="true"></canvas><span>${esc(d.label)}</span></button>`).join('');
    box.querySelectorAll('canvas').forEach((cv, i) => this.drawIcon(cv as HTMLCanvasElement, items[i]));
  }

  private drawIcon(cv: HTMLCanvasElement, d: KindDef): void {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    cv.width = 40 * dpr; cv.height = 40 * dpr;
    const g = cv.getContext('2d');
    if (!g) return;
    g.setTransform(dpr, 0, 0, dpr, 20 * dpr, 20 * dpr);
    try { d.icon(g, 34); } catch { /* a broken icon must not break the palette */ }
  }

  private renderSelBar(): void {
    const bar = this.q('.ed-selbar');
    const n = this.sel.size;
    bar.hidden = n === 0;
    if (!n) return;
    const one = n === 1 ? this.selected()[0] : null;
    this.q('.ed-selcount').textContent = one ? (kindDef(one.kind)?.label ?? one.kind) : `${n} objects`;
  }

  // ------------------------------------------------------------------ side panel

  private openSide(tab: 'object' | 'check'): void {
    this.sideTab = tab;
    this.sideOpen = true;
    this.root.classList.add('side-open');
    this.renderSide();
    requestAnimationFrame(() => this.tl.resize());
  }

  private closeSide(): void {
    this.sideOpen = false;
    this.root.classList.remove('side-open');
    requestAnimationFrame(() => this.tl.resize());
  }

  private renderSide(): void {
    for (const b of this.root.querySelectorAll<HTMLButtonElement>('[data-side]')) {
      b.classList.toggle('on', b.dataset.side === this.sideTab);
      b.setAttribute('aria-selected', String(b.dataset.side === this.sideTab));
    }
    if (this.sideTab === 'object') this.renderInspector();
    else this.renderCheck();
  }

  private renderInspector(): void {
    if (this.sideTab !== 'object') return;
    const body = this.q('.ed-side-body');
    const s = this.selected();
    if (!s.length) {
      const kinds = catalogue();
      body.innerHTML = `<div class="ed-empty"><p>Pick an object in the dock, then tap the grid to place it. Tap an object to select it, drag to move.</p>
        <p class="dim">The dotted line is where the runner goes. Dots mark each beat.</p>
        <p class="dim">${kinds.length} object kinds · ${this.hist.doc.objects.length} placed</p>
        <button class="ed-btn small" data-act="paste">PASTE AT PLAYHEAD</button></div>`;
      return;
    }
    const o = s[0];
    const def = kindDef(o.kind);
    const same = s.every((x) => x.kind === o.kind);
    if (!def || !same) {
      body.innerHTML = `<div class="ed-empty"><p><b>${s.length} objects</b> selected${def ? '' : ` · unknown kind “${esc(o.kind)}” (kept, not played)`}.</p><p class="dim">Drag to move them together, or use the buttons on the grid.</p></div>`;
      return;
    }
    const rows: string[] = [];
    const numRow = (key: string, label: string, v: number, step: number, min: number, max: number, unit = '') =>
      `<label class="ed-field"><span>${esc(label)}</span><span class="ed-num"><button data-step="${key}" data-d="${-step}" aria-label="${esc(label)} down">−</button><input type="number" inputmode="decimal" data-key="${key}" value="${+v.toFixed(3)}" step="${step}" min="${min}" max="${max}"><button data-step="${key}" data-d="${step}" aria-label="${esc(label)} up">+</button></span><em>${esc(unit)}</em></label>`;
    rows.push(numRow('@beat', 'Beat', o.beat, 1 / this.snap, 0, docEndBeat(this.hist.doc) + 8, `bar ${Math.floor(o.beat / 4) + 1}`));
    if (def.y) rows.push(numRow('@y', 'Height', o.y, 0.5, def.y.min, def.y.max, 'tiles'));
    for (const p of def.params) {
      const v = o.p[p.key];
      if (p.type === 'bool') rows.push(`<label class="ed-field ed-toggle"><span>${esc(p.label)}</span><input type="checkbox" role="switch" data-key="${p.key}" ${v ? 'checked' : ''}><i aria-hidden="true"></i></label>`);
      else if (p.type === 'enum') {
        const opts = p.options!;
        if (opts.length <= 4) rows.push(`<div class="ed-field"><span>${esc(p.label)}</span><div class="ed-seg" role="radiogroup" aria-label="${esc(p.label)}">${opts.map((x) => `<button role="radio" aria-checked="${x === v}" class="${x === v ? 'on' : ''}" data-set="${p.key}" data-v="${esc(x)}">${esc(x.replace('text:', ''))}${p.unit === 'x' ? '×' : ''}</button>`).join('')}</div></div>`);
        else rows.push(`<label class="ed-field"><span>${esc(p.label)}</span><select data-key="${p.key}">${opts.map((x) => `<option value="${esc(x)}" ${x === v ? 'selected' : ''}>${esc(x.replace('text:', ''))}${p.unit === 'x' ? '×' : ''}</option>`).join('')}</select></label>`);
      } else rows.push(numRow(p.key, p.label, Number(v), p.step ?? (p.type === 'int' ? 1 : 0.25), p.min ?? -1e6, p.max ?? 1e6, p.unit ?? ''));
    }
    body.innerHTML = `<div class="ed-insp"><h3 style="--c:${def.color}">${esc(def.label)}${s.length > 1 ? ` <small>×${s.length}</small>` : ''}</h3><p class="dim">${esc(def.hint)}</p>${rows.join('')}
      <div class="ed-insp-acts"><button class="ed-btn small" data-act="dup">DUPLICATE</button><button class="ed-btn small danger" data-act="delete">DELETE</button></div></div>`;
    const spec = (key: string) => def.params.find((p) => p.key === key) ?? null;
    body.querySelectorAll<HTMLInputElement>('input[data-key]').forEach((inp) => {
      inp.addEventListener('change', () => {
        const key = inp.dataset.key!;
        this.setParam(key, inp.type === 'checkbox' ? inp.checked : Number(inp.value), spec(key));
        this.hist.seal();
        if (inp.type === 'checkbox') this.renderInspector();
      });
    });
    body.querySelectorAll<HTMLSelectElement>('select[data-key]').forEach((sl) => sl.addEventListener('change', () => { this.setParam(sl.dataset.key!, sl.value, spec(sl.dataset.key!)); this.hist.seal(); }));
    body.querySelectorAll<HTMLButtonElement>('[data-set]').forEach((b) => b.addEventListener('click', (e) => {
      e.stopPropagation();
      this.setParam(b.dataset.set!, b.dataset.v, spec(b.dataset.set!));
      this.hist.seal();
      this.renderInspector();
    }));
    body.querySelectorAll<HTMLButtonElement>('[data-step]').forEach((b) => b.addEventListener('click', (e) => {
      e.stopPropagation();
      const key = b.dataset.step!;
      const inp = body.querySelector<HTMLInputElement>(`input[data-key="${CSS.escape(key)}"]`)!;
      const next = Math.round((Number(inp.value) + Number(b.dataset.d)) * 1000) / 1000;
      this.setParam(key, next, spec(key));
      const cur = this.selected()[0];
      inp.value = String(key === '@beat' ? cur?.beat : key === '@y' ? cur?.y : cur?.p[key]);
    }));
  }

  private renderStatus(): void {
    const r = this.rep;
    if (!r) return;
    const p = this.proof();
    if (r.diedAt !== null) this.setStatus('err', STATUS_DIES(r.diedAt));
    else if (p?.verified) this.setStatus('ok', `Verified · ${'★'.repeat(p.stars)}`);
    else {
      const errs = r.issues.filter((i) => i.severity === 'error').length;
      const warns = r.issues.filter((i) => i.severity === 'warn').length;
      this.setStatus(errs ? 'err' : warns ? 'warn' : 'ok', errs ? `${errs} problem${errs > 1 ? 's' : ''}` : warns ? `Clears · ${warns} note${warns > 1 ? 's' : ''}` : 'Runner clears');
    }
  }

  private setStatus(kind: 'ok' | 'warn' | 'err', text: string): void {
    const s = this.q('.ed-status');
    s.dataset.state = kind;
    s.querySelector('span')!.textContent = text;
  }

  private renderCheck(): void {
    if (this.sideTab !== 'check') return;
    const body = this.q('.ed-side-body');
    const r = this.rep;
    const p = this.proof();
    const issues = r?.issues ?? [];
    const head = !r ? '<p class="dim">Checking…</p>'
      : r.diedAt !== null ? `<div class="ed-verdict err"><b>${esc(STATUS_DIES(r.diedAt))}</b><span>${esc(r.deathCause ?? '')} · the runner plays your taps exactly on the beat</span></div>`
        : `<div class="ed-verdict ok"><b>The runner clears it</b><span>${r.stats.presses} taps · ${r.stats.objects} objects · ${r.stats.shards}/3 shards</span></div>`;
    const proofHtml = this.proving ? '<div class="ed-proof busy"><b>Proving…</b><span>The solver plays every route and times every tap.</span></div>'
      : p ? `<div class="ed-proof ${p.verified ? 'ok' : 'err'}"><b>${p.verified ? 'VERIFIED' : 'NOT VERIFIED'}</b><span>${esc(p.verified ? `Difficulty ${'★'.repeat(p.stars)}${'☆'.repeat(5 - p.stars)} · tightest tap ±${p.minWindowMs} ms` : p.reason)}</span>
        ${p.windows.length ? `<div class="ed-windows" aria-label="Tap survival windows">${p.windows.map((w) => `<i class="${w.tight ? 'tight' : ''}" style="--e:${Math.min(1, -w.earlyMs / 250)};--l:${Math.min(1, w.lateMs / 250)}" title="beat ${w.beat}: ${w.earlyMs}/+${w.lateMs} ms"></i>`).join('')}</div>` : ''}
        ${p.windows.filter((w) => w.tight).slice(0, 6).map((w) => `<button class="ed-issue err" data-jump="${w.beat}">Tight tap at beat ${w.beat}: ${w.earlyMs} / +${w.lateMs} ms</button>`).join('')}
        ${p.suggestedTaps ? `<button class="ed-btn small" data-act="applytaps">USE THE SOLVER'S ${p.suggestedTaps.length} TAPS</button>` : ''}</div>`
        : '<p class="dim">PROVE IT runs the solver on every tap and measures how early and late each one can be. Only proven levels share as verified.</p>';
    body.innerHTML = `<div class="ed-check">${head}
      <button class="ed-btn primary prove" data-act="prove" ${this.proving ? 'disabled' : ''}>${ICON.check}<span>PROVE IT</span></button>
      ${proofHtml}
      <h4>${issues.length ? `${issues.length} note${issues.length > 1 ? 's' : ''}` : 'No notes'}</h4>
      <div class="ed-issues">${issues.map((it, i) => `<button class="ed-issue ${it.severity}" data-issue="${i}">${it.beat !== null ? `<b>${it.beat.toFixed(2).replace(/\.00$/, '')}</b>` : ''}${esc(it.text)}</button>`).join('')}</div></div>`;
    body.querySelectorAll<HTMLButtonElement>('[data-jump]').forEach((b) => b.addEventListener('click', (e) => {
      e.stopPropagation();
      const beat = Number(b.dataset.jump);
      this.setPlayhead(beat, false);
      this.tl.reveal(beat, true);
    }));
  }

  private jumpToIssue(i: number): void {
    const it = this.rep?.issues[i];
    if (!it) return;
    if (it.beat !== null) { this.setPlayhead(Math.max(0, it.beat), false); this.tl.reveal(it.beat, true); }
    if (it.objIds.length) { this.sel.clear(); for (const id of it.objIds) this.sel.add(id); this.tl.dirty = true; this.renderSelBar(); }
    if (!this.wide) this.closeSide();
  }

  private applySuggestedTaps(): void {
    const p = this.proof();
    if (!p?.suggestedTaps) return;
    const taps = p.suggestedTaps;
    this.patchDoc('Solver taps', (d) => {
      const have = new Set(d.objects.filter((o) => o.kind === 'tap').map((o) => Math.round(o.beat * 4)));
      // the solver's route replaces the hazards' automatic taps
      for (const o of d.objects) if (o.p.tap === true) o.p.tap = false;
      for (const o of d.objects) if (o.kind === 'ring' && o.p.cue === 'tap') o.p.cue = 'none';
      for (const t of taps) {
        if (have.has(Math.round(t.beat * 4))) continue;
        d.objects.push({ id: d.nextId++, kind: 'tap', beat: t.beat, y: 0, p: { hold: t.hold, optional: false, secret: false, hint: false, style: false } });
      }
      d.objects.sort((a, b) => a.beat - b.beat || a.id - b.id);
    });
    toast('Taps from the solver added. Check the path, then PROVE IT again.');
  }

  // ------------------------------------------------------------------ sheets

  private moreMenu(): void {
    const m = modal('Editor', { id: 'edMore' });
    m.body.innerHTML = `<div class="edm-grid">
      <button class="edm-tile" data-m="library"><b>Library</b><span>Your saved levels</span></button>
      <button class="edm-tile" data-m="new"><b>New level</b><span>Templates and campaign remixes</span></button>
      <button class="edm-tile" data-m="share"><b>Share</b><span>Link, file, verified badge</span></button>
      <button class="edm-tile" data-m="import"><b>Import</b><span>Paste a link or open a file</span></button>
      <button class="edm-tile" data-m="level"><b>Level settings</b><span>Name, song, theme, start mode</span></button>
      <button class="edm-tile" data-m="full"><b>Play full run</b><span>From the top, with results</span></button>
      <button class="edm-tile" data-m="coach"><b>Show me how</b><span>The one-minute tour</span></button>
      <button class="edm-tile" data-m="keys"><b>Shortcuts</b><span>Keyboard and touch</span></button>
    </div>`;
    m.body.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-m]');
      if (!b) return;
      m.close();
      switch (b.dataset.m) {
        case 'library': this.librarySheet(); break;
        case 'new': this.newSheet(); break;
        case 'share': void this.shareSheet(); break;
        case 'import': this.importSheet(); break;
        case 'level': this.levelSheet(); break;
        case 'full': void this.playtest(true); break;
        case 'coach': this.startCoach(); break;
        case 'keys': this.keysSheet(); break;
      }
    });
  }

  private keysSheet(): void {
    const m = modal('Shortcuts');
    const rows: Array<[string, string]> = [
      ['Tap the grid', 'Place the picked object (tap it again in the dock to stop)'], ['Drag', 'Move the selection; empty space pans'],
      ['Pinch / Ctrl + wheel', 'Zoom'], ['Hold on an object', 'Open its settings'], ['Top strip', 'Scrub the playhead'],
      ['Space', 'Listen from the playhead'], ['T / Shift+T', 'Playtest from the playhead / full run'], ['Ctrl+Z, Ctrl+Shift+Z', 'Undo, redo'],
      ['Ctrl+C, Ctrl+V, Ctrl+D', 'Copy, paste at the playhead, duplicate'], ['M', 'Mirror the selection in time'], ['Arrows', 'Nudge (Shift: a beat / 2 tiles)'],
      ['Delete', 'Delete the selection'], ['V, B, E', 'Select, box select, erase'], ['1-9', 'Pick from the open group'],
    ];
    m.body.innerHTML = `<dl class="edm-keys">${rows.map(([a, b]) => `<dt>${esc(a)}</dt><dd>${esc(b)}</dd>`).join('')}</dl>`;
  }

  private levelSheet(): void {
    const d = this.hist.doc;
    const m = modal('Level settings', { id: 'edLevel' });
    const songs = editorSongIds();
    const themes = Object.entries(THEMES).filter(([k]) => !k.startsWith('custom-'));
    const song = SONGS[d.songId];
    m.body.innerHTML = `<form class="edm-form" onsubmit="return false">
      <label>Name<input name="name" maxlength="${LIMITS.name}" value="${esc(d.name)}" autocomplete="off"></label>
      <label>Author <small>(shown on your links)</small><input name="author" maxlength="${LIMITS.author}" value="${esc(d.author)}" autocomplete="off" placeholder="Your name"></label>
      <label>Song<select name="song">${songs.map((id) => `<option value="${id}" ${id === d.songId ? 'selected' : ''}>${esc(songLabel(id))}</option>`).join('')}</select></label>
      <label>Look<select name="theme"><option value="">Song's own</option>${themes.map(([k, t]) => `<option value="${esc(k)}" ${k === d.themeId ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}</select></label>
      <label>Start mode<select name="mode">${PLAY_MODES.map((x) => `<option ${x === d.startMode ? 'selected' : ''}>${x}</option>`).join('')}</select></label>
      <label>Difficulty<select name="diff"><option value="0">Auto (from PROVE IT)</option>${[1, 2, 3, 4, 5].map((n) => `<option value="${n}" ${n === d.difficulty ? 'selected' : ''}>${'★'.repeat(n)}</option>`).join('')}</select></label>
      <label>Ends at bar<input name="end" type="number" min="3" max="${song ? song.lengthBars : 64}" value="${Math.round(docEndBeat(d) / 4)}"></label>
      <div class="edm-row end"><button class="ed-btn ghost" type="button" data-cancel>Cancel</button><button class="ed-btn primary" type="submit" data-ok>Save</button></div>
    </form>`;
    const f = m.body.querySelector('form')!;
    f.querySelector('[data-cancel]')!.addEventListener('click', () => m.close());
    f.querySelector('[data-ok]')!.addEventListener('click', () => {
      const v = (n: string) => (f.elements.namedItem(n) as HTMLInputElement).value;
      const songId = v('song');
      const s = SONGS[songId];
      const endBars = Math.max(3, Math.min(s.lengthBars, Math.round(Number(v('end')) || 0)));
      this.patchDoc('Level settings', (doc) => {
        doc.name = v('name');
        doc.author = v('author');
        doc.songId = songId;
        doc.themeId = v('theme');
        doc.startMode = v('mode') as EditorDoc['startMode'];
        doc.difficulty = Number(v('diff'));
        doc.endBeat = endBars * 4 === s.lengthBars * 4 - 4 ? 0 : endBars * 4;
        Object.assign(doc, normalizeDoc(doc));
      });
      if (songId !== d.songId) this.stopPlay();
      this.renderTop();
      m.close();
    });
  }

  private librarySheet(): void {
    const m = modal('Your levels', { wide: true, id: 'edLibrary' });
    const render = () => {
      const list = listLevels();
      m.body.innerHTML = `<div class="edm-row"><button class="ed-btn primary small" data-new>NEW LEVEL</button><span class="dim">${list.length} saved on this device</span></div>
        <ul class="edm-lib">${list.map((e) => `<li data-id="${esc(e.id)}" class="${e.id === this.libId ? 'cur' : ''}">
          <canvas aria-hidden="true"></canvas>
          <div class="lib-meta"><b>${esc(e.name)}</b><span>${esc(SONGS[e.songId]?.title ?? e.songId)} · ${e.objects} objects${e.verifiedId ? ' · <em class="ok">verified</em>' : ''}${e.stars ? ` · ${'★'.repeat(e.stars)}` : ''}</span><small>${new Date(e.updated).toLocaleString()}</small></div>
          <div class="lib-acts"><button class="ed-btn small primary" data-open>OPEN</button><button class="ed-btn small" data-dup>DUPLICATE</button><button class="ed-btn small" data-ren>RENAME</button><button class="ed-btn small danger" data-del>DELETE</button></div></li>`).join('')}</ul>`;
      m.body.querySelectorAll<HTMLLIElement>('li[data-id]').forEach((li) => {
        const d = loadLevel(li.dataset.id!);
        const cv = li.querySelector('canvas')!;
        if (d) requestAnimationFrame(() => drawThumb(cv, d));
      });
    };
    render();
    m.body.addEventListener('click', async (e) => {
      const t = e.target as HTMLElement;
      if (t.closest('[data-new]')) { m.close(); this.newSheet(); return; }
      const li = t.closest<HTMLLIElement>('li[data-id]');
      if (!li) return;
      const id = li.dataset.id!;
      if (t.closest('[data-open]')) {
        const d = loadLevel(id);
        if (d) { this.load(d, id); m.close(); toast(`Opened ${d.name}`); }
      } else if (t.closest('[data-dup]')) { duplicateLevel(id); render(); }
      else if (t.closest('[data-ren]')) {
        const cur = loadLevel(id);
        const name = window.prompt('Rename level', cur?.name ?? '');
        if (name !== null && name.trim()) { renameLevel(id, name); if (id === this.libId) this.patchDoc('Rename', (d) => { d.name = normalizeDoc({ ...d, name }).name; }); render(); }
      } else if (t.closest('[data-del]')) {
        const ok = await confirmBox('Delete level?', `“${loadLevel(id)?.name ?? id}” will be removed from this device. Shared links keep working.`, 'DELETE');
        if (!ok) return;
        deleteLevel(id);
        if (id === this.libId) this.load(TEMPLATES[0].make(this.hist.doc.songId), newLevelId());
        render();
      }
    });
  }

  private newSheet(): void {
    const m = modal('New level', { wide: true, id: 'edNew' });
    const songs = editorSongIds();
    const cur = this.hist.doc.songId;
    m.body.innerHTML = `<label class="edm-inline">Song <select data-song>${songs.map((id) => `<option value="${id}" ${id === cur ? 'selected' : ''}>${esc(songLabel(id))}</option>`).join('')}</select></label>
      <h3 class="edm-h">Start from</h3>
      <div class="edm-grid">${TEMPLATES.map((t) => `<button class="edm-tile" data-t="${t.id}"><b>${esc(t.name)}</b><span>${esc(t.blurb)}</span></button>`).join('')}</div>
      <h3 class="edm-h">Remix a campaign level</h3>
      <div class="edm-grid">${campaignTemplates().map((t) => `<button class="edm-tile" data-t="${esc(t.id)}"><b>${esc(t.name)}</b><span>${esc(t.blurb)}</span></button>`).join('')}</div>`;
    m.body.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-t]');
      if (!b) return;
      const song = (m.body.querySelector('[data-song]') as HTMLSelectElement).value;
      const t = [...TEMPLATES, ...campaignTemplates()].find((x) => x.id === b.dataset.t);
      if (!t) return;
      this.load(t.make(song), newLevelId());
      this.flushSave();
      m.close();
      toast(`New level: ${this.hist.doc.name}`);
    });
  }

  private async shareSheet(): Promise<void> {
    const doc = cloneDoc(this.hist.doc);
    const m = modal('Share', { id: 'edShare' });
    m.body.innerHTML = '<p class="dim">Packing…</p>';
    const render = async () => {
      const p = this.proof();
      const verified = !!p?.verified;
      const enc = await encodeDoc(doc, { verified });
      const url = shareUrl(enc.code);
      const big = url.length > LINK_WARN_BYTES;
      m.body.innerHTML = `<div class="ed-verdict ${verified ? 'ok' : 'warn'}"><b>${verified ? 'Verified on this device' : 'Not verified yet'}</b><span>${verified ? 'Anyone who opens the link re-checks it on their device.' : 'Unverified levels still play. PROVE IT to share with the badge.'}</span></div>
        ${verified ? '' : '<button class="ed-btn small" data-prove>PROVE IT NOW</button>'}
        <label class="edm-label">Link <small>${url.length.toLocaleString()} characters${enc.compressed ? ', compressed' : ''}</small><textarea readonly rows="3" data-link>${esc(url)}</textarea></label>
        ${big ? `<p class="edm-warn">Long link (over ${LINK_WARN_BYTES / 1024} kB): some chat apps cut it. Share the file instead.</p>` : ''}
        <div class="edm-row"><button class="ed-btn primary" data-copy>COPY LINK</button><button class="ed-btn" data-json>EXPORT .JSON</button><button class="ed-btn ghost" data-codecopy>COPY CODE</button></div>`;
      m.body.querySelector('[data-copy]')!.addEventListener('click', () => void copyText(url, 'Link copied'));
      m.body.querySelector('[data-codecopy]')!.addEventListener('click', () => void copyText(enc.code, 'Code copied'));
      m.body.querySelector('[data-json]')!.addEventListener('click', () => downloadText(`${slug(doc.name)}.neon-level.json`, docToJson(doc)));
      m.body.querySelector('[data-prove]')?.addEventListener('click', async () => {
        m.body.querySelector<HTMLButtonElement>('[data-prove]')!.disabled = true;
        m.body.querySelector<HTMLButtonElement>('[data-prove]')!.textContent = 'PROVING…';
        await this.proveIt();
        if (m.root.isConnected) await render();
      });
      (m.body.querySelector('[data-link]') as HTMLTextAreaElement).addEventListener('focus', (e) => (e.target as HTMLTextAreaElement).select());
    };
    await render();
  }

  importSheet(): void {
    const m = modal('Import a level', { id: 'edImport' });
    m.body.innerHTML = `<label class="edm-label">Paste a level link or code<textarea rows="3" data-code placeholder="https://…#lvl=…"></textarea></label>
      <div class="edm-row"><button class="ed-btn primary" data-load>OPEN</button><label class="ed-btn ghost file">OPEN .JSON FILE<input type="file" accept=".json,application/json" data-file hidden></label></div>
      <p class="edm-err" hidden></p>`;
    const err = m.body.querySelector('.edm-err') as HTMLElement;
    const fail = (e: unknown) => { err.hidden = false; err.textContent = e instanceof Error ? e.message : String(e); };
    m.body.querySelector('[data-load]')!.addEventListener('click', async () => {
      try {
        const { doc } = await decodeDoc((m.body.querySelector('[data-code]') as HTMLTextAreaElement).value);
        this.load(doc, newLevelId());
        this.flushSave();
        m.close();
        toast(`Imported ${doc.name}`);
      } catch (e) { fail(e); }
    });
    m.body.querySelector('[data-file]')!.addEventListener('change', async (e) => {
      const f = (e.target as HTMLInputElement).files?.[0];
      if (!f) return;
      try {
        if (f.size > 2_000_000) throw new Error('That file is too large to be a level.');
        const doc = docFromJson(await f.text());
        this.load(doc, newLevelId());
        this.flushSave();
        m.close();
        toast(`Imported ${doc.name}`);
      } catch (x) { fail(x); }
    });
  }

  // ------------------------------------------------------------------ first-use coach

  private coachEl: HTMLElement | null = null;

  startCoach(): void {
    if (this.hist.doc.objects.length > 40) this.load(TEMPLATES[0].make(this.hist.doc.songId), newLevelId());
    this.coachStep = 0;
    this.group = 'hazards';
    this.setTool('select');
    this.tl.reveal(10, true);
    this.renderCoach();
  }

  private endCoach(done: boolean): void {
    this.coachStep = -1;
    this.coachBeat = null;
    this.coachEl?.remove();
    this.coachEl = null;
    this.root.querySelectorAll('.coach-hl').forEach((e) => e.classList.remove('coach-hl'));
    if (done || !this.prefs.coached) { this.prefs.coached = true; savePrefs(this.prefs); }
    this.tl.dirty = true;
  }

  private coachEvent(ev: 'picked' | 'placed' | 'played', o: { kind?: string; beat?: number } = {}): void {
    if (this.coachStep < 0) return;
    if (this.coachStep === 0 && ev === 'picked' && o.kind === 'spike') this.coachStep = 1;
    else if (this.coachStep === 1 && ev === 'placed' && o.kind === 'spike') { this.coachStep = 2; this.setPlayhead(8, false); }
    else if (this.coachStep === 2 && ev === 'played') this.coachStep = 3;
    else return;
    this.renderCoach();
  }

  private renderCoach(): void {
    this.root.querySelectorAll('.coach-hl').forEach((e) => e.classList.remove('coach-hl'));
    const steps = [
      { text: 'Pick the spike from the dock.', target: '[data-kind=spike]' },
      { text: 'Tap the grid at the pulsing ring: bar 4, on the floor.', target: null },
      { text: 'Press play to hear it with the song.', target: '[data-act=play]' },
      { text: 'The dotted line is the runner’s path. It jumps your spike right on the beat. TEST plays it for real.', target: '[data-act=test]' },
    ];
    const s = steps[this.coachStep];
    if (!s) { this.endCoach(true); return; }
    this.coachBeat = this.coachStep === 1 ? 12 : null;
    if (this.coachStep === 1) this.tl.reveal(12, true);
    this.tl.dirty = true;
    if (!this.coachEl) {
      this.coachEl = el('div', 'ed-coach');
      this.coachEl.setAttribute('role', 'status');
      this.root.appendChild(this.coachEl);
    }
    this.coachEl.innerHTML = `<span class="step">${this.coachStep + 1}/4</span><p>${esc(s.text)}</p><button class="ed-btn small ${this.coachStep === 3 ? 'primary' : 'ghost'}" data-coach>${this.coachStep === 3 ? 'GOT IT' : 'SKIP'}</button>`;
    this.coachEl.querySelector('[data-coach]')!.addEventListener('click', (e) => { e.stopPropagation(); this.endCoach(true); });
    if (s.target) this.root.querySelector(s.target)?.classList.add('coach-hl');
  }
}

// ------------------------------------------------------------------ helpers

function slug(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'level';
}

export async function copyText(text: string, ok: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    toast(ok);
  } catch {
    const ta = el('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); toast(ok); } catch { toast('Copy failed: select the text and copy it', 'warn'); }
    ta.remove();
  }
}

export function downloadText(name: string, text: string): void {
  const a = el('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  a.download = name;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  toast(`Saved ${name}`);
}

let instance: Editor | null = null;
export function editorFor(game: Game): Editor {
  if (!instance) {
    instance = new Editor(game);
    (window as unknown as { __neonEditor?: Editor }).__neonEditor = instance;
  }
  return instance;
}

export function openEditor(game: Game, doc?: EditorDoc): Editor {
  const ed = editorFor(game);
  ed.open(doc);
  return ed;
}

export { emptyDoc, objectSpan };
