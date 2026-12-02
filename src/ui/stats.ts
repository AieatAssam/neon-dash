/** STATS: lifetime numbers, per-level death heatmap sparklines, achievements. */
import { ACHIEVEMENTS, levelForXp } from '../app/cosmetics';
import { DEATH_BUCKETS, getProfile, getSave, levelProgress } from '../app/progress';
import { levelIds, levelInfo } from './levelinfo';
import { $, esc, fmt, formatTime, pct } from './util';

function spark(h: number[] | undefined): string {
  const W = 120;
  const H = 26;
  const data = h ?? new Array<number>(DEATH_BUCKETS).fill(0);
  const max = Math.max(1, ...data);
  const bw = W / data.length;
  const bars = data.map((v, i) => {
    const bh = v ? Math.max(2, (v / max) * (H - 2)) : 1;
    return `<rect x="${(i * bw + 0.5).toFixed(1)}" y="${(H - bh).toFixed(1)}" width="${(bw - 1).toFixed(1)}" height="${bh.toFixed(1)}" class="${v === max && v > 0 ? 'hot' : v ? '' : 'zero'}"/>`;
  }).join('');
  return `<svg class="spark" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Where you fall: ${data.reduce((a, b) => a + b, 0)} deaths">${bars}</svg>`;
}

export function renderStats(): void {
  const s = getSave();
  const p = getProfile();
  const t = p.totals;
  const judged = t.perfects + t.greats + t.oks + t.misses;
  const lv = levelForXp(p.xp);
  const cells: Array<[string, string]> = [
    ['Player level', `${lv.level}`],
    ['XP', fmt(p.xp)],
    ['Attempts', fmt(t.attempts)],
    ['Clears', fmt(t.clears)],
    ['Jumps', fmt(t.jumps)],
    ['PERFECT rate', judged ? `${((t.perfects / judged) * 100).toFixed(1)}%` : '—'],
    ['Best combo', fmt(p.bestCombo)],
    ['Play time', formatTime(t.playSec)],
    ['Overdrives', fmt(t.overdrives)],
    ['Daily streak', `${p.daily.streak} (best ${p.daily.bestStreak})`],
  ];
  const rows = levelIds().map((id) => {
    const info = levelInfo(id);
    const lp = levelProgress(s.levels, id);
    return `<div class="lvrow" style="--acc:${esc(info.accent)}">
      <span class="lvrow-n">${String(info.index + 1).padStart(2, '0')}</span>
      <span class="lvrow-name">${esc(info.name)}<small>${lp.clears ? `${lp.clears} clears · best ${lp.bestRank ?? '—'}` : `best ${pct(lp.bestProgress)}`} · ${lp.attempts} tries</small></span>
      ${spark(p.deaths[id])}
    </div>`;
  }).join('');
  $('statsPane').innerHTML = `
    <div class="statgrid">${cells.map(([k, v]) => `<div class="sg"><b>${esc(v)}</b><small>${esc(k)}</small></div>`).join('')}</div>
    <h3>Where you fall</h3>
    <p class="hint">Each bar is a slice of the level, start to finish. Taller means more deaths there.</p>
    <div class="lvrows">${rows}</div>`;
  const got = ACHIEVEMENTS.filter((a) => p.achievements[a.id]).length;
  $('achPane').innerHTML = `<p class="ach-count"><b>${got}</b> of ${ACHIEVEMENTS.length} unlocked</p><div class="achs">${ACHIEVEMENTS.map((a) => {
    const on = !!p.achievements[a.id];
    return `<div class="ach${on ? ' on' : ''}"><i aria-hidden="true"></i><b>${esc(a.name)}</b><small>${esc(a.desc)}</small></div>`;
  }).join('')}</div>`;
}
