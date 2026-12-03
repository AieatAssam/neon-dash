/**
 * Polish rules: the first-run prompt, the pinned results footer on phones,
 * one in-world banner at a time (never over the player) and the retry time.
 */
import { test, expect, type Page } from '@playwright/test';

async function boot(page: Page, errors: string[], init?: () => void) {
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  if (init) await page.addInitScript(init);
  await page.goto('/');
  await page.waitForFunction(() => !!(window as any).__neon);
}

const freshSave = () => { if (!sessionStorage.getItem('booted')) { localStorage.clear(); sessionStorage.setItem('booted', '1'); } };
const jumpLearned = () => {
  localStorage.clear();
  localStorage.setItem('neon-dash:tutorial', JSON.stringify({ v: 1, learned: { jump: 1 } }));
};

test.describe('polish', () => {
  test('first run: a press prompt is up from the count-in and goes once the first jump lands', async ({ page }) => {
    test.setTimeout(60000);
    const errors: string[] = [];
    await page.setViewportSize({ width: 390, height: 844 });
    await boot(page, errors, freshSave);
    await page.evaluate(() => (window as any).__neon.start('first-spark', 'normal'));
    await expect(page.locator('#coach')).toBeVisible({ timeout: 5000 });
    await expect(page.locator('#coachText')).toHaveText(/^(TAP|SPACE|CLICK|PRESS A)$/);
    // the prompt sits on screen, under the top HUD and above the bottom meter
    const box = (await page.locator('#coachIn').boundingBox())!;
    expect(box.y).toBeGreaterThan(60);
    expect(box.y + box.height).toBeLessThan(844 - 60);
    // press on the first cue (song time from the page; the OK window is +-125 ms)
    const hit = await page.evaluate(async () => {
      const n = (window as any).__neon;
      const g = n.game;
      const t = g.level.cues[0].t;
      while (g.frameSongTime < t - 0.004) await new Promise((r) => setTimeout(r, 1));
      n.press();
      await new Promise((r) => setTimeout(r, 40));
      n.release();
      await new Promise((r) => setTimeout(r, 200));
      return { learned: JSON.parse(localStorage.getItem('neon-dash:tutorial') ?? '{}').learned ?? {}, status: g.run.state.status };
    });
    expect(hit.learned.jump, 'the first jump is stored as learned').toBeTruthy();
    await expect(page.locator('#coach')).toBeHidden();
    expect(errors).toEqual([]);
  });

  for (const vp of [{ width: 360, height: 640 }, { width: 390, height: 844 }]) {
    test(`results: Retry / Next / Menu visible without scrolling at ${vp.width}x${vp.height}`, async ({ page }) => {
      test.setTimeout(60000);
      const errors: string[] = [];
      await page.setViewportSize(vp);
      await boot(page, errors, freshSave);
      await page.evaluate(async () => { const n = (window as any).__neon; await n.start('first-spark'); n.setBot('cue'); });
      await page.waitForTimeout(300);
      await page.evaluate(() => { const n = (window as any).__neon; n.seek(n.game.cueTimeOfBeat(n.game.level.endBeat) - 1.5); });
      await expect(page.locator('#results')).toBeVisible({ timeout: 15000 });
      await page.waitForTimeout(2800); // the staged reveal has landed (chips, rank)
      for (const id of ['resRetryBtn', 'resNextBtn', 'resMenuBtn']) {
        const b = (await page.locator('#' + id).boundingBox())!;
        expect(b, id).not.toBeNull();
        expect(b.y, id).toBeGreaterThanOrEqual(0);
        expect(b.y + b.height, `${id} bottom`).toBeLessThanOrEqual(vp.height);
        expect(b.height, `${id} tap target`).toBeGreaterThanOrEqual(44);
      }
      expect(await page.evaluate(() => scrollY + document.documentElement.scrollTop)).toBe(0);
      expect(errors).toEqual([]);
    });
  }

  test('one banner at a time, never over the player', async ({ page }) => {
    test.setTimeout(90000);
    const errors: string[] = [];
    await page.setViewportSize({ width: 844, height: 390 });
    await boot(page, errors, jumpLearned);
    // Canvas 2D (low) exposes the banner it drew last frame
    await page.evaluate(() => (window as any).__neon.game.updateSettings({ quality: 'low' }));
    const ids: string[] = await page.evaluate(() => (window as any).__neon.levels());
    // a level with mode/speed portals and section changes
    const id = ids[Math.min(2, ids.length - 1)];
    await page.evaluate(async (id) => { const n = (window as any).__neon; await n.start(id, 'practice'); n.setBot('cue'); }, id);
    const r = await page.evaluate(async () => {
      const g = (window as any).__neon.game;
      const seen = new Set<string>();
      const bad: string[] = [];
      const t0 = performance.now();
      while (performance.now() - t0 < 25000 && g.screen === 'play') {
        await new Promise((res) => requestAnimationFrame(res));
        const b = (g as any).renderer.lastBanner as { text: string; y: number; h: number; playerY: number } | null;
        if (!b) continue;
        seen.add(b.text);
        const parts = b.text.split(' · ');
        if (new Set(parts).size !== parts.length) bad.push(`duplicate parts: ${b.text}`);
        if (Math.abs(b.playerY - b.y) < b.h * 0.5 + 12) bad.push(`over the player: ${b.text} y=${b.y.toFixed(0)} player=${b.playerY.toFixed(0)}`);
        if (b.y - b.h / 2 < 58) bad.push(`under the top HUD: ${b.text} y=${b.y.toFixed(0)}`);
      }
      return { seen: [...seen], bad };
    });
    expect(r.seen.length, 'some banner was shown').toBeGreaterThan(0);
    expect(r.bad).toEqual([]);
    expect(errors).toEqual([]);
  });

  test('judgement popups never sit on the player (390x844)', async ({ page }) => {
    test.setTimeout(60000);
    const errors: string[] = [];
    await page.setViewportSize({ width: 390, height: 844 });
    await boot(page, errors, jumpLearned);
    const ids: string[] = await page.evaluate(() => (window as any).__neon.levels());
    const r = await page.evaluate(async (id) => {
      const n = (window as any).__neon;
      await n.start(id, 'practice');
      n.setBot('cue');
      const g = n.game;
      const hud = g.ui.hud;
      let V: any = null;
      const orig = hud.update.bind(hud);
      hud.update = (v: any, gm: any) => { V = v; orig(v, gm); };
      const bad: string[] = [];
      let live = 0;
      const end = g.cueTimeOfBeat(g.level.endBeat);
      for (const f of [0.2, 0.6]) {
        n.seek(end * f);
        const t1 = performance.now();
        while (performance.now() - t1 < 5000 && g.screen === 'play') {
          await new Promise((res) => requestAnimationFrame(res));
          if (!V) continue;
          const W = innerWidth, H = innerHeight, s = H / V.camera.viewH;
          const x0 = (V.player.x - V.camera.x) * s + W / 2, x1 = x0 + V.player.size * s;
          const y1 = H / 2 - (V.player.y - V.camera.y) * s, y0 = y1 - V.player.size * s;
          for (const el of document.querySelectorAll<HTMLElement>('#judges .jg-in')) {
            if (parseFloat(getComputedStyle(el).opacity) < 0.35) continue;
            live++;
            const b = el.querySelector('b')!.getBoundingClientRect();
            const ox = Math.min(b.right, x1) - Math.max(b.left, x0), oy = Math.min(b.bottom, y1) - Math.max(b.top, y0);
            if (ox > 2 && oy > 2) bad.push(`${el.textContent} at ${[b.left, b.top, b.right, b.bottom].map(Math.round)} player ${[x0, y0, x1, y1].map(Math.round)}`);
          }
        }
      }
      hud.update = orig;
      return { live, bad: bad.slice(0, 5) };
    }, ids[Math.min(2, ids.length - 1)]);
    expect(r.live, 'popups were shown').toBeGreaterThan(20);
    expect(r.bad).toEqual([]);
    expect(errors).toEqual([]);
  });

  test('retry: controllable within 400 ms of death; a press during the death flash is buffered', async ({ page }) => {
    test.setTimeout(90000);
    const errors: string[] = [];
    await page.setViewportSize({ width: 1280, height: 800 });
    await boot(page, errors, jumpLearned);
    const res = await page.evaluate(async () => {
      const n = (window as any).__neon;
      await n.start('first-spark');
      const g = n.game;
      const out = { auto: [] as number[], buffered: [] as number[] };
      for (let k = 0; k < 4; k++) {
        const tap = k % 2 === 1;
        await new Promise<void>((r) => { const f = () => (g.screen === 'dead' ? r() : setTimeout(f, 1)); f(); });
        const d0 = g.deathAt as number;
        const att = g.attempts;
        if (tap) {
          // a press 40 ms into the death animation: too early to act on, so it is queued
          while (performance.now() - d0 < 40) await new Promise((r) => setTimeout(r, 1));
          n.press();
          await new Promise((r) => setTimeout(r, 10));
          n.release();
        }
        while (!(g.screen === 'play' && g.attempts > att)) await new Promise((r) => setTimeout(r, 1));
        (tap ? out.buffered : out.auto).push(performance.now() - d0);
      }
      return out;
    });
    for (const ms of res.auto) expect(ms, 'auto retry').toBeLessThanOrEqual(400);
    for (const ms of res.buffered) expect(ms, 'buffered tap retry').toBeLessThanOrEqual(250);
    expect(errors).toEqual([]);
  });
});
