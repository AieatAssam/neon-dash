/**
 * DOM UI implementing GameUI: screen routing, keyboard / gamepad navigation,
 * HUD, death flash, toasts, results, settings, calibration, locker, stats.
 */
import type { Game } from '../app/game';
import { achievementById, cosmeticById } from '../app/cosmetics';
import { checkAchievements, getProfile, markCalibrationPrompted, noteEvents, persist, type LevelProgress } from '../app/progress';
import type { Grade, RunResults, SimEvent } from '../sim/events';
import type { ViewState } from '../render/types';
import { Calibrator } from './calibrate';
import { EndlessOver } from './endless';
import { endlessId, randomSeed } from '../app/levels';
import type { EndlessSummary } from '../app/game';
import { Hud } from './hud';
import { gamepadsConnected } from '../app/input';
import { levelIds, levelInfo } from './levelinfo';
import { Locker } from './locker';
import { Menu } from './menu';
import { modeLauncher } from './modes';
import { Results } from './results';
import { renderStats } from './stats';
import type { DeathInfo, GameUI, MenuModel, ResultFlags } from './types';
import { $, esc, focusables, pct, pop, reducedMotion } from './util';
import { questBadge, renderQuests } from './quests';
import { nextGoal, playerTitle, takeSessionSummary } from '../app/meta';
import { levelKind } from '../app/levels';

const SCREENS = ['menu', 'loading', 'pause', 'results', 'settings', 'calib', 'locker', 'stats', 'endless', 'quests'] as const;
type ScreenId = (typeof SCREENS)[number];
const PANELS: ScreenId[] = ['settings', 'calib', 'locker', 'stats', 'quests'];

export class DomUI implements GameUI {
  private game!: Game;
  private hud = new Hud();
  private menu = new Menu();
  private results = new Results();
  private locker = new Locker();
  private calib = new Calibrator();
  private endless = new EndlessOver();
  /** Achievements toasted during the current attempt (also listed on its results screen). */
  private runAch: string[] = [];
  private current: ScreenId | null = 'menu';
  private deathEl: HTMLElement | null = null;
  /** Where panels return to ('menu' or 'pause'). */
  private panelBase: 'menu' | 'pause' = 'menu';
  private panelStack: ScreenId[] = [];
  private toastQ: Array<{ html: string; id: string }> = [];
  private toastBusy = false;
  private padPrev: boolean[] = [];
  private deathTimer = 0;

  bind(game: Game): void {
    this.game = game;
    // grant achievements already earned by migrated/older saves (silently, no toasts on boot)
    if (checkAchievements(levelIds()).length) persist();
    this.hud.bind(game);
    this.applyRoot();
    const click = (id: string, fn: () => void, back = false) => $(id).addEventListener('click', (e) => {
      e.stopPropagation();
      this.sfx(back ? 'uiBack' : 'ui');
      fn();
    });
    this.menu.bind(game, () => this.playSelected());
    this.results.bind(game, {
      retry: () => { this.sfx('ui'); game.retry(); },
      next: () => {
        this.sfx('ui');
        const ids = levelIds();
        const i = ids.indexOf(game.level.id);
        if (i >= 0 && i + 1 < ids.length) void game.start(ids[i + 1], game.mode);
      },
      menu: () => { this.sfx('uiBack'); game.toMenu(); },
    });
    this.endless.bind({
      fresh: () => { this.sfx('ui'); void game.start(endlessId(randomSeed()), 'normal'); },
      retry: () => { this.sfx('ui'); game.retry(); },
      menu: () => { this.sfx('uiBack'); game.toMenu(); },
    });
    this.locker.bind(game, (ids) => this.toastAchievements(ids));
    this.calib.bind(game);
    click('lockerBtn', () => this.openPanel('locker'));
    click('questsBtn', () => this.openPanel('quests'));
    click('chPlay', () => { const c = game.challenge; if (c) void game.start(c.levelId, 'normal'); });
    click('chClose', () => { game.challenge = null; $('challenge').hidden = true; }, true);
    click('sessOk', () => { $('sessionSheet').hidden = true; $<HTMLButtonElement>('playBtn').focus({ preventScroll: true }); });
    this.menu.onSelect = () => this.renderGoal();
    click('statsBtn', () => this.openPanel('stats'));
    click('playerChip', () => this.openPanel('stats'));
    click('settingsBtn', () => this.openPanel('settings'));
    click('pauseSettingsBtn', () => { this.panelBase = 'pause'; this.openPanel('settings', 'pause'); });
    for (const b of ['settingsBack', 'lockerBack', 'statsBack', 'calibBack', 'questsBack']) click(b, () => this.back(), true);
    click('calBtn', () => this.openPanel('calib'));
    click('calBannerGo', () => { markCalibrationPrompted(); $('calBanner').hidden = true; this.openPanel('calib'); });
    click('calBannerNo', () => { markCalibrationPrompted(); $('calBanner').hidden = true; });
    click('pauseBtn', () => game.pause());
    click('deathPractice', () => game.practiceSection());
    click('resumeBtn', () => game.resume());
    click('restartBtn', () => game.retry());
    click('pauseMenuBtn', () => game.toMenu(), true);
    click('tabStats', () => this.tab(false));
    click('tabAch', () => this.tab(true));
    this.bindSettings();
    window.addEventListener('keydown', this.onKey, true);
    // menu navigation by gamepad: the loop only runs while a pad is connected
    gamepadsConnected();
    addEventListener('gamepadconnected', () => { if (!this.padRunning) { this.padRunning = true; requestAnimationFrame(this.padLoop); } });
    addEventListener('pagehide', () => persist());
  }

