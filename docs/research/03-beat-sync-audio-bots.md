# Neon Dash - Research 03: Beat sync, Web Audio, latency, judgement, bots

Status: research brief. [S#] = source list at end. **(knowledge)** = general engineering knowledge, not checked against a source here; verify before shipping. web.dev was unreachable from this session (DNS blocked), so the scheduler points come from search snippets and the IRCAM tutorial, not the full article.

---

## 0. Architecture rules

1. **Audio clock is the only master clock.** Song position, obstacle arrival and judgement use `AudioContext.currentTime` (or `getOutputTimestamp`). `performance.now()` and rAF are for drawing and input stamping only.
2. **Events are integer step indices** (1/16 notes or 1/120 s sim steps), never float time accumulated by addition (`t += step` drifts over 90 s). `t = i * 60 / bpm / 4 + chartOffsetSec`.
3. **Pre-render the song** to one stereo `AudioBuffer` with `OfflineAudioContext`, play with one `AudioBufferSourceNode`. Sample-exact start, and seek/retry is one `start(when, offset)`. [S1][S5]
4. **Fixed-step sim** on song time: `DT = 1/120 s`, step index `n`. Inputs convert to step indices, so runs are deterministic and bots can replay them.
5. Calibrated audio and visual offsets are applied in one function (`heardSongTime()`).

---

## 1. Audio-clock game time

### 1.1 Lookahead scheduler (only for live synthesis)

JS timers jitter by >10 ms, so a timer should only wake a scheduler that queues events on the audio clock ahead of time. [S1] An IRCAM tutorial uses a 0.15 s lookahead and 0.1 s period, and states the period must be shorter than the lookahead. [S2]

```ts
const LOOKAHEAD = 0.12;      // s queued ahead on the audio clock
const TICK_MS = 25;          // timer period, must be < LOOKAHEAD
let nextIdx = 0;             // integer step index
const stepTime = (i: number) => i * (60 / bpm / 4);   // no accumulation drift

setInterval(() => {
  const horizon = ctx.currentTime + LOOKAHEAD;
  while (stepTime(nextIdx) < horizon) {
    scheduleStep(nextIdx, stepTime(nextIdx));  // start(t) / *AtTime(v, t)
    nextIdx++;
  }
}, TICK_MS);
```

### 1.2 Pre-rendered playback and song-time mapping

```ts
let startCtxTime = 0, startOffset = 0;   // ctx time that corresponds to startOffset

function playFrom(offsetSec: number): void {
  stopSource();
  const when = ctx.currentTime + 0.03;   // small safety margin
  src = ctx.createBufferSource();
  src.buffer = song; src.connect(masterIn);
  src.start(when, offsetSec);
  startCtxTime = when;                   // the scheduled start, not "now"
  startOffset = offsetSec;
}
const songTimeNow = () => ctx.currentTime - startCtxTime + startOffset;
```

### 1.3 Output latency and the heard clock

- `ctx.baseLatency`: processing delay after the graph (about 0 for `interactive`, about 0.15 s for `playback` hint). [S3]
- `ctx.outputLatency`: buffer handoff to first device sample; varies by platform and hardware, including Bluetooth. [S3][S4]
- `ctx.getOutputTimestamp()` returns `{contextTime, performanceTime}`: the sample now at the device on the `currentTime` clock, and when (on `performance.now`) it was rendered. [S5]

```ts
function heardSongTime(): number {
  const ts = ctx.getOutputTimestamp?.();
  if (ts && ts.performanceTime > 0) {                    // valid only after first block
    const elapsed = (performance.now() - ts.performanceTime) / 1000;
    return ts.contextTime + elapsed - startCtxTime + startOffset + audioOffsetSec;
  }
  // Fallback: do NOT subtract outputLatency if you used getOutputTimestamp.
  return songTimeNow() - (ctx.outputLatency ?? 0) - (ctx.baseLatency ?? 0) + audioOffsetSec;
}
```

Caveats: an Apple forum report says `contextTime` on iOS 15.1 was far below `currentTime`; test it. [S6] Treat `performanceTime === 0` as "not running yet".

### 1.4 Fixed-step sim driven by the audio clock

```ts
const DT = 1 / 120;
let simStep = 0;
function frame(): void {                          // requestAnimationFrame
  const target = Math.floor(heardSongTime() / DT);
  if (Math.abs(target - simStep) > 6) {          // >50 ms: seek or lost frames
    simStep = target; onResync();                // clear pending judgements, log
  }
  while (simStep < target) { step(simStep); simStep++; }
  render(simStep, heardSongTime() / DT - simStep);   // alpha for interpolation
  requestAnimationFrame(frame);
}
```

- Obstacles: `x = (noteSec - heardSongTime()) * speedPxPerSec`. Visuals and beats cannot drift apart.
- Hard resync above ~50 ms; no soft correction needed because the audio clock is authoritative.

### 1.5 Pause, resume, hidden tab, retry

- **Pause**: `pausedAt = songTimeNow(); src.stop()`; freeze sim. Avoid `ctx.suspend()` for pause; iOS suspend/resume is unreliable [S7].
- **Resume**: 3-2-1 countdown, then `playFrom(pausedAt)`.
- **Hidden tab**: `visibilitychange` -> pause. Audio keeps running in background, so without pausing the song advances while the sim does not. Never auto-resume.
- **Retry/checkpoint**: `playFrom(checkpointSec)`, `simStep = floor(checkpointSec/DT)`, clear judgements. Same call as seek.
- `statechange` to non-`running`: show "tap to continue", call `resume()` inside the next gesture.

### 1.6 iOS Safari unlock

- Create/`resume()` the context inside a user gesture. Use `pointerdown` and also `touchend`; some iOS versions ignore `touchstart` [S7][S9].
- `start()` from `onload` does not play [S9]. A start button that creates the context and plays a silent sound is the common fix [S9].
- Known bugs: `resume()` hang on Safari 18.5 macOS [S8]; audio stops after focus loss on iOS 17.5 [S7]. Test the oldest supported iOS.

---

## 2. Latency

### 2.1 Typical values

| Path | Typical | Source |
|---|---|---|
| Wired (desktop/phone) | ~0.2-5 ms electronic; outputLatency 10-40 ms **(knowledge)** | [S10] |
| Bluetooth SBC | ~240-310 ms (model dependent, e.g. 241 ms XM5) | [S10][S11] |
| Bluetooth AAC | ~370 ms (avg, 4 Android flagships) | [S11] |
| Bluetooth aptX LL | ~40 ms spec figure | [S11] |
| Android Bluetooth | 100 ms+ plus transfer; one phone averaged 484 ms | [S12][S13] |
| iOS AirPods | newer generations far better; no clean public ms figure found | [S14] |
| Simple visual RT | ~190-230 ms young adult; 231 ms raw, 213 ms hardware-corrected | [S15][S16] |

Bluetooth is the dominant cause of "always late". Heuristic: `outputLatency > 0.15` -> show a warning and suggest wired **(knowledge)**.

### 2.2 Calibration

1. Tap test: click at 120 BPM for 16 beats; discard first 4; `dt = tap - click`; take the **median** of dt.
2. `audioOffsetSec = -median(dt)`, clamped to +/-250 ms. Applied in `heardSongTime()`.
3. Visual offset is separate: moves drawn notes, fixes "I see it late" vs "I hear it late".
4. UI: audio offset, visual offset, judgement preset (Strict / Normal / Forgiving), and a delta histogram from calibration.

Defaults **(knowledge)**: audio 0 ms until calibrated; visual 0 ms; judgement Normal; prompt to calibrate once if Bluetooth heuristic fires.

### 2.3 Input timestamps

- Use `pointerdown` (one model for mouse, pen, touch). Set `touch-action: none` on the play surface. Do not also listen to `touchstart` for taps; it double-fires. Use `touchend` only for unlock. [S17]
- In the handler, read `performance.now()` and map to song time: `songAt(p) = heardSongTime() - (performance.now() - p)/1000`. `event.timeStamp` is a `DOMHighResTimeStamp`, but do not assume it shares a clock with your mapping across browsers. [S17][S18]
- Event Timing API covers only some event types, is for diagnostics, and is not a timing source for games. [S17]
- `keydown`: ignore `e.repeat === true`; use `e.code`, not `e.key`.
- Input budget: under 8 ms stamp latency on desktop, under 15 ms on mid phones. Preallocate judgement arrays; no per-frame allocation.

---

## 3. Judgement windows

Windows are not standardised. References: osu!mania PERFECT 16 ms [S19]; fluXis Flawless 19 / Perfect 49 / Great 82 ms at mid difficulty [S20]; Griff-style 45 / 90 ms [S22]; tutorial 20 / 50 / 100 ms [S21].

**Proposed (knowledge, tune by playtest):**

| Grade | abs(delta) after calibration | Notes |
|---|---|---|
| PERFECT | <= 35 ms | ~2 frames at 60 Hz; bonus target |
| GREAT | <= 70 ms | normal reward |
| GOOD | <= 110 ms | survives, reduced score |
| MISS | > 110 ms or no tap at hit point | fail for hazards |
| Forgiving preset | 55 / 100 / 150 ms | accessibility |

Fairness on the web:
- Phone input and frame jitter is roughly 17-50 ms, so PERFECT under 25 ms punishes phones. 35 ms is a reasonable floor with calibration.
- Windows are **time-based, not speed-based**, so raising speed does not shrink them. Difficulty comes from chart design.
- Show `delta` in ms on a debug overlay for every judgement; it is the fastest sync-bug finder.
- Judge against the **note time**. Define in the spec whether one tap per jump is allowed, and whether early taps are ignored or counted as miss.

---

## 4. Procedural electronic music

Recipes are **(knowledge)**, not source-verified. Pre-render with `OfflineAudioContext` (4.8).

```ts
function noiseBuffer(ctx: BaseAudioContext, sec = 1): AudioBuffer {
  const b = ctx.createBuffer(1, ctx.sampleRate * sec, ctx.sampleRate);
  const d = b.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  return b;
}
```

### 4.1 Kick

```ts
function kick(ctx: BaseAudioContext, out: AudioNode, t: number, vel = 1): void {
  const o = ctx.createOscillator(), g = ctx.createGain();
  o.frequency.setValueAtTime(160, t);
  o.frequency.exponentialRampToValueAtTime(42, t + 0.12);   // pitch drop = punch
  g.gain.setValueAtTime(vel, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + 0.42);
  o.connect(g).connect(out); o.start(t); o.stop(t + 0.45);
}
// Click: 5 ms highpassed noise at t, gain 0.3.
```

### 4.2 Clap / snare

```ts
function clap(ctx: BaseAudioContext, out: AudioNode, t: number, vel = 0.8): void {
  const src = ctx.createBufferSource(); src.buffer = noiseBuffer(ctx, 0.3);
  const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 1400; bp.Q.value = 0.9;
  const g = ctx.createGain();
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(vel, t + 0.002);
  g.gain.exponentialRampToValueAtTime(0.001, t + 0.18);
  src.connect(bp).connect(g).connect(out); src.start(t); src.stop(t + 0.2);
}
// Snare: add 180 Hz triangle body, 0.08 s decay.
```

### 4.3 Hats

Noise -> highpass 7500 Hz -> gain `0.25` decaying to 0.001 over 0.04 s (closed) or 0.25 s (open).

### 4.4 Sidechain-pumped saw bass

```ts
function duckBass(duck: GainNode, t: number, beatSec: number): void {
  duck.gain.cancelScheduledValues(t);
  duck.gain.setValueAtTime(0.15, t);                         // dip on kick
  duck.gain.linearRampToValueAtTime(1.0, t + beatSec * 0.85);
}
```
Bass: sawtooth -> lowpass (500-900 Hz, Q 3) -> `duck` gain -> bus. One note per 8th.

### 4.5 Supersaw lead

Seven sawtooths at detune `[-22,-11,-4,0,4,11,22] * 1.6` cents, summed into one gain (0.12 each), then the output. Use one `start(t)` per voice.

### 4.6 Arp and 303 acid line

- Arp: 16th-note triplets over chord tones, one-octave ping-pong.
- 303: sawtooth -> lowpass, Q 10-14. Per note: `frequency` ramps from base to base*6 at t+0.04 then decays to base by 0.12 s. Accent = higher peak and gain. Slide = `linearRampToValueAtTime` on pitch over 0.05 s with no gap.

### 4.7 Risers, impacts, reverb, master

- Riser: white noise -> bandpass sweeping 300 Hz -> 8 kHz exponentially over 2 bars, gain 0 -> 0.6. Drop impact: kick + 50 ms noise + sub sine pitch sweep.
- Reverb: one shared `ConvolverNode` with a 1.2-2.5 s stereo noise IR, decay `(1-i/N)^3`, wet 0.2-0.3. Cheaper alternative: feedback `DelayNode` (0.23 s, feedback 0.35, lowpass in loop).
- Master: `DynamicsCompressorNode` threshold -12 dB, ratio 4, attack 0.003, release 0.25; then limiter (threshold -1, ratio 20). Master gain under 0.8.

### 4.8 Pre-render, cost, structure

```ts
async function renderSong(seconds: number): Promise<AudioBuffer> {
  const off = new OfflineAudioContext(2, Math.ceil(seconds * 44100), 44100);
  scheduleWholeSong(off, chart);    // same beat chart the level reads
  return off.startRendering();
}
```

- 90 s stereo at 44.1 kHz float32 = 90 * 44100 * 2 * 4 = **31.8 MB**. Render on title screen with a progress bar; cache the `AudioBuffer` in memory only.
- Stems rendered separately allow muting for breaks without re-rendering.
- Live play: keep under ~32 concurrent oscillator/noise sources; share one noise buffer and one convolver.
- Scales: A minor; A Dorian (synthwave); A Phrygian (dark techno, hardstyle-lite).
- Progressions **(knowledge)**: Am-F-C-G (synthwave); Dm-Bb-F-C (warm); Am-G-F-E (drive); Em-C-G-D (lift).
- Tempo and length: 128 BPM x 32 bars = 60 s (intro 4 / build 4 / drop 8 / break 4 / drop2 8 / outro 4). 140 BPM x 48 bars = 82 s. DnB-lite (170+) is outside the 120-160 spec.
- Drops land on bar starts; obstacles sit on chart beats. Song renderer and spawner read the same list.

---

## 5. Playtest bots

### 5.1 Human timing

- **Reactive** (unpredictable obstacle): RT ex-Gaussian, median ~220 ms, long right tail. Age shifts RT about 0.55 ms/year [S15].
- **Anticipatory** (rhythmic tap onto predictable beat): mean asynchrony is negative (taps precede the beat); SD is the stability index. Lower skill means larger SD, and less negative mean tends to go with lower SD [S23][S24].
- The brief's tier numbers (skilled SD 20-40 ms, casual 50-80 ms) fit the review evidence, but I found no single paper with those exact tiers. **Hypotheses; calibrate with your own playtests.**

### 5.2 Tiers (starting values, knowledge)

```ts
// asynchrony ~ Normal(mu, sigma) ms; lapse = missed input chance per note; rtMs = reactive median
const TIERS = {
  expert:  { mu: -12, sigma: 12, lapse: 0.005, rtMs: 205 },
  skilled: { mu: -20, sigma: 24, lapse: 0.02,  rtMs: 220 },
  casual:  { mu: -30, sigma: 50, lapse: 0.06,  rtMs: 245 },
  novice:  { mu: -35, sigma: 75, lapse: 0.15,  rtMs: 280 },
} as const;
```
Seeded PRNG (mulberry32) plus Box-Muller, so runs replay exactly.

### 5.3 Learning across attempts

```ts
const L = Math.min(1 - Math.pow(0.7, k), 0.8);   // k = prior failures at this obstacle
sigmaEff = sigma * (1 - 0.5 * L);
lapseEff = lapse * (1 - 0.8 * L);
muEff    = mu * (1 + 0.3 * L);                   // anticipates earlier when memorised
```
**(knowledge)** Tune so a casual bot's fail rate at a spot roughly halves after 3-5 failures.

### 5.4 Running bots

- Bot emits tap step indices; run `step(n)` headless (no audio, no rendering), which is fast.
- Per run record: attempts to clear (including checkpoint retries), death step, death obstacle id.
- N = 1000 runs per tier for attempts-to-clear. Carry learning state across attempts for a session-level metric.
- **Death heatmap**: deaths per obstacle / attempts that reached it, per tier. Survival curve per obstacle is the metric.
- **Spike flag**: skilled pass rate < 50% while expert > 95% and skilled neighbours (+/-2 obstacles) > 80%. Add telegraphing or reduce density there.
- Validate: compare bot death-heatmap shape and attempts-to-clear to 5-10 real playtests per tier before using bots for tuning.

---

## 6. Open items

- Verify `getOutputTimestamp` / `outputLatency` on real iOS, Android and Bluetooth before locking defaults.
- Re-fetch web.dev "A tale of two clocks" once the host is allowed, to confirm exact code.
- Decide one-tap-per-jump vs hold. It changes section 3.
- Spec says 120-160 BPM; DnB-lite falls outside.

---

## Sources

- [S1] web.dev, "A tale of two clocks" (C. Wilson), https://web.dev/articles/audio-scheduling (snippet only)
- [S2] IRCAM, Web Audio timing and scheduling, https://ircam-ismm.github.io/webaudio-tutorials/scheduling/timing-and-scheduling.html
- [S3] MDN, AudioContext outputLatency, https://developer.mozilla.org/docs/Web/API/AudioContext/outputLatency ; baseLatency, https://developer.mozilla.org/en-US/docs/Web/API/AudioContext/baseLatency
- [S4] web.dev, Synchronize audio and video playback, https://web.dev/articles/audio-output-latency
- [S5] MDN, AudioContext getOutputTimestamp, https://developer.mozilla.org/en-US/docs/Web/API/AudioContext/getOutputTimestamp
- [S6] Apple Developer Forums, getOutputTimestamp, https://developer.apple.com/forums/thread/696356
- [S7] WebKit bugs 263627, https://bugs.webkit.org/show_bug.cgi?id=263627 ; 240646, https://bugs.webkit.org/show_bug.cgi?id=240646
- [S8] WebKit bug 291892, https://bugs.webkit.org/show_bug.cgi?id=291892
- [S9] Apple Developer Forums, Web Audio after user interaction, https://developer.apple.com/forums/thread/23499
- [S10] RTINGS, latency research, https://www.rtings.com/headphones/learn/research/latency ; changelog 1.6, https://rtings.com/headphones/tests/changelogs/1-6
- [S11] keyboardTester.click, Bluetooth latency, https://dev.to/keyboard-testerclick/your-bluetooth-headphones-are-300-ms-late-measure-it-in-one-browser-tab-2idp
- [S12] SoundGuys, Android Bluetooth latency, https://soundguys.com/android-bluetooth-latency-22732
- [S13] Android Authority, phone Bluetooth latency, https://androidauthority.com/smartphone-bluetooth-latency-973198/
- [S14] PhoneArena, AirPods latency, https://www.phonearena.com/news/AirPods-Pro-reduced-latency_id121271
- [S15] Woods et al. 2015, simple RT, https://www.frontiersin.org/journals/human-neuroscience/articles/10.3389/fnhum.2015.00131/full
- [S16] Simple RT review, PMC, https://pmc.ncbi.nlm.nih.gov/articles/PMC4374455
- [S17] W3C Event Timing API, https://www.w3.org/TR/event-timing/ ; MDN PerformanceEventTiming, https://developer.mozilla.org/en-US/docs/Web/API/PerformanceEventTiming
- [S18] Chrome, high-resolution timestamps, https://developer.chrome.com/blog/high-res-timestamps?hl=ru
- [S19] osu! wiki, osu!mania judgement, https://old.ppy.sh/wiki/Gameplay/Judgement/osu%21mania
- [S20] fluXis scoring, https://mintlify.wiki/InventiveRhythm/fluXis/gameplay/scoring
- [S21] DEV, fair judgement windows in JavaScript, https://dev.to/skywalker_2de7de5f97df567/building-fair-rhythm-game-judgement-windows-in-javascript-1og9
- [S22] Griff-style rhythm-game guide, https://seanking11.github.io/gamebootcamp/modules/32-rhythm-game
- [S23] Tapping variability review, Psychonomic Bulletin & Review, https://link.springer.com/article/10.3758/s13423-012-0371-2
- [S24] Negative mean asynchrony and SD, PMC, https://pmc.ncbi.nlm.nih.gov/articles/PMC6882783

Note: [S19]-[S22] are search-result pages, not primary sources; verify before quoting externally.
