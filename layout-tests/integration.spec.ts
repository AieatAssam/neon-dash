/**
 * App integration suite: generated modes (daily / endless / remix), SFX + haptics
 * wiring, input timing against the audio clock (frame rate, 6x CPU throttle, slow
 * frames, latency offset), retry / pause / tab-hide clock lock, judgement popups,
 * toasts vs the death flash, the debug overlay and offline boot (preview build).
 *
 * Run against a fresh build: `PW_PREVIEW=1 PORT=5186 npx playwright test layout-tests/integration.spec.ts`
 */
import { test, expect, type Page } from '@playwright/test';

type S = Record<string, any>;
const state = (page: Page) => page.evaluate(() => (window as any).__neon.state() as S);

async function boot(page: Page, errors: string[], init?: () => void, path = '/') {
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  if (init) await page.addInitScript(init);
  await page.goto(path);
  await page.waitForFunction(() => !!(window as any).__neon);
}

/** A real gesture first so the AudioContext runs (audio clock instead of the silent clock). */
async function unlockAudio(page: Page) {
  await page.mouse.click(5, 5);
  await page.evaluate(() => (window as any).__neon.game.audio.unlock());
}

const clearStorage = () => { if (!sessionStorage.getItem('once')) { sessionStorage.setItem('once', '1'); localStorage.clear(); } };

