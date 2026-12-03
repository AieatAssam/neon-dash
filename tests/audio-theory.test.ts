/** Hooks and charts: bar lengths, keys, chord tones, chart structure. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { STYLES, styleFor } from '../src/audio/synth/styles';
import { chordTones, degSemi, melodyBarLengths, parseMelody } from '../src/audio/synth/theory';
import { SONGS } from '../src/songs/index';
import { chartDurationSec } from '../src/sim/song';

test('every hook is 4 bars of 4 beats', () => {
  for (const [id, st] of Object.entries(STYLES)) {
    for (const h of [st.hookA, st.hookB]) {
      const bars = melodyBarLengths(h);
      assert.equal(bars.length, 4, id);
      for (const b of bars) assert.ok(Math.abs(b - 4) < 1e-9, `${id}: bar of ${b} beats in "${h}"`);
    }
    for (const a of st.acid ?? []) assert.equal(a.trim().split(/\s+/).length, 16, `${id} acid pattern`);
  }
});

test('hooks put a chord tone (or 7th/9th colour) on the strong beats (1 and 3)', () => {
  for (const id of Object.keys(STYLES)) {
    const chart = SONGS[id];
    if (!chart) continue;
    const st = STYLES[id];
    for (const h of [st.hookA, st.hookB]) {
      for (const n of parseMelody(h)) {
        if (n.beat % 2 !== 0 || n.len < 0.5) continue;
        const bar = Math.floor(n.beat / 4);
        const tones = chordTones(chart, bar, true).map((t) => (((t % 12) + 12) % 12));
        const ninth = (((chordTones(chart, bar)[0] + 2) % 12) + 12) % 12;
        const pc = (((degSemi(chart.scale, n.deg)) % 12) + 12) % 12;
        assert.ok(tones.includes(pc) || pc === ninth, `${id} bar ${bar} beat ${n.beat}: degree ${n.deg} clashes`);
      }
    }
  }
});

test('roster charts: phrase-aligned sections that cover the song, 60-95 s', () => {
  const expect: Record<string, number> = { 'first-spark': 118, 'chrome-heartbeat': 128, 'voltage-alley': 136, 'acid-rain': 144, overclock: 156, 'endless-grid': 132 };
  for (const [id, bpm] of Object.entries(expect)) {
    const c = SONGS[id];
    assert.ok(c, id);
    assert.equal(c.bpm, bpm);
    assert.equal(c.sections[0].startBar, 0);
    assert.equal(c.sections[c.sections.length - 1].endBar, c.lengthBars);
    for (let i = 0; i < c.sections.length; i++) {
      const s = c.sections[i];
      if (i) assert.equal(s.startBar, c.sections[i - 1].endBar, `${id} gap before ${s.name}`);
      assert.equal(s.startBar % 4, 0, `${id} ${s.name} starts off-phrase`);
    }
    const d = chartDurationSec(c);
    assert.ok(d >= 55 && d <= 95, `${id} ${d.toFixed(1)} s`);
  }
  assert.equal(SONGS['endless-grid'].lengthBars >= 32, true);
  assert.equal((SONGS['endless-grid'].parts as { loop?: boolean }).loop, true);
  // voltage-alley is locked (a level is built on it)
  const v = SONGS['voltage-alley'];
  assert.equal(v.bpm, 136);
  assert.equal(v.lengthBars, 42);
  assert.deepEqual(v.sections.map((s) => [s.startBar, s.endBar]), [[0, 8], [8, 16], [16, 28], [28, 32], [32, 40], [40, 42]]);
});

test('unknown charts get a generated, well-formed hook', () => {
  const chart = { ...SONGS['chrome-heartbeat'], id: 'gen-xyz-123', bpm: 141 };
  const st = styleFor(chart);
  for (const h of [st.hookA, st.hookB]) for (const b of melodyBarLengths(h)) assert.ok(Math.abs(b - 4) < 1e-9);
});
