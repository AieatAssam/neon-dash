# Neon Dash: Game Feel, Animation and Neon Rendering Brief

Scope: one-tap rhythm auto-runner, HTML5 Canvas + TypeScript, phones and desktop, 60 fps target on mid-range phones.

**How to read the numbers.** Each value is tagged:
- **[src]** comes from a source listed at the end.
- **[eng]** is an engineering starting value from general practice. Tune it on device.
- **[unverified]** could not be confirmed from a primary source in this session.

Frame math at 60 fps: 1 frame = 16.7 ms, 2 frames = 33 ms, 3 frames = 50 ms, 4 frames = 67 ms, 5 frames = 83 ms, 6 frames = 100 ms, 8 frames = 133 ms.

Source access note: `maddymakesgames.com` (Celeste forgiveness write-up) and `gamejuice.pages.dev` (screen shake guide, hit-stop article) did not resolve from this session. Their figures are cited only from search snippets. Allow those hosts in network settings if you want them re-checked.

---

## 0. Ten rules that matter most

1. Every feedback layer must be shorter than the beat. Nothing that lasts longer than about 300 ms should block input or the beat clock.
2. The simulation runs on a fixed timestep (60 Hz). Hit-stop and slow motion are frame counts or time-scale values on the simulation, not on the audio. The music never pauses.
3. Feedback is additive and capped. Shake trauma, flash alpha and zoom are summed, then clamped.
4. Respect photosensitivity: at most 3 flashes per second, and strobing is limited to small or dim regions (section 4).
5. Death to playable is at most 350 ms. Retry needs no menu.
6. Pool every particle and sprite. No allocation inside the frame loop.
7. Glow is pre-rendered sprites plus a low-resolution bloom. Never `shadowBlur` per frame.
8. Adaptive quality is mandatory, with a DPR cap of 2 (1.5 on low-end).
9. Provide a reduced-motion mode and a shake-intensity slider from day one.
10. Perfect-timed hits do not freeze the runner. A freeze breaks the rhythm the game is built on.

---

## 1. Game feel canon

| Source | What it gives us | Key takeaway |
|---|---|---|
| Jonasson and Purho, "Juice it or Lose it", GDC Vault listing gdcvault.com/play/1016487 (GDC Europe 2012, Independent Games Summit) [src] | Live demo of small add-ons that make a boring game feel good. Juicy means wobble, squirt, bounce, small cute noises. | Juice is cheap polish on top of a working core. Add it after controls feel right. One source places the talk at Nordic Game instead; the GDC Vault record is the more reliable venue. |
| Jan Willem Nijman (Vlambeer), "The Art of Screenshake" [src] | Starts with a bare top-down shooter and adds feedback one layer at a time: basic animation and sound, bigger explosions, smoke that lingers, a game-over screen, slow motion. | Layer effects one at a time and measure each one. Search results put the talk at INDIGO 2013, not GDC, so do not rely on the venue. |
| Steve Swink, *Game Feel* (2008) [src] | Defines game feel as "real-time control of virtual objects in a simulated space, with interactions emphasised by polish". Juice is abundant feedback applied to an interactive element. Borrows squash and stretch, timing and anticipation from animation to convey weight. | Responsiveness (input to visible result) comes first. Juice amplifies it; juice cannot rescue it. |
| Squirrel Eiserloh, "Math for Game Programmers: Juicing Your Cameras With Math", GDC 2016 [src] | Camera shake with a trauma model (see section 3). Perlin-noise offsets give smooth, non-jittery shake. | Use noise, not random per frame. Shake amount is trauma squared (secondary-source claim, check the talk). |
| Celeste (Maddy Thorson, Matt Thorson) forgiveness mechanics [src] | Coyote time, jump buffering, corner correction, dash corner correction. | Forgiveness is the biggest single lever for "it felt fair". |

### Celeste forgiveness values

| Mechanic | Concrete value | Source |
|---|---|---|
| Coyote time | 5 frames (about 83 ms at 60 fps) after leaving a ledge, the jump is still allowed. | Celeste Wiki and DGMI wiki [src] |
| Jump buffer | Jump press is remembered for a short window so it fires on the landing frame. No official frame count found. Common community starting point is 6 to 8 frames (100 to 133 ms). | Buffer length [unverified]; the 7-frame figure is general advice from gamejuice (not read) |
| Jump corner correction | When the head clips a ledge corner while rising, nudge the player sideways out of the block and slightly up. Tests whether a sideways move clears the block. No pixel threshold published. Community estimate: a few pixels at native resolution. | Mechanism [src: Godot forum reverse-engineering]; value [unverified] |
| Dash corner correction | Same idea rotated 90 degrees for horizontal dashes. | [src: same thread] |

