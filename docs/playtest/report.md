# Playtest report

Generated 2026-12-03 by `npx tsx scripts/playtest.ts --level <id> --players 300 --jobs 4 --ablate (one run per level, merged)` (engine full sim, players 300, attempts 200, seed 1). Do not edit by hand: rerun the command after a level or model change.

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
- Closed-loop steering: in jet and zig, 60% to 78% of the steered edges were re-timed by eye (per level and tier).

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

Also checked: no single cue causes more than 15% of a tier's deaths (unless it is the intended climax), no stretch of more than 8 beats without a cue outside intros and breaks, and on EASY and NORMAL levels fewer than 20% of deaths fall in the first 15% of the level.

Difficulty class: the registry `difficultyLabel` when it names a class; else the registry `difficulty` stars (1 EASY to 5 INSANE); else the order in `LEVELS`.

## Summary

| level | class | tier | clear% | quit% | median attempts (p25-p75) | S+ / S on clear | early deaths | top cue share | verdict |
| --- | --- | --- | ---: | ---: | --- | --- | ---: | ---: | --- |
| first-spark | EASY | novice | 100.0 | 0.0 | 20 (16-25) | 0% / 0% | 18% | 5% (b34) | PASS |
| first-spark | EASY | casual | 100.0 | 0.0 | 6 (4-8) | 0% / 0% | 16% | 5% (b82) | PASS |
| first-spark | EASY | skilled | 100.0 | 0.0 | 2 (1-2) | 0% / 5% | 12% | 7% (b34) | no target |
| first-spark | EASY | expert | 100.0 | 0.0 | 1 (1-2) | 0% / 23% | 11% | 7% (b92) | no target |
| chrome-heartbeat | NORMAL | novice | 3.3 | 0.0 | >200 (201-201) | 0% / 0% | 26% | 8% (b56) | no target |
| chrome-heartbeat | NORMAL | casual | 100.0 | 0.0 | 34 (28-41) | 0% / 0% | 16% | 6% (b56) | PASS |
| chrome-heartbeat | NORMAL | skilled | 100.0 | 0.0 | 4 (3-5) | 0% / 31% | 13% | 4% (b110.5) | no target |
| chrome-heartbeat | NORMAL | expert | 100.0 | 0.0 | 2 (2-3) | 16% / 70% | 14% | 6% (b110.5) | no target |
| voltage-alley | HARD | novice | 0.0 | 0.0 | >200 (201-201) | - | 18% | 6% (b65) | no target |
| voltage-alley | HARD | casual | 100.0 | 0.0 | 48 (41-55) | 0% / 0% | 9% | 4% (b65) | PASS |
| voltage-alley | HARD | skilled | 100.0 | 0.0 | 7 (5-10) | 0% / 30% | 6% | 4% (b121) | PASS |
| voltage-alley | HARD | expert | 100.0 | 0.0 | 3 (2-4) | 10% / 80% | 5% | 7% (b121) | no target |
| acid-rain | HARDER | novice | 0.0 | 0.0 | >200 (201-201) | - | 47% | 12% (b14) | no target |
| acid-rain | HARDER | casual | 0.0 | 0.0 | >200 (201-201) | - | 16% | 7% (b41) | no target |
| acid-rain | HARDER | skilled | 100.0 | 0.0 | 21 (15-30) | 0% / 24% | 7% | 5% (b58.5) | PASS |
| acid-rain | HARDER | expert | 100.0 | 0.0 | 8 (5-12) | 9% / 87% | 5% | 6% (b58.5) | no target |
| overclock | INSANE | novice | 0.0 | 0.0 | >200 (201-201) | - | 88% | 13% (b22) | no target |
| overclock | INSANE | casual | 0.0 | 0.0 | >200 (201-201) | - | 53% | 12% (b33) | no target |
| overclock | INSANE | skilled | 100.0 | 0.0 | 46 (34-60) | 0% / 72% | 12% | 4% (b65) | PASS |
| overclock | INSANE | expert | 100.0 | 0.0 | 10 (7-16) | 30% / 69% | 9% | 4% (b65) | PASS |

## FIRST SPARK (`first-spark`, EASY)

79.3 s at 118 bpm, 59 press cues (65 judged edges, 9 of them optional style cues), 86 objects.

Deaths in the first 15% of the level: novice 18% (ok), casual 16% (ok), skilled 12% (ok), expert 11% (ok).

### Per tier


| tier | clear% | quit% | never% | attempts p25 / median / p75 | deaths | judge perfect / great / ok / miss / off (%) | median max combo (p90) | ranks S+ / S / A / B / C |
| --- | ---: | ---: | ---: | --- | ---: | --- | --- | --- |
| novice | 100.0 | 0.0 | 0.0 | 16 / 20 / 25 | 5990 | 33.8 / 28.6 / 25.4 / 12.3 / 8.3 | 9 (21) | 0 / 0 / 0 / 116 / 184 |
| casual | 100.0 | 0.0 | 0.0 | 4 / 6 / 8 | 1519 | 40.1 / 30.0 / 21.2 / 8.7 / 5.1 | 14 (34) | 0 / 0 / 4 / 247 / 49 |
| skilled | 100.0 | 0.0 | 0.0 | 1 / 2 / 2 | 261 | 57.2 / 27.4 / 10.7 / 4.7 / 1.7 | 30 (50) | 0 / 14 / 158 / 128 / 0 |
| expert | 100.0 | 0.0 | 0.0 | 1 / 1 / 2 | 110 | 72.1 / 17.0 / 7.5 / 3.4 / 0.9 | 45 (57) | 1 / 68 / 225 / 6 / 0 |

Progress over attempts (mean share of the level reached, cleared, still playing):