  // ------------------------------------------------------------------ helpers

  private sfx(name: 'ui' | 'uiBack' | 'off' | 'collect', pitch = 0): void {
    this.game.playSfx({ name, gain: 0.5, pitch });
  }

  private applyRoot(): void {
    const s = this.game.settings;
    document.documentElement.classList.toggle('rm', s.reducedMotion);
    document.documentElement.classList.toggle('rf', s.reducedFlash);
  }

  private only(id: ScreenId | null): void {
    if (this.current === 'locker' && id !== 'locker') this.locker.close();
    if (this.current === 'calib' && id !== 'calib') this.calib.close();
    if (this.current === 'results' && id !== 'results') this.results.hide();
    this.current = id;
    for (const s of SCREENS) $(s).hidden = s !== id;
    document.body.dataset.screen = id ?? 'play';
  }

  private openPanel(id: ScreenId, base?: 'menu' | 'pause'): void {
    if (base) this.panelBase = base;
    else if (this.current === 'menu') this.panelBase = 'menu';
    if (this.current && this.current !== id) this.panelStack.push(this.current);
    this.only(id);
    if (id === 'settings') this.fillSettings();
    if (id === 'locker') this.locker.open();
    if (id === 'stats') { renderStats(); this.tab(false); }
    if (id === 'quests') renderQuests();
    if (id === 'calib') this.calib.open(() => this.fillSettings());
    if (id !== 'calib' && id !== 'locker') focusables($(id))[0]?.focus({ preventScroll: true });
  }

  private back(): void {
    const prev = this.panelStack.pop();
    if (prev && PANELS.includes(prev)) {
      this.openPanel(prev);
      this.panelStack.pop(); // openPanel pushed the panel we just left
      return;
    }
    this.panelStack = [];
    if (this.panelBase === 'pause' && this.game.screen === 'paused') {
      this.showPause();
      return;
    }
    this.showMenu(this.game.menuModel());
  }

  private tab(ach: boolean): void {
    $('statsPane').hidden = ach;
    $('achPane').hidden = !ach;
    $('tabStats').setAttribute('aria-selected', String(!ach));
    $('tabAch').setAttribute('aria-selected', String(ach));
  }

  // ------------------------------------------------------------------ menu

  private playSelected(): void {
    const { card, mode } = this.menu.effective();
    if (card.kind === 'level') {
      void this.game.start(card.id, mode);
      return;
    }
    const l = modeLauncher(card.kind);
    if (l) void l.start(this.game, mode);
    else {
      this.sfx('off');
      pop($('playBtn'), [{ transform: 'translateX(-6px)' }, { transform: 'translateX(6px)' }, { transform: 'translateX(0)' }], 220, 'linear');
    }
  }

  showMenu(m: MenuModel): void {
    this.only('menu');
    this.panelStack = [];
    $('hud').hidden = true;
    $('death').hidden = true;
    const known = levelIds().includes(m.selected);
    this.menu.render(this.lastMenuSelected === m.selected || !known ? undefined : m.selected);
    this.lastMenuSelected = m.selected;
    // first run: suggest calibration when the output latency looks like Bluetooth
    const p = getProfile();
    const lat = this.game.audio.latencyInfo;
    $('calBanner').hidden = p.calibrated || p.calibrationPrompted || lat.output + lat.base < 0.08;
    requestAnimationFrame(() => $<HTMLButtonElement>('playBtn').focus({ preventScroll: true }));
    this.renderMenuMeta();
    this.flushToasts();
  }

