/**
 * Opening a shared level link (#lvl=…): a preview card with the level's facts
 * and a verified badge that is recomputed on this device (the link's own
 * "verified" flag is never trusted). Actions: play, save to library, remix.
 */
import type { Game } from '../app/game';
import { registerCustomLevel } from '../app/levels';
import { THEMES } from '../render/palette';
import { SONGS } from '../songs/index';
import { AnalysisClient } from './client';
import { decodeDoc } from './codec';
import { compileDoc } from './compile';
import { docEndBeat, type EditorDoc } from './doc';
import { drawThumb, esc, ICON, modal, toast } from './kit';
import { newLevelId, saveLevel } from './library';
import { songLabel } from './templates';

export const LINK_RE = /[#&]lvl=([A-Za-z0-9_-]+)/;

export function hashHasLevel(hash = location.hash): boolean {
  return LINK_RE.test(hash);
}

function clearHash(): void {
  try { history.replaceState(null, '', location.pathname + location.search); } catch { /* sandboxed */ }
}

let open = false;

/** Start a shared or edited level in the game, as a normal full run. */
export async function playDoc(game: Game, doc: EditorDoc): Promise<void> {
  const { level } = compileDoc(doc);
  registerCustomLevel(level);
  if (doc.themeId && THEMES[doc.themeId]) THEMES[level.id] = THEMES[doc.themeId];
  await game.start(level.id, 'normal');
}

export async function showSharedLevel(game: Game, hash = location.hash): Promise<void> {
  if (open) return;
  const m0 = LINK_RE.exec(hash);
  if (!m0) return;
  open = true;
  let doc: EditorDoc;
  let claims = false;
  try {
    ({ doc, claimsVerified: claims } = await decodeDoc(m0[1]));
  } catch (e) {
    open = false;
    clearHash();
    toast(`That level link is broken: ${e instanceof Error ? e.message : e}`, 'err');
    return;
  }
  const client = new AnalysisClient();
  const m = modal('Shared level', { id: 'edPreview', onClose: () => { open = false; client.dispose(); clearHash(); } });
  const song = SONGS[doc.songId];
  const bars = Math.round(docEndBeat(doc) / 4);
  const stars = (n: number) => (n ? '★'.repeat(n) + '☆'.repeat(5 - n) : '?');
  m.body.innerHTML = `<div class="edp-card">
    <h3 class="edp-name">${esc(doc.name)}</h3>
    <div class="edp-by">${doc.author ? `by ${esc(doc.author)}` : 'by an anonymous builder'}</div>
    <canvas class="edp-thumb" aria-hidden="true"></canvas>
    <dl class="edp-facts">
      <div><dt>Song</dt><dd>${esc(song ? song.title : doc.songId)}</dd></div>
      <div><dt>Length</dt><dd>${bars} bars</dd></div>
      <div><dt>Difficulty</dt><dd data-stars>${doc.difficulty ? stars(doc.difficulty) : '…'}</dd></div>
    </dl>
    <div class="edp-badge busy" data-badge>Checking on this device…</div>
    <div class="edm-row"><button class="ed-btn primary" data-play>${ICON.play}<span>PLAY</span></button><button class="ed-btn" data-save>SAVE TO LIBRARY</button><button class="ed-btn ghost" data-remix>REMIX</button></div>
  </div>`;
  requestAnimationFrame(() => drawThumb(m.body.querySelector('.edp-thumb') as HTMLCanvasElement, doc));
  const badge = m.body.querySelector('[data-badge]') as HTMLElement;
  let verifiedId = '';
  let proofStars = 0;
  client.prove(doc).then((p) => {
    if (!badge.isConnected) return;
    verifiedId = p.verified ? p.levelId : '';
    proofStars = p.stars;
    badge.className = `edp-badge ${p.verified ? 'ok' : 'no'}`;
    badge.innerHTML = p.verified ? `${ICON.check}<span>Verified here: the solver clears it</span>`
      : `<span>Not verified${claims ? ' (the link claimed it was)' : ''}: ${esc(p.reason)}</span>`;
    if (!doc.difficulty) (m.body.querySelector('[data-stars]') as HTMLElement).textContent = stars(p.stars);
  }).catch(() => {
    if (!badge.isConnected) return;
    badge.className = 'edp-badge no';
    badge.textContent = 'Could not check this level on this device';
  });
  const save = () => {
    const id = newLevelId();
    saveLevel(id, doc, { verifiedId, stars: proofStars });
    return id;
  };
  m.body.querySelector('[data-play]')!.addEventListener('click', async () => {
    m.close();
    try { await playDoc(game, doc); } catch (e) { toast(`Cannot start this level: ${e instanceof Error ? e.message : e}`, 'err'); }
  });
  m.body.querySelector('[data-save]')!.addEventListener('click', () => {
    save();
    toast(`Saved ${doc.name} to your editor library`);
    const b = m.body.querySelector('[data-save]') as HTMLButtonElement;
    b.disabled = true;
    b.textContent = 'SAVED';
  });
  m.body.querySelector('[data-remix]')!.addEventListener('click', async () => {
    const id = save();
    m.close();
    const { editorFor } = await import('./ui');
    const ed = editorFor(game);
    ed.load({ ...doc, name: doc.name }, id);
    ed.open();
    toast(`Remixing ${doc.name} · ${songLabel(doc.songId)}`);
  });
}
