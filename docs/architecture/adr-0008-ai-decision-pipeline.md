# ADR-0008: AI Decision Pipeline and GameContext Accessor

## Status

Accepted

## Date

2026-06-25

## Engine Compatibility

| Field | Value |
|-------|-------|
| **Engine** | Vanilla JS — no engine APIs |
| **Domain** | Gameplay |
| **Knowledge Risk** | LOW |
| **References Consulted** | `src/entities/SimBrain.js`, `src/core/GameContext.js`, `src/ai/UtilityAIPlanner.js`, `src/ai/NeedDrivenPlanner.js` |
| **Post-Cutoff APIs Used** | None |
| **Verification Required** | None — shipping in v1.0.0 |

## ADR Dependencies

| Field | Value |
|-------|-------|
| **Depends On** | ADR-0003 (AI emits events via EventBus), ADR-0004 (SimBrain.update called each tick via game.sims), ADR-0007 (person records + game.sims feed social planning) |
| **Enables** | None |
| **Blocks** | None |
| **Ordering Note** | GameContext must be set before any SimBrain.update() runs — enforced by Game.js/HeadlessRuntime constructor order |

## Context

### Problem Statement

30+ AI modules need access to shared game state (active Sims, clock, relationship
systems, population). Without a documented accessor, modules reached into
`window._game` / `globalThis._game` directly — non-testable in headless and coupled
to the browser globals. In parallel, the decision planning pipeline has accreted
stages over time without a canonical ordering document, making it unclear where new
behaviors (mood-driven, goal-driven, calendar-driven) should be inserted.

### Constraints

- AI modules must be testable headlessly without DOM or `window` object.
- The planning pipeline must be ordered by urgency — critical physical survival above
  all else; idle only when nothing else applies.
- New behaviors must be insertable at the correct priority without breaking existing ones.
- `SimBrain` is rebuilt on id adoption (ADR-0007) — all subsystems must be re-creatable
  from the Sim alone, with no external references captured before construction.

### Requirements

- AI modules must access game state through a single documented interface.
- The planning pipeline must have a canonical stage ordering.
- GameContext must be injectable for tests (replacing the real game with a mock).

## Decision

### Part 1 — GameContext Singleton Accessor

`src/core/GameContext.js` is a module-level singleton with typed accessors that
replaces all direct `window._game` / `globalThis._game` references in AI code:

```js
GameContext.set(game)          // called once at startup (Game.js / HeadlessRuntime)
GameContext.game               // full game instance
GameContext.get(key)           // safe: _game?.[key], undefined if not initialised
GameContext.sims(excludeId)    // active Sim array, optionally filtered
GameContext.simById(id)        // → Sim | null
GameContext.hour               // clock.hour, defaults 12 if clock absent
GameContext.day                // clock.day
GameContext.socialDynamics     // → SocialDynamicsSystem | null
GameContext.relationshipGraph  // → RelationshipGraph | null
GameContext.population         // → PopulationSystem | null
GameContext.memorySystem       // → MemorySystem | null
GameContext.ready              // boolean — true if set() was called
GameContext.reset()            // → null; called by HeadlessRuntime teardown
```

**Test usage**: `GameContext.set(mockGame)` + `GameContext.reset()` in teardown allows
any AI module to be tested without a browser or real game instance.

**Invariant**: AI modules must not access `window._game`, `globalThis._game`, or any
other global game reference directly. All game state access goes through `GameContext`.

### Part 2 — Six-Stage AI Decision Pipeline

`SimBrain.update(dt)` runs the planning pipeline on each tick when the action queue is
empty (or after interrupts clear it). Stages are ordered by urgency:

