/**
 * Human-like playtest bots: session simulation per level and tier.
 *
 *   npx tsx scripts/playtest.ts [--level id[,id]|all] [--tier novice|casual|skilled|expert|all]
 *                               [--players N] [--attempts M] [--seed S] [--jobs J]
 *                               [--fast] [--validate K] [--compare-fast] [--ablate] [--open-loop]
 *                               [--json out.json] [--md out.md]
 *   npx tsx scripts/playtest.ts --from-json out.json --md out.md   # re-render a saved run
 *
 * Default engine: every attempt is played in the full deterministic sim, with
 * the closed-loop steering by eye in jet and zig (src/bots/control.ts), so the
 * numbers reflect the sim's mechanics. --fast uses the open-loop per-edge
 * survival surrogate instead (quick, but unreliable: it assumes independent
 * edges and does not steer). --compare-fast runs both engines on the same players.
 * --ablate adds one-parameter ablations: casual without lapses, casual with
 * the timing SD halved, skilled without lapses, skilled open loop (no steering
 * by eye), skilled learning from failures only, skilled without fatigue, and
 * skilled with every on-grid first-sight cue anticipated (0) or timed by eye (1).
 * --open-loop turns the steering off for the main rows.
 * --jobs J runs J worker processes in parallel (one per level and tier).
 * The tiers are model hypotheses, not measured humans.
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LEVELS, type LevelEntry } from '../src/levels/index';
import { TIERS, TIER_PARAMS, type Tier, type TierParams } from '../src/bots/human';
import { runTier, type SessionOptions, type TierResult } from '../src/bots/session';
import { buildLevelReport, renderMarkdown, renderText, type LevelReport } from '../src/bots/report';

interface Args {
  level: string;
  tier: string;
  players: number;
  attempts: number;
  seed: number;
  jobs: number;
  fast: boolean;
  validate: number;
  compareFast: boolean;
  ablate: boolean;
  openLoop: boolean;
  json?: string;
  md?: string;
  /** Internal: run one unit and write its TierResult JSON here. */
  unit?: string;
  unitOut?: string;
  /** Re-render the markdown of a saved --json run without simulating. */
  fromJson?: string;
}

const USAGE = 'usage: npx tsx scripts/playtest.ts [--level id[,id]|all] [--tier novice|casual|skilled|expert|all] [--players N] [--attempts M] [--seed S] [--jobs J] [--fast] [--validate K] [--compare-fast] [--ablate] [--open-loop] [--json out.json] [--md out.md]';

function parseArgs(argv: string[]): Args {
  const a: Args = { level: 'all', tier: 'all', players: 150, attempts: 200, seed: 1, jobs: 1, fast: false, validate: 40, compareFast: false, ablate: false, openLoop: false };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    const v = () => {
      const x = argv[++i];
      if (x === undefined) throw new Error(`missing value for ${k}`);
      return x;
    };
    switch (k) {
      case '--level': a.level = v(); break;
      case '--tier': a.tier = v(); break;
      case '--players': a.players = intArg(k, v()); break;
      case '--attempts': a.attempts = intArg(k, v()); break;
      case '--seed': a.seed = intArg(k, v()); break;
      case '--jobs': a.jobs = intArg(k, v()); break;
      case '--validate': a.validate = intArg(k, v()); break;
      case '--fast': a.fast = true; break;
      case '--compare-fast': a.compareFast = true; break;
      case '--ablate': a.ablate = true; break;
      case '--open-loop': a.openLoop = true; break;
      case '--json': a.json = v(); break;
      case '--md': a.md = v(); break;
      case '--unit': a.unit = v(); break;
      case '--unit-out': a.unitOut = v(); break;
      case '--from-json': a.fromJson = v(); break;
      case '-h': case '--help':
        console.log(USAGE);
        process.exit(0);
        break;
      default: throw new Error(`unknown argument ${k}\n${USAGE}`);
    }
  }
  return a;
}

function intArg(k: string, s: string): number {
  const n = Number(s);
  if (!Number.isInteger(n) || n < 1) throw new Error(`${k} must be a positive integer`);
  return n;
}

