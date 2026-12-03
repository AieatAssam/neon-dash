# Neon Dash: Genre Design Brief (one-tap rhythm auto-runner)

Scope: generic genre mechanics only. Do not copy any existing game's levels, art, music, names or exact layouts.

**Source quality note.** Wikipedia and osu! wiki fetches failed (DNS blocked in this session), so the osu! numbers come from search snippets and conflict in places. Most design numbers below are **engineering targets (heuristics)**, not published data. They are marked `[H]`. Items marked `[S]` have a source at the end. Verify all `[H]` numbers by playtesting.

---

## 1. Core loop and retry loop

1. **Restart must be under 0.5 s from death to playable.** No death animation longer than ~0.3 s, no fade-out screen, no "Game Over" menu in the main loop. `[H]` Geometry-Dash-style games are praised for near-zero time-to-retry `[S: worldarchitecture.org, robinpowered]`.
2. **One key restarts.** The same tap that starts the run restarts it. Do not require a menu click. `[H]`
3. **Show attempt count and best %.** Display `Attempt N` and `Best 62%` on the death screen. Visible counters are a core part of the loop; they make failure feel like progress `[S: GD wiki/community mod for attempt counts]`.
4. **Show progress % on death.** Progress = distance to end / level length. Display the % reached on the death frame. Each attempt should move the number up or leave it at best. `[H]`
5. **Near-miss feedback: show, don't manipulate.** Research on near-misses (Candy Crush study, Larche et al. 2017) shows they increase urge to continue and frustration `[S: PMC5445157, Springer 10.1007/s11469-019-00070-9]`. Use it for honest feedback ("You reached 94%") and a new-best flash. Do not add fake near-misses or random "almost" outcomes; the literature is mostly gambling-based and designers call the technique manipulative `[S: psychologyofgames.com, gamedeveloper.com]`.
6. **Deaths should be legible causes.** Each death should map to one visible object and one wrong input. Players retry when they can name their error `[S: robinpowered, worldarchitecture]`.
7. **Level teaches without text.** Introduce each mechanic in an isolated, safe, one-obstacle segment first, then combine. Put the first use of any new mechanic in the first 10% of the level. `[H]`
8. **Flow target.** Chen's flow model: keep players between boredom (challenge < skill) and frustration (challenge >> skill) `[S: Chen, CACM 2007; Csikszentmihalyi channel model]`. Practically: after 3 deaths in one section, shorten the next section or make its gaps wider (see §6). But the flow-balance evidence is mixed: a 2023 preregistered study found balance did not predict positive play experience `[S: PMC11289307]`. Use difficulty ramps as a soft tool, not a precise controller. `[H]`
9. **Checkpoints.** Practice checkpoints at section boundaries, placed before hard sections, not inside them. Too-dense checkpoints stop players learning how sections connect `[S: GD Practice Mode wiki and guides]`. `[H]` Suggested: 1 checkpoint per 15–25 s of level.

## 2. Level design: beats, drops and readability

10. **Snap obstacles to a beat grid.** Pick the BPM and a grid (1/4, 1/8 note). Every obstacle time = a grid tick. Build a mapping tool that writes `{ t_ms, type }` from the track. `[S: GD-style guides recommend marking beat timestamps and placing obstacles on them]`.
11. **Obstacle density per beat (targets, `[H]`):**
   - Easy: ≤0.5 obstacles per beat (one per 2 beats), no bursts over 2 beats.
   - Normal: ≤1 per beat, bursts up to 4 beats.
   - Hard: up to 2 per beat, bursts up to 8 beats.
   - Expert: up to 3–4 per beat for short bursts (≤2 bars). Require a rest of ≥1 bar after a burst.
12. **Map song structure to modes.** Each section (intro, verse, build, drop, breakdown, outro) gets one design role:
   - Intro/verse: teach or pace (low density).
   - Build: rising density and speed.
   - Drop: peak density or speed change, tied to a mechanic change (e.g., gravity flip, speed x1.5).
   - Breakdown: rest or a quiet, readable section.
   Sync mode/speed changes to the first beat of a new phrase (every 4 or 8 bars), never mid-phrase `[S: GD-style mapping guidance; H for specifics]`.
