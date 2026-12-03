/** Small DOM helpers shared by the UI modules. */

export const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

export function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

export const fmt = (n: number) => Math.round(n).toLocaleString('en-US');
export const pct = (p: number) => `${Math.floor(Math.max(0, Math.min(1, p)) * 100)}%`;
export const easeOutCubic = (u: number) => 1 - Math.pow(1 - Math.max(0, Math.min(1, u)), 3);

/** True when UI animation should be minimal (setting or OS preference). */
let rmQuery: MediaQueryList | null | undefined;
export function reducedMotion(): boolean {
  if (document.documentElement.classList.contains('rm')) return true;
  // one MediaQueryList, created once (matchMedia() per call showed up in frame profiles)
  if (rmQuery === undefined) {
    try { rmQuery = matchMedia('(prefers-reduced-motion: reduce)'); } catch { rmQuery = null; }
  }
  return !!rmQuery?.matches;
}

/** Fire-and-forget Web Animation (transform/opacity only; no reflow needed to restart). */
export function pop(el: Element, frames: Keyframe[], ms: number, easing = 'cubic-bezier(.2,.9,.3,1.2)'): void {
  if (reducedMotion()) return;
  try {
    el.animate(frames, { duration: ms, easing });
  } catch { /* WAAPI unsupported */ }
}

export function formatTime(sec: number): string {
  const s = Math.floor(sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h ? `${h}h ${String(m).padStart(2, '0')}m` : `${m}m ${String(s % 60).padStart(2, '0')}s`;
}

/** Per-viewer UI conveniences (last selected level, mode); never critical. */
export function uiPref<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(`neon-dash:ui:${key}`);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}
export function setUiPref(key: string, v: unknown): void {
  try { localStorage.setItem(`neon-dash:ui:${key}`, JSON.stringify(v)); } catch { /* ignore */ }
}

export function focusables(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>('button, input, select, [tabindex="0"]')).filter(
    (el) => !el.hidden && !(el as HTMLButtonElement).disabled && el.offsetParent !== null && !el.closest('[hidden]'),
  );
}
