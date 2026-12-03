# NEON DASH

A one-tap rhythm auto-runner with neon rave visuals. The track runs to the
music, every obstacle sits on the beat, and hitting the beat exactly is what
scores. Chain PERFECTs to raise the multiplier, fill the hype meter and
trigger OVERDRIVE.

It runs in any modern browser, on phones and desktops, and works offline once
loaded (it is an installable PWA).

| | |
| --- | --- |
| ![The first drop on desktop](docs/media/render-drop-desktop.png) | ![OVERDRIVE on desktop](docs/media/render-overdrive-desktop.png) |
| ![The level select on desktop](docs/media/ui-menu-1440x900.png) | ![Results on desktop](docs/media/ui-results-1440x900.png) |

| | | | |
| --- | --- | --- | --- |
| ![The level select on a phone](docs/media/ui-menu-390x844.png) | ![The first drop on a phone](docs/media/render-drop-portrait.png) | ![OVERDRIVE on a phone](docs/media/render-overdrive-portrait.png) | ![Results on a phone](docs/media/ui-results-390x844.png) |

## How to play

One button. What it does depends on the mode you are in:

| Mode | Input |
| --- | --- |
| Runner | press to jump (holding re-jumps on landing) |
| Jet | hold to thrust up, release to fall |
| Flip | press to flip gravity |
| Zig | hold to go diagonally up, release to go down |
| Hop | press for a small mid-air hop |

Portals switch modes, gravity, size and speed, always on a phrase boundary.
Pads and rings launch you; spikes, saws, beat lasers and pits end the run.

| | Touch | Keyboard | Gamepad |
| --- | --- | --- | --- |
| Jump / flip / thrust | tap or hold anywhere | Space, Up, W, Z, X, J, K, Enter | A, B, X, Y, triggers, d-pad up |
| Pause / resume | ⏸ | P or Esc | |
| Retry | tap after a crash | R | |
| Mute | | M | |
| Menus | tap | arrows, Enter, Esc | d-pad or stick, A, B |

A crash restarts you in about a third of a second (a press during the crash
flash restarts sooner). Resuming from pause counts you
in 3-2-1 on the song's own beats, so you come back in phase.

### Timing, score and ranks

