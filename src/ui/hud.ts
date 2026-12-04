/**
 * In-game HUD (DOM overlay). Rules: text is written only when it changes,
 * per-frame writes are transform/opacity only, one-shot pops use the Web
 * Animations API (no forced reflow).
 */
import type { Game } from '../app/game';
import { addPlayTime, levelProgress } from '../app/progress';
import type { Grade, SimEvent } from '../sim/events';
import type { Level } from '../sim/level';
import { xAtBeat } from '../sim/timeline';
import { CHUNK_BEATS } from '../gen/light';
import type { ViewState } from '../render/types';
import type { HudInsets } from '../render/camera';
import { $, fmt, pop, reducedMotion } from './util';
import { HudExtras } from './hudx';

/**
 * DOM judgement popups are shown unless the active renderer says it draws
 * them itself (`Renderer.drawsJudgements === true`, read through
 * `game.rendererDrawsJudgements` on every attempt), so exactly one popup
 * shows per input with either renderer. This is only the value before the
 * first attempt.
 */
export const DOM_JUDGEMENTS_DEFAULT = true;

const GRADE_TEXT: Record<Grade, string> = { perfect: 'PERFECT', great: 'GREAT', ok: 'OK', miss: 'MISS', off: 'OFF BEAT' };

/** A judgement popup; `until` = performance.now() when it has faded (it rides with the player until then). */
interface Popup { el: HTMLElement; b: HTMLElement; s: HTMLElement; until: number }

export class Hud {
  private game!: Game;
  readonly x = new HudExtras();
  private last = { score: -1, combo: -1, mult: -1, hype: -1, prog: -1, od: false, shards: -1, count: -2, levelId: '', serial: -1, lvl: -1 };
  private popups: Popup[] = [];
  domJudgements = DOM_JUDGEMENTS_DEFAULT;
  private popIdx = 0;
  private px = 0;
  private py = 0;
  private best = 0;
  private passedBest = false;
  private lastBeatInt = -1;
  /** The running beat-ring approach animation (one WAAPI animation per beat, no per-frame style writes). */
  private ringAnim: Animation | null = null;
  private practice = false;
  private cpCount = 0;
  private endless = false;
  private stage = 0;
  private tag: HTMLElement | null = null;
  private tagText = '';
  private lastM = -1;
  private el = {
    hud: $('hud'), score: $('score'), combo: $('combo'), comboNum: $('comboNum'), mult: $('mult'), hypeFill: $('hypeFill'), hype: $('hype'),
    hypeLabel: $('hypeLabel'), progFill: $('progressFill'), progText: $('progressText'), progHead: $('progHead'), progBest: $('progBest'),
    marks: $('progMarks'), pips: $('pips'), attempt: $('attempt'), badge: $('practiceBadge'), cp: $('cpLabel'), beatRing: $('beatRing'),
    beatCore: $('beatCore'), count: $('count'), judges: $('judges'), coach: $('coach'), coachIn: $('coachIn'), coachText: $('coachText'), coachSub: $('coachSub'),
  };
  private coachText = '';
  /** Low tier: the HUD carries the 'low' class (no glow/blur layers) and its meters refresh at <=30 Hz. */
  private low = false;
  private slowAcc = 1;

  private W = innerWidth;
  private H = innerHeight;
  /** Where the HUD covers the screen (measured on each attempt start and resize; read by the camera). */
  insets: HudInsets | null = null;

  private measure(): void {
    if (this.el.hud.hidden) return;
    const hb = this.el.hud.getBoundingClientRect();
    const top = (this.el.hud.querySelector('.hud-top') as HTMLElement).getBoundingClientRect();
    const left = (this.el.hud.querySelector('.hud-left') as HTMLElement).getBoundingClientRect();
    const bot = (this.el.hud.querySelector('.hud-bottom') as HTMLElement).getBoundingClientRect();
    this.insets = {
      top: top.bottom - hb.top, leftBottom: left.bottom - hb.top, leftRight: left.right - hb.left,
      bottom: hb.bottom - bot.top, w: hb.width, h: hb.height,
    };
  }

  bind(game: Game): void {
    this.game = game;
    this.x.bind(game);
    // cache the overlay size (no layout reads in the per-frame path)
    const size = () => { this.W = this.el.hud.clientWidth || innerWidth; this.H = this.el.hud.clientHeight || innerHeight; this.measure(); };
    addEventListener('resize', size);
    this.el.hud.hidden = false;
    size();
    this.el.hud.hidden = true;
    for (let i = 0; i < 4; i++) {
      const el = document.createElement('div');
      el.className = 'jg';
      el.innerHTML = '<div class="jg-in"><b></b><small></small></div>';
      this.el.judges.appendChild(el);
      this.popups.push({ el, b: el.querySelector('b')!, s: el.querySelector('small')!, until: 0 });
    }
  }

