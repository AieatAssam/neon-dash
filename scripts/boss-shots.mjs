#!/usr/bin/env node
/**
 * Boss fight screenshots (Playwright, headless Chromium): FINAL FREQUENCY at
 * the call, the answer, FORTISSIMO and the finisher, per view and quality.
 *
 *   node scripts/boss-shots.mjs [outDir]
 *
 * Env: VIEWS (portrait,landscape,phone-land,desktop), QUALITIES (low,high),
 * BEATS (comma list, default 129.5,138,196.75,243.1), FRESH=1 keeps the
 * first-run hints (a new player), PREFIX (file name prefix, default boss).
 */
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.resolve(process.argv[2] ?? path.join(root, 'test-results/boss'));
const PORT = 5187;
const BASE = `http://localhost:${PORT}`;
const VIEWS = {
  portrait: { width: 390, height: 844, mobile: true },
  landscape: { width: 844, height: 390, mobile: true },
  'phone-land': { width: 640, height: 360, mobile: true },
  desktop: { width: 1440, height: 900, mobile: false },
};
const views = (process.env.VIEWS ?? 'portrait,landscape,phone-land,desktop').split(',');
const qualities = (process.env.QUALITIES ?? 'low,high').split(',');
const beats = (process.env.BEATS ?? '129.5,138,196.75,243.1').split(',').map(Number);
const fresh = process.env.FRESH === '1';
const prefix = process.env.PREFIX ?? 'boss';

const { createServer } = await import('vite');
const server = await createServer({ root, logLevel: 'error', server: { port: PORT, strictPort: true, hmr: false, watch: null } });
await server.listen();
const browser = await chromium.launch();
mkdirSync(outDir, { recursive: true });
try {
  for (const v of views) {
    for (const q of qualities) {
      const vp = VIEWS[v];
      const ctx = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, deviceScaleFactor: 1, isMobile: vp.mobile, hasTouch: vp.mobile });
      const page = await ctx.newPage();
      const errors = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await page.addInitScript(([q, fresh]) => {
        const k = 'neon-dash:settings';
        const s = JSON.parse(localStorage.getItem(k) || '{}');
        s.quality = q; s.reducedFlash = false; s.shake = 1;
        if (!fresh) {
          s.timingGuide = 'off';
          localStorage.setItem('neon-dash:tutorial', JSON.stringify({ v: 1, learned: { jump: 1, ring: 1, flip: 1, hop: 1, jet: 1, zig: 1 } }));
        }
        localStorage.setItem(k, JSON.stringify(s));
        window.__neonGovernor = false;
      }, [q, fresh]);
      await page.route('**/src/app/main.ts*', async (route) => {
        const r = await route.fetch();
        let body = await r.text();
        if (!body.includes('render/gl')) body = 'import "/src/render/gl/index.ts";\n' + body;
        await route.fulfill({ response: r, body });
      });
      await page.goto(BASE + '/');
      await page.waitForFunction(() => !!window.__neon);
      await page.evaluate(async () => { await window.__neon.start('final-frequency'); });
      await page.waitForFunction(() => window.__neon.state().screen === 'play', null, { timeout: 30000 });
      await page.evaluate(() => window.__neon.setBot('cue'));
      for (const b of beats) {
        const t = await page.evaluate((beat) => window.__neon.game.cueTimeOfBeat(beat), b);
        const now = await page.evaluate(() => window.__neon.state().songTime);
        if (t - 1.5 > now) await page.evaluate((t) => window.__neon.seek(t), t - 1.5);
        await page.waitForFunction((t) => window.__neon.state().songTime >= t, t, { timeout: 20000 });
        const f = path.join(outDir, `${prefix}-${v}-${q}-b${b}.png`);
        await page.screenshot({ path: f });
        const hud = await page.evaluate(() => {
          const r = (sel) => { const e = document.querySelector(sel); if (!e || e.hidden) return null; const b = e.getBoundingClientRect(); return b.width ? [Math.round(b.left), Math.round(b.top), Math.round(b.right), Math.round(b.bottom)] : null; };
          return { callout: r('.callout'), boss: r('.boss'), screen: window.__neon.state().screen, bossState: window.__neon.game.run.state.boss };
        });
        console.log(path.basename(f), JSON.stringify(hud));
      }
      if (errors.length) console.log(v, q, 'page errors:', errors.slice(0, 3));
      await ctx.close();
    }
  }
} finally {
  await browser.close();
  await server.close();
}
