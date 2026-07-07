# ADR-0004: Simulation Loop and Fixed Timestep

## Status

Accepted

## Date

2026-06-25 (updated 2026-06-29)

## Engine Compatibility

| Field | Value |
|-------|-------|
| **Engine** | Vanilla JS (browser: Three.js r0.164 + rAF; headless: Node.js, no renderer) |
| **Domain** | Core |
| **Knowledge Risk** | LOW — all APIs (requestAnimationFrame, performance.now) are within training data |
| **References Consulted** | `src/core/GameLoop.js`, `src/core/SimulationScheduler.js`, `src/core/SimulationTime.js`, `src/headless/HeadlessRuntime.js`, `src/core/Game.js` |
| **Post-Cutoff APIs Used** | None |
| **Verification Required** | None — shipping in v1.0.0 |

## ADR Dependencies

| Field | Value |
|-------|-------|
| **Depends On** | ADR-0001 (establishes HeadlessRuntime as the headless execution path) |
| **Enables** | None |
| **Blocks** | None |
| **Ordering Note** | Foundational — all system `update(dt)` contracts depend on the dt value established here |

## Context

### Problem Statement

A life simulation with 30+ interacting systems needs a consistent, predictable update
cadence that produces equivalent behavior in both the browser and in headless test runs.
Without a documented timestep contract, systems built with wrong `dt` assumptions produce
inconsistent behavior across speeds, or spiral-of-death crashes after tab backgrounding.

### Constraints

- Must run in-browser with no native thread for a dedicated sim loop (rAF is the only
  timer not throttled when a tab is visible).
- Headless runs (Vitest, `npm run headless`) execute under Node.js with no DOM or GPU.
- Movement physics, path-block timers, and AI decision cadence all depend on a small,
  stable `dt` — a single large step per game-minute teleports Sims ~3.5 cells/step and
  breaks co-location logic.
- Must support 1×, 2×, 5× simulation speed without changing system math.

### Requirements

- Must advance the simulation at a consistent sub-second dt in both runtimes.
- Must not hang or replicate missed time after tab backgrounding / screen lock.
- Headless behavior must be statistically equivalent to browser behavior.
- Per-run isolation: a headless run must not inherit state from a prior run.

## Decision

### Fixed 20 Hz Discrete Simulation Loop

The simulation advances in fixed **50 ms (0.05 s) steps** at **20 Hz** regardless
of display frame rate or simulation speed.

**Browser path** (`src/core/GameLoop.js`):

- `requestAnimationFrame` fires each frame; wall time since last frame is computed.
- Wall time is capped at **250 ms** (`MAX_FRAME_MS`) before accumulation — prevents
  the spiral of death when a tab resumes after backgrounding (the missed time is
  discarded; it cannot be simulated accurately anyway).
- Accumulated time is drained in 50 ms chunks; each chunk calls `onUpdate(0.05)`.
- `onRender()` fires once per rAF frame, decoupled from sim step count.
- The composition root leaves `GameLoop` at 1×. `Game._update(dt)` applies the
  selected `clock.speed` once and advances the persistent simulation timeline by
  `dt * clock.speed`.

**Headless path** (`src/headless/HeadlessRuntime.js`):

- `run({ ticks })` counts **game-minutes** (external unit). Each game-minute is
  sub-stepped into **20 × 0.05 s frames** (`SUBSTEPS = 20`, `SUBSTEP_DT = 0.05`),
  matching the browser fixed step exactly.
- This ensures movement (cell/step), cooldown timers, and AI cadence match the
  browser; linear integrations are unaffected (20 × 0.05 = 1.0).

**Speed multiplier application**:

Systems receive a `scaled` argument, not raw `dt`. Both runtime composition roots
compute `scaled = dt * clock.speed`, advance `simulationTimeSeconds`, update the
calendar, and delegate the same ordered pipeline to `SimulationScheduler`.
Systems must use their `dt` argument and `SimulationTime` for deadlines; they must
not multiply by `clock.speed` or use wall-clock time themselves.

**Persistent timeline and save compatibility**:

- `simulationTimeSeconds` is the monotonic gameplay timeline.
- `tick` remains a legacy/update counter and external headless run counter; it is
  not the authority for new deadlines.
- Save format v3 persists `simulationTimeSeconds`.
- Save format v2 is accepted and migrated by seeding the timeline from `tick`.
- Deadline fields ending in `Time` are authoritative. `*Tick` aliases remain in
  serialised records while old saves and call sites are supported.

**Per-run isolation**:

Module-level singletons that accumulate state across runs are reset at
`HeadlessRuntime` construction. `budgetSystem.reset()` is the current required
call; any new singleton added to the shared import graph must follow the same
pattern. `GameContext.reset()` is called at teardown.

### Architecture Diagram

```
Browser:
  rAF tick (every ~16 ms at 60 fps)
    wall = min(now - lastTime, 250ms)
    accumulator += wall
    while accumulator >= 50ms:
      Game._update(dt=0.05)
        scaled = 0.05 * clock.speed
        simulationTimeSeconds += scaled
        update calendar; emit clock:dayChanged on rollover
        SimulationScheduler.update(scaled)
      accumulator -= 50ms
    renderer.render()   ← once per rAF regardless of step count

Headless:
  for each game-minute (tick):
    for sub in 0..19:          (20 sub-steps × 0.05 s = 1.0 s of sim at 1×)
      simulationTimeSeconds += 0.05 * clock.speed
      update calendar
      SimulationScheduler.update(0.05 * clock.speed)
```

### Key Interfaces