Forgiveness implementation rules [eng]:
- Coyote timer starts when grounded flag goes false and the player did not jump. Reset on jump.
- Jump buffer timer is set on press and consumed on the first grounded frame. Expire after its window.
- Corner correction only runs during upward motion. Try offsets of 1 to 4 px in each direction. Accept the first offset that clears the block. Reject if no offset clears it.
- Run forgiveness in the simulation, not the renderer. It must be deterministic for replays.

---

## 2. Animation principles on a geometric player

The player is a simple shape: a square or chevron with a glowing outline. Apply transforms to the body, not to the physics collider.

### Squash and stretch (volume preserved)

Keep area roughly constant: `scaleX = 1 / scaleY` as a starting point. [eng]

| Moment | Scale (sx, sy) | Duration | Easing |
|---|---|---|---|
| Anticipation (crouch before jump) | (1.2, 0.8) | 4 frames (67 ms) | easeInQuad |
| Takeoff stretch | (0.85, 1.2) | 3 frames (50 ms), then ease back | easeOutCubic |
| Air, rising | (0.95, 1.05) scaled by vertical velocity | continuous, clamp at 1.1 | linear with velocity |
| Land impact | (1.25, 0.75) | 1 frame, instant | none |
| Land hold | same | 2 frames (33 ms) | none |
| Recovery to (1, 1) | | 120 ms | easeOutBack (overshoot about 8 to 10 percent) |

Rules:
- Squash is set instantly and released with easing. Never ease the attack.
- Pivot squash at the feet on land, centre on jump.
- Keep the outline stroke width fixed in pixels. Scaling the stroke makes neon look wrong.

### Anticipation and follow-through

- Anticipation: the crouch above, 4 frames before any jump (the input is still buffered, so this costs nothing in responsiveness). [eng]
- Follow-through: attach a trailing tail or secondary outline to the body using a damped spring. Use stiffness k = 200 to 300 and damping ratio zeta = 0.6. Damping coefficient: `c = 2 * zeta * sqrt(k)`. Integrate the spring with the fixed timestep. [eng]

### Air rotation and land snap

- Rotate freely in the air at a constant angular speed, for example 360 degrees per 500 ms in the jump arc. [eng]
- On land, snap to the nearest multiple of 90 degrees over 80 ms with easeOutCubic. Never leave the player at 37 degrees on the ground. [eng]
- If the rotation is cosmetic only, decouple it from the collider. Collision uses the axis-aligned square.

### Trails and afterimages

- 5 ghost copies, spawned every 2 frames (33 ms). [eng]
- Ghost alpha: 0.35 for the first, multiplied by 0.7 for each older ghost.
- Draw ghosts as pre-rendered sprites (section 5), never as per-frame vector paths.
- A trail is cheaper than particles and reads as speed. Use it as the main speed signal.

### Secondary motion

- Two or three small particles bounce off the player on land (see section 3).
- Idle bob of ±1 px at 1.5 Hz while standing (rare; the runner is mostly moving).

---

## 3. Feedback layering per event

### 3a. Trauma-based screen shake

Model (Eiserloh, secondary-source description) [src, verify]:
- Keep one number `trauma` in [0, 1]. Each event adds to it and clamps at 1.
- Decay: `trauma = max(0, trauma - decayRate * dt)`. Start with `decayRate` = 1.2 per second, so a shake of 1.0 lasts about 0.8 s. [eng]
- Offset: `offset = maxOffset * trauma^2 * noise(t * freq)`. Use separate noise channels for x and y, and an optional small rotation of 0.5 to 1 degree.
- `maxOffset` = 12 px at 1280 px wide. Scale by `canvasHeight / 720`. [eng]
- `freq` (noise speed) = 25 to 35 per second. [eng]

Event trauma values, and the resulting max offset at 12 px:

| Trauma added | Offset (at 12 px max) | Use |
|---|---|---|
| 0.15 | 0.3 px | Jump: barely visible, feels grounded |
| 0.5 | 3 px | Land on hard ground |
| 0.6 | 4.3 px | Combo milestone |
| 1.0 | 12 px | Death (decays over about 0.8 s) |

