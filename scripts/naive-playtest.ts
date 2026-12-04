/**
 * Naive reactive player (src/bots/naive.ts): plays without knowing the plan,
 * from what is visible, with human timing. Prints attempts to clear and where
 * and why it dies.
 *
 *   npx tsx scripts/naive-playtest.ts [ids...] [--seeds 10] [--max 20]
 */
import { getLevel } from '../src/levels/index';
import { naivePlay } from '../src/bots/naive';

const args = process.argv.slice(2);
const opt = (k: string, d: number) => { const i = args.indexOf(k); if (i < 0) return d; const v = Number(args[i + 1]); args.splice(i, 2); return v; };
const seeds = opt('--seeds', 10);
const max = opt('--max', 20);
const ids = args.length ? args : ['first-spark', 'chrome-heartbeat', 'voltage-alley'];
for (const id of ids) {
  const L = getLevel(id);
  const cleared: number[] = [];
  const deaths = new Map<string, number>();
  let n = 0;
  for (let seed = 1; seed <= seeds; seed++) {
    const r = naivePlay(L, { seed, maxAttempts: max });
    if (r.clearedAt) cleared.push(r.clearedAt);
    for (const a of r.attempts) {
      if (a.completed) continue;
      n++;
      const k = `b${Math.round(a.beat * 4) / 4} ${a.cause} (${a.near})`;
      deaths.set(k, (deaths.get(k) ?? 0) + 1);
    }
  }
  cleared.sort((a, b) => a - b);
  const med = cleared.length ? cleared[Math.floor((cleared.length - 1) / 2)] : null;
  console.log(`${id}: cleared ${cleared.length}/${seeds} players within ${max} attempts; attempts to clear: median ${med ?? '-'} [${cleared.join(',')}]; ${n} deaths`);
  for (const [k, c] of [...deaths].sort((a, b) => b[1] - a[1]).slice(0, 8)) console.log(`   ${c}x  ${k}`);
}
