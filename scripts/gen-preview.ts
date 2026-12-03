/**
 * ASCII preview of generated levels: block plan, cue rhythm per bar and a
 * lane view with the cue bot's path.
 *
 *   npx tsx scripts/gen-preview.ts --song voltage-alley --seed 7 --tier normal
 *   npx tsx scripts/gen-preview.ts --daily 2026-12-02
 *   npx tsx scripts/gen-preview.ts --remix acid-rain --seed 3
 *   npx tsx scripts/gen-preview.ts --endless 42 --chunks 3
 *   options: --bars 8 (limit lane view), --no-lanes, --windows (run the ±T window check)
 *
 * Lane legend: @ bot path, ^ v spikes, O saw, # solid, : glass, = laser (lit when the
 * bot passes), * ring, P pad, $ shard, | portal (letter = new mode), ~ pit, - ceiling.
 */
import { generate, type GenInfo } from '../src/gen/assemble';
import { dailyLevel, remixLevel } from '../src/gen/index';
import { EndlessStream } from '../src/gen/endless';
import { cueBotCheck, secretShards, windowCheck } from '../src/gen/verify';
import type { Level, LevelObject } from '../src/sim/level';
import { Run } from '../src/sim/run';
import { cueInputs } from '../src/sim/solver';
import { SIM_HZ } from '../src/sim/constants';
import { timeAtBeat, xAtBeat } from '../src/sim/timeline';
import { SONGS } from '../src/songs/index';
import { validateLevel } from '../src/sim/validate';

const args = process.argv.slice(2);
const opt = (k: string, d?: string) => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : d; };
const flag = (k: string) => args.includes(`--${k}`);

let level: Level;
let info: GenInfo['blocks'];
let header = '';
const t0 = performance.now();
if (opt('daily')) {
  const e = dailyLevel(opt('daily')!);
  level = e.level; info = e.info.blocks;
  header = `daily ${opt('daily')} song=${e.songId} modifier=${e.modifierLabel || 'none'} ${e.info.ms.toFixed(0)}ms repairs=${e.info.repairs} fallbacks=${e.info.fallbacks}`;
} else if (opt('remix')) {
  const e = remixLevel(opt('remix')!, +(opt('seed') ?? 1));
  level = e.level; info = e.info.blocks;
  header = `remix ${opt('remix')} seed=${opt('seed') ?? 1} tier=${e.difficultyLabel} ${e.info.ms.toFixed(0)}ms`;
} else if (opt('endless')) {
  const s = new EndlessStream(+opt('endless')!, +(opt('chunks') ?? 2));
  level = s.level; info = s.chunks.flatMap((c) => c.fills.map((bf) => ({ start: bf.spec.start, mode: bf.spec.mode, mini: bf.spec.mini, speed: bf.spec.speed, gravity: bf.spec.gravity, kind: bf.spec.kind, phrases: bf.slots.map((x) => x.phrase.id) })));
  header = `endless seed=${opt('endless')} chunks=${s.chunks.length} chunk ms=${s.chunks.map((c) => c.ms.toFixed(0)).join('/')}`;
} else {
  const song = SONGS[opt('song', 'voltage-alley')!];
  const g = generate({ id: 'preview', name: 'PREVIEW', song, seed: +(opt('seed') ?? 1), tier: (opt('tier') ?? 'normal') as 'normal' });
  level = g.level; info = g.info.blocks;
  header = `song=${song.id} seed=${opt('seed') ?? 1} tier=${opt('tier') ?? 'normal'} ${g.info.ms.toFixed(0)}ms repairs=${g.info.repairs} fallbacks=${g.info.fallbacks} distinct=${g.info.distinctPhrases}`;
}
const genMs = performance.now() - t0;
const bpb = level.song.beatsPerBar;
console.log(`${header}  (wall ${genMs.toFixed(0)} ms)`);
console.log(`objects ${level.objects.length}, cues ${level.cues.length}, end beat ${level.endBeat} (${timeAtBeat(level.timeline, level.endBeat).toFixed(1)} s)`);
const v = validateLevel(level, { playtest: false });
console.log(`validator: ${v.errors.length ? v.errors.join('; ') : 'ok'}; cue bot: ${cueBotCheck(level).reason || 'clears'}; shards via secret lines: ${secretShards(level).toString(2).padStart(3, '0')}`);
if (flag('windows')) {
  const ms = level.difficulty > 3 ? 70 : 90;
  const w = windowCheck(level, ms);
  console.log(`window check ±${ms} ms: ${w.length ? JSON.stringify(w) : 'ok'}`);
}

