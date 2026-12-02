# Playtest report

Generated 2026-12-02 by `npx tsx scripts/playtest.ts --ablate --md docs/playtest/report.md` (players 300, attempts 200, seed 1, exact validation sample 150 per tier). Do not edit by hand: rerun the command after a level or model change.

**These tiers are model hypotheses, not measured humans.** Novice, casual, skilled and expert are parameter sets of a model (section "Model" below). They are not data from real players. Use them to rank cues and find outliers. Calibrate them against 5 to 10 real playtests per tier before trusting any absolute number.

## Model

| tier | press mean (ms) | press SD (ms) | lapse per cue | rage-quit streak |
| --- | ---: | ---: | ---: | ---: |
| novice | -30 | 75 | 4.0% | 8 |
| casual | -22 | 50 | 2.0% | 12 |
| skilled | -15 | 24 | 0.7% | 25 |
| expert | -10 | 12 | 0.2% | 60 |

Each edge is judged by the real sim. Per edge we bisect the earliest and latest error that survives 3 beats (`src/bots/survival.ts`). An attempt dies at the earliest failing edge. Lapses are 50/50 a missed cue or a late reaction of 220 +/- 40 ms. First sight (no earlier attempt reached the cue) reacts 240 ms after a visibility lead of 240 ms, with 1.5x SD and 1.5x lapse rate. Each reaching attempt shrinks SD by up to 50% and lapses by up to 80% (cap 0.8). Tempo raises the SD when the gap to the previous edge is under 250 ms. The first 3 press cues after a mode, speed or gravity change get 1.5x, 1.25x and 1.1x SD. Presses are at least 60 ms apart. Drift is AR(1) with rho 0.6.

What the numbers are, and are not:

- Surrogate check: clear agreement with the full sim ranges from 86.0% to 100.0% across levels and tiers. Disagreements are mostly the first-failing edge when two nearby edges both fail.
- Rage quit never fired in this run (quit share 0% everywhere). A streak of K consecutive no-progress deaths at one spot is uncommon once first sight and learning apply. Quit % is reported, so a change that creates a long stuck spot will show up here.
- Which casual term decides the median varies by level: see the ablation reading under each level.
- Skilled difficulty, back of envelope (not simulated): skilled timing is Normal(-15, 24) ms. For a 100-cue level to give a median near 20 attempts, each cue needs about 96.5% survival, which means windows of roughly -70 / +35 ms (1% early tail, 2.5% late tail). Those windows are narrower than the judged OK input (+-125 ms), which breaks the fairness rule. Under this model the HARD and INSANE skilled targets conflict with that rule. The lapse rates or the targets need a decision from the owner.


## Targets

| class | target | source |
| --- | --- | --- |
| EASY | casual median attempts to clear <= 8 | brief |
| NORMAL | casual median 10 to 40 | brief |
| HARD | skilled median 15 to 60 | brief |
| INSANE | skilled median 40 to 150, expert median <= 40 | brief |

Difficulty class comes from the registry `difficulty` field if a level has one, else from its order in `LEVELS` (1st EASY, 2nd NORMAL, 3rd HARD, 4th and later INSANE).

## Summary

| level | class | tier | clear% | quit% | median attempts (p25-p75) | verdict |
| --- | --- | --- | ---: | ---: | --- | --- |
| first-spark | EASY | novice | 100.0 | 0.0 | 16 (13-21) | no target |
| first-spark | EASY | casual | 100.0 | 0.0 | 5 (3-6) | PASS |
| first-spark | EASY | skilled | 100.0 | 0.0 | 1 (1-2) | no target |
| first-spark | EASY | expert | 100.0 | 0.0 | 1 (1-1) | no target |
| chrome-heartbeat | NORMAL | novice | 0.0 | 0.0 | >200 (201-201) | no target |
| chrome-heartbeat | NORMAL | casual | 100.0 | 0.0 | 28 (22-35) | PASS |
| chrome-heartbeat | NORMAL | skilled | 100.0 | 0.0 | 3 (2-4) | no target |
| chrome-heartbeat | NORMAL | expert | 100.0 | 0.0 | 1 (1-1) | no target |
| voltage-alley | HARD | novice | 17.0 | 0.0 | >200 (201-201) | no target |
| voltage-alley | HARD | casual | 100.0 | 0.0 | 26 (20-32) | no target |
| voltage-alley | HARD | skilled | 100.0 | 0.0 | 3 (2-4) | FAIL |
| voltage-alley | HARD | expert | 100.0 | 0.0 | 1 (1-2) | no target |

