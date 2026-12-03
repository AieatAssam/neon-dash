/**
 * UI + flow suite. Run: `PORT=5184 npx playwright test` (PORT picks the dev-server port).
 * Covers boot at five viewports (no overflow / offscreen / overlapping controls on every
 * screen), level-select navigation, the death -> retry loop timing, the results screen
 * via the cue bot, settings + locker persistence, storage-disabled boot and save migration.
 */
import { test, expect, type Page } from '@playwright/test';

const VIEWPORTS = [
  { name: '360x640', width: 360, height: 640, mobile: true },
  { name: '390x844', width: 390, height: 844, mobile: true },
  { name: '844x390', width: 844, height: 390, mobile: true },
  { name: '1280x800', width: 1280, height: 800, mobile: false },
  { name: '1920x1080', width: 1920, height: 1080, mobile: false },
];

type S = Record<string, any>;
const state = (page: Page) => page.evaluate(() => (window as any).__neon.state() as S);

async function boot(page: Page, errors: string[], init?: () => void) {
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  if (init) await page.addInitScript(init);
  await page.goto('/');
  await page.waitForFunction(() => !!(window as any).__neon);
}

/** Every visible interactive element of a screen: inside the viewport and not overlapping another. */
async function checkScreen(page: Page, rootSel: string, vp: { width: number; height: number }) {
  const res = await page.evaluate(({ rootSel }) => {
    const root = document.querySelector(rootSel) as HTMLElement;
    const els = Array.from(root.querySelectorAll<HTMLElement>('button, input, select, [tabindex="0"]'))
      .filter((e) => !e.closest('[hidden]') && e.offsetParent !== null && !e.closest('.car-track'))
      .map((e) => {
        const r = e.getBoundingClientRect();
        return { id: e.id || e.className || e.tagName, x: r.x, y: r.y, w: r.width, h: r.height, inScroll: !!e.closest('.panel-body, .results') };
      });
    const scrollW = document.documentElement.scrollWidth - innerWidth;
    return { els, scrollW };
  }, { rootSel });
  expect(res.scrollW, `${rootSel} horizontal overflow`).toBeLessThanOrEqual(0);
  for (const e of res.els) {
    if (e.inScroll) continue; // scrollable panels may extend below the fold
    expect(e.x, `${rootSel} ${e.id} left`).toBeGreaterThanOrEqual(-0.5);
    expect(e.y, `${rootSel} ${e.id} top`).toBeGreaterThanOrEqual(-0.5);
    expect(e.x + e.w, `${rootSel} ${e.id} right`).toBeLessThanOrEqual(vp.width + 0.5);
    expect(e.y + e.h, `${rootSel} ${e.id} bottom`).toBeLessThanOrEqual(vp.height + 0.5);
  }
  for (let i = 0; i < res.els.length; i++) {
    for (let j = i + 1; j < res.els.length; j++) {
      const a = res.els[i];
      const b = res.els[j];
      const ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
      const oy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
      expect(ox > 1 && oy > 1, `${rootSel}: ${a.id} overlaps ${b.id}`).toBe(false);
    }
  }
}

/** Text inside these elements must not be clipped or overflow its box. */
async function checkText(page: Page, sels: string[]) {
  const bad = await page.evaluate((sels) => {
    const out: string[] = [];
    for (const sel of sels) {
      for (const el of Array.from(document.querySelectorAll<HTMLElement>(sel))) {
        if (el.closest('[hidden]') || el.offsetParent === null) continue;
        if (el.scrollWidth > el.clientWidth + 2) out.push(`${sel} "${el.textContent?.trim()}" ${el.scrollWidth}>${el.clientWidth}`);
      }
    }
    return out;
  }, sels);
  expect(bad).toEqual([]);
}

