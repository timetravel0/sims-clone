# ADR-0002: sql.js (SQLite) Persistence with Layered Fallback Chain

## Status

Accepted

## Date

2026-06-25

## Last Verified

2026-06-25

## Decision Makers

Retroactively documented from shipped v1.0.0 architecture.

## Summary

Game state is persisted to a real SQLite database via sql.js, with a layered storage
fallback (Node companion file → OPFS / File System Access → memory → LocalStorage) so
the same save/load code works under `npm run app`, in a plain browser, and headlessly.

## Engine Compatibility

| Field | Value |
|-------|-------|
| **Engine** | sql.js r1.14 (SQLite compiled to WASM), browser + Node |
| **Domain** | Core (persistence) |
| **Knowledge Risk** | LOW — sql.js / SQLite within training data |
| **References Consulted** | `src/main.js`, `src/persistence/SqlJsAdapter.js`, `LocalStorageAdapter.js`, `PersistenceAdapter.js` |
| **Post-Cutoff APIs Used** | None |
| **Verification Required** | None — shipping in v1.0.0 |

## ADR Dependencies

| Field | Value |
|-------|-------|
| **Depends On** | None |
| **Enables** | None |
| **Blocks** | None |
| **Ordering Note** | Independent of rendering (ADR-0001) |

## Context

### Problem Statement

The simulation must save/restore full world state (Sims, relationships, lot expansions,
careers, memory) across sessions, in environments ranging from a desktop launch with a
real file to a sandboxed browser tab to a headless test process.

### Current State

`src/main.js` resolves a persistence adapter at boot: it tries `SqlJsAdapter` first and
falls back to `LocalStorageAdapter` on failure. `SqlJsAdapter` itself degrades across
backends (Node companion DB file → OPFS / File System Access → in-memory). Adapters
implement a common `PersistenceAdapter` contract, so save/load code is backend-agnostic.

## Decision

- **SQLite via sql.js is the primary store.** Structured, queryable, survives reload.
- **Adapters implement a common `PersistenceAdapter` interface** — save/load logic never
  branches on backend.
- **Layered, automatic fallback** chosen at boot by capability detection:
  1. Node companion writes `.data/sims-clone.sqlite` (under `npm run app`)
  2. OPFS / File System Access (browser, when available)
  3. In-memory (sql.js without durable backing)
  4. `LocalStorageAdapter` (if sql.js init fails entirely)
- **Diagnostics** exposed via `window._simsPersistenceInfo()`.

### Key Interfaces

- `PersistenceAdapter` — common `connect()` / save / load contract.
- `window.__SIMS_PERSISTENCE_ADAPTER__` — injection hook (tests can supply their own).
- `window._simsPersistenceInfo()` — backend diagnostics.

## Alternatives Considered

### Alternative 1: LocalStorage / JSON only
- **Pros**: Trivial.
- **Cons**: No queries, ~5MB cap, fragile for a growing relational world model.
- **Rejection Reason**: Kept as the last-resort fallback, not the primary store.

### Alternative 2: IndexedDB object store
- **Pros**: Native, large quota.
- **Cons**: No SQL; awkward for the relational entity/relationship graph.
- **Rejection Reason**: SQLite models the relational data more directly.

## Consequences

### Positive
- One save/load codepath across desktop, browser, and headless.
- Real SQL queries over world state; durable across reloads.

### Negative
- sql.js WASM payload adds load weight.
- Multiple backends to keep behavior-consistent.

### Risks
- Backend-specific durability differences (memory backend loses data on reload).
  **Mitigation**: capability detection prefers durable backends; diagnostics surface
  the active one.

## GDD Requirements Addressed

| GDD System | Requirement | How This ADR Addresses It |
|------------|-------------|--------------------------|
| docs/TECHNICAL.md | Full world state save/load, survives reload | SQLite via sql.js with durable backends |
| docs/TECHNICAL.md | Works under desktop, browser, and headless | Layered adapter fallback + injection hook |

## Performance Implications

- **Load Time**: sql.js WASM init at boot (one-time).
- **Memory**: In-memory DB image held alongside game state.

## Validation Criteria

- Save then reload restores Sims, relationships, lot expansions (covered by persistence tests).
- `window._simsPersistenceInfo()` reports the expected backend per environment.

## Related Decisions

- ADR-0001 (view layer), ADR-0003 (EventBus).
