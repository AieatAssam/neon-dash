/** Small DOM helpers for the editor: escaping, modal sheets, toasts, thumbnails. */
import { kindDef } from './catalogue';
import { docEndBeat, type EditorDoc } from './doc';
import { SONGS } from '../songs/index';
import { SECTION_COLORS } from './timeline';
import './editor.css';

export const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', html = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (html) e.innerHTML = html;
  return e;
}

export interface ModalHandle { root: HTMLElement; body: HTMLElement; close(): void }

let modalHost: HTMLElement | null = null;
function host(): HTMLElement {
  if (!modalHost || !modalHost.isConnected) {
    modalHost = el('div', 'edm-host');
    document.body.appendChild(modalHost);
  }
  return modalHost;
}

/** A sheet (bottom sheet on phones, centred card on wide screens). Esc / backdrop / X close it. */
export function modal(title: string, o: { wide?: boolean; id?: string; onClose?: () => void; closeLabel?: string } = {}): ModalHandle {
  const root = el('div', 'edm');
  if (o.id) root.id = o.id;
  root.innerHTML = `<div class="edm-back"></div><section class="edm-card${o.wide ? ' wide' : ''}" role="dialog" aria-modal="true" aria-label="${esc(title)}">
    <header class="edm-head"><h2>${esc(title)}</h2><button class="ed-ico edm-x" aria-label="${esc(o.closeLabel ?? 'Close')}">${ICON.x}</button></header>
    <div class="edm-body"></div></section>`;
  host().appendChild(root);
  const body = root.querySelector('.edm-body') as HTMLElement;
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    root.remove();
    document.removeEventListener('keydown', onKey, true);
    o.onClose?.();
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && host().lastElementChild === root) { e.stopPropagation(); e.preventDefault(); close(); }
  };
  document.addEventListener('keydown', onKey, true);
  root.querySelector('.edm-back')!.addEventListener('click', close);
  root.querySelector('.edm-x')!.addEventListener('click', close);
  root.addEventListener('keydown', (e) => e.stopPropagation());
  root.addEventListener('pointerdown', (e) => e.stopPropagation());
  requestAnimationFrame(() => (root.querySelector('.edm-body button, .edm-body input, .edm-body select') as HTMLElement | null ?? root.querySelector('.edm-x') as HTMLElement).focus({ preventScroll: true }));
  return { root, body, close };
}

export function confirmBox(title: string, text: string, yes: string, danger = true): Promise<boolean> {
  return new Promise((res) => {
    let answered = false;
    const m = modal(title, { onClose: () => { if (!answered) res(false); } });
    m.body.innerHTML = `<p class="edm-p">${esc(text)}</p><div class="edm-row end"><button class="ed-btn ghost" data-no>Cancel</button><button class="ed-btn ${danger ? 'danger' : 'primary'}" data-yes>${esc(yes)}</button></div>`;
    m.body.querySelector('[data-no]')!.addEventListener('click', () => m.close());
    m.body.querySelector('[data-yes]')!.addEventListener('click', () => { answered = true; res(true); m.close(); });
  });
}

let toastTimer = 0;
export function toast(text: string, kind: 'ok' | 'warn' | 'err' = 'ok'): void {
  let t = document.getElementById('edToast');
  if (!t) {
    t = el('div', 'ed-toast');
    t.id = 'edToast';
    t.setAttribute('role', 'status');
    document.body.appendChild(t);
  }
  t.textContent = text;
  t.dataset.kind = kind;
  t.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => t!.classList.remove("on"), 2000);
}

/** Overview thumbnail: section bands, objects as coloured ticks by height. */
export function drawThumb(cv: HTMLCanvasElement, doc: EditorDoc): void {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const W = cv.clientWidth || 160, H = cv.clientHeight || 44;
  cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
  const g = cv.getContext('2d');
  if (!g) return;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  const song = SONGS[doc.songId];
  const end = Math.max(8, docEndBeat(doc));
  g.fillStyle = '#0c0420';
  g.fillRect(0, 0, W, H);
  if (song) {
    for (const s of song.sections) {
      const x0 = (s.startBar * 4 / end) * W, x1 = (s.endBar * 4 / end) * W;
      g.fillStyle = SECTION_COLORS[s.kind];
      g.globalAlpha = 0.18; g.fillRect(x0, 0, x1 - x0, H);
      g.globalAlpha = 0.9; g.fillRect(x0, 0, x1 - x0, 2);
    }
    g.globalAlpha = 1;
  }
  const floor = H - 6;
  g.fillStyle = '#22f0ff';
  g.fillRect(0, floor, W, 1);
  for (const o of doc.objects) {
    const d = kindDef(o.kind);
    const x = (o.beat / end) * W;
    if (d?.lane) { g.fillStyle = '#22f0ff'; g.fillRect(x, H - 3, 1.5, 3); continue; }
    g.fillStyle = d?.color ?? '#ffd23f';
    const y = floor - Math.min(1, (o.y + 0.5) / 12) * (H - 10);
    g.fillRect(x, y - 2, 2, 3);
  }
}

/** Stroke icons (24x24, stroked by CSS). */
export const ICON = {
  x: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>',
  back: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>',
  undo: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 7L4 12l5 5M4 12h11a5 5 0 010 10h-3"/></svg>',
  redo: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 7l5 5-5 5M20 12H9a5 5 0 000 10h3"/></svg>',
  play: '<svg viewBox="0 0 24 24" aria-hidden="true"><path class="fill" d="M7 5v14l12-7z"/></svg>',
  stop: '<svg viewBox="0 0 24 24" aria-hidden="true"><path class="fill" d="M7 7h10v10H7z"/></svg>',
  more: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h10"/></svg>',
  select: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3l12 10-6 1 3 6-3 1-3-6-3 4z"/></svg>',
  box: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 4h4M12 4h4M20 4v4M20 12v4M20 20h-4M12 20H8M4 20v-4M4 12V8"/></svg>',
  erase: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 16l9-9 6 6-6 6H8zM10 19h10"/></svg>',
  zoomIn: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M12 5v14"/></svg>',
  zoomOut: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14"/></svg>',
  check: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12l5 5 9-10"/></svg>',
  metro: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 21L11 3h2l3 18zM12 15l6-8"/></svg>',
  test: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 19c3-1 4-8 7-8s4 7 7 8M12 11V4"/><circle cx="12" cy="4" r="1.5"/></svg>',
};