| attempt | novice progress / cleared / active | casual progress / cleared / active | skilled progress / cleared / active | expert progress / cleared / active |
| ---: | --- | --- | --- | --- |
| 1 | 13% / 0% / 100% | 26% / 1% / 100% | 68% / 44% / 100% | 83% / 70% / 100% |
| 2 | 21% / 0% / 100% | 46% / 8% / 99% | 91% / 80% / 56% | 98% / 94% / 30% |
| 3 | 28% / 0% / 100% | 61% / 19% / 92% | 98% / 91% / 20% | 100% / 100% / 6% |
| 5 | 38% / 0% / 100% | 82% / 45% / 67% | 100% / 100% / 2% | 100% / 100% / 0% |
| 10 | 61% / 6% / 96% | 99% / 92% / 11% | 100% / 100% / 0% | 100% / 100% / 0% |
| 20 | 90% / 52% / 55% | 100% / 100% / 0% | 100% / 100% / 0% | 100% / 100% / 0% |
| 40 | 100% / 99% / 2% | 100% / 100% / 0% | 100% / 100% / 0% | 100% / 100% / 0% |
| 80 | 100% / 100% / 0% | 100% / 100% / 0% | 100% / 100% / 0% | 100% / 100% / 0% |
| 120 | 100% / 100% / 0% | 100% / 100% / 0% | 100% / 100% / 0% | 100% / 100% / 0% |
| 200 | 100% / 100% / 0% | 100% / 100% / 0% | 100% / 100% / 0% | 100% / 100% / 0% |

### Ablations (one parameter changed)

| variant | clear% | attempts p25 / median / p75 |
| --- | ---: | --- |
| casual | 100.0 | 4 / 6 / 8 |
| casual, no lapses | 100.0 | 2 / 3 / 4 |
| casual, SD halved | 100.0 | 2 / 3 / 5 |
| skilled | 100.0 | 1 / 2 / 2 |
| skilled, no lapses | 100.0 | 1 / 1 / 2 |
| skilled, open loop | 100.0 | 1 / 2 / 2 |
| skilled, learns from failures only | 100.0 | 1 / 2 / 2 |
| skilled, no fatigue | 100.0 | 1 / 2 / 2 |
| skilled, first sight anticipated | 100.0 | 1 / 1 / 2 |
| skilled, first sight by eye | 100.0 | 1 / 2 / 3 |

reading: casual median 6 -> 3 without lapses, -> 3 with timing SD halved; the larger lever here is about equal. Skilled median 2 -> 1 without lapses, -> 2 open loop (no steering by eye), -> 2 when it learns from failures only, -> 2 without fatigue, and 1 to 2 when every on-grid first-sight cue is anticipated or timed by eye.

### Death heatmap

4-beat buckets, beat 0 at the left, ruler `|` every 16 beats. Shade is relative to the busiest bucket in that tier (` ` none ... `@` busiest).

```
         |   |   |   |   |   |   |   |   |   |   |
novice     --*: -@:+ = %::=: -= :::- :.:.:.. :    
casual     ::*- -@.+ - %.:=: =- =.:- -.-.-.: -    
skilled    ::-: :@ : - @.... .: :.:- -:=.-:- -    
expert     ..-- .*.- - @ --. .= +..* ..=---  -    
```

### Sections (share of all deaths in the tier)

| section | beats | novice | casual | skilled | expert |
| --- | --- | ---: | ---: | ---: | ---: |
| INTRO (intro) | 0-32 | 22% | 19% | 15% | 13% |
| VERSE (verse) | 32-64 | 36% | 33% | 36% | 30% |
| BUILD (build) | 64-80 | 10% | 9% | 4% | 8% |
| DROP (drop) | 80-128 | 25% | 29% | 31% | 36% |
| BREAK (break) | 128-144 | 5% | 7% | 11% | 8% |
| OUTRO (outro) | 144-160 | 2% | 3% | 4% | 5% |

### Frustration spikes (top 5 per tier)

A spike is a cue that causes more than 15% of all deaths in its tier. Flagged rows are marked.

- **novice**: beat 34 (spike at beat 34.5, x 138.0) 5%, spike 100%; beat 50.5 (fall near: ring, pit) 4%, fall 100%; beat 30 (spike at beat 30.5, x 122.0) 4%, spike 100%; beat 82 (spike at beat 82.5, x 332.0) 4%, spike 100%; beat 8 (spike at beat 8.5, x 34.0) 4%, spike 100%
- **casual**: beat 82 (spike at beat 82.5, x 332.0) 5%, spike 100%; beat 92 (block at beat 92.5, x 380.0) 4%, crash 100%; beat 59 (spike at beat 59.5, x 238.0) 4%, spike 100%; beat 34 (spike at beat 34.5, x 138.0) 4%, spike 100%; beat 50.5 (fall near: ring, pit) 4%, fall 100%
- **skilled**: beat 34 (spike at beat 34.5, x 138.0) 7%, spike 100%; beat 59 (spike at beat 59.5, x 238.0) 6%, spike 100%; beat 121 (fall near: ring, pit) 5%, fall 100%; beat 58 (spike at beat 58.5, x 234.0) 5%, spike 100%; beat 105 (fall near: pit) 4%, fall 100%
- **expert**: beat 92 (block at beat 92.5, x 380.0) 7%, crash 100%; beat 105 (fall near: pit) 7%, fall 100%; beat 58 (spike at beat 58.5, x 234.0) 5%, spike 100%; beat 121 (fall near: ring, pit) 5%, fall 100%; beat 22 (block at beat 22.5, x 90.0) 5%, crash 100%

### Per-cue judgement (worst cues by MISS share)

Share of judgements on that cue that were MISS (its press or release was outside the OK window, or it was lapse-missed). Top three per tier.