13. **Pacing: tension and release.** Alternate ~8–16 bar hard blocks with 2–4 bar easy blocks. A pure hard run without release causes quitting; a pure easy run causes boredom `[H]`.
14. **Telegraph.** An obstacle must be visible at least 1.0 s before it reaches the player (distance = 1.0 × run speed). Use a colour or shape that stands out from background, and a consistent colour per hazard type `[H]`.
15. **Fairness rules.**
   - Minimum recovery gap after landing: 0.5 beat (normal), 0.25 beat (hard). `[H]`
   - Any jump or pattern must be possible at the level's speed with a single, consistent input. Test each pattern with a bot. `[H]`
   - Never place an obstacle that requires input in the same frame the previous one is cleared.
16. **Hitbox forgiveness.** Collision boxes should be smaller than the sprite (typically 60–75% of the visible size; shrink points or tips further). Use generous collision on the player's body, tighter on spikes' tips. `[H]`
17. **Sight-reading vs memorisation.** The game should reward reading patterns, not memorising them. Vary patterns per level, use procedural remix (seeded) for a fraction of obstacles, and avoid repeated identical bars more than 2 times. Sight-reading gives replayability; pure memorisation makes levels feel like one-off puzzles. Bit.Trip Runner reviews describe its difficulty as memorisation-heavy and punishing, which is a known criticism `[S: Engadget 2010, Destructoid]`.

## 3. Mechanic variety (cost vs. variety)

Ranking by variety per implementation cost, for a small web game (`[H]`, mechanics listed as generic forms):

| Rank | Mechanic | Cost | Variety value | Notes |
|---|---|---|---|---|
| 1 | Jump (tap) | Low | Base | Single button, always on |
| 2 | Gravity flip | Low | High | Flip vertical velocity and the sprite; one flag |
| 3 | Speed change (portal) | Low | High | Multiply scroll speed; re-time the beat grid |
| 4 | Mid-air jump ring/orb | Low | Medium | Extra jump on tap in zone |
| 5 | Jump pad | Low | Medium | Set vertical velocity on contact |
| 6 | Hold-to-fly vehicle | Medium | High | Hold to rise, release to fall; new control feel |
| 7 | Size change | Medium | Medium | Scale sprite and hitbox; changes gaps |
| 8 | Wave / zigzag | Medium | High | Constant diagonal motion; hard to read, use sparingly |
| 9 | Dual mode (two avatars) | High | High | Two sprites, shared inputs; expensive to balance |

Rule: ship 1–3 mechanics first (jump, gravity flip, speed change). Add the hold-to-fly vehicle and wave in phase 2. Each mechanic should have its own section colour/tint so the player knows the mode.

Mechanic reference: The Geometry Dash-style portals set game mode, gravity, size, mirror, speed, and dual state `[S: GD Portals wiki]`. Speed portals in that genre include 0.5x, 2x and 3x `[S: GD Portals wiki, version history]`. Use the same generic set with your own art.

## 4. Rewarding timing

18. **Two windows, not one.**
   - *Survival window*: wide, so the player does not die on a near-miss. Generous collision (rule 16).
   - *Judgement window*: tight, used only for score, combo and rank.
   Example for a 120 BPM track (beat = 500 ms): PERFECT ±30 ms, GREAT ±60 ms, GOOD ±100 ms, OK ±150 ms (score only), MISS beyond. `[H]`
19. **Judgement windows in published games.** osu!mania sets GREAT half-width = 64 − 3×OD ms, GOOD 97 − 3×OD, OK 127 − 3×OD, MEH 151 − 3×OD, MISS 188 − 3×OD, with PERFECT fixed at ±16 ms `[S: osu! wiki snippet; the Mintlify page gives conflicting numbers, so trust the official wiki]`. Griff's example uses 45 / 90 ms `[S: dev.to tutorial and snippet]`. Tutorial example: ±20 / ±50 / ±100 ms. Pick one scheme and keep it fixed; do not change windows with performance `[S: dev.to]`.
20. **Beat-relative windows.** Express judgement windows as a fraction of the beat, so they scale with BPM. Example: PERFECT = 0.06 beat, GREAT = 0.12 beat, GOOD = 0.20 beat. `[H]`
21. **Reward on-beat input, not just survival.** Score = survival + timing. Each jump that lands in PERFECT/GREAT adds to combo. `[H]`
22. **Combo and multiplier.** Multiplier steps: x1 at start, x2 after 10 consecutive GREAT-or-better, x3 after 25, x4 after 50. Any GOOD or worse resets to x1 (or halves). Cap at x4 to keep score readable. `[H]`
23. **Ranks: S/A/B/C.** Rank on two axes: completion (must finish) and timing accuracy.
   - S: 100% completion, ≥ 90% GREAT-or-better, ≤ 0 deaths.
   - A: 100% completion, ≥ 75% GREAT-or-better.
   - B: 100% completion.
   - C: incomplete. Show percentage.
   These thresholds are `[H]`; tune with playtest data.
