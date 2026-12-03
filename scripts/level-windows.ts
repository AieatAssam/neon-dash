/**
 * Per-edge survival windows of a level, from the bot survival tables (each
 * judged edge shifted alone, every other edge ideal; a press moves without its
 * hold release, so hold-length precision shows up here too). Used to find
 * slack geometry to tighten and edges below the fairness minimum.
 *
 *   npx tsx scripts/level-windows.ts <id> [fromBeat] [toBeat]
 */
import { LEVELS } from '../src/levels/index';
import { levelContext } from '../src/bots/session';
import { minSurvivalWindowMs } from '../src/sim/validate';

const [id, a, b] = process.argv.slice(2);
const entry = LEVELS.find((e) => e.id === id);
if (!entry) throw new Error(`unknown level ${id}; registered: ${LEVELS.map((e) => e.id).join(', ')}`);
const level = entry.build();
const ctx = levelContext(level);
const min = minSurvivalWindowMs(level);
const from = a === undefined ? -Infinity : Number(a);
const to = b === undefined ? Infinity : Number(b);
const fmt = (v: number) => (Number.isFinite(v) ? String(Math.round(v)) : 'inf');
const bins = { below: 0, tight: 0, mid: 0, loose: 0, free: 0 };
let line = '';
ctx.plan.forEach((e, i) => {
  if (e.kind === 'tap') return;
  const s = ctx.survival.edges[i];
  const w = Math.min(-s.early, s.late);
  if (w < min - 5) bins.below++;
  else if (w < min + 20) bins.tight++;
  else if (w < min + 60) bins.mid++;
  else if (Number.isFinite(w)) bins.loose++;
  else bins.free++;
  if (e.beat < from || e.beat > to) return;
  const tag = `${e.beat}${e.kind === 'release' ? 'r' : ''}${e.action[0]}`;
  const mark = w < min - 5 ? '!' : w < min + 20 ? '*' : '';
  line += `${tag}[${fmt(s.early)},${fmt(s.late)}]${mark}${s.missKill ? '' : '~'} `;
});
console.log(`${level.name}: min window ±${min} ms. Judged edges: below ${bins.below}, tight (<min+20) ${bins.tight}, mid (<min+60) ${bins.mid}, loose ${bins.loose}, unbounded ${bins.free}`);
console.log('beat + r(elease) + action initial [early,late] ms; ! below the minimum, * tight, ~ skipping the edge does not kill');
console.log(line);
