#!/usr/bin/env node
/**
 * Renderer performance + screenshot harness (Playwright, headless Chromium).
 *
 *   node scripts/perf-render.mjs              # perf table: every tier, with/without 6x CPU throttle
 *   node scripts/perf-render.mjs shots [dir]  # screenshots: intro/drop/overdrive/death/complete x 3 viewports
 *   node scripts/perf-render.mjs all [dir]
 *
 * Env: BASE_URL (default http://localhost:5181; a Vite dev server is started on
 * 5181 if nothing answers), LEVEL (default: first level), BEAT (perf: start
 * beat, default the first drop), SECONDS (sample
 * length per run, default 6), TIERS (comma list, default low,med,high,ultra),
 * VIEWS (shots: comma list of portrait,landscape,desktop), SHOT_QUALITY (default high).
 *
 * Headless Chromium renders WebGL with SwiftShader (CPU), so absolute frame
 * times of the WebGL tiers are NOT representative of a GPU. Draw calls,
 * instances and JS time per frame are hardware independent and are the
 * numbers to compare. The WebGL renderer is registered by src/render/gl; if
 * main.ts does not import it yet, this script injects the import.
 */
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BASE = process.env.BASE_URL ?? 'http://localhost:5181';
const SECONDS = Number(process.env.SECONDS ?? 6);
const TIERS = (process.env.TIERS ?? 'low,med,high,ultra').split(',');
const mode = process.argv[2] ?? 'perf';
const outDir = path.resolve(root, process.argv[3] ?? 'docs/media');

async function up() {
  try {
    const r = await fetch(BASE);
    return r.ok;
  } catch {
    return false;
  }
}

/**
 * Start our own Vite server without HMR / file watching, so edits made by
 * other people while a measurement runs cannot reload the page.
 */
async function ensureServer() {
  if (process.env.BASE_URL && (await up())) return null;
  const { createServer } = await import('vite');
  const port = Number(new URL(BASE).port || 5181);
  const server = await createServer({ root, logLevel: 'error', server: { port, strictPort: true, hmr: false, watch: null } });
  await server.listen();
  return { kill: () => server.close() };
}

async function newPage(browser, { width, height, quality, mobile = false, governor = false, clean = false }) {
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1, isMobile: mobile, hasTouch: mobile });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.addInitScript(([q, gov, clean]) => {
    try {
      const k = 'neon-dash:settings';
      const s = JSON.parse(localStorage.getItem(k) || '{}');
      s.quality = q;
      s.reducedFlash = false;
      s.shake = 1;
      // screenshots: a returning player (no first-run prompt, no timing rings)
      if (clean) {
        s.timingGuide = 'off';
        localStorage.setItem('neon-dash:tutorial', JSON.stringify({ v: 1, learned: { jump: 1, ring: 1, flip: 1, hop: 1, jet: 1, zig: 1 } }));
      }
      localStorage.setItem(k, JSON.stringify(s));
    } catch { /* ignore */ }
    if (!gov) window.__neonGovernor = false;
  }, [quality, governor, clean]);
  await page.route('**/src/app/main.ts*', async (route) => {
    const r = await route.fetch();
    let body = await r.text();
    if (!body.includes('render/gl')) body = 'import "/src/render/gl/index.ts";\n' + body;
    await route.fulfill({ response: r, body });
  });
  await page.goto(BASE + '/');
  await page.waitForFunction(() => !!window.__neon);
  return { ctx, page, errors };
}

async function startLevel(page, bot = true) {
  const level = process.env.LEVEL;
  await page.evaluate(async (id) => { await window.__neon.start(id || undefined); }, level ?? null);
  await page.waitForFunction(() => window.__neon.state().screen === 'play', null, { timeout: 30000 });
  if (bot) await page.evaluate(() => window.__neon.setBot('cue'));
}