test.describe('generated modes', () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test('daily remix: card is live, plays to the end with the cue bot, records streak + day best', async ({ page }) => {
    test.setTimeout(120000);
    const errors: string[] = [];
    await boot(page, errors, clearStorage);
    const ids: string[] = await page.evaluate(() => (window as any).__neon.levels());
    for (let i = 0; i < ids.length; i++) await page.keyboard.press('ArrowRight');
    await expect(page.locator('.card.sel')).toHaveClass(/daily/);
    await expect(page.locator('.card.sel')).not.toHaveClass(/soon/);
    await expect(page.locator('#playLabel')).toHaveText('PLAY');
    // the menu builds today's level when idle and shows its modifier
    await expect(page.locator('.card.sel .card-tag')).toContainText('Today:', { timeout: 15000 });
    await page.click('#playBtn');
    await page.waitForFunction(() => (window as any).__neon.state().screen === 'play', null, { timeout: 30000 });
    const s0 = await state(page);
    const day = await page.evaluate(() => (window as any).__neon.dailyId());
    expect(s0.levelId).toBe(day);
    expect(s0.kind).toBe('daily');
    await expect(page.locator('#genTag')).toBeVisible();
    if (s0.modifier) await expect(page.locator('#genTag')).toHaveText(s0.modifier);
    await page.evaluate(() => (window as any).__neon.setBot('cue'));
    await page.waitForFunction(() => (window as any).__neon.state().simTime > 2);
    const end = await page.evaluate(() => { const g = (window as any).__neon.game; return g.cueTimeOfBeat(g.level.endBeat); });
    await page.evaluate((t) => (window as any).__neon.seek(t - 2), end);
    await page.waitForFunction(() => (window as any).__neon.state().screen === 'complete', null, { timeout: 30000 });
    const s = await state(page);
    expect(s.counts.miss).toBe(0);
    expect(s.counts.off).toBe(0);
    await expect(page.locator('#results')).toBeVisible({ timeout: 5000 });
    await expect(page.locator('#resLevel')).toContainText('DAILY');
    await expect(page.locator('#resNextBtn')).toBeHidden();
    const save = await page.evaluate(() => JSON.parse(localStorage.getItem('neon-dash:save')!));
    const key = day.slice('daily-'.length);
    expect(save.profile.daily.streak).toBe(1);
    expect(save.profile.daily.lastDay).toBe(key);
    expect(save.profile.daily.days[key].score).toBe(s.score);
    expect(save.profile.daily.days[key].progress).toBe(1);
    expect(save.levels[day].clears).toBe(1);
    expect(save.profile.achievements.daily).toBeTruthy();
    // back in the menu the card shows today's best
    await page.keyboard.press('KeyX'); // skip the reveal (a click during it only skips)
    await page.click('#resMenuBtn');
    await expect(page.locator('.card.daily .card-stats')).toContainText('100%');
    expect(errors).toEqual([]);
  });

  test('endless: grows while playing, rising stage, game over screen, retry same seed, new seed, best saved', async ({ page }) => {
    test.setTimeout(120000);
    const errors: string[] = [];
    await boot(page, errors, clearStorage);
    await page.evaluate(() => (window as any).__neon.endless(4242));
    let s = await state(page);
    expect(s.kind).toBe('endless');
    expect(s.chartId).toBe('endless-grid');
    expect(s.seed).toBe(4242);
    await expect(page.locator('#genTag')).toHaveText('STAGE 1');
    const end0 = s.endBeat;
    await page.evaluate(() => (window as any).__neon.setBot('cue'));
    await page.waitForFunction(() => (window as any).__neon.state().simTime > 1.5);
    // fast-forward through several chunks: the level grows and the run migrates without a miss
    const t = await page.evaluate(() => (window as any).__neon.game.cueTimeOfBeat(64 * 4 + 8));
    await page.evaluate((tt) => (window as any).__neon.seek(tt), t);
    s = await state(page);
    expect(s.screen).toBe('play');
    expect(s.endBeat).toBeGreaterThan(end0);
    expect(s.stage).toBe(5);
    expect(s.counts.miss).toBe(0);
    expect(s.counts.off).toBe(0);
    await expect(page.locator('#genTag')).toHaveText('STAGE 5');
    await expect(page.locator('#progressText')).toHaveText(/^\d+m$/);
    // play on in real time across a growth boundary with the bot
    const beat0 = s.beat;
    await page.waitForFunction((b) => (window as any).__neon.state().beat > b + 6, beat0, { timeout: 15000 });
    expect((await state(page)).counts.miss).toBe(0);
    // let go: death ends the run (no auto-retry, no "complete")
    await page.evaluate(() => (window as any).__neon.setBot(null));
    await page.waitForFunction(() => (window as any).__neon.state().screen === 'dead', null, { timeout: 30000 });
    await expect(page.locator('#endless')).toBeVisible({ timeout: 5000 });
    await page.waitForTimeout(800);
    s = await state(page);
    expect(s.screen).toBe('dead');
    expect(s.endlessOver).toBe(true);
    expect(s.attempts).toBe(1);
    await expect(page.locator('#eoSeed')).toHaveText('4242');
    await expect(page.locator('#eoStage')).toHaveText(/^[5-9]$/);
    const save = await page.evaluate(() => JSON.parse(localStorage.getItem('neon-dash:save')!));
    expect(save.profile.endless.bestBeats).toBeGreaterThan(64 * 4);
    expect(save.profile.endless.bestScore).toBeGreaterThan(0);
    expect(Object.keys(save.levels).some((k: string) => k.startsWith('endless'))).toBe(false);
    // a tap on the game-over screen does not restart; RETRY SEED does, with the same seed
    await page.mouse.click(640, 120);
    expect((await state(page)).screen).toBe('dead');
    await page.click('#eoRetryBtn');
    await page.waitForFunction(() => (window as any).__neon.state().screen === 'play');
    s = await state(page);
    expect(s.seed).toBe(4242);
    expect(s.attempts).toBe(2);
    await expect(page.locator('#endless')).toBeHidden();
    // NEW RUN draws a new seed
    await page.evaluate(() => (window as any).__neon.game.retry());
    await page.waitForFunction(() => (window as any).__neon.state().screen === 'dead', null, { timeout: 30000 });
    await expect(page.locator('#eoNewBtn')).toBeVisible({ timeout: 5000 });
    await page.click('#eoNewBtn');
    await page.waitForFunction(() => (window as any).__neon.state().screen === 'play' && (window as any).__neon.state().seed !== 4242, null, { timeout: 20000 });
    // the menu card shows the best
    await page.evaluate(() => (window as any).__neon.menu());
    await expect(page.locator('.card.endless .card-stats b').first()).not.toHaveText('—');
    expect(errors).toEqual([]);
  });

  test('remix chip on a cleared level starts a generated remix', async ({ page }) => {
    test.setTimeout(60000);
    const errors: string[] = [];
    await boot(page, errors, () => {
      if (sessionStorage.getItem('once')) return;
      sessionStorage.setItem('once', '1');
      localStorage.clear();
      localStorage.setItem('neon-dash:progress', JSON.stringify({ 'first-spark': { attempts: 3, clears: 1, bestScore: 50000, bestAccuracy: 0.9, bestRank: 'A', bestProgress: 1, shards: 0, bestCombo: 40 } }));
    });
    await page.evaluate(() => (window as any).__neon.menu());
    await expect(page.locator('.card.sel .remix-chip')).toBeVisible();
    await page.click('.card.sel .remix-chip');
    await page.waitForFunction(() => (window as any).__neon.state().screen === 'play', null, { timeout: 30000 });
    const s = await state(page);
    expect(s.kind).toBe('remix');
    expect(s.levelId).toMatch(/^remix-first-spark-\d+$/);
    await expect(page.locator('#genTag')).toHaveText('REMIX');
    expect(errors).toEqual([]);
  });
});

