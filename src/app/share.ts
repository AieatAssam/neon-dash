/**
 * SHARE: a generated result card (canvas -> PNG) and challenge links.
 *
 * Challenge links are plain URLs with one `challenge` parameter (all local,
 * no server): base64url(JSON { v: 1, id, s, t?, d?, h?, i? }) =
 * level id (daily-YYYY-MM-DD, remix-<id>-<seed>, a campaign id), score to
 * beat, sender's title, date, level content hash and (when short enough)
 * the sender's input log, which the game races as a RIVAL ghost.
 * Endless runs are seeded too, but grow under the run, so their links carry
 * the seed and the score only (no ghost).
 */
import type { Rank } from '../sim/events';

export interface Challenge {
  levelId: string;
  score: number;
  title?: string;
  date?: string;
  hash?: string;
  /** Encoded input log (replay.ts) for the rival ghost. */
  inputs?: string;
}

/** Longest input log embedded in a link (keeps URLs under ~4 kB). */
export const MAX_LINK_LOG = 3000;

const ID_RE = /^(daily-\d{4}-\d{2}-\d{2}|endless-\d+|remix-[a-z0-9-]+-\d+|[a-z0-9-]{2,40})$/;

function b64urlEncode(s: string): string {
  const bytes = new TextEncoder().encode(s);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function b64urlDecode(s: string): string {
  const pad = s.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(pad + '==='.slice((pad.length + 3) % 4));
  return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
}

export function encodeChallenge(c: Challenge): string {
  const o: Record<string, unknown> = { v: 1, id: c.levelId, s: Math.round(c.score) };
  if (c.title) o.t = c.title.slice(0, 24);
  if (c.date) o.d = c.date;
  if (c.hash) o.h = c.hash;
  if (c.inputs && c.inputs.length <= MAX_LINK_LOG && !c.levelId.startsWith('endless')) o.i = c.inputs;
  return b64urlEncode(JSON.stringify(o));
}

/** Parse a challenge parameter value; null when it is not a valid challenge. */
export function decodeChallenge(param: string | null | undefined): Challenge | null {
  if (!param || param.length > 8000) return null;
  try {
    const o = JSON.parse(b64urlDecode(param)) as Record<string, unknown>;
    if (o.v !== 1 || typeof o.id !== 'string' || !ID_RE.test(o.id)) return null;
    const score = typeof o.s === 'number' && Number.isFinite(o.s) ? Math.max(0, Math.min(1e9, Math.round(o.s))) : 0;
    const c: Challenge = { levelId: o.id, score };
    if (typeof o.t === 'string') c.title = o.t.replace(/[^\w .'!-]/g, '').slice(0, 24);
    if (typeof o.d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(o.d)) c.date = o.d;
    if (typeof o.h === 'string' && /^[a-z0-9]{1,24}$/.test(o.h)) c.hash = o.h;
    if (typeof o.i === 'string' && /^a[A-Za-z0-9_-]*$/.test(o.i) && o.i.length <= MAX_LINK_LOG) c.inputs = o.i;
    return c;
  } catch {
    return null;
  }
}

/** The full link for a challenge, on top of the current page URL. */
export function challengeUrl(c: Challenge, base = location.href): string {
  const u = new URL(base);
  u.search = '';
  u.hash = '';
  u.searchParams.set('challenge', encodeChallenge(c));
  return u.toString();
}

/** Read (and remove from the address bar) a challenge parameter on boot. */
export function takeChallengeFromUrl(): Challenge | null {
  try {
    const u = new URL(location.href);
    const c = decodeChallenge(u.searchParams.get('challenge'));
    if (u.searchParams.has('challenge')) {
      u.searchParams.delete('challenge');
      history.replaceState(null, '', u.toString());
    }
    return c;
  } catch {
    return null;
  }
}

// ------------------------------------------------------------------ result card

export interface CardData {
  level: string;
  subtitle?: string;
  rank: Rank | null;
  score: number;
  accuracy: number;
  maxCombo: number;
  shards: number;
  title: string;
  date: string;
  seals?: { fullCombo: boolean; allPerfect: boolean };
  completed: boolean;
  progress: number;
}

const RANK_COL: Record<string, string> = { 'S+': '#b6ff2e', S: '#22f0ff', A: '#ff2bd6', B: '#9b5cff', C: '#ffd23f' };
const FONT = '"Bahnschrift Condensed", "Bahnschrift", "Avenir Next Condensed", "Roboto Condensed", "Arial Narrow", Impact, system-ui, sans-serif';

/** Draw the share card (1080 x 1350, 4:5) onto a canvas. */
export function drawResultCard(c: CardData, cv: HTMLCanvasElement = document.createElement('canvas')): HTMLCanvasElement {
  const W = 1080;
  const H = 1350;
  cv.width = W;
  cv.height = H;
  const g = cv.getContext('2d')!;
  // night sky
  const bg = g.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, '#120626');
  bg.addColorStop(0.55, '#07020f');
  bg.addColorStop(1, '#1a0433');
  g.fillStyle = bg;
  g.fillRect(0, 0, W, H);
  // sun
  const sun = g.createLinearGradient(0, 520, 0, 900);
  sun.addColorStop(0, '#ff2bd6');
  sun.addColorStop(1, '#ffd23f');
  g.save();
  g.beginPath();
  g.arc(W / 2, 900, 330, Math.PI, 0);
  g.clip();
  g.fillStyle = sun;
  g.globalAlpha = 0.28;
  g.fillRect(0, 560, W, 340);
  g.globalAlpha = 1;
  g.fillStyle = '#07020f';
  for (let i = 0; i < 7; i++) g.fillRect(0, 760 + i * 22, W, 4 + i * 2);
  g.restore();
  // perspective floor grid
  g.strokeStyle = 'rgba(255,43,214,.45)';
  g.lineWidth = 2;
  const hz = 900;
  for (let i = -12; i <= 12; i++) {
    g.beginPath();
    g.moveTo(W / 2 + i * 30, hz);
    g.lineTo(W / 2 + i * 260, H);
    g.stroke();
  }
  for (let k = 1; k < 9; k++) {
    const y = hz + (H - hz) * Math.pow(k / 8, 2.1);
    g.globalAlpha = 0.25 + k * 0.07;
    g.beginPath();
    g.moveTo(0, y);
    g.lineTo(W, y);
    g.stroke();
  }
  g.globalAlpha = 1;
  // header: logo + date
  g.textBaseline = 'alphabetic';
  g.font = `900 64px ${FONT}`;
  g.save();
  g.translate(72, 128);
  g.transform(1, 0, -0.2, 1, 0, 0);
  const lg = g.createLinearGradient(0, 0, 300, 0);
  lg.addColorStop(0, '#ff2bd6');
  lg.addColorStop(1, '#9b5cff');
  g.fillStyle = lg;
  g.fillText('NEON', 0, 0);
  g.strokeStyle = '#22f0ff';
  g.lineWidth = 3;
  g.strokeText('DASH', 190, 0);
  g.restore();
  g.font = `800 30px ${FONT}`;
  g.fillStyle = '#b4a6d4';
  g.textAlign = 'right';
  g.fillText(c.date, W - 72, 120);
  g.textAlign = 'left';
  // level name (big, skewed, chromatic)
  const fit = (text: string, max: number, size: number) => {
    let s = size;
    g.font = `900 ${s}px ${FONT}`;
    while (g.measureText(text).width > max && s > 40) { s -= 4; g.font = `900 ${s}px ${FONT}`; }
    return s;
  };
  fit(c.level, W - 144, 132);
  g.save();
  g.translate(72, 310);
  g.transform(1, 0, -0.14, 1, 0, 0);
  g.fillStyle = 'rgba(255,43,214,.85)';
  g.fillText(c.level, -4, 0);
  g.fillStyle = 'rgba(34,240,255,.85)';
  g.fillText(c.level, 4, 0);
  g.fillStyle = '#f6efff';
  g.fillText(c.level, 0, 0);
  g.restore();
  if (c.subtitle) {
    g.font = `800 32px ${FONT}`;
    g.fillStyle = '#b4a6d4';
    g.fillText(c.subtitle.toUpperCase(), 76, 362);
  }
  // rank stamp
  const rk = c.rank ?? (c.completed ? '—' : `${Math.floor(c.progress * 100)}%`);
  const col = (c.rank && RANK_COL[c.rank]) || '#ffd23f';
  g.save();
  g.translate(250, 560);
  g.rotate(-0.14);
  g.font = `900 ${c.rank === 'S+' ? 170 : 200}px ${FONT}`;
  const rw = Math.max(200, g.measureText(rk).width + 60);
  g.shadowColor = col;
  g.shadowBlur = 40;
  g.strokeStyle = col;
  g.lineWidth = 10;
  g.strokeRect(-rw / 2, -120, rw, 230);
  g.shadowBlur = 30;
  g.fillStyle = col;
  g.textAlign = 'center';
  g.fillText(rk, 0, 70);
  g.restore();
  // score
  g.textAlign = 'right';
  g.font = `900 128px ${FONT}`;
  g.fillStyle = '#f6efff';
  g.shadowColor = 'rgba(34,240,255,.6)';
  g.shadowBlur = 24;
  g.fillText(Math.round(c.score).toLocaleString('en-US'), W - 72, 560);
  g.shadowBlur = 0;
  g.font = `800 30px ${FONT}`;
  g.fillStyle = '#b4a6d4';
  g.fillText('SCORE', W - 72, 610);
  // seals
  const seals: string[] = [];
  if (c.seals?.allPerfect) seals.push('ALL PERFECT');
  else if (c.seals?.fullCombo) seals.push('FULL COMBO');
  if (seals.length) {
    g.font = `900 34px ${FONT}`;
    const sw = g.measureText(seals[0]).width + 40;
    g.fillStyle = '#b6ff2e';
    g.fillRect(W - 72 - sw, 640, sw, 54);
    g.fillStyle = '#07020f';
    g.fillText(seals[0], W - 92, 680);
  }
  // stats row
  g.textAlign = 'left';
  const stats: Array<[string, string]> = [
    [`${(c.accuracy * 100).toFixed(1)}%`, 'ACCURACY'],
    [Math.round(c.maxCombo).toLocaleString('en-US'), 'MAX COMBO'],
    [`${(c.shards & 1) + ((c.shards >> 1) & 1) + ((c.shards >> 2) & 1)}/3`, 'SHARDS'],
  ];
  const colW = (W - 144) / 3;
  stats.forEach(([v, l], i) => {
    const x = 72 + i * colW;
    g.fillStyle = 'rgba(20,8,40,.82)';
    g.fillRect(x, 760, colW - 18, 130);
    g.strokeStyle = 'rgba(190,160,255,.3)';
    g.lineWidth = 2;
    g.strokeRect(x, 760, colW - 18, 130);
    g.font = `900 64px ${FONT}`;
    g.fillStyle = '#f6efff';
    g.fillText(v, x + 22, 838);
    g.font = `800 24px ${FONT}`;
    g.fillStyle = '#b4a6d4';
    g.fillText(l, x + 22, 872);
  });
  // title badge
  g.font = `900 40px ${FONT}`;
  const tw = g.measureText(c.title).width + 60;
  g.save();
  g.translate(72, 1180);
  g.transform(1, 0, -0.2, 1, 0, 0);
  g.fillStyle = '#22f0ff';
  g.fillRect(0, -50, tw, 66);
  g.fillStyle = '#04121a';
  g.fillText(c.title, 30, 0);
  g.restore();
  g.font = `800 26px ${FONT}`;
  g.fillStyle = '#b4a6d4';
  g.fillText('PLAYER TITLE', 76, 1240);
  g.textAlign = 'right';
  g.fillText('one tap · on the beat', W - 72, 1240);
  return cv;
}

export function cardBlob(cv: HTMLCanvasElement): Promise<Blob | null> {
  return new Promise((res) => {
    try { cv.toBlob((b) => res(b), 'image/png'); } catch { res(null); }
  });
}

/**
 * Share the card (Web Share API with a file when supported), else download it.
 * Returns what happened: 'shared' | 'downloaded' | 'cancelled' | 'failed'.
 */
export async function shareCard(c: CardData, link?: string): Promise<'shared' | 'downloaded' | 'cancelled' | 'failed'> {
  const cv = drawResultCard(c);
  const blob = await cardBlob(cv);
  if (!blob) return 'failed';
  const file = new File([blob], `neon-dash-${c.level.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.png`, { type: 'image/png' });
  const text = `${c.level}: ${c.rank ?? Math.floor(c.progress * 100) + '%'} · ${Math.round(c.score).toLocaleString('en-US')} in Neon Dash${link ? '. Beat it:' : ''}`;
  const nav = navigator as Navigator & { canShare?: (d: ShareData) => boolean };
  try {
    if (nav.share && nav.canShare?.({ files: [file] })) {
      await nav.share({ files: [file], text, url: link });
      return 'shared';
    }
  } catch (e) {
    if ((e as DOMException)?.name === 'AbortError') return 'cancelled';
  }
  try {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = file.name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    return 'downloaded';
  } catch {
    return 'failed';
  }
}

/** Copy a link (or share it as text where copying is unavailable). */
export async function shareLink(url: string, text: string): Promise<'shared' | 'copied' | 'failed'> {
  try {
    await navigator.clipboard.writeText(url);
    return 'copied';
  } catch { /* fall through */ }
  try {
    if (navigator.share) { await navigator.share({ text, url }); return 'shared'; }
  } catch { /* cancelled */ }
  return 'failed';
}
