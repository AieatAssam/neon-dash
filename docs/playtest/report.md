# Playtest report

Generated 2026-12-03 by `npx tsx scripts/playtest.ts --level all --tier all --players 60 --attempts 250 --jobs 4 --md docs/playtest/report.md` (engine full sim, players 60, attempts 250, seed 1). Do not edit by hand: rerun the command after a level or model change.

**These tiers are model hypotheses, not measured humans.** Novice, casual, skilled and expert are parameter sets of a model (section "Model" below). They are not data from real players. Use them to rank cues and find outliers. Calibrate them against 5 to 10 real playtests per tier before trusting any absolute number.

## Model

| tier | press mean (ms) | press SD (ms) | lapse per cue | reactive RT median (ms) | rage-quit streak |
| --- | ---: | ---: | ---: | ---: | ---: |
| novice | -35 | 75 | 4.0% | 280 | 8 |
| casual | -30 | 50 | 2.0% | 245 | 12 |
| skilled | -20 | 24 | 0.7% | 220 | 25 |
| expert | -12 | 12 | 0.2% | 205 | 60 |

Every attempt is played in the full deterministic sim (`src/bots/session.ts`, `evaluateHuman`). The player knows the ideal input plan (the metronome bot's edges, secret cues skipped) and executes it with:

- **Timing**: anticipatory error Normal(mean, SD) per edge with AR(1) drift (rho 0.6), so errors come in runs. SD rises up to 1.5x when the gap to the previous edge is under 250 ms (tempo), and the first 3 press cues after a mode, speed or gravity portal get 1.5x, 1.25x, 1.1x (surprise).
- **Lapses**: per cue, half a missed input and half a late reaction drawn from the tier's ex-Gaussian RT (gaussian SD 25 ms, tail 45 ms). The lapse rates are roughly a third of the research starting values, because every obstacle here is visible about 1.5 s ahead.
- **First sight** (no earlier attempt reached the cue): 1.5x SD, 1.5x lapses and no learned early bias. A syncopated cue (off the eighth-note grid) is timed by eye: error = RT - 220 ms visibility lead. A cue on the grid is timed by eye 50% of the time and otherwise anticipated from the pulse (error centred on the beat).
- **Syncopation**: off-grid cues keep 1.15x SD after learning.
- **Fatigue**: in an unbroken chain of judged edges (no rest of 2+ beats), SD grows up to 1.25x and lapses up to 2x, ramping from the 16th to the 64th edge of the chain.
- **Learning**: L = min(1 - 0.7^k, 0.8) with k = prior failures at the cue + 0.2 x prior passes. SD shrinks by 0.5 L, lapses by 0.8 L, and the press mean moves 0.3 L earlier.
- **Hold modes**: releases have 1.3x SD and occasional over-holds (4%) and under-holds (3%). In jet and zig the player steers by eye (`src/bots/control.ts`): 200 ms before each press or release it compares its height with the ideal path (shifted to its own timing phase), with 0.12 tiles of perception noise and a 0.15-tile dead band, and re-times that edge to remove 65% of the error (at most 150 ms). Hop is not steered: each hop resets the vertical speed, so with evenly spaced hops the height error telescopes instead of summing, and each hop group lands on a slab.
- Two presses are never closer than 60 ms. Up to the attempt cap, a player retries until the first clear or a rage quit (K deaths in a row at one spot without progress).

What the numbers are, and are not:

- Rage quit never fired in this run (quit share 0% everywhere): a streak of K deaths at one spot without progress is uncommon once learning applies.
- Closed-loop steering: in jet and zig, 21% to 78% of the steered edges were re-timed by eye (per level and tier).

## Method and limits

- The four tiers are **model hypotheses, not measured humans**. Their constants come from research 03 (timing, RT, learning) with our own changes (lower lapse rates, steering by eye). No real playtest has been compared yet. Treat the medians as a ranking of levels and cues, and calibrate against 5 to 10 real players per tier before trusting an absolute number.
- Fairness comes first. Every required cue survives at least the documented timing window (+-110 ms on difficulty 1, +-90 ms on 2-3, +-70 ms on 4-5, `npm run verify-levels`). With windows that wide, pure timing noise rarely kills a skilled or expert player who has learned a level. What kills them is lapses, first sight, tempo and surprise inflation of the SD, fatigue in long chains, hold-length precision in tight jet and zig lanes, and length. The harder levels reach their skilled targets through those levers, not through narrow windows; hold releases are checked on their own too (tests/levels.test.ts).
- The skilled medians on the hard levels lean on the first-sight model. The share of on-grid first-sight cues timed by eye (50%) is a guess; the ablations with 0% and 100% bracket it, and on the hard levels that bracket spans roughly a factor of two to three.
- Attempts are independent full runs from the start (no practice mode, no checkpoints). Practice would lower every median.
- Learning is per cue and never forgets between attempts. Fatigue is modelled only within a run (long unbroken chains); fatigue over a session, warm-up and tilt are not.
- First sight, syncopation and fatigue terms are qualitative effects from the timing literature with guessed sizes; the ablations show how much each term moves the medians.
- Steering by eye covers jet and zig only, with one fixed gain and delay for all tiers.

## Targets

| class | target (median attempts to first clear) |
| --- | --- |
| EASY | casual median <= 8; novice median <= 25 |
| NORMAL | casual median 10..40 |
| HARD | casual median 30..90; skilled median 5..20 |
| HARDER | skilled median 15..60 |
| INSANE | skilled median 40..150; expert median <= 40 |

Agreed per-level targets (these decide the verdicts):

| level | target |
| --- | --- |
| first-spark | casual median <= 8; novice median <= 25 |
| chrome-heartbeat | casual median 10..40 |
| voltage-alley | casual median 30..90; skilled median 5..20 |
| glass-circuit | skilled median 8..30 |
| acid-rain | skilled median 15..60 |
| twin-signal | skilled median 20..70 |
| overclock | skilled median 40..150; expert median <= 40 |
| final-frequency | skilled median 60..200; expert median <= 60 |
| afterhours | casual median <= 15 |

Also checked: no single cue causes more than 15% of a tier's deaths (unless it is the intended climax), no stretch of more than 8 beats without a cue outside intros and breaks, and on EASY and NORMAL levels fewer than 20% of deaths fall in the first 15% of the level.

Difficulty class: the registry `difficultyLabel` when it names a class; else the registry `difficulty` stars (1 EASY to 5 INSANE); else the order in `LEVELS`.

## Summary

| level | class | tier | clear% | quit% | median attempts (p25-p75) | S+ / S on clear | early deaths | top cue share | verdict |
| --- | --- | --- | ---: | ---: | --- | --- | ---: | ---: | --- |
| first-spark | EASY | novice | 100.0 | 0.0 | 21 (16-27) | 0% / 0% | 18% | 5% (b82) | PASS |
| first-spark | EASY | casual | 100.0 | 0.0 | 5 (3-7) | 0% / 0% | 15% | 5% (b92) | PASS |
| first-spark | EASY | skilled | 100.0 | 0.0 | 2 (1-3) | 0% / 3% | 15% | 8% (b92) | no target |
| first-spark | EASY | expert | 100.0 | 0.0 | 1 (1-2) | 0% / 28% | 6% | 11% (b30) | no target |
| chrome-heartbeat | NORMAL | novice | 6.7 | 0.0 | >250 (251-251) | 0% / 0% | 26% | 8% (b56) | no target |
| chrome-heartbeat | NORMAL | casual | 100.0 | 0.0 | 34 (27-42) | 0% / 0% | 16% | 6% (b56) | PASS |
| chrome-heartbeat | NORMAL | skilled | 100.0 | 0.0 | 4 (3-6) | 0% / 27% | 12% | 5% (b62) | no target |
| chrome-heartbeat | NORMAL | expert | 100.0 | 0.0 | 2 (2-3) | 23% / 72% | 11% | 6% (b121) | no target |
| voltage-alley | HARD | novice | 1.7 | 0.0 | >250 (251-251) | 0% / 0% | 20% | 7% (b65) | no target |
| voltage-alley | HARD | casual | 100.0 | 0.0 | 48 (41-55) | 0% / 0% | 9% | 4% (b65) | PASS |
| voltage-alley | HARD | skilled | 100.0 | 0.0 | 7 (5-9) | 0% / 32% | 7% | 6% (b121) | PASS |
| voltage-alley | HARD | expert | 100.0 | 0.0 | 2 (2-3) | 12% / 77% | 4% | 7% (b121) | no target |
| glass-circuit | HARD | novice | 0.0 | 0.0 | >250 (251-251) | - | 34% | 10% (b12) | no target |
| glass-circuit | HARD | casual | 100.0 | 0.0 | 78 (65-88) | 0% / 0% | 12% | 4% (b66) | no target |
| glass-circuit | HARD | skilled | 100.0 | 0.0 | 9 (7-13) | 0% / 68% | 9% | 2% (b66) | PASS |
| glass-circuit | HARD | expert | 100.0 | 0.0 | 4 (2-5) | 27% / 68% | 4% | 4% (b158.5) | no target |
| acid-rain | HARDER | novice | 0.0 | 0.0 | >250 (251-251) | - | 46% | 12% (b14) | no target |
| acid-rain | HARDER | casual | 1.7 | 0.0 | >250 (251-251) | 0% / 0% | 16% | 7% (b41) | no target |
| acid-rain | HARDER | skilled | 100.0 | 0.0 | 21 (14-26) | 0% / 22% | 8% | 4% (b64) | PASS |
| acid-rain | HARDER | expert | 100.0 | 0.0 | 7 (5-13) | 12% / 85% | 5% | 6% (b58.5) | no target |
| twin-signal | HARDER | novice | 0.0 | 0.0 | >250 (251-251) | - | 29% | 12% (b12) | no target |
| twin-signal | HARDER | casual | 0.0 | 0.0 | >250 (251-251) | - | 10% | 10% (b82.25) | no target |
| twin-signal | HARDER | skilled | 100.0 | 0.0 | 26 (22-32) | 0% / 93% | 5% | 3% (b146.25) | PASS |
| twin-signal | HARDER | expert | 100.0 | 0.0 | 8 (6-11) | 58% / 42% | 4% | 3% (b71.5) | no target |
| overclock | INSANE | novice | 0.0 | 0.0 | >250 (251-251) | - | 88% | 12% (b22) | no target |
| overclock | INSANE | casual | 0.0 | 0.0 | >250 (251-251) | - | 52% | 12% (b33) | no target |
| overclock | INSANE | skilled | 100.0 | 0.0 | 43 (34-58) | 0% / 72% | 13% | 4% (b64) | PASS |
| overclock | INSANE | expert | 100.0 | 0.0 | 12 (9-19) | 35% / 65% | 8% | 4% (b64) | PASS |
| final-frequency | INSANE | novice | 0.0 | 0.0 | >250 (251-251) | - | 96% | 17% (b11.5) | no target |
| final-frequency | INSANE | casual | 0.0 | 0.0 | >250 (251-251) | - | 71% | 8% (b15) | no target |
| final-frequency | INSANE | skilled | 100.0 | 0.0 | 94 (63-147) | 0% / 77% | 9% | 9% (b194) | PASS |
| final-frequency | INSANE | expert | 100.0 | 0.0 | 15 (12-18) | 50% / 50% | 10% | 4% (b72.5) | PASS |
| afterhours | NORMAL | novice | 100.0 | 0.0 | 39 (33-49) | 0% / 0% | 19% | 4% (b82) | no target |
| afterhours | NORMAL | casual | 100.0 | 0.0 | 10 (7-11) | 0% / 0% | 14% | 4% (b38) | PASS |
| afterhours | NORMAL | skilled | 100.0 | 0.0 | 2 (1-4) | 0% / 23% | 12% | 6% (b190) | no target |
| afterhours | NORMAL | expert | 100.0 | 0.0 | 1 (1-2) | 10% / 67% | 7% | 7% (b52) | no target |

## FIRST SPARK (`first-spark`, EASY)

79.3 s at 118 bpm, 63 press cues (69 judged edges, 13 of them optional style cues), 88 objects.

Deaths in the first 15% of the level: novice 18% (ok), casual 15% (ok), skilled 15% (ok), expert 6% (ok).

### Per tier


| tier | clear% | quit% | never% | attempts p25 / median / p75 | deaths | judge perfect / great / ok / miss / off (%) | median max combo (p90) | ranks S+ / S / A / B / C |
| --- | ---: | ---: | ---: | --- | ---: | --- | --- | --- |
| novice | 100.0 | 0.0 | 0.0 | 16 / 21 / 27 | 1236 | 34.3 / 28.8 / 25.8 / 11.1 / 8.4 | 10 (22) | 0 / 0 / 0 / 26 / 34 |
| casual | 100.0 | 0.0 | 0.0 | 3 / 5 / 7 | 250 | 38.7 / 30.4 / 22.5 / 8.4 / 5.8 | 14 (33) | 0 / 0 / 0 / 50 / 10 |
| skilled | 100.0 | 0.0 | 0.0 | 1 / 2 / 3 | 60 | 56.8 / 27.5 / 10.7 / 5.0 / 1.7 | 29 (53) | 0 / 2 / 33 / 25 / 0 |
| expert | 100.0 | 0.0 | 0.0 | 1 / 1 / 2 | 18 | 71.7 / 17.5 / 7.6 / 3.1 / 1.0 | 47 (61) | 0 / 17 / 41 / 2 / 0 |

Progress over attempts (mean share of the level reached, cleared, still playing):

| attempt | novice progress / cleared / active | casual progress / cleared / active | skilled progress / cleared / active | expert progress / cleared / active |
| ---: | --- | --- | --- | --- |
| 1 | 14% / 0% / 100% | 30% / 8% / 100% | 65% / 43% / 100% | 86% / 72% / 100% |
| 2 | 21% / 0% / 100% | 53% / 18% / 92% | 87% / 72% / 57% | 99% / 98% / 28% |
| 3 | 26% / 0% / 100% | 65% / 28% / 82% | 96% / 90% / 28% | 100% / 100% / 2% |
| 5 | 37% / 0% / 100% | 85% / 60% / 58% | 100% / 100% / 5% | 100% / 100% / 0% |
| 10 | 60% / 3% / 98% | 99% / 97% / 8% | 100% / 100% / 0% | 100% / 100% / 0% |
| 20 | 89% / 48% / 55% | 100% / 100% / 0% | 100% / 100% / 0% | 100% / 100% / 0% |
| 40 | 100% / 100% / 0% | 100% / 100% / 0% | 100% / 100% / 0% | 100% / 100% / 0% |
| 80 | 100% / 100% / 0% | 100% / 100% / 0% | 100% / 100% / 0% | 100% / 100% / 0% |
| 120 | 100% / 100% / 0% | 100% / 100% / 0% | 100% / 100% / 0% | 100% / 100% / 0% |
| 200 | 100% / 100% / 0% | 100% / 100% / 0% | 100% / 100% / 0% | 100% / 100% / 0% |

### Death heatmap

4-beat buckets, beat 0 at the left, ruler `|` every 16 beats. Shade is relative to the busiest bucket in that tier (` ` none ... `@` busiest).

```
         |   |   |   |   |   |   |   |   |   |   |
novice     -=#- -@:+ = @:-+: += =::- :::.: . :    
casual     =--: :@.- = %.-+. -: #:== -.:.= . :    
skilled    ..*- -@-+ + * .-  =  %.-  +  ...+ .    
expert       +  @  + @ @    +@  + +   +++ ++      
```

### Sections (share of all deaths in the tier)

| section | beats | novice | casual | skilled | expert |
| --- | --- | ---: | ---: | ---: | ---: |
| INTRO (intro) | 0-32 | 22% | 18% | 18% | 17% |
| VERSE (verse) | 32-64 | 34% | 30% | 37% | 28% |
| BUILD (build) | 64-80 | 10% | 11% | 5% | 6% |
| DROP (drop) | 80-128 | 28% | 32% | 28% | 39% |
| BREAK (break) | 128-144 | 4% | 7% | 10% | 11% |
| OUTRO (outro) | 144-160 | 2% | 2% | 2% | 0% |

### Frustration spikes (top 5 per tier)

A spike is a cue that causes more than 15% of all deaths in its tier. Flagged rows are marked.

- **novice**: beat 82 (spike at beat 82.5, x 332.0) 5%, spike 100%; beat 34 (spike at beat 34.5, x 138.0) 4%, spike 100%; beat 50.5 (fall near: ring, pit) 4%, fall 100%; beat 59 (spike at beat 59.5, x 238.0) 4%, spike 100%; beat 12 (spike at beat 12.5, x 50.0) 4%, spike 100%
- **casual**: beat 92 (block at beat 92.5, x 380.0) 5%, crash 100%; beat 8 (spike at beat 8.5, x 34.0) 4%, spike 100%; beat 50.5 (fall near: ring, pit) 4%, fall 100%; beat 100.5 (fall near: ring, pit) 4%, fall 100%; beat 12 (spike at beat 12.5, x 50.0) 4%, spike 100%
- **skilled**: beat 92 (block at beat 92.5, x 380.0) 8%, crash 100%; beat 50.5 (fall near: ring, pit) 7%, fall 100%; beat 16 (spike at beat 16.5, x 66.0) 5%, spike 100%; beat 34 (spike at beat 34.5, x 138.0) 5%, spike 100%; beat 42 (block at beat 42.5, x 170.0) 5%, crash 100%
- **expert**: beat 30 (spike at beat 30.5, x 122.0) 11%, spike 100%; beat 50.5 (fall near: ring, pit) 11%, fall 100%; beat 82 (spike at beat 82.5, x 332.0) 11%, spike 100%; beat 16 (spike at beat 16.5, x 66.0) 6%, spike 100%; beat 42 (block at beat 42.5, x 170.0) 6%, crash 100%

### Per-cue judgement (worst cues by MISS share)

Share of judgements on that cue that were MISS (its press or release was outside the OK window, or it was lapse-missed). Top three per tier.

- **novice**: beat 132 (block) 61.5%; beat 140 (block) 57.6%; beat 141 (no object (cue only)) 50.6%
- **casual**: beat 132 (block) 55.7%; beat 140 (block) 53.8%; beat 141 (no object (cue only)) 36.9%
- **skilled**: beat 140 (block) 53.2%; beat 132 (block) 39.4%; beat 141 (no object (cue only)) 37.7%
- **expert**: beat 130 (block) 32.3%; beat 132 (block) 32.3%; beat 133 (block) 24.2%

### Boredom zones (more than 8 beats with no cue)

None.

### Cue fairness (window narrower than a judged OK input)

A judged OK input (+-125 ms) that dies means the judgement promises something the level does not deliver. Listed narrowest first.

- beat 121 (ring, ring, pit): survives [-279, +120] ms

### Verdicts

- PASS: casual median 5 (target casual median <= 8): PASS
- PASS: novice median 21 (target novice median <= 25): PASS

### Tuning notes for the level designer

- Cues where a judged OK input (+-125 ms) can already kill: beat 121 (ring, pit, window [-279, +120] ms). For the first one, the landing needs about 0.00 tiles more room for early inputs and 0.04 for late ones (or move the obstacle a tile).

## CHROME HEARTBEAT (`chrome-heartbeat`, NORMAL)

88.1 s at 128 bpm, 115 press cues (115 judged edges, 5 of them optional style cues), 311 objects.

Deaths in the first 15% of the level: novice 26% (over 20%), casual 16% (ok), skilled 12% (ok), expert 11% (ok).

### Per tier


| tier | clear% | quit% | never% | attempts p25 / median / p75 | deaths | judge perfect / great / ok / miss / off (%) | median max combo (p90) | ranks S+ / S / A / B / C |
| --- | ---: | ---: | ---: | --- | ---: | --- | --- | --- |
| novice | 6.7 | 0.0 | 93.3 | 251 / >250 / 251 | 14784 | 37.6 / 31.9 / 24.7 / 5.8 / 4.4 | 15 (32) | 0 / 0 / 0 / 4 / 0 |
| casual | 100.0 | 0.0 | 0.0 | 27 / 34 / 42 | 2054 | 44.4 / 35.4 / 17.2 / 3.1 / 2.1 | 27 (62) | 0 / 0 / 15 / 45 / 0 |
| skilled | 100.0 | 0.0 | 0.0 | 3 / 4 / 6 | 209 | 64.3 / 27.4 / 6.5 / 1.7 / 1.1 | 48 (102) | 0 / 16 / 44 / 0 / 0 |
| expert | 100.0 | 0.0 | 0.0 | 2 / 2 / 3 | 80 | 82.4 / 12.6 / 4.1 / 1.0 / 0.6 | 73 (113) | 14 / 43 / 3 / 0 / 0 |

Progress over attempts (mean share of the level reached, cleared, still playing):

| attempt | novice progress / cleared / active | casual progress / cleared / active | skilled progress / cleared / active | expert progress / cleared / active |
| ---: | --- | --- | --- | --- |
| 1 | 7% / 0% / 100% | 12% / 0% / 100% | 33% / 3% / 100% | 53% / 23% / 100% |
| 2 | 10% / 0% / 100% | 19% / 0% / 100% | 55% / 23% / 97% | 82% / 53% / 77% |
| 3 | 14% / 0% / 100% | 23% / 0% / 100% | 71% / 48% / 77% | 96% / 90% / 47% |
| 5 | 17% / 0% / 100% | 30% / 0% / 100% | 91% / 73% / 45% | 100% / 100% / 0% |
| 10 | 23% / 0% / 100% | 45% / 0% / 100% | 99% / 97% / 3% | 100% / 100% / 0% |
| 20 | 31% / 0% / 100% | 68% / 5% / 97% | 100% / 100% / 0% | 100% / 100% / 0% |
| 40 | 44% / 0% / 100% | 95% / 68% / 35% | 100% / 100% / 0% | 100% / 100% / 0% |
| 80 | 58% / 0% / 100% | 100% / 100% / 0% | 100% / 100% / 0% | 100% / 100% / 0% |
| 120 | 64% / 0% / 100% | 100% / 100% / 0% | 100% / 100% / 0% | 100% / 100% / 0% |
| 200 | 76% / 3% / 97% | 100% / 100% / 0% | 100% / 100% / 0% | 100% / 100% / 0% |

### Death heatmap

4-beat buckets, beat 0 at the left, ruler `|` every 16 beats. Shade is relative to the busiest bucket in that tier (` ` none ... `@` busiest).

```
         |   |   |   |   |   |   |   |   |   |   |   |   |
novice     ---=:+==+.+:@:....::.... .-:..                 
casual     :-:=.====.+:@--:-::::::-..%--: . ........ .    
skilled    .:.- -:+-.-:.*-:-:.. .::.:@+=- . . . :  :  .   
expert     +*::  *:: *::@---+ :: :*+*-*@-   - :+% :+  :   
```

### Sections (share of all deaths in the tier)

| section | beats | novice | casual | skilled | expert |
| --- | --- | ---: | ---: | ---: | ---: |
| INTRO (intro) | 0-32 | 26% | 16% | 12% | 11% |
| VERSE (verse) | 32-64 | 45% | 33% | 27% | 23% |
| BUILD (build) | 64-80 | 6% | 9% | 13% | 11% |
| DROP (drop) | 80-128 | 21% | 32% | 37% | 35% |
| BREAK (break) | 128-144 | 1% | 2% | 3% | 3% |
| DROP 2 (drop) | 144-176 | 1% | 7% | 6% | 16% |
| OUTRO (outro) | 176-192 | 0% | 1% | 2% | 1% |

### Frustration spikes (top 5 per tier)

A spike is a cue that causes more than 15% of all deaths in its tier. Flagged rows are marked.

- **novice**: beat 56 (pulse at beat 56, x 225.6) 8%, pulse 100%; beat 42 (spike at beat 42.5, x 170.5) 6%, spike 100%; beat 30 (saw at beat 30.5, x 122.0) 6%, saw 100%; beat 50 (spike at beat 50.5, x 202.5) 5%, spike 100%; beat 58 (pulse at beat 58, x 233.6) 5%, pulse 100%
- **casual**: beat 56 (pulse at beat 56, x 225.6) 6%, pulse 100%; beat 113 (spike at beat 113.1875, x 472.7) 4%, spike 100%; beat 58 (pulse at beat 58, x 233.6) 4%, pulse 100%; beat 42 (spike at beat 42.5, x 170.5) 3%, spike 100%; beat 50 (spike at beat 50.5, x 202.5) 3%, spike 100%
- **skilled**: beat 62 (spike at beat 62.5, x 249.5) 5%, spike 100%; beat 110.5 (spike at beat 112.8125, x 470.9) 5%, spike 100%; beat 113 (spike at beat 113.1875, x 472.7) 4%, spike 100%; beat 65 (spike at beat 65, x 260.0) 3%, spike 100%; beat 37 (spike at beat 37.5, x 149.5) 2%, spike 100%
- **expert**: beat 121 (spike at beat 121.1875, x 509.5) 6%, spike 100%; beat 62 (spike at beat 62.5, x 249.5) 5%, spike 100%; beat 158 (spike at beat 158.5, x 676.8) 5%, spike 100%; beat 13 (spike at beat 13.5, x 54.0) 4%, spike 100%; beat 76 (spike at beat 76, x 304.0) 4%, spike 100%

### Per-cue judgement (worst cues by MISS share)

Share of judgements on that cue that were MISS (its press or release was outside the OK window, or it was lapse-missed). Top three per tier.

- **novice**: beat 173 (block) 42.9%; beat 175 (no object (cue only)) 42.9%; beat 161 (pit) 39.3%
- **casual**: beat 178 (spike) 29.5%; beat 181 (spike) 26.9%; beat 146 (ring, spike x2) 19.5%
- **skilled**: beat 181 (spike) 11.1%; beat 175 (no object (cue only)) 9.4%; beat 132 (pit, block) 6.0%
- **expert**: beat 109 (spike) 5.4%; beat 121 (spike x9) 4.8%; beat 163 (no object (cue only)) 4.6%

### Boredom zones (more than 8 beats with no cue)

None.

### Cue fairness (window narrower than a judged OK input)

A judged OK input (+-125 ms) that dies means the judgement promises something the level does not deliver. Listed narrowest first.

- beat 56 (jump, pulse): survives [-95, +213] ms
- beat 58 (jump, pulse): survives [-95, +213] ms
- beat 36 (jump, spike): survives [-283, +104] ms
- beat 42 (jump, spike x2): survives [-104, +108] ms
- beat 50 (jump, spike x2): survives [-104, +108] ms
- beat 60 (jump, spike): survives [-162, +104] ms
- beat 114 (flip, spike x9): survives [-104, +116] ms
- beat 116 (flip, spike x9): survives [-104, +116] ms
- beat 118 (flip, spike x9): survives [-104, +116] ms
- beat 120 (flip, spike x9): survives [-104, +116] ms
- beat 122 (flip, spike x9): survives [-104, +116] ms
- beat 124 (flip, spike x9): survives [-104, +116] ms

### Verdicts

- PASS: casual median 34 (target casual median 10..40): PASS

### Tuning notes for the level designer

- Cues where a judged OK input (+-125 ms) can already kill: beat 56 (pulse, window [-95, +213] ms); beat 58 (pulse, window [-95, +213] ms); beat 36 (spike, window [-283, +104] ms); beat 42 (spike x2, window [-104, +108] ms). For the first one, the landing needs about 0.25 tiles more room for early inputs and 0.00 for late ones (or move the obstacle a tile).

## VOLTAGE ALLEY (`voltage-alley`, HARD)

72.4 s at 136 bpm, 105 press cues (133 judged edges, 4 of them optional style cues), 333 objects.

Deaths in the first 15% of the level: novice 20%, casual 9%, skilled 7%, expert 4%.

### Per tier


| tier | clear% | quit% | never% | attempts p25 / median / p75 | deaths | judge perfect / great / ok / miss / off (%) | median max combo (p90) | ranks S+ / S / A / B / C |
| --- | ---: | ---: | ---: | --- | ---: | --- | --- | --- |
| novice | 1.7 | 0.0 | 98.3 | 251 / >250 / 251 | 14990 | 37.5 / 31.6 / 24.8 / 6.1 / 3.3 | 16 (36) | 0 / 0 / 0 / 1 / 0 |
| casual | 100.0 | 0.0 | 0.0 | 41 / 48 / 55 | 2869 | 44.7 / 34.9 / 17.0 / 3.4 / 1.1 | 32 (67) | 0 / 0 / 7 / 53 / 0 |
| skilled | 100.0 | 0.0 | 0.0 | 5 / 7 / 9 | 391 | 66.2 / 25.8 / 5.8 / 2.2 / 0.5 | 51 (88) | 0 / 19 / 41 / 0 / 0 |
| expert | 100.0 | 0.0 | 0.0 | 2 / 2 / 3 | 104 | 82.3 / 12.2 / 4.2 / 1.3 / 0.4 | 77 (127) | 7 / 46 / 7 / 0 / 0 |

Progress over attempts (mean share of the level reached, cleared, still playing):

| attempt | novice progress / cleared / active | casual progress / cleared / active | skilled progress / cleared / active | expert progress / cleared / active |
| ---: | --- | --- | --- | --- |
| 1 | 10% / 0% / 100% | 14% / 0% / 100% | 31% / 0% / 100% | 55% / 18% / 100% |
| 2 | 13% / 0% / 100% | 20% / 0% / 100% | 50% / 5% / 100% | 83% / 52% / 82% |
| 3 | 16% / 0% / 100% | 25% / 0% / 100% | 61% / 13% / 95% | 92% / 77% / 48% |
| 5 | 19% / 0% / 100% | 33% / 0% / 100% | 80% / 25% / 85% | 99% / 95% / 10% |
| 10 | 25% / 0% / 100% | 47% / 0% / 100% | 97% / 83% / 23% | 100% / 100% / 0% |
| 20 | 35% / 0% / 100% | 65% / 2% / 98% | 100% / 100% / 0% | 100% / 100% / 0% |
| 40 | 48% / 0% / 100% | 90% / 23% / 80% | 100% / 100% / 0% | 100% / 100% / 0% |
| 80 | 61% / 0% / 100% | 100% / 98% / 2% | 100% / 100% / 0% | 100% / 100% / 0% |
| 120 | 69% / 0% / 100% | 100% / 100% / 0% | 100% / 100% / 0% | 100% / 100% / 0% |
| 200 | 81% / 0% / 100% | 100% / 100% / 0% | 100% / 100% / 0% | 100% / 100% / 0% |

### Death heatmap

4-beat buckets, beat 0 at the left, ruler `|` every 16 beats. Shade is relative to the busiest bucket in that tier (` ` none ... `@` busiest).

```
         |   |   |   |   |   |   |   |   |   |   |  
novice     -:==-+#-*=:+.-@:--+::.-::. .. ..         
casual     ::---:*=*+-#:+@-=+#=+:*#=-.--.+=-:-.:.   
skilled    . -+:.*++-.+.==-*%+==:-@+=:=@--#*+:.+-.  
expert       :: .%:+: % .*:*-::+ .*...-%-.@:-* +++  
```

### Sections (share of all deaths in the tier)

| section | beats | novice | casual | skilled | expert |
| --- | --- | ---: | ---: | ---: | ---: |
| INTRO (intro) | 0-32 | 22% | 11% | 8% | 5% |
| BUILD (build) | 32-64 | 34% | 27% | 20% | 22% |
| DROP (drop) | 64-112 | 39% | 42% | 38% | 30% |
| BREAK (break) | 112-128 | 2% | 6% | 12% | 13% |
| DROP 2 (drop) | 128-160 | 3% | 15% | 21% | 26% |
| OUTRO (outro) | 160-168 | 0% | 0% | 1% | 4% |

### Frustration spikes (top 5 per tier)

A spike is a cue that causes more than 15% of all deaths in its tier. Flagged rows are marked.

- **novice**: beat 65 (spike at beat 65.5, x 264.3) 7%, spike 100%; beat 28 (spike at beat 28.75, x 115.0) 3%, spike 100%; beat 53.5 (spike at beat 53.75, x 215.0) 3%, spike 100%; beat 8 (spike at beat 8.5, x 34.0) 3%, spike 100%; beat 81 (spike at beat 81.125, x 345.1) 3%, spike 100%
- **casual**: beat 65 (spike at beat 65.5, x 264.3) 4%, spike 100%; beat 97 (spike at beat 97.5, x 430.7) 3%, spike 100%; beat 81 (spike at beat 81.125, x 345.1) 3%, spike 100%; beat 53.5 (spike at beat 53.75, x 215.0) 3%, spike 100%; beat 52 (spike at beat 52.25, x 209.0) 3%, spike 100%
- **skilled**: beat 121 (pulse at beat 119.5, x 535.6) 6%, pulse 100%; beat 102 (fall near: pit) 3%, fall 100%; beat 78.5 (spike at beat 78.75, x 334.2) 3%, spike 100%; beat 117 (pulse at beat 115.5, x 519.6) 3%, pulse 100%; beat 52 (spike at beat 52.25, x 209.0) 2%, spike 100%
- **expert**: beat 121 (pulse at beat 119.5, x 535.6) 7%, pulse 100%; beat 53.5 (spike at beat 53.75, x 215.0) 5%, spike 100%; beat 66 (fall near: pit) 4%, fall 100%; beat 102 (fall near: pit) 4%, fall 100%; beat 135 (spike at beat 135.5, x 611.6) 4%, spike 100%

### Per-cue judgement (worst cues by MISS share)

Share of judgements on that cue that were MISS (its press or release was outside the OK window, or it was lapse-missed). Top three per tier.

- **novice**: beat 120.5 (pulse) 59.3%; beat 139 (spike x4, block x4) 46.0%; beat 155 (spike x2) 40.0%
- **casual**: beat 120.5 (pulse) 55.3%; beat 116.5 (pulse) 27.0%; beat 124.5 (pulse) 26.0%
- **skilled**: beat 120.5 (pulse) 39.9%; beat 116.5 (pulse) 23.9%; beat 124.5 (pulse) 16.9%
- **expert**: beat 116.5 (pulse) 13.5%; beat 120.5 (pulse) 12.9%; beat 124.5 (pulse) 10.6%

### Boredom zones (more than 8 beats with no cue)

None.

### Cue fairness (window narrower than a judged OK input)

A judged OK input (+-125 ms) that dies means the judgement promises something the level does not deliver. Listed narrowest first.

- beat 100 (jump, spike): survives [-188, +61] ms
- beat 103 (jump, spike): survives [-91, +171] ms
- beat 101 (jump, spike): survives [-91, +108] ms
- beat 102 (jump, pit): survives [-91, +150] ms
- beat 151 (jump, pit): survives [-117, +95] ms
- beat 152 (jump, spike x3): survives [-146, +95] ms
- beat 121 (jet, no object (cue only)): survives [-220, +96] ms
- beat 156.5 (ring, ring, spike x5): survives [-110, +97] ms
- beat 149 (ring, ring, pit): survives [-248, +98] ms
- beat 117 (jet, no object (cue only)): survives [-220, +98] ms
- beat 125 (jet, no object (cue only)): survives [-220, +98] ms
- beat 52 (jet, spike x6): survives [-220, +100] ms

### Verdicts

- PASS: casual median 48 (target casual median 30..90): PASS
- PASS: skilled median 7 (target skilled median 5..20): PASS

### Tuning notes for the level designer

- Cues where a judged OK input (+-125 ms) can already kill: beat 100 (spike, window [-188, +61] ms); beat 103 (spike, window [-91, +171] ms); beat 101 (spike, window [-91, +108] ms); beat 102 (pit, window [-91, +150] ms). For the first one, the landing needs about 0.00 tiles more room for early inputs and 0.76 for late ones (or move the obstacle a tile).

## GLASS CIRCUIT (`glass-circuit`, HARD)

85.5 s at 132 bpm, 135 press cues (145 judged edges, 5 of them optional style cues), 405 objects.

Deaths in the first 15% of the level: novice 34%, casual 12%, skilled 9%, expert 4%.

### Per tier


| tier | clear% | quit% | never% | attempts p25 / median / p75 | deaths | judge perfect / great / ok / miss / off (%) | median max combo (p90) | ranks S+ / S / A / B / C |
| --- | ---: | ---: | ---: | --- | ---: | --- | --- | --- |
| novice | 0.0 | 0.0 | 100.0 | 251 / >250 / 251 | 15000 | 36.5 / 31.9 / 25.8 / 5.9 / 3.4 | 14 (34) | 0 / 0 / 0 / 0 / 0 |
| casual | 100.0 | 0.0 | 0.0 | 65 / 78 / 88 | 4620 | 44.7 / 36.6 / 16.5 / 2.2 / 1.0 | 39 (90) | 0 / 0 / 21 / 39 / 0 |
| skilled | 100.0 | 0.0 | 0.0 | 7 / 9 / 13 | 515 | 67.0 / 26.9 / 4.6 / 1.5 / 0.6 | 60 (129) | 0 / 41 / 19 / 0 / 0 |
| expert | 100.0 | 0.0 | 0.0 | 2 / 4 / 5 | 164 | 85.4 / 10.3 / 3.2 / 1.1 / 0.5 | 77 (141) | 16 / 41 / 3 / 0 / 0 |

Progress over attempts (mean share of the level reached, cleared, still playing):

| attempt | novice progress / cleared / active | casual progress / cleared / active | skilled progress / cleared / active | expert progress / cleared / active |
| ---: | --- | --- | --- | --- |
| 1 | 7% / 0% / 100% | 13% / 0% / 100% | 23% / 0% / 100% | 43% / 8% / 100% |
| 2 | 11% / 0% / 100% | 19% / 0% / 100% | 42% / 2% / 100% | 71% / 25% / 92% |
| 3 | 13% / 0% / 100% | 24% / 0% / 100% | 55% / 7% / 98% | 85% / 45% / 75% |
| 5 | 17% / 0% / 100% | 30% / 0% / 100% | 72% / 12% / 90% | 97% / 87% / 30% |
| 10 | 23% / 0% / 100% | 41% / 0% / 100% | 93% / 62% / 45% | 100% / 100% / 0% |
| 20 | 31% / 0% / 100% | 58% / 0% / 100% | 100% / 100% / 0% | 100% / 100% / 0% |
| 40 | 40% / 0% / 100% | 76% / 0% / 100% | 100% / 100% / 0% | 100% / 100% / 0% |
| 80 | 52% / 0% / 100% | 96% / 62% / 42% | 100% / 100% / 0% | 100% / 100% / 0% |
| 120 | 59% / 0% / 100% | 100% / 100% / 0% | 100% / 100% / 0% | 100% / 100% / 0% |
| 200 | 66% / 0% / 100% | 100% / 100% / 0% | 100% / 100% / 0% | 100% / 100% / 0% |

### Death heatmap

4-beat buckets, beat 0 at the left, ruler `|` every 16 beats. Shade is relative to the busiest bucket in that tier (` ` none ... `@` busiest).

```
         |   |   |   |   |   |   |   |   |   |   |   |   |
novice     -@* -@=-:+----@::-.::........                  
casual     --- :+=-:====+@:-=:-:---=:=-=----==::--:::     
skilled    *:: .-%+-+====@:=*-=.=:+---*+:-=-=*-++@-=# .   
expert      :. ::*#::* =-+:-+=-**.**=:=*.--=** +@@:+@..   
```

### Sections (share of all deaths in the tier)

| section | beats | novice | casual | skilled | expert |
| --- | --- | ---: | ---: | ---: | ---: |
| INTRO (intro) | 0-32 | 34% | 12% | 9% | 4% |
| BUILD (build) | 32-64 | 31% | 22% | 22% | 18% |
| DROP (drop) | 64-112 | 31% | 32% | 27% | 31% |
| BREAK (break) | 112-144 | 4% | 20% | 18% | 18% |
| DROP 2 (drop) | 144-176 | 0% | 14% | 25% | 27% |
| OUTRO (outro) | 176-192 | 0% | 0% | 0% | 1% |

### Frustration spikes (top 5 per tier)

A spike is a cue that causes more than 15% of all deaths in its tier. Flagged rows are marked.

- **novice**: beat 12 (spike at beat 12.5, x 50.5) 10%, spike 100%; beat 28 (spike at beat 28.5, x 114.5) 9%, spike 100%; beat 18 (beatblock at beat 18.4, x 73.6) 7%, beatblock 100%; beat 66 (fall near: pit) 6%, fall 100%; beat 47 (beatblock at beat 47.4, x 189.6) 4%, beatblock 100%
- **casual**: beat 66 (fall near: pit) 4%, fall 100%; beat 28 (spike at beat 28.5, x 114.5) 3%, spike 100%; beat 12 (spike at beat 12.5, x 50.5) 2%, spike 100%; beat 18 (beatblock at beat 18.4, x 73.6) 2%, beatblock 100%; beat 47 (beatblock at beat 47.4, x 189.6) 2%, beatblock 100%
- **skilled**: beat 66 (fall near: pit) 2%, fall 100%; beat 67 (fall near: pit, teleport, block) 2%, fall 100%; beat 44 (beatblock at beat 44.4, x 177.6) 2%, beatblock 100%; beat 162 (fall near: pit) 2%, fall 100%; beat 8 (spike at beat 8.5, x 34.0) 2%, spike 100%
- **expert**: beat 158.5 (spike at beat 159, x 699.0) 4%, spike 100%; beat 162 (fall near: pit) 3%, fall 100%; beat 39.5 (none (robust)) 2%, fall 100%; beat 49.5 (spike at beat 50.75, x 203.0) 2%, spike 100%; beat 91 (beatblock at beat 91.4, x 393.0) 2%, beatblock 100%

### Per-cue judgement (worst cues by MISS share)

Share of judgements on that cue that were MISS (its press or release was outside the OK window, or it was lapse-missed). Top three per tier.

- **novice**: beat 140 (spike x9) 100.0%; beat 138.5 (spike x9) 62.5%; beat 136 (spike x9) 28.6%
- **casual**: beat 171.5 (pit) 20.8%; beat 180 (spike) 17.1%; beat 183 (spike) 16.4%
- **skilled**: beat 173.5 (pit) 6.4%; beat 170 (spike x2, teleport) 5.7%; beat 162 (pit) 5.6%
- **expert**: beat 174.5 (pit) 7.6%; beat 62 (spike x6) 5.9%; beat 168 (spike x2) 5.3%

### Boredom zones (more than 8 beats with no cue)

None.

### Cue fairness (window narrower than a judged OK input)

A judged OK input (+-125 ms) that dies means the judgement promises something the level does not deliver. Listed narrowest first.

- beat 105 (jump, pit): survives [-144, +93] ms
- beat 106 (jump, pit): survives [-140, +93] ms
- beat 144.5 (jump, spike): survives [-169, +93] ms
- beat 160 (jump, pit): survives [-114, +93] ms
- beat 161 (jump, pit): survives [-144, +93] ms
- beat 172.5 (jump, pit): survives [-142, +95] ms
- beat 77 (jump, pit): survives [-145, +95] ms
- beat 78 (jump, pit): survives [-141, +95] ms
- beat 171.5 (jump, pit): survives [-112, +95] ms
- beat 65 (jump, pit): survives [-112, +96] ms
- beat 76 (jump, pit): survives [-112, +96] ms
- beat 107 (jump, pit): survives [-136, +97] ms

### Verdicts

- PASS: skilled median 9 (target skilled median 8..30): PASS

### Tuning notes for the level designer

- Cues where a judged OK input (+-125 ms) can already kill: beat 105 (pit, window [-144, +93] ms); beat 106 (pit, window [-140, +93] ms); beat 144.5 (spike, window [-169, +93] ms); beat 160 (pit, window [-114, +93] ms). For the first one, the landing needs about 0.00 tiles more room for early inputs and 0.35 for late ones (or move the obstacle a tile).

## ACID RAIN (`acid-rain`, HARDER)

78.3 s at 144 bpm, 126 press cues (196 judged edges, 5 of them optional style cues), 457 objects.

Deaths in the first 15% of the level: novice 46%, casual 16%, skilled 8%, expert 5%.

### Per tier


| tier | clear% | quit% | never% | attempts p25 / median / p75 | deaths | judge perfect / great / ok / miss / off (%) | median max combo (p90) | ranks S+ / S / A / B / C |
| --- | ---: | ---: | ---: | --- | ---: | --- | --- | --- |
| novice | 0.0 | 0.0 | 100.0 | 251 / >250 / 251 | 15000 | 38.7 / 32.1 / 24.0 / 5.2 / 3.2 | 11 (23) | 0 / 0 / 0 / 0 / 0 |
| casual | 1.7 | 0.0 | 98.3 | 251 / >250 / 251 | 14980 | 47.9 / 35.0 / 14.9 / 2.2 / 0.6 | 25 (58) | 0 / 0 / 0 / 1 / 0 |
| skilled | 100.0 | 0.0 | 0.0 | 14 / 21 / 26 | 1225 | 68.8 / 24.5 / 5.2 / 1.5 / 0.3 | 57 (114) | 0 / 13 / 47 / 0 / 0 |
| expert | 100.0 | 0.0 | 0.0 | 5 / 7 / 13 | 493 | 87.5 / 8.7 / 2.8 / 1.0 / 0.1 | 67 (152) | 7 / 51 / 2 / 0 / 0 |

Progress over attempts (mean share of the level reached, cleared, still playing):

| attempt | novice progress / cleared / active | casual progress / cleared / active | skilled progress / cleared / active | expert progress / cleared / active |
| ---: | --- | --- | --- | --- |
| 1 | 6% / 0% / 100% | 9% / 0% / 100% | 18% / 0% / 100% | 35% / 2% / 100% |
| 2 | 8% / 0% / 100% | 12% / 0% / 100% | 29% / 0% / 100% | 52% / 7% / 98% |
| 3 | 10% / 0% / 100% | 16% / 0% / 100% | 39% / 0% / 100% | 65% / 15% / 93% |
| 5 | 13% / 0% / 100% | 20% / 0% / 100% | 47% / 0% / 100% | 78% / 32% / 83% |
| 10 | 17% / 0% / 100% | 30% / 0% / 100% | 67% / 12% / 92% | 94% / 65% / 43% |
| 20 | 22% / 0% / 100% | 36% / 0% / 100% | 89% / 48% / 58% | 100% / 98% / 2% |
| 40 | 28% / 0% / 100% | 43% / 0% / 100% | 100% / 97% / 3% | 100% / 100% / 0% |
| 80 | 32% / 0% / 100% | 49% / 0% / 100% | 100% / 100% / 0% | 100% / 100% / 0% |
| 120 | 34% / 0% / 100% | 56% / 0% / 100% | 100% / 100% / 0% | 100% / 100% / 0% |
| 200 | 37% / 0% / 100% | 67% / 0% / 100% | 100% / 100% / 0% | 100% / 100% / 0% |

### Death heatmap

4-beat buckets, beat 0 at the left, ruler `|` every 16 beats. Shade is relative to the busiest bucket in that tier (` ` none ... `@` busiest).

```
         |   |   |   |   |   |   |   |   |   |   |   |   |
novice     =@*-:-%-@* .. -..                              
casual     :-:...=:@@.:=.#-+---:..                        
skilled    ..:....:.:.:=.@+*%*#*+:       .. .::-.. .      
expert     ..:. ... : -#.@@@@*@**:  . .  :  .-=+.::.. .   
```

### Sections (share of all deaths in the tier)

| section | beats | novice | casual | skilled | expert |
| --- | --- | ---: | ---: | ---: | ---: |
| INTRO (intro) | 0-32 | 43% | 15% | 8% | 5% |
| BUILD (build) | 32-64 | 48% | 44% | 16% | 14% |
| DROP (drop) | 64-112 | 8% | 41% | 62% | 59% |
| BREAK (break) | 112-128 | 0% | 0% | 1% | 1% |
| BUILD 2 (build) | 128-144 | 0% | 1% | 3% | 3% |
| DROP 2 (drop) | 144-176 | 0% | 0% | 11% | 18% |
| OUTRO (outro) | 176-192 | 0% | 0% | 0% | 1% |

### Frustration spikes (top 5 per tier)

A spike is a cue that causes more than 15% of all deaths in its tier. Flagged rows are marked.

- **novice**: beat 14 (spike at beat 14.5, x 58.5) 12%, spike 100%; beat 41 (spike at beat 41.5, x 166.0) 9%, spike 100%; beat 16 (saw at beat 16.5, x 66.0) 7%, saw 100%; beat 34.5 (spike at beat 35, x 140.5) 7%, spike 100%; beat 32 (saw at beat 32.5, x 130.0) 6%, saw 100%
- **casual**: beat 41 (spike at beat 41.5, x 166.0) 7%, spike 100%; beat 64 (spike at beat 64.5, x 258.6) 6%, spike 100%; beat 42 (spike at beat 42.5, x 170.0) 5%, spike 100%; beat 43.5 (spike at beat 44, x 176.0) 5%, spike 100%; beat 58.5 (spike at beat 59.25, x 237.0) 5%, spike 59%, crash 41%
- **skilled**: beat 64 (spike at beat 64.5, x 258.6) 4%, spike 100%; beat 58.5 (spike at beat 59.25, x 237.0) 4%, crash 60%, spike 40%; beat 65 (spike at beat 65, x 261.2) 4%, spike 100%; beat 75 (spike at beat 75.75, x 317.1) 4%, spike 100%; beat 84 (spike at beat 84.375, x 361.9) 4%, spike 100%
- **expert**: beat 58.5 (spike at beat 59.25, x 237.0) 6%, crash 69%, spike 31%; beat 75 (spike at beat 75.75, x 317.1) 4%, spike 100%; beat 84 (spike at beat 84.375, x 361.9) 4%, spike 100%; beat 64 (spike at beat 64.5, x 258.6) 4%, spike 100%; beat 69 (spike at beat 69, x 282.0) 3%, spike 100%

### Per-cue judgement (worst cues by MISS share)

Share of judgements on that cue that were MISS (its press or release was outside the OK window, or it was lapse-missed). Top three per tier.

- **novice**: beat 86 (spike x6, pulse) 100.0%; beat 85.5 (spike x4, pulse) 66.7%; beat 82.75 (spike) 42.9%
- **casual**: beat 178 (spike) 100.0%; beat 165 (spike) 50.0%; beat 165.5 (spike) 50.0%
- **skilled**: beat 173 (no object (cue only)) 18.5%; beat 172.5 (no object (cue only)) 13.8%; beat 173.5 (spike) 10.8%
- **expert**: beat 173.5 (spike) 9.1%; beat 174 (spike x5) 6.1%; beat 167.5 (spike) 5.7%

### Boredom zones (more than 8 beats with no cue)

None.

### Cue fairness (window narrower than a judged OK input)

A judged OK input (+-125 ms) that dies means the judgement promises something the level does not deliver. Listed narrowest first.

- beat 145.5 (jet, spike x13): survives [-83, +63] ms
- beat 147 (jet, spike x13): survives [-83, +63] ms
- beat 150.5 (jet, spike x13): survives [-83, +63] ms
- beat 152 (jet, spike x13): survives [-83, +63] ms
- beat 153.5 (jet, spike x13): survives [-83, +63] ms
- beat 41 (jump, spike): survives [-79, +175] ms
- beat 42 (jump, spike): survives [-79, +175] ms
- beat 43.5 (jump, spike): survives [-79, +175] ms
- beat 44.5 (jump, spike): survives [-79, +175] ms
- beat 46 (jump, spike): survives [-79, +175] ms
- beat 53.5 (jet, spike x6): survives [-208, +83] ms
- beat 148.5 (jet, spike x13): survives [-83, +83] ms

### Verdicts

- PASS: skilled median 21 (target skilled median 15..60): PASS

### Tuning notes for the level designer

- Cues where a judged OK input (+-125 ms) can already kill: beat 145.5 (spike x13, window [-83, +63] ms); beat 147 (spike x13, window [-83, +63] ms); beat 150.5 (spike x13, window [-83, +63] ms); beat 152 (spike x13, window [-83, +63] ms). For the first one, the landing needs about 0.57 tiles more room for early inputs and 0.84 for late ones (or move the obstacle a tile).

## TWIN SIGNAL (`twin-signal`, HARDER)

87.4 s at 140 bpm, 124 press cues (136 judged edges, 5 of them optional style cues), 369 objects.

Deaths in the first 15% of the level: novice 29%, casual 10%, skilled 5%, expert 4%.

### Per tier


| tier | clear% | quit% | never% | attempts p25 / median / p75 | deaths | judge perfect / great / ok / miss / off (%) | median max combo (p90) | ranks S+ / S / A / B / C |
| --- | ---: | ---: | ---: | --- | ---: | --- | --- | --- |
| novice | 0.0 | 0.0 | 100.0 | 251 / >250 / 251 | 15000 | 38.8 / 32.3 / 24.1 / 4.8 / 3.5 | 13 (28) | 0 / 0 / 0 / 0 / 0 |
| casual | 0.0 | 0.0 | 100.0 | 251 / >250 / 251 | 15000 | 47.3 / 37.8 / 13.8 / 1.1 / 0.4 | 37 (56) | 0 / 0 / 0 / 0 / 0 |
| skilled | 100.0 | 0.0 | 0.0 | 22 / 26 / 32 | 1558 | 72.2 / 25.2 / 2.0 / 0.6 / 0.1 | 72 (113) | 0 / 56 / 4 / 0 / 0 |
| expert | 100.0 | 0.0 | 0.0 | 6 / 8 / 11 | 448 | 91.7 / 6.2 / 1.6 / 0.5 / 0.1 | 76 (126) | 35 / 25 / 0 / 0 / 0 |

Progress over attempts (mean share of the level reached, cleared, still playing):

| attempt | novice progress / cleared / active | casual progress / cleared / active | skilled progress / cleared / active | expert progress / cleared / active |
| ---: | --- | --- | --- | --- |
| 1 | 6% / 0% / 100% | 9% / 0% / 100% | 22% / 0% / 100% | 26% / 0% / 100% |
| 2 | 9% / 0% / 100% | 15% / 0% / 100% | 31% / 0% / 100% | 41% / 0% / 100% |
| 3 | 12% / 0% / 100% | 19% / 0% / 100% | 38% / 0% / 100% | 50% / 0% / 100% |
| 5 | 16% / 0% / 100% | 24% / 0% / 100% | 49% / 0% / 100% | 70% / 12% / 97% |
| 10 | 19% / 0% / 100% | 32% / 0% / 100% | 64% / 0% / 100% | 95% / 72% / 38% |
| 20 | 24% / 0% / 100% | 40% / 0% / 100% | 83% / 20% / 83% | 100% / 100% / 0% |
| 40 | 31% / 0% / 100% | 47% / 0% / 100% | 100% / 100% / 2% | 100% / 100% / 0% |
| 80 | 38% / 0% / 100% | 56% / 0% / 100% | 100% / 100% / 0% | 100% / 100% / 0% |
| 120 | 40% / 0% / 100% | 60% / 0% / 100% | 100% / 100% / 0% | 100% / 100% / 0% |
| 200 | 42% / 0% / 100% | 63% / 0% / 100% | 100% / 100% / 0% | 100% / 100% / 0% |

### Death heatmap

4-beat buckets, beat 0 at the left, ruler `|` every 16 beats. Shade is relative to the busiest bucket in that tier (` ` none ... `@` busiest).

```
         |   |   |   |   |   |   |   |   |   |   |   |   |   |
novice     =@= : --%#*=+--::.-:.                              
casual     .:. . :.---:-:-::.@@*= ...::..                     
skilled    ..-   :.::-::-.-:-+=++.=-==*++=-:-@+*=*+==....     
expert     .::   :+-:=:+=::%-*%*# =*-*@##=--=#+@#*#%+ =-.     
```

### Sections (share of all deaths in the tier)

| section | beats | novice | casual | skilled | expert |
| --- | --- | ---: | ---: | ---: | ---: |
| INTRO (intro) | 0-32 | 26% | 8% | 4% | 3% |
| SIGNAL (verse) | 32-64 | 55% | 27% | 13% | 14% |
| BUILD (build) | 64-80 | 10% | 12% | 7% | 7% |
| DROP (drop) | 80-128 | 9% | 52% | 35% | 36% |
| BREAK (break) | 128-144 | 0% | 1% | 8% | 7% |
| BUILD 2 (build) | 144-160 | 0% | 0% | 17% | 15% |
| DROP 2 (drop) | 160-192 | 0% | 0% | 16% | 18% |
| OUTRO (outro) | 192-208 | 0% | 0% | 0% | 0% |

### Frustration spikes (top 5 per tier)

A spike is a cue that causes more than 15% of all deaths in its tier. Flagged rows are marked.

- **novice**: beat 12 (spike at beat 12.5, x 50.5) 12%, spike 100%; beat 39.5 (spike at beat 40, x 160.5) 8%, spike 100%; beat 46 (spike at beat 46.5, x 186.5) 7%, spike 100%; beat 49 (spike at beat 49.5, x 198.5) 6%, spike 100%; beat 52.5 (spike at beat 53, x 212.5) 5%, spike 100%
- **casual**: beat 82.25 (spike at beat 82.75, x 347.6) 10%, spike 100%; beat 83.5 (spike at beat 84, x 353.8) 5%, spike 100%; beat 84.75 (spike at beat 85.25, x 360.1) 4%, spike 100%; beat 87.25 (spike at beat 87.75, x 372.6) 3%, spike 100%; beat 12 (spike at beat 12.5, x 50.5) 3%, spike 100%
- **skilled**: beat 146.25 (spike at beat 146.75, x 651.0) 3%, spike 100%; beat 145 (spike at beat 145.5, x 645.0) 3%, spike 100%; beat 151.25 (spike at beat 151.75, x 675.0) 2%, spike 100%; beat 76 (fall near: rail, pit) 2%, spike 97%, fall 3%; beat 82.25 (spike at beat 82.75, x 347.6) 2%, spike 100%
- **expert**: beat 71.5 (fall near: rail, pit) 3%, spike 85%, fall 15%; beat 116.75 (spike at beat 117.25, x 520.0) 3%, spike 100%; beat 153.75 (spike at beat 154.25, x 687.0) 3%, spike 100%; beat 82.25 (spike at beat 82.75, x 347.6) 2%, spike 100%; beat 84.75 (spike at beat 85.25, x 360.1) 2%, spike 100%

### Per-cue judgement (worst cues by MISS share)

Share of judgements on that cue that were MISS (its press or release was outside the OK window, or it was lapse-missed). Top three per tier.

- **novice**: beat 110 (spike x2) 100.0%; beat 108 (spike x2) 66.7%; beat 101.25 (spike x2) 50.0%
- **casual**: beat 150 (spike x2) 100.0%; beat 146.25 (spike x3) 20.0%; beat 145 (spike x3) 17.6%
- **skilled**: beat 181.25 (spike x2) 10.9%; beat 186.75 (spike x2) 10.5%; beat 190 (spike x3) 8.8%
- **expert**: beat 186.75 (spike x2) 7.2%; beat 179.5 (spike x2) 5.1%; beat 188 (rail, pit) 4.7%

### Boredom zones (more than 8 beats with no cue)

None.

### Cue fairness (window narrower than a judged OK input)

A judged OK input (+-125 ms) that dies means the judgement promises something the level does not deliver. Listed narrowest first.

- beat 146.25 (jump, spike x3): survives [-70, +75] ms
- beat 155 (jump, spike x6): survives [-70, +75] ms
- beat 148.75 (jump, spike x3): survives [-70, +75] ms
- beat 157.5 (jump, spike x3): survives [-70, +75] ms
- beat 151.25 (jump, spike x6): survives [-71, +74] ms
- beat 145 (jump, spike x3): survives [-72, +73] ms
- beat 153.75 (jump, spike x3): survives [-72, +73] ms
- beat 83.5 (jump, spike x3): survives [-73, +77] ms
- beat 92.25 (jump, spike x6): survives [-73, +77] ms
- beat 116.75 (jump, spike x3): survives [-73, +77] ms
- beat 125.5 (jump, spike x3): survives [-73, +77] ms
- beat 86 (jump, spike x3): survives [-73, +80] ms

### Verdicts

- PASS: skilled median 26 (target skilled median 20..70): PASS

### Tuning notes for the level designer

- Cues where a judged OK input (+-125 ms) can already kill: beat 146.25 (spike x3, window [-70, +75] ms); beat 155 (spike x6, window [-70, +75] ms); beat 148.75 (spike x3, window [-70, +75] ms); beat 157.5 (spike x3, window [-70, +75] ms). For the first one, the landing needs about 0.62 tiles more room for early inputs and 0.56 for late ones (or move the obstacle a tile).

## OVERCLOCK (`overclock`, INSANE)

84.6 s at 156 bpm, 155 press cues (204 judged edges, 4 of them optional style cues), 763 objects.

Deaths in the first 15% of the level: novice 88%, casual 52%, skilled 13%, expert 8%.

### Per tier


| tier | clear% | quit% | never% | attempts p25 / median / p75 | deaths | judge perfect / great / ok / miss / off (%) | median max combo (p90) | ranks S+ / S / A / B / C |
| --- | ---: | ---: | ---: | --- | ---: | --- | --- | --- |
| novice | 0.0 | 0.0 | 100.0 | 251 / >250 / 251 | 15000 | 38.9 / 32.6 / 24.0 / 4.5 / 3.8 | 9 (20) | 0 / 0 / 0 / 0 / 0 |
| casual | 0.0 | 0.0 | 100.0 | 251 / >250 / 251 | 15000 | 46.3 / 37.3 / 15.0 / 1.4 / 0.6 | 21 (49) | 0 / 0 / 0 / 0 / 0 |
| skilled | 100.0 | 0.0 | 0.0 | 34 / 43 / 58 | 2577 | 70.8 / 25.3 / 3.1 / 0.8 / 0.1 | 69 (144) | 0 / 43 / 17 / 0 / 0 |
| expert | 100.0 | 0.0 | 0.0 | 9 / 12 / 19 | 779 | 90.4 / 7.1 / 1.8 / 0.7 / 0.1 | 76 (161) | 21 / 39 / 0 / 0 / 0 |

Progress over attempts (mean share of the level reached, cleared, still playing):

| attempt | novice progress / cleared / active | casual progress / cleared / active | skilled progress / cleared / active | expert progress / cleared / active |
| ---: | --- | --- | --- | --- |
| 1 | 4% / 0% / 100% | 6% / 0% / 100% | 11% / 0% / 100% | 21% / 0% / 100% |
| 2 | 5% / 0% / 100% | 8% / 0% / 100% | 18% / 0% / 100% | 33% / 2% / 100% |
| 3 | 6% / 0% / 100% | 10% / 0% / 100% | 24% / 0% / 100% | 43% / 3% / 98% |
| 5 | 8% / 0% / 100% | 13% / 0% / 100% | 35% / 0% / 100% | 57% / 8% / 93% |
| 10 | 11% / 0% / 100% | 17% / 0% / 100% | 50% / 0% / 100% | 80% / 38% / 73% |
| 20 | 14% / 0% / 100% | 24% / 0% / 100% | 75% / 8% / 92% | 97% / 75% / 25% |
| 40 | 17% / 0% / 100% | 30% / 0% / 100% | 92% / 43% / 57% | 100% / 100% / 0% |
| 80 | 21% / 0% / 100% | 36% / 0% / 100% | 100% / 97% / 3% | 100% / 100% / 0% |
| 120 | 23% / 0% / 100% | 40% / 0% / 100% | 100% / 100% / 0% | 100% / 100% / 0% |
| 200 | 25% / 0% / 100% | 45% / 0% / 100% | 100% / 100% / 0% | 100% / 100% / 0% |

### Death heatmap

4-beat buckets, beat 0 at the left, ruler `|` every 16 beats. Shade is relative to the busiest bucket in that tier (` ` none ... `@` busiest).

```
         |   |   |   |   |   |   |   |   |   |   |   |   |   |   |
novice     *%.%+:@--.                                             
casual     .:.=:.@==::...-.:....                                  
skilled    :....::::.....@+@-**+=.....    ..     =--: : ..  .     
expert     .  .....:.. . %-@:+#=-    .           =-:: . :..       
```

### Sections (share of all deaths in the tier)

| section | beats | novice | casual | skilled | expert |
| --- | --- | ---: | ---: | ---: | ---: |
| INTRO (intro) | 0-32 | 64% | 25% | 9% | 6% |
| BUILD (build) | 32-64 | 36% | 54% | 11% | 8% |
| DROP (drop) | 64-112 | 0% | 21% | 55% | 59% |
| BREAK (break) | 112-128 | 0% | 0% | 2% | 2% |
| BUILD 2 (build) | 128-144 | 0% | 0% | 2% | 2% |
| FAKE-OUT (break) | 144-160 | 0% | 0% | 1% | 1% |
| DROP 2 (drop) | 160-208 | 0% | 0% | 20% | 22% |
| OUTRO (outro) | 208-224 | 0% | 0% | 0% | 1% |

### Frustration spikes (top 5 per tier)

A spike is a cue that causes more than 15% of all deaths in its tier. Flagged rows are marked.

- **novice**: beat 22 (spike at beat 22.5, x 90.5) 12%, spike 100%; beat 14 (saw at beat 14.5, x 58.0) 11%, saw 100%; beat 33 (spike at beat 33.1875, x 133.2) 10%, spike 100%; beat 24.5 (spike at beat 24.75, x 100.0) 8%, spike 100%; beat 34 (spike at beat 34.1875, x 137.6) 5%, spike 100%
- **casual**: beat 33 (spike at beat 33.1875, x 133.2) 12%, spike 100%; beat 22 (spike at beat 22.5, x 90.5) 6%, spike 100%; beat 34 (spike at beat 34.1875, x 137.6) 5%, spike 100%; beat 49.5 (block at beat 50.5, x 209.4) 5%, crash 67%, fall 33%; beat 35 (spike at beat 35.1875, x 142.0) 3%, spike 100%
- **skilled**: beat 64 (spike at beat 64.5, x 271.4) 4%, spike 100%; beat 69.5 (spike at beat 70, x 300.0) 3%, spike 100%; beat 65 (spike at beat 65, x 274.0) 3%, spike 100%; beat 83 (spike at beat 83.25, x 368.9) 3%, spike 100%; beat 81.5 (spike at beat 81.75, x 361.1) 3%, spike 100%
- **expert**: beat 64 (spike at beat 64.5, x 271.4) 4%, spike 100%; beat 86 (spike at beat 86.25, x 384.5) 4%, spike 100%; beat 74.5 (spike at beat 74.5, x 323.4) 4%, spike 100%; beat 65 (spike at beat 65, x 274.0) 4%, spike 100%; beat 73.5 (spike at beat 73.5, x 318.2) 4%, spike 100%

### Per-cue judgement (worst cues by MISS share)

Share of judgements on that cue that were MISS (its press or release was outside the OK window, or it was lapse-missed). Top three per tier.

- **novice**: beat 71.5 (spike x8) 100.0%; beat 68.75 (no object (cue only)) 50.0%; beat 69 (spike) 40.0%
- **casual**: beat 136 (pulse, block) 100.0%; beat 123.5 (spike x9) 50.0%; beat 129 (pit) 33.3%
- **skilled**: beat 161.5 (block x12) 6.3%; beat 210 (spike) 5.9%; beat 77.5 (spike x2) 5.4%
- **expert**: beat 210 (spike) 6.2%; beat 187.5 (spike x12) 5.5%; beat 196 (ring x2, pit) 5.1%

### Boredom zones (more than 8 beats with no cue)

None.

### Cue fairness (window narrower than a judged OK input)

A judged OK input (+-125 ms) that dies means the judgement promises something the level does not deliver. Listed narrowest first.

- beat 180 (jet, spike x12): survives [-72, +56] ms
- beat 188 (jet, spike x12): survives [-70, +59] ms
- beat 81.5 (jet, spike x12): survives [-75, +62] ms
- beat 181.5 (jet, spike x12, block): survives [-70, +80] ms
- beat 119.5 (flip, spike x9): survives [-107, +71] ms
- beat 89 (jet, spike x12): survives [-72, +77] ms
- beat 92 (jet, spike x12): survives [-72, +77] ms
- beat 189.5 (jet, spike x12, block): survives [-72, +82] ms
- beat 196 (ring, ring x2, pit): survives [-72, +82] ms
- beat 83 (jet, spike x12): survives [-73, +77] ms
- beat 86 (jet, spike x12): survives [-73, +77] ms
- beat 93.5 (jet, spike x12): survives [-73, +76] ms

### Verdicts

- PASS: skilled median 43 (target skilled median 40..150): PASS
- PASS: expert median 12 (target expert median <= 40): PASS

### Tuning notes for the level designer

- Cues where a judged OK input (+-125 ms) can already kill: beat 180 (spike x12, window [-72, +56] ms); beat 188 (spike x12, window [-70, +59] ms); beat 81.5 (spike x12, window [-75, +62] ms); beat 181.5 (spike x12, block, window [-70, +80] ms). For the first one, the landing needs about 0.77 tiles more room for early inputs and 1.00 for late ones (or move the obstacle a tile).

## FINAL FREQUENCY (`final-frequency`, INSANE)

93.7 s at 164 bpm, 180 press cues (214 judged edges, 4 of them optional style cues), 848 objects.

Deaths in the first 15% of the level: novice 96%, casual 71%, skilled 9%, expert 10%.

### Per tier


| tier | clear% | quit% | never% | attempts p25 / median / p75 | deaths | judge perfect / great / ok / miss / off (%) | median max combo (p90) | ranks S+ / S / A / B / C |
| --- | ---: | ---: | ---: | --- | ---: | --- | --- | --- |
| novice | 0.0 | 0.0 | 100.0 | 251 / >250 / 251 | 15000 | 39.8 / 32.7 / 23.8 / 3.7 / 3.5 | 6 (17) | 0 / 0 / 0 / 0 / 0 |
| casual | 0.0 | 0.0 | 100.0 | 251 / >250 / 251 | 15000 | 46.4 / 37.9 / 14.6 / 1.1 / 0.5 | 17 (37) | 0 / 0 / 0 / 0 / 0 |
| skilled | 100.0 | 0.0 | 0.0 | 63 / 94 / 147 | 6068 | 71.7 / 25.7 / 2.1 / 0.5 / 0.0 | 109 (171) | 0 / 46 / 14 / 0 / 0 |
| expert | 100.0 | 0.0 | 0.0 | 12 / 15 / 18 | 871 | 92.0 / 6.1 / 1.5 / 0.5 / 0.0 | 110 (178) | 30 / 30 / 0 / 0 / 0 |

Progress over attempts (mean share of the level reached, cleared, still playing):

| attempt | novice progress / cleared / active | casual progress / cleared / active | skilled progress / cleared / active | expert progress / cleared / active |
| ---: | --- | --- | --- | --- |
| 1 | 4% / 0% / 100% | 5% / 0% / 100% | 7% / 0% / 100% | 15% / 0% / 100% |
| 2 | 5% / 0% / 100% | 6% / 0% / 100% | 12% / 0% / 100% | 25% / 0% / 100% |
| 3 | 6% / 0% / 100% | 8% / 0% / 100% | 17% / 0% / 100% | 34% / 0% / 100% |
| 5 | 7% / 0% / 100% | 10% / 0% / 100% | 27% / 0% / 100% | 53% / 0% / 100% |
| 10 | 9% / 0% / 100% | 13% / 0% / 100% | 46% / 0% / 100% | 81% / 17% / 88% |
| 20 | 12% / 0% / 100% | 17% / 0% / 100% | 68% / 2% / 98% | 98% / 83% / 18% |
| 40 | 14% / 0% / 100% | 24% / 0% / 100% | 85% / 8% / 92% | 100% / 100% / 0% |
| 80 | 16% / 0% / 100% | 34% / 0% / 100% | 94% / 43% / 57% | 100% / 100% / 0% |
| 120 | 17% / 0% / 100% | 37% / 0% / 100% | 97% / 65% / 35% | 100% / 100% / 0% |
| 200 | 19% / 0% / 100% | 43% / 0% / 100% | 100% / 98% / 2% | 100% / 100% / 0% |

### Death heatmap

4-beat buckets, beat 0 at the left, ruler `|` every 16 beats. Shade is relative to the busiest bucket in that tier (` ` none ... `@` busiest).

```
         |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   |   | 
novice     +@ .*:::.                                                       
casual     :% .@-+*--:...  . . .                                           
skilled    .. ........... :=.:.......................:...@+=--::...        
expert     -: :=::-=-:-:: :#.-::::::::-::::=:--::-:=:*=.-@@%**--::.- ..    
```

### Sections (share of all deaths in the tier)

| section | beats | novice | casual | skilled | expert |
| --- | --- | ---: | ---: | ---: | ---: |
| INTRO (intro) | 0-32 | 83% | 47% | 6% | 7% |
| BUILD (build) | 32-64 | 17% | 43% | 12% | 12% |
| DROP 1 (drop) | 64-112 | 0% | 9% | 18% | 16% |
| BREAK (break) | 112-128 | 0% | 1% | 4% | 5% |
| BOSS PHASE 1 (drop) | 128-192 | 0% | 0% | 19% | 27% |
| BOSS PHASE 2 (drop) | 192-236 | 0% | 0% | 40% | 32% |
| SILENCE (break) | 236-240 | 0% | 0% | 0% | 0% |
| FINISHER (drop) | 240-248 | 0% | 0% | 0% | 1% |
| VICTORY (outro) | 248-288 | 0% | 0% | 0% | 0% |

### Frustration spikes (top 5 per tier)

A spike is a cue that causes more than 15% of all deaths in its tier. Flagged rows are marked.

- **novice**: beat 11.5 (spike at beat 12, x 48.5) 17% **flagged**, spike 100%; beat 15 (spike at beat 15.5, x 62.5) 14%, spike 100%; beat 24 (spike at beat 24.5, x 98.5) 9%, spike 100%; beat 9 (spike at beat 9.5, x 37.5) 8%, spike 100%; beat 25.25 (spike at beat 25.75, x 103.5) 7%, spike 100%
- **casual**: beat 15 (spike at beat 15.5, x 62.5) 8%, spike 100%; beat 25.25 (spike at beat 25.75, x 103.5) 7%, spike 100%; beat 11.5 (spike at beat 12, x 48.5) 7%, spike 100%; beat 24 (spike at beat 24.5, x 98.5) 7%, spike 100%; beat 34.25 (spike at beat 34.75, x 139.5) 5%, spike 100%
- **skilled**: beat 194 (bolt at beat 195.5, x 828.9) 9%, bolt 74%, spike 26%; beat 198 (bolt at beat 199.5, x 847.3) 6%, bolt 78%, spike 22%; beat 72.5 (spike at beat 72.75, x 304.4) 4%, spike 100%; beat 202 (bolt at beat 203.5, x 865.7) 4%, bolt 79%, spike 21%; beat 206 (bolt at beat 207.5, x 884.1) 4%, bolt 79%, spike 21%
- **expert**: beat 72.5 (spike at beat 72.75, x 304.4) 4%, spike 100%; beat 194 (bolt at beat 195.5, x 828.9) 4%, bolt 68%, spike 32%; beat 198 (bolt at beat 199.5, x 847.3) 4%, bolt 73%, spike 27%; beat 202 (bolt at beat 203.5, x 865.7) 3%, bolt 56%, spike 44%; beat 206 (bolt at beat 207.5, x 884.1) 3%, bolt 70%, spike 30%

### Per-cue judgement (worst cues by MISS share)

Share of judgements on that cue that were MISS (its press or release was outside the OK window, or it was lapse-missed). Top three per tier.

- **novice**: beat 78.5 (spike x3) 100.0%; beat 79.5 (no object (cue only)) 100.0%; beat 65.5 (no object (cue only)) 71.4%
- **casual**: beat 135 (bolt) 66.7%; beat 130 (bolt) 33.3%; beat 70.5 (spike x11) 20.2%
- **skilled**: beat 247 (ring, spike) 10.6%; beat 70.5 (spike x11) 10.2%; beat 240 (ring x2, spike) 7.6%
- **expert**: beat 70.5 (spike x11) 10.9%; beat 234.5 (spike x14, bolt x2) 5.3%; beat 202.5 (spike x14, bolt x2) 4.7%

### Boredom zones (more than 8 beats with no cue)

None.

### Cue fairness (window narrower than a judged OK input)

A judged OK input (+-125 ms) that dies means the judgement promises something the level does not deliver. Listed narrowest first.

- beat 192 (jet, beatblock, spike x5): survives [-91, +68] ms
- beat 72.5 (jet, spike x12): survives [-70, +130] ms
- beat 187.25 (jump, beatblock): survives [-89, +77] ms
- beat 15 (jump, spike x2): survives [-79, +83] ms
- beat 25.25 (jump, spike x2): survives [-79, +83] ms
- beat 35.5 (jump, spike x4): survives [-79, +83] ms
- beat 40.5 (jump, spike x2): survives [-79, +83] ms
- beat 45.5 (jump, spike x2): survives [-79, +83] ms
- beat 169 (jump, spike x2): survives [-79, +79] ms
- beat 179.25 (jump, bolt, spike x2): survives [-79, +83] ms
- beat 185 (jump, spike x2): survives [-83, +79] ms
- beat 189.5 (jump, beatblock): survives [-237, +79] ms

### Verdicts

- PASS: skilled median 94 (target skilled median 60..200): PASS
- PASS: expert median 15 (target expert median <= 60): PASS

### Tuning notes for the level designer

- Cues where a judged OK input (+-125 ms) can already kill: beat 192 (beatblock, spike x5, window [-91, +68] ms); beat 72.5 (spike x12, window [-70, +130] ms); beat 187.25 (beatblock, window [-89, +77] ms); beat 15 (spike x2, window [-79, +83] ms). For the first one, the landing needs about 0.42 tiles more room for early inputs and 0.72 for late ones (or move the obstacle a tile).

## AFTERHOURS (`afterhours`, NORMAL)

106.5 s at 124 bpm, 101 press cues (112 judged edges, 34 of them optional style cues), 122 objects.

Deaths in the first 15% of the level: novice 19% (ok), casual 14% (ok), skilled 12% (ok), expert 7% (ok).

### Per tier


| tier | clear% | quit% | never% | attempts p25 / median / p75 | deaths | judge perfect / great / ok / miss / off (%) | median max combo (p90) | ranks S+ / S / A / B / C |
| --- | ---: | ---: | ---: | --- | ---: | --- | --- | --- |
| novice | 100.0 | 0.0 | 0.0 | 33 / 39 / 49 | 2434 | 36.3 / 30.6 / 25.2 / 7.9 / 6.5 | 16 (33) | 0 / 0 / 0 / 53 / 7 |
| casual | 100.0 | 0.0 | 0.0 | 7 / 10 / 11 | 537 | 42.3 / 32.3 / 20.6 / 4.8 / 3.9 | 25 (51) | 0 / 0 / 5 / 54 / 1 |
| skilled | 100.0 | 0.0 | 0.0 | 1 / 2 / 4 | 111 | 63.3 / 27.7 / 7.3 / 1.8 / 1.3 | 50 (99) | 0 / 14 / 45 / 1 / 0 |
| expert | 100.0 | 0.0 | 0.0 | 1 / 1 / 2 | 30 | 78.5 / 15.1 / 5.5 / 1.0 / 0.8 | 64 (107) | 6 / 40 / 14 / 0 / 0 |

Progress over attempts (mean share of the level reached, cleared, still playing):

| attempt | novice progress / cleared / active | casual progress / cleared / active | skilled progress / cleared / active | expert progress / cleared / active |
| ---: | --- | --- | --- | --- |
| 1 | 9% / 0% / 100% | 18% / 0% / 100% | 60% / 32% / 100% | 76% / 62% / 100% |
| 2 | 15% / 0% / 100% | 31% / 2% / 100% | 81% / 53% / 68% | 95% / 88% / 38% |
| 3 | 20% / 0% / 100% | 40% / 3% / 98% | 90% / 72% / 47% | 100% / 100% / 12% |
| 5 | 26% / 0% / 100% | 59% / 13% / 93% | 97% / 90% / 20% | 100% / 100% / 0% |
| 10 | 42% / 0% / 100% | 91% / 67% / 52% | 100% / 100% / 0% | 100% / 100% / 0% |
| 20 | 63% / 0% / 100% | 99% / 95% / 5% | 100% / 100% / 0% | 100% / 100% / 0% |
| 40 | 92% / 53% / 50% | 100% / 100% / 0% | 100% / 100% / 0% | 100% / 100% / 0% |
| 80 | 100% / 100% / 0% | 100% / 100% / 0% | 100% / 100% / 0% | 100% / 100% / 0% |
| 120 | 100% / 100% / 0% | 100% / 100% / 0% | 100% / 100% / 0% | 100% / 100% / 0% |
| 200 | 100% / 100% / 0% | 100% / 100% / 0% | 100% / 100% / 0% | 100% / 100% / 0% |

### Death heatmap

4-beat buckets, beat 0 at the left, ruler `|` every 16 beats. Shade is relative to the busiest bucket in that tier (` ` none ... `@` busiest).

```
         |   |   |   |   |   |   |   |   |   |   |   |   |   |   |
novice     +++=@* +@=%%%- -+.**=-*++--++-:....:. =-::: -:::.      
casual     =--=@: %%+##@- :+:#++-*+*:*+=- :..::. ==:=:.:-=.-      
skilled    ==. == +--%-*= .. -+*==%=-+-*   - --. ++-  .-@-.=      
expert      -  -  -- -@@-    *--- - -* -    ---     -  --- -      
```

### Sections (share of all deaths in the tier)

| section | beats | novice | casual | skilled | expert |
| --- | --- | ---: | ---: | ---: | ---: |
| INTRO (intro) | 0-32 | 19% | 14% | 12% | 7% |
| GROOVE (verse) | 32-64 | 26% | 26% | 22% | 33% |
| RISE (build) | 64-80 | 5% | 5% | 2% | 0% |
| DROP (drop) | 80-128 | 30% | 31% | 35% | 33% |
| DRIFT (break) | 128-160 | 6% | 5% | 6% | 10% |
| DROP 2 (drop) | 160-192 | 11% | 13% | 18% | 10% |
| DAWN (outro) | 192-224 | 3% | 5% | 5% | 7% |

### Frustration spikes (top 5 per tier)

A spike is a cue that causes more than 15% of all deaths in its tier. Flagged rows are marked.

- **novice**: beat 82 (spike at beat 82.5, x 331.0) 4%, spike 100%; beat 30 (fall near: pit) 3%, fall 100%; beat 12 (spike at beat 12.5, x 50.0) 3%, spike 100%; beat 38 (spike at beat 38.5, x 154.0) 3%, spike 100%; beat 56 (spike at beat 56.5, x 226.0) 3%, spike 100%
- **casual**: beat 38 (spike at beat 38.5, x 154.0) 4%, spike 100%; beat 82 (spike at beat 82.5, x 331.0) 4%, spike 100%; beat 114 (spike at beat 114.5, x 471.8) 3%, spike 100%; beat 26 (spike at beat 26.5, x 106.0) 3%, spike 100%; beat 42 (spike at beat 42.5, x 170.0) 3%, spike 100%
- **skilled**: beat 190 (spike at beat 190.5, x 799.5) 6%, spike 100%; beat 50 (spike at beat 50.5, x 202.0) 5%, spike 100%; beat 56 (spike at beat 56.5, x 226.0) 5%, spike 100%; beat 90 (spike at beat 90.5, x 366.2) 5%, spike 100%; beat 38 (spike at beat 38.5, x 154.0) 4%, spike 100%
- **expert**: beat 52 (fall near: pit) 7%, fall 100%; beat 56 (spike at beat 56.5, x 226.0) 7%, spike 100%; beat 82 (spike at beat 82.5, x 331.0) 7%, spike 100%; beat 114 (spike at beat 114.5, x 471.8) 7%, spike 100%; beat 12 (spike at beat 12.5, x 50.0) 3%, spike 100%

### Per-cue judgement (worst cues by MISS share)

Share of judgements on that cue that were MISS (its press or release was outside the OK window, or it was lapse-missed). Top three per tier.

- **novice**: beat 131 (spike x2) 38.6%; beat 198 (spike) 34.3%; beat 194 (spike) 29.8%
- **casual**: beat 131 (spike x2) 19.6%; beat 194 (spike) 18.8%; beat 129 (spike) 17.9%
- **skilled**: beat 202 (spike) 9.5%; beat 190 (spike) 6.8%; beat 141 (spike x2) 5.5%
- **expert**: beat 176 (spike) 4.7%; beat 149 (spike x2) 4.5%; beat 145 (spike x2) 4.5%

### Boredom zones (more than 8 beats with no cue)

None.

### Cue fairness (window narrower than a judged OK input)

A judged OK input (+-125 ms) that dies means the judgement promises something the level does not deliver. Listed narrowest first.

None.

### Verdicts

- PASS: casual median 10 (target casual median <= 15): PASS

### Tuning notes for the level designer

- No flagged spikes, no OK-unfair cues and no target misses at these settings.
