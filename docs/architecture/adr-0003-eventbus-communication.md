# ADR-0003: EventBus for Cross-System Communication

## Status

Accepted

## Date

2026-06-25

## Last Verified

2026-06-25

## Decision Makers

Retroactively documented from shipped v1.0.0 architecture.

## Summary

Systems (health, career, relationships, narrative, UI, etc.) communicate through a
shared publish/subscribe EventBus rather than direct references, so any system can
react to events like `health:stateChanged` or `food:cooked` without coupling to the
emitter. A persistent-listener tier survives bus clears across save/load.

## Engine Compatibility

| Field | Value |
|-------|-------|
| **Engine** | Vanilla JS (no engine dependency) |
| **Domain** | Core |
| **Knowledge Risk** | LOW |
| **References Consulted** | `src/core/EventBus.js`, `src/core/Game.js` |
| **Post-Cutoff APIs Used** | None |
| **Verification Required** | None — shipping in v1.0.0 |

## ADR Dependencies

| Field | Value |
|-------|-------|
| **Depends On** | None |
| **Enables** | ADR-0001 (decouples sim from the view layer) |
| **Blocks** | None |
| **Ordering Note** | Foundational |

## Context

### Problem Statement

The simulation has many systems that react to each other's events (illness triggers
doctor booking; cooked meals affect nutrition and kitchen hygiene; deaths emit story
entries). Wiring these with direct references would create a dense coupling web and
break headless/UI separation.

### Current State

`src/core/EventBus.js` is a small Map-based pub/sub: `on`/`off`/`emit` plus an
`onPersistent` tier. Systems subscribe to namespaced events (`domain:event`). A
singleton `bus` is exported, and `Game.js` / `HeadlessRuntime.js` share one instance.
Persistent listeners survive `clear()`, so subscriptions set up once aren't lost when
the transient listener set is reset (e.g. on load).

## Decision

- **All cross-system communication goes through the EventBus.** A system emits a
  namespaced event; interested systems subscribe. No system holds a direct reference
  to another purely to notify it.
- **Two listener tiers**: `on` (transient, cleared on `clear()`) and `onPersistent`
  (survives clears — for wiring that must outlive a load).
- **Event naming**: `domain:event` (e.g. `health:stateChanged`, `food:cooked`,
  `sim:died`, `household:roomCreated`).
- **Subscriptions return an unsubscribe function** for deterministic teardown in tests.

### Key Interfaces

```js
bus.on(event, fn) -> unsubscribe
bus.onPersistent(event, fn) -> unsubscribe
bus.emit(event, payload)   // persistent listeners fire first, then transient
bus.clear(event?)          // clears transient listeners only
```

## Alternatives Considered

### Alternative 1: Direct system references
- **Pros**: Explicit call graph.
- **Cons**: Dense coupling; every new reactor edits every emitter; hard to test in isolation.
- **Rejection Reason**: Doesn't scale to 30+ interacting systems.

### Alternative 2: Per-system callback registries
- **Pros**: Localized.
- **Cons**: Reinvents pub/sub N times with no shared semantics.
- **Rejection Reason**: One shared bus is simpler and uniform.

## Consequences

### Positive
- Systems are added/removed without touching emitters.
- Same bus works headless and in-browser; tests subscribe and assert on events.

### Negative
- Event flow is implicit — tracing "who reacts to X" means searching subscriptions.
- Stringly-typed event names risk typos. **Mitigation**: consistent `domain:event`
  convention; events are documented in `docs/TECHNICAL.md`.

### Risks
- Listener leaks if subscriptions aren't torn down. **Mitigation**: `on` returns an
  unsubscribe fn; `clear()` resets transient listeners.

## GDD Requirements Addressed

| GDD System | Requirement | How This ADR Addresses It |
|------------|-------------|--------------------------|
| docs/TECHNICAL.md | Systems react to each other's events without tight coupling | Namespaced pub/sub EventBus shared by all systems |
| docs/TECHNICAL.md | Same systems run headless and in-browser | Single shared bus instance in both runtimes |

## Performance Implications

- **CPU**: `emit` iterates a Set per event — O(listeners), negligible at current scale.
- **Memory**: Two Maps of event → listener Set.

## Validation Criteria

- A system added to the bus reacts to events with no emitter changes.
- Tests subscribe to events and assert payloads (existing system tests rely on this).

## Related Decisions

- ADR-0001 (view layer decoupling), ADR-0002 (persistence).
