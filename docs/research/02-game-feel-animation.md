# Neon Dash: Game Feel, Animation and Neon Rendering Brief

Scope: one-tap rhythm auto-runner, HTML5 Canvas + TypeScript, phones and desktop, 60 fps target on mid-range phones.

**Tags:** [src] = from a listed source. [eng] = engineering starting value, tune on device. [unverified] = not confirmed from a primary source.

Frame math at 60 fps: 1 frame = 16.7 ms; 3 = 50 ms; 4 = 67 ms; 5 = 83 ms; 6 = 100 ms; 8 = 133 ms.

Source access: `maddymakesgames.com` (Celeste forgiveness) and `gamejuice.pages.dev` (screen shake guide) did not resolve from this session. Their figures are from search snippets only. Allow those hosts to re-check.

---

## 0. Top rules

1. Every feedback layer ends before the next beat. Nothing over about 300 ms blocks input or the beat clock.
2. Simulation runs on a fixed 60 Hz step. Hit-stop and slow motion scale the simulation, never the audio. Music does not pause.
3. Feedback is additive and clamped (shake trauma, flash alpha, zoom).
4. At most 3 flashes per second, and beat strobing stays dim or confined to small regions (section 7).
5. Death to controllable input is at most 350 ms. Retry has no menu.
6. Pool every particle and sprite. No allocation in the frame loop.
7. Glow is pre-rendered sprites plus low-res bloom. Never `shadowBlur` per frame.
8. Adaptive quality, DPR cap 2 (1.5 on low-end).
9. Ship reduced-motion and a shake-intensity slider from day one.
10. Perfect-timed hits do not freeze the runner. A freeze breaks the rhythm.

---

## 1. Game feel canon

| Source | Takeaway |
|---|---|
| Jonasson and Purho, "Juice It or Lose It", GDC Vault 1016487 (GDC Europe 2012) [src] | Juice is cheap polish added to a working core: wobble, squirt, bounce, small sounds. Add it after controls feel right. One source names Nordic Game as venue; trust GDC Vault. |
| Jan Willem Nijman (Vlambeer), "The Art of Screenshake" [src] | Layer effects one at a time on a bare shooter, measuring each. Search results say INDIGO 2013, not GDC. |
| Steve Swink, *Game Feel* [src] | Game feel = "real-time control of virtual objects in a simulated space, with interactions emphasised by polish". Responsiveness comes first; juice amplifies it. Squash, timing and anticipation convey weight. |
| Eiserloh, "Juicing Your Cameras With Math", GDC 2016 [src] | Trauma-based shake with Perlin-noise offsets (section 3a). |
| Celeste forgiveness [src] | Coyote time, jump buffer, corner correction. The biggest lever for "felt fair". |

### Celeste values

| Mechanic | Value | Tag |
|---|---|---|
| Coyote time | 5 frames (83 ms) after leaving a ledge | [src: Celeste Wiki, DGMI wiki] |
| Jump buffer | Not published. Community start point 6 to 8 frames (100 to 133 ms) | [unverified] |
| Corner correction (upward) | Nudge sideways 1 to 4 px out of a ledge corner while rising, if that clears the block. Celeste's pixel threshold is not published. | mechanism [src: Godot forum]; value [unverified] |
| Dash corner correction | Same, rotated 90 degrees for horizontal dashes | [src] |

Rules [eng]:
- Coyote timer starts when grounded goes false without a jump. Reset on jump.
- Jump buffer set on press, consumed on first grounded frame, expires after window.
- Corner correction runs only while rising. Try 1 to 4 px offsets each way; accept the first that clears.
- Keep forgiveness in the simulation so replays stay deterministic.

---

## 2. Animation on a geometric player

Transform the body sprite only. Collision uses the axis-aligned box.

### Squash and stretch (volume-preserving: scaleX = 1 / scaleY) [eng]

| Moment | (sx, sy) | Duration | Easing |
|---|---|---|---|
| Anticipation crouch | (1.2, 0.8) | 4 frames (67 ms) | easeInQuad |
| Takeoff stretch | (0.85, 1.2) | 3 frames, then release | easeOutCubic |
| Air, rising | (0.95, 1.05) scaled by vertical velocity, clamp 1.1 | continuous | linear |
| Land impact | (1.25, 0.75) | 1 frame, instant | none |
| Land hold | same | 2 frames | none |
| Recovery to (1, 1) | | 120 ms | easeOutBack (about 8 to 10 percent overshoot) |