- **novice**: beat 132 (block) 61.0%; beat 140 (block) 57.8%; beat 141 (no object (cue only)) 50.7%
- **casual**: beat 132 (block) 53.9%; beat 140 (block) 49.9%; beat 141 (no object (cue only)) 41.3%
- **skilled**: beat 132 (block) 39.5%; beat 140 (block) 34.7%; beat 138 (block) 34.7%
- **expert**: beat 130 (block) 30.5%; beat 138 (block) 28.9%; beat 132 (block) 28.8%

### Boredom zones (more than 8 beats with no cue)

None.

### Cue fairness (window narrower than a judged OK input)

A judged OK input (+-125 ms) that dies means the judgement promises something the level does not deliver. Listed narrowest first.

- beat 121 (ring, ring, pit): survives [-279, +120] ms

### Verdicts

- PASS: casual median 6 (target casual median <= 8): PASS
- PASS: novice median 20 (target novice median <= 25): PASS

### Tuning notes for the level designer

- Cues where a judged OK input (+-125 ms) can already kill: beat 121 (ring, pit, window [-279, +120] ms). For the first one, the landing needs about 0.00 tiles more room for early inputs and 0.04 for late ones (or move the obstacle a tile).

## CHROME HEARTBEAT (`chrome-heartbeat`, NORMAL)

88.1 s at 128 bpm, 113 press cues (113 judged edges, 3 of them optional style cues), 311 objects.

Deaths in the first 15% of the level: novice 26% (over 20%), casual 16% (ok), skilled 13% (ok), expert 14% (ok).

### Per tier


| tier | clear% | quit% | never% | attempts p25 / median / p75 | deaths | judge perfect / great / ok / miss / off (%) | median max combo (p90) | ranks S+ / S / A / B / C |
| --- | ---: | ---: | ---: | --- | ---: | --- | --- | --- |
| novice | 3.3 | 0.0 | 96.7 | 201 / >200 / 201 | 59788 | 37.6 / 31.9 / 24.6 / 6.0 / 4.5 | 14 (31) | 0 / 0 / 0 / 7 / 3 |
| casual | 100.0 | 0.0 | 0.0 | 28 / 34 / 41 | 10042 | 44.6 / 34.9 / 17.3 / 3.2 / 2.1 | 26 (61) | 0 / 0 / 48 / 252 / 0 |
| skilled | 100.0 | 0.0 | 0.0 | 3 / 4 / 5 | 1031 | 64.1 / 27.5 / 6.5 / 1.9 / 1.1 | 47 (101) | 0 / 94 / 203 / 3 / 0 |
| expert | 100.0 | 0.0 | 0.0 | 2 / 2 / 3 | 402 | 81.3 / 13.3 / 4.2 / 1.1 / 0.7 | 66 (110) | 48 / 209 / 43 / 0 / 0 |

Progress over attempts (mean share of the level reached, cleared, still playing):

| attempt | novice progress / cleared / active | casual progress / cleared / active | skilled progress / cleared / active | expert progress / cleared / active |
| ---: | --- | --- | --- | --- |
| 1 | 7% / 0% / 100% | 12% / 0% / 100% | 33% / 3% / 100% | 53% / 25% / 100% |
| 2 | 10% / 0% / 100% | 18% / 0% / 100% | 56% / 17% / 97% | 84% / 65% / 75% |
| 3 | 13% / 0% / 100% | 24% / 0% / 100% | 74% / 40% / 83% | 94% / 84% / 35% |
| 5 | 17% / 0% / 100% | 31% / 0% / 100% | 91% / 75% / 40% | 100% / 99% / 5% |
| 10 | 23% / 0% / 100% | 47% / 0% / 100% | 99% / 98% / 4% | 100% / 100% / 0% |
| 20 | 31% / 0% / 100% | 68% / 9% / 92% | 100% / 100% / 0% | 100% / 100% / 0% |
| 40 | 44% / 0% / 100% | 96% / 73% / 28% | 100% / 100% / 0% | 100% / 100% / 0% |
| 80 | 58% / 0% / 100% | 100% / 100% / 0% | 100% / 100% / 0% | 100% / 100% / 0% |
| 120 | 64% / 0% / 100% | 100% / 100% / 0% | 100% / 100% / 0% | 100% / 100% / 0% |
| 200 | 77% / 3% / 97% | 100% / 100% / 0% | 100% / 100% / 0% | 100% / 100% / 0% |

### Ablations (one parameter changed)

| variant | clear% | attempts p25 / median / p75 |
| --- | ---: | --- |
| casual | 100.0 | 28 / 34 / 41 |
| casual, no lapses | 100.0 | 14 / 17 / 20 |
| casual, SD halved | 100.0 | 8 / 11 / 15 |
| skilled | 100.0 | 3 / 4 / 5 |
| skilled, no lapses | 100.0 | 2 / 3 / 4 |
| skilled, open loop | 100.0 | 3 / 4 / 5 |
| skilled, learns from failures only | 100.0 | 3 / 4 / 5 |
| skilled, no fatigue | 100.0 | 3 / 4 / 5 |
| skilled, first sight anticipated | 100.0 | 1 / 2 / 3 |
| skilled, first sight by eye | 100.0 | 4 / 6 / 8 |

reading: casual median 34 -> 17 without lapses, -> 11 with timing SD halved; the larger lever here is timing SD. Skilled median 4 -> 3 without lapses, -> 4 open loop (no steering by eye), -> 4 when it learns from failures only, -> 4 without fatigue, and 2 to 6 when every on-grid first-sight cue is anticipated or timed by eye.

### Death heatmap

4-beat buckets, beat 0 at the left, ruler `|` every 16 beats. Shade is relative to the busiest bucket in that tier (` ` none ... `@` busiest).

