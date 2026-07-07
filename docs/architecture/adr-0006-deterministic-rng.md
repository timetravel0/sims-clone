# ADR-0006: Deterministic RNG — Mulberry32 via Math.random Monkey-Patch

## Status

Accepted

## Date

2026-06-25

## Engine Compatibility

| Field | Value |
|-------|-------|
| **Engine** | Vanilla JS — no engine APIs used; Math.random is the global replaced |
| **Domain** | Core |
| **Knowledge Risk** | LOW |
| **References Consulted** | `src/core/Rng.js`, `src/headless/HeadlessRuntime.js`, `src/core/Game.js` |
| **Post-Cutoff APIs Used** | None |
| **Verification Required** | Verify that `HeadlessRuntime` applies the seed before first system call (open gap — see Decision) |

## ADR Dependencies

| Field | Value |
|-------|-------|
| **Depends On** | ADR-0004 (HeadlessRuntime is the headless execution path this ADR must integrate with) |
| **Enables** | None |
| **Blocks** | None |
| **Ordering Note** | Should be resolved before deterministic test runs are relied upon for CI regression |

## Context

### Problem Statement

The simulation uses `Math.random()` throughout — AI scoring, illness rolls, career
events, food poisoning, personality drift. Without seeding, two runs with identical
inputs produce different outputs, making bug reproduction and test regression impossible.

### Constraints

- Hundreds of `Math.random()` call sites exist across 30+ files. Refactoring all of
  them to accept an explicit `rng` argument would be a large, error-prone migration.
- The browser and headless paths must be seedable independently.
- The seed must be optional — an unseeded run produces normal gameplay with native
  `Math.random` quality (no degradation for production play).
- Tests that rely on deterministic output must be able to set the seed before any
  system call.

### Requirements

- A single seed value must produce the same sequence of random numbers across runs.
- Seeding must work with zero changes to existing `Math.random()` call sites.
- Must work in both browser (DOM available) and Node.js (no `window.location`).

## Decision

### Mulberry32 Global Monkey-Patch

`src/core/Rng.js` implements the **Mulberry32** 32-bit PRNG — fast, small, sufficient
quality for a social simulation (no cryptographic requirements). On request, it replaces
`Math.random` globally with a seeded closure:

```js
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a += 0x6D2B79F5;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function initRng() {
  const param = new URLSearchParams(window.location.search).get('seed');
  if (!param) return;          // no-op in production; native Math.random unchanged
  Math.random = mulberry32(parseInt(param, 10));
}
```

**Why monkey-patch**: Replacing `Math.random` globally means every existing call site
gets determinism for free. Passing an `rng` closure explicitly to 30+ systems and all
their nested calls would require a large refactor with no behavior change.

**Browser activation**: `Game.js` calls `initRng()` once at startup. The seed is
read from `?seed=N` in the URL. Absent the parameter, `Math.random` is untouched.

### Open Gap — HeadlessRuntime Seeding

`HeadlessRuntime` accepts a `seed` constructor argument and stores it (`this.seed`)
for output reporting, but does **not** call `mulberry32(seed)` or patch `Math.random`.
As a result, all `Math.random()` calls within systems run under `HeadlessRuntime`
are unseeded and non-deterministic.

The removed legacy headless model previously applied a private
`this.rng = mulberry32(seed)` closure — but this only covers calls that explicitly
use `this.rng`; system-level `Math.random()` calls are still unseeded there too.

**The fix**: `HeadlessRuntime` should apply the seed before instantiating any system:

```js
constructor({ seed = null, ... }) {
  if (seed !== null) Math.random = mulberry32(seed);
  // ... rest of constructor
}
```

`mulberry32` must be exportable from `src/core/Rng.js` for this (it is currently
not exported). This fix is tracked as a known open item for the next balancing sprint
and must be resolved before any test is written that asserts on a specific random outcome.

### Architecture Diagram

```
Browser:
  Game.js → initRng()
    reads ?seed= from URL
    if present: Math.random = mulberry32(seed)   ← global; all callsites affected
    if absent:  no-op; native Math.random untouched

HeadlessRuntime (current — gap):
  constructor(seed) → this.seed = seed   ← stored only, not applied
  system.update() → Math.random()        ← unseeded

HeadlessRuntime (target — fix pending):
  constructor(seed) → if (seed) Math.random = mulberry32(seed)
  system.update() → Math.random()        ← seeded, deterministic
```

