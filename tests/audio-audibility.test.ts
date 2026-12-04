/**
 * Every press is heard. (1) Wiring: a full level played by a noisy bot (jitter,
 * stray presses in the air, held auto-jumps) fires exactly one press tick per
 * press, all at the same gain, whatever the grade. (2) Loudness: each press
 * sound, with the engine's bus gains, beats the level-1 music in its best
 * third-octave band on the beat (the kick), in the verse, the drop and the
 * drop with the overdrive layers on.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getLevel } from '../src/levels/index';
import { cueInputs } from '../src/sim/solver';
import { Run, type InputEdge } from '../src/sim/run';
import { mulberry32 } from '../src/sim/rng';
import { timeAtBeat } from '../src/sim/timeline';
import { PRESS_GAIN, sfxFor } from '../src/app/feedback';
import { MUSIC_BUS_GAIN, renderSfxPCM, SFX_BUS_GAIN, SfxDirector } from '../src/audio/sfx';
import { SONGS } from '../src/songs/index';
import type { SimEvent } from '../src/sim/events';
import { beatSample, monoMix, renderChart } from './audio-analysis';
import { bandProfile, marginDb, mixSfx, pitched } from './sfx-audibility';

function noisyInputs(id: string, seed: number): InputEdge[] {
  const L = getLevel(id);
  const rnd = mulberry32(seed);
  const g = () => { let u = 0; for (let i = 0; i < 6; i++) u += rnd(); return u - 3; };
  const out: InputEdge[] = [];
  for (const e of cueInputs(L)) out.push({ down: e.down, t: e.t + g() * 0.03 });
  // stray presses (in the air, between cues) and a few long holds
  for (let b = 10; b < L.endBeat - 4; b += 3 + rnd() * 6) {
    const t = timeAtBeat(L.timeline, b);
    out.push({ down: true, t }, { down: false, t: t + (rnd() < 0.2 ? 0.6 : 0.06) });
  }
  return out.sort((a, b) => a.t - b.t);
}

test('every press fires exactly one press tick at one loudness (noisy bot, full level)', () => {
  let presses = 0;
  let ticks = 0;
  const grades = new Set<string>();
  for (const id of ['first-spark', 'chrome-heartbeat']) {
    for (let seed = 1; seed <= 6; seed++) {
      const L = getLevel(id);
      const run = new Run(L, { record: false });
      for (const e of noisyInputs(id, seed)) run.input(e.down, e.t);
      const events: SimEvent[] = [];
      const end = timeAtBeat(L.timeline, L.endBeat) + 0.5;
      // until the end or a death (respawning is the app's job)
      while (run.state.t < end && run.state.status === 'running') {
        run.stepN(240);
        events.push(...run.drainEvents());
      }
      for (const e of events) {
        if (e.type === 'input' && e.down) presses++;
        if (e.type === 'judge' && !e.auto) grades.add(e.grade);
        for (const c of sfxFor(e, { practice: false })) {
          if (c.name !== 'jump' || e.type !== 'input') continue;
          ticks++;
          assert.equal(c.gain, PRESS_GAIN, 'one loudness for every press');
        }
      }
    }
  }
  assert.ok(presses >= 60, `${presses} presses`);
  assert.equal(ticks, presses, 'one tick per press');
  for (const g of ['perfect', 'great', 'off']) assert.ok(grades.has(g), `the bot also produced ${g} (${[...grades]})`);
  // auto (held) jumps tick too, never silent
  const auto = sfxFor({ type: 'jump', kind: 'auto', step: 0, t: 0, x: 0, y: 0 } as SimEvent, { practice: false });
  assert.ok(auto.length === 1 && auto[0].gain >= PRESS_GAIN * 0.8);
});

test('press sounds sit clearly above the level-1 music (drop and overdrive included)', () => {
  const chart = SONGS['first-spark'];
  const r = renderChart(chart, 'low');
  const sr = r.sr;
  const m = monoMix(r);
  const od = new Float32Array(m.length);
  for (let i = 0; i < m.length; i++) {
    od[i] = m[i] + (r.hype[Math.min(r.hype.length - 1, Math.floor((i * r.hypeSr) / sr))] ?? 0) + (r.od[Math.min(r.od.length - 1, Math.floor((i * r.odSr) / sr))] ?? 0);
  }
  const chain = SFX_BUS_GAIN / MUSIC_BUS_GAIN;
  const press = { type: 'input', down: true };
  const scen: Record<string, object[]> = {
    perfect: [press, { type: 'judge', grade: 'perfect', auto: false }],
    ok: [press, { type: 'judge', grade: 'ok', auto: false }],
    'off-cue jump / air press / buffered': [press, { type: 'judge', grade: 'off', auto: false }],
    'held auto-jump': [{ type: 'jump', kind: 'auto' }, { type: 'judge', grade: 'ok', auto: true }],
    ring: [press, { type: 'ring', ring: 'jump' }, { type: 'judge', grade: 'great', auto: false }],
  };
  const cache = new Map<string, Float32Array>();
  const pcm = (n: string) => { if (!cache.has(n)) cache.set(n, renderSfxPCM(n as never, sr)); return cache.get(n)!; };
  const drop = chart.sections.find((s) => s.kind === 'drop')!;
  const margins = (evs: object[], src: Float32Array) => {
    const out: number[] = [];
    for (let b = drop.startBar * 4 + 1; b < drop.endBar * 4; b++) {
      const t = chart.offsetSec + (b * 60) / chart.bpm;
      const d = new SfxDirector();
      const parts = evs.flatMap((e) => sfxFor(e as SimEvent, { practice: false }))
        .map((c) => ({ pcm: pitched(pcm(c.name), (c.pitch ?? 0) + d.pitchFor(c.name, chart, t)), gain: c.gain * chain }));
      out.push(marginDb(bandProfile(mixSfx(parts), sr, 0), bandProfile(src, sr, beatSample(chart, b, sr))));
    }
    return out.sort((a, b) => a - b);
  };
  for (const [name, evs] of Object.entries(scen)) {
    const a = margins(evs, m);
    const o = margins(evs, od);
    assert.ok(a[0] >= 10, `${name}: drop worst beat ${a[0].toFixed(1)} dB over the music`);
    assert.ok(o[Math.floor(o.length * 0.1)] >= 4, `${name}: overdrive 10th percentile ${o[Math.floor(o.length * 0.1)].toFixed(1)} dB`);
  }
  const land = margins([{ type: 'land', impact: 9.2 }], m);
  assert.ok(land[land.length >> 1] >= 3, `landing is audible in the drop (median ${land[land.length >> 1].toFixed(1)} dB)`);
});
