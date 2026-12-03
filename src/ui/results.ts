/**
 * Level-complete screen: a staged reveal (score count-up, accuracy breakdown,
 * rank stamp slam, record deltas, XP, unlocks). Any key or tap skips to the
 * end state; Retry is focused by default.
 */
import type { Game } from '../app/game';
import { achievementById, cosmeticById, levelForXp } from '../app/cosmetics';
import { getProfile, type LevelProgress } from '../app/progress';
import type { RunResults } from '../sim/events';
import { levelIds, levelInfo } from './levelinfo';
import type { ResultFlags } from './types';
import { $, easeOutCubic, esc, fmt, pop, reducedMotion } from './util';

const T = { score: 0, grid: 250, counts: 550, rank: 1050, deltas: 1350, xp: 1500, unlocks: 1750, done: 2000 };

export class Results {
  private game!: Game;
  private raf = 0;
  private t0 = 0;
  private revealing = false;
  private swallowClick = false;
  private stage = -1;
  private r: RunResults | null = null;
  private prev: LevelProgress | null = null;
  private xpFrom = 0;
  private xpTo = 0;

  bind(game: Game, actions: { retry(): void; next(): void; menu(): void }): void {
    this.game = game;
    const sec = $('results');
    const btn = (id: string, f: () => void) => $(id).addEventListener('click', (e) => {
      e.stopPropagation();
      if (this.swallowClick) { this.swallowClick = false; return; }
      f();
    });
    btn('resRetryBtn', actions.retry);
    btn('resNextBtn', actions.next);
    btn('resMenuBtn', actions.menu);
    $('resUnlocks').addEventListener('click', (e) => {
      const more = (e.target as HTMLElement).closest('.unl-more');
      if (!more) return;
      e.stopPropagation();
      if (this.swallowClick) { this.swallowClick = false; return; }
      $('resUnlocks').classList.add('all');
      more.remove();
    });
    sec.addEventListener('pointerdown', (e) => {
      if (!this.revealing) return;
      e.stopPropagation();
      if ((e.target as HTMLElement).closest('button')) this.swallowClick = true;
      this.finish();
    }, true);
    window.addEventListener('keydown', (e) => {
      if (sec.hidden || !this.revealing) return;
      if (e.code === 'Tab') return;
      e.preventDefault();
      e.stopPropagation();
      this.finish();
    }, true);
  }

  get active(): boolean {
    return !$('results').hidden;
  }

  show(r: RunResults, best: LevelProgress, flags: ResultFlags): void {
    this.r = r;
    this.prev = flags.prev ?? null;
    const xpNow = getProfile().xp;
    this.xpTo = xpNow;
    this.xpFrom = Math.max(0, xpNow - (flags.xpGained ?? 0));
    const info = levelInfo(r.levelId);
    $('resLevel').textContent = info.name;
    $('resTitle').textContent = r.practice ? 'PRACTICE CLEAR' : flags.newBestScore && (this.prev?.clears ?? 0) > 0 ? 'NEW RECORD' : flags.newBestScore ? 'FIRST CLEAR' : 'CLEAR';
    $('results').classList.toggle('record', !!flags.newBestScore && !r.practice);
    const rank = $('rank');
    rank.textContent = r.rank ?? '—';
    rank.dataset.rank = r.rank ?? '';
    $('resScore').textContent = '0';
    $('resAcc').textContent = `${(r.accuracy * 100).toFixed(1)}%`;
    $('resCombo').textContent = fmt(r.maxCombo);
    Array.from($('resShards').children).forEach((el, i) => el.classList.toggle('got', !!(r.shards & (1 << i))));
    const c = r.counts;
    const judged = c.perfect + c.great + c.ok + c.miss;
    const bar = (k: keyof typeof c, label: string) =>
      `<div class="cnt cnt-${k}"><span class="cnt-l">${label}</span><span class="cnt-bar"><i style="transform:scaleX(${judged ? (c[k] / judged).toFixed(3) : 0})"></i></span><b>${c[k]}</b></div>`;
    $('resCounts').innerHTML = bar('perfect', 'PERFECT') + bar('great', 'GREAT') + bar('ok', 'OK') + bar('miss', 'MISS') + (c.off ? bar('off', 'OFF') : '');
    const off = Math.round(r.meanOffsetMs);
    $('resOffset').innerHTML = Math.abs(off) >= 12
      ? `On average you tap <b>${Math.abs(off)} ms ${off > 0 ? 'late' : 'early'}</b>. <button class="link" id="resCalBtn">Shift audio offset by ${off > 0 ? '+' : '−'}${Math.abs(off)} ms</button>`
      : `Timing centred: mean offset <b>${off >= 0 ? '+' : '−'}${Math.abs(off)} ms</b>.`;
    document.getElementById('resCalBtn')?.addEventListener('click', (e) => {
      e.stopPropagation();
      const v = this.game.calibrateFromLastRun();
      $('resOffset').textContent = `Audio offset is now ${v} ms.`;
    });
    // deltas
    const deltas: string[] = [];
    if (!r.practice && this.prev) {
      if (this.prev.clears > 0) {
        const ds = r.score - this.prev.bestScore;
        deltas.push(`<span class="${ds > 0 ? 'up' : 'down'}">${ds > 0 ? '+' : '−'}${fmt(Math.abs(ds))} vs best</span>`);
        const da = (r.accuracy - this.prev.bestAccuracy) * 100;
        if (Math.abs(da) >= 0.1) deltas.push(`<span class="${da > 0 ? 'up' : 'down'}">${da > 0 ? '+' : '−'}${Math.abs(da).toFixed(1)}% acc</span>`);
      }
      if (flags.newRank && r.rank) deltas.push(`<span class="up">NEW RANK ${esc(r.rank)}</span>`);
    }
    $('resDelta').innerHTML = deltas.join('');
    // unlocks
    const items: string[] = [];
    const ids = levelIds();
    const i = ids.indexOf(r.levelId);
    if (!r.practice && i >= 0 && i + 1 < ids.length && this.prev && this.prev.clears === 0 && this.prev.bestProgress < 0.6) {
      items.push(`<div class="unl unl-lvl"><small>LEVEL UNLOCKED</small><b>${esc(levelInfo(ids[i + 1]).name)}</b></div>`);
    }
    for (const id of flags.newCosmetics ?? []) {
      const it = cosmeticById(id);
      if (it) items.push(`<div class="unl unl-cos"><small>${it.kind === 'hue' ? 'NEW FEATURE' : `NEW ${it.kind.toUpperCase()}`}</small><b>${esc(it.name)}</b></div>`);
    }
    for (const id of flags.newAchievements ?? []) {
      const a = achievementById(id);
      if (a) items.push(`<div class="unl unl-ach"><small>ACHIEVEMENT</small><b>${esc(a.name)}</b></div>`);
    }
    // compact: at most 2 chips plus "+N MORE" (expands in place); the footer never moves
    const SHOW = 2;
    if (items.length > SHOW + 1) {
      const extra = items.length - SHOW;
      for (let k = SHOW; k < items.length; k++) items[k] = items[k].replace('class="unl ', 'class="unl extra ');
      items.push(`<button type="button" class="unl unl-more" aria-expanded="false">+${extra} MORE</button>`);
    }
    $('resUnlocks').classList.remove('all');
    $('resUnlocks').innerHTML = items.join('');
    const hasNext = i >= 0 && i + 1 < ids.length;
    $('resNextBtn').hidden = !hasNext;
    // reset stage visibility
    const sec = $('results');
    sec.dataset.stage = '0';
    this.stage = -1;
    this.revealing = true;
    this.swallowClick = false;
    this.t0 = performance.now();
    this.setXp(this.xpFrom);
    cancelAnimationFrame(this.raf);
    this.raf = requestAnimationFrame(this.tick);
    $<HTMLButtonElement>('resRetryBtn').focus({ preventScroll: true });
    void best;
  }