function pickLevels(sel: string): Array<{ entry: LevelEntry; index: number }> {
  const all = LEVELS.map((entry, index) => ({ entry, index }));
  if (sel === 'all') return all;
  const ids = sel.split(',');
  const hit = all.filter((x) => ids.includes(x.entry.id));
  if (hit.length !== ids.length) throw new Error(`unknown level in ${sel}; registered: ${LEVELS.map((x) => x.id).join(', ')}`);
  return hit;
}

function pickTiers(sel: string): Tier[] {
  if (sel === 'all') return [...TIERS];
  if (!(TIERS as readonly string[]).includes(sel)) throw new Error(`unknown tier ${sel}`);
  return [sel as Tier];
}

/** JSON replacer: typed arrays to plain arrays, non-finite numbers to strings. */
function replacer(_k: string, v: unknown): unknown {
  if (ArrayBuffer.isView(v)) return Array.from(v as unknown as ArrayLike<number>);
  if (typeof v === 'number' && !Number.isFinite(v)) return String(v);
  return v;
}

function reviver(_k: string, v: unknown): unknown {
  if (v === 'Infinity') return Infinity;
  if (v === '-Infinity') return -Infinity;
  if (v === 'NaN') return NaN;
  return v;
}

/** One unit of work: a tier (or an ablation of one) on one level. */
interface Unit {
  key: string;
  level: string;
  tier: Tier;
  label: string;
  kind: 'main' | 'ablation' | 'fast';
  params: TierParams;
  opts: SessionOptions;
}

function unitsFor(args: Args): Unit[] {
  const exact = !args.fast;
  const base: SessionOptions = { players: args.players, attempts: args.attempts, seed: args.seed, validate: exact ? 0 : args.validate, exact, closedLoop: !args.openLoop };
  const out: Unit[] = [];
  const tiers = pickTiers(args.tier);
  for (const { entry } of pickLevels(args.level)) {
    const id = entry.id;
    const add = (tier: Tier, label: string, kind: Unit['kind'], params: TierParams, opts: SessionOptions) =>
      out.push({ key: `${id}|${label}|${kind}`, level: id, tier, label, kind, params, opts });
    for (const t of tiers) add(t, t, 'main', TIER_PARAMS[t], base);
    if (args.ablate && tiers.includes('casual')) {
      const c = TIER_PARAMS.casual;
      add('casual', 'casual, no lapses', 'ablation', { ...c, lapse: 0 }, base);
      add('casual', 'casual, SD halved', 'ablation', { ...c, sd: c.sd / 2 }, base);
    }
    if (args.ablate && tiers.includes('skilled')) {
      const k = TIER_PARAMS.skilled;
      add('skilled', 'skilled, no lapses', 'ablation', { ...k, lapse: 0 }, base);
      if (exact) add('skilled', base.closedLoop ? 'skilled, open loop' : 'skilled, closed loop', 'ablation', k, { ...base, closedLoop: !base.closedLoop });
      add('skilled', 'skilled, learns from failures only', 'ablation', k, { ...base, learnPass: 0 });
      add('skilled', 'skilled, no fatigue', 'ablation', { ...k, fatigue: false }, base);
      add('skilled', 'skilled, first sight anticipated', 'ablation', { ...k, firstSightByEye: 0 }, base);
      add('skilled', 'skilled, first sight by eye', 'ablation', { ...k, firstSightByEye: 1 }, base);
    }
    if (exact && args.compareFast) for (const t of tiers) add(t, t, 'fast', TIER_PARAMS[t], { ...base, exact: false, validate: 0 });
  }
  return out;
}

const levelCache = new Map<string, ReturnType<LevelEntry['build']>>();
function levelOf(id: string) {
  let l = levelCache.get(id);
  if (!l) { l = LEVELS.find((e) => e.id === id)!.build(); levelCache.set(id, l); }
  return l;
}

function runUnit(u: Unit): TierResult {
  return runTier(levelOf(u.level), u.tier, u.opts, u.params, u.label);
}

