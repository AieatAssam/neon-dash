/**
 * One screen banner at a time (section name, OVERDRIVE, mode, speed, combo
 * milestones), shared by both renderers.
 *
 * - Banners that arrive together (within MERGE_SEC, e.g. a drop that is also
 *   a mode and speed portal) merge into one line: "DROP · ZIG · 1.3x SPEED",
 *   coloured by the most important part.
 * - A later banner of higher priority replaces the current one; one of equal
 *   or lower priority waits (one pending slot, newest wins) and shows when
 *   the current one ends, unless it is stale by then.
 */
export const BANNER_PRI = { combo: 0, style: 1, speed: 1, mode: 2, section: 3, overdrive: 3, boss: 3 } as const;
const MERGE_SEC = 0.35;
const STALE_SEC = 1.2;

export interface Banner<C> {
  text: string;
  /** Song time of the event that raised it (merging is by song time, not frame). */
  t: number;
  color: C;
  pri: number;
  age: number;
  life: number;
  /** Relative text size (the first part's). */
  size: number;
}

export class BannerQueue<C> {
  cur: Banner<C> | null = null;
  private pending: (Banner<C> & { wait: number }) | null = null;

  push(text: string, color: C, pri: number, life: number, size: number, t: number): void {
    const c = this.cur;
    if (c && c.age < MERGE_SEC && Math.abs(t - c.t) < MERGE_SEC) {
      if (!c.text.split(' · ').includes(text)) c.text = pri > c.pri ? `${text} · ${c.text}` : `${c.text} · ${text}`;
      if (pri > c.pri) { c.pri = pri; c.color = color; }
      c.life = Math.max(c.life, c.age + life);
      return;
    }
    const b = { text, t, color, pri, age: 0, life, size };
    if (c && pri <= c.pri && c.age < c.life * 0.6 && t - c.t < STALE_SEC) {
      this.pending = { ...b, wait: 0 };
      return;
    }
    this.cur = b;
  }

  /** Advance by dt seconds; returns the banner to draw (or null). */
  update(dt: number): Banner<C> | null {
    if (this.pending) {
      this.pending.wait += dt;
      if (this.pending.wait > STALE_SEC) this.pending = null;
    }
    const c = this.cur;
    if (c) {
      c.age += dt;
      if (c.age >= c.life) this.cur = null;
    }
    if (!this.cur && this.pending) {
      const { wait: _w, ...b } = this.pending;
      this.pending = null;
      this.cur = b;
    }
    return this.cur;
  }

  clear(): void {
    this.cur = null;
    this.pending = null;
  }
}

/**
 * Height of the top HUD in CSS px that a centred banner must clear: the
 * progress row everywhere, plus the score/combo column on narrow screens
 * (where a banner is as wide as the screen).
 */
export function hudTopPx(cssW: number): number {
  return cssW < 600 ? 128 : 62;
}

/**
 * Banner centre in CSS px from the top: just under the top HUD, or in the
 * lower band when the player is up there (gravity-flipped / ceiling
 * sections). `sizePx` is the text height.
 */
export function bannerY(playerFromTop: number, cssW: number, cssH: number, sizePx: number): number {
  if (playerFromTop < 0.36) return cssH * 0.7;
  return Math.max(cssH * 0.12, hudTopPx(cssW) + sizePx * 0.6);
}

/**
 * Banner opacity scale: when the lane ahead is a corridor whose ceiling sits
 * above the banner's bottom edge, the banner would cover hazards hanging
 * there, so it fades to a whisper.
 */
export function bannerFade(ceilFromTopPx: number | null, bannerBottomPx: number): number {
  return ceilFromTopPx !== null && ceilFromTopPx < bannerBottomPx ? 0.35 : 1;
}
