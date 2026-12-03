/**
 * Wave 2 meta suite: ghost racing (record -> reload -> race, replay determinism,
 * WATCH REPLAY), missions, daily quest rotation, share card PNG, challenge links
 * parsed on boot, v2 -> v3 save migration, storage disabled, and layouts of the
 * new screens at four viewports. Screenshots go to docs/media/wave2-ui-*.png
 * when SHOTS=1.
 * Run: `PW_PREVIEW=1 PORT=5184 npx playwright test layout-tests/wave2.spec.ts`
 */
import { test, expect, type Page } from '@playwright/test';

type S = Record<string, any>;

async function boot(page: Page, errors: string[], init?: () => void, path = '/') {
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  if (init) await page.addInitScript(init);
  await page.goto(path);
  await page.waitForFunction(() => !!(window as any).__neon);
}

/** Skip tutorials so prompts never cover the screens under test. */
const learned = () => {
  if (sessionStorage.getItem('seeded')) return;
  sessionStorage.setItem('seeded', '1');
  localStorage.setItem('neon-dash:tutorial', JSON.stringify({ v: 1, learned: { jump: 1, ring: 1, flip: 1, hop: 1, jet: 1, zig: 1 }, hints: { flourish: 1 } }));
};

/** Wait until the run is past the count-in (seek is a no-op before that). */
const live = (page: Page) => page.waitForFunction(() => { const s = (window as any).__neon.state(); return s.screen === 'play' && s.simTime > 0.2; }, null, { timeout: 20000 });

/** The run completed and the results screen is up. */
async function done(page: Page) {
  await page.waitForFunction(() => (window as any).__neon.state().screen === 'complete', null, { timeout: 20000 });
  await expect(page.locator('#results')).toBeVisible({ timeout: 8000 });
}

/** Play first-spark to the end with the cue bot (or a 35 ms late "sloppy" bot). */
async function clearWithBot(page: Page, sloppy = false) {
  await page.evaluate(async (sloppy) => {
    const n = (window as any).__neon;
    await n.start('first-spark');
    if (!sloppy) { n.setBot('cue'); return; }
    const edges = n.cueEdges(); let i = 0;
    n.setBot({ name: 'sloppy',
      reset(run: any) { i = edges.findIndex((e: any) => e.t + 0.035 > run.state.t); if (i < 0) i = edges.length; },
      update(run: any, t: number) { while (i < edges.length && edges[i].t + 0.035 <= t) { run.input(edges[i].down, edges[i].t + 0.035); i++; } } });
  }, sloppy);
  await live(page);
  await page.evaluate(() => (window as any).__neon.seek(400));
  await done(page);
}