test.describe('background song preparation', () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test('the selected menu card and the next campaign level are rendered in the background', async ({ page }) => {
    test.setTimeout(90000);
    const errors: string[] = [];
    await boot(page, errors, () => localStorage.clear());
    await unlockAudio(page);
    const ids: string[] = await page.evaluate(() => (window as any).__neon.levels());
    // menu: selecting a card prepares its song while the player is still choosing
    await page.keyboard.press('ArrowRight');
    const chart2: string = await page.evaluate((id) => {
      const g = (window as any).__neon.game;
      return g.chartIdFor(id);
    }, ids[1]);
    await page.waitForFunction((c) => (window as any).__neon.state().ready.includes(c), chart2, { timeout: 30000 });
    // in a run of level 2, level 3's song gets ready in the background (prepared after 6 s of play)
    const chart3: string = await page.evaluate((id) => (window as any).__neon.game.chartIdFor(id), ids[2]);
    await page.evaluate(() => (window as any).__neon.menu());
    await page.evaluate((id) => (window as any).__neon.start(id, 'practice'), ids[1]);
    expect(await page.evaluate(() => (window as any).__neon.state().ready)).not.toContain(chart3);
    await page.waitForFunction((c) => (window as any).__neon.state().ready.includes(c), chart3, { timeout: 40000 });
    // starting the prepared level shows no loading screen
    await page.evaluate(() => (window as any).__neon.menu());
    const seen: string[] = [];
    await page.exposeFunction('__screenSeen', (s: string) => { seen.push(s); });
    await page.evaluate((id) => {
      const g = (window as any).__neon.game;
      const ui = g.ui;
      const orig = ui.showLoading.bind(ui);
      ui.showLoading = (n: string) => { (window as any).__screenSeen('loading'); orig(n); };
      return (window as any).__neon.start(id, 'normal');
    }, ids[2]);
    expect(seen).toEqual([]);
    expect(errors).toEqual([]);
  });
});

test.describe('feedback wiring', () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test('SFX fire for gameplay events at the SFX volume, haptics behind the toggle, music layers follow overdrive', async ({ page }) => {
    test.setTimeout(120000);
    const errors: string[] = [];
    await boot(page, errors, () => {
      localStorage.clear();
      (window as any).__vib = [];
      Object.defineProperty(navigator, 'vibrate', { configurable: true, value: (p: unknown) => { (window as any).__vib.push(p); return true; } });
    });
    await unlockAudio(page);
    await page.evaluate(() => {
      const g = (window as any).__neon.game;
      (window as any).__sfx = [];
      (window as any).__layers = [];
      const orig = g.audio.playSfx.bind(g.audio);
      g.audio.playSfx = (name: string, o: any) => { (window as any).__sfx.push({ name, gain: o?.gain ?? 1 }); orig(name, o); };
      const ol = g.audio.setLayer.bind(g.audio);
      g.audio.setLayer = (id: string, lv: number, r: number) => { (window as any).__layers.push([id, lv]); ol(id, lv, r); };
      g.updateSettings({ sfxVolume: 0.5 });
    });
    const ids: string[] = await page.evaluate(() => (window as any).__neon.levels());
    await page.evaluate((id) => (window as any).__neon.start(id, 'normal'), ids[0]);
    await page.evaluate(() => (window as any).__neon.setBot('cue'));
    // real time: jumps, lands, PERFECTs
    await page.waitForFunction(() => (window as any).__neon.state().combo >= 3, null, { timeout: 20000 });
    // skip ahead (quietly) to just before the end, then finish in real time
    const end = await page.evaluate(() => { const g = (window as any).__neon.game; return g.cueTimeOfBeat(g.level.endBeat); });
    await page.evaluate((t) => (window as any).__neon.seek(t - 3), end);
    await page.waitForFunction(() => (window as any).__neon.state().screen === 'complete', null, { timeout: 30000 });
    await expect(page.locator('#results')).toBeVisible({ timeout: 5000 });
    await page.keyboard.press('KeyX'); // skip the reveal -> rank stamp
    // death + respawn
    await page.click('#resRetryBtn');
    await page.waitForFunction(() => (window as any).__neon.state().screen === 'play');
    await page.evaluate(() => (window as any).__neon.setBot(null));
    await page.waitForFunction(() => (window as any).__neon.state().attempts >= 3, null, { timeout: 30000 });
    const got = await page.evaluate(() => (window as any).__sfx as Array<{ name: string; gain: number }>);
    const names = new Set(got.map((x) => x.name));
    for (const n of ['jump', 'land', 'perfect', 'complete', 'rank', 'death', 'respawn']) expect(names, `sfx ${n}`).toContain(n);
    // every gameplay SFX is scaled by sfxVolume (0.5): no call above 0.5
    expect(Math.max(...got.map((x) => x.gain))).toBeLessThanOrEqual(0.5 + 1e-9);
    const vib = await page.evaluate(() => (window as any).__vib as unknown[]);
    expect(vib).toContain(6); // PERFECT tick
    expect(vib.some((v) => Array.isArray(v) && v.length === 3)).toBe(true); // death
    expect(vib.some((v) => Array.isArray(v) && v.length === 5)).toBe(true); // rank stamp
    // muted / haptics off: nothing reaches the engine or the vibrator
    await page.evaluate(() => {
      const g = (window as any).__neon.game;
      (window as any).__sfx.length = 0;
      (window as any).__vib.length = 0;
      g.updateSettings({ muted: true, haptics: false });
      g.retry();
      (window as any).__neon.setBot('cue');
    });
    await page.waitForFunction(() => (window as any).__neon.state().combo >= 2, null, { timeout: 20000 });
    expect(await page.evaluate(() => (window as any).__sfx.length)).toBe(0);
    expect(await page.evaluate(() => (window as any).__vib.length)).toBe(0);
    // overdrive drives the hype layer to full
    await page.evaluate(() => {
      const g = (window as any).__neon.game;
      g.updateSettings({ muted: false });
      g.run.state.hype = 0.99;
      g.run.state.overdriveLeft = 8;
    });
    await page.waitForFunction(() => (window as any).__layers.some((l: [string, number]) => l[0] === 'hype' && l[1] === 1));
    expect(errors).toEqual([]);
  });
});

