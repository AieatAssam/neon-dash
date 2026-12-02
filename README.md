# NEON DASH

An original one-tap rhythm auto-runner, with neon rave visuals. Every obstacle
sits on the beat, and hitting the beat exactly is what scores. Chain PERFECTs
to build the multiplier, fill the hype meter and trigger OVERDRIVE.

Phase 1 of a from-scratch rewrite. It has one level, **Voltage Alley**
(136 BPM, about 72 s), which covers five play modes: Runner, Jet, Flip, Zig
and Hop.

## Play

| | Touch | Keyboard |
| --- | --- | --- |
| Jump, flip or thrust (hold for jet or zig) | Tap or hold anywhere | Space, Up, W or click |
| Pause | ⏸ | P or Esc |
| Retry | Tap after a crash | R |
| Mute | | M |

Practice mode respawns you at checkpoints. Each level hides three shards off
the main line. Ranks run S+, S, A, B and C, based on timing accuracy.

## Development

```bash
npm ci
npm run dev            # dev server
npm test               # deterministic sim, judgement, mechanics and level tests
npm run verify-levels  # validator, cue bot, perfect-play solver, timing windows per cue
npm run layout         # Playwright smoke tests at three screen sizes
npm run build          # strict type-check and production build to dist/
```

TypeScript and Vite. No game engine. The core in `src/sim` is a pure,
deterministic 240 Hz simulation driven by song time. Levels are written in
beats with a small DSL. The game renders with Canvas 2D, and a WebGL2 tier is
planned. The architecture, contracts, DSL reference and known gaps are in
[docs/DESIGN.md](docs/DESIGN.md).

## Credits

All code, music (synthesised at load time), sound effects and art are
original. See [ATTRIBUTION.md](ATTRIBUTION.md). Earlier research notes are in
`docs/archive` and `docs/research`.

## License

[MIT](LICENSE).
