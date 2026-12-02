/**
 * Noisy-timing bot check for every level: a simple open-loop "human" that
 * plays the main-line cues (no secrets) with gaussian timing error
 * (mean `mu` ms, deviation `sigma` ms) on every edge. Prints per-level clear
 * rates and a histogram of death beats, which is how unfair spikes are found.
 *
 *   npx tsx scripts/level-noise-check.ts                  # all levels, σ 20/35/50/75, 200 seeds
 *   npx tsx scripts/level-noise-check.ts acid-rain 24,50 300 -10   # level, sigmas, seeds, mu
 */
import { LEVELS } from '../src/levels/index';
import type { Level } from '../src/sim/level';
import { gaussian, mulberry32 } from '../src/sim/rng';
import { Run, type InputEdge } from '../src/sim/run';
import { SIM_HZ } from '../src/sim/constants';
import { timeAtBeat } from '../src/sim/timeline';

export interface NoiseResult { clears: number; runs: number; deaths: Map<number, number>; meanProgress: number }

/** Inputs for one noisy attempt. Taps last a quarter beat (cut short before the next press). */
export function noisyInputs(level: Level, sigmaMs: number, muMs: number, seed: number): InputEdge[] {
  const rand = mulberry32(seed);
  const n = () => (muMs + sigmaMs * gaussian(rand)) / 1000;
  const cues = level.cues.filter((c) => !c.secret);
  const relOf = new Map<number, number>();
  for (const c of cues) if (c.edge === 'release' && c.pairOf !== undefined) relOf.set(c.pairOf, c.id);
  const presses: Array<{ t: number; rel: number | null; tap: number }> = [];
  const noisyRel = new Map<number, number>();
  for (const c of cues) {
    if (c.edge !== 'press') continue;
    const t = c.t + n();
    const rid = relOf.get(c.id);
    let rel: number | null = null;
    if (rid !== undefined) {
      const rc = level.cues[rid];
      rel = Math.max(t + 0.03, rc.t + n());
      noisyRel.set(c.id, rel);
    }
    presses.push({ t, rel, tap: timeAtBeat(level.timeline, c.beat + 0.25) - c.t });
  }
  presses.sort((a, b) => a.t - b.t);
  const out: InputEdge[] = [];
  for (let i = 0; i < presses.length; i++) {
    const p = presses[i];
    const next = presses[i + 1]?.t ?? Infinity;
    let rel = p.rel ?? p.t + p.tap;
    rel = Math.min(rel, next - 0.008);
    if (rel <= p.t) rel = p.t + 0.004;
    out.push({ down: true, t: p.t }, { down: false, t: rel });
  }
  return out;
}

export function noiseCheck(level: Level, sigmaMs: number, seeds: number, muMs = 0): NoiseResult {
  const deaths = new Map<number, number>();
  let clears = 0;
  let prog = 0;
  const end = timeAtBeat(level.timeline, level.endBeat) + 0.5;
  for (let s = 0; s < seeds; s++) {
    const run = new Run(level, { record: false });
    for (const e of noisyInputs(level, sigmaMs, muMs, 1000 + s * 7919)) run.input(e.down, e.t);
    while (run.state.status === 'running' && run.state.t < end) {
      run.stepN(SIM_HZ);
      run.drainEvents();
    }
    prog += Math.min(1, run.state.x / level.endX);
    if (run.state.status === 'complete') clears++;
    else {
      const b = Math.floor(run.state.beat);
      deaths.set(b, (deaths.get(b) ?? 0) + 1);
    }
  }
  return { clears, runs: seeds, deaths, meanProgress: prog / seeds };
}

function fmtDeaths(d: Map<number, number>, total: number): string {
  const died = total;
  return [...d.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([b, k]) => `b${b}:${k}${died ? `(${Math.round((100 * k) / died)}%)` : ''}`)
    .join(' ');
}

const isMain = process.argv[1] && /level-noise-check/.test(process.argv[1]);
if (isMain) {
  const [only, sig, sd, mu] = process.argv.slice(2);
  const sigmas = sig ? sig.split(',').map(Number) : [20, 35, 50, 75];
  const seeds = sd ? Number(sd) : 200;
  const muMs = mu ? Number(mu) : 0;
  for (const e of LEVELS) {
    if (only && only !== 'all' && !only.split(',').includes(e.id)) continue;
    const level = e.build();
    console.log(`\n${level.name} (${e.id})`);
    for (const s of sigmas) {
      const r = noiseCheck(level, s, seeds, muMs);
      const died = r.runs - r.clears;
      console.log(`  σ=${String(s).padStart(2)} ms μ=${muMs}: clear ${((100 * r.clears) / r.runs).toFixed(1).padStart(5)}%  progress ${(100 * r.meanProgress).toFixed(0)}%  deaths ${fmtDeaths(r.deaths, died)}`);
    }
  }
}
