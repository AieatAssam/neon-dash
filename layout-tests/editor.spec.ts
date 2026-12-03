/**
 * Level editor: open from the menu, place by touch, undo, validate + PROVE IT,
 * playtest and return, export a link, reload with the link (preview card),
 * import, play; layout checks at phone portrait, phone landscape and desktop.
 * Screenshots go to docs/media/wave2-editor-*.png when SHOTS=1.
 * Run: `PW_PREVIEW=1 PORT=5185 npx playwright test layout-tests/editor.spec.ts`
 */
import { test, expect, type Page } from '@playwright/test';
import { encodeDoc } from '../src/editor/codec';

const SHOTS = !!process.env.SHOTS;

async function boot(page: Page, errors: string[], path = '/', seed: Record<string, unknown> = {}) {
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.addInitScript((seed) => {
    if (sessionStorage.getItem('seeded')) return;
    sessionStorage.setItem('seeded', '1');
    localStorage.setItem('neon-dash:tutorial', JSON.stringify({ v: 1, learned: { jump: 1, ring: 1, flip: 1, hop: 1, jet: 1, zig: 1 }, hints: { flourish: 1 } }));
    for (const [k, v] of Object.entries(seed)) localStorage.setItem(`neon-dash:${k}`, JSON.stringify(v));
  }, seed);
  await page.goto(path);
  await page.waitForFunction(() => !!(window as any).__neon);
}

const snap = (page: Page) => page.evaluate(() => (window as any).__neonEditor.snapshot());

async function openEditor(page: Page) {
  await page.locator('#entry-editor').click();
  await expect(page.locator('#editor')).toBeVisible();
  await page.waitForFunction(() => !!(window as any).__neonEditor?.snapshot().report);
}

async function tapGrid(page: Page, beat: number, y: number, touch = true) {
  const p = await page.evaluate(([b, y]) => (window as any).__neonEditor.pointAt(b, y), [beat, y]);
  if (touch) await page.touchscreen.tap(p.x, p.y);
  else await page.mouse.click(p.x, p.y);
}

/** Nothing pokes out of the viewport sideways and the core controls are visible and tappable. */
async function checkLayout(page: Page, label: string) {
  const r = await page.evaluate(() => {
    const vw = innerWidth, vh = innerHeight;
    const out: string[] = [];
    const sels = ['[data-act=back]', '[data-act=undo]', '[data-act=redo]', '[data-act=play]', '[data-act=test]', '[data-act=more]', '.ed-status', '[data-tool=select]', '[data-act=zoomin]', '.ed-chip', '.ed-groups button'];
    for (const s of sels) {
      const e = document.querySelector(s) as HTMLElement | null;
      if (!e) { out.push(`${s} missing`); continue; }
      const b = e.getBoundingClientRect();
      if (b.width < 1 || b.left < -1 || b.right > vw + 1 || b.top < -1 || b.bottom > vh + 1) out.push(`${s} off screen ${JSON.stringify(b)}`);
      if (s.startsWith('[data-') && (b.height < 38 || b.width < 36)) out.push(`${s} small ${b.width}x${b.height}`);
    }
    const canvas = document.querySelector('.ed-canvas')!.getBoundingClientRect();
    if (canvas.height < 150) out.push(`grid too short ${canvas.height}`);
    if (document.documentElement.scrollWidth > vw + 1) out.push('page scrolls sideways');
    // status pill and tool strip must not overlap
    const a = document.querySelector('.ed-status')!.getBoundingClientRect(), t = document.querySelector('.ed-tools')!.getBoundingClientRect();
    if (a.right > t.left && a.left < t.right && a.bottom > t.top && a.top < t.bottom) out.push('status overlaps tools');
    return out;
  });
  expect(r, label).toEqual([]);
}

