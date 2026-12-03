/**
 * The phrase library: every phrase is a small parametrised DSL fragment
 * (2, 4 or 8 beats) with metadata (mode, entry/exit contract, difficulty,
 * cue rhythm, tags). See runner.ts and fitted.ts.
 */
import type { PlayMode } from '../../sim/level';
import type { Phrase } from '../types';
import { FITTED_PHRASES } from './fitted';
import { RUNNER_PHRASES } from './runner';

export const PHRASES: readonly Phrase[] = [...RUNNER_PHRASES, ...FITTED_PHRASES];

const byId = new Map(PHRASES.map((p) => [p.id, p]));
export function phrase(id: string): Phrase {
  const p = byId.get(id);
  if (!p) throw new Error(`unknown phrase ${id}`);
  return p;
}

export function phrasesFor(mode: PlayMode): Phrase[] {
  return PHRASES.filter((p) => p.mode === mode);
}

export { MODE_CEIL } from './fitted';
