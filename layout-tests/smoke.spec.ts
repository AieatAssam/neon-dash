import { test, expect, type Page } from '@playwright/test';

const VIEWPORTS = [
  { name: 'phone-portrait', width: 390, height: 844, mobile: true },
  { name: 'phone-landscape', width: 844, height: 390, mobile: true },
  { name: 'desktop', width: 1366, height: 768, mobile: false },
];

type S = Record<string, any>;
const state = (page: Page) => page.evaluate(() => (window as any).__neon.state() as S);

async function boot(page: Page, errors: string[]) {
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto('/');
  await page.waitForFunction(() => !!(window as any).__neon);
}

for (const vp of VIEWPORTS) {
  test.describe(vp.name, () => {
    test.use({ viewport: { width: vp.width, height: vp.height }, hasTouch: vp.mobile, isMobile: vp.mobile });

    test('menu fits the screen without overflow', async ({ page }) => {
      const errors: string[] = [];
      await boot(page, errors);
      for (const id of ['playBtn', 'practiceBtn', 'settingsBtn']) {
        const box = await page.locator(`#${id}`).boundingBox();
        expect(box, id).not.toBeNull();
        expect(box!.x).toBeGreaterThanOrEqual(0);
        expect(box!.y).toBeGreaterThanOrEqual(0);
        expect(box!.x + box!.width).toBeLessThanOrEqual(vp.width + 0.5);
        expect(box!.y + box!.height).toBeLessThanOrEqual(vp.height + 0.5);
      }
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow).toBeLessThanOrEqual(0);
      const canvas = await page.locator('#game').boundingBox();
      expect(canvas!.width).toBeCloseTo(vp.width, 0);
      expect(canvas!.height).toBeCloseTo(vp.height, 0);
      expect(errors).toEqual([]);
    });

    test('run advances in sync with the audio clock; death and instant retry', async ({ page }) => {
      const errors: string[] = [];
      await boot(page, errors);
      if (vp.mobile) await page.tap('#playBtn');
      else await page.click('#playBtn');
      await page.waitForFunction(() => (window as any).__neon.state().screen === 'play', null, { timeout: 20000 });
      await page.waitForFunction(() => (window as any).__neon.state().simTime > 1.5);
      const a = await state(page);
      expect(a.status).toBe('running');
      // the sim is driven by the (heard) song clock: they agree to within a frame or two
      expect(Math.abs(a.songTime - a.simTime)).toBeLessThan(0.05);
      // x is a pure function of song time: 4 tiles per beat at speed 1
      expect(Math.abs(a.x - a.beat * 4)).toBeLessThan(0.01);
      await page.waitForTimeout(1000);
      const b = await state(page);
      const wall = 1.0;
      expect(b.simTime - a.simTime).toBeGreaterThan(wall * 0.8);
      expect(b.simTime - a.simTime).toBeLessThan(wall * 1.6);
      // no input: the first spike (beat 8.5) ends the run
      await page.waitForFunction(() => (window as any).__neon.state().screen === 'dead', null, { timeout: 15000 });
      const d = await state(page);
      expect(d.deathCause).toBe('spike');
      expect(d.beat).toBeGreaterThan(8);
      expect(d.beat).toBeLessThan(9);
      await expect(page.locator('#death')).toBeVisible();
      // auto retry: playable again quickly, music restarted from the top
      const t0 = Date.now();
      await page.waitForFunction(() => (window as any).__neon.state().attempts === 2 && (window as any).__neon.state().screen === 'play', null, { timeout: 3000 });
      expect(Date.now() - t0).toBeLessThan(700);
      const r = await state(page);
      expect(r.simTime).toBeLessThan(0.5);
      expect(r.songTime).toBeLessThan(0.6);
      // tap retry after a second death is faster still
      await page.waitForFunction(() => (window as any).__neon.state().screen === 'dead', null, { timeout: 15000 });
      await page.waitForTimeout(150);
      const t1 = Date.now();
      await page.evaluate(() => (window as any).__neon.tap(50));
      await page.waitForFunction(() => (window as any).__neon.state().attempts === 3 && (window as any).__neon.state().screen === 'play');
      expect(Date.now() - t1).toBeLessThan(400);
      expect(errors).toEqual([]);
    });
  });
}

test.describe('gameplay flows', () => {
  test.use({ viewport: { width: 1280, height: 720 } });

  test('cue bot clears the level with an S+ and the results screen shows', async ({ page }) => {
    test.setTimeout(90000);
    const errors: string[] = [];
    await boot(page, errors);
    await page.evaluate(() => (window as any).__neon.start('voltage-alley', 'normal'));
    await page.evaluate(() => (window as any).__neon.setBot('cue'));
    await page.waitForFunction(() => (window as any).__neon.state().simTime > 2);
    // jump near the end; the bot plays every cue during the fast-forward
    await page.evaluate(() => (window as any).__neon.seek(68));
    await page.waitForFunction(() => (window as any).__neon.state().screen === 'complete', null, { timeout: 30000 });
    const s = await state(page);
    expect(s.counts.miss).toBe(0);
    expect(s.counts.off).toBe(0);
    await expect(page.locator('#results')).toBeVisible({ timeout: 5000 });
    await expect(page.locator('#rank')).toHaveText('S+');
    expect(errors).toEqual([]);
  });

  test('practice mode respawns at the last checkpoint', async ({ page }) => {
    test.setTimeout(60000);
    const errors: string[] = [];
    await boot(page, errors);
    await page.evaluate(() => (window as any).__neon.start('voltage-alley', 'practice'));
    await page.evaluate(() => (window as any).__neon.setBot('cue'));
    await page.waitForFunction(() => (window as any).__neon.state().simTime > 1);
    await page.evaluate(() => (window as any).__neon.seek(15)); // past the bar-8 checkpoint (14.1 s)
    await page.evaluate(() => (window as any).__neon.setBot(null));
    await page.waitForFunction(() => (window as any).__neon.state().screen === 'dead', null, { timeout: 15000 });
    await page.waitForFunction(() => (window as any).__neon.state().screen === 'play' && (window as any).__neon.state().attempts === 2, null, { timeout: 3000 });
    const s = await state(page);
    expect(s.simTime).toBeGreaterThan(14);
    expect(s.mode).toBe('practice');
    await expect(page.locator('#practiceBadge')).toBeVisible();
    expect(errors).toEqual([]);
  });

  test('pause and resume keep the run', async ({ page }) => {
    const errors: string[] = [];
    await boot(page, errors);
    await page.evaluate(() => (window as any).__neon.start('voltage-alley', 'normal'));
    await page.waitForFunction(() => (window as any).__neon.state().simTime > 1);
    await page.click('#pauseBtn');
    await expect(page.locator('#pause')).toBeVisible();
    const p = await state(page);
    await page.waitForTimeout(500);
    const q = await state(page);
    expect(q.simTime).toBe(p.simTime);
    await page.click('#resumeBtn');
    await page.waitForFunction((t) => (window as any).__neon.state().simTime > t + 0.3, p.simTime);
    expect((await state(page)).screen).toBe('play');
    expect(errors).toEqual([]);
  });
});