test.describe('wave 2 meta', () => {
  test('ghost: record, reload, race, replay determinism, WATCH REPLAY', async ({ page }) => {
    const errors: string[] = [];
    await page.setViewportSize({ width: 390, height: 844 });
    await boot(page, errors, learned);
    await clearWithBot(page, true);
    const best = await page.evaluate(() => (window as any).__neon.bestGhost('first-spark'));
    expect(best).not.toBeNull();
    expect(best.completed).toBe(true);
    expect(best.chars / best.edges).toBeLessThan(8);

    // reload the page: the ghost survives and races the next attempt
    await page.reload();
    await page.waitForFunction(() => !!(window as any).__neon);
    const again = await page.evaluate(() => (window as any).__neon.bestGhost('first-spark'));
    expect(again.score).toBe(best.score);
    const rep = await page.evaluate(() => (window as any).__neon.verifyReplay('first-spark'));
    expect(rep.ok, JSON.stringify(rep)).toBe(true);

    await page.evaluate(async () => { const n = (window as any).__neon; await n.start('first-spark'); n.setBot('cue'); });
    await live(page);
    await page.evaluate(() => (window as any).__neon.seek(6));
    const g = await page.evaluate(() => (window as any).__neon.ghost());
    expect(g).not.toBeNull();
    expect(g.label).toBe('BEST');
    expect(g.x).toBeGreaterThan(10);
    // a section split shows "+N vs BEST" in the callout slot (perfect bot beats the sloppy ghost)
    let shown = '';
    for (let t = 6; t < 60 && !shown; t += 0.5) {
      await page.evaluate((t) => (window as any).__neon.seek(t), t);
      shown = await page.evaluate(() => { const c = document.getElementById('callout')!; return !c.hidden && c.dataset.k === 'race' ? c.textContent ?? '' : ''; });
    }
    expect(shown).toMatch(/^\+[\d,]+ vs BEST/);
    await page.evaluate(() => (window as any).__neon.seek(400));
    await done(page);
    const beat = await page.evaluate(() => (window as any).__neon.bestGhost('first-spark'));
    expect(beat.score).toBeGreaterThan(best.score);

    // WATCH REPLAY: plays the stored log back with the HUD in replay state, results say REPLAY
    await page.evaluate(() => (window as any).__neon.menu());
    expect(await page.evaluate(() => (window as any).__neon.watchReplay('first-spark'))).toBe(true);
    await expect(page.locator('#hud')).toHaveClass(/replay/);
    await live(page);
    await page.evaluate(() => (window as any).__neon.seek(400));
    await done(page);
    await expect(page.locator('#resTitle')).toContainText('REPLAY');
    expect(await page.evaluate(() => (window as any).__neon.state().score)).toBe(beat.score);
    expect(errors).toEqual([]);
  });

  test('missions pay once, quests rotate by date, share card is a real PNG', async ({ page }) => {
    const errors: string[] = [];
    await boot(page, errors, learned);
    const ms = await page.evaluate(() => (window as any).__neon.missions('first-spark'));
    expect(ms).toHaveLength(3);
    expect(ms.every((m: S) => !m.done)).toBe(true);
    await clearWithBot(page);
    const after = await page.evaluate(() => (window as any).__neon.missions('first-spark'));
    expect(after[0].done).toBe(true); // accuracy
    const meta = await page.evaluate(() => (window as any).__neon.lastMeta());
    expect(meta.missions.length).toBeGreaterThan(0);
    const volts = (await page.evaluate(() => (window as any).__neon.profile())).volts;
    expect(volts).toBeGreaterThan(0);
    await expect(page.locator('#resMissions .mi.done').first()).toBeVisible();
    // a second identical clear pays nothing for the same missions
    await page.evaluate(() => (window as any).__neon.menu());
    await clearWithBot(page);
    expect((await page.evaluate(() => (window as any).__neon.lastMeta())).missions).toEqual([]);

    const days = await page.evaluate(() => ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-01'].map((d) => (window as any).__neon.quests(d).forDay));
    for (const d of days) expect(new Set(d).size).toBe(3);
    expect(days[0]).toEqual(days[3]);
    expect(new Set(days.slice(0, 3).map((d: string[]) => d.join())).size).toBeGreaterThan(1);

    const png = await page.evaluate(() => (window as any).__neon.shareCard());
    expect(png.startsWith('data:image/png;base64,')).toBe(true);
    expect(png.length).toBeGreaterThan(20000);
    expect(errors).toEqual([]);
  });

  test('challenge link is parsed on boot and shows a target bar', async ({ page }) => {
    const errors: string[] = [];
    await boot(page, errors, learned);
    const code = await page.evaluate(() => (window as any).__neon.encodeChallenge({ levelId: 'first-spark', score: 50000, title: 'METRONOME' }));
    expect(await page.evaluate((c) => (window as any).__neon.decodeChallenge(c), code)).toMatchObject({ levelId: 'first-spark', score: 50000 });
    expect(await page.evaluate(() => (window as any).__neon.decodeChallenge('!!garbage'))).toBeNull();
    await page.goto(`/?challenge=${code}`);
    await page.waitForFunction(() => !!(window as any).__neon);
    await expect(page.locator('#challenge')).toBeVisible();
    await expect(page.locator('#chText')).toContainText('50,000');
    expect(page.url()).not.toContain('challenge=');
    await page.click('#chPlay');
    await page.waitForFunction(() => (window as any).__neon.state().screen === 'play', null, { timeout: 20000 });
    await expect(page.locator('#target')).toBeVisible();
    await expect(page.locator('#targetText')).toContainText('50,000');
    expect(errors).toEqual([]);
  });

  test('v2 save migrates to v3 and storage-disabled boot still plays', async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await ctx.newPage();
    const errors: string[] = [];
    await boot(page, errors, () => {
      if (sessionStorage.getItem('once')) return;
      sessionStorage.setItem('once', '1');
      localStorage.setItem('neon-dash:save', JSON.stringify({ v: 2, levels: { 'first-spark': { attempts: 4, clears: 1, bestScore: 70000, bestAccuracy: 0.9, bestRank: 'A', bestProgress: 1, shards: 5, bestCombo: 30 } },
        profile: { xp: 900, totals: { attempts: 4 }, bestCombo: 30, cosmetics: { skin: 'core', trail: 'ribbon', hue: -1 } } }));
    });
    const p = await page.evaluate(() => (window as any).__neon.profile());
    expect(p.volts).toBe(0);
    expect(p.missions).toEqual({});
    expect(p.xp).toBe(900);
    await clearWithBot(page);
    const raw = await page.evaluate(() => JSON.parse(localStorage.getItem('neon-dash:save')!));
    expect(raw.v).toBe(3);
    expect(raw.levels['first-spark'].clears).toBe(2);
    expect(raw.levels['first-spark'].seals).toBeGreaterThan(0);
    expect(errors).toEqual([]);
    await ctx.close();

    const ctx2 = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const p2 = await ctx2.newPage();
    const e2: string[] = [];
    await boot(p2, e2, () => { Object.defineProperty(window, 'localStorage', { get() { throw new Error('blocked'); } }); });
    await p2.click('#questsBtn');
    await expect(p2.locator('#questsPane .q')).toHaveCount(3);
    await p2.click('#questsBack');
    await clearWithBot(p2);
    expect(await p2.evaluate(() => (window as any).__neon.bestGhost('first-spark'))).not.toBeNull(); // kept in memory
    await p2.click('#resShareBtn');
    expect(e2).toEqual([]);
    await ctx2.close();
  });
});