## FIRST SPARK (`first-spark`, EASY)

79.3 s at 118 bpm, 56 press cues, 92 objects. Survival tables took 448 ms.

### Per tier

Surrogate check (full sim on the same draws): novice 147/150 clears agree, 113/141 deaths within 1 beat; casual 145/150 clears agree, 93/112 deaths within 1 beat; skilled 141/150 clears agree, 42/44 deaths within 1 beat; expert 150/150 clears agree, 20/20 deaths within 1 beat.

| tier | clear% | quit% | never% | attempts p25 / median / p75 | deaths | judge perfect / great / ok / miss / off (%) | median max combo (p90) | ranks S+ / S / A / B / C |
| --- | ---: | ---: | ---: | --- | ---: | --- | --- | --- |
| novice | 100.0 | 0.0 | 0.0 | 13 / 16 / 21 | 4836 | 37.3 / 29.5 / 22.9 / 10.4 / 7.4 | 11 (26) | 0 / 0 / 3 / 219 / 78 |
| casual | 100.0 | 0.0 | 0.0 | 3 / 5 / 6 | 1169 | 44.9 / 30.6 / 17.4 / 7.2 / 4.8 | 17 (42) | 0 / 0 / 89 / 189 / 22 |
| skilled | 100.0 | 0.0 | 0.0 | 1 / 1 / 2 | 165 | 62.1 / 28.0 / 8.3 / 1.6 / 0.8 | 44 (59) | 0 / 59 / 225 / 16 / 0 |
| expert | 100.0 | 0.0 | 0.0 | 1 / 1 / 1 | 38 | 79.2 / 18.9 / 1.5 / 0.5 / 0.1 | 61 (62) | 22 / 274 / 4 / 0 / 0 |

Progress over attempts (mean share of the level reached, cleared, still playing):

| attempt | novice progress / cleared / active | casual progress / cleared / active | skilled progress / cleared / active | expert progress / cleared / active |
| ---: | --- | --- | --- | --- |
| 1 | 14% / 0% / 100% | 35% / 5% / 100% | 81% / 63% / 100% | 95% / 88% / 100% |
| 2 | 23% / 0% / 100% | 56% / 17% / 95% | 96% / 87% / 37% | 100% / 99% / 12% |
| 3 | 30% / 0% / 100% | 71% / 32% / 83% | 99% / 95% / 13% | 100% / 100% / 1% |
| 5 | 44% / 1% / 99% | 90% / 64% / 51% | 100% / 100% / 1% | 100% / 100% / 0% |
| 10 | 70% / 13% / 90% | 100% / 97% / 6% | 100% / 100% / 0% | 100% / 100% / 0% |
| 20 | 96% / 72% / 34% | 100% / 100% / 0% | 100% / 100% / 0% | 100% / 100% / 0% |
| 40 | 100% / 100% / 0% | 100% / 100% / 0% | 100% / 100% / 0% | 100% / 100% / 0% |
| 80 | 100% / 100% / 0% | 100% / 100% / 0% | 100% / 100% / 0% | 100% / 100% / 0% |
| 120 | 100% / 100% / 0% | 100% / 100% / 0% | 100% / 100% / 0% | 100% / 100% / 0% |
| 200 | 100% / 100% / 0% | 100% / 100% / 0% | 100% / 100% / 0% | 100% / 100% / 0% |

### Ablations (casual tier, one parameter changed)

| variant | clear% | attempts p25 / median / p75 |
| --- | ---: | --- |
| casual | 100.0 | 3 / 5 / 6 |
| casual, no lapses | 100.0 | 2 / 3 / 3 |
| casual, SD halved | 100.0 | 1 / 2 / 3 |

reading: casual median 5 -> 3 without lapses, -> 2 with timing SD halved; the larger lever here is timing SD.

### Death heatmap

4-beat buckets, beat 0 at the left, ruler `|` every 16 beats. Shade is relative to the busiest bucket in that tier (` ` none ... `@` busiest).

