/** One screen banner at a time (src/render/banner.ts): merge, replace, queue. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BANNER_PRI, BannerQueue, bannerY, hudTopPx } from '../src/render/banner';

test('banners raised together merge into one line, led by the most important part', () => {
  const q = new BannerQueue<string>();
  q.push('1.3x SPEED', 'w', BANNER_PRI.speed, 0.8, 1, 10);
  q.push('ZIG', 'p', BANNER_PRI.mode, 0.8, 1, 10);
  q.push('DROP', 'g', BANNER_PRI.section, 1.1, 1, 10.01);
  const b = q.update(0.016)!;
  assert.equal(b.text, 'DROP · ZIG · 1.3x SPEED');
  assert.equal(b.color, 'g');
  q.push('DROP', 'g', BANNER_PRI.section, 1.1, 1, 10.02); // duplicates do not repeat
  assert.equal(q.update(0.016)!.text, 'DROP · ZIG · 1.3x SPEED');
});

test('a later lower-priority banner waits for the current one; a higher one replaces it', () => {
  const q = new BannerQueue<string>();
  q.push('DROP', 'g', BANNER_PRI.section, 1.0, 1, 10);
  q.update(0.5);
  q.push('25 COMBO', 'y', BANNER_PRI.combo, 0.8, 1, 10.5);
  assert.equal(q.update(0.016)!.text, 'DROP', 'never two at once');
  let b = q.update(0.6);
  assert.equal(b!.text, '25 COMBO', 'shown when DROP ends');
  q.update(0.5);
  q.push('OVERDRIVE', 'o', BANNER_PRI.overdrive, 1.1, 1, 12);
  b = q.update(0.016);
  assert.equal(b!.text, 'OVERDRIVE');
});

test('stale queued banners are dropped; banners keep off the top HUD and away from the player', () => {
  const q = new BannerQueue<string>();
  q.push('DROP', 'g', BANNER_PRI.section, 5, 1, 0);
  q.update(0.4);
  q.push('10 COMBO', 'y', BANNER_PRI.combo, 0.8, 1, 0.4);
  for (let i = 0; i < 400; i++) q.update(0.016);
  assert.equal(q.cur, null);
  assert.ok(bannerY(0.6, 390, 844, 40) >= hudTopPx(390) + 20, 'phone portrait: under the score column');
  assert.ok(bannerY(0.6, 844, 390, 30) >= hudTopPx(844) + 15, 'landscape: under the progress row');
  assert.ok(bannerY(0.2, 844, 390, 30) > 390 * 0.5, 'player near the top: banner goes low');
});
