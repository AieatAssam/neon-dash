# Neon Dash: design and contracts

Neon Dash is an original one-tap rhythm auto-runner with a neon rave look. This
document is the source of truth for the architecture, the contracts between
modules, file ownership, the level DSL, and how to run everything. If you change
a contract, update this file in the same commit.

## 1. Principles

1. **The music is the master clock.** Levels are written in beats. A player's x
   position is a pure function of song time: `x = xAtTime(timeline, t)`. Speed
   portals change how beats map to x; they never change the song.
2. **The sim is pure and deterministic.** `src/sim/**` has no DOM, no audio, no
   `Math.random` and no wall-clock reads. It steps at a fixed 240 Hz. The same
   inputs always produce the same state, events and score. Every state can be
   snapshotted and restored (practice, solver and bots depend on this).
3. **Inputs are judged at the moment they happen.** Every input edge carries its
   exact song time. The sim applies it at that time, so a slow frame never makes
   a tap late.
4. **One-way data flow.** Inputs go to the sim. The sim emits typed events and a
   state. Renderer, audio SFX, haptics, UI and bots read those and never write
   back, except bots, which only call `run.input()`.
5. **Tiers.** Canvas 2D is the low tier and is always present. WebGL2 (agent B)
   plugs in behind the same `Renderer` interface. Quality is `low`, `med`,
   `high` or `ultra`, or `auto` (frame-time driven).

## 2. Module map

```
src/
  sim/          pure deterministic core (no DOM/audio)
    constants.ts  tuning: physics, windows, scoring, hype, ranks, hitboxes
    rng.ts        mulberry32 seeded RNG, hashString
    song.ts       SongChart (bpm, offset, sections with kind+energy)
    timeline.ts   beat <-> time <-> x mapping with speed segments
    level.ts      Level, objects, cues, corridors + pure geometry helpers
    events.ts     SimEvent union, Grade, Rank, RunResults
    judge.ts      grade/multiplier/accuracy/rank functions
    run.ts        Run: the simulation (createRun, simulate)
    dsl.ts        LevelBuilder authoring DSL
    solver.ts     cue bot inputs, perfect-play DFS solver, survival windows
    validate.ts   level validator
  songs/        SongChart data per track
  levels/       one file per level, built with the DSL, + index (LEVELS, getLevel)
  audio/
    engine.ts     AudioEngine: clock, stems, layers, SFX
    sfx.ts        procedural PCM one-shots
    types.ts      TrackSynth, StemSpec, SfxName contracts
    synth/        synths (placeholder.ts, dsp.ts)
    tracks/       synth registry (registerSynth, synthFor)
  render/
    types.ts      Renderer, ViewState and related view types
    camera.ts     camera framing (shared by all renderers)
    palette.ts    palettes per section kind
    index.ts      createRenderer / registerRenderer
    canvas2d/     low-tier renderer (sprites, particles)
    gl/           (agent B) WebGL2 renderer
  app/
    game.ts       Game: state machine, frame loop, bots, retry, practice
    view.ts       buildView(): sim state -> ViewState
    input.ts      InputRouter (pointer/keys/gamepad, timestamps)
    settings.ts, progress.ts, storage.ts   persistence
    harness.ts    window.__neon test/debug harness
  ui/           DOM UI behind the GameUI interface (dom.ts, types.ts)
  bots/         (agent F) human-like playtest bots
  main.ts       entry: wires engine, renderer, UI, input, harness
tests/          node:test suites (run with tsx)
layout-tests/   Playwright suites (npm run layout)
scripts/        verify-levels.ts (+ agent F's playtest scripts)
```

## 3. File ownership

| Owner | Owns | Must not edit without coordination |
| --- | --- | --- |
| Core (this phase) | `src/sim/**`, `src/app/**`, `src/render/types.ts`, `src/render/camera.ts`, `src/render/index.ts`, `src/audio/engine.ts`, `src/audio/types.ts`, `src/ui/types.ts`, `docs/DESIGN.md`, configs | |
| B renderer | `src/render/gl/**` (may also improve `src/render/canvas2d/**` and `palette.ts`) | `render/types.ts` (propose changes) |
| C audio | `src/audio/synth/**`, `src/audio/tracks/**`, `src/audio/sfx.ts`, `src/songs/**` | `audio/types.ts`, `engine.ts` |
| D levels | `src/levels/**` | `sim/dsl.ts` (additions OK, keep existing calls working) |
| E UI | `src/ui/**`, `src/style.css`, `index.html` menus | `ui/types.ts` (propose changes) |
| F bots | `src/bots/**`, `scripts/playtest*` | `sim/solver.ts` (additions OK) |