Every input is judged against the beat it belongs to, at the moment you
pressed (the input's own timestamp mapped onto the audio clock), not when the
next frame happens to run.

| Grade | Window | Points |
| --- | --- | --- |
| PERFECT | ±35 ms | 300 |
| GREAT | ±70 ms | 200 |
| OK | ±125 ms | 80 |
| MISS / OFF | a beat passed, or a press on no beat | breaks the combo |

The multiplier is x2, x3 and x4 at a 10, 25 and 50 combo. PERFECTs and
GREATs fill the hype meter; when it is full, OVERDRIVE doubles your score for
16 beats and adds a music layer. Ranks on a clear: S+ (97% accuracy and no
MISS), S (90%), A (80%), B (65%), C. Accuracy weighs PERFECT 1, GREAT 0.75,
OK 0.35, so S+ means about 88% of your inputs inside ±35 ms and the rest
GREAT; S about 60%. The PERFECT window stays at ±35 ms on purpose: phone
touch input jitters by 17-50 ms, and a tighter window would grade the device,
not the player. S+ stays demanding through the accuracy bar instead.
Each level hides three shards off the main line.

### Modes

- **Campaign**: nine hand-built levels (below), the last one secret. A level
  unlocks when the one before it is cleared or reached 60%; locked levels are
  always open in Practice, which respawns you at the last checkpoint.
- **Daily Remix**: a new generated level every day, the same for everyone,
  with a rotating modifier. Your best per day and your daily streak are kept.
- **Endless**: an infinite generated run over a looping track that gets harder
  every stage. Death ends the run; retry the same seed or draw a new one.
- **Remix**: on a cleared level card, REMIX generates a new level on that
  level's song (levels 1-7; the boss and secret songs have no remix).

Generated levels are fair by construction: every phrase is proven against
timing variations before it is used, and each level is checked by a bot.

| # | Level | BPM | Difficulty | Modes and mechanics |
| --- | --- | --- | --- | --- |
| 1 | First Spark | 118 | easy | runner, jet, rings; a first (dark) beat block |
| 2 | Chrome Heartbeat | 128 | normal | runner, flip, hop |
| 3 | Voltage Alley | 136 | hard | runner, jet, flip, zig, beat lasers |
| 4 | Glass Circuit | 132 | hard | beat blocks, teleport gates, a jet wire, flip |
| 5 | Acid Rain | 144 | harder | runner, jet, zig (+mini) |
| 6 | Twin Signal | 140 | harder | grind rails, TWIN (a mirrored runner on the ceiling) |
| 7 | Overclock | 156 | insane | all five modes |
| 8 | Final Frequency | 164 | insane+ | everything, crushers, and the boss THE CONDUCTOR |
| 9 | Afterhours (secret) | 124 | easy to clear, hard to S+ | a long flow lap through every mechanic; opens with 12 shards |

![The Conductor's second phase](docs/media/wave2-boss-phase2.png)

### Wave 2 mechanics

- **Beat blocks** blink on the beat: A blocks are lit on even beats, B on odd
  ones. A lit block is solid (or deadly); a dark one you pass through. Each
  block flickers on the eighths before it turns on.
- **Teleport gates** blink you up to a glass ledge, onto the ceiling or back
  down, mid-phrase. No input: keep the beat going.
- **Grind rails**: jump onto a rail and hold to ride it, release on the beat
  to launch. A tap falls through.
- **Twin**: a mirrored runner on the ceiling jumps with every press, so the
  ceiling spikes are yours too.
- **Crushers** slam on the beat and light their landing zone a beat ahead.
- **Flourishes** are optional style taps on dim markers. Hitting them on the
  beat counts toward S+; missing them costs nothing.
- **The boss**, THE CONDUCTOR, ends Final Frequency. Phase 1 is call and
  response: its baton fires bolts in a rhythm (bars 32-33, 36-37, 40-41,
  44-45), then you play that rhythm back over the lane. Phase 2, FORTISSIMO,
  is a jet section where two bolts fire on beats 1 and 2 of every bar. The
  CODA is eight finishing-blow rings, one per beat, each with a hit-stop and a
  flash.

Each new mechanic gets a one-time hint the first time it appears, and its
first appearance is a safe one (a dark block, a rail over solid floor, the
twin mirroring your own spikes).

### Ghosts, missions and daily quests

- **Ghost racing**: your best run (or your last, in Settings) races beside
  you as a faint outline that only stands out (with a GHOST tag) where your
  runs part ways. Each section boundary tells you where you stand ("+1,240
  vs BEST"). Replays are exact: WATCH BEST on a level card plays your best
  run back.
- **Missions**: three per level (accuracy, all shards, a FLAWLESS drop, ...)
  that pay volts, spent in the Locker on skins, trails, death effects, SFX
  packs (CLASSIC, CHIP, CLAP) and titles. The next mission shows on the
  level card.
- **Daily quests**: three new ones every day, with a quest streak. Missing a
  day only restarts the streak.
- **Seals and titles**: FULL COMBO and ALL PERFECT seals per level, titles
  like ON THE GRID and METRONOME on your results and share card.
- **Share and challenge**: a result card image to share, and challenge links
  that put a score to beat (and your ghost) on a friend's HUD.
- A secret level opens with shards; NEXT GOAL on the menu and results always
  names the nearest thing to go for.

| | | |
| --- | --- | --- |
| ![Level select with missions](docs/media/wave2-ui-menu-390x844.png) | ![Racing your best ghost](docs/media/wave2-ui-race-390x844.png) | ![Results with missions and seals](docs/media/wave2-ui-results-390x844.png) |

### Level editor

Open **EDITOR** from the menu to build levels on any song. Pick an object in
the dock and tap the beat grid to place it, then drag to move it. Hold an
object, or double-click it, to edit its settings. The dotted line shows where
the runner goes. The status pill tells you whether your level is clear, or the
beat where the runner dies.

- **Play** listens from the playhead, with a metronome.
- **TEST** plays from the playhead with checkpoints and brings you back where
  you died.
- **PROVE IT** runs the solver and times every tap.
- **Share** makes a `#lvl=` link or a `.json` file. Whoever opens a link sees
  a preview card and checks the verified badge again on their own device.

Custom levels play like any other: the results screen shows the level's name
and author. The editor (and the level generator) load on demand, so the game
itself starts without them.

| | |
| --- | --- |
| ![The editor on a phone](docs/media/wave2-editor-check-phone.png) | ![The editor on desktop](docs/media/wave2-editor-desktop.png) |

Templates and campaign remixes are under *New level*. Your levels stay on this
device in *Library*. Keyboard shortcuts:

- Space: play
- T: test
- Ctrl+Z: undo
- Ctrl+C / Ctrl+V: copy and paste
- M: mirror
- 1-9: pick an object

### Calibration

Bluetooth headphones and some phones play audio late. Settings, then
**Calibrate**, plays a click track: tap along and the median offset becomes
your audio offset. The results screen can also apply your last run's average
timing. A positive offset means you hear the music late. You can set the
offset by hand in Settings as well.

### Settings and quality tiers

Music and SFX volume, audio offset, haptics, reduced flashing, reduced motion
(also turns screen shake off), beat markers on the floor, effects intensity,
quality and the **timing guide**: rings that close onto the next 2-3 inputs
on their beat. It defaults to "Level 1 + practice" and can be set to always or
off.

The first run teaches itself: a pulsing TAP / SPACE prompt and strong timing
rings sit on the first obstacles until your first successful jump. After that
each new input (ring, mid-air hop, flip, jet hold/release, zig) gets one small
prompt on its first cue, and is remembered once you have done it.
Achievement toasts wait for the menu, the pause screen or the results; none
appear while you play.

| Quality | Renderer |
| --- | --- |
| Low | Canvas 2D: cached sprites, no blur filters, small particle pool |
| Medium / High / Ultra | WebGL2: instanced shapes, GPU particles (8k / 24k / 160k), HDR bloom, post effects |
| Auto (default) | measured once per device: a WebGL2 probe and a short fill benchmark pick the tier |

Your choice in Settings always wins. Without WebGL2, or if the GPU context is
lost, the game falls back to Canvas 2D. **Effects intensity** (default 80%)
scales flashes, bloom pulses, colour split, radial blur and strobes; the
player and the next obstacles stay readable at every setting.
**Reduced flashing** keeps full-screen flashes under 3 per second and turns
strobes off.

## Development

```bash
npm ci
npm run dev            # dev server on http://localhost:5173
npm test               # node tests: sim, judgement, mechanics, levels, generator, audio, bots, app wiring
npm run verify-levels  # validator, cue bot, perfect-play solver, timing windows per cue
npm run layout         # Playwright: layout at 5 viewports, flows, modes, input timing, tiers
npm run build          # strict type-check and production build to dist/
```

`npm run layout` starts the dev server itself (install the browser once with
`npx playwright install chromium`). To test a production build on another
port, including the offline service worker:

```bash
PW_PREVIEW=1 PORT=5186 npx playwright test
```

Useful tools:

- `?debug=1` shows an overlay with the last judgement offset, audio clock vs
  sim drift, fps, quality tier and renderer stats.
- In the browser console: `await __neon.start('voltage-alley'); __neon.setBot('cue')`
  plays a level with the metronome bot (`window.__neon` is the test harness).
- `npx tsx scripts/playtest.ts --level all --tier all` runs the human-like
  playtest bots (novice to expert timing models with lapses, fatigue and
  steering by eye) and reports clear rates and the deadliest beats.
- `npx tsx scripts/level-report.ts <id>`, `scripts/level-windows.ts <id>`,
  `scripts/level-path.ts <id> <from> <to>` and `scripts/level-noise-check.ts`
  analyse a level's timing windows and the bot's path; `npx tsx scripts/gen-proof.ts` proves the
  generator's phrase library.
- `node scripts/perf-render.mjs` measures frame times per tier (also under 6x
  CPU throttle; `LEVEL=final-frequency BEAT=196` samples the boss);
  `node scripts/perf-render.mjs shots` retakes the `docs/media/render-*.png`
  screenshots, `node scripts/boss-shots.mjs` screenshots the boss fight per
  view and quality, and `SHOTS=1 npx playwright test layout-tests/wave2.spec.ts
  layout-tests/editor.spec.ts` retakes the `docs/media/wave2-*.png` ones.
- `npx tsx scripts/render-wav.ts <song>` writes a song's stems to WAV.

TypeScript and Vite, no game engine. The core in `src/sim` is a pure,
deterministic 240 Hz simulation driven by song time: the music is the master
clock. The architecture, module contracts, level DSL and generator are
described in [docs/DESIGN.md](docs/DESIGN.md).

## Credits

All code, art, music and sound effects are original. The music and every
sound effect are synthesized in code at load time; the game ships no audio
files. See [ATTRIBUTION.md](ATTRIBUTION.md). Earlier research notes are in
`docs/archive` and `docs/research`.

Neon Dash is inspired by the one-button rhythm-platformer genre. It is an
independent project, not affiliated with or endorsed by any other game or
company, and uses none of their assets, levels or music.

## License

[MIT](LICENSE).