### Key Interfaces

```js
// src/core/Rng.js — current exports
export function initRng()             // browser only; reads ?seed= from URL

// src/core/Rng.js — export needed for fix
export function mulberry32(seed)      // pure PRNG factory; to be exported for HeadlessRuntime

// Usage in tests (target state):
import { mulberry32 } from '../core/Rng.js';
Math.random = mulberry32(42);         // deterministic test setup
```

## Alternatives Considered

### Alternative 1: Explicit `rng` Argument Threaded Through All Systems

- **Description**: Add an `rng` parameter to every system constructor; pass the
  seeded generator through the dependency chain.
- **Pros**: No global state mutation; testable in isolation without side effects.
- **Cons**: Requires updating 30+ constructors and every nested call site. Large
  migration with no behavior change; ongoing overhead for every new system.
- **Rejection Reason**: Disproportionate cost for this scale; monkey-patch gives
  the same determinism outcome with zero callsite changes.

### Alternative 2: crypto.getRandomValues-based PRNG

- **Description**: Use the Web Crypto API for seeding to get cryptographic quality.
- **Pros**: Higher entropy.
- **Cons**: A social sim does not need cryptographic randomness. Async in some
  environments; overkill.
- **Rejection Reason**: YAGNI — Mulberry32 quality is sufficient for gameplay randomness.

### Alternative 3: Per-Module RNG Singletons

- **Description**: Each module that needs randomness holds its own seeded generator.
- **Pros**: Isolated; predictable per-module sequence.
- **Cons**: Requires changes to 30+ files; sequences diverge from each other if
  module load order changes.
- **Rejection Reason**: Same migration cost as Alternative 1; no meaningful advantage.

## Consequences

### Positive

- Zero existing call sites need to change — seeding is a one-line setup call.
- Reproducing bugs is as simple as adding `?seed=N` to the URL.
- Headless runs (once the gap is fixed) will produce identical outputs given the
  same seed, enabling regression tests against specific behavioral outcomes.

### Negative

- `Math.random` is global state. A seeded run affects any library that also calls
  `Math.random` (Three.js internals, etc.). In practice this is acceptable for a
  single-threaded browser app.
- The open gap means headless determinism is not yet guaranteed; tests written before
  the gap is fixed cannot rely on specific random outputs.

### Risks

- **Risk**: A future library or system caches a reference to the original `Math.random`
  before `initRng()` is called, getting the unseeded version.
  **Mitigation**: `initRng()` is called early in `Game.js` startup, before any system
  is instantiated.
- **Risk**: HeadlessRuntime fix is deferred indefinitely.
  **Mitigation**: This ADR flags it explicitly; any story requiring deterministic
  headless output must verify the fix is in place first.

## GDD Requirements Addressed

| GDD System | Requirement | How This ADR Addresses It |
|------------|-------------|--------------------------|
| docs/TECHNICAL.md | Seeded RNG (Mulberry32) for reproducible, deterministic runs (TR-det-001) | mulberry32 monkey-patch in `src/core/Rng.js`; HeadlessRuntime gap documented |
| docs/TECHNICAL.md | Headless/browser behavior parity | Monkey-patch produces identical sequence in both paths once HeadlessRuntime gap is fixed |

## Performance Implications

- **CPU**: Negligible — mulberry32 is 5 arithmetic ops per call vs ~3 for native Math.random.
- **Memory**: Single closure per seeded run.
- **Load Time**: No impact.
- **Network**: No impact.

## Migration Plan

1. Export `mulberry32` from `src/core/Rng.js`.
2. Add seed application to `HeadlessRuntime` constructor (before first system instantiation).
3. No other changes required — all `Math.random()` call sites remain untouched.

## Validation Criteria

- Browser: `?seed=42` + `?seed=42` produces identical story log entries across two runs.
- Headless (after fix): `new HeadlessRuntime({ seed: 5 }).run({ ticks: 1000 })` produces
  the same summary output on repeated calls in the same process.
- Unseeded runs: removing `?seed=` from the URL leaves `Math.random` untouched (verified
  by checking `Math.random !== mulberry32(0)` in console).

## Related Decisions

- ADR-0004: Simulation Loop — HeadlessRuntime is the headless path; this ADR's gap fix
  targets the same constructor
- ADR-0005: Data-Driven Configuration — illness/career/AI probabilities all flow through
  `Math.random`; seeding makes those rolls reproducible