```js
// Browser loop composition root:
new GameLoop({ onUpdate(dt: 0.05), onRender() })
// dt is always exactly 0.05 — never variable.
// Game._update applies clock.speed exactly once.

// System contract:
system.update(scaled)  // scaled = 0.05 * clock.speed

// Deadline contract:
simulationNow(game)
deadlineAfter(game, durationSeconds)

// Headless execution:
const runtime = new HeadlessRuntime({ speed, seed });
runtime.run({ ticks: 2000 });   // ticks = game-minutes

// Per-run isolation:
budgetSystem.reset();   // called in HeadlessRuntime constructor
GameContext.reset();    // called in HeadlessRuntime teardown
```

## Alternatives Considered

### Alternative 1: Variable Timestep (raw rAF dt)

- **Description**: Pass the actual frame duration to `update(dt)` instead of a
  fixed 50 ms chunk. Each frame calls `update(wall_ms / 1000)`.
- **Pros**: Simpler loop (no accumulator).
- **Cons**: dt varies per machine and monitor Hz; needs decay and cooldown formulas
  produce different results at 30 fps vs 144 fps. Speed multiplier would require
  clamping. Headless can't produce equivalent behavior without faking wall time.
- **Rejection Reason**: Non-deterministic across hardware; incompatible with the
  headless parity requirement.

### Alternative 2: Single Large Step per Game-Minute (headless only)

- **Description**: Drive headless with `dt = 1.0` per game-minute (no sub-stepping).
- **Pros**: Headless runs faster.
- **Cons**: Sims teleport ~3.5 cells/step; path-block timeouts and AI co-location
  checks never fire correctly. Observed: social interaction counts became an artifact
  of teleportation, not real proximity. Already tried and reverted.
- **Rejection Reason**: Behavior divergence between headless and browser; the
  sub-stepping overhead is acceptable (~20× more loop iterations, still fast).

### Alternative 3: Dual-Rate Loop (higher render Hz, lower sim Hz)

- **Description**: Render at full display Hz; run sim at a lower rate (e.g., 10 Hz).
- **Pros**: Reduces sim overhead per second.
- **Cons**: Interpolating mesh positions between sim steps adds view-layer complexity.
  There is no physics that needs a physics substep pattern; 20 Hz is already well
  within budget for this social sim.
- **Rejection Reason**: YAGNI — no measured performance problem justifies the
  complexity.

## Consequences

### Positive

- All systems receive a stable scaled timestep derived from a fixed `dt = 0.05`;
  formulas that integrate over time are simple and stable.
- Headless and browser produce statistically equivalent Sim behavior.
- Browser and headless share one ordered `SimulationScheduler`.
- Delayed state survives save/load independently from render/update counters.
- Tab-resume is safe: MAX_FRAME_MS cap prevents time debt accumulation.
- Speed changes (`clock.speed`) require no system-level code changes.

### Negative

- At high speed each fixed step carries a larger scaled delta. Systems with
  threshold-based transitions must remain correct when a deadline is crossed.
- Browser and headless still have separate loop drivers, although system ordering
  is shared by `SimulationScheduler`.

### Risks

- **Risk**: A system inadvertently uses wall time or `Date.now()` instead of the
  `dt` argument, producing speed-dependent behavior.
  **Mitigation**: Systems must accept and use the `scaled` argument; wall-clock
  reads in system `update()` are forbidden.
- **Risk**: A new module singleton is added without a `reset()` call, causing
  headless run contamination.
  **Mitigation**: Document the pattern here; code-review gate for new singletons.

## GDD Requirements Addressed

| GDD System | Requirement | How This ADR Addresses It |
|------------|-------------|--------------------------|
| docs/FUNCTIONAL.md | Needs decay over time at consistent rates (hunger, energy, etc.) | Fixed 0.05 s dt ensures per-tick decay is uniform across speeds and runtimes |
| docs/TECHNICAL.md | Fixed 20 Hz loop + sub-stepping (TR-headless-002) | GameLoop at 20 Hz; HeadlessRuntime sub-steps 20 × 0.05 per game-minute |
| docs/TECHNICAL.md | Per-run isolation for headless despite persistent module singletons (TR-headless-003) | `budgetSystem.reset()` + `GameContext.reset()` at construction/teardown |
| docs/TECHNICAL.md | Toolbar supports 1×, 2×, 5× speed | Speed multiplier via `clock.speed` applied before accumulation in GameLoop |

## Performance Implications

- **CPU**: Catch-up is bounded to 5 fixed steps per rAF frame by
  `MAX_FRAME_MS / TICK_MS`. The selected game speed changes scaled simulation
  progress, not the number of update calls.
- **Memory**: Single `_accumulator` float; no frame history.
- **Load Time**: No impact.
- **Network**: No impact.

## Migration Plan

SaveLoad migrates v2 saves to v3 in memory. No destructive storage migration is
required. Legacy `*Tick` deadline aliases remain readable during the transition.

## Validation Criteria

- `tests/GameRuntime.test.js` fixes browser system order, speed scaling, day rollover,
  and autosave-after-restore behavior.
- `tests/SimulationTime.test.js` covers timeline advancement and legacy fallback.
- `tests/SaveLoadMigration.test.js` covers v2-to-v3 migration and future-version rejection.
- Headless 10k-tick runs (seed 5) produce consistent summary metrics across repeated
  runs (no cross-run singleton contamination).
- No browser performance regression: at 5× speed on target hardware, rAF stays above
  30 fps (accumulator drains without exceeding MAX_FRAME_MS budget per frame).

## Related Decisions

- ADR-0001: Three.js View Layer — establishes HeadlessRuntime as the headless path
- ADR-0003: EventBus — systems emit events during `update(scaled)` using this bus