Contract changes: add fields instead of changing existing ones, keep `tsc`
strict green, and update this file.

## 4. Time, space and physics

- `beat = (t - offsetSec) * bpm / 60`. x advances `TILES_PER_BEAT = 4` tiles
  per beat times the speed multiplier (0.8 to 1.6). Speed changes are
  timeline segments, so `xAtBeat` stays exact (`src/sim/timeline.ts`).
- Vertical physics uses tiles and beats as units, so motion is tempo-relative.
  A runner's ground jump always lasts exactly 1 beat and peaks at about 2.3
  tiles. Constants are in `PHYS` in `src/sim/constants.ts`.
- The fixed step is `SIM_HZ = 240`. `Run.advanceTo(t)` steps until `state.t >= t`.
- The player box is 1 tile. Hazards use a reduced box (`PLAYER_HAZARD_SCALE`
  0.66), spikes a narrow triangle hitbox (`SPIKE_HITBOX`). Forgiveness:
  coyote time 85 ms, jump buffer 150 ms, ring buffer 110 ms, land snap 0.3 tiles.

### Play modes

| Mode | Input | Notes |
| --- | --- | --- |
| runner | press = jump (holding re-jumps on landing as an OK "auto" jump) | |
| jet | hold = thrust up, release = fall | needs a corridor; scored only by optional cues |
| flip | press = flip gravity | needs a corridor |
| zig | hold = diagonal up, release = diagonal down | needs a corridor; mini doubles the slope |
| hop | press = small mid-air hop (multi-jump) | |

Objects: block (solid, optional beat motion), spike, saw, pad (jump/flip,
triggers at its centre), ring (jump/flip/dash/drop, press while overlapping),
portal (mode, gravity normal/reverse/toggle, speed, size mini/normal; full
height, no aiming), shard (3 per level), checkpoint (auto at section starts),
pulse (beat laser: active in a beat phase window, telegraphed `warnBeats`
before), pit, deco (renderer hint, no collision).

## 5. Judgement, score and meta

- Cues are the ideal time of one input edge (`Cue` in `level.ts`). An input
  is judged against the first pending cue whose window contains it.
  Windows: PERFECT ±35 ms, GREAT ±70 ms, OK ±125 ms (`JUDGE_WINDOWS`).
- A press that matches no cue is OFF (it breaks the combo, except in jet,
  where free thrusting is normal). A required cue passed by more than the OK
  window is MISS. Optional cues (jet) never MISS. Secret cues lead to shards
  and are skipped by the default cue bot. Auto jumps from holding grade OK.
- Score per cue: 300/200/80 times the multiplier. The multiplier is x2/x3/x4
  at combo 10/25/50 (`MULTIPLIER_STEPS`). Overdrive doubles it. Shards are
  +2500. Surviving each beat is +10.
- Hype (0 to 1) fills on PERFECT and GREAT and drains on OK, MISS and OFF.
  At 1 it triggers OVERDRIVE for 16 beats (x2 score, the `hype` music layer,
  bigger visuals). `hypeLevel()` gives tiers 0 to 4.
- Accuracy weights grades (`GRADE_WEIGHT`). Ranks: S+ ≥ 0.97, S ≥ 0.90,
  A ≥ 0.80, B ≥ 0.65, otherwise C. A rank is only given on completion.
- Practice: restarts at the last checkpoint snapshot. Practice runs are
  flagged in `RunResults` and do not set the best score.

## 6. Sim API (`src/sim/run.ts`, `src/sim/solver.ts`)

