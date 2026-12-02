/** Print the cue-bot path of a level over a beat range: npx tsx scripts/level-path.ts <id> <from> <to> [step] */
import { getLevel } from '../src/levels/index';
import { cueInputs } from '../src/sim/solver';
import { Run } from '../src/sim/run';
import { timeAtBeat } from '../src/sim/timeline';
const [id, a, b, st] = process.argv.slice(2);
const level = getLevel(id);
const run = new Run(level, { record: false });
for (const e of cueInputs(level)) run.input(e.down, e.t);
const step = Number(st ?? 0.25);
let line = '';
for (let beat = Number(a); beat <= Number(b) + 1e-9; beat += step) {
  run.advanceTo(timeAtBeat(level.timeline, beat));
  const p = run.state.player;
  line += `${beat.toFixed(2)}:${p.y.toFixed(2)}${p.mode[0]}${p.gravity < 0 ? 'v' : ''}${run.state.status === 'dead' ? 'X' : ''} `;
}
console.log(line);