  /** Title, quests badge, challenge strip, NEXT GOAL and the session summary on the menu. */
  private renderMenuMeta(): void {
    const g = this.game;
    $('pcTitle').textContent = playerTitle(levelIds());
    $('questsBadge').textContent = questBadge();
    $('questsBadge').classList.toggle('all', questBadge() === '✓');
    const ch = g.challenge;
    $('challenge').hidden = !ch;
    if (ch) {
      const k = levelKind(ch.levelId);
      const what = k === 'daily' ? `DAILY ${ch.date ?? ch.levelId.slice(6)}` : k === 'endless' ? 'ENDLESS (same seed)' : k === 'remix' ? 'REMIX' : levelInfo(ch.levelId).name;
      $('chText').textContent = `${what}: beat ${ch.score.toLocaleString('en-US')}${ch.title ? ` by ${ch.title}` : ''}${ch.inputs ? ' · ghost included' : ''}`;
    }
    this.renderGoal();
    const sum = takeSessionSummary(levelIds());
    if (sum) {
      const trend = sum.trend === 'up' ? 'up' : sum.trend === 'down' ? 'down' : 'steady';
      const rows = sum.levels.map((l) => `<li><b>${esc(l.name)}</b><span>${pct(l.from)} → ${l.cleared ? 'CLEAR' : pct(l.to)}</span></li>`).join('');
      $('sessBody').innerHTML = `<p class="sess-n"><b>${sum.attempts}</b> attempts since you sat down.</p>
        <ul class="sess-levels">${rows}</ul>
        <p class="sess-trend ${trend}">PERFECT rate ${Math.round(sum.perfectFirst * 100)}% → ${Math.round(sum.perfectLast * 100)}% <em>${trend === 'up' ? 'trending up' : trend === 'down' ? 'trending down: a break can help' : 'holding steady'}</em></p>`;
      $('sessionSheet').hidden = false;
      requestAnimationFrame(() => $<HTMLButtonElement>('sessOk').focus({ preventScroll: true }));
    }
  }

  /** NEXT GOAL for the focused card (or overall). */
  private renderGoal(): void {
    const sel = this.menu.selectedLevel;
    const goal = nextGoal(levelIds(), sel ? { levelId: sel } : undefined);
    $('menuGoal').hidden = !goal;
    if (goal) $('menuGoalText').textContent = goal.text;
  }
  private lastMenuSelected = '';

  showLoading(levelName: string): void {
    this.only('loading');
    $('hud').hidden = true;
    $('loadingName').textContent = levelName;
  }

  // ------------------------------------------------------------------ play

  showPlay(o: { practice: boolean; attempt: number; levelName: string; replay?: boolean }): void {
    this.only(null);
    $('hud').hidden = false;
    clearTimeout(this.deathTimer);
    $('death').hidden = true;
    if (o.attempt !== this.lastAttempt || this.game.screen !== 'play') this.runAch = [];
    this.lastAttempt = o.attempt;
    // a toast still on screen goes away when play starts (queued ones wait)
    $('toasts').replaceChildren();
    this.toastBusy = false;
    this.hud.begin(o);
    (document.activeElement as HTMLElement | null)?.blur?.();
  }

  private lastAttempt = -1;

  showPause(): void {
    this.only('pause');
    const g = this.game;
    const p = Math.floor(Math.max(0, Math.min(1, g.run.state.x / g.level.endX)) * 100);
    $('pauseMeta').textContent = `${levelInfo(g.level.id).name}  ${p}%  ATTEMPT ${g.attempts}${g.mode === 'practice' ? '  PRACTICE' : ''}`;
    $<HTMLButtonElement>('resumeBtn').focus({ preventScroll: true });
    this.flushToasts();
  }