```
         |   |   |   |   |   |   |   |   |   |   |   |   |
novice     ---=.+==*.*:@::...::.... .-...                 
casual     :-:-.-=-=.+:@-::-:::::::..%=-: . ....: .. .    
skilled    :-.=.-+=:.=.=+:---.. .:=.:@=+- . ....= ....    
expert     :::= --+- = :+::--  . :=.:@-== : ..:--  :  .   
```

### Sections (share of all deaths in the tier)

| section | beats | novice | casual | skilled | expert |
| --- | --- | ---: | ---: | ---: | ---: |
| INTRO (intro) | 0-32 | 26% | 16% | 13% | 14% |
| VERSE (verse) | 32-64 | 45% | 32% | 28% | 24% |
| BUILD (build) | 64-80 | 7% | 9% | 11% | 12% |
| DROP (drop) | 80-128 | 21% | 33% | 35% | 32% |
| BREAK (break) | 128-144 | 1% | 2% | 3% | 3% |
| DROP 2 (drop) | 144-176 | 1% | 6% | 10% | 13% |
| OUTRO (outro) | 176-192 | 0% | 1% | 1% | 1% |

### Frustration spikes (top 5 per tier)

A spike is a cue that causes more than 15% of all deaths in its tier. Flagged rows are marked.

- **novice**: beat 56 (pulse at beat 56, x 225.6) 8%, pulse 100%; beat 42 (spike at beat 42.5, x 170.5) 7%, spike 100%; beat 50 (spike at beat 50.5, x 202.5) 6%, spike 100%; beat 30 (saw at beat 30.5, x 122.0) 6%, saw 100%; beat 58 (pulse at beat 58, x 233.6) 5%, pulse 100%
- **casual**: beat 56 (pulse at beat 56, x 225.6) 6%, pulse 100%; beat 58 (pulse at beat 58, x 233.6) 4%, pulse 100%; beat 113 (spike at beat 113.1875, x 472.7) 3%, spike 100%; beat 42 (spike at beat 42.5, x 170.5) 3%, spike 100%; beat 110.5 (spike at beat 112.8125, x 470.9) 3%, spike 100%
- **skilled**: beat 110.5 (spike at beat 112.8125, x 470.9) 4%, spike 100%; beat 62 (spike at beat 62.5, x 249.5) 3%, spike 100%; beat 113 (spike at beat 113.1875, x 472.7) 3%, spike 100%; beat 102 (spike at beat 102.5, x 423.0) 2%, spike 100%; beat 114 (spike at beat 114.1875, x 477.3) 2%, spike 100%
- **expert**: beat 110.5 (spike at beat 112.8125, x 470.9) 6%, spike 100%; beat 62 (spike at beat 62.5, x 249.5) 4%, spike 100%; beat 126 (spike at beat 126.1875, x 532.5) 3%, spike 100%; beat 37 (spike at beat 37.5, x 149.5) 3%, spike 100%; beat 102 (spike at beat 102.5, x 423.0) 3%, spike 100%

### Per-cue judgement (worst cues by MISS share)

Share of judgements on that cue that were MISS (its press or release was outside the OK window, or it was lapse-missed). Top three per tier.

- **novice**: beat 181 (spike) 50.0%; beat 178 (spike) 45.5%; beat 161 (pit) 44.6%
- **casual**: beat 178 (spike) 25.4%; beat 181 (spike) 22.7%; beat 146 (ring, spike x2) 18.8%
- **skilled**: beat 178 (spike) 7.1%; beat 161 (pit) 6.4%; beat 163.5 (block, pulse) 5.9%
- **expert**: beat 126 (spike x9) 3.1%; beat 159 (spike, block) 3.1%; beat 134 (spike) 3.0%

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

72.4 s at 136 bpm, 103 press cues (131 judged edges, 2 of them optional style cues), 332 objects.

Deaths in the first 15% of the level: novice 18%, casual 9%, skilled 6%, expert 5%.

### Per tier


| tier | clear% | quit% | never% | attempts p25 / median / p75 | deaths | judge perfect / great / ok / miss / off (%) | median max combo (p90) | ranks S+ / S / A / B / C |
| --- | ---: | ---: | ---: | --- | ---: | --- | --- | --- |
| novice | 0.0 | 0.0 | 100.0 | 201 / >200 / 201 | 60000 | 37.2 / 31.5 / 24.8 / 6.5 / 3.3 | 15 (34) | 0 / 0 / 0 / 0 / 0 |
| casual | 100.0 | 0.0 | 0.0 | 41 / 48 / 55 | 14132 | 44.8 / 34.5 / 17.1 / 3.6 / 1.0 | 32 (66) | 0 / 0 / 74 / 226 / 0 |
| skilled | 100.0 | 0.0 | 0.0 | 5 / 7 / 10 | 1927 | 65.7 / 26.2 / 6.0 / 2.2 / 0.5 | 51 (91) | 0 / 91 / 209 / 0 / 0 |
| expert | 100.0 | 0.0 | 0.0 | 2 / 3 / 4 | 665 | 83.9 / 10.9 / 3.7 / 1.5 / 0.3 | 73 (120) | 29 / 240 / 31 / 0 / 0 |

Progress over attempts (mean share of the level reached, cleared, still playing):