test.describe('level editor', () => {
  test('phone: menu -> coach -> place by touch -> undo -> prove -> playtest -> share link -> reload -> play', async ({ browser }) => {
    test.setTimeout(180000);
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
    const page = await ctx.newPage();
    const errors: string[] = [];
    await boot(page, errors);
    await openEditor(page);
    // first use: the coach walks through picking a spike, placing it and listening
    await expect(page.locator('.ed-coach')).toContainText('Pick the spike');
    const before = (await snap(page)).doc.objects.length;
    await page.locator('[data-kind=spike]').tap();
    await expect(page.locator('.ed-coach')).toContainText('Tap the grid');
    if (SHOTS) await page.screenshot({ path: 'docs/media/wave2-editor-coach-phone.png' });
    await tapGrid(page, 12, 0);
    let s = await snap(page);
    expect(s.doc.objects.length).toBe(before + 1);
    const placed = s.doc.objects.find((o: any) => o.kind === 'spike' && o.beat === 12);
    expect(placed).toBeTruthy();
    await expect(page.locator('.ed-coach')).toContainText('Press play');
    await page.locator('[data-act=play]').tap();
    await expect(page.locator('.ed-coach')).toContainText('dotted line');
    await page.waitForTimeout(400);
    await page.locator('[data-act=play]').tap();
    await page.locator('[data-coach]').tap();
    await expect(page.locator('.ed-coach')).toHaveCount(0);
    await page.waitForFunction(() => (window as any).__neonEditor.snapshot().report?.diedAt === null);
    await checkLayout(page, 'phone portrait');

    // more objects, then undo the last one
    await page.locator('[data-act=sidex]').evaluate((b: HTMLElement) => b.click());
    await page.locator('[data-kind=saw]').tap();
    await tapGrid(page, 20, 3);
    s = await snap(page);
    expect(s.doc.objects.some((o: any) => o.kind === 'saw')).toBe(true);
    await expect(page.locator('.ed-selbar')).toBeVisible();
    await page.locator('[data-act=undo]').tap();
    s = await snap(page);
    expect(s.doc.objects.some((o: any) => o.kind === 'saw')).toBe(false);
    await page.locator('[data-act=redo]').tap();
    expect((await snap(page)).doc.objects.some((o: any) => o.kind === 'saw')).toBe(true);
    await page.locator('[data-act=undo]').tap();
    await page.locator('[data-kind=saw]').tap(); // back to select

    // place a spike the runner cannot clear without a tap: the check panel says where it dies
    await page.locator('[data-group=platforms]').tap();
    await page.locator('[data-kind=block]').tap();
    await tapGrid(page, 30, 0);
    await page.locator('[data-kind=block]').tap();
    await page.waitForFunction(() => (window as any).__neonEditor.snapshot().report?.diedAt !== null);
    await expect(page.locator('.ed-status')).toContainText('Dies at beat');
    await page.locator('.ed-status').tap();
    await expect(page.locator('.ed-side')).toBeVisible();
    await expect(page.locator('.ed-verdict.err')).toBeVisible();
    if (SHOTS) await page.screenshot({ path: 'docs/media/wave2-editor-check-phone.png' });
    // tap the first issue: it selects the culprit
    await page.locator('.ed-issue').first().tap();
    expect((await snap(page)).sel.length).toBeGreaterThan(0);
    await page.locator('[data-act=delete]').first().tap();
    await page.waitForFunction(() => (window as any).__neonEditor.snapshot().report?.diedAt === null);

    // PROVE IT
    await page.locator('.ed-status').tap();
    await page.locator('[data-act=prove]').tap();
    await page.waitForFunction(() => (window as any).__neonEditor.snapshot().proof, null, { timeout: 40000 });
    s = await snap(page);
    expect(s.proof.verified, JSON.stringify(s.proof?.reason)).toBe(true);
    await expect(page.locator('.ed-proof.ok')).toContainText('VERIFIED');
    await page.locator('[data-act=sidex]').tap();

    // playtest from the playhead, then return to the editor
    await page.locator('[data-act=test]').tap();
    await page.waitForFunction(() => (window as any).__neon.state().screen === 'play', null, { timeout: 15000 });
    expect(await page.evaluate(() => (window as any).__neon.state().levelId)).toMatch(/^custom-/);
    await expect(page.locator('#editor')).toBeHidden();
    await expect(page.locator('#edExit')).toBeVisible();
    await page.waitForTimeout(600);
    await page.locator('#edExit').tap();
    await expect(page.locator('#editor')).toBeVisible();

    // share link (verified)
    await page.locator('[data-act=more]').tap();
    await page.locator('[data-m=share]').tap();
    await expect(page.locator('#edShare .ed-verdict.ok')).toBeVisible();
    const link = await page.locator('#edShare [data-link]').inputValue();
    expect(link).toMatch(/#lvl=[A-Za-z0-9_-]+$/);
    if (SHOTS) { await page.waitForTimeout(300); await page.screenshot({ path: 'docs/media/wave2-editor-share-phone.png' }); }
    await page.locator('#edShare .edm-x').tap();
    const name = (await snap(page)).doc.name;

    // reload with the link: the preview card re-verifies locally
    const page2 = await ctx.newPage();
    const errors2: string[] = [];
    await boot(page2, errors2, '/' + link.slice(link.indexOf('#')));
    await expect(page2.locator('#edPreview')).toBeVisible();
    await expect(page2.locator('#edPreview .edp-name')).toHaveText(name);
    await expect(page2.locator('#edPreview [data-badge].ok')).toBeVisible({ timeout: 40000 });
    if (SHOTS) { await page2.waitForTimeout(300); await page2.screenshot({ path: 'docs/media/wave2-editor-preview-phone.png' }); }
    await page2.locator('#edPreview [data-play]').tap();
    await page2.waitForFunction(() => (window as any).__neon.state().screen === 'play', null, { timeout: 15000 });
    expect(await page2.evaluate(() => location.hash)).toBe('');
    expect(errors.concat(errors2)).toEqual([]);
    await ctx.close();
  });

  test('a tampered link that claims "verified" is re-checked, junk links are refused', async ({ page }) => {
    const errors: string[] = [];
    await page.setViewportSize({ width: 844, height: 390 });
    await boot(page, errors);
    // a level that kills the runner, encoded with the verified flag set
    const { code } = await encodeDoc({ v: 1, name: 'LIAR', author: '', songId: 'first-spark', themeId: '', startMode: 'runner', difficulty: 0, endBeat: 0, nextId: 2,
      objects: [{ id: 1, kind: 'block', beat: 12, y: 0, p: { w: 1, h: 9 } }] } as any, { verified: true });
    await page.goto('/#lvl=' + code);
    await expect(page.locator('#edPreview [data-badge].no')).toBeVisible({ timeout: 30000 });
    await expect(page.locator('#edPreview [data-badge]')).toContainText('the link claimed it was');
    expect(errors).toEqual([]);
  });

  test('junk link is refused with a message', async ({ page }) => {
    const errors: string[] = [];
    await page.setViewportSize({ width: 844, height: 390 });
    await boot(page, errors, '/#lvl=AAAA-not-a-level');
    await expect(page.locator('#edToast')).toContainText('broken');
    await expect(page.locator('#edPreview')).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test('landscape phone: layout, palette groups, side drawer, import by code', async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
    const page = await ctx.newPage();
    const errors: string[] = [];
    await boot(page, errors, '/', { 'editor-prefs': { coached: true, snap: 4, metronome: true, current: '', zoom: 0 } });
    await openEditor(page);
    await checkLayout(page, 'phone landscape');
    // every catalogue kind is reachable from the palette
    const kinds = await page.evaluate(() => {
      const seen: string[] = [];
      const ids = [...document.querySelectorAll<HTMLButtonElement>('.ed-groups button')].map((b) => b.dataset.group!);
      for (const id of ids) {
        document.querySelector<HTMLButtonElement>(`.ed-groups [data-group="${id}"]`)!.click();
        for (const c of document.querySelectorAll<HTMLElement>('.ed-chip')) seen.push(c.dataset.kind!);
      }
      return seen;
    });
    expect(kinds.length).toBeGreaterThan(20);
    for (const k of ['spike', 'saw', 'block', 'tap', 'mode', 'speed', 'shard']) expect(kinds).toContain(k);
    await page.locator('[data-group=hazards]').tap();
    await page.locator('[data-kind=spike]').tap();
    await tapGrid(page, 16, 0);
    await page.locator('[data-act=params]').tap();
    await expect(page.locator('.ed-insp h3')).toContainText('Spike');
    const side = await page.locator('.ed-side').boundingBox();
    expect(side!.width).toBeLessThan(844 * 0.6);
    if (SHOTS) await page.screenshot({ path: 'docs/media/wave2-editor-landscape.png' });
    // count param via the stepper
    await page.locator('[data-step=count][data-d="1"]').tap();
    expect((await snap(page)).doc.objects.find((o: any) => o.kind === 'spike' && o.beat === 16).p.count).toBe(2);
    await page.locator('[data-act=sidex]').tap();

    // export JSON round trip through import by code
    await page.locator('[data-act=more]').tap();
    await page.locator('[data-m=share]').tap();
    const code = await page.evaluate(async () => {
      const t = document.querySelector('#edShare [data-link]') as HTMLTextAreaElement;
      for (let i = 0; i < 50 && !t?.value; i++) await new Promise((r) => setTimeout(r, 50));
      return (document.querySelector('#edShare [data-link]') as HTMLTextAreaElement).value;
    });
    await page.locator('#edShare .edm-x').tap();
    const n0 = (await snap(page)).doc.objects.length;
    await page.locator('[data-act=more]').tap();
    await page.locator('[data-m=new]').tap();
    await page.locator('#edNew [data-t=empty]').tap();
    expect((await snap(page)).doc.objects.length).toBeLessThan(n0);
    await page.locator('[data-act=more]').tap();
    await page.locator('[data-m=import]').tap();
    await page.locator('#edImport [data-code]').fill(code);
    await page.locator('#edImport [data-load]').tap();
    expect((await snap(page)).doc.objects.length).toBe(n0);
    await page.locator('#edImport').waitFor({ state: 'detached' });
    // garbage import shows a reason
    await page.locator('[data-act=more]').tap();
    await page.locator('[data-m=import]').tap();
    await page.locator('#edImport [data-code]').fill('hello there');
    await page.locator('#edImport [data-load]').tap();
    await expect(page.locator('#edImport .edm-err')).toBeVisible();
    await page.locator('#edImport .edm-x').tap();
    // library lists both levels
    await page.locator('[data-act=more]').tap();
    await page.locator('[data-m=library]').tap();
    expect(await page.locator('#edLibrary li').count()).toBeGreaterThanOrEqual(2);
    expect(errors).toEqual([]);
    await ctx.close();
  });

  test('desktop: mouse + keyboard editing, box select, copy/paste, mirror, full run', async ({ page }) => {
    test.setTimeout(120000);
    const errors: string[] = [];
    await page.setViewportSize({ width: 1280, height: 800 });
    await boot(page, errors, '/', { 'editor-prefs': { coached: true, snap: 4, metronome: false, current: '', zoom: 0 } });
    await openEditor(page);
    await checkLayout(page, 'desktop');
    await expect(page.locator('.ed-side')).toBeVisible(); // a column on wide screens
    await page.keyboard.press('1'); // first kind of the open group
    expect(await page.evaluate(() => (window as any).__neonEditor.kind)).toBeTruthy();
    await page.keyboard.press('Escape');
    // the jumps template, box select bars 3-4, copy, paste at the playhead, mirror, undo all
    await page.locator('[data-act=more]').click();
    await page.locator('[data-m=new]').click();
    await page.locator('#edNew [data-t=jumps]').click();
    const n0 = (await snap(page)).doc.objects.length;
    const a = await page.evaluate(() => (window as any).__neonEditor.pointAt(8, 6));
    const b = await page.evaluate(() => { const e = (window as any).__neonEditor; const r = e.tl.canvas.getBoundingClientRect(); return { x: r.left + e.tl.px(15.9), y: r.top + e.tl.py(-0.6) }; });
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 4 });
    await page.mouse.move(b.x, b.y, { steps: 4 });
    await page.mouse.up();
    const sel = (await snap(page)).sel.length;
    expect(sel).toBeGreaterThan(0);
    await page.keyboard.press('Control+c');
    await page.evaluate(() => (window as any).__neonEditor.setPlayhead(48, false));
    await page.keyboard.press('Control+v');
    expect((await snap(page)).doc.objects.length).toBe(n0 + sel);
    await page.keyboard.press('m');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Delete');
    expect((await snap(page)).doc.objects.length).toBe(n0);
    for (let i = 0; i < 4; i++) await page.keyboard.press('Control+z');
    expect((await snap(page)).doc.objects.length).toBe(n0);
    await page.waitForFunction(() => (window as any).__neonEditor.snapshot().report?.diedAt === null);
    if (SHOTS) {
      await page.evaluate(() => { const e = (window as any).__neonEditor; e.select([], false); e.setPlayhead(18, false); e.tl.reveal(14, true); });
      await page.locator('.ed-status').click();
      await page.locator('[data-act=prove]').click();
      await page.waitForFunction(() => (window as any).__neonEditor.snapshot().proof, null, { timeout: 40000 });
      await page.waitForTimeout(200);
      await page.screenshot({ path: 'docs/media/wave2-editor-desktop.png' });
    }
    // full run from the top, through to results
    await page.keyboard.press('Shift+T');
    await page.waitForFunction(() => (window as any).__neon.state().screen === 'play', null, { timeout: 15000 });
    await page.evaluate(() => { const n = (window as any).__neon; n.setBot('cue'); n.seek(400); });
    await page.waitForFunction(() => ['complete', 'results'].includes((window as any).__neon.state().screen), null, { timeout: 30000 });
    await expect(page.locator('#editor')).toBeHidden();
    expect(errors).toEqual([]);
  });
});
