/**
 * HUD extras for wave 2 (owned by Hud, same rules: text only on change,
 * per-frame writes transform/opacity only, pops through WAAPI):
 *
 * - callout slot under the combo: ONE line at a time (ghost race splits,
 *   one-time hints for new mechanics). CLOSE CALL / FLAWLESS / streak tiers /
 *   flourish +score / boss hits are drawn by the renderer's single banner
 *   when the sim reports them (SIM_STYLE); the HUD only shows them as a
 *   fallback for a sim without style events, so the screen never says the
 *   same thing twice.
 * - boss HP / phase bar under the progress bar, drawn from the sim state
 *   (`RunState.boss`), so seek, practice restore, replays and ghosts agree,
 * - TWIN indicator, REPLAY state, challenge target bar,
 * - personal death heatmap marks on the progress bar.
 *
 * New sim events are matched by name, defensively: the gameplay wave may
 * name them slightly differently, and unknown ones are ignored.
 */
import type { Game } from '../app/game';
import { SIM_STYLE } from '../app/missions';
import { getProfile } from '../app/progress';
import { isHintSeen, isLearned, markHintSeen } from '../app/tutorial';
import type { SimEvent } from '../sim/events';
import type { Level } from '../sim/level';
import { xAtBeat } from '../sim/timeline';
import type { ViewState } from '../render/types';
import { $, fmt, pop, reducedMotion } from './util';

type CalloutKind = 'close' | 'flawless' | 'streak' | 'flourish' | 'race' | 'hint' | 'boss';
interface Callout { kind: CalloutKind; text: string; sub?: string; ms: number; prio: number }

/** Fallback PERFECT-streak tier names (the sim's `streak` events carry their own names). */
export const STREAK_TIERS: Array<[number, string]> = [[10, 'ON BEAT'], [25, 'IN THE POCKET'], [50, 'LOCKED IN'], [100, 'METRONOME']];

/** One-time hints for the new mechanics, keyed by a mechanic id. */
export const MECH_HINTS: Record<string, { text: string; sub: string }> = {
  rail: { text: 'RAIL', sub: 'Hold to ride it · release on the beat to launch' },
  teleport: { text: 'TELEPORT', sub: 'You blink ahead: keep the beat going' },
  beatblock: { text: 'BEAT BLOCKS', sub: 'They phase in and out on the beat' },
  twin: { text: 'TWIN', sub: 'Two runners, one tap: both jump together' },
  boss: { text: 'BOSS', sub: 'Its bolts land on the beat: jump them, then strike the rings' },
  crusher: { text: 'CRUSHERS', sub: 'They slam on the beat: pass between hits' },
  flourish: { text: 'FLOURISH · OPTIONAL', sub: 'A dim marker: tap on the beat for style points, or skip it freely' },
};

/** Mechanic id for a level object kind / portal effect the base game does not know. */
export function mechanicOf(kind: string, extra?: unknown): string | null {
  const k = kind.toLowerCase();
  if (k.includes('rail')) return 'rail';
  if (k.includes('tele')) return 'teleport';
  if (k.includes('beatblock') || k.includes('beat-block') || k.includes('phase')) return 'beatblock';
  if (k === 'portal' && extra && typeof extra === 'object') {
    const e = extra as { type?: string; mode?: string };
    if (e.type === 'twin' || e.type === 'dual' || e.mode === 'twin' || e.mode === 'dual') return 'twin';
  }
  if (k === 'boss') return 'boss';
  if (k.includes('crusher')) return 'crusher';
  return null;
}

const KNOWN_OBJ = new Set(['block', 'spike', 'saw', 'pad', 'ring', 'portal', 'shard', 'checkpoint', 'pulse', 'pit', 'deco']);

interface BossView { hp: number; maxHp: number; phase: number; phases: number; name: string }

/** The boss bar, from the sim's `RunState.boss` (null when no boss is on screen). */
export function readBoss(v: ViewState): BossView | null {
  const b = v.run.boss;
  if (!b) return null;
  return { hp: Math.max(0, b.total - b.hits), maxHp: Math.max(1, b.total), phase: b.phase, phases: b.phases, name: b.name };
}