```
         |   |   |   |   |   |   |   |   |   |   |
novice     ::=- :#.- @ *.=:. -- :.-:.:.... .  :.  
casual     .:== :#:= @ #.+:. =- =.=-.-::.- :  =-  
skilled    . +- .%.% * @ %=- --.-:=+:%*-:=:-  .=  
expert     : :  :=:  : # #:: :++:  =    ::=@   =  
```

### Sections (share of all deaths in the tier)

| section | beats | novice | casual | skilled | expert |
| --- | --- | ---: | ---: | ---: | ---: |
| INTRO (intro) | 0-32 | 18% | 14% | 9% | 8% |
| VERSE (verse) | 32-64 | 37% | 32% | 27% | 21% |
| BUILD (build) | 64-80 | 10% | 10% | 13% | 16% |
| DROP (drop) | 80-128 | 28% | 30% | 38% | 29% |
| BREAK (break) | 128-144 | 3% | 6% | 8% | 21% |
| OUTRO (outro) | 144-160 | 4% | 8% | 4% | 5% |

### Frustration spikes (top 5 per tier)

A spike is a cue that causes more than 15% of all deaths in its tier. Flagged rows are marked.

- **novice**: beat 50.5 (fall near: ring, pit) 9%, fall 94%, lapse 6%; beat 33 (spike at beat 33.5, x 134.0) 4%, spike 79%, lapse 21%; beat 82 (spike at beat 82.5, x 332.0) 4%, spike 87%, lapse 13%; beat 34 (spike at beat 34.5, x 138.0) 3%, spike 75%, lapse 25%; beat 58 (spike at beat 58.5, x 234.0) 3%, spike 80%, lapse 20%
- **casual**: beat 50.5 (fall near: ring, pit) 8%, fall 90%, lapse 10%; beat 148 (spike at beat 148.5, x 632.4) 5%, spike 91%, lapse 9%; beat 82 (spike at beat 82.5, x 332.0) 4%, spike 86%, lapse 14%; beat 58 (spike at beat 58.5, x 234.0) 4%, spike 78%, lapse 22%; beat 33 (spike at beat 33.5, x 134.0) 3%, spike 84%, lapse 16%
- **skilled**: beat 50.5 (fall near: ring, pit) 5%, fall 78%, lapse 22%; beat 114 (spike at beat 114.5, x 485.6) 5%, spike 63%, lapse 38%; beat 40 (spike at beat 40.5, x 162.0) 4%, spike 71%, lapse 29%; beat 64 (spike at beat 64.5, x 258.0) 4%, lapse 50%, spike 50%; beat 100.5 (fall near: ring, pit) 4%, fall 50%, lapse 50%
- **expert**: beat 84 (spike at beat 84.5, x 341.6) 8%, spike 67%, lapse 33%; beat 91 (spike at beat 91.5, x 375.2) 8%, lapse 100%; beat 137 (block at beat 138, x 590.1) 8%, lapse 67%, crash 33%; beat 57 (spike at beat 57.5, x 230.0) 5%, lapse 50%, spike 50%; beat 59 (spike at beat 59.5, x 238.0) 5%, lapse 50%, spike 50%

### Boredom zones (more than 8 beats with no cue)

None.

### Cue fairness (window narrower than a judged OK input)

A judged OK input (+-125 ms) that dies means the judgement promises something the level does not deliver. Listed narrowest first.

- beat 121 (ring, ring, pit): survives [-279, +120] ms

### Verdicts

- PASS: casual median 5 (target casual median <= 8): PASS

### Tuning notes for the level designer

- Cues where a judged OK input (+-125 ms) can already kill: beat 121 (ring, pit, window [-279, +120] ms). For the first one, the landing needs about 0.00 tiles more room for early inputs and 0.04 for late ones (or move the obstacle a tile).

## CHROME HEARTBEAT (`chrome-heartbeat`, NORMAL)

88.1 s at 128 bpm, 110 press cues, 255 objects. Survival tables took 541 ms.

### Per tier

Surrogate check (full sim on the same draws): novice 150/150 clears agree, 108/150 deaths within 1 beat; casual 142/150 clears agree, 94/139 deaths within 1 beat; skilled 129/150 clears agree, 83/91 deaths within 1 beat; expert 148/150 clears agree, 32/33 deaths within 1 beat.