  showDeath(o: DeathInfo): void {
    const d = $('death');
    d.hidden = false;
    const pc = Math.floor(o.progress * 100);
    $('deathAtt').textContent = `ATTEMPT ${o.attempt}`;
    $('deathPct').textContent = `${pc}%`;
    $('deathSub').textContent = o.replay ? 'REPLAY ENDS' : o.practice ? 'PRACTICE' : o.newBest ? 'NEW BEST' : `BEST ${Math.floor(o.best * 100)}%`;
    d.classList.toggle('best', o.newBest && !o.practice);
    const close = $('deathClose');
    // honest near-miss line: only when it is actually true
    close.hidden = o.practice || o.progress < 0.9;
    if (!close.hidden) close.textContent = `${Math.max(1, 100 - pc)}% from the finish`;
    // death loop: one tap into practice from the checkpoint before this spot (never forced)
    const chip = $('deathPractice');
    chip.hidden = !o.practiceChip;
    if (o.practiceChip) pop(chip, [{ transform: 'scale(.8)', opacity: 0 }, { transform: 'scale(1)', opacity: 1 }], 200, 'ease-out');
    pop($('deathLine'), [{ transform: 'scaleX(1.25) scaleY(.6)', opacity: 0 }, { transform: 'scale(1)', opacity: 1 }], 140, 'ease-out');
    if (o.flags) this.toastFlags(o.flags.newAchievements, o.flags.newCosmetics);
  }

  showResults(r: RunResults, best: LevelProgress, flags: ResultFlags): void {
    window.setTimeout(() => {
      if (this.game.screen !== 'complete') return;
      this.only('results');
      $('hud').hidden = true;
      // achievements toasted mid-run were already granted, so recordRun() does not report them again
      const ach = [...new Set([...this.runAch, ...(flags.newAchievements ?? [])])];
      // the results screen lists this run's unlocks itself; older ones wait for the menu
      const listed = new Set([...ach, ...(flags.newCosmetics ?? [])]);
      this.toastQ = this.toastQ.filter((q) => !listed.has(q.id));
      this.results.show(r, best, { ...flags, newAchievements: ach });
    }, reducedMotion() ? 300 : 650);
  }

  showEndlessOver(o: EndlessSummary): void {
    const ach = this.runAch.slice();
    // let the death shatter play for a moment, then the game-over card
    window.setTimeout(() => {
      if (!this.game.endlessOver) return;
      this.only('endless');
      $('hud').hidden = true;
      $('death').hidden = true;
      this.endless.show(o, ach);
      this.flushToasts();
    }, reducedMotion() ? 150 : 550);
    this.toastFlags([], o.flags.newCosmetics);
  }

  updateHud(v: ViewState, game: Game): void {
    if (v.screen === 'play' || v.screen === 'dead') this.hud.update(v, game);
    if (v.screen === 'play') {
      const d = (this.deathEl ??= $('death'));
      if (!d.hidden) d.hidden = true;
    }
  }

  hudInsets() {
    return this.hud.insets;
  }

  onRaceDelta(delta: number, label: string, ghostAlive: boolean): void {
    this.hud.x.race(delta, label, ghostAlive);
  }

  onJudge(grade: Grade, offsetMs: number): void {
    this.hud.judge(grade, offsetMs);
  }

  onEvents(events: readonly SimEvent[]): void {
    if (noteEvents(events)) {
      const ids = checkAchievements(levelIds());
      this.runAch.push(...ids);
      this.toastAchievements(ids);
    }
    this.hud.onEvents(events);
  }

  // ------------------------------------------------------------------ toasts

  private toastFlags(ach: string[] | undefined, cos: string[] | undefined): void {
    this.toastAchievements(ach ?? []);
    for (const id of cos ?? []) {
      const it = cosmeticById(id);
      if (it) this.toast(`<small>${it.kind === 'hue' ? 'UNLOCKED' : `NEW ${it.kind.toUpperCase()}`}</small><b>${it.name}</b><span>Equip it in the Locker</span>`, id);
    }
  }

  private toastAchievements(ids: string[]): void {
    for (const id of ids) {
      const a = achievementById(id);
      if (a) this.toast(`<small>ACHIEVEMENT</small><b>${a.name}</b><span>${a.desc}</span>`, id);
    }
  }

  private toast(html: string, id: string): void {
    this.toastQ.push({ html, id });
    if (!this.toastBusy) this.nextToast();
  }

  /**
   * Toasts never show during play or on the death flash (they would cover the
   * HUD and the lane, and a first attempt stays clean); they wait for the
   * pause, menu or endless game-over screen. The results screen lists the
   * run's unlocks itself, so the queue is dropped there.
   */
  private toastOk(): boolean {
    const s = this.game.screen;
    return !(s === 'play' || s === 'loading' || (s === 'dead' && !this.game.endlessOver));
  }