24. **Score attack.** Track best score per level and per day. Show personal-best delta on death. Leaderboard can be local-only.

## 5. Meta and retention (cheap for a localStorage-only web game)

25. **Collectibles (hidden coins).** 3 coins per level, placed off the main path (require a deliberate jump or a risky line). Coins unlock cosmetics or a secret level. Cheap: a boolean per coin in localStorage. `[H]`
26. **Unlockable cosmetics.** Unlock trail, icon, colour theme at milestones: 25%, 50%, 100% best, total attempts (e.g., 100, 1000), and coins collected. Cost: a table of unlock conditions; no server. `[H]`
27. **Practice mode.** Checkpoints at section boundaries (rule 9). Practice runs do not count for score or rank. `[H]`
28. **Daily challenge.** One seeded level per calendar day (seed = date string). Same obstacles for everyone. Store best-of-day locally. Daily challenges are a proven replayability driver `[S: Game Developer, "The Understated Genius of the Spelunky Daily Challenge"; "The 24-Hour Ticket"]`. Caveat: local-only leaderboards do not compete with other players; be honest about that in UI.
29. **Endless/remix mode.** Seeded procedural generator stitches short bars from the song's section map. Unlimited replay. `[H]`
30. **Ghost replay.** Store input timestamps only (a few hundred bytes per run). Replay the best run as a faded ghost. Helps learning loop `[S: Game Developer daily-run discussion suggests ghost replays for daily runs]`.
31. **Stats.** Total attempts, deaths by obstacle type, time played, best % per level. Cheap; shows progress. `[H]`
32. **Achievements.** 10–20 achievements at most. Each triggers on a milestone (first full clear, first S rank, 100 deaths, first daily). Small reward loop without server. `[H]`
33. **Persistence.** localStorage is fine for per-device progress. Wrap every read/write in try/catch; the game must work without storage. `[H]`
34. **Daily streak: optional.** Streaks add pressure if strict. Keep as a bonus, not a penalty `[S: GameGrin "Do streaks and leaderboards still work"]`.

## 6. Difficulty targets

Targets for a normal run. All `[H]` unless noted.

| Tier | Level length | Attempts to clear (median target) | Obstacles per beat (avg / burst) | Retry gap |
|---|---|---|---|---|
| Easy | 20–30 s | 3–10 | 0.3–0.5 / ≤1 | 1 beat |
| Normal | 30–60 s | 10–30 | 0.5–1 / ≤2 | 0.5 beat |
| Hard | 60–90 s | 30–100 | 1–2 / ≤4 | 0.25 beat |
| Expert | 90–120 s | 100–500 | 2–3 / ≤8 | 0.25 beat, no slack |

- Level length target: 30–60 s for the main levels. Short levels increase "one more try".
- Attempts: "hundreds of tries" is normal for the hardest levels in the genre `[S: beginner guide reference, community]`. Expert-tier numbers above are design targets, not measured data.
- Difficulty ramp across a pack: level 1 Easy, level 3 Normal, level 6 Hard, final level Expert.
- Speed: start at ~ 8–10 tiles/s (normal), add ≤ 20% speed per level.
- Test: a bot or average player should clear Normal in ≤ 30 attempts on a first-time level. If not, cut the densest burst first, not the overall speed.

## 7. Implementation order (recommended)

1. Core loop: instant restart, attempt counter, progress %, best %.
2. Beat-mapping tool and fixed grid. Two windows (survival vs judgement).
3. Three mechanics: jump, gravity flip, speed change.
4. Combo, ranks S/A/B/C, score per level.
5. Practice checkpoints, coins, stats in localStorage.
6. Daily seeded level and seeded endless mode.
7. Ghost replay, cosmetics, achievements.