```
Pre-planning interrupts (fire regardless of queue state):
  [0a] Neurotic mood crash — if neurotic > 0.4 and tier flips to 'miserable': clear queue
  [0b] Critical need mid-execution interrupt — if current action is Social/Idle and
       hunger < 16 OR bladder < 14 OR energy < 12: clear queue (lets stage 1 fire next tick)

Planning (fires only when queue is empty and no player override is active):
  [1] Critical physical needs preemption
      NeedDrivenPlanner.planFor(mostCriticalNeed, { force: true }) if any need
      below threshold (hunger 16, bladder 14, energy 12). Returns immediately.

  [2] Household bonding (timer-driven)
      Every 60–120 game-minutes, seek the most compatible present housemate
      for a SocialAction. Drives household co-location → romance → births.
      Physical crises (stage 1) still take absolute priority.

  [3] Utility AI (scored, history + goals + wellbeing + context + emotion-aware)
      UtilityAIPlanner.plan() — scores all object and social affordances using
      ExperientialBias, GoalSystem, WellbeingAmbition, ContextualNoise, and
      personality weights. Returns the top-K scored actions.

  [4] Need-driven fallback
      NeedDrivenPlanner.plan() — selects the most urgent non-critical need
      and plans an action to address it. Fires when Utility AI returns nothing.

  [5] Social fallback
      If social < (40 + outgoing × 20) and social cooldown has expired:
      initiate a SocialAction with the nearest available target.

  [6] Idle
      IdleAction for (1.5 if playful > 0.3, else 3.5) seconds.
      The terminal fallback — always non-empty.
```

### Architecture Diagram

```
SimBrain.update(dt)
  │
  ├─ Pre-planning: neurotic crash → clear queue
  ├─ Pre-planning: critical need interrupt → clear queue if Social/Idle running
  │
  ├─ if playerOverride or queue non-empty → return (do not plan)
  │
  └─ Planning (queue empty, no override):
       [1] NeedDrivenPlanner.planFor(critical) → queue + return
       [2] bonding timer → SocialAction(companion) + return
       [3] UtilityAIPlanner.plan() → queue + return
       [4] NeedDrivenPlanner.plan() → queue + return
       [5] social fallback → SocialAction(target) + return
       [6] IdleAction → queue (always)

UtilityAIPlanner
  ExperientialBias (history, avoid repeats)
  GoalSystem (goal bonuses)
  WellbeingAmbition (long-term flourishing)
  ContextualNoise (per-Sim, per-affordance, per-frame stable noise)
  personality (outgoing, neurotic, playful, nice, ambitious)
  clock.hour (time-appropriate affordance weighting)

GameContext ← set by Game.js / HeadlessRuntime constructor
  ↑ read by UtilityAIPlanner, NeedDrivenPlanner, SocialAction, SimBrain
```

### Key Interfaces

```js
// GameContext (src/core/GameContext.js)
GameContext.set(game)                // register game instance
GameContext.sims(excludeId)          // → Sim[] filtered
GameContext.get('socialDynamics')    // → system | undefined

// SimBrain (src/entities/SimBrain.js)
new SimBrain(sim)                    // builds all subsystems from sim
brain.update(dt)                     // runs one planning tick
brain.override(actions)              // player-directed action injection
brain.destroy()                      // teardown (called on id adoption)

// Pipeline planner contracts:
new NeedDrivenPlanner(sim).plan()         // → Action[] addressing most urgent need
new UtilityAIPlanner(sim).plan()          // → Action[] top-K scored affordances
```

## Alternatives Considered

### Alternative 1: Direct window._game Access in AI Modules

- **Description**: AI modules reference `window._game.socialDynamics` etc. directly
  (the pre-v1.0 pattern in some modules).
- **Pros**: No abstraction.
- **Cons**: Non-testable in Node.js (no `window`); tightly coupled to browser globals;
  fails silently in headless.
- **Rejection Reason**: Breaks headless tests; `GameContext` was introduced to fix this.

### Alternative 2: Dependency Injection into Every AI Constructor

- **Description**: Pass `socialDynamics`, `clock`, `population`, etc. as constructor
  arguments to every planner and action.
- **Pros**: No global state; maximally testable.
- **Cons**: 30+ constructors updated; every new dependency widens the constructor
  signature of every planner; SimBrain construction becomes a factory that knows about
  all sub-dependencies.