/** Run units in J child processes (longest first), each writing its result as JSON. */
async function runParallel(units: Unit[], jobs: number, argv: string[]): Promise<Map<string, TierResult>> {
  const dir = mkdtempSync(join(tmpdir(), 'playtest-'));
  const results = new Map<string, TierResult>();
  // rough cost order: weak tiers on late levels take the most attempts
  const cost = (u: Unit) => (LEVELS.findIndex((e) => e.id === u.level) + 1) * (4 - TIERS.indexOf(u.tier));
  const queue = [...units].sort((a, b) => cost(b) - cost(a));
  let k = 0;
  const worker = async (): Promise<void> => {
    while (queue.length) {
      const u = queue.shift()!;
      const file = join(dir, `u${k++}.json`);
      await new Promise<void>((resolve, reject) => {
        const child = spawn(process.execPath, [...process.execArgv, process.argv[1], ...argv, '--unit', u.key, '--unit-out', file], { stdio: ['ignore', 'ignore', 'inherit'] });
        child.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`unit ${u.key} exited ${code}`))));
      });
      results.set(u.key, JSON.parse(readFileSync(file, 'utf8'), reviver) as TierResult);
      process.stderr.write(`  done ${u.key} (${results.size}/${units.length})\n`);
    }
  };
  await Promise.all(Array.from({ length: Math.min(jobs, units.length) }, worker));
  return results;
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const args = parseArgs(argv);
  if (args.fromJson) {
    const saved = JSON.parse(readFileSync(args.fromJson, 'utf8'), reviver) as { meta: Args & { exact: boolean; command?: string; generated?: string }; levels: LevelReport[] };
    const m = saved.meta;
    if (!args.md) throw new Error('--from-json needs --md');
    writeFileSync(args.md, renderMarkdown(saved.levels, { command: m.command ?? 'npx tsx scripts/playtest.ts', players: m.players, attempts: m.attempts, seed: m.seed, validate: m.exact ? 0 : m.validate, exact: m.exact, generated: m.generated ?? new Date().toISOString().slice(0, 10) }));
    return;
  }
  const units = unitsFor(args);
  if (args.unit) {
    const u = units.find((x) => x.key === args.unit);
    if (!u || !args.unitOut) throw new Error(`unknown unit ${args.unit}`);
    writeFileSync(args.unitOut, JSON.stringify(runUnit(u), replacer));
    return;
  }
  const exact = !args.fast;
  // the command as shown in the report: without --json (a local path)
  const shown = argv.filter((x, i) => x !== '--json' && argv[i - 1] !== '--json');
  const t0 = performance.now();
  let results: Map<string, TierResult>;
  if (args.jobs > 1 && units.length > 1) results = await runParallel(units, args.jobs, argv);
  else {
    results = new Map();
    for (const u of units) results.set(u.key, runUnit(u));
  }
  const reports: LevelReport[] = [];
  for (const { entry, index } of pickLevels(args.level)) {
    const mine = units.filter((u) => u.level === entry.id);
    const main = mine.filter((u) => u.kind === 'main').map((u) => results.get(u.key)!);
    const ablations = mine.filter((u) => u.kind === 'ablation').map((u) => results.get(u.key)!);
    const popCheck = mine.filter((u) => u.kind === 'fast').map((u) => ({
      tier: u.tier, surrogate: results.get(u.key)!, exact: main.find((r) => r.tier === u.tier)!,
    }));
    const wall = mine.reduce((s, u) => s + results.get(u.key)!.wallMs, 0);
    const rep = buildLevelReport(entry, index, levelOf(entry.id), main, exact ? 0 : args.validate, wall, ablations, popCheck);
    reports.push(rep);
    console.log(renderText(rep));
    console.log('');
  }
  const verdicts = reports.flatMap((r) => r.verdicts);
  if (args.json) {
    const meta = { ...args, exact, levels: reports.map((r) => r.id), command: ['npx tsx scripts/playtest.ts', ...shown].join(' '), generated: new Date().toISOString().slice(0, 10) };
    writeFileSync(args.json, JSON.stringify({ meta, levels: reports }, replacer, 2));
  }
  if (args.md) {
    const generated = new Date().toISOString().slice(0, 10);
    const command = ['npx tsx scripts/playtest.ts', ...shown].join(' ');
    writeFileSync(args.md, renderMarkdown(reports, { command, players: args.players, attempts: args.attempts, seed: args.seed, validate: exact ? 0 : args.validate, exact, generated }));
  }
  console.log(`verdicts: ${verdicts.filter((v) => v.pass === true).length} pass, ${verdicts.filter((v) => v.pass === false).length} fail, ${verdicts.filter((v) => v.pass === null).length} not run; wall ${(performance.now() - t0) / 1000 | 0} s`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