for (const vp of VIEWPORTS) {
  test.describe(vp.name, () => {
    test.use({ viewport: { width: vp.width, height: vp.height }, hasTouch: vp.mobile, isMobile: vp.mobile });

    test('every screen fits: no overflow, offscreen or overlapping controls', async ({ page }) => {
      test.setTimeout(60000);
      const errors: string[] = [];
      await boot(page, errors);
      const canvas = await page.locator('#game').boundingBox();
      expect(canvas!.width).toBeCloseTo(vp.width, 0);
      expect(canvas!.height).toBeCloseTo(vp.height, 0);
      await checkScreen(page, '#menu', vp);
      await checkText(page, ['.card.sel .stat b', '.btn', '.nav-btn', '.seg-btn']);
      const card = await page.locator('.card.sel').boundingBox();
      expect(card!.x).toBeGreaterThanOrEqual(0);
      expect(card!.x + card!.width).toBeLessThanOrEqual(vp.width);
      const play = (await page.locator('#playBtn').boundingBox())!;
      const sep = card!.y + card!.height <= play.y + 0.5 || play.x + play.width <= card!.x + 0.5;
      expect(sep, 'selected card clear of the PLAY button').toBe(true);
      for (const [btn, screen] of [['#settingsBtn', '#settings'], ['#lockerBtn', '#locker'], ['#statsBtn', '#stats']]) {
        await page.click(btn);
        await expect(page.locator(screen)).toBeVisible();
        await checkScreen(page, screen, vp);
        await page.keyboard.press('Escape');
        await expect(page.locator('#menu')).toBeVisible();
      }
      // HUD + pause
      await page.evaluate(() => (window as any).__neon.start(undefined, 'normal'));
      await page.waitForFunction(() => (window as any).__neon.state().simTime > 0.5);
      await checkScreen(page, '#hud', vp);
      await checkText(page, ['.attempt', '.prog-pct', '.score']);
      const hudTop = await page.locator('.hud-top').boundingBox();
      const left = await page.locator('.hud-left').boundingBox();
      const right = await page.locator('.hud-right').boundingBox();
      const bottom = await page.locator('.hud-bottom').boundingBox();
      expect(left!.y).toBeGreaterThanOrEqual(hudTop!.y + hudTop!.height - 1);
      expect(right!.y).toBeGreaterThanOrEqual(hudTop!.y + hudTop!.height - 1);
      expect(left!.x + left!.width).toBeLessThan(right!.x);
      expect(bottom!.y + bottom!.height).toBeLessThanOrEqual(vp.height);
      await page.click('#pauseBtn');
      await expect(page.locator('#pause')).toBeVisible();
      await checkScreen(page, '#pause', vp);
      expect(errors).toEqual([]);
    });
  });
}