/**
 * Busy-wait (in the page) until the raw audio clock reaches cueT + deltaMs (physical
 * time: the calibration offset added back), dispatch a real keydown, optionally block
 * the main thread (a slow frame), release 70 ms later. Returns the judged and the
 * reference offsets.
 */
async function hitCue(page: Page, deltaMs: number, blockMs = 0) {
  return page.evaluate(async ({ deltaMs, blockMs }) => {
    const n = (window as any).__neon;
    const g = n.game;
    const lv = g.level;
    const st = g.run.state;
    // the next plain runner press cue at least 1.2 s ahead with no release pair
    const paired = new Set(lv.cues.filter((c: any) => c.edge === 'release' && c.pairOf !== undefined).map((c: any) => c.pairOf));
    const cue = lv.cues.find((c: any) => c.edge === 'press' && !c.secret && !c.optional && !paired.has(c.id) && c.t > st.t + 1.2);
    if (!cue) return null;
    // a bot that plays every other cue
    const edges = n.cueEdges().filter((e: any, i: number, a: any[]) => {
      if (e.down && Math.abs(e.t - cue.t) < 1e-6) return false;
      if (!e.down && i > 0 && a[i - 1].down && Math.abs(a[i - 1].t - cue.t) < 1e-6) return false;
      return true;
    });
    let k = 0;
    n.setBot({
      name: 'skip-one',
      reset(run: any) { k = 0; while (k < edges.length && edges[k].t < run.state.t) k++; },
      update(run: any, t: number) { while (k < edges.length && edges[k].t <= t + 0.25) { run.input(edges[k].down, edges[k].t); k++; } },
    });
    const off = g.settings.audioOffsetMs / 1000;
    const phys = () => g.audio.rawSongTime() + off;
    const target = cue.t + deltaMs / 1000;
    // coarse wait well before the target (timers run late under CPU throttle), then spin
    while (phys() < target - 0.2) await new Promise((r) => setTimeout(r, 4));
    while (phys() < target) { /* spin */ }
    const raw = g.audio.rawSongTime();
    // judged-input SFX must start from the input handler itself, not a frame later
    const sfxAt: Array<{ name: string; at: number }> = [];
    const orig = g.audio.playSfx;
    g.audio.playSfx = function (name: string, o: unknown) { sfxAt.push({ name, at: performance.now() }); return orig.call(this, name, o); };
    const tIn = performance.now();
    window.dispatchEvent(new KeyboardEvent('keydown', { code: 'Space', key: ' ' }));
    const tOut = performance.now();
    g.audio.playSfx = orig;
    if (blockMs) { const t0 = performance.now(); while (performance.now() - t0 < blockMs) { /* slow frame */ } }
    await new Promise((r) => setTimeout(r, 70));
    window.dispatchEvent(new KeyboardEvent('keyup', { code: 'Space', key: ' ' }));
    await new Promise((r) => setTimeout(r, 60));
    const j = n.events().filter((e: any) => e.type === 'judge' && e.cueId === cue.id).pop();
    const judgeSfx = sfxAt.find((x) => ['perfect', 'great', 'ok'].includes(x.name));
    return {
      judged: j ? j.offsetMs : null, grade: j?.grade ?? null, ref: (raw - cue.t) * 1000, phys: (raw + off - cue.t) * 1000, clock: g.audio.clockSource,
      // SFX call inside the keydown dispatch (synchronous) and how long after the event it started
      sfxInHandler: !!judgeSfx && judgeSfx.at <= tOut, sfxLagMs: judgeSfx ? judgeSfx.at - tIn : null,
    };
  }, { deltaMs, blockMs });
}