```ts
createRun(level: Level, opts?: { practice?: boolean; record?: boolean }): Run
class Run {
  readonly level: Level; state: RunState;
  input(down: boolean, t: number): void   // queue an edge at song time t (any order; sorted)
  advanceTo(t: number): number            // step to song time t, returns steps taken
  stepN(n: number): void; stepOnce(): void
  drainEvents(): SimEvent[]; peekEvents(): readonly SimEvent[]
  snapshot(): Snapshot; restore(s: Snapshot): void
  restoreCheckpoint(): number | null      // practice: back to last checkpoint, returns its t
  results(): RunResults
}
simulate(level, inputs: InputEdge[], opts?): { run, events }   // headless one-shot

cueInputs(level, { tapBeats?, offsetMs?, secrets? }): InputEdge[]  // metronome bot
playInputs(level, inputs, { practice? }): Run
solve(level, { grid?, maxNodes?, fromSnapshot?, requireShards?, cuePreference? }): SolveResult
cueSurvivalWindows(level, { maxMs?, stepMs? }): CueWindow[]       // {cueId, beat, earlyMs, lateMs}
validateLevel(level, { playtest? }): { errors: string[]; warnings: string[] }
```

`RunState` is plain data (numbers, typed arrays, records) and is deep-cloned
by `snapshot()`. Field reference: see the `RunState` and `PlayerState` doc
comments in `run.ts` (`player.y` is the bottom edge; `vy` is tiles/beat).

### Event reference (`SimEvent`, `src/sim/events.ts`)

Every event has `step` and `t` (song time).

| type | payload | typical use |
| --- | --- | --- |
| beat | beat, bar, inBar | pulses, metronome |
| bar | bar | |
| section | index, kind, name, energy | palette swap, music layers |
| input | down, inputT | |
| jump | kind ground/auto/hop, x, y | particles, SFX |
| land | x, y, impact | squash, dust |
| flip | x, y, gravity | |
| judge | grade, offsetMs, cueId, auto, combo, multiplier | popups, SFX, haptics |
| combo | combo (milestones) | |
| multiplier | multiplier | |
| hype | level, hype | meter tiers |
| overdrive | on | layer, visuals |
| collect | objId, index, x, y | shard |
| pad / ring / portal | objId, kind, x, y | |
| mode / gravity / speed / size | new value | |
| checkpoint | objId, x | |
| death | cause spike/saw/crash/pulse/fall, objId, x, y | shatter, retry |
| complete | results: RunResults | results screen |

## 7. Level DSL (`src/sim/dsl.ts`)

```ts
const L = new LevelBuilder({ id, name, song, startMode: 'runner', difficulty: 3, accent: '#ff2bd6' });
L.at(beat)                // cursor at a beat; every method returns the cursor for chaining
  .jump(over, o)          // obstacle + the press cue that clears it. over: 'none'|'spike'|'spike2'|
                          //   'spike3'|'halfspike'|'saw'|'pit'|'block'|'step'; o: {y, ceil, hint, len, h}
  .ring(kind, {y})        // ring + press cue (jump|flip|dash|drop)
  .flip() .hop()          // flip / hop cue
  .hold(beats, 'jet'|'zig'|'jump', {optional})  // press cue + release cue
  .zig(beats)             // zig hold
  .cue(edge, action, {optional, hint, secret})  // raw cue
  .spike({y, dir, count, dx, scale}) .block({w,h,y,move,style}) .platform(toBeat, {...})
  .saw({y, r, move}) .pad({kind, dir}) .pit(beats) .pulse(toBeat, {...}) .deco(name)
  .portal({mode}|{gravity}|{size}|{speed}) .speed(mult) .corridor(toBeat, ceilY)
  .shard(index, {y}) .checkpoint()
L.trace()                 // run the cue bot and return the on-beat path: y(beat), range(a,b)
L.tunnel(a, b, trace, {gap, ceil, every, style})   // fit floor/ceiling blocks around the path
L.beatLasers(a, b, trace, {ceil, every, on, margin}) // pulses that avoid the path
L.flipLane(a, b, flipBeats, ceil)                  // flip cues + alternating floor/ceiling spikes
L.build(): Level
```

Rules the validator enforces (`validateLevel`):

- Sections cover the song.
- Cues sit on the level grid (quarter beats) and are not too close together.
- The first cue is at beat 8 or later.
- Mode and speed portals sit on bar lines. Off-phrase ones get a warning.
- Non-runner modes need a corridor, and corridor ceilings must be at least 3.
- Pulses are telegraphed for at least 1 beat.
- There are exactly 3 shards, and the cue bot clears the level with 0 MISS and 0 OFF.
- The cue bot should collect no shards (a warning only), since shards belong off the main line.
- Every cue survives at least ±90 ms of timing error (a warning; the test enforces ±85 ms).