// ---- block plan and cue rhythm
console.log('\nblock  beat  section  mode      size  speed  phrases');
for (const b of info) {
  console.log(`${String(b.start / 16).padStart(5)}  ${String(b.start).padStart(4)}  ${b.kind.padEnd(7)}  ${(b.mode + (b.gravity ? '/g' : '')).padEnd(8)}  ${b.mini ? 'mini' : '    '}  ${b.speed.toFixed(1)}    ${b.phrases.join('  ')}`);
}
console.log('\ncue rhythm (one bar per row, 8th notes: x press, - held, s secret, o optional)');
const bars = Math.ceil(level.endBeat / bpb);
const cells: string[][] = Array.from({ length: bars }, () => Array(bpb * 2).fill('.'));
for (const c of level.cues) {
  const bar = Math.floor(c.beat / bpb), cell = Math.round((c.beat - bar * bpb) * 2);
  if (bar >= bars || cell >= bpb * 2) continue;
  if (c.edge === 'press') cells[bar][cell] = c.secret ? 's' : c.optional ? 'o' : 'x';
  else {
    const p = c.pairOf !== undefined ? level.cues[c.pairOf] : undefined;
    if (p) for (let b = p.beat + 0.5; b < c.beat - 1e-9; b += 0.5) {
      const br = Math.floor(b / bpb), ce = Math.round((b - br * bpb) * 2);
      if (br < bars && cells[br][ce] === '.') cells[br][ce] = '-';
    }
  }
}
for (let b = 0; b < bars; b++) {
  const blk = info.find((x) => x.start === b * bpb);
  console.log(`${String(b + 1).padStart(3)} ${cells[b].join('').replace(/(.{2})/g, '$1 ').trimEnd()}${blk ? `   <- ${blk.mode}${blk.mini ? ' mini' : ''} x${blk.speed}` : ''}`);
}

// ---- lane view
if (!flag('no-lanes')) {
  const COLS = 4; // columns per beat
  const ROWS = 11;
  const maxBars = +(opt('bars') ?? bars);
  const endBeat = Math.min(level.endBeat, maxBars * bpb);
  const W = Math.ceil(endBeat * COLS);
  const grid: string[][] = Array.from({ length: ROWS }, () => Array(W).fill(' '));
  const put = (beat: number, y: number, ch: string) => {
    const c = Math.floor(beat * COLS), r = ROWS - 1 - Math.floor(y);
    if (c >= 0 && c < W && r >= 0 && r < ROWS) grid[r][c] = ch;
  };
  const tl = level.timeline;
  // x -> beat (monotone)
  const beatAtX = (x: number) => { let lo = 0, hi = level.endBeat + 4; for (let i = 0; i < 40; i++) { const m = (lo + hi) / 2; if (xAtBeat(tl, m) < x) lo = m; else hi = m; } return lo; };
  for (const c of level.corridors) for (let b = c.fromBeat; b < Math.min(c.toBeat, endBeat); b += 1 / COLS) put(b, Math.min(ROWS - 1, c.ceilY), '-');
  const draw = (o: LevelObject) => {
    switch (o.kind) {
      case 'spike': put(beatAtX(o.x), o.dir === 1 ? o.y : o.y - 0.5, o.dir === 1 ? '^' : 'v'); break;
      case 'saw': put(beatAtX(o.x), o.y, 'O'); break;
      case 'ring': put(beatAtX(o.x), o.y, '*'); break;
      case 'pad': put(beatAtX(o.x), o.y, 'P'); break;
      case 'shard': put(beatAtX(o.x), o.y, '$'); break;
      case 'portal': {
        const ch = o.portal.type === 'mode' ? o.portal.mode[0].toUpperCase() : o.portal.type === 'size' ? (o.portal.mini ? 'm' : 'n') : o.portal.type === 'speed' ? '>' : 'g';
        for (let y = 0; y < ROWS; y++) put(beatAtX(o.x), y, y === 0 ? ch : '|');
        break;
      }
      case 'pit': for (let x = o.x; x < o.x + o.w; x += 0.5) put(beatAtX(x), 0, '~'); break;
      case 'block': {
        const ch = o.style === 'glass' ? ':' : '#';
        for (let x = o.x; x < o.x + o.w; x += 0.5) for (let y = o.y; y < o.y + o.h - 1e-6; y += 1) put(beatAtX(x), Math.min(y, ROWS - 1), ch);
        break;
      }
      case 'pulse': {
        for (let x = o.x; x < o.x + o.w; x += 0.5) for (let y = o.y; y < o.y + o.h - 1e-6; y += 1) put(beatAtX(x), y, '=');
        break;
      }
      default: break;
    }
  };
  for (const o of level.objects) if (o.beat < endBeat + 1) draw(o);
  // bot path
  const run = new Run(level, { record: false });
  for (const e of cueInputs(level)) run.input(e.down, e.t);
  const end = timeAtBeat(tl, endBeat);
  while (run.state.status === 'running' && run.state.t < end) {
    run.stepN(SIM_HZ / 40);
    run.drainEvents();
    const p = run.state.player;
    const size = p.mini ? 0.6 : 1;
    put(run.state.beat, p.y + size / 2, '@');
  }
  const PER = 16 * COLS; // 4 bars per row
  for (let c0 = 0; c0 < W; c0 += PER) {
    const b0 = c0 / COLS;
    let ruler = '';
    for (let c = c0; c < Math.min(W, c0 + PER); c++) ruler += c % (bpb * COLS) === 0 ? '|' : c % COLS === 0 ? "'" : ' ';
    console.log(`\nbar ${b0 / bpb + 1}  (beat ${b0})`);
    for (let r = 0; r < ROWS; r++) console.log(`${String(ROWS - 1 - r).padStart(2)} ${grid[r].slice(c0, c0 + PER).join('')}`);
    console.log(`   ${ruler}`);
  }
}