test.describe('input timing (beat sync)', () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test('inputs are judged at their audio-clock time: any frame rate, 6x CPU throttle, slow frames, latency offset', async ({ page }) => {
    test.setTimeout(180000);
    const errors: string[] = [];
    await boot(page, errors, () => localStorage.clear());
    await unlockAudio(page);
    const ids: string[] = await page.evaluate(() => (window as any).__neon.levels());
    await page.evaluate((id) => (window as any).__neon.start(id, 'normal'), ids[0]);
    await page.evaluate(() => (window as any).__neon.setBot('cue'));
    await page.waitForFunction(() => (window as any).__neon.state().simTime > 0.5);
    const rows: string[] = [];
    const check = async (label: string, delta: number, block = 0, offset = 0) => {
      const r = await hitCue(page, delta, block);
      expect(r, label).not.toBeNull();
      rows.push(`${label}: delta ${delta} judged ${r!.judged?.toFixed(2)} ref ${r!.ref.toFixed(2)} sfx +${r!.sfxLagMs?.toFixed(2)} ms (${r!.clock}, ${r!.grade})`);
      expect(r!.judged, label).not.toBeNull();
      expect(r!.sfxInHandler, `${label}: judge SFX fired inside the input handler`).toBe(true);
      // judged against the audio clock at the moment of the event
      expect(Math.abs(r!.judged! - r!.ref), label).toBeLessThan(3);
      // and it is the intended offset (the spin overshoots by well under a ms)
      expect(Math.abs(r!.judged! - (delta - offset)), label).toBeLessThan(4);
    };
    await check('60fps early', -30);
    await check('60fps late', 25);
    await check('slow frame 120ms', 10, 120);
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 6 });
    await check('6x throttle', -15);
    await check('6x throttle + slow frame', 20, 150);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
    // user latency offset: +50 ms means the player hears late, so the same physical press judges 50 ms earlier
    await page.evaluate(() => (window as any).__neon.game.updateSettings({ audioOffsetMs: 50 }));
    await check('offset +50', 30, 0, 50);
    await page.evaluate(() => (window as any).__neon.game.updateSettings({ audioOffsetMs: 0 }));
    console.log(rows.join('\n'));
    expect(errors).toEqual([]);
  });

  test('retry, pause/resume count-in and tab hide/show keep music and sim locked', async ({ page }) => {
    test.setTimeout(90000);
    const errors: string[] = [];
    await boot(page, errors, () => localStorage.clear());
    await unlockAudio(page);
    const ids: string[] = await page.evaluate(() => (window as any).__neon.levels());
    await page.evaluate((id) => (window as any).__neon.start(id, 'normal'), ids[0]);
    await page.evaluate(() => (window as any).__neon.setBot('cue'));
    /** max |audio clock - sim| over ~0.6 s of frames (ms), after the sim is running */
    const lock = () => page.evaluate(async () => {
      const g = (window as any).__neon.game;
      let worst = 0;
      for (let i = 0; i < 36; i++) {
        await new Promise((r) => requestAnimationFrame(r));
        if (g.screen !== 'play') continue;
        worst = Math.max(worst, Math.abs(g.audio.rawSongTime() - g.run.state.t) * 1000);
      }
      return { worst, clock: g.audio.clockSource };
    });
    await page.waitForFunction(() => (window as any).__neon.state().simTime > 3);
    let l = await lock();
    // one frame (16.7 ms) + one sim step (4.2 ms) + clock smoothing slack
    expect(l.worst, `steady ${l.clock}`).toBeLessThan(26);
    // retry restarts music and sim together
    await page.evaluate(() => (window as any).__neon.retry());
    await page.waitForFunction(() => (window as any).__neon.state().simTime > 1);
    expect((await state(page)).attempts).toBe(2);
    l = await lock();
    expect(l.worst, 'after retry').toBeLessThan(26);
    // pause / resume: the music restarts exactly on a beat, 3-4 beats early, then the sim continues in phase
    await page.waitForFunction(() => (window as any).__neon.state().simTime > 4);
    await page.evaluate(() => (window as any).__neon.pause());
    const p = await state(page);
    await page.waitForTimeout(400);
    expect((await state(page)).simTime).toBe(p.simTime);
    const startBeat = await page.evaluate(() => {
      const g = (window as any).__neon.game;
      g.resume();
      const a = g.audio;
      const song = g.level.song;
      return ((a.pausedAt - song.offsetSec) * song.bpm) / 60;
    });
    expect(Math.abs(startBeat - Math.round(startBeat))).toBeLessThan(1e-6);
    expect(p.beat - startBeat).toBeGreaterThanOrEqual(3 - 1e-6);
    expect(p.beat - startBeat).toBeLessThan(4 + 1e-6);
    await page.waitForFunction((t) => (window as any).__neon.state().simTime > t + 0.3, p.simTime, { timeout: 8000 });
    l = await lock();
    expect(l.worst, 'after resume').toBeLessThan(26);
    // tab hidden -> paused; shown -> resume -> locked again
    await page.evaluate(() => {
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect((await state(page)).screen).toBe('paused');
    await page.waitForTimeout(600);
    await page.evaluate(() => {
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
      document.dispatchEvent(new Event('visibilitychange'));
      (window as any).__neon.resume();
    });
    const h = await state(page);
    await page.waitForFunction((t) => (window as any).__neon.state().simTime > t + 0.3, h.simTime, { timeout: 8000 });
    l = await lock();
    expect(l.worst, 'after tab show').toBeLessThan(26);
    expect((await state(page)).counts.miss).toBe(0);
    expect(errors).toEqual([]);
  });
});