Implementation:
- Apply shake to the world transform only. Draw HUD, pause and score outside the shake transform. Shaking HUD text is unreadable.
- Clamp total shake offset to 16 px even at trauma 1 so the runner's line of sight never leaves the screen.

### 3b. Hit-stop and freeze frames

- Hit-stop for this game is a **simulation time-scale** of 0 for N frames, while audio and the beat clock keep running. The visual state freezes, the beat does not.
- Typical values from the general hitstop literature (not Hollow Knight or Street Fighter specific): light hits 2 to 4 frames, heavy hits up to about 12 frames, beyond about 20 frames feels like a bug. [src: general blog and SSBWiki for hitlag scaling]
- For Neon Dash: **perfect-timed input = 0 frames** (see table). Milestone = 2 frames. Death = 4 frames (67 ms). Level complete = 0.
- Rhythm warning: a freeze of more than 3 frames breaks the perceived beat. Tie hit-stop to visuals only, never to the scheduler.

### 3c. Per-event table

Durations are the feedback's own duration. Nothing blocks input unless stated.

| Event | Particles | Shake (trauma) | Hit-stop | Flash / chroma / zoom | Sound | Haptic (Android `navigator.vibrate`) |
|---|---|---|---|---|---|---|
| **Jump** | 4 to 6 dust or spark, lifetime 250 ms, speed 60 to 120 px/s, pooled | 0.15 | 0 | none | short up-blip, pitch random ±4 percent | 6 ms |
| **Land** | 6 to 8 radial sparks, lifetime 300 ms | 0.5 (3 px), decay 120 ms | 0 | ground-line flash, alpha 0.4, 80 ms | thud, pitch down 5 percent | 10 ms |
| **Perfect-timed input** (within ±40 ms of beat) | ring burst, 10 particles, lifetime 350 ms | 0.1 | **0** (no freeze) | zoom punch 1.02, 120 ms easeOutQuad; background flash alpha 0.15, 100 ms | bright chord stab on beat | 12 ms |
| **Combo milestone** (every 10, then 25, 50, 100) | 24 burst, lifetime 500 ms | 0.6 (4 px) | 2 frames (33 ms) | zoom 1.04, 150 ms easeOutQuad; chroma offset 2 px for 100 ms; palette accent swap 120 ms | rising arpeggio, one step per milestone | 20 ms |
| **Collect** (gem or orb) | ring 8 particles, lifetime 250 ms | 0.1 | 0 | object scale pop 1 to 1.4 to 0 over 200 ms, easeOutBack | pitch-up blip, +1 semitone per collect in a streak (cap +12) | 8 ms |
| **Death** | shatter into 12 to 20 shards, speed 200 to 500 px/s, lifetime 400 ms, pooled | 1.0 (12 px), decay about 0.8 s | 4 frames (67 ms) | white flash **max 1 frame** at alpha 0.6; chroma 3 px for 120 ms; desaturate 40 percent over 200 ms | glitch-crunch, dry | 25 ms |
| **Respawn** | fade in from ghost silhouette | 0 | 0 | grid pulse (section 4) | soft riser, 150 ms | 0 |
| **Level complete** | fireworks, 60 particles across 1.5 s | 0.3 | 0 | zoom out 1.0 to 0.9 over 600 ms easeInOutCubic; palette cycle 1.2 s | celebratory sting, music fills | 40 ms pattern |

Notes:
- Zoom punch returns to 1.0 with easeOutQuad over the same duration.
- Death flash is the only white full-screen flash. Keep it to one frame, and keep any repeat well below 3 per second (section 4).
- Desaturate uses a canvas `filter` only on death, or a full-screen tint overlay; do not run it per frame on low-end devices.

### 3d. Chromatic aberration in Canvas 2D

- Cheapest approach: render the frame to an offscreen canvas, then draw it three times with `globalCompositeOperation = 'lighter'`. Tint the copies red, green and blue and offset them by ±2 to 3 px. Cost is three full-frame draws, so use only on milestone and death. [eng]
- In WebGL this is one shader pass (section 5).

### 3e. Haptics and sound

