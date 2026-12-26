# ADR-0001: Three.js View Layer with Vanilla ES Modules (No Bundler at Runtime)

## Status

Accepted. The import-map part is superseded: modules are resolved by Vite in development and in the build (ADR-0011). View-layer-only stands.

## Date

2026-06-25

## Last Verified

2026-06-25

## Decision Makers

Retroactively documented from shipped v1.0.0 architecture.

## Summary

The game renders an isometric Sims-style simulation in the browser. We use Three.js
strictly as a view layer over a plain-object simulation model, loaded through native
ES module import maps with no runtime bundler (Vite is dev/build tooling only).

## Engine Compatibility

| Field | Value |
|-------|-------|
| **Engine** | Three.js r0.164 (browser, WebGL) |
| **Domain** | Rendering |
| **Knowledge Risk** | LOW — Three.js r164 is within training data |
| **References Consulted** | `src/core/Game.js`, `src/main.js`, `index.html` |
| **Post-Cutoff APIs Used** | None |
| **Verification Required** | None — shipping in v1.0.0 |

## ADR Dependencies

| Field | Value |
|-------|-------|
| **Depends On** | None |
| **Enables** | ADR-0003 (EventBus decouples sim from this view layer) |
| **Blocks** | None |
| **Ordering Note** | Foundational — predates other ADRs |

## Context

### Problem Statement

The game needs real-time isometric 3D rendering in a browser with no install step,
while keeping the simulation logic testable headlessly (no GPU, no DOM).

### Current State

`src/core/Game.js` is the composition root: it builds the Three.js renderer, scene,
and camera, and drives a fixed simulation loop. Simulation state lives in plain-object
entities and systems; Three.js meshes are a projection of that state, not its owner.
`index.html` loads `src/main.js` via an import map — there is no bundling at runtime.
`HeadlessRuntime.js` runs the same systems with no renderer for tests.

## Decision

- **Three.js is the view layer only.** Simulation state lives in entities/systems;
  meshes mirror state each frame. No gameplay logic reads from or writes to the
  scene graph.
- **Native ES modules + import map** at runtime. Vite serves in dev and produces an
  optimized build, but the app does not depend on a bundler to run.
- **Headless parity**: every system must run under `HeadlessRuntime` with no renderer,
  so logic is unit-testable without a GPU.

### Key Interfaces

- `Game(container, { persistenceAdapter })` — composition root, browser path.
- `HeadlessRuntime` — same systems, no renderer (tests + `npm run headless`).
- `FurnitureMeshFactory` — builds procedural meshes from catalog ids; pure view.

## Alternatives Considered

### Alternative 1: 2D Canvas / DOM sprites
- **Pros**: Simpler, no WebGL.
- **Cons**: Isometric depth sorting and camera control are painful; no path to richer 3D.
- **Rejection Reason**: Three.js gives camera, depth, and mesh management for free.

### Alternative 2: Bundle at runtime (Webpack-style single artifact)
- **Pros**: Familiar.
- **Cons**: Extra build coupling; native import maps already work in target browsers.
- **Rejection Reason**: YAGNI — import maps cover it; Vite handles the production build.

## Consequences

### Positive
- Simulation is fully testable headlessly (32 Vitest files rely on this).
- No render code can leak into gameplay logic — clean dependency direction.

### Negative
- Two run paths (browser + headless) must be kept in parity.

### Risks
- View/model drift if a system starts reading scene state. **Mitigation**: keep all
  state in entities/systems; meshes are write-only projections.

## GDD Requirements Addressed

| GDD System | Requirement | How This ADR Addresses It |
|------------|-------------|--------------------------|
| docs/FUNCTIONAL.md | Isometric life-sim viewable in browser, no install | Three.js + import maps, served by Vite |
| docs/TECHNICAL.md | Headless simulation for tests | HeadlessRuntime runs systems with no renderer |

## Performance Implications

- **CPU**: Per-frame mesh sync proportional to visible objects (small lot, negligible).
- **Memory**: Three.js scene graph + procedural meshes; bounded by catalog size.

## Validation Criteria

- Headless test suite passes with no renderer (`npm test`).
- Browser build runs from import map with no bundler at runtime.

## Related Decisions

- ADR-0002 (persistence), ADR-0003 (EventBus communication).