| attempt | novice progress / cleared / active | casual progress / cleared / active | skilled progress / cleared / active | expert progress / cleared / active |
| ---: | --- | --- | --- | --- |
| 1 | 9% / 0% / 100% | 14% / 0% / 100% | 30% / 0% / 100% | 53% / 19% / 100% |
| 2 | 13% / 0% / 100% | 20% / 0% / 100% | 47% / 4% / 100% | 76% / 39% / 81% |
| 3 | 15% / 0% / 100% | 24% / 0% / 100% | 61% / 14% / 96% | 89% / 61% / 61% |
| 5 | 19% / 0% / 100% | 32% / 0% / 100% | 81% / 33% / 78% | 98% / 90% / 22% |
| 10 | 25% / 0% / 100% | 48% / 0% / 100% | 97% / 81% / 27% | 100% / 100% / 0% |
| 20 | 36% / 0% / 100% | 67% / 1% / 99% | 100% / 100% / 0% | 100% / 100% / 0% |
| 40 | 49% / 0% / 100% | 90% / 25% / 78% | 100% / 100% / 0% | 100% / 100% / 0% |
| 80 | 61% / 0% / 100% | 100% / 100% / 0% | 100% / 100% / 0% | 100% / 100% / 0% |
| 120 | 69% / 0% / 100% | 100% / 100% / 0% | 100% / 100% / 0% | 100% / 100% / 0% |
| 200 | 81% / 0% / 100% | 100% / 100% / 0% | 100% / 100% / 0% | 100% / 100% / 0% |

### Ablations (one parameter changed)

| variant | clear% | attempts p25 / median / p75 |
| --- | ---: | --- |
| casual | 100.0 | 41 / 48 / 55 |
| casual, no lapses | 100.0 | 19 / 23 / 27 |
| casual, SD halved | 100.0 | 13 / 18 / 23 |
| skilled | 100.0 | 5 / 7 / 10 |
| skilled, no lapses | 100.0 | 3 / 4 / 6 |
| skilled, open loop | 100.0 | 4 / 6 / 8 |
| skilled, learns from failures only | 100.0 | 5 / 7 / 10 |
| skilled, no fatigue | 100.0 | 5 / 7 / 10 |
| skilled, first sight anticipated | 100.0 | 2 / 3 / 5 |
| skilled, first sight by eye | 100.0 | 8 / 10 / 13 |

reading: casual median 48 -> 23 without lapses, -> 18 with timing SD halved; the larger lever here is timing SD. Skilled median 7 -> 4 without lapses, -> 6 open loop (no steering by eye), -> 7 when it learns from failures only, -> 7 without fatigue, and 3 to 10 when every on-grid first-sight cue is anticipated or timed by eye.

### Death heatmap

4-beat buckets, beat 0 at the left, ruler `|` every 16 beats. Shade is relative to the busiest bucket in that tier (` ` none ... `@` busiest).

```
         |   |   |   |   |   |   |   |   |   |   |  
novice     ::==-:#=*=:+.=@:--+:-.::.. .. .          
casual     .:---.#=*=-#:*@-++#=+:*#+=.-=:*=-:-.-.   
skilled    .::--:#+**:#.*#-*++=+-=@*=.=#=*%+++-#-.  
expert     ..:.:.++--.+ ++.++.:=.-*:- =@=+@#==:+=.  
```

### Sections (share of all deaths in the tier)

| section | beats | novice | casual | skilled | expert |
| --- | --- | ---: | ---: | ---: | ---: |
| INTRO (intro) | 0-32 | 20% | 10% | 7% | 6% |
| BUILD (build) | 32-64 | 36% | 26% | 24% | 20% |
| DROP (drop) | 64-112 | 40% | 41% | 35% | 28% |
| BREAK (break) | 112-128 | 2% | 6% | 9% | 14% |
| DROP 2 (drop) | 128-160 | 2% | 16% | 24% | 31% |
| OUTRO (outro) | 160-168 | 0% | 0% | 1% | 1% |

### Frustration spikes (top 5 per tier)

A spike is a cue that causes more than 15% of all deaths in its tier. Flagged rows are marked.

- **novice**: beat 65 (spike at beat 65.5, x 264.3) 6%, spike 100%; beat 81 (spike at beat 81.125, x 345.1) 3%, spike 100%; beat 36 (saw at beat 36.5, x 146.0) 3%, saw 100%; beat 53.5 (spike at beat 53.75, x 215.0) 3%, spike 100%; beat 8 (spike at beat 8.5, x 34.0) 3%, spike 100%
- **casual**: beat 65 (spike at beat 65.5, x 264.3) 4%, spike 100%; beat 97 (spike at beat 97.5, x 430.7) 3%, spike 100%; beat 121 (pulse at beat 119.5, x 535.6) 3%, pulse 100%; beat 53.5 (spike at beat 53.75, x 215.0) 2%, spike 100%; beat 81 (spike at beat 81.125, x 345.1) 2%, spike 100%
- **skilled**: beat 121 (pulse at beat 119.5, x 535.6) 4%, pulse 100%; beat 117 (pulse at beat 115.5, x 519.6) 2%, pulse 100%; beat 125 (pulse at beat 123.5, x 551.6) 2%, pulse 100%; beat 102 (fall near: pit) 2%, fall 100%; beat 53.5 (spike at beat 53.75, x 215.0) 2%, spike 100%
- **expert**: beat 121 (pulse at beat 119.5, x 535.6) 7%, pulse 100%; beat 117 (pulse at beat 115.5, x 519.6) 3%, pulse 100%; beat 125 (pulse at beat 123.5, x 551.6) 3%, pulse 100%; beat 36 (saw at beat 36.5, x 146.0) 3%, saw 100%; beat 138.5 (none (robust)) 2%, crash 100%

### Per-cue judgement (worst cues by MISS share)

Share of judgements on that cue that were MISS (its press or release was outside the OK window, or it was lapse-missed). Top three per tier.

- **novice**: beat 156.5 (ring, spike x5) 100.0%; beat 155 (spike x2) 66.7%; beat 120.5 (pulse) 60.1%
- **casual**: beat 120.5 (pulse) 53.3%; beat 116.5 (pulse) 29.2%; beat 124.5 (pulse) 25.4%
- **skilled**: beat 120.5 (pulse) 35.6%; beat 116.5 (pulse) 24.9%; beat 124.5 (pulse) 19.0%
- **expert**: beat 120.5 (pulse) 19.8%; beat 116.5 (pulse) 16.6%; beat 124.5 (pulse) 11.6%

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