const VIEWPORTS = [
  { name: '360x640', width: 360, height: 640 },
  { name: '390x844', width: 390, height: 844 },
  { name: '844x390', width: 844, height: 390 },
  { name: '1280x800', width: 1280, height: 800 },
];
const SHOT = !!process.env.SHOTS;

/** Visible controls are on screen (unless in a scroll area) and do not overlap. */
async function checkScreen(page: Page, rootSel: string, vp: { width: number; height: number }) {
  const res = await page.evaluate((rootSel) => {
    const root = document.querySelector(rootSel) as HTMLElement;
    const els = Array.from(root.querySelectorAll<HTMLElement>('button, select, input, .next-goal, .callout, .target, .boss'))
      .filter((e) => !e.closest('[hidden]') && e.offsetParent !== null && !e.closest('.car-track'))
      .map((e) => { const r = e.getBoundingClientRect(); return { id: e.id || e.className, x: r.x, y: r.y, w: r.width, h: r.height, scroll: !!e.closest('.panel-body, .res-wrap') }; });
    return { els, scrollW: document.documentElement.scrollWidth - innerWidth };
  }, rootSel);
  expect(res.scrollW, `${rootSel} horizontal overflow`).toBeLessThanOrEqual(0);
  for (const e of res.els) {
    if (e.scroll) continue;
    expect(e.x, `${rootSel} ${e.id} left`).toBeGreaterThanOrEqual(-0.5);
    expect(e.y, `${rootSel} ${e.id} top`).toBeGreaterThanOrEqual(-0.5);
    expect(e.x + e.w, `${rootSel} ${e.id} right`).toBeLessThanOrEqual(vp.width + 0.5);
    expect(e.y + e.h, `${rootSel} ${e.id} bottom`).toBeLessThanOrEqual(vp.height + 0.5);
  }
  for (let i = 0; i < res.els.length; i++) for (let j = i + 1; j < res.els.length; j++) {
    const a = res.els[i], b = res.els[j];
    if (a.scroll !== b.scroll) continue;
    const ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
    const oy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
    expect(ox > 1 && oy > 1, `${rootSel}: ${a.id} overlaps ${b.id}`).toBe(false);
  }
}

