/** Minimal DOM UI implementing GameUI. Restyle freely; keep the contract. */
import type { Game } from '../app/game';
import type { LevelProgress } from '../app/progress';
import type { Grade, RunResults } from '../sim/events';
import type { ViewState } from '../render/types';
import type { GameUI, MenuModel } from './types';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const SCREENS = ['menu', 'loading', 'pause', 'results', 'settings'] as const;

export class DomUI implements GameUI {
  private game!: Game;
  private last = { score: -1, combo: -1, mult: -1, hype: -1, prog: -1, od: false };
  private menu: MenuModel | null = null;

  bind(game: Game): void {
    this.game = game;
    const click = (id: string, fn: () => void) => $(id).addEventListener('click', (e) => { e.stopPropagation(); game.audio.playSfx('ui'); fn(); });
    click('playBtn', () => void game.start(this.menu?.selected, 'normal'));
    click('practiceBtn', () => void game.start(this.menu?.selected, 'practice'));
    click('settingsBtn', () => this.showSettings());
    click('settingsBack', () => this.showMenu(game.menuModel()));
    click('pauseBtn', () => game.pause());
    click('resumeBtn', () => game.resume());
    click('restartBtn', () => game.retry());
    click('pauseMenuBtn', () => game.toMenu());
    click('resRetryBtn', () => game.retry());
    click('resMenuBtn', () => game.toMenu());
    const vol = $<HTMLInputElement>('setVolume');
    vol.addEventListener('input', () => game.updateSettings({ volume: Number(vol.value) }));
    const off = $<HTMLInputElement>('setOffset');
    off.addEventListener('input', () => { game.updateSettings({ audioOffsetMs: Number(off.value) }); $('setOffsetVal').textContent = `${off.value} ms`; });
    const chk = (id: string, key: 'reducedFlash' | 'showCueMarkers' | 'haptics') => {
      const el = $<HTMLInputElement>(id);
      el.addEventListener('change', () => game.updateSettings(key === 'reducedFlash' ? { reducedFlash: el.checked, shake: el.checked ? 0 : 1 } : { [key]: el.checked }));
    };
    chk('setReduced', 'reducedFlash');
    chk('setCues', 'showCueMarkers');
    chk('setHaptics', 'haptics');
    const q = $<HTMLSelectElement>('setQuality');
    q.addEventListener('change', () => game.updateSettings({ quality: q.value as Game['settings']['quality'] }));
  }

  private only(id: (typeof SCREENS)[number] | null): void {
    for (const s of SCREENS) $(s).hidden = s !== id;
  }

  showMenu(m: MenuModel): void {
    this.menu = m;
    this.only('menu');
    $('hud').hidden = true;
    $('death').hidden = true;
    const lv = m.levels.find((l) => l.id === m.selected) ?? m.levels[0];
    $('levelName').textContent = lv.name;
    const p = lv.progress;
    $('levelMeta').textContent = p.clears
      ? `BEST ${p.bestRank ?? '-'} · ${p.bestScore.toLocaleString()} · ${Math.round(p.bestAccuracy * 100)}%`
      : p.attempts ? `BEST ${Math.round(p.bestProgress * 100)}% · ${p.attempts} ATTEMPTS` : 'NEW';
    $('levelShards').innerHTML = [0, 1, 2].map((i) => `<i class="${p.shards & (1 << i) ? 'got' : ''}"></i>`).join('');
  }

  private showSettings(): void {
    const s = this.game.settings;
    $<HTMLInputElement>('setVolume').value = String(s.volume);
    $<HTMLInputElement>('setOffset').value = String(s.audioOffsetMs);
    $('setOffsetVal').textContent = `${s.audioOffsetMs} ms`;
    $<HTMLInputElement>('setReduced').checked = s.reducedFlash;
    $<HTMLInputElement>('setCues').checked = s.showCueMarkers;
    $<HTMLInputElement>('setHaptics').checked = s.haptics;
    $<HTMLSelectElement>('setQuality').value = s.quality;
    this.only('settings');
  }

  showLoading(levelName: string): void {
    this.only('loading');
    $('loadingName').textContent = levelName;
  }