- `navigator.vibrate` works on Android. It is not available on iOS Safari; degrade silently.
- Sound: schedule on the audio clock, not `setTimeout`. Use `AudioContext.outputLatency` to offset visuals so the flash lands with the sound.
- Randomise pitch ±3 to 5 percent per play to avoid repetition fatigue. [eng]

### 3f. What to avoid

- Shake that moves the obstacle or the player's collision box. Shake is visual only.
- Shake, zoom and chroma all firing on the same frame. Pick the strongest, or stagger by 1 to 2 frames.
- Long freezes during play (more than 3 frames) on a rhythm game.
- Screen-filling particles that hide upcoming spikes. Keep particles under 30 percent of the playfield width from the runner's path.
- Flash-heavy effects that fire every beat at full alpha (section 4).
- Reduced-motion or low-quality mode that removes gameplay-readable feedback. Only decorative effects get cut.

---

## 4. Beat-reactive visuals

### 4a. Envelope for beat pulses

Use an instant attack and an exponential decay:

```
on beat:      v = 1.0               // instant attack, 0 frames
every frame:  v *= exp(-dt / tau)   // exponential release
out = base + amplitude * v
```

- Use a time constant `tau` (not a per-frame multiplier) so the decay is frame-rate independent. Equivalent one-pole form: `k = 1 - exp(-dt / tau)`, then `v += (target - v) * k`. Time-constant framing is from CCRMA's ADSR notes [src]. The exact tau values below are [eng].
- Beat pulses should attack in 0 frames. Smoothing the attack makes the pulse arrive late.
- For an incoming audio envelope (no beat grid), use `attack` coefficient 0.5 to 0.9 and `release` 0.05 to 0.2 per frame at 60 fps. [eng]

### 4b. What pulses on what

| Element | Trigger | Amplitude | tau (decay) | Notes |
|---|---|---|---|---|
| Background gradient | every beat | brightness +8 to 12 percent | 150 ms | Keep the luminance change under 10 percent of the full range where possible to stay out of flash rules. |
| Ground grid lines | every beat | line alpha +0.2 | 120 ms | Grid travel speed multiplied by 1.02 on beat. |
| Obstacle glow | every beat | glow sprite scale +6 percent, alpha +0.15 | 90 ms | Pulse only obstacles on the current tempo grid, not all of them. |
| Camera zoom | every beat | scale 1.0 to 1.012 | 150 ms | Small. |
| Camera zoom | every bar (4 beats) | scale 1.0 to 1.025 | 250 ms | Stronger, on the downbeat. |
| Speed lines | section change | alpha 0 to 0.5 | 400 ms | Radial lines out of the centre. |
| Palette | section change | cross-fade | 300 to 500 ms | Lerp in linear RGB or in HSL hue. Avoid lerping through muddy grey. |

### 4c. Section changes

- Palette swap happens on the bar line. Cross-fade over 300 to 500 ms.
- Speed lines fire once at the change, then fade.
- A section change can also set a new base `tau` for beat decay, so the feel shifts with the music.

### 4d. Audio latency

- Measure `AudioContext.outputLatency` (plus `baseLatency`). Offset visual beat triggers by that amount. Most phones land between 20 and 100 ms. [eng]
- Add a player calibration slider with ±100 ms range.

---

## 5. Neon rendering performance in Canvas 2D

### Why `shadowBlur` is slow

- `shadowBlur` is per-draw and runs a blur over the shape's bounds every frame. MDN advises avoiding it wherever possible. web.dev calls blurring primitives very expensive [src].
- Engine-level costs vary. Mozilla bug reports say it is orders of magnitude slower in Firefox than Blink [src]. Treat it as a bug source across browsers.
- Rule: no `shadowBlur` in the frame loop. Zero exceptions.

### Pre-rendered glow sprites

- At load, draw each glow shape once to an offscreen canvas with `shadowBlur` set. Cache the result as an image. Reuse it with `drawImage` every frame. [src: MDN, hyring.com]
- Size the offscreen canvas snugly around the shape plus a glow margin. web.dev warns that a large offscreen canvas costs more to copy than it saves [src].
- Generate one glow sprite per colour per shape size. Palette is 4 colours (hot pink, cyan, acid green, violet), so about 4 × 6 = 24 sprites.
- Use `globalCompositeOperation = 'lighter'` for additive blending. Glow overlaps then add up, which is the look you want. [eng]

### Bloom at reduced resolution