export class HudExtras {
  private game!: Game;
  private el = {
    callout: $('callout'), calloutText: $('calloutText'), calloutSub: $('calloutSub'),
    boss: $('boss'), bossName: $('bossName'), bossFill: $('bossFill'), bossPhase: $('bossPhase'),
    target: $('target'), targetFill: $('targetFill'), targetText: $('targetText'),
    twin: $('twinBadge'), heat: $('progHeat'),
  };
  private q: Callout[] = [];
  private cur: Callout | null = null;
  private curUntil = 0;
  private streak = 0;
  private simStreak = false;
  private simFlawless = false;
  private hints: Array<{ id: string; x: number }> = [];
  private bossShown = false;
  private lastBoss = '';
  private targetScore = 0;
  private lastTarget = -1;
  private twin = false;
  private replay = false;

  bind(game: Game): void {
    this.game = game;
  }

  begin(o: { practice: boolean; replay?: boolean }): void {
    const g = this.game;
    this.q = [];
    this.cur = null;
    this.curUntil = 0;
    this.el.callout.hidden = true;
    this.streak = 0;
    this.simStreak = SIM_STYLE;
    this.simFlawless = SIM_STYLE;
    this.bossShown = false;
    this.lastBoss = '';
    this.el.boss.hidden = true;
    this.twin = false;
    this.el.twin.hidden = true;
    this.replay = !!o.replay;
    // challenge target (score to beat) for this level
    const ch = g.challenge;
    this.targetScore = ch && ch.levelId === g.level.id && !o.practice ? ch.score : 0;
    this.lastTarget = -1;
    this.el.target.hidden = !this.targetScore;
    if (this.targetScore) this.el.targetText.textContent = `${ch?.title ? ch.title : 'RIVAL'} ${fmt(this.targetScore)}`;
    // one-time hints for new mechanics: first object of each kind still unseen
    this.hints = [];
    if (!this.replay) {
      const seen = new Set<string>();
      for (const obj of g.level.objects) {
        const kind = (obj as { kind: string }).kind;
        if (KNOWN_OBJ.has(kind) && kind !== 'portal') continue;
        const m = mechanicOf(kind, (obj as { portal?: unknown }).portal);
        if (!m || seen.has(m) || isHintSeen(m)) continue;
        seen.add(m);
        this.hints.push({ id: m, x: (obj as { x: number }).x });
      }
      // beat flourishes (optional style taps) are cues, not objects; not during the very first onboarding run
      const fl = g.level.cues.find((c) => c.action === 'tap' && c.optional && !c.secret && c.edge === 'press');
      if (fl && !isHintSeen('flourish') && isLearned('jump')) this.hints.push({ id: 'flourish', x: xAtBeat(g.level.timeline, fl.beat) });
      this.hints.sort((a, b) => a.x - b.x);
    }
  }

  /** Personal death heatmap: faint marks where this level killed you most (normal mode). */
  layoutHeat(L: Level, show: boolean): void {
    const h = getProfile().deaths[L.id];
    if (!show || !h) { this.el.heat.innerHTML = ''; return; }
    const max = Math.max(...h);
    if (max < 2) { this.el.heat.innerHTML = ''; return; }
    const n = h.length;
    this.el.heat.innerHTML = h.map((c, i) => (c >= 2 ? `<i style="left:${((i / n) * 100).toFixed(2)}%;width:${(100 / n).toFixed(2)}%;opacity:${(0.18 + 0.62 * (c / max)).toFixed(2)}"></i>` : '')).join('');
  }

  private push(c: Callout): void {
    // the most important line wins; equal ones queue (at most 3 waiting)
    if (this.cur && c.prio > this.cur.prio) { this.q.unshift(this.cur); this.show(c); return; }
    if (!this.cur) { this.show(c); return; }
    this.q.push(c);
    this.q.sort((a, b) => b.prio - a.prio);
    if (this.q.length > 3) this.q.length = 3;
  }

