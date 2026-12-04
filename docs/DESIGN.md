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
| jet | hold = thrust up, release = fall | needs a corridor; levels judge it with required holds (`hold(n, 'jet', { optional: false })`) |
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
- Accuracy weights grades (`GRADE_WEIGHT`: 1 / 0.75 / 0.35 / 0). Ranks:
  S+ ≥ 0.97 with no MISS (about 88% PERFECT, the rest GREAT), S ≥ 0.90
  (about 60% PERFECT), A ≥ 0.80, B ≥ 0.65, otherwise C. A rank is only
  given on completion. The PERFECT window is deliberately ±35 ms, not
  tighter: touch input on phones jitters by 17-50 ms. `tests/judge.test.ts`
  pins the windows end to end (34 ms PERFECT, 36 ms GREAT, 124 ms OK).
- Practice: restarts at the last checkpoint snapshot. Practice runs are
  flagged in `RunResults` and do not set the best score. Checkpoint objects
  sit at section starts and emit `checkpoint` events in both modes; only
  practice keeps snapshots.
- Death-loop help: normal mode always restarts from 0 (genre convention).
  After 5 deaths within ±4 beats of each other with no new best on that
  level, the death flash offers PRACTICE THIS SECTION (`Game.practiceSection()`):
  a practice run is fast-forwarded quietly with the cue bot to the latest
  checkpoint before the death spot and resumes there with the 2-beat lead-in.
  Never forced; the flash waits 1.6 s for it and any other tap retries.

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
| death | cause spike/saw/crash/pulse/fall/beatblock/crusher/bolt, objId, x, y, twin? | shatter, retry |
| complete | results: RunResults | results screen |
| closeCall | objId, x, y, dist, bonus | style FX "CLOSE!", SFX |
| flawless | index, name, cues, bonus | section-boundary celebration |
| streak | tier 1..4, name, streak, bonus | tier banner, aura |
| streakLost | streak, tier | small shatter |
| flourish | cueId, grade, x, y, bonus | spin trick, sparkle |
| finale | fullCombo, allPerfect, bonus | fires just before `complete` |
| teleport | objId, x, fromY, toY, flip | gate flash |
| rail | objId, phase on/launch/off, x, y | grind sparks, launch |
| twin | on, x, y | twin appears / merges |
| boss | objId, phase (-1 = gone), name | boss phase change |
| bossFire | objId, boltId, x, y, hitBeat, first | boss "call" note; `first` opens a call phrase (SFX `bossAttack`) |
| bossCall | objId, beat | one beat before a call phrase (first bolt 4+ beats after the last): SFX `bossTelegraph` |
| bossHit | objId, n, of, defeated, x, y | finishing blows |
| beatFlip | beat, ab | beat blocks flip phase; only on integer beats with a block within 6 beats ahead of the player (quiet SFX `beatBlock` tick) |

`RunState.boss` (`BossState`: id, name, phase, phaseName, phases, hits,
total, alive; null before the boss arrives and after it leaves) is plain,
snapshotted sim state. The HUD bar and the renderers' Conductor read it every
frame, so seek, practice restores, replays and ghosts always agree with it;
events only time the flashes and callouts.

Style scoring (section 15) adds `RunResults.fullCombo?`, `allPerfect?` and
`style?: { score, closeCalls, flawless, bestStreak, bestTier, flourishes, bossHits }`
(the style score is already inside `score`).

## 7. Level DSL (`src/sim/dsl.ts`)

