/** Validate every level: authoring rules, cue bot, reference solver. Usage: npm run verify-levels */
import { LEVELS } from '../src/levels/index';
import { validateLevel } from '../src/sim/validate';
import { solve, cueInputs, playInputs } from '../src/sim/solver';

let bad = 0;
for (const e of LEVELS) {
  const level = e.build();
  const rep = validateLevel(level);
  const sol = solve(level);
  const cue = playInputs(level, cueInputs(level)).state;
  const secs = (level.endBeat * 60) / level.song.bpm;
  console.log(`\n${level.name} (${level.id}) ${secs.toFixed(1)} s, ${level.objects.length} objects, ${level.cues.length} cues`);
  console.log(`  cue bot: ${cue.status} at beat ${cue.beat.toFixed(2)} ${cue.deathCause ?? ''} obj ${cue.deathObj} ${JSON.stringify(cue.counts)} score ${cue.score}`);
  if (cue.deathObj >= 0) console.log('  died on', JSON.stringify(level.objects[cue.deathObj]));
  console.log(`  solver: ${sol.ok ? 'CLEARS' : 'FAILS'} nodes ${sol.nodes} best beat ${sol.bestBeat.toFixed(2)} deviations ${sol.deviations}`);
  for (const w of rep.warnings) console.log('  warn:', w);
  for (const er of rep.errors) console.log('  ERROR:', er);
  if (rep.errors.length || !sol.ok) bad++;
}
process.exit(bad ? 1 : 0);
