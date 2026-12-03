/** LOCKER: preview and equip skins, trails and the hue; locked items say how to earn them. */
import type { Game } from '../app/game';
import { COSMETICS, DEATH_FX, SFX_PACKS, SKINS, TITLES, TRAILS, buyBlocker, currentTitle, earnedTitles, isCosmeticUnlocked, type CosmeticItem } from '../app/cosmetics';
import { buyCosmetic, equipTitle } from '../app/meta';
import { equipCosmetics, getProfile, getSave } from '../app/progress';
import { levelIds, levelInfo } from './levelinfo';
import { drawPreview } from './preview';
import { $, esc, fmt, pop, reducedMotion } from './util';

export class Locker {
  private game!: Game;
  private raf = 0;
  private focusId = 'core';
  private onAchievements: (ids: string[]) => void = () => {};

  bind(game: Game, onAchievements: (ids: string[]) => void): void {
    this.game = game;
    this.onAchievements = onAchievements;
    const onTile = (e: Event) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('.tile');
      if (!b) return;
      e.stopPropagation();
      this.pick(b.dataset.id!);
    };
    for (const id of ['skinTiles', 'trailTiles', 'deathTiles', 'sfxTiles']) $(id).addEventListener('click', onTile);
    $('deathTiles').addEventListener('focusin', (e) => this.hover(e));
    $('sfxTiles').addEventListener('focusin', (e) => this.hover(e));
    $('titleTiles').addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('.tile');
      if (!b) return;
      e.stopPropagation();
      const id = b.dataset.title!;
      if (!earnedTitles(getSave(), levelIds()).some((t) => t.id === id)) { this.game.playSfx({ name: 'off', gain: 0.3 }); this.titleInfo(id); return; }
      this.game.playSfx({ name: 'ui', gain: 0.5, pitch: 5 });
      equipTitle(id);
      this.render();
      this.titleInfo(id);
    });
    $('skinTiles').addEventListener('focusin', (e) => this.hover(e));
    $('trailTiles').addEventListener('focusin', (e) => this.hover(e));
    const hue = $<HTMLInputElement>('hueRange');
    hue.addEventListener('input', () => {
      this.equip({ hue: Number(hue.value) });
    });
    $('hueLock').addEventListener('click', (e) => {
      e.stopPropagation();
      if (!this.unlocked('hue')) return;
      this.equip({ hue: getProfile().cosmetics.hue >= 0 ? -1 : Number(hue.value) || 300 });
    });
  }

  private hover(e: Event): void {
    const b = (e.target as HTMLElement).closest<HTMLElement>('.tile');
    if (b) { this.focusId = b.dataset.id!; this.info(); }
  }

  private unlocked(id: string): boolean {
    return isCosmeticUnlocked(getSave(), levelIds(), id);
  }

  private equip(patch: Parameters<typeof equipCosmetics>[0]): void {
    const earned = equipCosmetics(patch, levelIds());
    if (earned.length) this.onAchievements(earned);
    this.render();
  }

  /** A priced item tapped once shows its price; a second tap on the same item buys it. */
  private armed = '';

  private pick(id: string): void {
    const it = COSMETICS.find((c) => c.id === id);
    if (!it) return;
    const again = this.focusId === id;
    this.focusId = id;
    if (!this.unlocked(id)) {
      if (it.price && !buyBlocker(getSave(), it)) {
        if (again && this.armed === id) {
          const why = buyCosmetic(id);
          this.armed = '';
          if (!why) {
            this.game.playSfx({ name: 'collect', gain: 0.6 });
            this.game.haptic('shard');
            this.equip(this.patchFor(it));
            const tile = document.querySelector<HTMLElement>(`#locker .tile[data-id="${id}"]`);
            if (tile) pop(tile, [{ transform: 'scale(1.15)', filter: 'brightness(2)' }, { transform: 'scale(1)', filter: 'none' }], 400);
            return;
          }
        } else this.armed = id;
        this.game.playSfx({ name: 'ui', gain: 0.4 });
        this.info();
        return;
      }
      this.game.playSfx({ name: 'off', gain: 0.3 });
      this.info();
      return;
    }
    this.armed = '';
    this.game.playSfx({ name: 'ui', gain: 0.5, pitch: 5 });
    this.equip(this.patchFor(it));
  }

  private patchFor(it: CosmeticItem): Parameters<typeof equipCosmetics>[0] {
    if (it.kind === 'skin') return { skin: it.id };
    if (it.kind === 'trail') return { trail: it.id };
    if (it.kind === 'death') return { death: it.id };
    if (it.kind === 'sfx') { this.game.applyCosmeticAudio(it.id); return { sfx: it.id }; }
    return {};
  }

  open(): void {
    this.focusId = getProfile().cosmetics.skin;
    this.render();
    const start = performance.now();
    const loop = (now: number) => {
      if ($('locker').hidden) return;
      const c = getProfile().cosmetics;
      const f = COSMETICS.find((x) => x.id === this.focusId);
      const skin = f?.kind === 'skin' ? f.id : c.skin;
      const trail = f?.kind === 'trail' ? f.id : c.trail;
      const rm = reducedMotion();
      drawPreview($<HTMLCanvasElement>('lockerPreview'), { skin, trail, hue: this.unlocked('hue') ? c.hue : -1, t: (now - start) / 1000, still: rm });
      if (!rm) this.raf = requestAnimationFrame(loop);
    };
    cancelAnimationFrame(this.raf);
    this.raf = requestAnimationFrame(loop);
    ($('skinTiles').querySelector('.tile.on') as HTMLElement | null)?.focus({ preventScroll: true });
  }

  close(): void {
    cancelAnimationFrame(this.raf);
  }

  private tile(it: CosmeticItem, equipped: boolean): string {
    const ok = this.unlocked(it.id);
    return `<button class="tile${ok ? '' : ' locked'}${!ok && it.price ? ' priced' : ''}${equipped ? ' on' : ''}" data-id="${it.id}" role="option" aria-selected="${equipped}"
      aria-label="${esc(it.name)}${ok ? (equipped ? ', equipped' : '') : `, locked: ${esc(this.how(it))}`}">
      <canvas width="64" height="64" data-skin="${it.kind === 'skin' ? it.id : 'core'}" data-trail="${it.kind === 'trail' ? it.id : ''}"></canvas>
      <span>${esc(it.name)}</span>${ok ? '' : `<em aria-hidden="true">${it.price ? `${it.price} V` : 'LOCKED'}</em>`}
    </button>`;
  }

  private how(it: CosmeticItem): string {
    return it.how(levelIds(), (id) => levelInfo(id).name);
  }

  /** Text tiles (death effects, SFX packs): no runner preview, price or lock shown inline. */
  private textTile(it: CosmeticItem, equipped: boolean): string {
    const ok = this.unlocked(it.id);
    const tag = ok ? (equipped ? 'ON' : '') : it.price ? `${it.price} V` : 'LOCKED';
    return `<button class="tile ttile${ok ? '' : ' locked'}${equipped ? ' on' : ''}${!ok && it.price ? ' priced' : ''}" data-id="${it.id}" role="option" aria-selected="${equipped}"
      aria-label="${esc(it.name)}${ok ? (equipped ? ', equipped' : '') : `, locked: ${esc(this.how(it))}`}"><span>${esc(it.name)}</span>${tag ? `<em aria-hidden="true">${tag}</em>` : ''}</button>`;
  }

  private titleInfo(id: string): void {
    const t = TITLES.find((x) => x.id === id);
    if (!t) return;
    const ok = earnedTitles(getSave(), levelIds()).some((x) => x.id === id);
    $('lockerInfo').innerHTML = `<b>${esc(t.name)}</b><span>Shown on your results and share card.</span><em class="${ok ? 'ok' : 'no'}">${ok ? (currentTitle(getSave(), levelIds()).id === id ? 'EQUIPPED' : 'TAP TO EQUIP') : `LOCKED · ${esc(t.how)}`}</em>`;
  }

  private render(): void {
    const c = getProfile().cosmetics;
    $('lockerVolts').innerHTML = `<svg viewBox="0 0 12 16" aria-hidden="true"><path d="M7 0L1 9h4l-1 7 6-9H6z"/></svg>${fmt(getProfile().volts)}`;
    $('skinTiles').innerHTML = SKINS.map((s) => this.tile(s, s.id === c.skin)).join('');
    $('trailTiles').innerHTML = TRAILS.map((s) => this.tile(s, s.id === c.trail)).join('');
    $('deathTiles').innerHTML = DEATH_FX.map((s) => this.textTile(s, s.id === (c.death ?? 'shatter'))).join('');
    const sfxOk = this.game.sfxPacksSupported();
    $('sfxHead').hidden = !sfxOk;
    $('sfxTiles').hidden = !sfxOk;
    $('sfxTiles').innerHTML = sfxOk ? SFX_PACKS.map((s) => this.textTile(s, s.id === (c.sfx ?? 'classic'))).join('') : '';
    const earned = new Set(earnedTitles(getSave(), levelIds()).map((t) => t.id));
    const cur = currentTitle(getSave(), levelIds()).id;
    $('titleTiles').innerHTML = TITLES.map((t) => `<button class="tile ttile${earned.has(t.id) ? '' : ' locked'}${t.id === cur ? ' on' : ''}" data-title="${t.id}" role="option" aria-selected="${t.id === cur}" aria-label="${esc(t.name)}${earned.has(t.id) ? '' : `, locked: ${esc(t.how)}`}"><span>${esc(t.name)}</span>${earned.has(t.id) ? (t.id === cur ? '<em>ON</em>' : '') : '<em>LOCKED</em>'}</button>`).join('');
    const rm = true;
    for (const cv of Array.from(document.querySelectorAll<HTMLCanvasElement>('#locker .tile canvas'))) {
      const locked = !!cv.closest('.locked');
      drawPreview(cv, { skin: cv.dataset.skin!, trail: cv.dataset.trail || 'none', hue: locked ? 270 : this.unlocked('hue') ? c.hue : -1, t: 0, still: rm, tile: true });
    }
    const hueOk = this.unlocked('hue');
    const hue = $<HTMLInputElement>('hueRange');
    hue.disabled = !hueOk;
    if (c.hue >= 0) hue.value = String(c.hue);
    $('hueRow').classList.toggle('stock', c.hue < 0);
    const hueItem = COSMETICS.find((x) => x.id === 'hue')!;
    $('hueLock').textContent = hueOk ? (c.hue < 0 ? 'STOCK COLOURS · DRAG TO TINT' : 'TAP FOR STOCK') : `LOCKED · ${this.how(hueItem)}`;
    this.info();
  }

  private info(): void {
    const it = COSMETICS.find((x) => x.id === this.focusId) ?? SKINS[0];
    const ok = this.unlocked(it.id);
    const c = getProfile().cosmetics;
    const on = c.skin === it.id || c.trail === it.id || c.death === it.id || c.sfx === it.id;
    let state = ok ? (on ? 'EQUIPPED' : 'TAP TO EQUIP') : `LOCKED · ${this.how(it)}`;
    if (!ok && it.price) {
      const why = buyBlocker(getSave(), it);
      state = why ? `${it.price} VOLTS · ${why}` : this.armed === it.id ? `TAP AGAIN TO BUY FOR ${it.price} VOLTS` : `${it.price} VOLTS · TAP TO BUY`;
    }
    $('lockerInfo').innerHTML = `<b>${esc(it.name)}</b><span>${esc(it.blurb)}</span><em class="${ok ? 'ok' : !it.price || buyBlocker(getSave(), it) ? 'no' : 'buy'}">${esc(state)}</em>`;
  }
}
