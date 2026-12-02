/** LOCKER: preview and equip skins, trails and the hue; locked items say how to earn them. */
import type { Game } from '../app/game';
import { COSMETICS, SKINS, TRAILS, isCosmeticUnlocked, type CosmeticItem } from '../app/cosmetics';
import { equipCosmetics, getProfile, getSave } from '../app/progress';
import { levelIds, levelInfo } from './levelinfo';
import { drawPreview } from './preview';
import { $, esc, reducedMotion } from './util';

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
    $('skinTiles').addEventListener('click', onTile);
    $('trailTiles').addEventListener('click', onTile);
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

  private pick(id: string): void {
    const it = COSMETICS.find((c) => c.id === id);
    if (!it) return;
    this.focusId = id;
    if (!this.unlocked(id)) {
      this.game.audio.playSfx('off', { gain: 0.3 * this.game.settings.sfxVolume });
      this.info();
      return;
    }
    this.game.audio.playSfx('ui', { gain: 0.5 * this.game.settings.sfxVolume, pitch: 5 });
    this.equip(it.kind === 'skin' ? { skin: id } : { trail: id });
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
    return `<button class="tile${ok ? '' : ' locked'}${equipped ? ' on' : ''}" data-id="${it.id}" role="option" aria-selected="${equipped}"
      aria-label="${esc(it.name)}${ok ? (equipped ? ', equipped' : '') : `, locked: ${esc(this.how(it))}`}">
      <canvas width="64" height="64" data-skin="${it.kind === 'skin' ? it.id : 'core'}" data-trail="${it.kind === 'trail' ? it.id : ''}"></canvas>
      <span>${esc(it.name)}</span>${ok ? '' : '<em aria-hidden="true">LOCKED</em>'}
    </button>`;
  }

  private how(it: CosmeticItem): string {
    return it.how(levelIds(), (id) => levelInfo(id).name);
  }

  private render(): void {
    const c = getProfile().cosmetics;
    $('skinTiles').innerHTML = SKINS.map((s) => this.tile(s, s.id === c.skin)).join('');
    $('trailTiles').innerHTML = TRAILS.map((s) => this.tile(s, s.id === c.trail)).join('');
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
    const on = c.skin === it.id || c.trail === it.id;
    $('lockerInfo').innerHTML = `<b>${esc(it.name)}</b><span>${esc(it.blurb)}</span><em class="${ok ? 'ok' : 'no'}">${ok ? (on ? 'EQUIPPED' : 'TAP TO EQUIP') : `LOCKED · ${esc(this.how(it))}`}</em>`;
  }
}