| tier | clear% | quit% | never% | attempts p25 / median / p75 | deaths | judge perfect / great / ok / miss / off (%) | median max combo (p90) | ranks S+ / S / A / B / C |
| --- | ---: | ---: | ---: | --- | ---: | --- | --- | --- |
| novice | 0.0 | 0.0 | 100.0 | 201 / >200 / 201 | 60000 | 41.0 / 31.9 / 21.7 / 5.4 / 4.4 | 15 (32) | 0 / 0 / 0 / 0 / 0 |
| casual | 100.0 | 0.0 | 0.0 | 22 / 28 / 35 | 8389 | 53.2 / 32.5 / 11.7 / 2.6 / 2.0 | 34 (79) | 0 / 2 / 256 / 42 / 0 |
| skilled | 100.0 | 0.0 | 0.0 | 2 / 3 / 4 | 621 | 67.3 / 25.1 / 6.3 / 1.3 / 0.9 | 59 (106) | 1 / 148 / 149 / 2 / 0 |
| expert | 100.0 | 0.0 | 0.0 | 1 / 1 / 1 | 81 | 78.0 / 20.2 / 1.5 / 0.3 / 0.1 | 108 (110) | 26 / 273 / 1 / 0 / 0 |

Progress over attempts (mean share of the level reached, cleared, still playing):

| attempt | novice progress / cleared / active | casual progress / cleared / active | skilled progress / cleared / active | expert progress / cleared / active |
| ---: | --- | --- | --- | --- |
| 1 | 8% / 0% / 100% | 14% / 0% / 100% | 47% / 14% / 100% | 87% / 77% / 100% |
| 2 | 12% / 0% / 100% | 21% / 0% / 100% | 75% / 43% / 86% | 99% / 97% / 23% |
| 3 | 14% / 0% / 100% | 26% / 0% / 100% | 89% / 70% / 57% | 100% / 99% / 3% |
| 5 | 19% / 0% / 100% | 34% / 0% / 100% | 98% / 90% / 16% | 100% / 100% / 0% |
| 10 | 26% / 0% / 100% | 52% / 0% / 100% | 100% / 100% / 0% | 100% / 100% / 0% |
| 20 | 35% / 0% / 100% | 82% / 19% / 84% | 100% / 100% / 0% | 100% / 100% / 0% |
| 40 | 44% / 0% / 100% | 99% / 89% / 11% | 100% / 100% / 0% | 100% / 100% / 0% |
| 80 | 53% / 0% / 100% | 100% / 100% / 0% | 100% / 100% / 0% | 100% / 100% / 0% |
| 120 | 59% / 0% / 100% | 100% / 100% / 0% | 100% / 100% / 0% | 100% / 100% / 0% |
| 200 | 72% / 0% / 100% | 100% / 100% / 0% | 100% / 100% / 0% | 100% / 100% / 0% |

### Ablations (casual tier, one parameter changed)

| variant | clear% | attempts p25 / median / p75 |
| --- | ---: | --- |
| casual | 100.0 | 22 / 28 / 35 |
| casual, no lapses | 100.0 | 13 / 16 / 19 |
| casual, SD halved | 100.0 | 4 / 6 / 9 |

reading: casual median 28 -> 16 without lapses, -> 6 with timing SD halved; the larger lever here is timing SD.

### Death heatmap

4-beat buckets, beat 0 at the left, ruler `|` every 16 beats. Shade is relative to the busiest bucket in that tier (` ` none ... `@` busiest).

```
         |   |   |   |   |   |   |   |   |   |   |   |   |
novice     :::-.=@:= =+*.....=-:.    .                    
casual     :::=.-#-- +*@--:::%+=+::..+... . ....:=-=-.    
skilled    :--* -+++ =##+:-+=-=---=..*--- - :.:-+-+#@..   
expert     **:%:+ *+::+-: :+%:  :::::@*-+ +   -- :* *::   
```

### Sections (share of all deaths in the tier)

| section | beats | novice | casual | skilled | expert |
| --- | --- | ---: | ---: | ---: | ---: |
| INTRO (intro) | 0-32 | 23% | 12% | 12% | 22% |
| VERSE (verse) | 32-64 | 53% | 31% | 26% | 19% |
| BUILD (build) | 64-80 | 5% | 7% | 9% | 11% |
| DROP (drop) | 80-128 | 19% | 30% | 25% | 26% |
| BREAK (break) | 128-144 | 0% | 2% | 3% | 4% |
| DROP 2 (drop) | 144-176 | 1% | 16% | 24% | 16% |
| OUTRO (outro) | 176-192 | 0% | 1% | 1% | 2% |