## ACID RAIN (`acid-rain`, HARDER)

78.3 s at 144 bpm, 124 press cues (194 judged edges, 3 of them optional style cues), 457 objects.

Deaths in the first 15% of the level: novice 47%, casual 16%, skilled 7%, expert 5%.

### Per tier


| tier | clear% | quit% | never% | attempts p25 / median / p75 | deaths | judge perfect / great / ok / miss / off (%) | median max combo (p90) | ranks S+ / S / A / B / C |
| --- | ---: | ---: | ---: | --- | ---: | --- | --- | --- |
| novice | 0.0 | 0.0 | 100.0 | 201 / >200 / 201 | 60000 | 38.4 / 31.9 / 24.0 / 5.7 / 3.3 | 10 (22) | 0 / 0 / 0 / 0 / 0 |
| casual | 0.0 | 0.0 | 100.0 | 201 / >200 / 201 | 60000 | 47.9 / 34.8 / 15.0 / 2.3 / 0.6 | 24 (56) | 0 / 0 / 0 / 0 / 0 |
| skilled | 100.0 | 0.0 | 0.0 | 15 / 21 / 30 | 6566 | 69.5 / 24.0 / 5.0 / 1.5 / 0.3 | 56 (114) | 0 / 73 / 227 / 0 / 0 |
| expert | 100.0 | 0.0 | 0.0 | 5 / 8 / 12 | 2395 | 87.5 / 8.7 / 2.8 / 1.1 / 0.2 | 68 (152) | 28 / 262 / 10 / 0 / 0 |

Progress over attempts (mean share of the level reached, cleared, still playing):

| attempt | novice progress / cleared / active | casual progress / cleared / active | skilled progress / cleared / active | expert progress / cleared / active |
| ---: | --- | --- | --- | --- |
| 1 | 6% / 0% / 100% | 9% / 0% / 100% | 19% / 0% / 100% | 32% / 2% / 100% |
| 2 | 8% / 0% / 100% | 12% / 0% / 100% | 31% / 0% / 100% | 50% / 7% / 98% |
| 3 | 10% / 0% / 100% | 16% / 0% / 100% | 38% / 0% / 100% | 61% / 14% / 93% |
| 5 | 12% / 0% / 100% | 21% / 0% / 100% | 48% / 2% / 99% | 78% / 33% / 76% |
| 10 | 17% / 0% / 100% | 29% / 0% / 100% | 66% / 12% / 91% | 93% / 69% / 40% |
| 20 | 22% / 0% / 100% | 36% / 0% / 100% | 87% / 46% / 58% | 99% / 96% / 6% |
| 40 | 28% / 0% / 100% | 42% / 0% / 100% | 99% / 94% / 7% | 100% / 100% / 0% |
| 80 | 32% / 0% / 100% | 48% / 0% / 100% | 100% / 100% / 0% | 100% / 100% / 0% |
| 120 | 34% / 0% / 100% | 54% / 0% / 100% | 100% / 100% / 0% | 100% / 100% / 0% |
| 200 | 37% / 0% / 100% | 68% / 0% / 100% | 100% / 100% / 0% | 100% / 100% / 0% |

### Ablations (one parameter changed)

| variant | clear% | attempts p25 / median / p75 |
| --- | ---: | --- |
| casual | 0.0 | 201 / >200 / 201 |
| casual, no lapses | 25.7 | 195 / >200 / 201 |
| casual, SD halved | 100.0 | 56 / 72 / 96 |
| skilled | 100.0 | 15 / 21 / 30 |
| skilled, no lapses | 100.0 | 8 / 12 / 17 |
| skilled, open loop | 100.0 | 17 / 24 / 32 |
| skilled, learns from failures only | 100.0 | 18 / 26 / 37 |
| skilled, no fatigue | 100.0 | 12 / 18 / 25 |
| skilled, first sight anticipated | 100.0 | 8 / 13 / 19 |
| skilled, first sight by eye | 100.0 | 21 / 28 / 37 |

reading: casual median >200 -> >200 without lapses, -> 72 with timing SD halved; the larger lever here is timing SD. Skilled median 21 -> 12 without lapses, -> 24 open loop (no steering by eye), -> 26 when it learns from failures only, -> 18 without fatigue, and 13 to 28 when every on-grid first-sight cue is anticipated or timed by eye.

### Death heatmap

4-beat buckets, beat 0 at the left, ruler `|` every 16 beats. Shade is relative to the busiest bucket in that tier (` ` none ... `@` busiest).

```
         |   |   |   |   |   |   |   |   |   |   |   |   |
novice     =@*-:-%-@*... -..                              
casual     :-:...=:@@.:-.#-+---:..                        
skilled    ......:....:+.@*##*#*+:. .    .. .::-.. .      
expert     ......:... :* @##%*%#*:. . .  .. .--+:-..      
```

### Sections (share of all deaths in the tier)

| section | beats | novice | casual | skilled | expert |
| --- | --- | ---: | ---: | ---: | ---: |
| INTRO (intro) | 0-32 | 44% | 15% | 7% | 5% |
| BUILD (build) | 32-64 | 48% | 44% | 16% | 13% |
| DROP (drop) | 64-112 | 8% | 40% | 63% | 59% |
| BREAK (break) | 112-128 | 0% | 0% | 1% | 1% |
| BUILD 2 (build) | 128-144 | 0% | 0% | 3% | 3% |
| DROP 2 (drop) | 144-176 | 0% | 0% | 10% | 18% |
| OUTRO (outro) | 176-192 | 0% | 0% | 0% | 1% |