Annotated example (from `src/levels/level-03-voltage-alley.ts`):

```ts
L.at(24).jump('step', { len: 3 });             // 1-high step from 24.5 to 27.5, cue at 24
L.at(25).cue('press', 'jump', { secret: true }); // optional on-beat hop on the step...
L.at(25.5).shard(0, { y: 4.1 });               // ...reaches shard 0 above the main path
L.at(37.25).pad();                             // no input: pad apex is exactly beat 38
L.at(38).ring('jump', { y: 5.65, hint: true }); // press at the apex to cross...
L.at(38.45).pit(0.55);                         // ...the pit
L.at(48).portal({ mode: 'jet' }).corridor(64, 10); // mode change on a bar line
L.at(48).hold(1, 'jet');                       // optional press/release cues
const tr = L.trace();                          // after all cues are placed
L.tunnel(48.5, 63.5, tr, { gap: 4.6, ceil: 10, every: 0.5 }); // walls fitted to the path
```

Workflow: write cues and obstacles, call `trace()` then fitted geometry, run
`npm run verify-levels` (validation, cue bot result, solver result, windows),
then `npm test`.

## 8. Song and audio contracts

`SongChart` (`src/sim/song.ts`) has these fields:

- `id`, `title`, `artist`
- `bpm`, `beatsPerBar`, `offsetSec`, `lengthBars`
- `rootMidi`, `scale`, `progression`
- `sections`: each `{ name, kind, startBar, endBar, energy }`. `kind` is one of intro, verse, build, drop, break, outro, and energy runs 0 to 1.
- `synth`: the synth id
- `parts?`: free-form data for the synth

Section kind and energy drive the palettes, visual intensity and music layers.

`TrackSynth` (`src/audio/types.ts`) returns `stems(chart)` (`main` required,
`hype` and `overdrive` optional layers). It implements `renderPCM(chart,
stem, length)` (preferred: pure JS, deterministic, beat 0 at `offsetSec`) or
`render(OfflineAudioContext, ...)`. Register it with `registerSynth()` in
`src/audio/tracks/index.ts`. The chart's `synth` id selects it.

`AudioEngine` (`src/audio/engine.ts`):

| Method | What it does |
| --- | --- |
| `unlock()` | Call on a user gesture. |
| `prepare(chart)` | Renders and caches stems. |
| `play(chart, fromSec, delay)` | Starts all stems sample-locked. |
| `stop()` / `pause()` | |
| `songTime()` | The heard time: output latency and calibration are removed, then it is smoothed and kept monotonic. |
| `songTimeAt(perfMs)` | Maps an input timestamp to song time. |
| `setLayer(id, level)` | Sets a music layer's level. |
| `playSfx(name, {pitch, gain})` | Plays a sound effect. |
| `setOffsetMs()` | Sets the calibration offset. |
| `clockSource` | Either `audio` or `silent`. Without Web Audio, a performance.now clock stands in, which is what headless tests use. |

## 9. Rendering contracts (`src/render/types.ts`)

```ts
interface Renderer {
  readonly kind: string;
  init(canvas, quality): boolean;      // false = cannot run, caller falls back to canvas2d
  resize(cssW, cssH, dpr): void;
  setQuality(q: 'low'|'med'|'high'|'ultra'): void;
  render(view: ViewState, alpha: number, events: readonly SimEvent[]): void;
  dispose(): void;
}
```

`ViewState` contains the following (full doc comments are in `types.ts`):

- `level`, `run` (read-only state), and `runSerial`, which changes on every restart or restore. Clear trails when it changes.
- `screen` and `practice`.
- Time: `t`, `beat`, `beatPhase`, `bar`, `barPhase`, `speed`.
- `player`: interpolated position, mode, gravity, flags.
- `camera`: centre, `viewW`, `viewH`, `zoom`, from `camera.ts`. The minimum view width is 20 tiles and the player sits 30% from the left.
- `section`: kind, energy, progress, `beatsToNext`, `nextKind`. A smoothed `energy` is also provided.
- Meta: `hype`, `hypeLevel`, `overdrive`, `overdriveLeft`, `combo`, `multiplier`, `score`, `progress`.
- `sinceDeath` and `sinceComplete`.
- `realTime` and `dt`.
- `settings`: `reducedFlash`, `shake`, `showCueMarkers`.