Plan (Canvas 2D):
1. Draw the scene to a main offscreen canvas at render resolution.
2. Downsample to a 1/4-resolution canvas (`drawImage` with `imageSmoothingEnabled = true`).
3. Blur by drawing the small canvas back over itself with a small offset, or run two downscale-upscale passes. This approximates a Kawase or dual-filter blur at low cost. [eng]
4. Composite the blurred result onto the main canvas with `'lighter'` at alpha 0.25 to 0.45. [eng]

Why reduced resolution: the Arm and Nordeus mobile post-processing talks both found multi-pass full-resolution bloom too expensive for 60 fps on mid-range phones. Nordeus reached 60 fps on mid-range devices by avoiding full-screen passes and using a texture-based approach [src].

Budget: target about 1.5 to 2 ms for bloom on a mid phone. If it exceeds that, drop the bloom resolution or the frequency. [eng]

### Object pooling and GC

- Preallocate particle and ghost pools (for example 1024 particles, 64 ghosts) as struct-of-arrays `Float32Array`s. No object creation inside the frame loop. [eng]
- Cache `fillStyle` and `strokeStyle` strings per palette colour. Building colour strings every frame causes garbage.
- Batch draws by colour: sort the particle pool by colour index and skip state changes between groups.

### Device pixel ratio and adaptive quality

- Cap DPR at 2 on phones, 1.5 on low-end, and 2 on desktop. [eng]
- Adaptive quality: average frame time over 60 frames. If average is above 14 ms for 1 s, step render scale down by 0.75 (floor 0.5). If average is below 10 ms for 3 s, step back up. [eng]
- Step order when degrading: bloom off, then particle cap halved, then trail length 5 to 3, then render scale.

### WebGL: worth it?

- The Canvas 2D stack above should hit 60 fps for this game on mid phones: a few hundred sprites, pooled particles, pre-rendered glow, low-res bloom.
- WebGL becomes worth it if you want per-pixel neon (signed-distance glow, real bloom at full quality, chromatic aberration as a shader, many thousand instanced particles). MDN's best-practice guide recommends batching and atlases for WebGL [src].
- Recommendation: build a small `Renderer` interface now. Implement Canvas 2D first. Add a WebGL backend later only if profiling on target devices shows Canvas 2D missing 60 fps. Avoid heavy libraries for this; a raw WebGL2 backend with instanced quads is small enough.
- No authoritative Canvas 2D vs WebGL particle benchmark on mobile was found in this session [unverified]. Profile on real phones.

---

## 6. UI and UX polish

| Element | Value | Notes |
|---|---|---|
| Menu transition | 220 ms | Slide and fade. easeOutCubic in, easeInCubic out. |
| Button press | scale 0.94 over 60 ms, release 120 ms easeOutBack | Keep under 150 ms total so taps feel instant. |
| Result screen count-up | 900 to 1200 ms | easeOutCubic. Tick sound every 4th increment, not every one. |
| Rank stamp | scale 2.5 to 1.0 over 180 ms easeInQuad, then 1-frame shake (4 px) and a 60 ms flash | Stamp feel depends on the impact frame. |
| Best-score highlight | pulse on the number, tau 200 ms | Show once per new best. |
| HUD | font at least 16 px at 1x; contrast at least 4.5:1 against the background | Put critical info (progress, time) in a fixed corner. Keep the HUD out of the shake transform. |
| Level complete | 1.5 s celebration, then results | Skip button available from 0.3 s onward. |

Readability rules [eng]:
- Keep the playfield's hazard colours separate from decoration. Hot pink spikes on a pink background is a failure. Reserve acid green for collectibles and cyan for the safe path.
- Keep the text colour at least 7:1 against the playfield where practical.

---

## 7. Death animation and instant retry

Target: death to controllable input in 350 ms, and never more than 400 ms.

| Time from impact | What happens |
|---|---|
| 0 ms | Death event. Freeze the simulation (4 frames, 67 ms). Trigger shake (1.0), 1-frame white flash, shards spawned. |
| 67 ms | Simulation resumes. Shards fly outward, lifetime 400 ms. Shake decays. |
| 150 ms | Input accepted. A tap queues a retry. |
| 200 ms | Screen fades to the world background (not black). |
| 250 ms | Respawn at the level checkpoint. Fade-in from a ghost silhouette over 100 ms. |
| 300 ms | Controllable. Music resumes on the bar (if the music was ducked, it comes back in 80 ms). |
| 350 ms | Full HUD returns. Run is live. |

