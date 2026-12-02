/**
 * Authoring report for one or more levels: validation, cue bot, solver
 * (main line and each shard), density, tightest survival windows and a quick
 * noisy-bot clear rate.  npx tsx scripts/level-report.ts <id[,id]> [sigmas] [seeds]
 */
import { LEVELS } from '../src/levels/index';
import { cueInputs, cueSurvivalWindows, playInputs, solve } from '../src/sim/solver';
import { minSurvivalWindowMs, validateLevel } from '../src/sim/validate';
import { noiseCheck } from './level-noise-check';

const [ids, sig, sd] = process.argv.slice(2);
const sigmas = (sig ?? '35,50').split(',').map(Number);
const seeds = Number(sd ?? 100);
for (const e of LEVELS) {
  if (ids && ids !== 'all' && !ids.split(',').includes(e.id)) continue;
  const level = e.build();
  const rep = validateLevel(level, { playtest: false });
  const cue = playInputs(level, cueInputs(level)).state;
  const req = level.cues.filter((c) => !c.optional && c.edge === 'press').length;
  const allJudged = level.cues.filter((c) => !c.secret).length;
  const secs = (level.endBeat * 60) / level.song.bpm;
  console.log(`\n== ${level.name} (${e.id}) ${secs.toFixed(1)} s, ${level.objects.length} objects, cues ${level.cues.length} (judged main line ${allJudged}, required presses ${req}, ${(req / level.endBeat).toFixed(2)}/beat)`);
  console.log(`  cue bot: ${cue.status} at beat ${cue.beat.toFixed(2)} ${cue.deathCause ?? ''} obj ${cue.deathObj} ${JSON.stringify(cue.counts)} shards ${cue.shards}`);
  if (cue.deathObj >= 0) console.log('  died on', JSON.stringify(level.objects[cue.deathObj]));
  for (const er of rep.errors) console.log('  ERROR:', er);
  for (const w of rep.warnings) console.log('  warn:', w);
  if (cue.status !== 'complete') continue;
  const sol = solve(level);
  const shardSol = [0, 1, 2].map((i) => solve(level, { requireShards: [i], grid: 8 }));
  console.log(`  solver: ${sol.ok ? 'CLEARS' : 'FAILS at ' + sol.bestBeat.toFixed(2)}; shards ${shardSol.map((s, i) => `${i}:${s.ok ? 'ok' : 'FAIL@' + s.bestBeat.toFixed(1)}`).join(' ')}`);
  const minWin = minSurvivalWindowMs(level);
  const ws = cueSurvivalWindows(level).map((w) => ({ ...w, min: Math.min(-w.earlyMs, w.lateMs) })).sort((a, b) => a.min - b.min);
  console.log(`  windows: min ${ws[0]?.min} ms (target ±${minWin}); tight: ${ws.filter((w) => w.min < minWin + 15).slice(0, 12).map((w) => `${w.beat}(${w.earlyMs}/+${w.lateMs})`).join(' ')}`);
  for (const s of sigmas) {
    const r = noiseCheck(level, s, seeds);
    const died = r.runs - r.clears;
    const top = [...r.deaths.entries()].sort((a, b) => b[1] - a[1]).slice(0, 7).map(([b, k]) => `b${b}:${Math.round((100 * k) / Math.max(1, died))}%`).join(' ');
    console.log(`  σ=${s}: clear ${((100 * r.clears) / r.runs).toFixed(0)}% prog ${(100 * r.meanProgress).toFixed(0)}%  deaths ${top}`);
  }
}
