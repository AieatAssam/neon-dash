/**
 * The Conductor: the boss render entity shared by both renderers. The sim only
 * knows a `boss` object (phases, strikes) plus ordinary hazards; this module
 * turns the view + boss events into a pose: where the boss floats (right side
 * of the screen, behind the lane), which baton is raised, how hurt it is.
 */
import type { SimEvent } from '../sim/events';
import type { BossObj, Level } from '../sim/level';
import type { ViewState } from './types';

export interface BossPose {
  /** World centre of the head ring and its radius (tiles). */
  x: number;
  y: number;
  r: number;
  /** 0..1 presence (slides in over 2 beats, fades after defeat). */
  alpha: number;
  phase: number;
  /** 0..1 rage (rises per phase). */
  rage: number;
  /** Baton angles (radians, 0 = pointing left, positive = tip down), length 1.4 r from the shoulder (1.05 r below the head). */
  armA: number;
  armB: number;
  /** 0..1 flash of the baton that just fired (decays). */
  fire: number;
  /** 0..1 hurt flash (decays). */
  hurt: number;
  /** Finishing blows left. */
  left: number;
  strikes: number;
  /** Seconds since defeat (null while alive). */
  dead: number | null;
  /** Eye direction toward the player (unit vector). */
  eyeX: number;
  eyeY: number;
  /** Beat-synced pulse 0..1. */
  beat: number;
}

export class BossTracker {
  private boss: BossObj | null = null;
  private levelId = '';
  private fireT = -10;
  private fireArm = 0;
  private hurtT = -10;
  private hits = 0;
  private deadAt: number | null = null;
  private serial = -1;

  /** Feed the frame's events (before pose()). */
  events(v: ViewState, events: readonly SimEvent[]): void {
    if (v.level.id !== this.levelId) {
      this.levelId = v.level.id;
      this.boss = findBoss(v.level);
    }
    if (v.runSerial !== this.serial) {
      this.serial = v.runSerial;
      this.hits = v.run.bossHits ?? 0;
      this.deadAt = null;
      this.fireT = this.hurtT = -10;
    }
    for (const e of events) {
      if (e.type === 'bossFire') {
        this.fireT = v.realTime;
        this.fireArm ^= 1;
      } else if (e.type === 'bossHit') {
        this.hurtT = v.realTime;
        this.hits = e.n;
        if (e.defeated) this.deadAt = v.realTime;
      }
    }
    // the sim state is the truth (seek, practice restore, replays): events only time the flashes
    const h = v.run.bossHits ?? 0;
    this.hits = h;
    if (this.boss) {
      if (h < this.boss.strikes) this.deadAt = null;
      else if (this.deadAt === null) this.deadAt = v.realTime - 3; // reached by a seek: already gone
    }
  }

  get active(): BossObj | null {
    return this.boss;
  }

  pose(v: ViewState): BossPose | null {
    const b = this.boss;
    if (!b) return null;
    const beat = v.beat;
    const dead = this.deadAt !== null ? v.realTime - this.deadAt : null;
    if (beat < b.fromBeat - 2 || (beat > b.toBeat + 4 && (dead === null || dead > 2.5))) return null;
    if (dead !== null && dead > 2.5) return null;
    const cam = v.camera;
    const enter = Math.max(0, Math.min(1, (beat - (b.fromBeat - 2)) / 2));
    const leave = dead === null ? Math.max(0, Math.min(1, (b.toBeat + 2 - beat) / 2)) : 1;
    const e = enter * enter * (3 - 2 * enter);
    // small enough that the coat (down to y - 2.1 r) always stays above the jump apex
    // (~3.3 tiles), and fully on screen: never a shape in the lane
    const r = Math.max(1.1, Math.min(cam.viewH * 0.11, cam.viewW * 0.1, 2.2));
    const x = cam.x + cam.viewW / 2 - r * 1.3 + (1 - e) * r * 3;
    const top = cam.y + cam.viewH / 2 - r * 1.15;
    const y = Math.min(top, Math.max(3.6 + 2.1 * r, cam.y + cam.viewH * 0.2)) + Math.sin(v.realTime * 1.3) * 0.2 - (dead !== null ? dead * dead * 3 : 0);
    let phase = 0;
    for (let i = 0; i < b.phases.length; i++) if (beat >= b.phases[i].beat) phase = i;
    const rage = b.phases.length > 1 ? phase / (b.phases.length - 1) : 0;
    const fire = Math.max(0, 1 - (v.realTime - this.fireT) / 0.25);
    const hurt = Math.max(0, 1 - (v.realTime - this.hurtT) / 0.35);
    // batons: a conductor's 4/4 pattern, one point per beat, the firing arm snaps to the lane
    const bp = v.beatPhase;
    const inBar = Math.floor(beat) % 4;
    const pat = [0.9, 0.2, -0.5, 0.4];
    const sway = pat[inBar] + (pat[(inBar + 1) % 4] - pat[inBar]) * (bp * bp * (3 - 2 * bp));
    const toLane = Math.atan2(y - (v.player.y + 0.5), x - v.player.x);
    let armA = 0.6 + sway * 0.7;
    let armB = -0.6 - sway * 0.6;
    if (fire > 0) {
      if (this.fireArm) armA = armA + (toLane - armA) * fire;
      else armB = armB + (toLane - armB) * fire;
    }
    // batons never reach down toward the lane (tip at most 0.9 r below the shoulder)
    armA = Math.max(-1.2, Math.min(0.7, armA));
    armB = Math.max(-1.2, Math.min(0.7, armB));
    const dx = v.player.x - x;
    const dy = v.player.y + 0.5 - y;
    const d = Math.hypot(dx, dy) || 1;
    return {
      x, y, r, alpha: e * leave, phase, rage, armA, armB, fire, hurt,
      left: Math.max(0, b.strikes - this.hits), strikes: b.strikes, dead,
      eyeX: dx / d, eyeY: dy / d, beat: Math.exp(-bp * 6),
    };
  }
}

export function findBoss(level: Level): BossObj | null {
  for (const o of level.objects) if (o.kind === 'boss') return o;
  return null;
}