test.describe('HUD details', () => {
  for (const quality of ['low', 'high'] as const) test(`exactly one judgement popup per input on the ${quality} tier (DOM popups unless the renderer draws them)`, async ({ page }) => {
    const errors: string[] = [];
    await page.setViewportSize({ width: 1280, height: 800 });
    await boot(page, errors, () => {
      if (sessionStorage.getItem('once')) return;
      sessionStorage.setItem('once', '1');
      localStorage.clear();
    });
    await page.evaluate((q) => (window as any).__neon.game.updateSettings({ quality: q }), quality);
    const hasGl2 = await page.evaluate(() => !!document.createElement('canvas').getContext('webgl2'));
    expect(await page.evaluate(() => (window as any).__neon.game.rendererKind)).toBe(quality === 'low' || !hasGl2 ? 'canvas2d' : 'webgl2');
    const ids: string[] = await page.evaluate(() => (window as any).__neon.levels());
    await page.evaluate((id) => (window as any).__neon.start(id, 'normal'), ids[0]);
    const drawn = await page.evaluate(() => (window as any).__neon.game.rendererDrawsJudgements);
    await page.evaluate(() => {
      const w = window as any;
      w.__judgeCalls = 0;
      const ui = w.__neon.game.ui;
      const orig = ui.onJudge.bind(ui);
      ui.onJudge = (g: string, o: number) => { w.__judgeCalls++; orig(g, o); };
      w.__neon.setBot('cue');
    });
    await page.waitForFunction(() => (window as any).__neon.state().combo >= 4, null, { timeout: 20000 });
    // The run keeps going, so read the popup count and the judged count in the same
    // frame: once the HUD has drained that frame's events the two must be equal.
    const [calls, judged] = await page.evaluate(() => new Promise<[number, number]>((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(() => {
        const w = window as any;
        const c = w.__neon.state().counts;
        resolve([w.__judgeCalls, c.perfect + c.great + c.ok + c.miss + c.off]);
      }));
    }));
    expect(calls).toBe(judged);
    const visible = await page.evaluate(() => Array.from(document.querySelectorAll<HTMLElement>('#judges .jg')).filter((e) => e.style.opacity === '1').length);
    expect(visible).toBeGreaterThan(0);
    expect(drawn).toBe(false); // neither renderer draws judgement text today: the DOM shows exactly one each
    expect(errors).toEqual([]);
  });

  test('quality tiers: Settings choice wins, low = Canvas 2D, med+ = WebGL2, auto = detectQuality()', async ({ page }) => {
    const errors: string[] = [];
    await page.setViewportSize({ width: 844, height: 390 });
    await boot(page, errors, () => localStorage.clear());
    // without WebGL2 (a GPU-less CI browser) every tier falls back to Canvas 2D
    const hasGl2 = await page.evaluate(() => !!document.createElement('canvas').getContext('webgl2'));
    const glKind = hasGl2 ? 'webgl2' : 'canvas2d';
    const kinds: Record<string, [string, string]> = {};
    for (const q of ['low', 'med', 'high', 'ultra', 'low']) {
      kinds[q] = await page.evaluate((qq) => {
        const g = (window as any).__neon.game;
        g.updateSettings({ quality: qq });
        return [g.currentQuality, g.rendererKind];
      }, q);
      expect(kinds[q][0], q).toBe(q);
      expect(kinds[q][1], q).toBe(q === 'low' ? 'canvas2d' : glKind);
    }
    // auto: the GL module's probe (cached per user agent) decides
    const auto = await page.evaluate(() => {
      const g = (window as any).__neon.game;
      g.updateSettings({ quality: 'auto' });
      return { q: g.currentQuality, kind: g.rendererKind, detected: g.detectedQuality };
    });
    expect(auto.detected).not.toBeNull();
    expect(auto.q).toBe(auto.detected);
    expect(auto.kind).toBe(auto.q === 'low' ? 'canvas2d' : glKind);
    // a run renders on the chosen tier without errors
    await page.evaluate(() => (window as any).__neon.game.updateSettings({ quality: 'high' }));
    const ids: string[] = await page.evaluate(() => (window as any).__neon.levels());
    await page.evaluate((id) => (window as any).__neon.start(id, 'normal'), ids[0]);
    await page.waitForFunction(() => (window as any).__neon.state().simTime > 1);
    expect(await page.evaluate(() => (window as any).__neon.game.rendererKind)).toBe(glKind);
    expect(errors).toEqual([]);
  });

  for (const vp of [{ width: 844, height: 390 }, { width: 640, height: 360 }, { width: 390, height: 844 }]) {
    test(`achievement toasts wait out the run and the death flash (${vp.width}x${vp.height})`, async ({ page }) => {
      test.setTimeout(60000);
      const errors: string[] = [];
      await page.setViewportSize(vp);
      await boot(page, errors, () => localStorage.clear());
      const ids: string[] = await page.evaluate(() => (window as any).__neon.levels());
      await page.evaluate((id) => (window as any).__neon.start(id, 'normal'), ids[0]);
      await page.waitForFunction(() => (window as any).__neon.state().screen === 'dead', null, { timeout: 20000 });
      await expect(page.locator('#death')).toBeVisible();
      // the first death earns FIRST DROP: its toast waits (none during play or the death flash)
      await page.waitForTimeout(400);
      await expect(page.locator('#toasts .toast')).toHaveCount(0);
      // ... and shows once the player is back on the menu, clear of the menu's buttons
      await page.evaluate(() => (window as any).__neon.game.toMenu());
      await expect(page.locator('#toasts .toast')).toHaveCount(1, { timeout: 3000 });
      await expect(page.locator('#toasts .toast')).toContainText(/FIRST DROP/i);
      const r = await page.evaluate(() => {
        const a = document.querySelector('#toasts .toast')!.getBoundingClientRect();
        const b = document.querySelector('#playBtn, .play')?.getBoundingClientRect() ?? new DOMRect(-9, -9, 0, 0);
        return { a: [a.left, a.top, a.right, a.bottom], b: [b.left, b.top, b.right, b.bottom] };
      });
      const ox = Math.min(r.a[2], r.b[2]) - Math.max(r.a[0], r.b[0]);
      const oy = Math.min(r.a[3], r.b[3]) - Math.max(r.a[1], r.b[1]);
      expect(ox > 0 && oy > 0, `toast ${r.a} overlaps PLAY ${r.b}`).toBe(false);
      expect(errors).toEqual([]);
    });
  }

  test('achievements earned mid-run are listed on the results screen', async ({ page }) => {
    test.setTimeout(90000);
    const errors: string[] = [];
    await page.setViewportSize({ width: 1280, height: 800 });
    await boot(page, errors, () => localStorage.clear());
    const ids: string[] = await page.evaluate(() => (window as any).__neon.levels());
    await page.evaluate((id) => (window as any).__neon.start(id, 'normal'), ids[0]);
    await page.evaluate(() => (window as any).__neon.setBot('cue'));
    // a 25 combo in real time toasts CHAIN REACTION mid-run
    await page.waitForFunction(() => JSON.stringify((window as any).__neon.game.ui.runAch).includes('combo-25'), null, { timeout: 60000 });
    const end = await page.evaluate(() => { const g = (window as any).__neon.game; return g.cueTimeOfBeat(g.level.endBeat); });
    await page.evaluate((t) => (window as any).__neon.seek(t - 2), end);
    await expect(page.locator('#results')).toBeVisible({ timeout: 30000 });
    await page.keyboard.press('KeyX');
    await expect(page.locator('#resUnlocks')).toContainText('CHAIN REACTION');
    expect(errors).toEqual([]);
  });

  test('endless game-over screen fits small screens', async ({ page }) => {
    test.setTimeout(60000);
    for (const vp of [{ width: 360, height: 640 }, { width: 844, height: 390 }]) {
      await page.setViewportSize(vp);
      const errors: string[] = [];
      await boot(page, errors, () => localStorage.clear());
      await page.evaluate(() => (window as any).__neon.endless(77));
      await page.waitForFunction(() => (window as any).__neon.state().screen === 'dead', null, { timeout: 30000 });
      await expect(page.locator('#endless')).toBeVisible({ timeout: 5000 });
      const boxes = await page.evaluate(() => Array.from(document.querySelectorAll<HTMLElement>('#endless button')).map((b) => {
        const r = b.getBoundingClientRect();
        return [r.left, r.top, r.right, r.bottom];
      }));
      for (const b of boxes) {
        expect(b[0]).toBeGreaterThanOrEqual(-0.5);
        expect(b[2]).toBeLessThanOrEqual(vp.width + 0.5);
        expect(b[3]).toBeLessThanOrEqual(vp.height + 0.5);
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
      expect(errors).toEqual([]);
    }
  });

  test('debug overlay (?debug=1) shows judgement, drift, fps and quality', async ({ page }) => {
    const errors: string[] = [];
    await page.setViewportSize({ width: 1280, height: 800 });
    await boot(page, errors, () => localStorage.clear(), '/?debug=1');
    const ids: string[] = await page.evaluate(() => (window as any).__neon.levels());
    await page.evaluate((id) => (window as any).__neon.start(id, 'normal'), ids[0]);
    await page.evaluate(() => (window as any).__neon.setBot('cue'));
    await page.waitForFunction(() => (window as any).__neon.state().combo >= 1, null, { timeout: 20000 });
    await page.waitForTimeout(400);
    const txt = await page.locator('#debugOverlay').textContent();
    expect(txt).toMatch(/judge\s+(PERFECT|GREAT|OK)/);
    expect(txt).toMatch(/raw-smooth -?\d/);
    expect(txt).toMatch(/fps\s+\d+\s+quality (low|med|high|ultra)/);
    expect(txt).toMatch(/particles \d+/);
    expect(errors).toEqual([]);
  });
});