Rules:
- **No menu between death and retry.** Death shows a small run summary for 0 ms in the run, and the results come after the run ends, not between attempts.
- **Buffer input through the death animation.** A tap during the death animation counts. Do not drop it.
- **Keep the respawn point on the beat grid.** The player always re-enters on a beat, so the first jump is not off-rhythm.
- **Death counter** appears as a small number in the HUD, ticking up with a 120 ms pulse.
- **Best practice for retry loops**: restart without a loading screen. Preload the level on the first run, and keep the audio buffer warm.

---

## 8. Reduced motion, photosensitivity and settings

### Photosensitivity limit

- WCAG 2.3.1 (Three Flashes or Below Threshold): content passes if it has no more than 3 flashes in any one-second period, or if it is below the general and red flash thresholds. The general flash rule is a pair of opposing relative-luminance changes of 10 percent or more, where the darker state is below 0.80 relative luminance. Red flash applies to saturated red transitions. The thresholds differ by WCAG version; check the Understanding page for the version you target [src].
- WCAG 2.3.2 (AAA) has no area or brightness allowance: no more than 3 flashes per second, full stop [src].
- Neon Dash rules:
  - Full-screen flashes (white, colour inversion, big palette swaps): at most 3 per second, and aim for 2 per second.
  - A 140 BPM beat is 2.33 beats per second. A beat pulse that goes up and then down is one flash pair per beat. That is under 3 per second, but at 180 BPM 8th-note pulses hit 6 per second. **Pulses on 8ths or 16ths must be dim (under 10 percent luminance change) or confined to small regions.**
  - Death flash is one frame at most, and never more than once per 330 ms.
  - Red flashes (saturated red spikes, warnings) are the most dangerous. Cap them separately and keep them away from full-screen fills.
  - Strobing visuals tied to the beat should be a setting. Default to a gentle version.

### Reduced-motion and settings

- Respect `prefers-reduced-motion: reduce` on the web and surface a toggle in game settings.
- In reduced mode: shake 0, chroma off, zoom punch off, beat pulses at 30 percent amplitude, flashes off except for death (single frame), speed lines off. Particles and HUD stay.
- Provide: shake intensity (0 to 100 percent), flash intensity (0 to 100 percent), particle density, bloom on or off, reduced motion.
- Store settings in `localStorage` and wrap every read and write in try/catch.

---

## 9. Implementation checklist

- [ ] Fixed 60 Hz simulation with interpolated render.
- [ ] Coyote time, jump buffer, corner correction in the simulation (section 1).
- [ ] Trauma shake applied to the world transform only (section 3a).
- [ ] Hit-stop as simulation time-scale, not audio (section 3b).
- [ ] Pre-rendered glow sprites, one per colour and size (section 5).
- [ ] Low-res bloom pass with a time budget of 1.5 to 2 ms (section 5).
- [ ] Pooled particles and ghosts, no allocation in the loop (section 5).
- [ ] Adaptive quality with the step order in section 5.
- [ ] Beat envelope with time-constant decay (section 4a).
- [ ] Audio latency measured and calibrated (section 4d).
- [ ] Flash budget enforced in code: count flash events per second and drop extras (section 8).
- [ ] Death to controllable in 350 ms, input buffered through death (section 7).
- [ ] Reduced-motion and intensity settings (section 8).
- [ ] Profile on a mid Android phone and an iPhone before every milestone.

---

## 10. Open questions to verify

1. Celeste's exact jump-buffer length and corner-correction pixel threshold. Decompile Celeste.exe (dnSpy or ILSpy) or find a code-citing write-up.
2. Eiserloh's exact trauma formula (square vs cubic) and his noise parameters. Check the GDC Vault slides.
3. Canvas 2D vs WebGL particle throughput on target phones. Needs a prototype benchmark.
4. Whether iOS Safari needs a different haptic strategy.

---

## Sources

Read or seen in search results this session. Items marked (snippet) were seen in search results but not opened.

