/**
 * Human-like playtest bots: session simulation per level and tier.
 *
 *   npx tsx scripts/playtest.ts [--level id|all] [--tier novice|casual|skilled|expert|all]
 *                               [--players N] [--attempts M] [--seed S]
 *                               [--fast] [--validate K] [--compare-fast] [--ablate]
 *                               [--json out.json] [--md out.md]
 *
 * Default engine: every attempt is replayed through the full deterministic sim,
 * so the numbers reflect the sim's mechanics. --fast uses the per-edge survival
 * surrogate instead (quicker, but it under-predicts clears on some levels, see
 * the report). --compare-fast runs both engines on the same players.
 * --ablate adds casual-without-lapses and casual-SD-halved rows.
 * The tiers are model hypotheses, not measured humans.
 */
import { LEVELS, type LevelEntry } from '../src/levels/index';
import { TIERS, TIER_PARAMS, type Tier } from '../src/bots/human';
import { runTier, type TierResult } from '../src/bots/session';
import { buildLevelReport, renderMarkdown, renderText, type LevelReport } from '../src/bots/report';
import { writeFileSync } from 'node:fs';

interface Args {
  level: string;
  tier: string;
  players: number;
  attempts: number;
  seed: number;
  fast: boolean;
  validate: number;
  compareFast: boolean;
  ablate: boolean;
  json?: string;
  md?: string;
}

const USAGE = 'usage: npx tsx scripts/playtest.ts [--level id|all] [--tier novice|casual|skilled|expert|all] [--players N] [--attempts M] [--seed S] [--fast] [--validate K] [--compare-fast] [--ablate] [--json out.json] [--md out.md]';

function parseArgs(argv: string[]): Args {
  const a: Args = { level: 'all', tier: 'all', players: 150, attempts: 200, seed: 1, fast: false, validate: 40, compareFast: false, ablate: false };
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
      case '--validate': a.validate = intArg(k, v()); break;
      case '--fast': a.fast = true; break;
      case '--compare-fast': a.compareFast = true; break;
      case '--ablate': a.ablate = true; break;
      case '--json': a.json = v(); break;
      case '--md': a.md = v(); break;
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
  const hit = all.filter((x) => x.entry.id === sel);
  if (!hit.length) throw new Error(`unknown level ${sel}; registered: ${LEVELS.map((x) => x.id).join(', ')}`);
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

function main(): void {
  const args = parseArgs(process.argv.slice(2));
  const exact = !args.fast;
  const levels = pickLevels(args.level);
  const tiers = pickTiers(args.tier);
  const reports: LevelReport[] = [];
  for (const { entry, index } of levels) {
    const t0 = performance.now();
    const level = entry.build();
    const base = { players: args.players, attempts: args.attempts, seed: args.seed, validate: exact ? 0 : args.validate, exact };
    const results: TierResult[] = tiers.map((tier) => runTier(level, tier, base));
    const ablations: TierResult[] = [];
    if (args.ablate && tiers.includes('casual')) {
      const c = TIER_PARAMS.casual;
      ablations.push(runTier(level, 'casual', base, { ...c, lapse: 0 }, 'casual, no lapses'));
      ablations.push(runTier(level, 'casual', base, { ...c, sd: c.sd / 2 }, 'casual, SD halved'));
    }
    const popCheck: Array<{ tier: Tier; surrogate: TierResult; exact: TierResult }> = [];
    if (exact && args.compareFast) {
      for (const r of results) {
        const fast = runTier(level, r.tier, { ...base, exact: false, validate: 0 });
        popCheck.push({ tier: r.tier, surrogate: fast, exact: r });
      }
    }
    const rep = buildLevelReport(entry, index, level, results, exact ? 0 : args.validate, performance.now() - t0, ablations, popCheck);
    reports.push(rep);
    console.log(renderText(rep));
    console.log('');
  }
  const verdicts = reports.flatMap((r) => r.verdicts);
  if (args.json) {
    const meta = { ...args, exact, tiers, levels: levels.map((x) => x.entry.id) };
    writeFileSync(args.json, JSON.stringify({ meta, levels: reports }, replacer, 2));
  }
  if (args.md) {
    const generated = new Date().toISOString().slice(0, 10);
    const command = ['npx tsx scripts/playtest.ts', ...process.argv.slice(2)].join(' ');
    writeFileSync(args.md, renderMarkdown(reports, { command, players: args.players, attempts: args.attempts, seed: args.seed, validate: exact ? 0 : args.validate, exact, generated }));
  }
  console.log(`verdicts: ${verdicts.filter((v) => v.pass === true).length} pass, ${verdicts.filter((v) => v.pass === false).length} fail, ${verdicts.filter((v) => v.pass === null).length} not targeted`);
}

main();