for (const vp of VIEWPORTS) {
  test(`wave 2 screens lay out at ${vp.name}`, async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, reducedMotion: 'reduce' });
    const page = await ctx.newPage();
    const errors: string[] = [];
    await boot(page, errors, () => {
      if (sessionStorage.getItem('seeded')) return;
      sessionStorage.setItem('seeded', '1');
      localStorage.setItem('neon-dash:tutorial', JSON.stringify({ v: 1, learned: { jump: 1, ring: 1, flip: 1, hop: 1, jet: 1, zig: 1 }, hints: { flourish: 1 } }));
      const lv = (a: number, c: number, s: number, r: string | null, p: number, sh: number) => ({ attempts: a, clears: c, bestScore: s, bestAccuracy: 0.9, bestRank: r, bestProgress: p, shards: sh, bestCombo: 40 });
      localStorage.setItem('neon-dash:save', JSON.stringify({ v: 2, levels: { 'first-spark': lv(5, 2, 82800, 'S', 1, 7), 'chrome-heartbeat': lv(12, 1, 60000, 'A', 1, 3), 'voltage-alley': lv(20, 0, 0, null, 0.55, 1) },
        profile: { xp: 2600, totals: { attempts: 37 }, bestCombo: 60, deaths: { 'voltage-alley': [0, 0, 0, 1, 0, 2, 3, 1, 0, 0, 5, 8, 3, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] } } }));
    });
    const shot = async (name: string) => { if (SHOT && (vp.name === '390x844' || vp.name === '1280x800')) await page.screenshot({ path: `docs/media/wave2-ui-${name}-${vp.name}.png` }); };
    await page.waitForTimeout(400);
    await expect(page.locator('#menuGoal')).toBeVisible();
    await checkScreen(page, '#menu', vp);
    await shot('menu');

    await page.click('#questsBtn');
    await expect(page.locator('#questsPane .q')).toHaveCount(3);
    await checkScreen(page, '#quests', vp);
    await shot('quests');
    await page.click('#questsBack');

    await page.click('#lockerBtn');
    await expect(page.locator('#titleTiles .tile').first()).toBeVisible();
    await checkScreen(page, '#locker', vp);
    await shot('locker');
    await page.click('#lockerBack');

    // results with missions, seals and share; the run records the ghost
    await clearWithBot(page);
    await page.waitForTimeout(3200);
    await expect(page.locator('#resShareBtn')).toBeVisible();
    await expect(page.locator('#resMissions .mi')).toHaveCount(3);
    await checkScreen(page, '#results', vp);
    await shot('results');

    // racing HUD: a sloppy ghost would need a second record; race the cue-bot ghost, pause on a split
    await page.evaluate(async () => { const n = (window as any).__neon; n.menu(); await n.start('first-spark'); n.setBot('cue'); });
    await live(page);
    let shown = false;
    for (let t = 6; t < 60 && !shown; t += 0.5) {
      await page.evaluate((t) => (window as any).__neon.seek(t), t);
      shown = await page.evaluate(() => { const c = document.getElementById('callout')!; return !c.hidden; });
    }
    expect(await page.evaluate(() => (window as any).__neon.ghost())).not.toBeNull();
    await checkScreen(page, '#hud', vp);
    await shot('race');
    expect(errors).toEqual([]);
    await ctx.close();
  });
}
