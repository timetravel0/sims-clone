# ADR-0005: Data-Driven Configuration

## Status

Accepted

## Date

2026-06-25

## Engine Compatibility

| Field | Value |
|-------|-------|
| **Engine** | Vanilla JS — native ES module JSON import assertions (`import … with { type: 'json' }`) |
| **Domain** | Core |
| **Knowledge Risk** | LOW — JSON import assertions are Stage 3 / broadly supported in target browsers and Node.js 22+ |
| **References Consulted** | `config/gameConfig.json`, `src/config/gameConfig.js`, `src/config/careers.js`, `src/systems/CareerSystem.js` |
| **Post-Cutoff APIs Used** | None |
| **Verification Required** | Confirm `import … with { type: 'json' }` assertion works in the CI Node.js version used by Vitest |

## ADR Dependencies

| Field | Value |
|-------|-------|
| **Depends On** | ADR-0001 (native import map / no bundler — JSON import assertions must work without a transform step) |
| **Enables** | None |
| **Blocks** | None |
| **Ordering Note** | Establishes the config contract that ADR-0006 (deterministic-rng) and all future system ADRs depend on |

## Context

### Problem Statement

The simulation has many tunable numeric parameters — need decay rates, illness probabilities,
AI scoring weights, social utility values, object prices. Without a documented pattern, new
systems don't know whether to hardcode a value as a module-level `const`, add it to
`config/gameConfig.json`, or create a new JS config module. This produces inconsistency
across the codebase and makes balance tuning require code changes.

### Constraints

- No bundler at runtime (ADR-0001) — config loading must work via native ES module imports.
- Headless and browser paths share the same import graph — config must be readable in Node.js.
- Some config data is structural (arrays of typed objects, Sets, Maps) and cannot be
  expressed purely as JSON without losing type information.
- Live reload during gameplay is out of scope; config is read at module init time.

### Requirements

- All numeric tuning values must have a single authoritative source, not be scattered
  across multiple files.
- Balance changes must require only a JSON edit, not a code change.
- Structural/catalog data (careers, recipes, object affordances) may stay in JS modules
  where logic is required.

## Decision

### Two-Tier Configuration Pattern

**Tier 1 — `config/gameConfig.json`** (root-level, not inside `src/`):

The authoritative source for **numeric tuning parameters** — any value a designer
might adjust to change game feel without changing logic. This includes:
- Need decay rates (`needDecay.*`)
- Health / illness probabilities and thresholds (`health.*`)
- AI scoring weights (`ai.*`, `socialAcceptance.*`, `socialUtility.*`)
- Relationship drift rates (`drift.*`)
- Object utility values and prices (`objects.*`)
- Simulation time constants (`time.*`)

The file is version-controlled in the repo root (not inside `src/`) so it can be
diffed and reviewed independently of code changes.

**Tier 2 — `src/config/*.js`** (ES modules):

Structural and catalog data that cannot be expressed as pure JSON:
- `careers.js` — 34 career tracks with object shapes and schedule constants
- `recipes.js` — cooking recipes with skill requirements
- `objectCatalog.js` — furniture affordance definitions
- `interactions.js` — social interaction schemas
- `familyRules.js` — household rule constants (may contain computed values)
- `treatments.js` — medical treatment catalog
- `defaultScenario.js` / `defaultPopulation.js` — starter content

### Import Pattern

`config/gameConfig.json` is imported via a thin re-export shim so that relative
paths remain consistent across the `src/` tree:

```js
// src/config/gameConfig.js (shim — the only file that touches the JSON directly)
import cfg from '../../config/gameConfig.json' with { type: 'json' };
export default cfg;

// All other files import from the shim:
import cfg from '../config/gameConfig.js';
```

The `with { type: 'json' }` import assertion is required for Node.js and Vite
to parse the file as JSON rather than JS.

### What Belongs Where

| Value type | Location |
|------------|----------|
| Numeric tuning knob (decay rate, threshold, weight, price) | `config/gameConfig.json` |
| Structural catalog (list of typed objects with named fields) | `src/config/*.js` |
| Computed / derived constant (derived from catalog entries) | Local `const` in system file |
| System-internal state threshold (not balance-related) | Local `const` in system file (document why) |

### Known Gap

Several systems still define module-level `const` values for tuning knobs that belong
in `config/gameConfig.json` (e.g., `STAGNATION_DAYS = 3` in `CareerSystem.js`,
`AUTO_MOVEIN_ROMANCE = 75` in `RomanceSystem.js`, `MEAL_COST = 15` in multiple files).
These are accepted as-is for v1.0.0. They should be migrated to `gameConfig.json`
as part of normal balance iteration when those values need tuning.

### Architecture Diagram