- Set squash instantly; ease only the release.
- Pivot at feet on land, centre on jump.
- Keep outline stroke width fixed in px. Scaling strokes ruins the neon look.

### Anticipation, follow-through, rotation

- Anticipation crouch is 4 frames before a jump. Input is still buffered, so responsiveness is unchanged.
- Follow-through: a trailing tail or secondary outline on a damped spring. k = 200 to 300, zeta = 0.6, `c = 2 * zeta * sqrt(k)`. Integrate on the fixed step.
- Air rotation: constant angular speed, e.g. 360 degrees per 500 ms. Cosmetic only.
- Land snap: rotate to nearest 90 degrees over 80 ms, easeOutCubic. Never rest at 37 degrees.

### Trails

- 5 ghosts, one spawned every 2 frames (33 ms). Alpha 0.35 for the newest, times 0.7 per older ghost.
- Ghosts are pre-rendered sprites. A trail is the main speed read and is cheaper than particles.

### Secondary motion

- 2 to 3 small particles bounce off on land.
- Idle bob ±1 px at 1.5 Hz, rare (the runner is mostly moving).

---

## 3. Feedback layering

### 3a. Trauma shake [src: Eiserloh, secondary description; verify]

- `trauma` in [0, 1]. Each event adds to it and clamps at 1.
- Decay: `trauma = max(0, trauma - 1.2 * dt)` per second (1.0 lasts about 0.8 s). [eng]
- Offset: `maxOffset * trauma^2 * noise(t * freq)`, separate x and y noise channels, optional rotation 0.5 to 1 degree.
- `maxOffset` = 12 px at 1280 wide, scaled by `height / 720`. Noise speed `freq` 25 to 35 per second. [eng]
- Clamp total offset to 16 px.
- Apply to the world transform only. HUD draws outside the shake transform.

| Trauma added | Offset (12 px max) | Use |
|---|---|---|
| 0.15 | 0.3 px | Jump |
| 0.5 | 3 px | Land |
| 0.6 | 4.3 px | Combo milestone |
| 1.0 | 12 px | Death |

### 3b. Hit-stop

- Hit-stop = simulation time-scale 0 for N frames. Audio and beat clock keep running; visuals freeze.
- General hitstop guidance [src: SSBWiki and blogs, not Hollow Knight or Street Fighter specific]: light hits 2 to 4 frames, heavy up to about 12, past about 20 feels like a bug.
- Neon Dash: perfect input 0 frames; milestone 2 frames; death 4 frames; level complete 0.
- Freezes over 3 frames break the perceived beat.

### 3c. Per-event table

| Event | Particles | Shake (trauma) | Hit-stop | Flash / chroma / zoom | Sound | Haptic (Android `vibrate`) |
|---|---|---|---|---|---|---|
| Jump | 4 to 6 dust, 250 ms life, 60 to 120 px/s | 0.15 | 0 | none | up-blip, pitch ±4 percent | 6 ms |
| Land | 6 to 8 sparks, 300 ms | 0.5 (3 px), 120 ms decay | 0 | ground-line flash alpha 0.4, 80 ms | thud, pitch -5 percent | 10 ms |
| Perfect input (±40 ms of beat) | ring burst, 10, 350 ms | 0.1 | **0** | zoom 1.02, 120 ms easeOutQuad; bg flash 0.15, 100 ms | bright chord stab | 12 ms |
| Combo milestone (10, 25, 50, 100) | 24 burst, 500 ms | 0.6 (4 px) | 2 frames | zoom 1.04, 150 ms; chroma 2 px, 100 ms; accent swap 120 ms | rising arpeggio | 20 ms |
| Collect | ring, 8, 250 ms | 0.1 | 0 | pop scale 1 to 1.4 to 0, 200 ms easeOutBack | blip, +1 semitone per streak step (cap +12) | 8 ms |
| Death | shards 12 to 20, 200 to 500 px/s, 400 ms | 1.0 (12 px), about 0.8 s decay | 4 frames | white flash **1 frame max** alpha 0.6; chroma 3 px, 120 ms; desaturate 40 percent, 200 ms | dry glitch-crunch | 25 ms |
| Respawn | fade-in from ghost, 100 ms | 0 | 0 | grid pulse | riser, 150 ms | 0 |
| Level complete | fireworks, 60, over 1.5 s | 0.3 | 0 | zoom out 1.0 to 0.9, 600 ms easeInOutCubic; palette cycle 1.2 s | sting, music fills | 40 ms pattern |