  hide(): void {
    cancelAnimationFrame(this.raf);
    this.revealing = false;
  }

  private setXp(xp: number): void {
    const lv = levelForXp(xp);
    $('resXpLv').textContent = `LV ${lv.level}`;
    $('resXpBar').style.transform = `scaleX(${(lv.into / lv.span).toFixed(3)})`;
    const gained = Math.round(xp - this.xpFrom);
    $('resXpGain').textContent = gained > 0 ? `+${fmt(gained)} XP` : '';
  }

  private tick = (now: number) => {
    const r = this.r;
    if (!r) return;
    const el = now - this.t0;
    const scoreU = easeOutCubic(el / 1000);
    $('resScore').textContent = fmt(r.score * scoreU);
    const stages = [T.grid, T.counts, T.rank, T.deltas, T.xp, T.unlocks, T.done];
    let st = 0;
    while (st < stages.length && el >= stages[st]) st++;
    if (st !== this.stage) this.enterStage(st);
    if (el >= T.xp) this.setXp(this.xpFrom + (this.xpTo - this.xpFrom) * easeOutCubic((el - T.xp) / 600));
    if (st > 0 && Math.floor(el / 80) !== Math.floor((el - 16) / 80) && el < 1000) {
      this.game.playSfx({ name: 'ui', gain: 0.12, pitch: 12 * scoreU });
    }
    if (el < T.done + 600) this.raf = requestAnimationFrame(this.tick);
    else this.revealing = false;
  };

  private enterStage(st: number): void {
    const prev = this.stage;
    this.stage = st;
    $('results').dataset.stage = String(st);
    // stage 3 = rank stamp
    if (prev < 3 && st >= 3) {
      const rank = $('rank');
      if (!reducedMotion()) {
        pop(rank, [
          { transform: 'scale(2.6) rotate(-14deg)', opacity: 0 },
          { transform: 'scale(.92) rotate(-8deg)', opacity: 1, offset: 0.7 },
          { transform: 'scale(1) rotate(-8deg)', opacity: 1 },
        ], 220, 'cubic-bezier(.55,0,1,.45)');
        setTimeout(() => pop($('results').querySelector('.res-wrap')!, [
          { transform: 'translate(0,0)' }, { transform: 'translate(-5px,3px)' }, { transform: 'translate(4px,-3px)' }, { transform: 'translate(-2px,1px)' }, { transform: 'translate(0,0)' },
        ], 200, 'linear'), 160);
      }
      this.game.playSfx({ name: 'rank', gain: 0.6 });
      this.game.haptic('rank');
    }
    if (prev < 6 && st >= 6 && $('resUnlocks').children.length) this.game.playSfx({ name: 'collect', gain: 0.5 });
  }

  /** Skip the reveal to its end state. */
  finish(): void {
    if (!this.r) return;
    this.revealing = false;
    cancelAnimationFrame(this.raf);
    $('resScore').textContent = fmt(this.r.score);
    if (this.stage < 3) { this.game.playSfx({ name: 'rank', gain: 0.5 }); this.game.haptic('rank'); }
    this.stage = 7;
    $('results').dataset.stage = '7';
    this.setXp(this.xpTo);
  }
}
