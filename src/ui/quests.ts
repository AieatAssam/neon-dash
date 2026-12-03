/** QUESTS panel: today's three daily quests, the quest streak, and every level's missions. */
import { missionsFor } from '../app/missions';
import { todaysQuests } from '../app/meta';
import { QUEST_SET_VOLTS, QUEST_VOLTS } from '../app/quests';
import { getProfile, isLevelUnlocked, secretRule } from '../app/progress';
import { getLevel } from '../levels/index';
import { levelIds, levelInfo } from './levelinfo';
import { $, esc, fmt } from './util';

export function questBadge(): string {
  const q = todaysQuests();
  const done = q.done.filter(Boolean).length;
  return done >= 3 ? '✓' : `${done}/3`;
}

export function renderQuests(): void {
  const q = todaysQuests();
  const p = getProfile();
  const rows = q.ids.map((_, i) => {
    const f = Math.min(1, q.progress[i] / q.targets[i]);
    return `<li class="q${q.done[i] ? ' done' : ''}">
      <span class="q-check" aria-hidden="true"></span>
      <span class="q-main"><b>${esc(q.labels[i])}</b><span class="q-bar"><i style="transform:scaleX(${f.toFixed(3)})"></i></span></span>
      <span class="q-n">${q.done[i] ? `+${QUEST_VOLTS}` : `${fmt(q.progress[i])}/${fmt(q.targets[i])}`}</span>
    </li>`;
  }).join('');
  const ids = levelIds();
  const missions = ids.map((id) => {
    if (secretRule(id) && !isLevelUnlocked(ids, id)) return `<li class="ml locked"><b>??????</b><span class="ml-text">Secret level</span></li>`;
    let ms: ReturnType<typeof missionsFor> = [];
    try { ms = missionsFor(id, getLevel(id)); } catch { return ''; }
    const mask = p.missions[id] ?? 0;
    return `<li class="ml"><b>${esc(levelInfo(id).name)}</b><span class="ml-list">${ms.map((m) => `<span class="${mask & (1 << m.index) ? 'done' : ''}"><i aria-hidden="true"></i>${esc(m.label)} <em>+${m.volts}</em></span>`).join('')}</span></li>`;
  }).join('');
  $('questsPane').innerHTML = `
    <div class="q-head">
      <div><small>TODAY</small><b>${q.done.filter(Boolean).length} / 3 done</b></div>
      <div><small>QUEST STREAK</small><b>${q.streak} day${q.streak === 1 ? '' : 's'}</b></div>
      <div><small>VOLTS</small><b class="volts">${fmt(p.volts)}</b></div>
    </div>
    <ol class="q-list">${rows}</ol>
    <p class="hint q-note">Each quest pays ${QUEST_VOLTS} volts, all three ${QUEST_SET_VOLTS} more. New quests every day; skipping a day only restarts the streak (best ${q.bestStreak}).</p>
    <h3 class="q-h">Level missions</h3>
    <ul class="m-list">${missions}</ul>`;
}