/** Sample frame times and renderer stats for `seconds` of real time. */
async function sample(page, seconds) {
  return page.evaluate(async (sec) => {
    const g = window.__neon.game;
    const r = g.renderer;
    const dts = [];
    const js = [];
    const calls = [];
    const inst = [];
    let last = performance.now();
    let deaths = 0;
    const t0 = last;
    await new Promise((resolve) => {
      const tick = () => {
        const now = performance.now();
        dts.push(now - last);
        last = now;
        const s = r.stats ? r.stats() : null;
        if (s) {
          js.push(s.jsMs);
          calls.push(s.drawCalls);
          inst.push(s.instances);
        }
        if (g.screen === 'dead') deaths++;
        if (now - t0 < sec * 1000) requestAnimationFrame(tick);
        else resolve();
      };
      requestAnimationFrame(tick);
    });
    const q = (a, p) => {
      const s = [...a].sort((x, y) => x - y);
      return s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))] : 0;
    };
    const avg = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);
    const st = r.stats ? r.stats() : {};
    return {
      kind: r.kind, frames: dts.length, p50: q(dts, 0.5), p95: q(dts, 0.95), p99: q(dts, 0.99),
      fps: 1000 / avg(dts), jsAvg: avg(js), jsP95: q(js, 0.95), calls: Math.round(avg(calls)), callsMax: Math.max(0, ...calls),
      inst: Math.round(avg(inst)), resScale: st.resScale, bloom: st.bloomLevels, budget: st.particleBudget, deaths,
    };
  }, seconds);
}

async function perf(browser) {
  const rows = [];
  const configs = [];
  for (const q of TIERS) for (const thr of [1, 6]) configs.push({ q, thr, width: 844, height: 390 });
  // the explicit low-tier requirement: Canvas 2D on a 360x640 phone, unthrottled and at 6x CPU throttle
  if (TIERS.includes('low')) for (const thr of [1, 6]) configs.push({ q: 'low', thr, width: 360, height: 640, mobile: true });
  for (const c of configs) {
    const { ctx, page, errors } = await newPage(browser, { width: c.width, height: c.height, quality: c.q, mobile: c.mobile });
    const cdp = await ctx.newCDPSession(page);
    await startLevel(page, true);
    // jump into the first drop (the busiest part), or to BEAT
    await page.evaluate((at) => {
      const L = window.__neon.game.level;
      const s = L.song.sections.find((x) => x.kind === 'drop') ?? L.song.sections[0];
      const beat = Number.isFinite(at) ? at : s.startBar * L.song.beatsPerBar;
      window.__neon.seek(L.song.offsetSec + (beat * 60) / L.song.bpm + 0.2);
    }, Number(process.env.BEAT ?? NaN));
    await page.waitForTimeout(600);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: c.thr });
    const r = await sample(page, SECONDS);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
    rows.push({ tier: c.q, throttle: `${c.thr}x`, viewport: `${c.width}x${c.height}`, ...r, errors: errors.length });
    await ctx.close();
  }
  console.log('\nRenderer perf (headless Chromium; WebGL = SwiftShader software GL, so WebGL ms are CPU-bound, not GPU numbers)');
  console.log('tier  thr viewport  renderer  frames  p50ms  p95ms  p99ms   fps  js avg/p95 ms  draws(max)  instances  res  bloom  budget');
  for (const r of rows) {
    console.log(
      `${r.tier.padEnd(5)} ${r.throttle.padStart(3)} ${r.viewport.padEnd(9)} ${String(r.kind).padEnd(9)} ${String(r.frames).padStart(6)} ${r.p50.toFixed(1).padStart(6)} ${r.p95.toFixed(1).padStart(6)} ${r.p99.toFixed(1).padStart(6)} ${r.fps.toFixed(0).padStart(5)} ${(r.jsAvg.toFixed(2) + '/' + r.jsP95.toFixed(2)).padStart(14)} ${(r.calls + '(' + r.callsMax + ')').padStart(11)} ${String(r.inst).padStart(10)} ${String(r.resScale?.toFixed?.(2) ?? '-').padStart(4)} ${String(r.bloom ?? '-').padStart(6)} ${String(r.budget ?? '-').padStart(7)}${r.errors ? '  ERRORS ' + r.errors : ''}`,
    );
  }
  return rows;
}

