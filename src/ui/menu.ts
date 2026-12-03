/**
 * Title + level select: a swipe / arrow-key carousel of level "flyers", plus
 * DAILY REMIX and ENDLESS cards (enabled once a launcher is registered, see
 * modes.ts), a Normal/Practice toggle and the main PLAY button.
 */
import type { Game, PlayMode } from '../app/game';
import { campaignShards, dailyToday, getProfile, isLevelUnlocked, levelProgress, secretRule, UNLOCK_PROGRESS } from '../app/progress';
import { hasBestGhost } from '../app/ghosts';
import { missionsFor } from '../app/missions';
import { getLevel } from '../levels/index';
import { canRemix } from '../gen/pool';
import { levelForXp } from '../app/cosmetics';
import { levelIds, levelInfo } from './levelinfo';
import { menuEntries, modeLauncher, onModesChanged, remixLauncher, type GenMode } from './modes';
import { $, esc, fmt, pct, pop, reducedMotion, setUiPref, uiPref } from './util';

type Card = { kind: 'level'; id: string } | { kind: GenMode };

const STAR = '<svg viewBox="0 0 10 10" aria-hidden="true"><path d="M5 .6l1.3 2.9 3.1.3-2.4 2.1.7 3.1L5 7.4 2.3 9l.7-3.1L.6 3.8l3.1-.3z"/></svg>';

/** Difficulty words for the 1-5 stars on a card. */
const DIFF_LABEL = ['EASY', 'NORMAL', 'HARD', 'HARDER', 'INSANE'] as const;
const LOCKED_LABEL = 'LOCKED · PRACTICE';
/** Cards built around the selected one; the rest are empty stubs until they come near (cheap with 12+ cards). */
const BUILD_RADIUS = 2;
const LOCK_SVG = '<svg class="play-lock" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 11V8a5 5 0 0 1 10 0v3"/><rect x="5" y="11" width="14" height="10" rx="1"/></svg>';

export class Menu {
  private game!: Game;
  private cards: Card[] = [];
  index = 0;
  mode: PlayMode = 'normal';
  private track = $('carTrack');
  private dragX: number | null = null;
  private dragDx = 0;
  private dragId = -1;