### Frustration spikes (top 5 per tier)

A spike is a cue that causes more than 15% of all deaths in its tier. Flagged rows are marked.

- **novice**: beat 34.5 (fall near: ring, pit) 9%, fall 94%, lapse 6%; beat 54 (spike at beat 54.5, x 218.5) 9%, spike 96%, lapse 4%; beat 56 (pulse at beat 56, x 225.5) 6%, pulse 96%, lapse 4%; beat 42 (spike at beat 42.5, x 170.5) 5%, spike 92%, lapse 8%; beat 30 (saw at beat 30.5, x 122.0) 4%, saw 87%, lapse 13%
- **casual**: beat 54 (spike at beat 54.5, x 218.5) 5%, spike 95%, lapse 5%; beat 56 (pulse at beat 56, x 225.5) 5%, pulse 93%, lapse 7%; beat 81.5 (fall near: block, pulse) 4%, fall 88%, lapse 9%, crash 3%; beat 34.5 (fall near: ring, pit) 3%, fall 89%, lapse 11%; beat 58 (pulse at beat 58, x 233.5) 3%, pulse 91%, lapse 9%
- **skilled**: beat 54 (spike at beat 54.5, x 218.5) 5%, spike 81%, lapse 19%; beat 58 (pulse at beat 58, x 233.5) 3%, pulse 84%, lapse 16%; beat 172 (pulse at beat 170.5, x 737.3) 3%, pulse 81%, lapse 19%; beat 157 (spike at beat 157.5, x 672.3) 2%, spike 85%, lapse 15%; beat 163.5 (fall near: block, pulse) 2%, fall 69%, lapse 23%, crash 8%
- **expert**: beat 76 (spike at beat 76, x 304.0) 5%, spike 50%, lapse 50%; beat 8 (spike at beat 8.5, x 34.0) 4%, spike 67%, lapse 33%; beat 22 (spike at beat 22.5, x 89.5) 4%, lapse 67%, spike 33%; beat 40 (spike at beat 40.5, x 162.0) 4%, lapse 67%, spike 33%; beat 54 (spike at beat 54.5, x 218.5) 4%, spike 67%, lapse 33%

### Boredom zones (more than 8 beats with no cue)

None.

### Cue fairness (window narrower than a judged OK input)

A judged OK input (+-125 ms) that dies means the judgement promises something the level does not deliver. Listed narrowest first.

- beat 56 (jump, pulse): survives [-87, +213] ms
- beat 58 (jump, pulse): survives [-87, +213] ms
- beat 20 (jump, spike, pulse): survives [-212, +104] ms
- beat 36 (jump, spike): survives [-283, +104] ms
- beat 42 (jump, spike x2): survives [-104, +108] ms
- beat 50 (jump, spike x2): survives [-104, +108] ms
- beat 54 (jump, spike x2): survives [-104, +108] ms
- beat 60 (jump, spike): survives [-162, +104] ms
- beat 21 (jump, spike): survives [-148, +106] ms
- beat 37 (jump, spike x2): survives [-148, +106] ms
- beat 61 (jump, spike): survives [-148, +106] ms
- beat 22 (jump, spike x2, pulse): survives [-145, +108] ms

### Verdicts

- PASS: casual median 28 (target casual median 10..40): PASS

### Tuning notes for the level designer

- Cues where a judged OK input (+-125 ms) can already kill: beat 56 (pulse, window [-87, +213] ms); beat 58 (pulse, window [-87, +213] ms); beat 20 (spike, pulse, window [-212, +104] ms); beat 36 (spike, window [-283, +104] ms). For the first one, the landing needs about 0.33 tiles more room for early inputs and 0.00 for late ones (or move the obstacle a tile).

## VOLTAGE ALLEY (`voltage-alley`, HARD)

72.4 s at 136 bpm, 90 press cues, 272 objects. Survival tables took 409 ms.

### Per tier