async function shots(browser) {
  mkdirSync(outDir, { recursive: true });
  const views = [
    { name: 'portrait', width: 390, height: 844, mobile: true },
    { name: 'landscape', width: 844, height: 390, mobile: true },
    { name: 'desktop', width: 1440, height: 900, mobile: false },
  ];
  const quality = process.env.SHOT_QUALITY ?? 'high';
  const only = process.env.VIEWS ? process.env.VIEWS.split(',') : null;
  const files = [];
  for (const vp of views) {
    if (only && !only.includes(vp.name)) continue;
    const { ctx, page, errors } = await newPage(browser, { ...vp, quality, clean: true });
    const snap = async (moment, hideUi = false) => {
      if (hideUi) await page.addStyleTag({ content: '.screen.results{display:none!important}' });
      const f = path.join(outDir, `render-${moment}-${vp.name}.png`);
      await page.screenshot({ path: f });
      files.push(f);
    };
    const timeOfBeat = (b) => page.evaluate((beat) => window.__neon.game.cueTimeOfBeat(beat), b);
    await startLevel(page, true);
    await page.waitForTimeout(3500);
    await snap('intro');
    // drop
    const dropBeat = await page.evaluate(() => {
      const L = window.__neon.game.level;
      const s = L.song.sections.find((x) => x.kind === 'drop') ?? L.song.sections[1];
      return s.startBar * L.song.beatsPerBar;
    });
    const tDrop = await timeOfBeat(dropBeat);
    await page.evaluate((t) => window.__neon.seek(t - 0.6), tDrop);
    await page.waitForTimeout(1500);
    await snap('drop');
    // overdrive: top the hype meter up so the next PERFECT triggers it in real time, then shoot mid-overdrive
    // (a run that is already in overdrive is let out of it first, so the shot is not taken as it ends)
    await page.waitForFunction(() => !window.__neon.state().overdrive, null, { timeout: 15000 }).catch(() => {});
    await page.evaluate(() => { window.__neon.game.run.state.hype = 0.999; });
    await page.waitForFunction(() => window.__neon.state().overdrive || window.__neon.state().screen !== 'play', null, { timeout: 15000 }).catch(() => {});
    if ((await page.evaluate(() => window.__neon.state().overdrive))) {
      await page.waitForTimeout(900);
      await snap('overdrive');
    }
    // complete
    const tEnd = await page.evaluate(() => window.__neon.game.cueTimeOfBeat(window.__neon.game.level.endBeat));
    await page.evaluate((t) => window.__neon.seek(t - 1.2), tEnd);
    await page.waitForFunction(() => window.__neon.state().screen === 'complete', null, { timeout: 15000 }).catch(() => {});
    await page.waitForTimeout(900);
    await snap('complete', true);
    // death: fresh attempt without the bot
    await page.evaluate(() => { window.__neon.setBot(null); window.__neon.menu(); });
    try {
      await startLevel(page, false);
      await page.waitForFunction(() => window.__neon.state().screen === 'dead', null, { timeout: 30000 });
      await page.waitForTimeout(110);
      await snap('death');
    } catch (e) {
      console.log(vp.name, 'death shot skipped:', e.message.split('\n')[0], await page.evaluate(() => window.__neon.state().screen));
    }
    if (errors.length) console.log(vp.name, 'page errors:', errors.slice(0, 5));
    await ctx.close();
  }
  console.log('screenshots:\n' + files.join('\n'));
}

const server = await ensureServer();
const browser = await chromium.launch();
try {
  if (mode === 'perf' || mode === 'all') await perf(browser);
  if (mode === 'shots' || mode === 'all') await shots(browser);
} finally {
  await browser.close();
  server?.kill();
}