  /** Called on every (re)start of an attempt. */
  begin(o: { practice: boolean; attempt: number; tag?: string; endless?: boolean; replay?: boolean }): void {
    const g = this.game;
    this.x.begin(o);
    this.el.hud.classList.toggle('replay', !!o.replay);
    this.practice = o.practice;
    this.domJudgements = !g.rendererDrawsJudgements;
    this.endless = !!o.endless;
    this.slowAcc = 1;
    this.stage = 0;
    this.lastM = -1;
    this.setTag(o.tag ?? '');
    this.el.badge.hidden = !o.practice;
    if (!o.practice) this.cpCount = 0;
    this.el.attempt.textContent = `ATTEMPT ${o.attempt}`;
    if (!this.insets || this.insets.w !== this.el.hud.clientWidth || this.insets.h !== this.el.hud.clientHeight) this.measure();
    pop(this.el.attempt, [{ transform: 'scale(1.35)', opacity: 0.4 }, { transform: 'scale(1)', opacity: 1 }], 200);
    if (this.last.levelId !== g.level.id || this.endless) this.layoutLevel(g.level);
    this.x.layoutHeat(g.level, !o.practice && !this.endless && !o.replay && g.kind === 'campaign');
    this.best = o.practice || this.endless ? 0 : levelProgress(g.progress, g.level.id).bestProgress;
    this.passedBest = false;
    this.el.progBest.hidden = this.best <= 0.005 || this.best >= 0.995 || o.practice;
    this.el.progBest.style.transform = `translateX(${(this.best * 100).toFixed(2)}cqw)`;
    this.el.progBest.classList.remove('passed');
    this.el.progHead.classList.remove('best');
    for (const k of ['score', 'combo', 'mult', 'hype', 'prog', 'shards', 'count'] as const) this.last[k] = -2;
    this.last.od = !this.last.od; // force refresh
    this.el.count.textContent = '';
    this.el.coach.hidden = true;
    this.coachText = '';
    for (const p of this.popups) { p.el.style.opacity = '0'; p.until = 0; }
  }

  /** Generated-mode badge (daily modifier, REMIX, endless STAGE n); created on first use. */
  private setTag(text: string): void {
    if (text === this.tagText) return;
    this.tagText = text;
    if (!this.tag) {
      if (!text) return;
      this.tag = document.createElement('div');
      this.tag.className = 'badge gen-tag';
      this.tag.id = 'genTag';
      this.el.attempt.parentElement!.appendChild(this.tag);
    }
    this.tag.hidden = !text;
    this.tag.textContent = text;
  }

  private layoutLevel(L: Level): void {
    this.last.levelId = L.id;
    if (this.endless) { this.el.marks.innerHTML = ''; return; }
    const bpb = L.song.beatsPerBar;
    const marks: string[] = [];
    L.song.sections.forEach((s, i) => {
      if (i === 0) return;
      const f = Math.min(1, xAtBeat(L.timeline, s.startBar * bpb) / L.endX);
      if (f > 0.01 && f < 0.99) marks.push(`<i class="mk mk-${s.kind}" style="left:${(f * 100).toFixed(2)}%"></i>`);
    });
    for (const o of L.objects) {
      if (o.kind === 'checkpoint') marks.push(`<i class="cpk" style="left:${((o.x / L.endX) * 100).toFixed(2)}%"></i>`);
    }
    this.el.marks.innerHTML = marks.join('');
  }

  onEvents(events: readonly SimEvent[]): void {
    this.x.onEvents(events);
    for (const e of events) {
      if (e.type === 'checkpoint' && this.practice) {
        this.cpCount++;
        this.el.cp.textContent = `· CP ${this.cpCount}`;
        pop(this.el.badge, [{ transform: 'scale(1.25)', filter: 'brightness(2)' }, { transform: 'scale(1)', filter: 'none' }], 320);
      } else if (e.type === 'overdrive' && e.on) {
        pop(this.el.hype, [{ transform: 'scale(1.12)' }, { transform: 'scale(1)' }], 380);
      }
    }
  }

