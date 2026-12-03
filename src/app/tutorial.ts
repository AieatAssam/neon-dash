/**
 * Onboarding: which input verbs the player has already performed (stored once,
 * across levels and sessions) and the short prompt shown for a verb the first
 * time it comes up. Pure except for the guarded storage read/write.
 */
import type { Cue } from '../sim/level';
import { loadJSON, saveJSON } from './storage';

export type Verb = 'jump' | 'ring' | 'flip' | 'hop' | 'jet' | 'zig';
export type Device = 'touch' | 'mouse' | 'key' | 'pad';

export function verbOf(action: Cue['action']): Verb {
  return action === 'tap' ? 'jump' : action;
}

interface TutorialSave { v: 1; learned: Partial<Record<Verb, number>>; hints?: Record<string, number> }

let cache: TutorialSave | null = null;

function load(): TutorialSave {
  if (cache) return cache;
  const raw = loadJSON<TutorialSave | null>('tutorial', null);
  cache = raw && typeof raw === 'object' && raw.learned && typeof raw.learned === 'object'
    ? { v: 1, learned: { ...raw.learned }, hints: raw.hints && typeof raw.hints === 'object' ? { ...raw.hints } : {} }
    : { v: 1, learned: {}, hints: {} };
  return cache;
}

export function isLearned(v: Verb): boolean {
  return !!load().learned[v];
}

/** Records a verb as performed (returns true when it was new). */
export function markLearned(v: Verb, now = Date.now()): boolean {
  const s = load();
  if (s.learned[v]) return false;
  s.learned[v] = now;
  saveJSON('tutorial', s);
  return true;
}

/** One-time HUD hints for mechanics that are not cue verbs (rail, teleport, beat blocks, twin, boss). */
export function isHintSeen(id: string): boolean {
  return !!load().hints?.[id];
}
export function markHintSeen(id: string, now = Date.now()): void {
  const s = load();
  s.hints ??= {};
  if (s.hints[id]) return;
  s.hints[id] = now;
  saveJSON('tutorial', s);
}

/** Tests / debug: forget everything (or set a state). */
export function resetTutorial(learned: Partial<Record<Verb, number>> = {}): void {
  cache = { v: 1, learned: { ...learned } };
  saveJSON('tutorial', cache);
}

/** The word for "press the button" on the device the player last used. */
export function pressWord(d: Device): string {
  return d === 'key' ? 'SPACE' : d === 'mouse' ? 'CLICK' : d === 'pad' ? 'PRESS A' : 'TAP';
}

/**
 * Prompt text for a cue whose verb is still new. The jump prompt is just the
 * press word (it sits on the timing ring, which says "when").
 */
export function promptFor(c: Pick<Cue, 'action' | 'edge'>, d: Device): string {
  const w = pressWord(d);
  const hold = d === 'key' ? 'HOLD SPACE' : d === 'pad' ? 'HOLD A' : 'HOLD';
  switch (verbOf(c.action)) {
    case 'jump': return w;
    case 'ring': return `${w} IN THE RING`;
    case 'hop': return `${w} MID-AIR`;
    case 'flip': return `${w} TO FLIP`;
    case 'jet': return c.edge === 'press' ? `${hold} TO FLY` : 'RELEASE';
    case 'zig': return c.edge === 'press' ? `${hold} ↗` : 'RELEASE ↘';
  }
  // verbs added by the gameplay wave (cue actions read by name)
  const a = String(c.action);
  if (a.includes('rail')) return c.edge === 'press' ? `${hold} ON THE RAIL` : 'RELEASE TO LAUNCH';
  if (a.includes('tele')) return `${w} TO BLINK`;
  if (a.includes('twin') || a.includes('dual')) return `${w}: BOTH JUMP`;
  if (a.includes('boss')) return `${w} TO STRIKE`;
  return w;
}