  showPlay(o: { practice: boolean; attempt: number; levelName: string }): void {
    this.only(null);
    $('hud').hidden = false;
    $('death').hidden = true;
    $('practiceBadge').hidden = !o.practice;
    $('attempt').textContent = `ATTEMPT ${o.attempt}`;
    const a = $('attempt');
    a.classList.remove('flash');
    void a.offsetWidth;
    a.classList.add('flash');
    this.last.score = -1;
  }

  showPause(): void {
    this.only('pause');
  }

  showDeath(o: { progress: number; attempt: number; best: number; newBest: boolean; practice: boolean }): void {
    const d = $('death');
    d.hidden = false;
    $('deathPct').textContent = `${Math.floor(o.progress * 100)}%`;
    $('deathSub').textContent = o.practice ? 'PRACTICE' : o.newBest ? 'NEW BEST!' : `BEST ${Math.floor(o.best * 100)}%`;
    d.classList.toggle('best', o.newBest);
    d.classList.remove('pop');
    void d.offsetWidth;
    d.classList.add('pop');
  }

  showResults(r: RunResults, best: LevelProgress, flags: { newBestScore: boolean; newBestProgress: boolean; newRank: boolean }): void {
    window.setTimeout(() => {
      if (this.game.screen !== 'complete') return;
      this.only('results');
      $('hud').hidden = true;
      $('rank').textContent = r.rank ?? 'CLEAR';
      $('rank').dataset.rank = r.rank ?? '';
      $('resTitle').textContent = r.practice ? 'PRACTICE CLEAR' : flags.newBestScore ? 'NEW BEST!' : 'CLEAR';
      $('resScore').textContent = r.score.toLocaleString();
      $('resAcc').textContent = `${(r.accuracy * 100).toFixed(1)}%`;
      $('resCombo').textContent = String(r.maxCombo);
      const got = [0, 1, 2].filter((i) => r.shards & (1 << i)).length;
      $('resShards').textContent = `${got}/3`;
      const c = r.counts;
      $('resCounts').innerHTML = `<span class="p">PERFECT ${c.perfect}</span><span class="g">GREAT ${c.great}</span><span class="o">OK ${c.ok}</span><span class="m">MISS ${c.miss}</span>`;
      const off = Math.round(r.meanOffsetMs);
      const el = $('resOffset');
      el.innerHTML = Math.abs(off) >= 12
        ? `You tap ${Math.abs(off)} ms ${off > 0 ? 'late' : 'early'} on average. <button class="link" id="calBtn">Calibrate</button>`
        : `Timing centred (${off >= 0 ? '+' : ''}${off} ms).`;
      document.getElementById('calBtn')?.addEventListener('click', (e) => {
        e.stopPropagation();
        const v = this.game.calibrateFromLastRun();
        el.textContent = `Audio offset set to ${v} ms.`;
      });
      void best;
    }, 900);
  }

  updateHud(v: ViewState, game: Game): void {
    const L = this.last;
    const score = v.score;
    if (score !== L.score) { $('score').textContent = score.toLocaleString(); L.score = score; }
    if (v.combo !== L.combo) {
      $('comboNum').textContent = String(v.combo);
      $('combo').classList.toggle('hot', v.combo >= 10);
      L.combo = v.combo;
    }
    if (v.multiplier !== L.mult) {
      const m = $('mult');
      m.textContent = `x${v.multiplier}`;
      m.dataset.m = String(v.multiplier);
      m.classList.remove('bump');
      void m.offsetWidth;
      m.classList.add('bump');
      L.mult = v.multiplier;
    }
    const hype = Math.round(v.hype * 100);
    if (hype !== L.hype || v.overdrive !== L.od) {
      $('hypeFill').style.transform = `scaleX(${v.hype})`;
      $('hypeLabel').textContent = v.overdrive ? 'OVERDRIVE' : 'HYPE';
      $('hud').classList.toggle('od', v.overdrive);
      L.hype = hype;
      L.od = v.overdrive;
    }
    const prog = Math.floor(v.progress * 100);
    if (prog !== L.prog) {
      $('progressFill').style.transform = `scaleX(${v.progress})`;
      $('progressText').textContent = `${prog}%`;
      L.prog = prog;
    }
    if (v.screen === 'play') $('death').hidden = true;
    void game;
  }

  onJudge(_grade: Grade, _offsetMs: number): void {
    /* judgement popups are drawn by the renderer; hook for UI-side feedback */
  }
}