  private show(c: Callout): void {
    this.cur = c;
    this.curUntil = performance.now() + c.ms;
    const E = this.el;
    E.callout.dataset.k = c.kind;
    E.calloutText.textContent = c.text;
    E.calloutSub.textContent = c.sub ?? '';
    E.callout.hidden = false;
    E.callout.style.opacity = '1';
    pop(E.callout, reducedMotion() ? [{ opacity: 0 }, { opacity: 1 }] : [{ transform: 'translateX(14px) skewX(-12deg)', opacity: 0 }, { transform: 'translateX(0) skewX(-12deg)', opacity: 1 }], 160, 'ease-out');
  }

  /** Ghost race split at a section boundary. */
  race(delta: number, label: string, ghostAlive: boolean): void {
    const sign = delta >= 0 ? '+' : '−';
    this.push({ kind: 'race', text: `${sign}${fmt(Math.abs(delta))} vs ${label}`, sub: ghostAlive ? '' : 'ghost is down', ms: 1600, prio: 2 });
    this.el.callout.classList.toggle('behind', delta < 0);
  }

  onEvents(events: readonly SimEvent[]): void {
    const g = this.game;
    for (const e of events) {
      const type = e.type as string;
      const x = e as unknown as Record<string, unknown>;
      if (e.type === 'judge' && !e.auto) {
        if (e.grade === 'perfect') {
          this.streak++;
          if (!this.simStreak) for (const [n, name] of STREAK_TIERS) if (this.streak === n) this.tier(n, name);
        } else this.streak = 0;
        continue;
      }
      if (e.type === 'mode') {
        const m = e.mode as string;
        const on = m === 'twin' || m === 'dual';
        if (on !== this.twin) { this.twin = on; this.el.twin.hidden = !on; if (on) pop(this.el.twin, [{ transform: 'skewX(-12deg) scale(1.5)' }, { transform: 'skewX(-12deg) scale(1)' }], 260); }
        continue;
      }
      if (type === 'twin' || type === 'dual') {
        const on = x.on !== false;
        this.twin = on;
        this.el.twin.hidden = !on;
        continue;
      }
      // the renderer banners sim style events itself: track state, show nothing twice
      const quiet = SIM_STYLE;
      const bonus = Number(x.bonus ?? x.score ?? 0);
      const plus = bonus > 0 ? `+${fmt(bonus)}` : '';
      if (type === 'closeCall' || type === 'close-call') {
        if (!quiet) this.push({ kind: 'close', text: 'CLOSE CALL', sub: plus, ms: 700, prio: 1 });
      } else if (type === 'flawless' || type === 'flawlessSection') {
        this.simFlawless = true;
        const nm = typeof x.name === 'string' ? x.name.toUpperCase() : '';
        if (!quiet) this.push({ kind: 'flawless', text: 'FLAWLESS SECTION', sub: [nm, plus].filter(Boolean).join('  '), ms: 1500, prio: 4 });
      } else if (type === 'streak' || type === 'perfectStreak') {
        this.simStreak = true;
        const n = Number(x.streak ?? x.count ?? 0);
        const name = typeof x.name === 'string' ? x.name : [...STREAK_TIERS].reverse().find(([k]) => n >= k)?.[1] ?? 'STREAK';
        if (!quiet) this.tier(n, name, plus);
      } else if (type === 'flourish' || type === 'beatFlourish') {
        if (!quiet) this.push({ kind: 'flourish', text: 'FLOURISH', sub: plus, ms: 650, prio: 1 });
      } else if (type.startsWith('boss')) {
        this.bossEvt(type, x, quiet);
      } else if (e.type === 'section') {
        // derived flawless banner when the sim does not report one: previous section had >= 4 hits, no OK/MISS/OFF
        const t = g.tracker;
        const prev = t.sections[t.sections.length - 2];
        if (!this.simFlawless && prev && prev.judged >= 4 && prev.bad === 0 && !this.replay) {
          this.push({ kind: 'flawless', text: 'FLAWLESS SECTION', sub: prev.kind.toUpperCase(), ms: 1400, prio: 4 });
        }
      }
    }
  }

  private tier(n: number, name: string, plus = ''): void {
    this.push({ kind: 'streak', text: name.toUpperCase(), sub: `${n} PERFECTS IN A ROW${plus ? `  ${plus}` : ''}`, ms: 1100, prio: 3 });
  }