  bind(game: Game, onPlay: () => void): void {
    this.game = game;
    this.mode = uiPref<PlayMode>('mode', 'normal') === 'practice' ? 'practice' : 'normal';
    $('carPrev').addEventListener('click', (e) => { e.stopPropagation(); this.go(this.index - 1); });
    $('carNext').addEventListener('click', (e) => { e.stopPropagation(); this.go(this.index + 1); });
    $('modeNormal').addEventListener('click', (e) => { e.stopPropagation(); this.setMode('normal'); });
    $('modePractice').addEventListener('click', (e) => { e.stopPropagation(); this.setMode('practice'); });
    $('playBtn').addEventListener('click', (e) => { e.stopPropagation(); onPlay(); });
    $('practiceBtn').addEventListener('click', (e) => { e.stopPropagation(); this.setMode('practice'); onPlay(); });
    // swipe (pointer events; touch-action: pan-y on the track keeps vertical scroll)
    const t = this.track;
    t.addEventListener('pointerdown', (e) => {
      this.dragX = e.clientX;
      this.dragDx = 0;
      this.dragId = e.pointerId;
    });
    t.addEventListener('pointermove', (e) => {
      if (this.dragX === null || e.pointerId !== this.dragId) return;
      this.dragDx = e.clientX - this.dragX;
      if (Math.abs(this.dragDx) > 6) this.place(this.dragDx);
    });
    const end = (e: PointerEvent) => {
      if (this.dragX === null || e.pointerId !== this.dragId) return;
      const dx = this.dragDx;
      this.dragX = null;
      const w = this.cardWidth();
      if (Math.abs(dx) > Math.min(60, w * 0.18)) this.go(this.index + (dx < 0 ? 1 : -1));
      else this.place(0);
    };
    t.addEventListener('pointerup', end);
    t.addEventListener('pointercancel', end);
    t.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest<HTMLElement>('.card');
      if (!btn) return;
      e.stopPropagation();
      if (Math.abs(this.dragDx) > 6) return;
      const watch = (e.target as HTMLElement).closest<HTMLElement>('.watch-chip');
      if (watch && Number(btn.dataset.i) === this.index) {
        game.playSfx({ name: 'ui', gain: 0.5 });
        void game.watchReplay(watch.dataset.watch!);
        return;
      }
      const chip = (e.target as HTMLElement).closest<HTMLElement>('.remix-chip');
      const rl = remixLauncher();
      if (chip && rl && Number(btn.dataset.i) === this.index) {
        game.playSfx({ name: 'ui', gain: 0.5 });
        void rl(game, chip.dataset.remix!, this.mode);
        return;
      }
      const i = Number(btn.dataset.i);
      if (i !== this.index) { this.go(i); return; }
      // a locked level never starts from a card tap: point at the button, which says PRACTICE
      const c = this.cards[i];
      if (c?.kind === 'level' && this.isSecret(c) && !isLevelUnlocked(levelIds(), c.id, game.progress)) {
        game.playSfx({ name: 'off', gain: 0.3 });
        pop(btn, [{ transform: 'translateX(-6px)' }, { transform: 'translateX(6px)' }, { transform: 'translateX(0)' }], 220, 'linear');
        return;
      }
      if (c?.kind === 'level' && this.mode === 'normal' && !isLevelUnlocked(levelIds(), c.id, game.progress)) {
        game.playSfx({ name: 'ui', gain: 0.4 });
        pop($('playBtn'), [{ transform: 'scale(1.08)', filter: 'brightness(1.6)' }, { transform: 'scale(1)', filter: 'none' }], 320);
        $<HTMLButtonElement>('playBtn').focus({ preventScroll: true });
        return;
      }
      onPlay();
    });
    window.addEventListener('resize', () => this.place(0));
    // dots jump straight to a card (with 12+ cards, swiping one by one is slow)
    $('carDots').addEventListener('click', (e) => {
      const d = (e.target as HTMLElement).closest<HTMLElement>('i[data-i]');
      if (!d) return;
      e.stopPropagation();
      this.go(Number(d.dataset.i));
    });
    onModesChanged(() => { this.render(); this.renderEntries(); });
    this.renderEntries();
  }

  /** Buttons registered with registerMenuEntry() (e.g. EDITOR), placed at the editor-entry slot. */
  private renderEntries(): void {
    const slot = document.getElementById('menuEntrySlot');
    if (!slot) return;
    const nav = slot.parentElement!;
    nav.querySelectorAll('.nav-btn[data-entry]').forEach((el) => el.remove());
    for (const e of menuEntries()) {
      const b = document.createElement('button');
      b.className = 'nav-btn';
      b.dataset.entry = e.id;
      b.id = `entry-${e.id}`;
      b.innerHTML = `${e.icon ?? '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20l4-1 11-11-3-3L5 16z M14 7l3 3"/></svg>'}${esc(e.label)}`;
      b.addEventListener('click', (ev) => { ev.stopPropagation(); this.game.playSfx({ name: 'ui', gain: 0.5 }); e.onClick(this.game); });
      nav.insertBefore(b, slot);
    }
  }

  get selectedCard(): Card {
    return this.cards[this.index] ?? { kind: 'level', id: levelIds()[0] };
  }

  /** Selected campaign level id (or null for a generated mode). */
  get selectedLevel(): string | null {
    const c = this.selectedCard;
    return c.kind === 'level' ? c.id : null;
  }

  render(selectedId?: string): void {
    const ids = levelIds();
    this.cards = [...ids.map((id) => ({ kind: 'level' as const, id })), { kind: 'daily' as const }, { kind: 'endless' as const }];
    if (selectedId) {
      const i = ids.indexOf(selectedId);
      if (i >= 0) this.index = i;
    } else {
      this.index = Math.min(this.cards.length - 1, Math.max(0, uiPref('card', 0)));
    }
    this.built = new Set();
    // only level cards are lazy (they scale with the roster); mode cards are few and always built
    const eager = (i: number) => Math.abs(i - this.index) <= BUILD_RADIUS || this.cards[i].kind !== 'level';
    this.track.innerHTML = this.cards.map((c, i) => (eager(i) ? this.cardHtml(c, i, true) : this.stubHtml(c, i))).join('');
    for (let i = 0; i < this.cards.length; i++) if (eager(i)) this.built.add(i);
    $('carDots').innerHTML = this.cards.map((c, i) => `<i class="${c.kind !== 'level' ? 'gen' : this.isSecret(c) ? 'secret' : ''}" data-i="${i}"></i>`).join('');
    this.renderHeader();
    this.select(this.index, false);
  }

  private renderHeader(): void {
    const p = getProfile();
    const lv = levelForXp(p.xp);
    $('pcLevel').textContent = String(lv.level);
    $('pcBar').style.transform = `scaleX(${(lv.into / lv.span).toFixed(3)})`;
    $('pcVolts').textContent = fmt(p.volts);
    $('playerChip').setAttribute('aria-label', `Player level ${lv.level}, ${fmt(lv.into)} of ${fmt(lv.span)} XP, ${fmt(p.volts)} volts. Open stats.`);
  }

  private built = new Set<number>();

  private isSecret(c: Card): boolean {
    return c.kind === 'level' && !!secretRule(c.id);
  }

  /** A placeholder with the card's footprint (built when it comes within BUILD_RADIUS). */
  private stubHtml(c: Card, i: number): string {
    const acc = c.kind === 'level' && !this.isSecret(c) ? levelInfo(c.id).accent : '';
    return `<button class="card stub${c.kind !== 'level' ? ' gen' : ''}" data-i="${i}" role="option" aria-label="Card ${i + 1}"${acc ? ` style="--acc:${esc(acc)}"` : ''}></button>`;
  }

  /** Build the cards near the selection (and keep the rest as stubs). */
  private ensureBuilt(): void {
    for (let i = Math.max(0, this.index - BUILD_RADIUS); i <= Math.min(this.cards.length - 1, this.index + BUILD_RADIUS); i++) {
      if (this.built.has(i)) continue;
      const old = this.track.children[i];
      if (!old) continue;
      const tpl = document.createElement('template');
      tpl.innerHTML = this.cardHtml(this.cards[i], i, true).trim();
      old.replaceWith(tpl.content.firstElementChild!);
      this.built.add(i);
    }
  }

  private cardHtml(c: Card, i: number, _full = true): string {
    const g = this.game;
    if (c.kind === 'level' && this.isSecret(c) && !isLevelUnlocked(levelIds(), c.id, g.progress)) return this.secretHtml(c.id, i);
    if (c.kind !== 'level') {
      const l = modeLauncher(c.kind);
      const daily = c.kind === 'daily';
      const d = dailyToday();
      const end = getProfile().endless;
      const sub = l?.subtitle?.() ?? (daily ? `A new remix every day · ${d.key}` : 'Generated forever from the beat');
      const stat = daily
        ? `<div class="stat"><b>${d.streak}</b><small>DAY STREAK</small></div><div class="stat"><b>${d.best ? pct(d.best.progress) : '—'}</b><small>TODAY BEST</small></div>`
        : `<div class="stat"><b>${end.bestScore ? fmt(end.bestScore) : '—'}</b><small>BEST SCORE</small></div>`;
      return `<button class="card gen ${c.kind}${l ? '' : ' soon'}" data-i="${i}" role="option" aria-label="${daily ? 'Daily Remix' : 'Endless'}${l ? '' : ', coming soon'}" ${l ? '' : 'aria-disabled="true"'}>
        <span class="card-num">${daily ? 'DAY' : '∞'}</span>
        <span class="card-top"><span class="tag-pill">${daily ? 'DAILY' : 'ENDLESS'}</span>${l ? '' : '<span class="soon-pill">SOON</span>'}</span>
        <span class="card-name">${daily ? 'DAILY REMIX' : 'ENDLESS'}</span>
        <span class="card-tag">${esc(sub)}</span>
        <span class="card-stats">${stat}</span>
      </button>`;
    }
    const info = levelInfo(c.id);
    const p = levelProgress(g.progress, c.id);
    const unlocked = isLevelUnlocked(levelIds(), c.id, g.progress);
    const prevName = info.index > 0 ? levelInfo(levelIds()[info.index - 1]).name : '';
    const stars = Array.from({ length: 5 }, (_, k) => `<i class="${k < info.stars ? 'on' : ''}">${STAR}</i>`).join('');
    const shards = [0, 1, 2].map((k) => `<i class="${p.shards & (1 << k) ? 'got' : ''}"></i>`).join('');
    const rank = p.bestRank ? `<span class="rank-badge" data-rank="${p.bestRank}">${p.bestRank}</span>` : '';
    const best = p.clears ? 1 : p.bestProgress;
    const secret = this.isSecret(c);
    const mask = getProfile().missions[c.id] ?? 0;
    let ms: ReturnType<typeof missionsFor> = [];
    try { ms = missionsFor(c.id, getLevel(c.id)); } catch { ms = []; }
    const todo = ms.find((m) => !(mask & (1 << m.index)));
    const missionLine = ms.length && unlocked && (p.attempts > 0 || p.clears > 0)
      ? `<span class="card-missions" aria-label="Missions ${ms.filter((m) => mask & (1 << m.index)).length} of ${ms.length}"><span class="mpips">${ms.map((m) => `<i class="${mask & (1 << m.index) ? 'done' : ''}"></i>`).join('')}</span><span class="mtext">${todo ? esc(todo.label) : 'All missions done'}</span></span>`
      : '';
    const ghost = unlocked && hasBestGhost(c.id);
    const map = info.sections.length
      ? `<span class="card-map" aria-hidden="true">${info.sections.map((s) => `<i class="sm-${s.kind}" style="flex-grow:${(s.to - s.from).toFixed(4)};--e:${(0.25 + 0.75 * s.energy).toFixed(2)}"></i>`).join('')}${best > 0.005 ? `<b style="left:${(best * 100).toFixed(1)}%"></b>` : ''}</span>`
      : '';
    return `<button class="card${unlocked ? '' : ' locked'}${p.clears ? ' cleared' : ''}" data-i="${i}" role="option" style="--acc:${esc(info.accent)}"
      aria-label="${esc(info.name)}, difficulty ${DIFF_LABEL[Math.max(1, Math.min(5, info.stars)) - 1].toLowerCase()}, ${info.bpm} BPM${unlocked ? '' : ', locked'}">
      <span class="card-num">${String(info.index + 1).padStart(2, '0')}</span>
      <span class="card-top"><span class="stars-wrap"><span class="stars" aria-hidden="true">${stars}</span><span class="diff">${DIFF_LABEL[Math.max(1, Math.min(5, info.stars)) - 1]}</span></span><span class="bpm"><b>${info.bpm}</b> BPM</span>${unlocked ? '' : '<span class="lock" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M7 11V8a5 5 0 0 1 10 0v3"/><rect x="5" y="11" width="14" height="10" rx="1"/></svg></span>'}</span>
      <span class="card-name">${esc(info.name)}</span>
      ${map}
      ${missionLine || `<span class="card-tag">${unlocked ? esc(info.tagline) : `Reach ${Math.round(UNLOCK_PROGRESS * 100)}% on ${esc(prevName)} to unlock. Practice is open.`}</span>`}
      <span class="card-stats">
        <span class="stat"><b>${p.clears ? '100%' : pct(p.bestProgress)}</b><small>BEST</small></span>
        <span class="stat"><b>${p.bestScore ? fmt(p.bestScore) : '—'}</b><small>SCORE</small></span>
        <span class="stat"><b class="shards">${shards}</b><small>SHARDS</small></span>
        <span class="stat"><b>${p.attempts}</b><small>TRIES</small></span>
      </span>
      ${rank}
      ${secret ? '<span class="secret-pill">SECRET</span>' : ''}
      <span class="chips">${p.clears > 0 && remixLauncher() && canRemix(c.id) ? `<span class="remix-chip" data-remix="${esc(c.id)}" title="Play a generated remix of this level">REMIX</span>` : ''}${ghost ? `<span class="watch-chip" data-watch="${esc(c.id)}" title="Watch your best run">▶ WATCH BEST</span>` : ''}</span>
    </button>`;
  }

  /** A locked secret level: no name, no map, just the shard counter that opens it. */
  private secretHtml(id: string, i: number): string {
    const need = secretRule(id)?.shards ?? 12;
    const have = Math.min(need, campaignShards(levelIds(), this.game.progress));
    const f = need ? have / need : 1;
    return `<button class="card secret locked" data-i="${i}" role="option" aria-label="Secret level, locked: ${have} of ${need} shards">
      <span class="card-num">?</span>
      <span class="card-top"><span class="tag-pill">SECRET</span><span class="bpm"><b>???</b> BPM</span></span>
      <span class="card-name glitch" aria-hidden="true">??????????</span>
      <span class="card-tag">Something plays after the last track. Collect shards to tune in.</span>
      <span class="secret-meter" aria-hidden="true"><span class="sm-track"><i style="transform:scaleX(${f.toFixed(3)})"></i></span><b>${have}<small> / ${need}</small></b></span>
      <span class="card-stats"><span class="stat"><b>${need - have}</b><small>SHARDS TO GO</small></span></span>
    </button>`;
  }

  private cardWidth(): number {
    const c = this.track.firstElementChild as HTMLElement | null;
    return c ? c.offsetWidth + 14 : 300;
  }

  private place(dx: number): void {
    const w = this.cardWidth();
    const view = this.track.parentElement!.clientWidth;
    const x = view / 2 - w / 2 + 7 - this.index * w + dx;
    this.track.style.transform = `translate3d(${x.toFixed(1)}px,0,0)`;
    this.track.classList.toggle('dragging', dx !== 0);
  }

  go(i: number): void {
    const n = this.cards.length;
    if (!n) return;
    const j = Math.max(0, Math.min(n - 1, i));
    if (j !== this.index) this.game.playSfx({ name: 'ui', gain: 0.4, pitch: j > this.index ? 2 : -2 });
    this.select(j, true);
  }

  private select(i: number, animate: boolean): void {
    this.index = i;
    setUiPref('card', i);
    this.ensureBuilt();
    this.track.classList.toggle('instant', !animate || reducedMotion());
    Array.from(this.track.children).forEach((el, k) => {
      el.classList.toggle('sel', k === i);
      el.setAttribute('aria-selected', String(k === i));
      (el as HTMLElement).tabIndex = k === i ? 0 : -1;
    });
    Array.from($('carDots').children).forEach((el, k) => el.classList.toggle('on', k === i));
    $('carPrev').toggleAttribute('disabled', i === 0);
    $('carNext').toggleAttribute('disabled', i === this.cards.length - 1);
    this.place(0);
    this.updateCta();
    // render the selected card's song in the background so PLAY starts instantly
    const c = this.cards[i];
    if (c) this.game.preload(c.kind === 'level' ? c.id : c.kind);
    // song preview of the focused card (not for a locked secret)
    const hidden = c?.kind === 'level' && this.isSecret(c) && !isLevelUnlocked(levelIds(), c.id, this.game.progress);
    this.game.previewSong(c && !hidden ? (c.kind === 'level' ? c.id : c.kind) : null);
    this.onSelect?.();
  }

  /** Called after the selection changes (the DOM UI refreshes the NEXT GOAL line). */
  onSelect: (() => void) | null = null;

  setMode(m: PlayMode): void {
    this.mode = m;
    setUiPref('mode', m);
    this.updateCta();
  }

  private updateCta(): void {
    const c = this.selectedCard;
    const play = $<HTMLButtonElement>('playBtn');
    $('modeNormal').setAttribute('aria-checked', String(this.mode === 'normal'));
    $('modePractice').setAttribute('aria-checked', String(this.mode === 'practice'));
    let label = this.mode === 'practice' ? 'PRACTICE' : 'PLAY';
    let disabled = false;
    if (c.kind === 'level' && this.isSecret(c) && !isLevelUnlocked(levelIds(), c.id, this.game.progress)) {
      label = 'LOCKED';
      disabled = true;
    } else if (c.kind === 'level') {
      if (this.mode === 'normal' && !isLevelUnlocked(levelIds(), c.id, this.game.progress)) label = LOCKED_LABEL;
    } else if (!modeLauncher(c.kind)) {
      label = 'COMING SOON';
      disabled = true;
    }
    // a locked level's button says what it does: it starts PRACTICE (with a lock glyph, one line)
    $('playLabel').innerHTML = label === LOCKED_LABEL ? `${LOCK_SVG}<span>PRACTICE</span>` : esc(label);
    play.setAttribute('aria-label', label === LOCKED_LABEL ? 'Locked level: start practice' : label);
    play.disabled = disabled;
    play.classList.toggle('alt', label !== 'PLAY');
  }

  /** The effective (id, mode) the PLAY button starts. */
  effective(): { card: Card; mode: PlayMode } {
    const c = this.selectedCard;
    let mode = this.mode;
    if (c.kind === 'level' && mode === 'normal' && !isLevelUnlocked(levelIds(), c.id, this.game.progress)) mode = 'practice';
    return { card: c, mode };
  }
}
