import test from 'node:test';
import assert from 'node:assert/strict';
import { getLevel } from '../src/levels/index';
import { cueInputs } from '../src/sim/solver';
import { Run } from '../src/sim/run';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

function digest(run: Run): string {
  const s = run.state;
  return JSON.stringify([s.step, s.player, s.score, s.combo, s.counts, s.hype, s.shards, s.status, Array.from(s.used), Array.from(s.cueState)]);
}

test('same inputs give identical runs regardless of stepping granularity', () => {
  const level = getLevel('voltage-alley');
  const inputs = cueInputs(level, { offsetMs: 13 });
  const a = new Run(level);
  const b = new Run(level);
  for (const e of inputs) { a.input(e.down, e.t); b.input(e.down, e.t); }
  a.advanceTo(80);
  let t = 0;
  while (t < 80) { t += 0.0173; b.advanceTo(t); }
  assert.equal(digest(a), digest(b));
});

test('snapshot/restore reproduces the future exactly', () => {
  const level = getLevel('voltage-alley');
  const inputs = cueInputs(level);
  const run = new Run(level);
  for (const e of inputs) run.input(e.down, e.t);
  run.advanceTo(20);
  const snap = run.snapshot();
  run.advanceTo(45);
  const first = digest(run);
  run.restore(snap);
  run.advanceTo(45);
  assert.equal(digest(run), first);
});

test('sim is pure: no DOM, audio, timers or Math.random', () => {
  const dir = new URL('../src/sim/', import.meta.url).pathname;
  const files: string[] = [];
  const walk = (d: string) => { for (const f of readdirSync(d)) { const p = join(d, f); if (statSync(p).isDirectory()) walk(p); else if (p.endsWith('.ts')) files.push(p); } };
  walk(dir);
  for (const f of files) {
    const src = readFileSync(f, 'utf8');
    for (const banned of [/Math\.random/, /\bwindow\.[a-z]/, /\bdocument\.[a-z]/, /AudioContext/, /performance\.now/, /Date\.now/, /setTimeout/, /requestAnimationFrame/, /localStorage/]) {
      assert.ok(!banned.test(src), `${f} uses ${banned}`);
    }
    for (const m of src.matchAll(/from '([^']+)'/g)) assert.ok(m[1].startsWith('./'), `${f} imports ${m[1]} from outside src/sim`);
  }
});