### Frustration spikes (top 5 per tier)

A spike is a cue that causes more than 15% of all deaths in its tier. Flagged rows are marked.

- **novice**: beat 14 (spike at beat 14.5, x 58.5) 12%, spike 100%; beat 41 (spike at beat 41.5, x 166.0) 8%, spike 100%; beat 16 (saw at beat 16.5, x 66.0) 7%, saw 100%; beat 34.5 (spike at beat 35, x 140.5) 7%, spike 100%; beat 32 (saw at beat 32.5, x 130.0) 6%, saw 100%
- **casual**: beat 41 (spike at beat 41.5, x 166.0) 7%, spike 100%; beat 64 (spike at beat 64.5, x 258.6) 6%, spike 100%; beat 42 (spike at beat 42.5, x 170.0) 5%, spike 100%; beat 43.5 (spike at beat 44, x 176.0) 5%, spike 100%; beat 58.5 (spike at beat 59.25, x 237.0) 5%, spike 61%, crash 39%
- **skilled**: beat 58.5 (spike at beat 59.25, x 237.0) 5%, crash 55%, spike 45%; beat 64 (spike at beat 64.5, x 258.6) 4%, spike 100%; beat 75 (spike at beat 75.75, x 317.1) 4%, spike 100%; beat 84 (spike at beat 84.375, x 361.9) 4%, spike 100%; beat 65 (spike at beat 65, x 261.2) 4%, spike 100%
- **expert**: beat 58.5 (spike at beat 59.25, x 237.0) 6%, crash 59%, spike 41%; beat 84 (spike at beat 84.375, x 361.9) 4%, spike 100%; beat 64 (spike at beat 64.5, x 258.6) 4%, spike 100%; beat 65 (spike at beat 65, x 261.2) 3%, spike 100%; beat 69 (spike at beat 69, x 282.0) 3%, spike 100%

### Per-cue judgement (worst cues by MISS share)

Share of judgements on that cue that were MISS (its press or release was outside the OK window, or it was lapse-missed). Top three per tier.

- **novice**: beat 86 (spike x6, pulse) 100.0%; beat 88.5 (spike x3) 100.0%; beat 90.5 (spike x2) 100.0%
- **casual**: beat 164 (spike x3) 100.0%; beat 160.5 (spike x2) 66.7%; beat 162 (pulse, spike x5) 66.7%
- **skilled**: beat 173 (no object (cue only)) 10.0%; beat 172.5 (no object (cue only)) 9.1%; beat 173.5 (spike) 9.1%
- **expert**: beat 173.5 (spike) 6.4%; beat 167.5 (spike) 5.8%; beat 173 (no object (cue only)) 4.0%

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

## OVERCLOCK (`overclock`, INSANE)

84.6 s at 156 bpm, 154 press cues (203 judged edges, 3 of them optional style cues), 763 objects.

Deaths in the first 15% of the level: novice 88%, casual 53%, skilled 12%, expert 9%.

### Per tier


| tier | clear% | quit% | never% | attempts p25 / median / p75 | deaths | judge perfect / great / ok / miss / off (%) | median max combo (p90) | ranks S+ / S / A / B / C |
| --- | ---: | ---: | ---: | --- | ---: | --- | --- | --- |
| novice | 0.0 | 0.0 | 100.0 | 201 / >200 / 201 | 60000 | 38.8 / 32.5 / 24.1 / 4.6 / 3.9 | 9 (19) | 0 / 0 / 0 / 0 / 0 |
| casual | 0.0 | 0.0 | 100.0 | 201 / >200 / 201 | 60000 | 46.3 / 37.2 / 15.0 / 1.5 / 0.6 | 20 (48) | 0 / 0 / 0 / 0 / 0 |
| skilled | 100.0 | 0.0 | 0.0 | 34 / 46 / 60 | 14109 | 70.9 / 25.2 / 3.0 / 0.8 / 0.1 | 70 (144) | 0 / 215 / 85 / 0 / 0 |
| expert | 100.0 | 0.0 | 0.0 | 7 / 10 / 16 | 3225 | 89.7 / 7.8 / 1.8 / 0.7 / 0.1 | 78 (167) | 89 / 207 / 4 / 0 / 0 |

Progress over attempts (mean share of the level reached, cleared, still playing):

| attempt | novice progress / cleared / active | casual progress / cleared / active | skilled progress / cleared / active | expert progress / cleared / active |
| ---: | --- | --- | --- | --- |
| 1 | 4% / 0% / 100% | 5% / 0% / 100% | 11% / 0% / 100% | 20% / 1% / 100% |
| 2 | 5% / 0% / 100% | 8% / 0% / 100% | 18% / 0% / 100% | 34% / 3% / 99% |
| 3 | 6% / 0% / 100% | 10% / 0% / 100% | 25% / 0% / 100% | 45% / 6% / 97% |
| 5 | 8% / 0% / 100% | 13% / 0% / 100% | 34% / 0% / 100% | 62% / 16% / 90% |
| 10 | 11% / 0% / 100% | 17% / 0% / 100% | 48% / 0% / 100% | 88% / 52% / 56% |
| 20 | 14% / 0% / 100% | 23% / 0% / 100% | 72% / 1% / 99% | 99% / 90% / 12% |
| 40 | 17% / 0% / 100% | 30% / 0% / 100% | 92% / 39% / 62% | 100% / 100% / 0% |
| 80 | 20% / 0% / 100% | 36% / 0% / 100% | 100% / 95% / 5% | 100% / 100% / 0% |
| 120 | 22% / 0% / 100% | 39% / 0% / 100% | 100% / 100% / 0% | 100% / 100% / 0% |
| 200 | 25% / 0% / 100% | 45% / 0% / 100% | 100% / 100% / 0% | 100% / 100% / 0% |