  private flushToasts(): void {
    if (!this.toastBusy) this.nextToast();
  }

  private nextToast(): void {
    if (!this.toastOk()) { this.toastBusy = false; return; }
    const html = this.toastQ.shift()?.html;
    if (!html) { this.toastBusy = false; return; }
    this.toastBusy = true;
    const el = document.createElement('div');
    el.className = 'toast';
    el.innerHTML = html;
    $('toasts').appendChild(el);
    const rm = reducedMotion();
    const dur = 2600;
    try {
      const anim = el.animate(
        rm
          ? [{ opacity: 0 }, { opacity: 1, offset: 0.08 }, { opacity: 1, offset: 0.9 }, { opacity: 0 }]
          : [
            { transform: 'translateY(-130%) skewX(-8deg)', opacity: 0 },
            { transform: 'translateY(0) skewX(-8deg)', opacity: 1, offset: 0.08 },
            { transform: 'translateY(0) skewX(-8deg)', opacity: 1, offset: 0.88 },
            { transform: 'translateY(-130%) skewX(-8deg)', opacity: 0 },
          ],
        { duration: dur, easing: 'cubic-bezier(.2,.8,.2,1)', fill: 'forwards' },
      );
      anim.onfinish = () => { el.remove(); this.nextToast(); };
    } catch {
      setTimeout(() => { el.remove(); this.nextToast(); }, dur);
    }
    this.sfx('collect', 7);
  }

  // ------------------------------------------------------------------ settings

  private bindSettings(): void {
    const g = this.game;
    const range = (id: string, out: string, apply: (v: number) => void, show: (v: number) => string) => {
      const el = $<HTMLInputElement>(id);
      el.addEventListener('input', () => { apply(Number(el.value)); $(out).textContent = show(Number(el.value)); });
    };
    range('setVolume', 'setVolumeVal', (v) => g.updateSettings({ volume: v, muted: v === 0 ? g.settings.muted : false }), (v) => `${Math.round(v * 100)}`);
    range('setSfx', 'setSfxVal', (v) => { g.updateSettings({ sfxVolume: v }); }, (v) => `${Math.round(v * 100)}`);
    range('setOffset', 'setOffsetVal', (v) => g.updateSettings({ audioOffsetMs: v }), (v) => `${v > 0 ? '+' : ''}${v} ms`);
    range('setFx', 'setFxVal', (v) => g.updateSettings({ fxIntensity: v }), (v) => `${Math.round(v * 100)}%`);
    $<HTMLInputElement>('setSfx').addEventListener('change', () => this.sfx('ui'));
    const chk = (id: string, apply: (on: boolean) => void) => {
      const el = $<HTMLInputElement>(id);
      el.addEventListener('change', () => { apply(el.checked); this.applyRoot(); });
      el.addEventListener('click', (e) => e.stopPropagation());
    };
    chk('setReduced', (on) => g.updateSettings({ reducedFlash: on }));
    chk('setMotion', (on) => g.updateSettings({ reducedMotion: on, shake: on ? 0 : 1 }));
    chk('setCues', (on) => g.updateSettings({ showCueMarkers: on }));
    chk('setHaptics', (on) => g.updateSettings({ haptics: on }));
    const gd = $<HTMLSelectElement>('setGuide');
    gd.addEventListener('change', () => g.updateSettings({ timingGuide: gd.value as Game['settings']['timingGuide'] }));
    const gh = $<HTMLSelectElement>('setGhost');
    gh.addEventListener('change', () => g.updateSettings({ ghost: gh.value as Game['settings']['ghost'] }));
    chk('setPreview', (on) => { g.updateSettings({ songPreview: on }); if (!on) g.previewSong(null); });
    const q = $<HTMLSelectElement>('setQuality');
    q.addEventListener('change', () => g.updateSettings({ quality: q.value as Game['settings']['quality'] }));
  }