---

## Sources

Fetched or in search results (URLs as returned; ones marked "snippet" were not fetched in full):

- [S] https://worldarchitecture.org/architecture-projects/ppcfp/geometry-dash-unblocked-project-pages.html (quick-restart and criticism of long levels; low authority)
- [S] https://www.robinpowered.com/ (search result, "Ask a question" page; low authority, cited for failure-feedback claim)
- [S] https://geometry-dash.fandom.com/wiki/Practice_Mode (practice mode and checkpoint guidance; community wiki)
- [S] https://geometry-dash.fandom.com/wiki/Portals (portal and mode list; community wiki)
- [S] https://www.ludo.guide/guide/geometry-dash/the-ultimate-rhythm-platformer-guide/practice-mode-explained (search snippet)
- [S] https://github.com/Moebytes/Attempt-Count (attempt counter mod, shows counter is visible)
- [S] https://www.engadget.com/2010/05/25/review-bit-trip-runner/ (Bit.Trip Runner: no-mistake tolerance, memorisation demand)
- [S] https://destructoid.com/?p=65328 (Bit.Trip Runner review, penalties)
- [S] https://www.gamespot.com/bit-trip-runner/user-reviews/2200-302168/ (Bit.Trip Runner: soundtrack and stage design fit)
- [S] https://www.ncbi.nlm.nih.gov/pmc/articles/PMC5445157/ (Candy Crush near-misses increase urge to continue; Larche et al. 2017)
- [S] https://link.springer.com/article/10.1007/s11469-019-00070-9 (near-miss research, search snippet)
- [S] https://www.psychologyofgames.com/2016/09/the-near-miss-effect-and-game-rewards/ (near-miss opinion; treat as commentary)
- [S] https://medium.com/design-bootcamp/the-near-miss-effect-and-almost-winning-mechanics-378de92f88a8 (commentary, not peer-reviewed)
- [S] https://gamedeveloper.com/design/liberty-bell-liberty-bell-cherry-gaming-gambling-and-the-near-miss (opinion on manipulative near-misses)
- [S] https://cacm.acm.org/?p=1415 (Chen, "Flow in Games (and Everything Else)", CACM 2007)
- [S] https://khoury.northeastern.edu/~lieber/courses/csu670/f08/materials/p31-chen-flow-in-games.pdf (Chen flow paper, PDF)
- [S] https://pmc.ncbi.nlm.nih.gov/articles/PMC11289307 (2023 preregistered flow-balance study, search snippet)
- [S] https://old.ppy.sh/wiki/Gameplay/Judgement/osu%21mania (osu!mania judgement formulas; search snippet only, page not fetched; the fetch was blocked)
- [S] https://osu.ppy.sh/wiki/Overall_difficulty (OD definition; search result only)
- [S] https://mintlify.com/ppy/osu/game-modes/mania (conflicting windows; not trusted)
- [S] https://dev.to/skywalker_2de7de5f97df567/building-fair-rhythm-game-judgement-windows-in-javascript-1og9 (judgement windows and fixed-window advice)
- [S] https://www.gamedeveloper.com/business/the-science-craft-of-designing-daily-rewards-and-why-ftp-games-need-them (daily rewards, search result)
- [S] https://gamedeveloper.com/design/the-understated-genius-of-the-i-spelunky-i-daily-challenge (daily challenge design, search result)
- [S] https://gamedeveloper.com/design/the-24-hour-ticket-examining-daily-runs- (daily runs, search result)
- [S] https://www.gamegrin.com/articles/do-streaks-and-leaderboards-still-work (streak and leaderboard guidance, search result)
- [S] https://www.producthunt.com/p/graze-edge-rush/i-added-a-permanent-daily-wins-tally-to-my-game-and-it-changed-how-people-play (permanent daily wins tally; anecdotal)

Not reached (blocked by sandbox DNS): https://en.wikipedia.org/wiki/Geometry_Dash, https://old.ppy.sh. Add them to the allowed network if you want their full text checked.

Gaps: no published data on near-miss effects in one-tap platformers; no source for S/A/B rank tiers or score-attack thresholds; attempt-count targets in §6 are design estimates.