Surrogate check (full sim on the same draws): novice 150/150 clears agree, 108/150 deaths within 1 beat; casual 147/150 clears agree, 101/143 deaths within 1 beat; skilled 137/150 clears agree, 84/99 deaths within 1 beat; expert 140/150 clears agree, 50/52 deaths within 1 beat.

| tier | clear% | quit% | never% | attempts p25 / median / p75 | deaths | judge perfect / great / ok / miss / off (%) | median max combo (p90) | ranks S+ / S / A / B / C |
| --- | ---: | ---: | ---: | --- | ---: | --- | --- | --- |
| novice | 17.0 | 0.0 | 83.0 | 201 / >200 / 201 | 57746 | 40.3 / 31.3 / 22.2 / 6.3 / 3.0 | 16 (36) | 0 / 0 / 0 / 51 / 0 |
| casual | 100.0 | 0.0 | 0.0 | 20 / 26 / 32 | 7677 | 53.1 / 32.1 / 12.0 / 2.8 / 1.1 | 39 (77) | 0 / 0 / 262 / 38 / 0 |
| skilled | 100.0 | 0.0 | 0.0 | 2 / 3 / 4 | 704 | 69.6 / 23.5 / 5.4 / 1.5 / 0.4 | 61 (109) | 0 / 168 / 130 / 2 / 0 |
| expert | 100.0 | 0.0 | 0.0 | 1 / 1 / 2 | 171 | 84.1 / 13.5 / 1.6 / 0.7 / 0.1 | 90 (116) | 43 / 256 / 1 / 0 / 0 |

Progress over attempts (mean share of the level reached, cleared, still playing):

| attempt | novice progress / cleared / active | casual progress / cleared / active | skilled progress / cleared / active | expert progress / cleared / active |
| ---: | --- | --- | --- | --- |
| 1 | 10% / 0% / 100% | 19% / 0% / 100% | 56% / 16% / 100% | 85% / 59% / 100% |
| 2 | 16% / 0% / 100% | 28% / 0% / 100% | 79% / 40% / 84% | 97% / 89% / 41% |
| 3 | 19% / 0% / 100% | 34% / 0% / 100% | 89% / 59% / 60% | 99% / 96% / 11% |
| 5 | 25% / 0% / 100% | 46% / 0% / 100% | 98% / 88% / 25% | 100% / 100% / 1% |
| 10 | 35% / 0% / 100% | 70% / 2% / 99% | 100% / 100% / 0% | 100% / 100% / 0% |
| 20 | 50% / 0% / 100% | 90% / 28% / 77% | 100% / 100% / 0% | 100% / 100% / 0% |
| 40 | 67% / 0% / 100% | 99% / 91% / 10% | 100% / 100% / 0% | 100% / 100% / 0% |
| 80 | 80% / 0% / 100% | 100% / 100% / 0% | 100% / 100% / 0% | 100% / 100% / 0% |
| 120 | 85% / 2% / 98% | 100% / 100% / 0% | 100% / 100% / 0% | 100% / 100% / 0% |
| 200 | 91% / 17% / 83% | 100% / 100% / 0% | 100% / 100% / 0% | 100% / 100% / 0% |

### Ablations (casual tier, one parameter changed)

| variant | clear% | attempts p25 / median / p75 |
| --- | ---: | --- |
| casual | 100.0 | 20 / 26 / 32 |
| casual, no lapses | 100.0 | 11 / 13 / 15 |
| casual, SD halved | 100.0 | 5 / 7 / 10 |

reading: casual median 26 -> 13 without lapses, -> 7 with timing SD halved; the larger lever here is timing SD.

### Death heatmap

4-beat buckets, beat 0 at the left, ruler `|` every 16 beats. Shade is relative to the busiest bucket in that tier (` ` none ... `@` busiest).

```
         |   |   |   |   |   |   |   |   |   |   |  
novice     ::---:++=::=.-@:+=....=.:. ...+:..       
casual     ...:..::::.-.:=.--..:.-.:..:..@=--: :.   
skilled      :.: ::-::=.:-.--...::.:: :.:@*+--.--   
expert       .   . .   ... .: ..  ..    .@**:  .    
```

### Sections (share of all deaths in the tier)