- **Rejection Reason**: Disproportionate cost; `GameContext.set(mock)` achieves equivalent
  testability with zero constructor changes.

### Alternative 3: Single Monolithic Planner (no stage ordering)

- **Description**: One planner scores all possible actions including critical needs
  and social, using score magnitude to determine priority.
- **Pros**: Unified algorithm, no stage-specific logic.
- **Cons**: Score calibration across wildly different categories (survival vs leisure)
  is fragile; a miscalibrated weight could let a Sim idle while starving. Stages encode
  guarantees (e.g. "critical need ALWAYS fires") that scores cannot.
- **Rejection Reason**: Safety guarantees for survival actions require hard stage ordering,
  not soft scoring.

## Consequences

### Positive

- AI modules are testable headlessly via `GameContext.set(mock)`.
- New behaviors have a canonical slot: survival (stage 1), social bonding (2), scored
  utility (3), need fallback (4), social fallback (5), idle (6).
- The pipeline's urgency ordering prevents Sims from dying of thirst while socializing.

### Negative

- `GameContext` is module-level global state — concurrent test runs that share a module
  graph may interfere with each other's `_game` reference.
- Stage ordering is implicit in `SimBrain.js` control flow; a new contributor unfamiliar
  with the ordering may insert at the wrong stage.

### Risks

- **Risk**: A new stage is inserted at the wrong priority, e.g. a goal-driven interrupt
  that fires before critical needs.
  **Mitigation**: This ADR documents the canonical ordering; code review validates stage placement.
- **Risk**: `GameContext` is read before `set()` is called (during module-level init).
  **Mitigation**: All accessors use optional chaining (`_game?.prop`) and return safe defaults.

## GDD Requirements Addressed

| GDD System | Requirement | How This ADR Addresses It |
|------------|-------------|--------------------------|
| docs/TECHNICAL.md | Decision pipeline: preemption → bonding → UtilityAI → NeedDriven → Social → Idle (TR-ai-001) | SimBrain.update() 6-stage pipeline documented |
| docs/TECHNICAL.md | GameContext typed-accessor singleton replacing window._game in AI modules (TR-ai-002) | GameContext.js with set/get/reset; all AI modules import it |
| docs/FUNCTIONAL.md | Sims live autonomously, satisfying needs and interacting | Pipeline ensures survival needs are always addressed; idle only when all needs and social are met |

## Performance Implications

- **CPU**: Pipeline runs per-Sim per tick only when queue empties — typically once
  every few seconds of game time. O(affordances × Sims) for Utility AI scoring.
- **Memory**: SimBrain holds 10 subsystem instances per Sim; bounded by on-lot Sim count
  (typically 2–6 household + up to 4 visitors).
- **Load Time**: No impact.
- **Network**: No impact.

## Migration Plan

Already shipped in v1.0.0. This ADR retroactively documents the design.
A partial migration from `window._game` to `GameContext` is complete; any remaining
direct global accesses in AI modules should be migrated to `GameContext` as found.

## Validation Criteria

- A Sim with hunger < 16 always takes a hunger-fixing action before any social or idle
  action (stage 1 fires reliably).
- `UtilityAIPlanner.plan()` works when `GameContext.set(mockGame)` is called — no
  `window.location` or DOM dependency.
- `GameContext.reset()` after a test leaves no state that leaks into the next test.

## Related Decisions

- ADR-0003: EventBus — AI stages emit `domain:event` (e.g., `social:interaction`, `career:event`)
- ADR-0004: Simulation Loop — `SimBrain.update(scaled)` called each tick via `game.sims`
- ADR-0005: Data-Driven Config — UtilityAI scoring uses `cfg.ai.*` weights and `cfg.socialUtility.*`
- ADR-0007: Population & Entity Identity — `GameContext.sims()` and `GameContext.population`
  used in planning; social targets come from `game.sims`