```ts
const L = new LevelBuilder({ id, name, song, startMode: 'runner', difficulty: 3, accent: '#ff2bd6' });
L.at(beat)                // cursor at a beat; every method returns the cursor for chaining
  .jump(over, o)          // obstacle + the press cue that clears it. over: 'none'|'spike'|'spike2'|
                          //   'spike3'|'halfspike'|'saw'|'pit'|'block'|'step'|'gap'; o: {y, ceil, hint, len, h}
                          //   'gap' = a pit `len` beats wide (default 0.7) centred under the apex
  .ring(kind, {y, secret, optional})  // ring + press cue (jump|flip|dash|drop)
  .flip() .hop()          // flip / hop cue
  .hold(beats, 'jet'|'zig'|'jump', {optional})  // press cue + release cue
  .zig(beats)             // zig hold
  .cue(edge, action, {optional, hint, secret})  // raw cue
  .spike({y, dir, count, dx, scale}) .block({w,h,y,move,style}) .platform(toBeat, {...})
  .saw({y, r, move}) .pad({kind, dir}) .pit(beats) .pulse(toBeat, {...}) .deco(name)
  .portal({mode}|{gravity}|{size}|{speed}) .speed(mult) .corridor(toBeat, ceilY)
  .shard(index, {y}) .checkpoint()
  .flourish()             // optional beat-flourish style cue (section 15)
  .beatBlock(toBeat, {y, h, ab:'A'|'B', role:'platform'|'hazard', from, to})
  .teleport(toY, {flip, y}) .rail(toBeat, {y}) .grind(beats)   // section 16
  .portal({twin: true|false}) .crusher(toBeat, {top, bottom, every, phase, down, warn})
  .boss(toBeat, {name, phases, strikes}) .bolt({y, r, lead, screen}) .strike(kind, {y})
L.trace()                 // run the cue bot and return the on-beat path: y(beat), range(a,b)
L.tunnel(a, b, trace, {gap, ceil, every, style})   // fit floor/ceiling blocks around the path
L.beatLasers(a, b, trace, {ceil, every, on, margin}) // pulses that avoid the path
L.flipLane(a, b, flipBeats, ceil)                  // flip cues + alternating floor/ceiling spikes
L.hazardLane(a, b, trace, {ceil, every, slack, clear, sides, scale})
                          // floor/ceiling spikes wherever the path stays `clear` tiles away over
                          // [beat - slack, beat + slack]; slack/clear are the timing-difficulty knob
L.gates(beats, trace, {ceil, gap, slack, w, style}) // wall pairs around the path (no pieces < 0.8 tall)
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
- Gap fairness (`checkPits(level)`; an error for 1-3 stars, a warning above;
  `tests/levels-human.test.ts`): every pit the runner walks up to on the floor
  is cleared by one plain press anywhere from 150 ms before the edge to the
  very edge (+ coyote), and by a plain press on the jump cue that governs it
  (a ring over a pit after an on-beat jump read as "jump the gap" and killed
  a new player). A pit reached off a pad must be >= 1.5 ground jumps wide with
  the pad at its edge. Pits bridged by blocks/rails/beat blocks/teleports and
  non-runner sections are skipped. Never require an early jump.
- Every cue survives the difficulty's timing window, `minSurvivalWindowMs(level)`:
  ±110 ms (difficulty 1), ±90 ms (2-3), ±70 ms (4-5). A warning; the test allows 5 ms less.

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
then `npm test`. `npx tsx scripts/level-report.ts <id>` prints density, tight
windows, per-shard solver results and noisy-bot clear rates;
`npx tsx scripts/level-noise-check.ts [ids] [sigmas] [seeds]` runs the gaussian
open-loop bot alone and lists the beats that cause the most deaths.

Roster (menu order, `src/levels/index.ts` carries difficulty, bpm, songId,
themeId, tagline and modes):

| # | Level | BPM | Modes | Signature |
| --- | --- | --- | --- | --- |
| 1 | first-spark | 118 | runner, jet | one verb at a time (spikes, chains, pads, pad -> ring over safe floor), ring ladder into the drop |
| 2 | chrome-heartbeat | 128 | runner, flip, hop | heartbeat monitor: lub-dub hops over the void |
| 3 | voltage-alley | 136 | runner, jet, flip, zig | the wire jet, the flip alley |
| 3 | glass-circuit | 132 | runner, jet, flip | beat-block stepping stones on the off-beat, teleport ledges, a gravity-flip gate |
| 4 | acid-rain | 144 | runner, jet, zig (+mini) | acid rain: mini zig under off-beat laser drops |
| 4 | twin-signal | 140 | runner (+twin) | a mirrored twin on the ceiling, rail grinds with tight ends |
| 5 | overclock | 156 | all five | fake-out, silence bar, floating zig tightrope |
| 5 | final-frequency | 164 | runner, jet (+twin) | INSANE+: every mechanic, then the Conductor (call and response, FORTISSIMO, 8-blow CODA); ends at bar 64 |
| secret | afterhours | 124 | runner, jet (+twin) | flow level, ±110 ms windows, ~40 flourishes, unlocks at 12 campaign shards |

Registry extras (`LevelEntry`): `mechanics?: string[]`, `secret?: true`,
`unlock?: { shards }`, `boss?: true`, `missions?: MissionSpec[]`. The secret
level is last in the list and never gates the levels after it. Each level has
three shards (easy, medium, devious) off the main line, checkpoints at every
section, and mode/speed/twin changes only on 4-bar phrases. Each new
mechanic is taught safely at its first appearance (beat blocks: dark ones you
run through, stones over solid floor; the first rail over solid floor; twin:
your spikes first, then the twin's, then both; teleports: up to a ledge and
back). `tests/levels-roster.test.ts` and `tests/levels-wave2.test.ts` enforce
these. The daily/remix generator only uses the regular charts
(`DAILY_SONG_IDS` and `canRemix(levelId)` in `src/gen/pool.ts`, which the menu uses to show the REMIX chip).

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
| `setLayer(id, level)` | Sets a music layer's level. `overdrive` also widens the stereo image (M/S side gain up to 1.35). |
| `duck(kind)` | `'death'`: low-pass sweeps down to ~300 Hz over 0.12 s (heard through the stop fade). `'pause'`: closes at once (`pause()` does this itself). The next `play()` (respawn, resume) sweeps it back open over 0.6 s from the start time. `'clear'`: opens now (0.4 s) if music is playing, else on the next `play()`. `setDuck(on)` and `isDucked` are shorthands. |
| `previewSong(chart \| id)` | Level-select preview: loops the first 4 bars (8 at >= 129 BPM) of the song's first drop, 6-12 s, seamless, faded in over 0.35 s, crossfades a running preview. Rendered lazily at 22.05 kHz stereo (main stem only, 1-2 MB; measured ~1 s in headless Chromium for the first one, worker start included), 4 kept (`AudioEngine.PREVIEW_CACHED`). Resolves `true` when it starts (`false`: no audio, unknown id, superseded, or a song is playing). |
| `stopPreview(fadeSec = 0.3)` | Fades the preview out (also cancels one still rendering). `play()` stops previews and ambience itself. |
| `playAmbience()` / `stopAmbience(fadeSec)` | 20 s seamless menu ambience loop (pad, soft heartbeat on every beat, glass notes; `src/audio/ambience.ts`, rendered on the main thread on first use: ~0.24 s, 3.5 MB; call it from a gesture or idle moment). Ducks to 0.2 under a preview. |
| `playSfx(name, {pitch, gain})` | Plays a sound effect. |
| `setOffsetMs()` | Sets the calibration offset. |
| `clockSource` | Either `audio` or `silent`. Without Web Audio, a performance.now clock stands in, which is what headless tests use. |

### Music (`src/audio/synth`, `src/songs`)

Roster (bpm and section bar ranges are frozen, levels are built on them):

| id | BPM | key | bars / s | sections (bars) |
| --- | --- | --- | --- | --- |
| `first-spark` | 118 | F major synthwave | 40 / 81 | intro 0-8, verse 8-16, build 16-20, drop 20-32, break 32-36, outro 36-40 |
| `chrome-heartbeat` | 128 | G minor electro house | 48 / 90 | intro 0-8, verse 8-16, build 16-20, drop 20-32, break 32-36, drop 36-44, outro 44-48 |
| `voltage-alley` | 136 | A minor neon rave | 42 / 74 | intro 0-8, build 8-16, drop 16-28, break 28-32, drop 32-40, outro 40-42 |
| `acid-rain` | 144 | E phrygian acid techno | 48 / 80 | intro 0-8, build 8-16, drop 16-28, break 28-32, build 32-36, drop 36-44, outro 44-48 |
| `overclock` | 156 | F# minor hard dance | 56 / 86 | intro 0-8, build 8-16, drop 16-28, break 28-32, build 32-36, fake-out break 36-40, drop 40-52, outro 52-56 |
| `endless-grid` | 132 | C minor, loops | 32 / 58 | verse 0-8, drop 8-16, break 16-24, drop 24-32; `parts.loop = true` |
| `glass-circuit` | 132 | D minor crystalline glitch electro | 48 / 87 | intro 0-8, build 8-16, drop 16-28, break 28-36, drop 36-44, outro 44-48 |
| `twin-signal` | 140 | E minor call-and-response | 52 / 89 | intro 0-8, verse "SIGNAL" 8-16, build 16-20, drop 20-32, break 32-36, build 36-40, drop 40-48, outro 48-52 |
| `final-frequency` | 164 | C# harmonic minor, finale with boss | 72 / 105 | INTRO 0-8, BUILD 8-16, DROP 1 16-28, BREAK 28-32, BOSS PHASE 1 32-48, BOSS PHASE 2 48-59, SILENCE 59-60, FINISHER 60-62, VICTORY 62-72 |
| `afterhours` | 124 | Eb dorian deep house (secret) | 56 / 108 | intro 0-8, verse "GROOVE" 8-16, build "RISE" 16-20, drop 20-32, break "DRIFT" 32-40, drop 40-48, outro "DAWN" 48-56 |

New-track arrangement contracts (map gameplay onto these):

- `twin-signal`: the call voice (bright saw) is panned hard left, the answer
  voice (PWM pulse) hard right. SIGNAL alternates per bar (even bars of the
  section left), drops per half bar (beats 1-2 left, 3-4 right). Measured
  in the drops: call halves +7 dB left, answer halves -10 dB (right).
- `final-frequency` boss: BOSS PHASE 1 = 2-bar boss call (aggressive growl
  lead, power chords, bass) then 2 bars of drums only (backbeat at half
  level), x4: calls on bars 32-33, 36-37, 40-41, 44-45. BOSS PHASE 2 =
  half-bar exchanges in every bar: call on beats 1-2, drums only on 3-4.
  SILENCE (bar 59) = only a soft rim tick on each beat plus a reverse swell
  into FINISHER (bars 60-61) = 8 huge on-beat hits (kick, impact, crash,
  snare, clap, chord stab), nothing in between. VICTORY returns the hero
  theme. Measured: call/answer lead-band (0.7-3.5 kHz) contrast +7 dB in
  phase 1, +8 dB median in phase 2; SILENCE 20 dB under the fight. The
  generator in `src/gen` assumes 4-bar sections: the 1- and 2-bar sections
  here need special handling there (or excluding this chart from dailies).
- `glass-circuit`: 1/32 hat ratchets every other bar (beat 3.5) and glass
  stutters mid-phrase. `afterhours`: shaker 16ths, off-beat open hats and
  7th stabs everywhere, no 16th hats: a steady groove for long combos.

All use the `neon` synth (`synth/neon.ts`, styles and hooks in `synth/styles.ts`;
charts without a style entry get a tempo preset and a generated hook, so
generated charts also get full music). Guarantees, checked by
`tests/audio-tracks.test.ts`:

- A transient on every beat of every section (kick; in breaks a muffled kick +
  rim + pluck), placed at `round((offsetSec + beat * 60 / bpm) * sr)` from the
  integer beat index. Measured attack error <= 1.3 ms, every beat is the
  strongest attack of its beat interval in the median.
- Builds: snare roll 1/4 -> 1/8 -> 1/16 -> 1/32, riser, a half-beat gap and a
  reverse cymbal ending exactly on the drop downbeat. A break that leads into
  a drop gets a one-bar mini build.
- Main peak <= 0.79, hype peak <= 0.25, overdrive peak <= 0.16. All three
  at full level, widened, go through the engine's zero-latency bus soft clip
  (`fx.busSoftClip`, linear below 0.85): it touches < 0.1% of samples. The
  hype layer sits about 10 dB under main in drops and is quieter elsewhere.
  Intros and breaks sit >= 5 dB below the drops (section fader with a 9.5 dB
  energy range, builds swell up, drops hit at full level on their downbeat);
  every beat stays audible (salience and dominance checks above).
- Drops are brighter than before the wave 2 pass (spectral centroid, test
  `upgraded tracks`): first-spark 704 -> 1151 Hz, chrome-heartbeat 454/530 ->
  701/825, voltage-alley 542/553 -> 742/756, acid-rain 276/277 -> 508/500,
  overclock 368/418 -> 535/608, endless-grid 567/498 -> 898/767.
- Endless loop: the buffer past `chartDurationSec` repeats the loop sample for
  sample (reverb/delay tails and sidechain wrap). `engine.play()` loops such
  charts gaplessly, with `loopEnd` set to the chart length. Song time keeps
  counting up across loops, so the beat grid simply continues.

Stems: `main` (stereo), `hype` (mono 16th arp, 16th shaker, octave-up
bell hook) and `overdrive` (mono: the hero hook an octave up on a bright
supersaw, off-beat open hats, phrase crashes; with the engine's widening
the track "opens up"). The game fades `hype` in on hype level and sets
`hype` and `overdrive` to 1 in overdrive. Both layers are silent in the
SILENCE bar and leave the boss call/answer to the boss.

Musicality (wave 2): every drop hook gets a bright glass octave double,
leads are brighter, pads carry 7ths, odd bars anticipate the next chord in
the bass, drops add a sine sub and a deeper sidechain pump, the bar before a
drop cuts the pad half a beat early, and every 8-bar drop phrase ends with a
riser + reverse cymbal (4-bar swells in intros/verses, stutters mid-phrase).
Master: two-band glue (split at 150 Hz) with air lift and per-section M/S
width (drops 1.4), loudness to a fixed target, soft knee, limiter.

Memory and speed (110 s song, the longest): `main` 44.1 kHz stereo float =
39 MB, `hype` 24 kHz mono = 10.6 MB, `overdrive` 22.05 kHz mono = 9.7 MB
(59 MB; 34 MB in low quality). The sidechain is applied as notes are mixed
(no separate duck bus), so a render needs only ~40 MB of scratch on top of
its output (half-rate sends and their returns), freed afterwards. One render
takes about 1.5-2.3 s for main and 0.2-0.3 s per layer in Node on a desktop
core (25-45 calibration units in `tests/audio-tracks.test.ts`, budget 100).
`setTrackQuality('low')` (from `audio/tracks`) renders main at 22.05 kHz and
the layers at 16 kHz, about 2x faster. Low quality is picked automatically
when `deviceMemory <= 2` or there are 2 cores or fewer. The engine keeps the
2 most recently prepared charts (`AudioEngine.MAX_CACHED`, LRU, about 120 MB
at most; it was 3 x 40 MB before the overdrive stem). Stems render in a module Web Worker (`tracks/render-worker.ts`
through `renderStemPCM`), which falls back to the main thread. In Chromium
the main thread never stalls more than one frame during a render.

Inspect by ear or with numbers: `npx tsx scripts/render-wav.ts [--low] [id...]`
writes `id.wav`, `id-hype.wav`, and `id-overdrive.wav` (main + hype + overdrive) and prints
per-section RMS, crest, centroid, bass share, correlation and beat alignment.

### SFX (`src/audio/sfx.ts`)

`SfxName` adds `jump`, `land`, `combo2`, `combo3`, `combo4` (multiplier x2, x3
and x4 stingers), `dash`, `mode`, `speed`, `overdriveOff`, `respawn`, `rank`
and `uiBack` to the original set. All are wired: `src/app/feedback.ts`
(`sfxFor(event)`, `hapticFor(event)`, `layerTargets(hypeLevel, overdrive)`) is
the pure table the Game applies to every sim event (`tests/app-integration.test.ts`
checks every SFX name is reachable). Everything goes through `Game.playSfx`,
which scales by `sfxVolume` (default 1) and skips when muted. Bus balance favours taps: SFX bus 1.0, music bus 0.85 (`SFX_BUS_GAIN`, `MUSIC_BUS_GAIN`). `tests/audio-audibility.test.ts` checks one tick per press over a full noisy-bot run and that every press sound beats the level-1 music by >= 10 dB in its best third-octave band on every drop beat (>= 4 dB at the 10th percentile with the overdrive layers on); the landing by >= 3 dB median. A press while the AudioContext is still resuming plays once it runs (within 200 ms) instead of being dropped. Ring kind `dash` plays
`dash`; mode/gravity portals `mode`, speed portals `speed`, size portals
`portal`; checkpoints are quieter outside practice; auto (held) jumps get no
judge SFX. Input judgements are not delayed by a frame: the input handler
steps the sim just past the input's song time, so the judge SFX starts from
the event handler (an AudioBufferSource started immediately). Haptics
(`navigator.vibrate`, behind `settings.haptics`): PERFECT 6 ms, shard, combo
milestone, overdrive, death `[45,25,70]`, rank stamp `[18,40,18,40,90]`.
Music layers follow the sim state every frame (`hype` from hype level 2,
full and `overdrive` = 1 in overdrive). Original table:

| SFX | Fire on |
| --- | --- |
| jump (the press tick) | EVERY press (`input` down: on a cue or not, buffered, in the air, any mode, also a press dropped in the count-in) at one gain (`PRESS_GAIN` 0.85) and held auto-jumps (0.72); judge SFX only colour it |
| land | `land` events with impact > 2 (0.4-0.7: a low thump plus a 1.25 kHz tock that is heard over the bass) |
| combo2/3/4 | `multiplier` event |
| mode / speed | `portal` events (mode/gravity vs speed) |
| overdriveOff | `overdrive` with on = false |
| respawn | restart after death |
| rank | rank stamp on results |
| uiBack | back or close buttons |

Wave 2 event SFX (`EVENT_SFX_NAMES`, rendered with the rest; `SFX_NAMES` stays
the core set the app-integration test checks until these are wired, then
switch that test to `ALL_SFX_NAMES`). Tonal ones (T) are retuned to the
playing chord by the director; boss ones are heavy (low end >= 20%):

| SFX | Fire on (gameplay event) |
| --- | --- |
| closeCall (T) | close call / near miss: doppler whoosh + bright fifth ping |
| flawless (T) | flawless section: fast major-9 arpeggio + shimmer chord, 1.4 s |
| streak10 / streak25 / streak50 / streak100 (T) | perfect-streak tiers 10/25/50/100, each bigger (50 adds a sub thump, 100 a crash and chord) |
| flourish (T) | beat flourish: quick glitter run, 0.3 s |
| teleport | teleport: falling-then-rising ring-modulated zap |
| railStart | rail ride start: metal scrape |
| railLaunch (T) | rail launch: spring sweep up + two bells |
| beatBlock (T) | beat-block phase: crisp square/sine blip, 0.14 s |
| twin (T) | twin runners event (sync / swap): detuned bell dyad |
| bossTelegraph (T) | boss telegraph: root/fifth alarm over a rising drone, 0.78 s |
| bossAttack | boss attack: descending distorted growl + boom |
| bossHit (T) | boss hit: sub thump, metal clang, distorted minor stab |
| bossPhase (T) | boss phase change: cinematic power-chord "braam", 1.7 s |
| bossDefeat (T) | boss defeated: explosion, rising major arpeggio, swelling major chord, 2.8 s |

Existing stingers stay as they were: `combo2/3/4` on multiplier tiers.

`AudioEngine.playSfx` runs `engine.sfxDirector.pitchFor(name, chart, t)`.
Tonal SFX (perfect, great, ok, collect, pad, ring, checkpoint, combo*,
complete, jump, respawn, overdrive) are retuned to the root of the chord
playing at song time t. Consecutive PERFECTs climb that chord: root, 3rd,
5th, octave, 10th. A great, ok, miss, off or death resets the climb. The
`pitch` you pass is added on top, and UI sounds are never retuned.
`renderSfxPCM(name, sr)` renders any SFX in Node.

### Tap calibration (`src/audio/calibration.ts`)

```ts
const cal = new TapCalibrator(game.audio, { bpm: 100, clicks: 16 }); // after unlock()
cal.onClick = (i, perfMs) => pulse(i);   // UI flash, fires near each heard click
cal.onDone = (r) => { if (r.reliable) game.updateSettings({ audioOffsetMs: Math.round(r.offsetMs) }); };
await cal.start();                        // false if no running AudioContext
el.onpointerdown = (e) => cal.tap(e.timeStamp);
cal.stop();                               // abort
computeCalibration(clickMs[], tapMs[], opts) // pure: { offsetMs, spreadMs, used, rejected, reliable, offsets }
```

- Clicks are scheduled on the AudioContext clock. They are mapped to
  `performance.now()` the same way the engine maps song time, so `offsetMs`
  is exactly the residual the engine needs.
- Each tap is matched to its nearest click, within 45% of the interval.
- The first 2 clicks are warm-up and are ignored.
- Outliers more than 3 MADs (minimum 35 ms) from the median are dropped.
- A result is `reliable` when there are at least 6 taps and the spread is at
  most 40 ms.
- A positive offset means the player hears the music late.

## 9. Rendering contracts (`src/render/types.ts`)

```ts
interface Renderer {
  readonly kind: string;
  init(canvas, quality): boolean;      // false = cannot run, caller falls back to canvas2d
  resize(cssW, cssH, dpr): void;
  setQuality(q: 'low'|'med'|'high'|'ultra'): void;
  render(view: ViewState, alpha: number, events: readonly SimEvent[]): void;
  dispose(): void;
  stats?(): RenderStats;               // optional: kind, quality, drawCalls, instances, particles, jsMs, resScale, bloomLevels, particleBudget, refreshHz
}
```

`ViewState` contains the following (full doc comments are in `types.ts`):

- `level`, `run` (read-only state), and `runSerial`, which changes on every restart or restore. Clear trails when it changes.
- `screen` and `practice`.
- Time: `t`, `beat`, `beatPhase`, `bar`, `barPhase`, `speed`.
- `player`: interpolated position, mode, gravity, flags.
- `camera`: centre, `viewW`, `viewH`, `zoom`, from `camera.ts`. Look-ahead is time based: 1.3 s of track ahead in landscape, 1.05 s in portrait (`LOOKAHEAD_SEC_PORTRAIT`; 1.3 s made a phone show 13 tiles across 390 px: a 30 px player and a 69 px jump that read as a hop, ~35 px per tile now). Landscape keeps a 12.5-tile view height (less on short screens, down to 9.5 tiles, so a tile is >= 40 CSS px: `MIN_TILE_PX`) and the player 30% from the left; portrait shows only the width the look-ahead needs (player about 21% from the left, so a ring it is still inside stays fully on screen; floor 40% from the bottom so the action band sits around the centre; the beat ring and hype meter sit under it, above the thumb zone). The UI reports where the HUD covers the screen (`GameUI.hudInsets()`, `HudInsets`): the floor and its lane markers stay above the bottom HUD, corridor ceilings and the player stay under the top HUD (the score column only counts when the player is under it), and the view zooms out a little when a corridor would not fit otherwise.
- `section`: kind, energy, progress, `beatsToNext`, `nextKind`. A smoothed `energy` is also provided.
- Meta: `hype`, `hypeLevel`, `overdrive`, `overdriveLeft`, `combo`, `multiplier`, `score`, `progress`.
- `sinceDeath` and `sinceComplete`.
- `realTime` and `dt`.
- `settings`: `reducedFlash`, `shake`, `showCueMarkers`, optional `fxIntensity` (0 to 1, default 0.8: one scale for post FX and celebration bursts).
- Optional: `cosmetics?: { skin, trail, hue }` (skins `core prism glitch halo fang ghost nova vector`, trails `ribbon sparks pixels comet rainbow laser`; unknown ids fall back to `core`/`ribbon`; `hue` in degrees, negative = per-mode colours) and `reducedMotion?` (no zoom punch, blur or speed lines).

Optional renderer capability: `drawsJudgements?: true` (read by the app as
`game.rendererDrawsJudgements`). Neither renderer draws judgement text today,
so the DOM HUD shows exactly one popup per judged input (none for auto
jumps); a renderer that starts drawing them sets the flag and the DOM ones
turn off. `stats?()` feeds the `?debug=1` overlay.

Tiering (`Game.setQuality`): the Settings choice always wins; `auto` uses
`detectQuality()` from `src/render/gl` (main.ts imports it, which also
registers the WebGL2 renderer). low = Canvas 2D, med/high/ultra = WebGL2
(Canvas 2D when WebGL2 is missing; GL switches itself to Canvas 2D on context
loss). A Settings change across the low/GL line re-creates the renderer on a
fresh canvas element. The in-game frame-time governor only lowers the live
renderer to `low` (GL keeps its own cheap mode, no mid-run swap).

Register a new renderer with `registerRenderer({ kind, minQuality, create })`.
`createRenderer(canvas, quality, prefer?)` uses the newest registered renderer
whose `minQuality` is at or below the quality, and falls back to `canvas2d`. Renderers must respect
`reducedFlash`, which means no full-screen flashes above 3 Hz.

### Renderers (`src/render/gl`, `src/render/canvas2d`, `palette.ts`)

- **WebGL2** (`kind 'webgl2'`, `minQuality 'med'`, registered by importing
  `src/render/gl`; main.ts must import it before the Game is created). Instanced
  SDF quads (one batch for the world, one for text), stateless GPU particles in a
  ring buffer (motion is closed form in the vertex shader, zero per-frame
  allocation), procedural weather field, fullscreen beat-reactive background
  (sky, sun, skyline layers, laser fans, EQ bars, floor grid with kick wave), HDR
  scene (RGBA16F when renderable), dual-Kawase bloom, ACES tonemap and a
  composite pass (chroma, radial blur, speed lines, scanlines, vignette, grain).
  About 13-17 draw calls per frame. Tier budgets: med 8k particles / 4 bloom
  levels, high 24k / 5, ultra 160k / 6; `setQuality('low')` keeps the GL
  renderer in a cheap mode (2 bloom levels, 4k particles, res cap 0.6 MP).
  A runtime governor lowers resolution scale, bloom levels and particle budget
  when frames run over the refresh budget and raises them after 5 s of headroom
  (disable with `globalThis.__neonGovernor = false`). Context loss is handled;
  if the context does not come back in 1.5 s it switches to Canvas 2D.
- `detectQuality()` (exported by `src/render/gl`) probes WebGL2, the GPU
  string and a short fill benchmark, caches the result per user agent, and
  returns the suggested tier (software GL = low). `Game.resolveQuality()` should
  use it for `auto`.
- **Canvas 2D** (low tier and fallback): no `shadowBlur` in the frame loop,
  cached sprites (sky strip, sun, skyline, spikes, glows), `lighter` blending,
  typed-array particle pool (450 low / 1400 otherwise), procedural weather.
- Themes: `themeFor(levelId)` in `palette.ts` gives per-level palettes for
  each section kind plus weather, sun style and skyline density. Hazards are
  dark cores with bright rims in both renderers; safe blocks are tinted panels.
- Readability rules (both tiers): the player and every hazard in the next
  1.5 s must read against the background at any moment. The gameplay band
  (floor to 4 tiles above the player) gets 55% bloom and 25% x fxIntensity
  post FX, the background behind it is dimmed; celebration bursts (drop,
  combo, OVERDRIVE, PERFECT) live on the back particle layer, which is dimmed
  across the whole band; one screen banner at a time, above the lane and below
  the bloom threshold; the radial blur ignores samples near the player (no
  light cone smeared out of its halo); the player gets a dark backing disc and
  a white rim drawn after the front particles. `fxIntensity` scales flashes,
  zoom punch, chroma, radial blur, speed lines, strobes and burst brightness.
  The camera keeps the player 2.8 tiles under the top edge and below the
  measured top HUD. Screen banners (`src/render/banner.ts`): one at a time;
  banners raised within 0.35 s of song time merge into one line ("DROP ·
  ZIG · 1.3x SPEED"), a later one of lower priority waits for the current
  one, a higher one replaces it; they sit under the top HUD (low when the
  player is near the top) and fade to 35% when a corridor ceiling ahead
  reaches into their band. DOM judgement popups sit above and behind the
  player.
- `scripts/perf-render.mjs` measures frame time p50/p95/p99, draw calls and JS
  ms per tier (with and without 6x CPU throttle) and takes the
  `docs/media/render-*.png` screenshots.

## 10. App shell (`src/app`)

- The `Game` states are menu, loading, play, dead, paused and complete.
  Retry reuses the prepared audio and a fresh `Run`. Death auto-retries
  after 0.3 s (measured: controllable 323 ms after the death), or 0.12 s
  after a press; a press earlier in the flash is buffered and retries at
  0.12 s (measured 140 ms). The music restarts sample-locked at the run's
  start (practice: 2 beats before the checkpoint), so it is always on the
  beat. While the PRACTICE THIS SECTION chip is offered the flash stays up
  1.6 s (a tap anywhere else still retries at once). Practice uses
  `restoreCheckpoint()` with a 2-beat lead-in.
- Input: the `InputRouter` stamps pointer, key and gamepad edges with
  `event.timeStamp`. The engine converts them with `songTimeAt`, and they go
  to `run.input()`. Esc or P pauses, R retries, M mutes.
- The UI implements the `GameUI` interface (`src/ui/types.ts`): `bind`,
  `showMenu`, `showLoading`, `showPlay`, `showPause`, `showDeath` (gets the
  `RecordFlags` too), `showResults`, `updateHud` (once per frame; diff before
  touching the DOM), `onJudge` and optional `onEvents` (every sim event
  batch: stats counters, checkpoint flashes). See "UI and meta" below.
- Bots implement `RuntimeBot { name; update(run, songTime); reset(run);
  levelChanged?(level, run) }` (`game.ts`). `update` runs every frame before
  the sim advances and may only call `run.input()`. `cueBot(level)` is the
  reference implementation. `levelChanged` is called after an endless
  migration (queued inputs carry over, so a bot must not queue them again);
  without it the game calls `reset`.
- Level ids (`src/app/levels.ts`, `resolveLevel(id)`): campaign ids,
  `daily-YYYY-MM-DD` (local date), `endless-<seed>`, `remix-<levelId>-<seed>`.
  `Game.start(id, mode)` takes any of them; `game.kind`, `game.stream`,
  `game.seed`, `game.modifierLabel`, and `game.chart` (= `audioChartFor(level)`,
  used for every engine call) describe what is loaded. Endless is always
  normal mode; death there shows the game-over screen (`GameUI.showEndlessOver`,
  no auto-retry; R or RETRY SEED replays the same seed, NEW RUN draws a new one).
- Background preparation: `Game.preload(id | 'daily' | 'endless')` renders a
  song in the worker (one at a time, latest wish wins, only after the first
  gesture unlocked audio). The menu calls it for the selected card, a run
  calls it for the next campaign level after 6 s (not on <= 2 GB devices),
  and the results screen for NEXT. `start()` shows the loading screen only if
  preparation takes longer than 140 ms (or a level must be generated). The
  engine's 3-chart LRU still bounds memory.
- Inputs during a resume/respawn count-in (song behind the sim) that are more
  than the OK window before the frozen sim time are dropped with their
  release, instead of jumping at GO.
- `?debug=1` shows the debug overlay (`src/app/debug.ts`): last judgement
  offset, raw audio clock vs smoothed clock, song vs sim, output latency and
  calibration, fps, quality, renderer kind and stats, level kind/stage.
- PWA: `vite.config.js` (`neon-sw` plugin, build only) emits `sw.js` from the
  hand-written `src/app/sw-template.js` with the list of built files and a
  content-hash version. Cache-first for `assets/*`, network-first for the
  page, versioned cache (old versions deleted on activate). `main.ts`
  registers it in production builds only. Base `./` keeps it working under a
  GitHub Pages subpath.
- Persistence uses `storage.ts` (localStorage, guarded), `settings.ts`
  (`Settings` v2: volume (music), sfxVolume, muted, audioOffsetMs,
  reducedFlash, reducedMotion, shake, quality, haptics, showCueMarkers, fxIntensity,
  timingGuide 'auto' | 'on' | 'off' (auto = level 1 and practice);
  validated + migrated by merge) and `progress.ts` (versioned save, below).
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
| `seek(t)` | Fast-forwards the run, with the bot feeding inputs (endless keeps growing; SFX stay quiet). |
| `dailyId()` / `endless(seed?)` | Today's daily id (start it with `start(id)`) / start ENDLESS. |
| `cueEdges()` | The cue bot's input edges for the current level. |

### UI and meta (`src/ui/**`, `progress.ts`, `cosmetics.ts`)

Screens (DOM over the canvas, `src/ui/dom.ts` routes them): level select
(`menu.ts`: carousel of level "flyers" with stars, BPM, tagline, section map,
best %, rank, score, shards, tries; then DAILY REMIX and ENDLESS cards;
Normal/Practice toggle), HUD (`hud.ts`), inline death flash (no modal; "so
close" line only at >= 90%), pause (resume counts in 3-2-1 on the song's
beats: `Game.resume()` restarts the music 3 to 4 beats early and the HUD
counts while the song is behind the sim), results (`results.ts`: staged
reveal, any key/tap skips), settings, tap calibration (`calibrate.ts`),
locker (`locker.ts`, `preview.ts`) and stats + achievements (`stats.ts`).
Keyboard: arrows move the carousel/focus, Enter/Space activate, Esc goes
back. Gamepad: d-pad/stick navigate, A activates, B backs out.

- HUD rules: text is written only on change, per-frame writes are
  transform/opacity only, one-shot pops use WAAPI (no reflow). Judgement
  popups are DOM popups unless the renderer sets `drawsJudgements` (section
  9). Generated modes show a badge (`#genTag`: daily modifier, REMIX, or
  endless `STAGE n`, popping when the stage rises); in endless the progress
  bar fills per stage and the text is the distance in metres (tiles).
- Achievement toasts are queued during play, loading and the death flash and
  shown on the menu, pause or endless game-over screen; the results screen
  lists that attempt's achievements itself (at most 2 chips plus "+N MORE")
  and drops their toasts. The first attempt never shows a toast.
- Onboarding (`src/app/tutorial.ts`, `src/app/guide.ts`, HUD `#coach`): verbs
  jump/ring/hop/flip/jet/zig are stored as learned (`neon-dash:tutorial`) on
  the first hit judgement of a cue of that verb. Until the jump is learned the
  coach shows the press word (TAP / SPACE / CLICK / PRESS A, from the last
  input device) from the count-in, with strong rings; afterwards each
  unlearned verb gets one prompt (at most 3 words) above its next cue. The
  timing guide (`settings.timingGuide`) draws at most `GUIDE_MAX` = 3 markers,
  3 beats ahead, positioned on the cue bot's reference path (`cuePath`, cached
  per level): a takeoff bar at the feet and two arrows that meet on it on the
  beat. Visual language (first human playtest): circles mean only one thing,
  a ring ("tap while inside"). Ring cues get no guide marker; the ring itself
  shows its closing cue, a solid bullseye dot inside (jump rings; up chevrons belong to pads), and lights up and
  grows while the player is inside its reach (the sim's `findRing` test).
  Cue-lane markers under the floor are small ticks, no rings. Pads keep
  their half-disc + rising chevrons. Optional/style cues are dimmer ticks.
- Results: the action row (Retry / Next / Menu) is a pinned footer; the
  stats scroll above it, so the buttons are on screen at 360x640, 390x844
  and 844x390 without scrolling.
- Judgement popups are anchored behind and above the player (below it with
  flipped gravity, or when the top HUD leaves no room) and ride with the
  player while they fade, so they never cover it.
- Low tier: the HUD gets the `low` class (hard 1 px text shadows, no glow
  box-shadows, no OVERDRIVE shimmer or meter transitions, fewer promoted
  layers) and score/combo/meters refresh at <= 30 Hz; judgement popups, the
  beat ring, the coach and the count-in stay per frame.
- Menu: cards show a difficulty word beside the stars (EASY to INSANE). A
  locked level's button reads [lock] PRACTICE; tapping the selected locked
  card pops and focuses that button instead of starting anything.
- Cleared campaign cards show a REMIX chip (selected card only) that starts
  `remix-<id>-<random seed>`. `recordRun` keeps at most 60 daily and 30 remix
  level entries; endless runs never create a level entry (only
  `profile.endless.bestScore/bestBeats`), and remixes do not count as campaign
  clears for cosmetics.
- Level metadata is read defensively (`levelinfo.ts`): `stars` or
  `difficulty`, `bpm`, `tagline`, `accent`, `themeId` on the `LEVELS` entry,
  else the built level.
- Unlocks: level N+1 opens when level N is cleared or reached >= 60%
  (`isLevelUnlocked`). Locked levels are always playable in practice.
- Save (`neon-dash:save`, v2): `{ v, levels: Record<id, LevelProgress>,
  profile: { xp, totals {attempts, deaths, clears, practiceClears,
  fullCombos, soClose, jumps, perfects, greats, oks, misses, offs,
  overdrives, playSec}, bestCombo, achievements {id: time}, cosmetics {skin,
  trail, hue}, daily {streak, bestStreak, lastDay, days}, endless, deaths
  {levelId: 24-bucket histogram}, calibrated, calibrationPrompted } }`. The
  v1 `neon-dash:progress` map migrates on first load. `recordRun(all, r,
  levelIds)` is the one write path and returns `RecordFlags` (new bests, XP,
  new achievements, new cosmetics). Level ids starting `daily` update the
  daily streak and per-day best; ids starting `endless` the endless best.
- XP: a clear pays 100 + score/50, a death 5 + 60 x progress, practice a
  third. Level n needs 250 n (n - 1) XP.
- Cosmetics (`cosmetics.ts`) reach renderers as `ViewState.cosmetics =
  { skin, trail, hue }` (hue -1 = stock colours). Unlocks: prism (clear a
  level), ghost (50 combo), glitch (100 PERFECTs), halo (S rank), nova (all
  3 shards in a level), fang (clear level 2), vector (3-day daily streak);
  trails sparks (50% anywhere), pixels (100 attempts), comet (3 clears),
  laser (9 shards), rainbow (S+); hue picker at player level 3.
- 23 achievements (`ACHIEVEMENTS`), toasted in-game without blocking play.
- Generated modes: `src/ui/modes.ts` `registerModeLauncher('daily' |
  'endless', { start(game, mode), subtitle? })` enables the cards
  (`src/app/modes.ts` registers both plus `registerRemixLauncher`). The menu
  builds today's level when idle, then the daily card shows its modifier.
- Calibration: 4 count-in + 8 scored clicks at 100 BPM scheduled on the
  engine's AudioContext; median (tap - heard click) becomes `audioOffsetMs`.
  The menu suggests it once when output + base latency exceeds 80 ms.

### Wave 2 meta (`replay.ts`, `ghosts.ts`, `missions.ts`, `quests.ts`, `meta.ts`, `share.ts`, `src/ui/hudx.ts`)

- Save v3 (`neon-dash:save`) merges into v2 (any v >= 2 loads): `LevelProgress.seals`
  (bit0 FULL COMBO, bit1 ALL PERFECT); `profile.volts`, `voltsEarned`,
  `owned[]` (bought cosmetics), `missions {levelId: bitmask}`, `quests`
  (`QuestState`), `title`, `titlesSeen[]`, `ghostWins`; `cosmetics.death`,
  `cosmetics.sfx`. Settings v3 add `ghost: 'off' | 'best' | 'last'` (default
  best) and `songPreview` (default on). The daily streak only moves forward.
- Input logs: the sim's own `input` events (step, inputT) quantized to a 10 us
  grid (live play and bots both go through `quantizeInputT`), encoded as
  `'a' + base64url varints` (step delta x4 + clamped x2 + down, then the
  zig-zag tick offset): 5-7 chars per edge. `ReplayFeeder` queues each edge
  just before the step that applied it, so a replay equals the live run
  bit for bit (`tests/wave2-meta.test.ts`, `__neon.verifyReplay(id)`).
- Ghosts (`neon-dash:ghosts`, `{v:1, best, last[<=3], daily}`): one best per
  level, the last 3 runs, the daily best; each tagged with `levelHash(level)`
  (FNV over cues, objects, song basics, corridors, timeline) and dropped when
  the level changes. Endless is never recorded; logs over 24k chars are not
  kept. The ghost is a second headless `Run` stepped with the live one and
  reaches renderers as `ViewState.ghost { x, y, mode, gravity, mini, rot,
  alive }`. At every section boundary the HUD callout shows `+1,240 vs BEST`
  (or LAST / RIVAL). WATCH REPLAY (level card chip) plays the best log with
  the HUD in `replay` state and results titled REPLAY; nothing is recorded.
- Missions: three per level from the registry `missions: MissionSpec[]`
  (kinds in `missions.ts`), else accuracy (by stars), all 3 shards, and
  FLAWLESS a drop (when a drop holds >= 4 required cues) or a PERFECT streak.
  They pay 40/60/80 volts once; practice never completes one. `RunTracker`
  reads the run's events (closeCall, flawless, streak, flourish, bossHit...).
- Daily quests: 3 of 12 picked by `mulberry32(hashString('quests:' + day))`
  (quests that need a clear are left out until one exists), 30 volts each and
  40 for the set. The quest streak counts days with all three done; missing a
  day restarts it, nothing is lost or locked, there are no timers.
- Unlocks: a registry entry with `secret: true, unlock: { shards: n }` opens
  when the campaign holds n shards; its card is a shard meter until then and
  it never gates the levels after it. Cosmetics add a boss-defeat skin
  (crown; `boss: true` on the registry entry, else the final level), a full
  combo trail (chord), volts items (two-tap buy in the locker), death
  effects (`cosmetics.death`: shatter, implode, pixel, confetti), jump SFX
  packs (shown only when the engine has `setSfxPack`) and 14 titles shown on
  results and the share card.
- Share: `drawResultCard` paints a 1080x1350 PNG (Web Share with files, else
  a download). Challenge links `?challenge=<base64url JSON {v, levelId,
  score, title?, date?, hash?, inputs?}>` (daily, remix, campaign; the best
  ghost travels along when it is under 3000 chars) are read and stripped on
  boot; the menu shows the challenge and the HUD a target bar.
- HUD extras: the callout slot (right column, one line, priority queue)
  carries race splits and one-time hints for new mechanics (rail, teleport,
  beat blocks, twin, boss, crusher, about 2 beats before the first one).
  When the sim reports style events (`STYLE` exported), CLOSE CALL /
  FLAWLESS / streak tiers / flourish / boss hits are left to the renderer's
  single banner; otherwise the HUD derives and shows them. Boss HP/phase bar
  and a TWIN badge sit in the top bar; the progress bar shows your personal
  death heatmap (campaign, normal mode).
- Retention: NEXT GOAL on the menu and results (the nearest of unlock gap,
  secret shards, rank, ghost, mission, cheapest volts item, XP level), a
  session summary after 10+ attempts, "R restarts instantly" hint.
- Music ducks on death/pause and the menu previews the selected song after
  the first gesture, when the engine has `duck`/`setDuck` and
  `previewSong`/`stopPreview` (all called defensively).
- Hooks: `registerMenuEntry({ id, label, icon?, onClick })` in
  `src/ui/modes.ts` adds a menu nav entry (`<!-- editor-entry -->` slot).

## 11. How to run

```bash
npm ci
npm run dev            # http://localhost:5173
npm test               # node tests: timeline, judge, mechanics, determinism/purity, levels
npm run verify-levels  # validator + cue bot + solver + per-cue survival windows
npm run layout         # Playwright UI suite at 5 viewports + flows
PW_PREVIEW=1 PORT=5184 npx playwright test   # against a fresh build on another port
npm run build          # tsc strict + vite build to dist/
```

In the browser console: `await __neon.start('voltage-alley'); __neon.setBot('cue')`.

## 12. Known gaps

- **Audio.** The placeholder synth (`src/audio/synth/placeholder.ts`) has
  only been checked by its structure, never listened to. Agent C replaces it.
  Tap calibration lives in Settings (`src/ui/calibrate.ts`, maths from
  `src/audio/calibration.ts`); results also offer `calibrateFromLastRun()`.
- **Jet.** Shipped levels judge jet with required holds. The playtest bots
  steer jet and zig by eye (closed loop, about 200 ms perceptual delay,
  `src/bots/control.ts`), so drift in floating sections no longer compounds
  the way it did for the old open-loop noise bot.
- **Late window on chained jumps.** On back-to-back beat jumps (beats
  32-34), the late window is capped at about +100 ms. A late jump lands late,
  so the next buffered jump also fires late.
- **Bots.** `src/bots` holds human-like playtest bots (four tiers: novice,
  casual, skilled, expert) played in the full sim with learning, lapses,
  first sight, syncopation, fatigue and steering by eye. Run
  `npx tsx scripts/playtest.ts --ablate`; the full report is
  `docs/playtest/report.md`. Median attempts to first clear (60 players per
  tier, 250-attempt cap, seed 1; ">250" = most players never cleared):

  | Level | Novice | Casual | Skilled | Expert | Target |
  | --- | ---: | ---: | ---: | ---: | --- |
  | first-spark | 23 | 6 | 1 | 1 | casual <= 8, novice <= 25 |
  | chrome-heartbeat | >250 (20% clear) | 34 | 3 | 2 | casual 10-40 |
  | voltage-alley | >250 (2%) | 48 | 7 | 2 | casual 30-90, skilled 5-20 |
  | glass-circuit | >250 (0%) | 78 | 9 | 4 | skilled 8-30 |
  | acid-rain | >250 (0%) | >250 (2%) | 21 | 7 | skilled 15-60 |
  | twin-signal | >250 (0%) | >250 (0%) | 26 | 8 | skilled 20-70 |
  | overclock | >250 (0%) | >250 (0%) | 43 | 12 | skilled 40-150, expert <= 40 |
  | final-frequency | >250 (0%) | >250 (0%) | 94 | 15 | skilled 60-200, expert <= 60 |
  | afterhours (secret) | 39 | 10 | 2 | 1 | casual <= 15 |

  All 13 per-level verdicts pass (`LEVEL_TARGETS` in `src/bots/report.ts`).
  These plan-knowing tiers cannot see readability problems (they were all
  green while a first-time human could not clear level 1). The naive
  reactive player (`src/bots/naive.ts`, `npx tsx scripts/naive-playtest.ts`)
  does not know the plan: it reads the obstacle in front of it, jumps gaps at
  the last moment, trusts pads, watches its first two rings go by before
  tapping rings (in level 1), follows the level-1 timing guide. On the old
  level 1 it died at the ring-over-pit traps (median 4.5 attempts); now 10/10
  players clear level 1 on the first attempt, 7/10 clear chrome-heartbeat
  within 30 (median 13; deaths: the reversed-gravity spikes at 42-51, the hop
  lasers at 166-168), voltage-alley stays out of its reach (dense one-per-beat
  chains need anticipation). `tests/naive-bot.test.ts` holds level 1 to <= 3
  attempts for 9/10 players, and a noisy one (90 ms sd, 30 ms late) to >= 16
  of 20 within 10 attempts (it scores 18-20/20 over four seed sets): level 1
  uses half spikes and 2-tile walk-up pits throughout, and where the guide's
  arrows are up the player presses on them instead of waiting for the edge.
  Final Frequency is the hardest level and its boss is the peak: the
  FORTISSIMO bolts are its top killers (9% of skilled deaths at most). The
  survival-window floors hold (HARD +-90 ms, HARDER/INSANE+ +-70 ms,
  afterhours +-110 ms); the extra difficulty comes from longer unbroken
  chains, syncopation (twin hits every 1.25 beats), precision gaps and jet
  steering, not tighter cues. Glass Circuit sits at the bottom of its band
  (skilled 9). No targeted tier has a cue above 15% of its deaths; the
  untargeted novice tier (which never gets past Final Frequency's intro)
  does at its beat-12 spike (17%).
  The tiers are model hypotheses, not measured players. The hard-level
  skilled medians depend on how often a first-sight cue is timed by eye (a
  guessed 50%): at 0% and 100% overclock skilled is 29 and 58. Calibrate
  against real playtests before trusting absolute numbers.
- **Rendering.** Headless tests and screenshots run WebGL on SwiftShader, so
  GL frame times there are CPU numbers; real GPUs have only been reasoned
  about. In 844x390 landscape the camera zooms out slightly in tall
  corridors so the floor clears the (slimmer) bottom meter.
- **Content.** There are nine levels (section 7, one secret) and no menus beyond the basics (level
  list, settings, results). The visuals have been checked only through
  Playwright screenshots.

## 13. Procedural modes (`src/gen`)

Generated levels are ordinary `Level`s built with the DSL. The same inputs
give the same level on every device. Files: `patterns/` (phrase library),
`rhythm.ts` (musical templates), `model.ts` + `fit.ts` (physics models and
envelope fitting), `assemble.ts` (planner/assembler), `verify.ts`, `proof.ts`,
`endless.ts`, `index.ts` (the API).

The generator is a lazy chunk (about 49 kB). The app shell imports only
`src/gen/light.ts` (`ENDLESS_SONG_ID`, `CHUNK_BEATS`, `audioChartFor`,
`migrateRun`) and `src/gen/pool.ts` (`canRemix`). `src/app/levels.ts`
`loadGenerator()` fetches the rest; `Game.start` awaits it behind the loading
screen before resolving a daily, remix or endless id, and the menu warms it
(and today's daily) when idle.

- **Phrases** are 2/4/8-beat units, rhythm first. A motif (8th-note cells
  such as `x..x..x.` tresillo or `..x...x.` backbeat, plus syncopated,
  call/response and fill variants) is fitted with geometry for one mode and
  palette. Each phrase has an id, mode, difficulty 1-10, tags, an entry
  contract (`needs`: gravity, size, speed, ceiling, tempo slack), its exit
  gravity and four variants. Runner phrases are built from proven jump atoms
  with a numeric clearance check. Hop/Flip/Jet/Zig geometry is fitted around
  the envelope of every timing variant of the whole block: each press ±T and
  ±T/2, each Zig release ±T/2, and the secret line. Hazards go only where
  every variant stays clear, so geometry is fair by construction.
- **Assembly** works in 4-bar blocks. Each block has one mode, size, speed
  and ceiling, and starts and ends at rest on the floor, so blocks are
  independent.
  - Mode/size portals sit only on block lines (4/8-bar segments).
  - Speed changes at section starts (drops are faster).
  - Difficulty follows a curve over energy and progress.
  - Novelty: no phrase repeats within 16 bars unless as a marked A-A' or
    varied form.
  - Three shards sit on optional secret lines.
  - Checkpoints go at section starts.
  - Repair is local: the phrase at a failing beat is banned and only its
    block is refilled. The last resort is a rest block.
- **Fairness.** `scripts/gen-proof.ts` proves every phrase in every context it
  may be used in, with the full window check (±90 ms easy/normal, ±70 ms
  hard). The contexts are speed 0.9-1.4, both sizes, 118/136/156 BPM, 4
  variants, normal and hard tiers. At runtime each level gets one cue-bot
  pass and a secret-line pass, which cover the junctions.
  `tests/gen.test.ts` runs the 300-seed sweep and window checks.
- **API.**
  - `dailyLevel('YYYY-MM-DD')`: id `daily-<date>`, 60-75 s, normal tier,
    song by date. Modifiers cycle so a week never repeats one.
  - `remixLevel(levelId, seed)`.
  - `new EndlessStream(seed)`, `endlessSegment(seed, i, state)`,
    `migrateRun`, `audioChartFor`.
  - `generate(opts)`.
  - Results are `LevelEntry`-compatible (`build()` returns the level), plus
    `modifierLabel` and `info`.
- **Endless.** Chunks are 16 bars of the looping `endless-grid` song. Chunk
  i is a pure function of (seed, i, exit state of chunk i-1). Chunk 0 holds
  the shards. Later chunks ramp up the curve and the speed and rotate the
  modes. App integration, with no sim change:
  1. Resolve `endless-<seed>` to `stream = new EndlessStream(seed)` and use
     `stream.level`.
  2. Pass `audioChartFor(level)` to `audio.isPrepared/prepare/play` instead
     of `level.song`. That is the 32-bar chart, which the engine loops while
     song time keeps counting.
  3. Each frame before `run.advanceTo`: if
     `stream.ensure(run.state.beat)` returns true, set
     `level = stream.level` and `run = migrateRun(run, level)`, then hand the
     new level/run to the renderer and bot. This takes about 30 ms at 50
     chunks, once per 29 s.
  4. Practice checkpoints do not survive a migration (normal mode only).

  All four are implemented in `Game` (`growEndless()` runs before every sim
  step, including the steps an input or `seek` triggers).

## 15. Style scoring (`src/sim/run.ts`, `STYLE` in `constants.ts`)

Everything is deterministic sim state (`RunState.style`, snapshotted) and is
emitted as events; renderers celebrate, the sim decides.

- **CLOSE CALL** (`closeCall`): the true clearance between the player's hazard
  box and a hazard's real hitbox (spike core, saw circle, active pulse /
  beat block / crusher / bolt) is tracked per object (`RunState.near`). When
  the hazard is passed alive and the closest clearance was under
  `STYLE.closeCallTiles` (0.22 tiles), +50 x multiplier. Never faked: a perfect
  on-beat line almost never grazes (the cue bot gets 0 on every level), a
  hazard that kills you never counts, and each object counts once.
- **FLAWLESS** (`flawless`): a song section whose judged cues (at least 4)
  were all PERFECT/GREAT (no OK, MISS or OFF) pays 60 per cue. It fires on the
  section boundary (just before that `section` event, so banners merge as
  "DROP · FLAWLESS") and at the end of the level for the last section.
- **PERFECT streaks** (`streak`, `streakLost`): consecutive non-auto PERFECTs.
  Tiers ON BEAT (10), IN THE POCKET (25), LOCKED IN (50), PURE SIGNAL (100)
  pay 500/1500/4000/10000 on reaching them and 20/40/80/150 per further
  PERFECT (x2 in overdrive). Anything else ends the streak. Renderers show an
  orbiting aura (2 sparks per tier).
- **Beat flourish** (`flourish`, `Cue.style`): optional style cues authored with
  `L.at(b).flourish()` on safe straights or during long air time. A press judged
  against one does a trick (a full spin) instead of the mode action: no jump,
  flip, hop or ring, and no auto-jump while it is held. PERFECT 400 / GREAT 200 /
  OK 40 x multiplier. Skipping costs nothing (optional, never a MISS); a press
  outside the window is an ordinary OFF. Validator: presses only, not in jet or
  zig, at least one beat from any other press cue. The cue bot and the
  playtest bots press them.
- **End bonuses** (`finale`, then `complete`): FULL COMBO (no MISS, no OFF)
  +5000, ALL PERFECT (also no GREAT/OK) +10000 more. `RunResults.fullCombo`,
  `allPerfect` and `style` carry the summary.
- Ranks are unchanged (accuracy only). Optional cues count toward accuracy only
  when pressed, so flourishes can only help an S+ run's score, not its rank.

Renderers: the GL tier gives every style event GPU particles (close-call
sparks, golden flawless curtain, helix per streak tier, flourish star, end
fireworks) on the back layer except the small close-call snap; Canvas 2D draws
cheap equivalents (a few lines/rings) and the same banners. Banners use
`BANNER_PRI.style`.

**Ghost** (`ViewState.ghost`, app-built): both renderers draw it before the live
player as a faint neutral outline of the mode body (Canvas: dashed stroke,
alpha 0.34; GL: outline-only body, alpha 0.3), with no particles, glow or
trail, and fade it out over 0.4 s once `alive` is false.

## 16. Wave-2 mechanics and object kinds (`src/sim/level.ts`, `run.ts`, `dsl.ts`)

All of these are ordinary deterministic level objects (plain data, JSON
serialisable, additive to `LevelObject`); state that changes during a run
lives in `RunState` and is snapshotted. Everything is locked to the beat grid
and telegraphed at least one beat ahead.

| kind | fields | behaviour |
| --- | --- | --- |
| `beatblock` | `x, y, w, h, ab: 'A'\|'B', role: 'platform'\|'hazard', fromBeat, toBeat` | A is on during even beats (`floor(beat)` even), B on odd beats, inside `[fromBeat, toBeat)`. `beatBlockStateAt(o, beat)` gives `{on, warn}`; `warn` ramps 0..1 over the off beat before it turns on (renderers flash on 8ths). Platforms catch only while on (never bonk or crush; switching off under you drops you). Hazards kill only while on. Phase marks: one notch = A, two = B. |
| `teleport` | `x, y, toY, flip?` | Crossing its x moves the player to `toY` (vy 0), optionally flips gravity. The twin is mirrored (`ceil - size - toY`). Drawn as entry and exit ellipses joined by a dotted link with an arrow. Validator: `toY` inside the corridor, half-beat grid. |
| `rail` | `x, y, w` | A grind rail (top surface at `y`). Only a *holding* runner lands on it; a tap falls through. While grinding (`player.rail = id`) there is no auto-jump; releasing launches (`PHYS.rail.launch` 13.8 tiles/s, `rail` launch + `jump` events). Riding off the end drops without a jump. Authored with `rail(toBeat, {y})` + `grind(beats)` (= `hold(beats,'jump')`: press onto the rail, release on the beat to launch). |
| `crusher` | `x, w, top, bottom, periodBeats, phaseBeats, downBeats, warnBeats, fromBeat, toBeat` | Slams from `top` to `bottom` every `periodBeats` starting at `phaseBeats` (fall 1/8 beat), stays down `downBeats`, rises over half a beat; shakes and lights its landing zone for `warnBeats` (≥1) before. `crusherStateAt(o, beat)` -> `{y, lethal, warn}`. |
| `boss` | `name, x, fromBeat, toBeat, phases: [{beat, name}], strikes` | The boss controller: emits `boss` (phase index, -1 when gone) on its phase beats. Renderers draw the Conductor (`src/render/boss.ts`, `BossTracker`) in the top-right of the screen, behind the lane, with the finishing-blow pips under its coat. It is never itself a hitbox. |
| `bolt` | `x (= hit x), y, r, hitBeat, fireBeat, vel, boss` | A projectile: fired on `fireBeat` (the *call*, `bossFire` event), it flies left at `vel` tiles/s and reaches its lane position exactly on `hitBeat` (the *answer*). `boltPosAt(o, beat)` -> `{x, y, live}`. A reticle on the lane closes on the hit beat. `bolt({lead, y})` at the hit beat. |
| `ring` + `strike: true` | | A finishing-blow ring: using it (an ordinary ring cue) emits `bossHit {n, of, defeated}`. `strike(kind, {y})` adds the ring and its cue. |
| `pulse` + `src: 'boss'` | | A pulse beam drawn as fired by the boss (otherwise a normal pulse). |
| portal `{type: 'twin', on}` | | Twin mode: a second runner (`RunState.twin`) mirrored on the opposite surface of the corridor (gravity opposite, same inputs, its own jump buffer). Either body dying kills the run (`death.twin = true` when the twin died). Needs a corridor; on bar lines like mode portals. |

Deaths: `DeathCause` adds `beatblock`, `crusher`, `bolt`. Events: `teleport`,
`rail` (`on`/`launch`/`off`), `twin`, `boss`, `bossFire`, `bossHit` (see the
event table). The solver understands holds on rails (it prefers holding between
a paired press/release in any mode); `src/bots/plan.ts` treats a `jump` press
with a paired release as a hold edge, so all bots grind and launch.

Boss structure (the finale, Final Frequency beats 128-248): call-and-response
locked to the song. On the call beats the Conductor's baton snaps toward the
lane and fires (`bossFire`); the bolts land on the answer beats, where an
on-beat input dodges. A `bossCall` event one beat before each call phrase
plays the telegraph, the first bolt of each volley plays `bossAttack`.

- Phase 1 THE CONDUCTOR (runner, 1.0x): four call phrases in bars 32-33,
  36-37, 40-41 and 44-45, each two bars of bolts in a rhythm that gets longer
  and more syncopated; the answer (the next two bars) plays the same rhythm
  back over spikes, gaps and lit beat blocks.
- Phase 2 FORTISSIMO (JET, 1.15x, bars 48-58): every bar two bolts fire on
  beat 1 and the and of beat 2; the first lands under you (thrust on beat 3),
  the second over you (let go just after), through a fitted hazard lane.
- Phase 3 CODA (beats 240-247): eight on-beat `strike` rings, one per beat.
  Each hit freezes 2 frames (6 on the last), shakes (trauma +0.25, decaying
  1.3/s, so it never builds up), bursts particles and flashes within the
  3-strong-flashes-a-second limit.

`RunState.boss` (`{id, name, phase, phaseName, phases, hits, total, alive}`,
null outside the fight) is the HUD's source of truth, so seeks, practice
restores and replays show the right bar. While the boss bar is up, HUD
callouts move to the left column and mechanic hints are short, so nothing
covers the Conductor (top right). `scripts/boss-shots.mjs` screenshots the
fight per view and quality.

## 17. Level editor (`src/editor`)

Opened from the menu's EDITOR entry (`registerMenuEntry`, installed by
`src/editor/entry.ts`; the screen is lazy-loaded). The editor works on an
`EditorDoc` (`doc.ts`): `{v, name, author, songId, themeId, startMode,
difficulty, endBeat, objects: [{id, kind, beat, y, p}]}`. Positions are in beats
and tiles (beats are quantised to 1/960). `compileDoc` turns a document into an
ordinary sim `Level` through the level DSL, and `decompileLevel` turns any
campaign level back into a document, so campaign levels can be remixed.

- **Catalogue** (`catalogue.ts`, `kinds-wave2.ts`). Every placeable kind is one
  `KindDef`: label, palette group, colour, param schema (`ParamSpec`), icon and
  grid drawing, hit box, `compile(o, ctx)` and an optional `fromLevel` reader.
  Palette, inspector, codec and validation are all driven from it. Unknown kinds
  (from a newer build or a hand-edited file) are kept, drawn as "?" and skipped
  at compile time with a note.
- **Cues.** Hazards carry a "Jump tap" param that adds a press half a beat
  before them in runner and hop modes. The tap lane under the grid holds
  explicit taps: holds, optional and secret taps, flourishes. Rings carry their
  own cue. The cue action follows the active mode.
- **Checks** (`analysis.ts`, run in a module Worker by `client.ts`, with a
  main-thread fallback). The quick check runs on every edit, debounced. It
  compiles the doc, runs `validateLevel`, plays the cue bot and traces the
  ghost path at 8 samples a beat. Each issue is mapped back to object ids.
  PROVE IT runs the solver with a 150k-node cap and a 25 s time-box (the
  worker is restarted when that expires). It also measures the survival window
  of each cue (cues under the level's `minSurvivalWindowMs` are marked tight)
  and estimates 1 to 5 stars. The 3-shard rule is only a note for custom levels.
- **History** (`history.ts`): a snapshot command stack, at most 200 entries.
  Drags and param edits merge into one entry, and no-op edits are dropped.
- **Codec** (`codec.ts`): `ND` + version + flags, then a string table and
  delta-coded varints. Numbers are signed varints ×960. The payload is
  deflate-raw (CompressionStream) and base64url. Decoding caps every input:
  200k-character codes, a 512 kB inflated payload, 8-byte varints, 3000
  objects and 16 params per object. Values are clamped to the schema and text
  is sanitised; nothing is ever evaluated. Links are `#lvl=<code>` and warn
  above 8 kB. Files are JSON (`{kind: 'neon-dash-level', v, doc}`).
- **Verified badge.** The link's verified flag is only a claim. The preview
  card (`share.ts`) re-proves the level on the opening device, and the library
  stores proof only as the level id the proof was made for.
- **Playing.** `registerCustomLevel(level)` (`src/app/levels.ts`, id
  `custom-<hash>`) makes the compiled level startable through `Game.start` /
  `Game.startAt(id, beat)`, like daily and endless levels. TEST starts practice
  from a checkpoint at the playhead. Shift+T or "Play full run" is a normal run
  that ends on the results screen. Custom runs never record progress, XP,
  missions or ghosts. After `toMenu()`, the editor's `menuHooks` entry reopens
  it at the death beat. A chosen theme is mapped with `THEMES[level.id]`.
- **Library** (`library.ts`): localStorage through `storage.ts`. It holds an
  index plus one key per document (80 levels at most) and per-device prefs.