Register a new renderer with `registerRenderer({ kind, minQuality, create })`.
`createRenderer(canvas, quality, prefer?)` uses the newest registered renderer
whose `minQuality` is at or below the quality, and falls back to `canvas2d`. Renderers must respect
`reducedFlash`, which means no full-screen flashes above 3 Hz.

## 10. App shell (`src/app`)

- The `Game` states are menu, loading, play, dead, paused and complete.
  Retry reuses the prepared audio and a fresh `Run`. Death auto-retries
  after 0.4 s, or after 0.1 s on a tap. Retry is measured at under 400 ms in
  the smoke test. Practice uses `restoreCheckpoint()` with a 2-beat lead-in.
- Input: the `InputRouter` stamps pointer, key and gamepad edges with
  `event.timeStamp`. The engine converts them with `songTimeAt`, and they go
  to `run.input()`. Esc or P pauses, R retries, M mutes.
- The UI implements the `GameUI` interface (`src/ui/types.ts`): `bind`,
  `showMenu`, `showLoading`, `showPlay`, `showPause`, `showDeath`,
  `showResults`, `updateHud` (once per frame; diff before touching the DOM)
  and `onJudge`.
- Bots implement `RuntimeBot { name; update(run, songTime); reset(run) }`
  (`game.ts`). `update` runs every frame before the sim advances and may only
  call `run.input()`. `cueBot(level)` is the reference implementation.
- Persistence uses `storage.ts` (localStorage, guarded), `settings.ts`
  (`Settings`: volume, muted, audioOffsetMs, reducedFlash, shake, quality,
  haptics, showCueMarkers) and `progress.ts` (best score, rank, progress and
  shards per level).
- Harness: `window.__neon` (version 2):

| Member | What it does |
| --- | --- |
| `levels()` | Lists the level ids. |
| `start(id, 'normal'\|'practice')` | Starts a level. |
| `state()` | Returns screen, t, beat, x, y, mode, status, score, combo, counts, hype, progress, fps, quality, shards and more. |
| `press()` / `release()` / `tap(ms)` | Sends input. |
| `setBot('cue'\|null\|bot)` | Sets or clears the bot. |
| `retry()` / `pause()` / `resume()` / `menu()` | Controls the run. |
| `events()` | Returns the event log for the current attempt. |
| `seek(t)` | Fast-forwards the run, with the bot feeding inputs. |

## 11. How to run

```bash
npm ci
npm run dev            # http://localhost:5173
npm test               # node tests: timeline, judge, mechanics, determinism/purity, levels
npm run verify-levels  # validator + cue bot + solver + per-cue survival windows
npm run layout         # Playwright smoke at 3 viewports (needs Playwright's Chromium)
npm run build          # tsc strict + vite build to dist/
```

In the browser console: `await __neon.start('voltage-alley'); __neon.setBot('cue')`.

## 12. Known gaps (end of phase 1)

- **Audio.** The placeholder synth (`src/audio/synth/placeholder.ts`) has
  only been checked by its structure, never listened to. Agent C replaces it.
  There is no tap-to-calibrate screen yet. The game uses
  `calibrateFromLastRun()` (mean offset) and the settings slider instead.
- **Jet.** Jet sections are judged only by optional cues, so a run can clear
  them without scoring.
- **Late window on chained jumps.** On back-to-back beat jumps (beats
  32-34), the late window is capped at about +100 ms. A late jump lands late,
  so the next buffered jump also fires late.
- **Bots.** Only the metronome cue bot and the DFS solver exist. `src/bots` is
  empty, so agent F builds the human-like bots. A rough noisy open-loop
  check gives these clear rates:

  | Timing noise | Clear rate |
  | --- | --- |
  | μ −10 ms, σ 20 ms | 98% |
  | μ −15 ms, σ 35 ms | 66% |
  | μ −20 ms, σ 50 ms | 11% |

  Jet deaths are partly an artifact of the open-loop model.
- **Rendering.** There is no WebGL tier yet (agent B). In portrait the
  playfield is small: the minimum view width of 20 tiles is kept, so the
  world is letterboxed vertically.
- **Content.** There is one level and no menus beyond the basics (level
  list, settings, results). The visuals have been checked only through
  Playwright screenshots.