  private fillSettings(): void {
    const s = this.game.settings;
    $<HTMLInputElement>('setVolume').value = String(s.volume);
    $('setVolumeVal').textContent = `${Math.round(s.volume * 100)}`;
    $<HTMLInputElement>('setSfx').value = String(s.sfxVolume);
    $('setSfxVal').textContent = `${Math.round(s.sfxVolume * 100)}`;
    $<HTMLInputElement>('setOffset').value = String(s.audioOffsetMs);
    $('setOffsetVal').textContent = `${s.audioOffsetMs > 0 ? '+' : ''}${s.audioOffsetMs} ms`;
    $<HTMLInputElement>('setReduced').checked = s.reducedFlash;
    $<HTMLInputElement>('setMotion').checked = s.reducedMotion;
    $<HTMLInputElement>('setCues').checked = s.showCueMarkers;
    $<HTMLInputElement>('setHaptics').checked = s.haptics;
    $<HTMLSelectElement>('setQuality').value = s.quality;
    $<HTMLSelectElement>('setGuide').value = s.timingGuide;
    $<HTMLSelectElement>('setGhost').value = s.ghost;
    $<HTMLInputElement>('setPreview').checked = s.songPreview;
    $<HTMLInputElement>('setFx').value = String(s.fxIntensity);
    $('setFxVal').textContent = `${Math.round(s.fxIntensity * 100)}%`;
  }

  // ------------------------------------------------------------------ keyboard / gamepad navigation

  private moveFocus(dir: 1 | -1): void {
    if (!this.current) return;
    const list = focusables($(this.current));
    if (!list.length) return;
    const i = list.indexOf(document.activeElement as HTMLElement);
    const j = i < 0 ? 0 : (i + dir + list.length) % list.length;
    list[j].focus({ preventScroll: false });
  }

  private onKey = (e: KeyboardEvent) => {
    const cur = this.current;
    if (!cur || cur === 'loading' || cur === 'results' || cur === 'calib' && e.code === 'Space') return;
    const tgt = e.target as HTMLElement | null;
    const inRange = tgt?.tagName === 'INPUT' && (tgt as HTMLInputElement).type === 'range';
    const inSelect = tgt?.tagName === 'SELECT';
    if (e.code === 'Escape' || e.code === 'Backspace') {
      if (PANELS.includes(cur)) {
        e.preventDefault();
        e.stopPropagation();
        this.back();
      }
      return;
    }
    if (cur === 'menu' && (e.code === 'ArrowLeft' || e.code === 'ArrowRight') && !inRange) {
      e.preventDefault();
      e.stopPropagation();
      this.menu.go(this.menu.index + (e.code === 'ArrowRight' ? 1 : -1));
      return;
    }
    if (cur === 'menu' && e.code === 'Tab') return;
    if ((e.code === 'ArrowDown' || e.code === 'ArrowUp') && !inSelect) {
      e.preventDefault();
      e.stopPropagation();
      this.moveFocus(e.code === 'ArrowDown' ? 1 : -1);
      return;
    }
    if (cur === 'locker' && (e.code === 'ArrowLeft' || e.code === 'ArrowRight') && !inRange) {
      e.preventDefault();
      this.moveFocus(e.code === 'ArrowRight' ? 1 : -1);
    }
  };

  private padRunning = false;
  private padLoop = () => {
    if (!gamepadsConnected()) { this.padRunning = false; return; }
    requestAnimationFrame(this.padLoop);
    if (!this.current || this.current === 'loading') return;
    const pads = typeof navigator.getGamepads === 'function' ? navigator.getGamepads() : [];
    const now: boolean[] = [];
    for (const p of pads) {
      if (!p) continue;
      for (const i of [0, 1, 12, 13, 14, 15]) now[i] = now[i] || !!p.buttons[i]?.pressed;
      const ax = p.axes[0] ?? 0;
      const ay = p.axes[1] ?? 0;
      now[14] = now[14] || ax < -0.6;
      now[15] = now[15] || ax > 0.6;
      now[12] = now[12] || ay < -0.6;
      now[13] = now[13] || ay > 0.6;
    }
    const hit = (i: number) => now[i] && !this.padPrev[i];
    if (hit(12)) this.moveFocus(-1);
    if (hit(13)) this.moveFocus(1);
    if (hit(14) || hit(15)) {
      if (this.current === 'menu') this.menu.go(this.menu.index + (hit(15) ? 1 : -1));
      else this.moveFocus(hit(15) ? 1 : -1);
    }
    if (hit(0) && this.current !== 'pause') (document.activeElement as HTMLElement | null)?.click?.();
    if (hit(1)) {
      if (this.current && PANELS.includes(this.current)) this.back();
      else if (this.current === 'results' || this.current === 'endless') this.game.toMenu();
    }
    this.padPrev = now;
  };
}
