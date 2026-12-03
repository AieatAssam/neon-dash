/**
 * Race-ghost emphasis shared by both renderers: 0 while the ghost sits on the
 * player (within 0.3 tiles), rising to 1 by 1.2 tiles apart. The renderers map
 * it to outline alpha (0.2 -> 0.9) and fade the GHOST tag in above 0.25.
 */
export function ghostSplit(dist: number): number {
  return Math.max(0, Math.min(1, (dist - 0.3) / 0.9));
}
