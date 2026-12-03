/**
 * Endless game-over screen: distance, score, stage reached, bests, and the
 * two ways back in (same seed / new seed). Built in JS so index.html stays
 * untouched; it is a normal `.screen` routed by DomUI.
 */
import type { EndlessSummary } from '../app/game';
import { achievementById } from '../app/cosmetics';
import { $, esc, fmt, pop } from './util';

export class EndlessOver {
  readonly el: HTMLElement;

  constructor() {
    const el = document.createElement('section');
    el.className = 'screen endless-over';
    el.id = 'endless';
    el.hidden = true;
    el.setAttribute('aria-label', 'Endless run over');
    el.innerHTML = `
      <div class="eo-wrap">
        <div class="res-level">ENDLESS · SEED <span id="eoSeed"></span></div>
        <div class="res-title" id="eoTitle">RUN OVER</div>
        <div class="eo-main">
          <div class="eo-big"><b id="eoDist">0</b><small>METRES</small></div>
          <div class="eo-big"><b id="eoScore">0</b><small>SCORE</small></div>
        </div>
        <div class="res-grid">
          <div class="cell"><b id="eoStage">1</b><small>STAGE</small></div>
          <div class="cell"><b id="eoCombo">0</b><small>MAX COMBO</small></div>
          <div class="cell"><b id="eoPerf">0</b><small>PERFECT</small></div>
        </div>
        <div class="eo-best" id="eoBest"></div>
        <div class="res-unlocks" id="eoUnlocks"></div>
        <div class="res-actions">
          <button class="btn primary" id="eoNewBtn">NEW RUN</button>
          <button class="btn" id="eoRetryBtn">RETRY SEED</button>
          <button class="btn ghost" id="eoMenuBtn">MENU</button>
        </div>
      </div>`;
    document.getElementById('app')!.appendChild(el);
    this.el = el;
  }

  bind(actions: { fresh(): void; retry(): void; menu(): void }): void {
    const btn = (id: string, f: () => void) => $(id).addEventListener('click', (e) => { e.stopPropagation(); f(); });
    btn('eoNewBtn', actions.fresh);
    btn('eoRetryBtn', actions.retry);
    btn('eoMenuBtn', actions.menu);
    // taps on the backdrop must not reach the game surface (no accidental retry)
    this.el.addEventListener('pointerdown', (e) => e.stopPropagation());
  }

  show(o: EndlessSummary, extraAchievements: string[] = []): void {
    $('eoSeed').textContent = String(o.seed);
    $('eoTitle').textContent = o.newBest ? 'NEW BEST' : 'RUN OVER';
    this.el.classList.toggle('record', o.newBest);
    $('eoDist').textContent = fmt(o.distance);
    $('eoScore').textContent = fmt(o.score);
    $('eoStage').textContent = String(o.stage);
    $('eoCombo').textContent = fmt(o.maxCombo);
    $('eoPerf').textContent = fmt(o.counts.perfect);
    $('eoBest').innerHTML = `BEST <b>${fmt(o.bestScore)}</b> · <b>${fmt(o.bestBeats)}</b> BEATS`;
    const ach = [...new Set([...extraAchievements, ...(o.flags.newAchievements ?? [])])];
    $('eoUnlocks').innerHTML = ach.map((id) => achievementById(id)).filter((a) => !!a)
      .map((a) => `<div class="unl unl-ach"><small>ACHIEVEMENT</small><b>${esc(a!.name)}</b></div>`).join('');
    pop($('eoTitle'), [{ transform: 'scale(1.4)', opacity: 0 }, { transform: 'scale(1)', opacity: 1 }], 260);
    $<HTMLButtonElement>('eoNewBtn').focus({ preventScroll: true });
  }
}
