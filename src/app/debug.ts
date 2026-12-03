/**
 * Hidden debug overlay (`?debug=1`): last judgement offset, audio clock vs
 * sim drift, fps, quality tier and renderer stats. Updated 4x per second
 * with a single textContent write.
 */
import type { Game } from './game';

export function installDebugOverlay(game: Game): HTMLElement {
  const el = document.createElement('pre');
  el.id = 'debugOverlay';
  el.setAttribute('aria-hidden', 'true');
  el.style.cssText = 'position:fixed;left:6px;bottom:6px;z-index:99;margin:0;padding:6px 8px;font:11px/1.35 ui-monospace,monospace;'
    + 'color:#b6ff2e;background:rgba(0,0,0,.72);pointer-events:none;white-space:pre;';
  document.body.appendChild(el);
  let frames = 0;
  let last = performance.now();
  let fps = 0;
  let maxDrift = 0;
  const loop = (now: number) => {
    requestAnimationFrame(loop);
    frames++;
    // audio clock (raw, unsmoothed) vs the smoothed clock the sim steps to
    if (game.screen === 'play') maxDrift = Math.max(maxDrift, Math.abs(game.audio.rawSongTime() - game.audio.songTime()) * 1000);
    if (now - last < 250) return;
    fps = (frames * 1000) / (now - last);
    frames = 0;
    last = now;
    const a = game.audio;
    const raw = a.rawSongTime();
    const smooth = a.songTime();
    const sim = game.run.state.t;
    const j = game.lastJudge;
    const st = game.rendererStats() as Record<string, number | string> | null;
    const lat = a.latencyInfo;
    el.textContent = [
      `judge  ${j ? `${j.grade.toUpperCase()} ${j.offsetMs >= 0 ? '+' : ''}${j.offsetMs.toFixed(1)} ms${j.auto ? ' (auto)' : ''}` : '-'}`,
      `clock  ${a.clockSource}  raw-smooth ${((raw - smooth) * 1000).toFixed(1)} ms (max ${maxDrift.toFixed(1)})`,
      `sim    song-sim ${((smooth - sim) * 1000).toFixed(1)} ms  beat ${game.run.state.beat.toFixed(2)}`,
      `out    ${(lat.output * 1000).toFixed(0)}+${(lat.base * 1000).toFixed(0)} ms  offset ${game.settings.audioOffsetMs} ms`,
      `fps    ${fps.toFixed(0)}  quality ${game.currentQuality}  ${game.rendererKind}`,
      st ? `gfx    particles ${st.particles ?? '-'}  draws ${st.drawCalls ?? '-'}  js ${typeof st.jsMsAvg === 'number' ? st.jsMsAvg.toFixed(2) : '-'} ms  res ${typeof st.resScale === 'number' ? st.resScale.toFixed(2) : '-'}` : 'gfx    -',
      `level  ${game.level.id}  ${game.kind}${game.kind === 'endless' ? ` stage ${game.endlessStage}` : ''}`,
    ].join('\n');
    maxDrift = 0;
  };
  requestAnimationFrame(loop);
  return el;
}