test.describe('offline', () => {
  test('installs a service worker and boots + plays offline (production build)', async ({ browser }) => {
    test.skip(!process.env.PW_PREVIEW, 'the service worker only exists in production builds');
    test.setTimeout(60000);
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await ctx.newPage();
    const errors: string[] = [];
    await boot(page, errors);
    await page.evaluate(async () => { await navigator.serviceWorker.ready; });
    await page.reload();
    await page.waitForFunction(() => !!navigator.serviceWorker.controller && !!(window as any).__neon);
    const manifest = await page.evaluate(async () => (await fetch('./manifest.webmanifest')).json());
    expect(manifest.short_name).toBe('Neon Dash');
    expect(manifest.start_url).toBe('./');
    await ctx.setOffline(true);
    await page.reload();
    await page.waitForFunction(() => !!(window as any).__neon, null, { timeout: 15000 });
    await page.click('#playBtn');
    await page.waitForFunction(() => (window as any).__neon.state().screen === 'play', null, { timeout: 30000 });
    await page.waitForFunction(() => (window as any).__neon.state().simTime > 1);
    await ctx.setOffline(false);
    expect(errors.filter((e) => !/net::ERR_INTERNET_DISCONNECTED/.test(e))).toEqual([]);
    await ctx.close();
  });
});