Notes: zoom punches return with easeOutQuad over the same duration. Chroma and zoom fire only on the strongest event in a frame (stagger 1 to 2 frames otherwise).

### 3d. Chromatic aberration in Canvas 2D [eng]

Render to an offscreen canvas, then draw three tinted copies with `'lighter'`, offset ±2 to 3 px. Three full-frame draws, so milestone and death only. In WebGL this is one shader pass.

### 3e. Sound and haptics

- `navigator.vibrate` works on Android, not iOS Safari. Degrade silently.
- Schedule sound on the audio clock, not `setTimeout`. Offset visuals by `AudioContext.outputLatency`.
- Pitch ±3 to 5 percent random per play. [eng]

### 3f. Avoid

- Shake that moves collision boxes or obstacles.
- Shake, zoom and chroma firing on one frame without stagger.
- Freezes over 3 frames during play.
- Particles over 30 percent of playfield width near the runner's path.
- Full-alpha flashes every beat.
- Reduced-motion modes that remove gameplay-readable feedback. Cut only decoration.

---

## 4. Beat-reactive visuals

### 4a. Envelope

```
on beat:      v = 1.0               // instant attack
every frame:  v *= exp(-dt / tau)   // time-constant release
out = base + amplitude * v
```

Equivalent one-pole form: `k = 1 - exp(-dt / tau)`, `v += (target - v) * k`. Time-constant framing [src: CCRMA ADSR notes]. Tau values below are [eng]. Beat attacks take 0 frames; smoothing the attack makes pulses late.

For a continuous audio envelope (no grid): attack coefficient 0.5 to 0.9, release 0.05 to 0.2 per frame at 60 fps [eng; visualizer write-up, DEV Community].

### 4b. What pulses on what

| Element | Trigger | Amplitude | tau | Notes |
|---|---|---|---|---|
| Background gradient | every beat | brightness +8 to 12 percent | 150 ms | Keep luminance change under 10 percent where possible |
| Ground grid | every beat | line alpha +0.2 | 120 ms | Scroll speed ×1.02 on beat |
| Obstacle glow | every beat | sprite scale +6 percent, alpha +0.15 | 90 ms | Pulse only obstacles on the tempo grid |
| Camera zoom | every beat | 1.0 to 1.012 | 150 ms | Small |
| Camera zoom | every bar (4 beats) | 1.0 to 1.025 | 250 ms | Downbeat emphasis |
| Speed lines | section change | alpha 0 to 0.5 | 400 ms | Radial out from centre |
| Palette | section change | cross-fade 300 to 500 ms | on bar line | Lerp in linear RGB or hue; avoid grey mud |

### 4c. Section change

Swap palette on the bar line. Fire speed lines once. Set a new base tau for the section so the beat feel shifts with the music.

### 4d. Audio latency

Measure `outputLatency` + `baseLatency` (typically 20 to 100 ms on phones [eng]). Offset visual beat triggers by it. Provide a ±100 ms calibration slider.

---

## 5. Neon rendering in Canvas 2D

### Why `shadowBlur` is slow

- It blurs per draw, every frame. MDN says avoid it where possible; web.dev calls blurred primitives very expensive [src].
- Mozilla bug reports say it is orders of magnitude slower in Firefox than Blink [src]. Rule: zero `shadowBlur` in the frame loop.

### Pre-rendered glow sprites

- At load, draw each glow shape once with `shadowBlur` onto an offscreen canvas. Reuse it with `drawImage` [src: MDN, hyring.com].
- Size the offscreen canvas snugly around the shape plus margin. Oversized canvases cost more to copy than they save [src: web.dev].
- One sprite per colour and size. Four colours (hot pink, cyan, acid green, violet) × about 6 sizes = 24 sprites [eng].
- Blend with `globalCompositeOperation = 'lighter'` so overlapping glow adds [eng].

### Bloom at reduced resolution [eng; Nordeus and Arm mobile talks]

1. Draw scene to a main offscreen canvas at render resolution.
2. Downsample to a 1/4-resolution canvas.
3. Blur by drawing small canvas over itself with small offsets, or two downscale-upscale passes (Kawase / dual-filter style).
4. Composite back with `'lighter'` at alpha 0.25 to 0.45.

Budget: about 1.5 to 2 ms on a mid phone. Arm and Nordeus both found full-resolution multi-pass bloom too costly at 60 fps on mid-range devices; Nordeus reached 60 fps with a texture-based approach that avoids full-screen passes [src].

### Pooling and GC