  judge(grade: Grade, offsetMs: number): void {
    if (!this.domJudgements) return;
    if (grade === 'ok' && Math.abs(offsetMs) < 1e-6) return; // auto jumps from holding: no popup
    const p = this.popups[this.popIdx++ % this.popups.length];
    p.el.dataset.g = grade;
    p.b.textContent = GRADE_TEXT[grade];
    const ms = Math.round(offsetMs);
    p.s.textContent = grade === 'miss' || grade === 'off' || grade === 'perfect' ? '' : `${ms < 0 ? 'EARLY' : 'LATE'} ${Math.abs(ms)}ms`;
    p.el.style.transform = `translate3d(${this.px.toFixed(1)}px, ${this.py.toFixed(1)}px, 0)`;
    p.el.style.opacity = '1';
    p.until = performance.now() + 700;
    const inner = p.el.firstElementChild as HTMLElement;
    const rm = reducedMotion();
    try {
      inner.animate(
        rm
          ? [{ opacity: 1 }, { opacity: 1, offset: 0.7 }, { opacity: 0 }]
          : [
            { transform: 'translate(-50%, -100%) scale(1.45)', opacity: 0 },
            { transform: 'translate(-50%, calc(-100% - 6px)) scale(1)', opacity: 1, offset: 0.12 },
            { transform: 'translate(-50%, calc(-100% - 18px)) scale(1)', opacity: 1, offset: 0.65 },
            { transform: 'translate(-50%, calc(-100% - 30px)) scale(.92)', opacity: 0 },
          ],
        { duration: grade === 'perfect' ? 560 : 640, easing: 'cubic-bezier(.2,.8,.3,1)', fill: 'forwards' },
      );
    } catch { /* WAAPI unsupported */ }
  }