  /** Boss callouts only: the bar itself is drawn from the sim state (`RunState.boss`) in update(). */
  private bossEvt(type: string, x: Record<string, unknown>, quiet: boolean): void {
    const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
    const obj = this.game.level.objects.find((o) => o.kind === 'boss' && (num(x.objId) === null || o.id === x.objId));
    const name = obj && obj.kind === 'boss' ? obj.name : '';
    if (type === 'boss') {
      const ph = num(x.phase) ?? 0;
      if (ph > 0 && !quiet) this.push({ kind: 'boss', text: typeof x.name === 'string' && x.name ? x.name.toUpperCase() : `PHASE ${ph + 1}`, sub: `PHASE ${ph + 1}`, ms: 1300, prio: 4 });
    } else if (type === 'bossHit') {
      const of = num(x.of) ?? 1;
      const n = num(x.n) ?? 0;
      if (quiet) { /* renderer banners the hit */ } else if (x.defeated === true) this.push({ kind: 'boss', text: 'BOSS DOWN', sub: name.toUpperCase(), ms: 2200, prio: 5 });
      else this.push({ kind: 'boss', text: 'HIT', sub: `${n} / ${of}`, ms: 700, prio: 2 });
      pop(this.el.boss, [{ transform: 'translateX(-4px)' }, { transform: 'translateX(4px)' }, { transform: 'none' }], 180, 'linear');
    }
  }

  update(v: ViewState): void {
    const E = this.el;
    const now = performance.now();
    if (this.cur && now >= this.curUntil) {
      const next = this.q.shift();
      if (next) this.show(next);
      else { this.cur = null; E.callout.hidden = true; }
    }
    // new-mechanic hints: about two beats before the first one arrives
    if (this.hints.length && v.screen === 'play' && v.run.status === 'running') {
      const ahead = 4 * 2.2 * v.speed;
      // hints already behind the player (a seek, a checkpoint restore) are dropped, not fired late in a burst;
      // they stay unseen so the next real first contact still gets them
      while (this.hints.length && this.hints[0].x < v.player.x - 2) this.hints.shift();
      const h = this.hints[0];
      if (h && v.player.x >= h.x - ahead) {
        this.hints.shift();
        markHintSeen(h.id);
        const m = MECH_HINTS[h.id];
        // during the boss a hint is a short flash: the fight needs the screen
        if (m) this.push({ kind: 'hint', text: m.text, sub: m.sub, ms: v.run.boss ? 1700 : 2600, prio: 6 });
      }
    }
    // boss bar
    const boss = readBoss(v);
    if (!boss) {
      if (this.bossShown) { this.bossShown = false; this.lastBoss = ''; E.boss.hidden = true; }
    } else {
      const key = `${boss.hp}|${boss.maxHp}|${boss.phase}|${boss.name}`;
      if (key !== this.lastBoss) {
        this.lastBoss = key;
        if (!this.bossShown) {
          this.bossShown = true;
          E.boss.hidden = false;
          E.bossName.textContent = boss.name.toUpperCase();
          if (!isHintSeen('boss') && !this.replay) { markHintSeen('boss'); this.push({ kind: 'hint', text: MECH_HINTS.boss.text, sub: MECH_HINTS.boss.sub, ms: 2000, prio: 6 }); }
        }
        E.bossFill.style.transform = `scaleX(${Math.max(0, Math.min(1, boss.hp / boss.maxHp)).toFixed(3)})`;
        E.bossPhase.textContent = boss.phases ? `${Math.min(boss.phases, boss.phase + 1)}/${boss.phases}` : boss.phase ? `P${boss.phase + 1}` : '';
      }
    }
    // challenge target bar
    if (this.targetScore) {
      const f = Math.min(1, v.score / this.targetScore);
      const k = Math.floor(f * 200);
      if (k !== this.lastTarget) {
        this.lastTarget = k;
        E.targetFill.style.transform = `scaleX(${f.toFixed(3)})`;
        E.target.classList.toggle('beat', v.score > this.targetScore);
      }
    }
  }
}