- Preallocate pools (about 1024 particles, 64 ghosts) as struct-of-arrays `Float32Array`s [eng].
- Cache `fillStyle` and `strokeStyle` strings per colour; building colour strings per frame creates garbage.
- Sort particles by colour and batch draws.

### DPR and adaptive quality [eng]

- DPR cap 2 on phones and desktop, 1.5 on low-end.
- Average frame time over 60 frames. Above 14 ms for 1 s: render scale ×0.75 (floor 0.5). Below 10 ms for 3 s: step back up.
- Degrade order: bloom off, particle cap halved, trail 5 to 3 ghosts, then render scale.

### WebGL?

- The Canvas 2D stack above should hold 60 fps for this game on mid phones.
- WebGL pays off for per-pixel neon (SDF glow, full-quality bloom, shader chromatic aberration, thousands of instanced particles). MDN's best-practice guide recommends batching and atlases [src].
- Recommendation: build a small `Renderer` interface now, implement Canvas 2D first, and add a raw WebGL2 instanced backend only if device profiling misses 60 fps. Skip heavy libraries.
- No authoritative Canvas 2D vs WebGL mobile particle benchmark found [unverified]. Profile on real phones.

---

## 6. UI and UX polish

| Element | Value |
|---|---|
| Menu transition | 220 ms; easeOutCubic in, easeInCubic out |
| Button press | scale 0.94 in 60 ms, release 120 ms easeOutBack; total under 150 ms |
| Result count-up | 900 to 1200 ms easeOutCubic; tick sound every 4th step |
| Rank stamp | scale 2.5 to 1.0 in 180 ms easeInQuad, then 1-frame 4 px shake and 60 ms flash |
| New best | pulse on number, tau 200 ms, once per run |
| HUD | at least 16 px at 1x; 4.5:1 contrast minimum; critical info in fixed corners, outside shake transform |
| Level complete | 1.5 s celebration; skip available from 0.3 s |

Readability [eng]: hazards never share a hue with the background (no pink spikes on pink); reserve acid green for collectibles and cyan for the safe path.

---

## 7. Death, respawn, instant retry

Target: impact to controllable in 350 ms, never over 400 ms.

| Time | Event |
|---|---|
| 0 ms | Death. Simulation freeze 4 frames (67 ms). Shake 1.0, 1-frame white flash, shards spawn. |
| 67 ms | Simulation resumes. Shards fly out (400 ms life). Shake decays. |
| 150 ms | Input accepted; a tap queues retry. |
| 200 ms | Fade to world background (not black). |
| 250 ms | Respawn at checkpoint; fade-in from ghost silhouette over 100 ms. |
| 300 ms | Controllable. Music resumes on the bar (ducking returns in 80 ms). |
| 350 ms | HUD returns. Run is live. |

- No menu between attempts. Run summary and results appear after the run ends.
- Buffer input through the death animation; do not drop taps.
- Respawn on a beat, so the first jump is on rhythm.
- Death counter ticks in the HUD with a 120 ms pulse.
- Keep the level preloaded and the audio buffer warm; no loading screen on retry.

---

## 8. Photosensitivity, reduced motion, settings

### WCAG flash rules [src]

- WCAG 2.3.1: no more than 3 flashes in any one-second period, or below the general and red flash thresholds. General flash = opposing relative-luminance change of 10 percent or more, darker state below 0.80. Red flash covers saturated red transitions. Thresholds differ by WCAG version; check the Understanding page you target.
- WCAG 2.3.2 (AAA): no area or brightness allowance; 3 per second maximum.

### Neon Dash limits

- Full-screen flashes (white, inversion, big palette swaps): at most 3 per second, aim for 2.
- Beat math: 140 BPM = 2.33 beats per second, one flash pair per beat, which passes. At 180 BPM, 8th-note pulses hit 6 per second. **8th or 16th pulses must be dim (under 10 percent luminance change) or small.**
- Death flash: one frame, at most once per 330 ms.
- Saturated red spikes and warnings are the riskiest; cap separately and keep them off full-screen fills.
- Beat strobing is a setting; default gentle.

### Reduced motion and settings

- Honour `prefers-reduced-motion: reduce`; also offer an in-game toggle.
- Reduced mode: shake 0, chroma off, zoom punch off, beat pulses at 30 percent, flashes off except one-frame death, speed lines off. Particles and HUD stay.
- Settings: shake intensity 0 to 100 percent, flash intensity 0 to 100 percent, particle density, bloom on or off, reduced motion.
- Store settings in `localStorage`, every access wrapped in try/catch.