### Ablations (one parameter changed)

| variant | clear% | attempts p25 / median / p75 |
| --- | ---: | --- |
| casual | 0.0 | 201 / >200 / 201 |
| casual, no lapses | 0.0 | 201 / >200 / 201 |
| casual, SD halved | 65.3 | 137 / 179 / 201 |
| skilled | 100.0 | 34 / 46 / 60 |
| skilled, no lapses | 100.0 | 17 / 24 / 33 |
| skilled, open loop | 100.0 | 45 / 63 / 80 |
| skilled, learns from failures only | 99.7 | 44 / 63 / 83 |
| skilled, no fatigue | 100.0 | 29 / 40 / 53 |
| skilled, first sight anticipated | 100.0 | 15 / 29 / 41 |
| skilled, first sight by eye | 100.0 | 46 / 58 / 72 |

reading: casual median >200 -> >200 without lapses, -> 179 with timing SD halved; the larger lever here is timing SD. Skilled median 46 -> 24 without lapses, -> 63 open loop (no steering by eye), -> 63 when it learns from failures only, -> 40 without fatigue, and 29 to 58 when every on-grid first-sight cue is anticipated or timed by eye.

### Death heatmap

4-beat buckets, beat 0 at the left, ruler `|` every 16 beats. Shade is relative to the busiest bucket in that tier (` ` none ... `@` busiest).

```
         |   |   |   |   |   |   |   |   |   |   |   |   |   |   |
novice     *%:@+:@--.                                             
casual     ::.=:.@==::...-.: ..                                   
skilled    ......:.......%=@-+*+=. ...... .      =--: : . .       
expert     .. .....:. .. #=@:+*==. . .... .      ---: : :....     
```

### Sections (share of all deaths in the tier)

| section | beats | novice | casual | skilled | expert |
| --- | --- | ---: | ---: | ---: | ---: |
| INTRO (intro) | 0-32 | 65% | 26% | 8% | 7% |
| BUILD (build) | 32-64 | 35% | 54% | 11% | 9% |
| DROP (drop) | 64-112 | 0% | 20% | 55% | 54% |
| BREAK (break) | 112-128 | 0% | 0% | 3% | 4% |
| BUILD 2 (build) | 128-144 | 0% | 0% | 2% | 1% |
| FAKE-OUT (break) | 144-160 | 0% | 0% | 1% | 1% |
| DROP 2 (drop) | 160-208 | 0% | 0% | 20% | 24% |
| OUTRO (outro) | 208-224 | 0% | 0% | 0% | 1% |

### Frustration spikes (top 5 per tier)

A spike is a cue that causes more than 15% of all deaths in its tier. Flagged rows are marked.

- **novice**: beat 22 (spike at beat 22.5, x 90.5) 13%, spike 100%; beat 14 (saw at beat 14.5, x 58.0) 11%, saw 100%; beat 33 (spike at beat 33.1875, x 133.2) 11%, spike 100%; beat 24.5 (spike at beat 24.75, x 100.0) 7%, spike 100%; beat 34 (spike at beat 34.1875, x 137.6) 5%, spike 100%
- **casual**: beat 33 (spike at beat 33.1875, x 133.2) 12%, spike 100%; beat 22 (spike at beat 22.5, x 90.5) 7%, spike 100%; beat 34 (spike at beat 34.1875, x 137.6) 5%, spike 100%; beat 49.5 (block at beat 50.5, x 209.4) 4%, crash 63%, fall 37%; beat 35 (spike at beat 35.1875, x 142.0) 3%, spike 100%
- **skilled**: beat 65 (spike at beat 65, x 274.0) 4%, spike 100%; beat 64 (spike at beat 64.5, x 271.4) 3%, spike 100%; beat 81.5 (spike at beat 81.75, x 361.1) 3%, spike 100%; beat 83 (spike at beat 83.25, x 368.9) 3%, spike 100%; beat 69.5 (spike at beat 70, x 300.0) 3%, spike 100%
- **expert**: beat 65 (spike at beat 65, x 274.0) 4%, spike 100%; beat 73.5 (spike at beat 73.5, x 318.2) 4%, spike 100%; beat 83 (spike at beat 83.25, x 368.9) 4%, spike 100%; beat 74.5 (spike at beat 74.5, x 323.4) 3%, spike 100%; beat 81.5 (spike at beat 81.75, x 361.1) 3%, spike 100%

### Per-cue judgement (worst cues by MISS share)

Share of judgements on that cue that were MISS (its press or release was outside the OK window, or it was lapse-missed). Top three per tier.

- **novice**: beat 74.5 (spike x3) 100.0%; beat 76 (spike) 100.0%; beat 68.75 (no object (cue only)) 60.0%
- **casual**: beat 160.75 (block x12) 100.0%; beat 161 (block x12) 100.0%; beat 135.5 (pulse) 66.7%
- **skilled**: beat 161.5 (block x12) 6.8%; beat 77.5 (spike x2) 6.4%; beat 210 (spike) 5.4%
- **expert**: beat 77.5 (spike x2) 5.2%; beat 161.5 (block x12) 4.9%; beat 212 (spike) 3.5%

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

- PASS: skilled median 46 (target skilled median 40..150): PASS
- PASS: expert median 10 (target expert median <= 40): PASS

### Tuning notes for the level designer

- Cues where a judged OK input (+-125 ms) can already kill: beat 180 (spike x12, window [-72, +56] ms); beat 188 (spike x12, window [-70, +59] ms); beat 81.5 (spike x12, window [-75, +62] ms); beat 181.5 (spike x12, block, window [-70, +80] ms). For the first one, the landing needs about 0.77 tiles more room for early inputs and 1.00 for late ones (or move the obstacle a tile).
