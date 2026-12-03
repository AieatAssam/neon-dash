/**
 * Compositional proof of the phrase library (see src/gen/proof.ts): every
 * phrase, in every context it may be used in (speed, size, tempo, variant,
 * tier), must clear with the cue bot and survive every press shifted by up
 * to the tier's window. Takes ~2-3 minutes for everything.
 *
 *   npx tsx scripts/gen-proof.ts [--filter jet-] [--bpms 118,136,156] [--tiers normal,hard]
 */
import { PHRASES } from '../src/gen/patterns/index';
import { proofContexts, proofLevel } from '../src/gen/proof';
import { TIER_WINDOW_MS } from '../src/gen/assemble';
import { cueBotCheck, windowCheck } from '../src/gen/verify';
import type { Tier } from '../src/gen/types';

const args = process.argv.slice(2);
const opt = (k: string, d: string) => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : d; };
const filt = opt('filter', '');
const bpms = opt('bpms', '118,136,156').split(',').map(Number);
const tiers = opt('tiers', 'normal,hard').split(',') as Tier[];
const t0 = performance.now();
let n = 0, bad = 0, unbuilt = 0;
const fails: Record<string, string[]> = {};
for (const p of PHRASES) {
  if (filt && !p.id.includes(filt)) continue;
  for (const tier of tiers) for (const ctx of proofContexts(p)) for (const bpm of bpms) for (let v = 0; v < 4; v++) {
    const L = proofLevel({ phrase: p, speed: ctx.speed, mini: ctx.mini, bpm, variant: v, tier });
    if (L === 'skip') continue;
    n++;
    const tag = `${tier[0]}${ctx.mini ? 'm' : 'n'}${ctx.speed}@${bpm}v${v}`;
    if (!L) { unbuilt++; continue; }
    const r = cueBotCheck(L);
    if (!r.ok) { (fails[p.id] ??= []).push(`${tag}:bot ${r.reason}`); bad++; continue; }
    const w = windowCheck(L, TIER_WINDOW_MS[tier], { stopAfter: 1 });
    if (w.length) { (fails[p.id] ??= []).push(`${tag}:window ${w[0].beat}/${w[0].ms}ms`); bad++; }
  }
}
for (const [k, v] of Object.entries(fails)) console.log(k.padEnd(32), v.length, v.slice(0, 6).join(' | '));
console.log(`phrases ${PHRASES.filter((p) => !filt || p.id.includes(filt)).length}, cases ${n}, not buildable (assembler skips) ${unbuilt}, failing ${bad}, ${((performance.now() - t0) / 1000).toFixed(1)} s`);
process.exitCode = bad ? 1 : 0;