---

## 9. Open questions

1. Celeste's jump-buffer length and corner-correction threshold. Decompile Celeste.exe (dnSpy or ILSpy) or find a code-citing write-up.
2. Eiserloh's exact trauma exponent (square vs cubic) and noise parameters. Check the GDC Vault slides.
3. Canvas 2D vs WebGL particle throughput on target phones. Needs a prototype benchmark.
4. iOS Safari haptic alternative.

---

## Sources

Opened or seen in search results. Snippets were not opened unless noted.

- Jonasson and Purho, "Juice It or Lose It", GDC Vault: https://gdcvault.com/play/1016487/Juice-It-or-Lose
- Game Developer, "Indies, resist the urge to 'juice it or lose it'": https://gamedeveloper.com/design/video-indies-resist-the-urge-to-juice-it-or-lose-it-
- Vlambeer "Art of Screenshake" recreation, DK Liao devlog: https://dkliao.itch.io/the-art-of-screenshake-recreation/devlog/451576/quick-breakdown-of-all-the-effects
- Steve Swink, *Game Feel*, Elsevier: https://shop.elsevier.com/books/game-feel/swink/978-0-12-374328-2
- Swink, "Principles of Virtual Sensation", Game Developer: https://www.gamedeveloper.com/design/principles-of-virtual-sensation
- Eiserloh, "Math for Game Programmers: Juicing Your Cameras With Math", GDC Vault: https://gdcvault.com/play/1023146/Math-for-Game-Programmers-Juicing
- Game Developer, "Sprucing up cameras with math": https://gamedeveloper.com/programming/video-sprucing-up-cameras-with-math
- Bevy 2D screen shake example: https://bevy.org/examples/camera/2d-screen-shake/
- DGMI Wiki, Coyote Time: https://dgmiwiki.wpi.edu/mechanic/coyote_time
- Celeste Wiki (coyote time, 5 frames): https://celestegame.fandom.com/wiki/File:Wave_hyper.gif
- GamesSpot, Celeste dev on game feel: https://www.gamespot.com/articles/celeste-dev-explains-how-they-made-their-game-feel/1100-6474775/
- Godot forum, "Corner correction (like in Celeste)": https://forum.godotengine.org/t/corner-correction-like-in-celeste/15784
- Gamedev.net, "Your players hate missed jump inputs": https://gamedev.net/news/4298-your-players-hate-missed-jump-inputs-heres-why/
- SSBWiki, Hitlag: https://www.ssbwiki.com/Hitlag
- W3C, WCAG 2.2 Understanding SC 2.3.1: https://www.w3.org/WAI/WCAG22/Understanding/three-flashes-or-below-threshold.html
- W3C, WCAG 2.1 Understanding SC 2.3.1: https://www.w3.org/WAI/WCAG21/Understanding/three-flashes-or-below-threshold
- W3C WCAG 3 draft, no flashing over threshold: https://www.w3.org/WAI/WCAG3/informative/animation-and-movement/avoid-physical-harm/no-flashing-over-threshold/
- MDN, Optimizing canvas: https://developer.mozilla.org/en-US/docs/Web/API/Canvas_API/Tutorial/Optimizing_canvas
- MDN, shadowBlur: https://developer.mozilla.org/en-US/docs/Web/API/CanvasRenderingContext2D/shadowBlur
- web.dev, Canvas performance: https://web.dev/articles/canvas-performance
- MDN, WebGL best practices: https://developer.mozilla.org/docs/Web/API/WebGL_API/WebGL_best_practices
- Nordeus, post-processing at 60 fps on mid-range phones (Unite Berlin 2018): https://engineering.nordeus.com/post-processing-effects-at-60-fps-on-mid-range-smartphones-unite-berlin-2018/
- Arm, post-processing effects on mobile: https://developer.arm.com/community/arm-community-blogs/b/mobile-graphics-and-gaming-blog/posts/post-processing-effects-on-mobile-optimization-and-alternatives
- Stanford CCRMA, ADSR envelope: https://ccrma.stanford.edu/~jos/r320/Convolution_Example_2_ADSR.html
- DEV Community, LED visualizer smoothing (snippet): https://dev.to/_0c004e5fde78250aee362/your-led-music-visualizer-is-lying-to-you-sound-is-continuous-your-response-is-not-4ake

Not reachable from this session (DNS failed): https://maddymakesgames.com/articles/celeste_and_forgiveness/ and https://gamejuice.pages.dev/articles/screen-shake-guide.