test.describe('flows', () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test('level select: arrows, keys, locked levels offer practice', async ({ page }) => {
    const errors: string[] = [];
    await boot(page, errors, () => localStorage.clear());
    const ids: string[] = await page.evaluate(() => (window as any).__neon.levels());
    await expect(page.locator('.card.sel')).toHaveAttribute('data-i', '0');
    await expect(page.locator('#playLabel')).toHaveText('PLAY');
    await page.keyboard.press('ArrowRight');
    await expect(page.locator('.card.sel')).toHaveAttribute('data-i', '1');
    if (ids.length > 1) {
      // fresh save: level 2 is locked in normal mode but practice is open
      await expect(page.locator('.card.sel')).toHaveClass(/locked/);
      await expect(page.locator('#playLabel')).toHaveText(/PRACTICE/);
    }
    await page.click('#carPrev');
    await expect(page.locator('.card.sel')).toHaveAttribute('data-i', '0');
    // the generated modes sit after the campaign
    for (let i = 0; i < ids.length; i++) await page.keyboard.press('ArrowRight');
    await expect(page.locator('.card.sel')).toHaveClass(/daily/);
    await page.click('#modePractice');
    await expect(page.locator('#modePractice')).toHaveAttribute('aria-checked', 'true');
    await page.keyboard.press('ArrowLeft');
    expect(errors).toEqual([]);
  });

  test('start -> play -> die -> retry under 400 ms, inline death flash, no modal', async ({ page }) => {
    test.setTimeout(60000);
    const errors: string[] = [];
    await boot(page, errors, () => localStorage.clear());
    await page.click('#playBtn');
    await page.waitForFunction(() => (window as any).__neon.state().screen === 'play', null, { timeout: 20000 });
    await page.waitForFunction(() => (window as any).__neon.state().simTime > 1.5);
    const a = await state(page);
    expect(a.status).toBe('running');
    expect(Math.abs(a.songTime - a.simTime)).toBeLessThan(0.05);
    // no input: the first obstacle ends the run
    await page.waitForFunction(() => (window as any).__neon.state().screen === 'dead', null, { timeout: 20000 });
    await expect(page.locator('#death')).toBeVisible();
    await expect(page.locator('#deathAtt')).toHaveText('ATTEMPT 1');
    await expect(page.locator('#deathSub')).toHaveText('NEW BEST');
    await expect(page.locator('.screen:not([hidden])')).toHaveCount(0);
    const t0 = Date.now();
    await page.waitForFunction(() => (window as any).__neon.state().attempts === 2 && (window as any).__neon.state().screen === 'play', null, { timeout: 3000 });
    expect(Date.now() - t0).toBeLessThan(700);
    await expect(page.locator('#death')).toBeHidden();
    await expect(page.locator('#attempt')).toHaveText('ATTEMPT 2');
    // tap retry after the next death is faster still
    await page.waitForFunction(() => (window as any).__neon.state().screen === 'dead', null, { timeout: 20000 });
    await page.waitForTimeout(120);
    const t1 = Date.now();
    await page.evaluate(() => (window as any).__neon.tap(50));
    await page.waitForFunction(() => (window as any).__neon.state().attempts === 3 && (window as any).__neon.state().screen === 'play');
    expect(Date.now() - t1).toBeLessThan(400);
    // stats were recorded
    const deaths = await page.evaluate(() => JSON.parse(localStorage.getItem('neon-dash:save')!).profile.totals.deaths);
    expect(deaths).toBeGreaterThanOrEqual(2);
    expect(errors).toEqual([]);
  });

  test('cue bot clears level 1: staged results, skip, rank, next level', async ({ page }) => {
    test.setTimeout(90000);
    const errors: string[] = [];
    await boot(page, errors, () => localStorage.clear());
    const ids: string[] = await page.evaluate(() => (window as any).__neon.levels());
    await page.evaluate((id) => (window as any).__neon.start(id, 'normal'), ids[0]);
    await page.evaluate(() => (window as any).__neon.setBot('cue'));
    await page.waitForFunction(() => (window as any).__neon.state().simTime > 2);
    const end = await page.evaluate(() => { const g = (window as any).__neon.game; return g.cueTimeOfBeat(g.level.endBeat); });
    await page.evaluate((t) => (window as any).__neon.seek(t - 2), end);
    await page.waitForFunction(() => (window as any).__neon.state().screen === 'complete', null, { timeout: 30000 });
    const s = await state(page);
    expect(s.counts.miss).toBe(0);
    expect(s.counts.off).toBe(0);
    await expect(page.locator('#results')).toBeVisible({ timeout: 5000 });
    // skip the reveal with a key: everything is shown, Retry keeps focus
    await page.keyboard.press('KeyX');
    await expect(page.locator('#results')).toHaveAttribute('data-stage', '7');
    await expect(page.locator('#rank')).toHaveText('S+');
    await expect(page.locator('#resRetryBtn')).toBeFocused();
    await expect(page.locator('#resUnlocks .unl')).not.toHaveCount(0);
    await checkScreen(page, '#results', { width: 1280, height: 800 });
    if (ids.length > 1) {
      await expect(page.locator('#resNextBtn')).toBeVisible();
      await page.click('#resNextBtn');
      await page.waitForFunction((id) => (window as any).__neon.state().levelId === id && (window as any).__neon.state().screen === 'play', ids[1], { timeout: 20000 });
    }
    const save = await page.evaluate(() => JSON.parse(localStorage.getItem('neon-dash:save')!));
    expect(save.v).toBe(3);
    expect(save.levels[ids[0]].bestRank).toBe('S+');
    expect(save.profile.achievements['first-clear']).toBeTruthy();
    expect(save.profile.xp).toBeGreaterThan(0);
    expect(errors).toEqual([]);
  });

  test('settings persist across reloads', async ({ page }) => {
    const errors: string[] = [];
    await boot(page, errors, () => { if (!sessionStorage.getItem('once')) { sessionStorage.setItem('once', '1'); localStorage.clear(); } });
    await page.click('#settingsBtn');
    await page.locator('#setSfx').fill('0.35');
    await page.locator('#setOffset').fill('40');
    await page.locator('label:has(#setMotion)').click();
    await page.selectOption('#setQuality', 'low');
    await expect(page.locator('#setOffsetVal')).toHaveText('+40 ms');
    await page.reload();
    await page.waitForFunction(() => !!(window as any).__neon);
    await page.click('#settingsBtn');
    await expect(page.locator('#setSfx')).toHaveValue('0.35');
    await expect(page.locator('#setOffset')).toHaveValue('40');
    await expect(page.locator('#setMotion')).toBeChecked();
    await expect(page.locator('#setQuality')).toHaveValue('low');
    expect(await page.evaluate(() => document.documentElement.classList.contains('rm'))).toBe(true);
    expect(await page.evaluate(() => (window as any).__neon.game.settings.audioOffsetMs)).toBe(40);
    // calibration screen opens and backs out with Escape
    await page.click('#calBtn');
    await expect(page.locator('#calib')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('#settings')).toBeVisible();
    expect(errors).toEqual([]);
  });

  test('locker: locked items explain themselves, equip persists and reaches the view', async ({ page }) => {
    const errors: string[] = [];
    await boot(page, errors, () => {
      if (sessionStorage.getItem('once')) return;
      sessionStorage.setItem('once', '1');
      localStorage.clear();
      const id = 'first-spark';
      localStorage.setItem('neon-dash:save', JSON.stringify({ v: 2, levels: { [id]: { attempts: 3, clears: 1, bestScore: 1000, bestAccuracy: 0.8, bestRank: 'A', bestProgress: 1, shards: 0, bestCombo: 12 } }, profile: { xp: 0 } }));
    });
    await page.click('#lockerBtn');
    const prism = page.locator('#skinTiles .tile[data-id="prism"]');
    const nova = page.locator('#skinTiles .tile[data-id="nova"]');
    await expect(nova).toHaveClass(/locked/);
    await nova.click();
    await expect(page.locator('#lockerInfo')).toContainText('shards');
    await prism.click();
    await expect(prism).toHaveClass(/on/);
    await page.locator('#trailTiles .tile[data-id="sparks"]').click(); // unlocked: a cleared level counts as 100%
    await page.reload();
    await page.waitForFunction(() => !!(window as any).__neon);
    await page.click('#lockerBtn');
    await expect(page.locator('#skinTiles .tile[data-id="prism"]')).toHaveClass(/on/);
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('neon-dash:save')!).profile.cosmetics);
    expect(saved.skin).toBe('prism');
    expect(saved.trail).toBe('sparks');
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('neon-dash:save')!).profile.achievements.dressed)).toBeTruthy();
    // the renderer receives the equipped cosmetics through ViewState
    await page.keyboard.press('Escape');
    const cos = await page.evaluate(() => (window as any).__neon.state().cosmetics);
    expect(cos).toMatchObject({ skin: 'prism', trail: 'sparks' });
    expect(errors).toEqual([]);
  });

  test('practice respawns at the checkpoint with a count-in; pause resumes with 3-2-1', async ({ page }) => {
    test.setTimeout(60000);
    const errors: string[] = [];
    await boot(page, errors);
    const ids: string[] = await page.evaluate(() => (window as any).__neon.levels());
    await page.evaluate((id) => (window as any).__neon.start(id, 'normal'), ids[0]);
    await page.waitForFunction(() => (window as any).__neon.state().simTime > 1);
    await page.click('#pauseBtn');
    await expect(page.locator('#pause')).toBeVisible();
    const p = await state(page);
    await page.waitForTimeout(300);
    expect((await state(page)).simTime).toBe(p.simTime);
    await page.click('#resumeBtn');
    await expect(page.locator('#count')).toHaveText(/^[123]$/);
    await page.waitForFunction((t) => (window as any).__neon.state().simTime > t + 0.3, p.simTime, { timeout: 8000 });
    await expect(page.locator('#count')).toHaveText('');
    // practice
    await page.evaluate((id) => (window as any).__neon.start(id, 'practice'), ids[0]);
    await expect(page.locator('#practiceBadge')).toBeVisible();
    await page.evaluate(() => (window as any).__neon.setBot('cue'));
    await page.waitForFunction(() => (window as any).__neon.state().simTime > 1);
    // checkpoints sit at section starts: play past the second section's start
    const cpBeat: number = await page.evaluate(() => {
      const s = (window as any).__neon.game.level.song;
      return s.sections.length > 1 ? s.sections[1].startBar * s.beatsPerBar : -1;
    });
    test.skip(cpBeat < 0, 'single-section level');
    const t = await page.evaluate((b) => (window as any).__neon.game.cueTimeOfBeat(b) + 0.5, cpBeat);
    await page.evaluate((tt) => (window as any).__neon.seek(tt), t);
    await page.evaluate(() => (window as any).__neon.setBot(null));
    await page.waitForFunction(() => (window as any).__neon.state().screen === 'dead', null, { timeout: 20000 });
    await page.waitForFunction(() => (window as any).__neon.state().screen === 'play' && (window as any).__neon.state().attempts === 2, null, { timeout: 3000 });
    expect((await state(page)).beat).toBeGreaterThan(cpBeat - 0.5);
    await expect(page.locator('#cpLabel')).toContainText('CP');
    expect(errors).toEqual([]);
  });

  test('boots and plays with storage disabled; migrates a v1 save', async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await ctx.newPage();
    const errors: string[] = [];
    await boot(page, errors, () => {
      Object.defineProperty(window, 'localStorage', { get() { throw new Error('blocked'); } });
    });
    await page.click('#playBtn');
    await page.waitForFunction(() => (window as any).__neon.state().screen === 'play', null, { timeout: 20000 });
    await page.waitForFunction(() => (window as any).__neon.state().screen === 'dead', null, { timeout: 20000 });
    expect(errors).toEqual([]);
    await ctx.close();

    const ctx2 = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const p2 = await ctx2.newPage();
    const e2: string[] = [];
    await boot(p2, e2, () => {
      if (sessionStorage.getItem('once')) return;
      sessionStorage.setItem('once', '1');
      localStorage.clear();
      localStorage.setItem('neon-dash:progress', JSON.stringify({ 'first-spark': { attempts: 7, clears: 0, bestScore: 0, bestAccuracy: 0, bestRank: null, bestProgress: 0.42, shards: 2, bestCombo: 9 } }));
    });
    const save = await p2.evaluate(() => JSON.parse(localStorage.getItem('neon-dash:save')!));
    expect(save.v).toBe(3);
    expect(save.levels['first-spark'].bestProgress).toBeCloseTo(0.42);
    expect(save.profile.totals.attempts).toBe(7);
    expect(e2).toEqual([]);
    await ctx2.close();
  });
});