- Jonasson and Purho, "Juice It or Lose It", GDC Vault: https://gdcvault.com/play/1016487/Juice-It-or-Lose (snippet; the GDC Europe 2012 venue is from the search summary)
- Game Developer, "Video: Indies, resist the urge to 'juice it or lose it'": https://gamedeveloper.com/design/video-indies-resist-the-urge-to-juice-it-or-lose-it- (snippet)
- Nijman / Vlambeer, "The Art of Screenshake" recreation devlog: https://dkliao.itch.io/the-art-of-screenshake-recreation/devlog/451576/quick-breakdown-of-all-the-effects (snippet)
- Steve Swink, *Game Feel*, Elsevier: https://shop.elsevier.com/books/game-feel/swink/978-0-12-374328-2 (snippet)
- Swink, "Principles of Virtual Sensation", Game Developer: https://www.gamedeveloper.com/design/principles-of-virtual-sensation (snippet)
- Eiserloh, "Math for Game Programmers: Juicing Your Cameras With Math", GDC Vault: https://gdcvault.com/play/1023146/Math-for-Game-Programmers-Juicing (snippet)
- Game Developer, "Video: Sprucing up cameras with math": https://gamedeveloper.com/programming/video-sprucing-up-cameras-with-math (snippet)
- Bevy 2D screen shake example (trauma model, Perlin noise): https://bevy.org/examples/camera/2d-screen-shake/ (snippet)
- Celeste Wiki, coyote time (5 frames): https://celestegame.fandom.com/wiki/File:Wave_hyper.gif (snippet; weak source)
- DGMI Wiki, Coyote Time: https://dgmiwiki.wpi.edu/mechanic/coyote_time (snippet)
- GamesSpot, "Celeste dev explains how they made their game feel": https://www.gamespot.com/articles/celeste-dev-explains-how-they-made-their-game-feel/1100-6474775/ (snippet)
- Godot forum, "Corner correction (like in Celeste)": https://forum.godotengine.org/t/corner-correction-like-in-celeste/15784 (snippet)
- Gamedev.net, "Your players hate missed jump inputs": https://gamedev.net/news/4298-your-players-hate-missed-jump-inputs-heres-why/ (snippet)
- SSBWiki, Hitlag: https://www.ssbwiki.com/Hitlag (snippet)
- W3C, Understanding WCAG 2.2 SC 2.3.1 Three Flashes or Below Threshold: https://www.w3.org/WAI/WCAG22/Understanding/three-flashes-or-below-threshold.html (snippet)
- W3C, Understanding WCAG 2.1 SC 2.3.1: https://www.w3.org/WAI/WCAG21/Understanding/three-flashes-or-below-threshold (snippet)
- W3C WCAG 3 draft, No flashing over threshold: https://www.w3.org/WAI/WCAG3/informative/animation-and-movement/avoid-physical-harm/no-flashing-over-threshold/ (snippet)
- MDN, Optimizing canvas: https://developer.mozilla.org/en-US/docs/Web/API/Canvas_API/Tutorial/Optimizing_canvas (snippet)
- MDN, CanvasRenderingContext2D.shadowBlur: https://developer.mozilla.org/en-US/docs/Web/API/CanvasRenderingContext2D/shadowBlur (snippet)
- web.dev, Canvas performance: https://web.dev/articles/canvas-performance (snippet)
- MDN, WebGL best practices: https://developer.mozilla.org/docs/Web/API/WebGL_API/WebGL_best_practices (snippet)
- Nordeus, "Post-processing effects at 60 fps on mid-range smartphones" (Unite Berlin 2018): https://engineering.nordeus.com/post-processing-effects-at-60-fps-on-mid-range-smartphones-unite-berlin-2018/ (snippet)
- Arm, "Post-processing effects on mobile: optimization and alternatives": https://developer.arm.com/community/arm-community-blogs/b/mobile-graphics-and-gaming-blog/posts/post-processing-effects-on-mobile-optimization-and-alternatives (snippet)
- Stanford CCRMA, ADSR envelope (time-constant framing): https://ccrma.stanford.edu/~jos/r320/Convolution_Example_2_ADSR.html (snippet)
- DEV Community, LED music visualizer smoothing: https://dev.to/_0c004e5fde78250aee362/your-led-music-visualizer-is-lying-to-you-sound-is-continuous-your-response-is-not-4ake (snippet)

Not reachable from this session (DNS failed): https://maddymakesgames.com/articles/celeste_and_forgiveness/ and https://gamejuice.pages.dev/articles/screen-shake-guide. Their figures appear only as snippets and are not confirmed.