```
config/
  gameConfig.json          ← Tier 1: numeric tuning, version-controlled
src/
  config/
    gameConfig.js          ← shim: import ... with { type: 'json' }; export default
    careers.js             ← Tier 2: structural catalog
    recipes.js             ← Tier 2: structural catalog
    objectCatalog.js       ← Tier 2: structural catalog
    interactions.js        ← Tier 2: structural catalog
    familyRules.js         ← Tier 2: structural catalog
    treatments.js          ← Tier 2: structural catalog
  systems/
    HealthSystem.js        ← import cfg; cfg.health.illnessBase
    NeedsSystem.js         ← import cfg; cfg.needDecay.hunger
    CareerSystem.js        ← some consts still inline (known gap)
```

### Key Interfaces

```js
// Consumer pattern — numeric tuning:
import cfg from '../config/gameConfig.js';
const decayRate = cfg.needDecay.hunger;   // always from JSON
const illnessBase = cfg.health.illnessBase;

// Consumer pattern — structural catalog:
import { CAREERS } from '../config/careers.js';
```

## Alternatives Considered

### Alternative 1: All Configuration in a Single JSON File

- **Description**: Put both structural catalogs (careers, recipes) and numeric params in `gameConfig.json`.
- **Pros**: One file to edit for all config.
- **Cons**: Careers and recipes require JS-typed structures (Sets, Maps, functions for schedule
  logic). Serializing them as JSON loses type safety and requires parsing logic on each read.
- **Rejection Reason**: Structural data with logic belongs in JS modules; forcing it into JSON
  adds complexity without benefit.

### Alternative 2: All Configuration in JS Modules

- **Description**: Replace `gameConfig.json` with a `gameConfig.js` that exports a plain object.
- **Pros**: Allows comments, computed values, typed exports.
- **Cons**: Balance changes require code changes and a code review. No clear separation between
  structural (rarely changed) and tunable (frequently tweaked) values.
- **Rejection Reason**: Mixing tunable numerics with code obscures the balance surface area.

### Alternative 3: Runtime Config Fetch (JSON over HTTP)

- **Description**: Fetch `gameConfig.json` at runtime, allowing hot-reload during play.
- **Pros**: Could enable in-game balance editing.
- **Cons**: Async loading at startup adds complexity; values aren't available synchronously at
  module init; no current requirement for hot-reload.
- **Rejection Reason**: YAGNI — no hot-reload requirement exists.

## Consequences

### Positive

- Balance tuning is a JSON diff with no code review needed for the logic.
- The Tier 1 / Tier 2 split is documented — new systems know where to put new values.
- `config/gameConfig.json` can be diffed independently in PRs.

### Negative

- The known gap (inline consts in several systems) means the pattern is not uniformly
  applied; code reviewers must know to look for it.
- Two locations for config (`config/` and `src/config/`) require a mental model of the split.

### Risks

- **Risk**: A new system hardcodes a tuning value that should be in `gameConfig.json`.
  **Mitigation**: Document the rule here and in coding standards; flag in code review.
- **Risk**: `with { type: 'json' }` is not supported in an older Node.js version used in CI.
  **Mitigation**: Verify once against the Vitest CI Node.js version; pin in `package.json` engines field.

## GDD Requirements Addressed

| GDD System | Requirement | How This ADR Addresses It |
|------------|-------------|--------------------------|
| docs/TECHNICAL.md | All tunable numerics in `config/gameConfig.json`, single source of truth (TR-config-001) | Two-tier pattern with JSON as authoritative numeric source; known gap documented |
| docs/FUNCTIONAL.md | 8 needs with specific decay rates | Decay rates in `cfg.needDecay.*`, not hardcoded in NeedsSystem |

## Performance Implications

- **CPU**: None — config is loaded once at module init, not per-frame.
- **Memory**: One deserialized JSON object shared via ES module singleton.
- **Load Time**: Negligible — JSON import is synchronous in the ES module graph.
- **Network**: No impact.

## Migration Plan

Already shipped in v1.0.0. No migration required for the documented pattern. The known
gap (inline consts) can be closed incrementally: when a tuning value needs adjustment,
move it to `gameConfig.json` at that time.

## Validation Criteria

- `cfg.needDecay.hunger` is readable from `src/config/gameConfig.js` in a Vitest test context.
- `npm run headless` reads the same config values as the browser run.
- A change to `needDecay.hunger` in `gameConfig.json` is reflected in the running simulation
  without touching any `.js` file.

## Related Decisions

- ADR-0001: Three.js View Layer / Import Maps — no bundler; JSON import assertions must be native
- ADR-0004: Simulation Loop — systems receive `scaled` dt; decay math is `cfg.needDecay.x * scaled`