  /** Onboarding / new-verb prompt above the next cue's timing ring (transform-only per frame). */
  private updateCoach(v: ViewState, game: Game, s: number): void {
    const E = this.el;
    const k = v.run.status === 'running' ? game.coach : null;
    if (!k) {
      if (!E.coach.hidden) { E.coach.hidden = true; this.coachText = ''; }
      return;
    }
    if (k.text !== this.coachText) {
      this.coachText = k.text;
      E.coachText.textContent = k.text;
      const first = k.verb === 'jump';
      E.coachSub.textContent = first ? 'when the arrows meet' : k.verb === 'ring' ? 'when it lights up' : '';
      E.coach.classList.toggle('verb', !first);
      E.coach.hidden = false;
    }
    const W = this.W;
    const H = this.H;
    // just above the closing ring (same radius as the renderers draw), kept on screen:
    // it slides in from the right edge and settles onto the target as the beat arrives
    const d = Math.max(0, Math.min(2, k.beat - v.beat));
    const r = 0.62 * (1 + d);
    const half = k.verb === 'jump' ? 100 : 90;
    let x = Math.max(half, Math.min(W - half, (k.x - v.camera.x) * s + W / 2));
    let y = Math.max(96, Math.min(H - 110, H / 2 - (k.y + r + 0.25 - v.camera.y) * s));
    // never on a live judgement popup ("PERTAP"): step right of it, or above it on a narrow screen
    const now = performance.now();
    if (this.popups.some((p) => p.until > now)) {
      const PW = 92; // half a popup's width, px
      const COACH_H = 84; // prompt + sub-line
      const overlapX = Math.abs(x - this.px) < half + PW;
      const overlapY = y > this.py - 46 - 34 && y - COACH_H < this.py + 4;
      if (overlapX && overlapY) {
        const right = this.px + PW + half + 6;
        if (right <= W - half) x = right;
        else y = Math.max(96, this.py - 46 - 34 - 6);
      }
    }
    E.coach.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`;
    // on the beat: a small pop on every beat while it is up
    if (Math.floor(v.beat) !== this.lastBeatInt && !reducedMotion()) {
      pop(E.coachIn, [{ transform: 'translate(-50%, -100%) scale(1.16)' }, { transform: 'translate(-50%, -100%) scale(1)' }], 160, 'ease-out');
    }
  }

  update(v: ViewState, game: Game): void {
    const E = this.el;
    if (v.screen === 'play') addPlayTime(v.dt);
    // player anchor for judgement popups (same mapping as the renderers)
    const W = this.W;
    const H = this.H;
    const s = H / v.camera.viewH;
    // behind and above the player: never on top of it, never over the hazards ahead
    const pxs = (v.player.x - v.camera.x) * s + W / 2;
    this.px = Math.max(78, Math.min(W - 80, pxs - Math.max(46, 1.4 * s)));
    // the popup's bottom edge: a little above the player's top edge on screen, or (flipped gravity, or
    // no room under the top HUD) its top edge a little below the player's bottom edge
    const POP_H = 46;
    const head = H / 2 - (v.player.y + v.player.size - v.camera.y) * s;
    const feet = H / 2 - (v.player.y - v.camera.y) * s;
    const upright = v.player.gravity === 1;
    const above = head - 0.45 * s;
    // below: also room for the popup's 30 px float upwards as it fades
    const below = feet + 0.45 * s + POP_H + 26;
    // keep clear of the top HUD (the score column when over it) and the bottom meter
    const ins = this.insets;
    const topY = (ins ? (this.px - 90 < ins.leftRight ? ins.leftBottom : ins.top) : 104) + 6;
    const botY = (ins ? H - ins.bottom : H - 84) - 6;
    const aboveOk = above - POP_H >= topY;
    const belowOk = below <= botY;
    this.py = (upright ? aboveOk || !belowOk : !belowOk && aboveOk) ? above : below;
    this.py = Math.max(topY + POP_H, Math.min(botY, this.py));
    // live popups ride with the player (a static popup ends up on the player after a jump or a camera move)
    const now = performance.now();
    for (const p of this.popups) {
      if (p.until > now) p.el.style.transform = `translate3d(${this.px.toFixed(1)}px, ${this.py.toFixed(1)}px, 0)`;
    }

    // low tier: score/combo/meters at <=30 Hz (judgement popups, the beat ring and the coach stay per frame)
    const low = game.currentQuality === 'low';
    if (low !== this.low) { this.low = low; E.hud.classList.toggle('low', low); }
    this.slowAcc += v.dt;
    const slow = !low || this.slowAcc >= 1 / 30 || v.screen !== 'play';
    if (slow) { this.slowAcc = 0; this.updateMeters(v, game); }
    this.updateCoach(v, game, s);
    this.x.update(v);
    this.updateBeat(v, game);
  }

  private updateMeters(v: ViewState, game: Game): void {
    const L = this.last;
    const E = this.el;
    if (v.score !== L.score) { E.score.textContent = fmt(v.score); L.score = v.score; }
    if (v.combo !== L.combo) {
      E.comboNum.textContent = String(v.combo);
      E.combo.classList.toggle('hot', v.combo >= 10);
      E.combo.classList.toggle('zero', v.combo === 0);
      if (v.combo > L.combo && L.combo >= 0 && v.combo % 10 === 0) pop(E.comboNum, [{ transform: 'scale(1.5)' }, { transform: 'scale(1)' }], 220);
      L.combo = v.combo;
    }
    if (v.multiplier !== L.mult) {
      E.mult.textContent = `×${v.multiplier}`;
      E.mult.dataset.m = String(v.multiplier);
      if (L.mult > 0 && v.multiplier > L.mult) pop(E.mult, [{ transform: 'scale(1.9) rotate(-8deg)' }, { transform: 'scale(1) rotate(0)' }], 260);
      L.mult = v.multiplier;
    }
    const hype = Math.round(v.hype * 200);
    if (hype !== L.hype || v.overdrive !== L.od) {
      const fill = v.overdrive ? Math.max(0, v.overdriveLeft / 16) : v.hype;
      E.hypeFill.style.transform = `scaleX(${Math.min(1, fill).toFixed(3)})`;
      if (v.overdrive !== L.od) {
        E.hypeLabel.textContent = v.overdrive ? 'OVERDRIVE ×2' : 'HYPE';
        E.hud.classList.toggle('od', v.overdrive);
      }
      E.hype.dataset.lv = String(v.hypeLevel);
      L.hype = hype;
      L.od = v.overdrive;
    }
    if (this.endless) {
      // endless: the bar fills over the current stage, the text is the distance, the badge the stage
      const stage = game.endlessStage;
      if (stage !== this.stage) {
        if (this.stage > 0 && this.tag) pop(this.tag, [{ transform: 'scale(1.5)', filter: 'brightness(2)' }, { transform: 'scale(1)', filter: 'none' }], 420);
        this.stage = stage;
        this.setTag(game.hudTag());
      }
      const sb = (stage - 1) * CHUNK_BEATS;
      const f = Math.max(0, Math.min(1, (v.beat - sb) / CHUNK_BEATS));
      const prog = Math.floor(f * 1000);
      if (prog !== L.prog) {
        E.progFill.style.transform = `scaleX(${f.toFixed(4)})`;
        E.progHead.style.transform = `translateX(${(f * 100).toFixed(2)}cqw)`;
        L.prog = prog;
      }
      const m = Math.max(0, Math.floor(v.player.x));
      if (m !== this.lastM) { E.progText.textContent = `${m}m`; this.lastM = m; }
    }
    const prog = Math.floor(v.progress * 1000);
    if (!this.endless && prog !== L.prog) {
      E.progFill.style.transform = `scaleX(${v.progress.toFixed(4)})`;
      E.progHead.style.transform = `translateX(${(v.progress * 100).toFixed(2)}cqw)`;
      const p100 = Math.floor(v.progress * 100);
      if (Math.floor(L.prog / 10) !== p100) E.progText.textContent = `${p100}%`;
      if (!this.passedBest && this.best > 0.02 && !this.practice && v.progress > this.best + 0.002 && v.screen === 'play') {
        this.passedBest = true;
        E.progBest.classList.add('passed');
        E.progHead.classList.add('best');
        pop(E.progText, [{ transform: 'scale(1.6)', color: '#b6ff2e' }, { transform: 'scale(1)' }], 400);
      }
      L.prog = prog;
    }
    const shards = v.run.shards;
    if (shards !== L.shards) {
      const best = levelProgress(game.progress, game.level.id).shards;
      Array.from(E.pips.children).forEach((pip, i) => {
        const got = !!(shards & (1 << i));
        pip.className = got ? 'got' : best & (1 << i) ? 'had' : '';
        if (got && L.shards >= 0 && !(L.shards & (1 << i))) pop(pip, [{ transform: 'scale(2.2) rotate(45deg)' }, { transform: 'scale(1) rotate(45deg)' }], 360);
      });
      L.shards = shards;
    }
  }

  private updateBeat(v: ViewState, game: Game): void {
    const L = this.last;
    const E = this.el;
    // beat indicator: an approach ring that closes onto the core on every beat
    const phase = v.beatPhase;
    const bi = Math.floor(v.beat);
    const live = v.screen === 'play' && v.run.status === 'running' && game.frameSongTime >= game.run.state.t - 0.01; // the sim may sit one 4 ms step ahead
    if (live) {
      if (bi !== this.lastBeatInt || !this.ringAnim) {
        // the approach ring closes onto the core over one beat: a compositor animation started on
        // each beat at the current phase (the frame loop never touches its style)
        const rm = reducedMotion();
        const beatMs = 60000 / v.level.song.bpm;
        this.ringAnim?.cancel();
        try {
          this.ringAnim = E.beatRing.animate(
            [{ transform: `scale(${rm ? 1.3 : 1.75})`, opacity: 0.25 }, { transform: 'scale(1)', opacity: 1 }],
            { duration: beatMs, fill: 'forwards' },
          );
          this.ringAnim.currentTime = phase * beatMs;
        } catch {
          E.beatRing.style.transform = `scale(${(1 + (rm ? 0.3 : 0.75) * (1 - phase)).toFixed(3)})`;
          E.beatRing.style.opacity = (0.25 + 0.75 * phase).toFixed(2);
        }
      }
      if (bi !== this.lastBeatInt && v.beat >= 0) {
        const down = ((bi % v.level.song.beatsPerBar) + v.level.song.beatsPerBar) % v.level.song.beatsPerBar === 0;
        E.beatCore.dataset.down = down ? '1' : '0';
        pop(E.beatCore, [{ transform: `scale(${down ? 1.9 : 1.5})`, opacity: 1 }, { transform: 'scale(1)', opacity: 0.7 }], 180, 'ease-out');
      }
    } else if (this.ringAnim) {
      // paused, dead or counting in: the ring rests until the beat runs again
      this.ringAnim.cancel();
      this.ringAnim = null;
    }
    this.lastBeatInt = bi;
    // count-in (pause resume and practice lead-in): the song plays ahead of the sim
    let count = -1;
    if (v.screen === 'play') {
      const st = game.run.state;
      const song = game.level.song;
      const t = game.frameSongTime;
      if (st.t > 0.1 && t < st.t - 0.004) {
        const sb = ((t - song.offsetSec) * song.bpm) / 60;
        count = Math.max(0, Math.floor(st.beat + 1e-6) - Math.floor(sb));
      }
    }
    if (count !== L.count) {
      E.count.textContent = count > 0 ? String(count) : count === 0 ? 'GO' : '';
      E.count.dataset.n = String(count);
      if (count >= 0) {
        pop(E.count, [{ transform: 'scale(1.8)', opacity: 0 }, { transform: 'scale(1)', opacity: 1 }], 200);
        // through Game.playSfx: sfxVolume and mute apply
        game.playSfx({ name: 'countdown', pitch: count === 0 ? 7 : 0, gain: 0.5 });
      }
      L.count = count;
    }
  }
}