| section | beats | novice | casual | skilled | expert |
| --- | --- | ---: | ---: | ---: | ---: |
| INTRO (intro) | 0-32 | 17% | 9% | 7% | 6% |
| BUILD (build) | 32-64 | 30% | 20% | 20% | 10% |
| DROP (drop) | 64-112 | 38% | 32% | 27% | 19% |
| BREAK (break) | 112-128 | 3% | 6% | 6% | 4% |
| DROP 2 (drop) | 128-160 | 12% | 33% | 39% | 62% |
| OUTRO (outro) | 160-168 | 0% | 0% | 0% | 0% |

### Frustration spikes (top 5 per tier)

A spike is a cue that causes more than 15% of all deaths in its tier. Flagged rows are marked.

- **novice**: beat 65 (spike at beat 65.5, x 264.3) 7%, spike 75%, fall 19%, lapse 5%; beat 36 (saw at beat 36.5, x 146.0) 5%, saw 90%, lapse 10%; beat 97 (spike at beat 97.5, x 430.7) 4%, spike 95%, lapse 5%; beat 78 (spike at beat 78.75, x 332.2) 2%, spike 89%, lapse 11%; beat 8 (spike at beat 8.5, x 34.0) 2%, spike 65%, lapse 35%
- **casual**: beat 128.5 (spike at beat 128.5, x 572.4) 4%, spike 100%; beat 65 (spike at beat 65.5, x 264.3) 4%, spike 61%, fall 30%, lapse 9%; beat 97 (spike at beat 97.5, x 430.7) 3%, spike 91%, lapse 9%; beat 131.5 (spike at beat 131.5, x 589.2) 3%, spike 100%; beat 130 (spike at beat 129.5, x 578.0) 2%, crash 93%, lapse 7%
- **skilled**: beat 128.5 (spike at beat 128.5, x 572.4) 4%, spike 100%; beat 156.5 (spike at beat 156.75, x 732.1) 3%, spike 89%, lapse 11%; beat 130 (spike at beat 129.5, x 578.0) 2%, crash 82%, lapse 18%; beat 65 (spike at beat 65.5, x 264.3) 2%, fall 63%, spike 25%, lapse 13%; beat 139 (spike at beat 138.5, x 628.4) 2%, crash 100%
- **expert**: beat 128.5 (spike at beat 128.5, x 572.4) 9%, spike 100%; beat 135 (spike at beat 134.5, x 606.0) 8%, crash 92%, lapse 8%; beat 139 (spike at beat 138.5, x 628.4) 8%, crash 100%; beat 130 (spike at beat 129.5, x 578.0) 7%, crash 100%; beat 131.5 (spike at beat 131.5, x 589.2) 5%, spike 100%

### Boredom zones (more than 8 beats with no cue)

None.

### Cue fairness (window narrower than a judged OK input)

A judged OK input (+-125 ms) that dies means the judgement promises something the level does not deliver. Listed narrowest first.

- beat 151 (jump, pit): survives [-117, +95] ms
- beat 152 (jump, spike x3): survives [-146, +95] ms
- beat 121 (jet, no object (cue only)): survives [-220, +96] ms
- beat 156.5 (ring, ring, spike x5): survives [-110, +97] ms
- beat 149 (ring, ring, pit): survives [-248, +98] ms
- beat 117 (jet, no object (cue only)): survives [-220, +98] ms
- beat 125 (jet, no object (cue only)): survives [-220, +98] ms
- beat 52 (jet, spike x6): survives [-220, +100] ms
- beat 60 (jet, spike x6): survives [-220, +100] ms
- beat 53.5 (jet, spike x6): survives [-220, +101] ms
- beat 61.5 (jet, spike x6): survives [-220, +101] ms
- beat 72.5 (ring, ring, pit): survives [-inf, +102] ms

### Verdicts

- FAIL: skilled median 3 (target skilled median 15..60): FAIL

### Tuning notes for the level designer

- Cues where a judged OK input (+-125 ms) can already kill: beat 151 (pit, window [-117, +95] ms); beat 152 (spike x3, window [-146, +95] ms); beat 121 (no object (cue only), window [-220, +96] ms); beat 156.5 (ring, spike x5, window [-110, +97] ms). For the first one, the landing needs about 0.10 tiles more room for early inputs and 0.39 for late ones (or move the obstacle a tile).
- HARD target missed for skilled: too easy (median 3, skilled median 15..60). Add a difficulty spike or shorten the gaps between cues.
