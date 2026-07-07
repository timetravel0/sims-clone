# ADR-0009: Relationship Model Authority

## Status

Accepted, amended 2026-06-29

## Context

The simulation still contains three relationship representations:

- `SocialDynamicsSystem`: directed eight-dimensional emotional state and derived affinity.
- `RelationshipGraph`: directed typed edges for romance, kinship, friendship, and rivalry.
- `SocialManager`: legacy symmetric scalar and familiarity.

Reading all three directly made AI decisions inconsistent and made removal of the
legacy model unsafe. A staged migration is required because old saves and some
fallback paths still contain `SocialManager` data.

## Decision

### Canonical Gameplay View

`SocialDynamicsSystem.relationshipView(from, to)` is the canonical scalar view for
new AI and gameplay decisions:

```js
{
  score,        // derived directed affinity
  familiarity,  // canonical SocialDynamics dimension
  dims,         // complete directed snapshot
}
```

`UtilityAIPlanner` uses this view for normal social affordances. `SocialAction`
uses SocialDynamics for acceptance familiarity and emits canonical `score` and
`delta` values based on its affinity.

### Structural Relationship Authority

`RelationshipGraph` remains authoritative for typed structure that cannot be
represented by one affinity:

- romance strength and mutual romantic edges;
- kinship and prohibited family relationships;
- rivalry and friendship edge queries;
- compatibility used by romance and family rules.

### Legacy Compatibility Adapter

`SocialManager` is not authoritative for new gameplay. It remains active only to:

- update old scalar data while v2/v3 saves coexist;
- support the fallback path when `SocialDynamicsSystem` is unavailable;
- preserve existing consumers not yet migrated.

`SocialAction` still writes legacy outcomes in parallel, but the public
`social:interaction` score and familiarity come from the canonical view whenever
SocialDynamics is present.

### Write Path

Interactions are resolved once by `SocialAction`:

1. Apply the canonical SocialDynamics effect and cooldown.
2. Update the legacy SocialManager compatibility state.
3. Emit `social:interaction` with `socialDynamicsApplied: true`.
4. Subscribers update analytics, memories, and typed graph projections without
   applying the SocialDynamics delta a second time.

Direct writes to relationship internals from feature code are not allowed. Family
and romance structure use the public `PopulationSystem` and `RelationshipGraph`
methods.

## Authority Matrix

| Query | Authority |
|-------|-----------|
| AI affinity/familiarity view | `SocialDynamicsSystem.relationshipView()` |
| Eight-dimensional state | `SocialDynamicsSystem.snapshot()` |
| Human explanation and analytics | `SocialDynamicsSystem.explainRelation()` |
| Romance, kinship, rivalry, friendship edges | `RelationshipGraph` |
| Family partner/parent/child links | `PopulationSystem` |
| Old-save scalar fallback | `SocialManager` |

## Consequences

### Positive

- New AI decisions read one calibrated, directed relationship view.
- Typed family and romance structure remains explicit.
- Legacy saves and fallback execution remain compatible.
- Canonical event payloads no longer expose the legacy scalar as current truth.

### Negative

- Every social interaction still updates more than one representation.
- `SocialManager` cannot be removed until all fallback consumers and migration
  requirements have been retired.
- SocialDynamics affinity thresholds may require balance tuning as more old
  affordance checks are migrated.

## Migration Plan

1. Keep `relationshipView()` as the only scalar read API used by new code.
2. Migrate remaining fallback-only consumers and add calibration tests.
3. Stop serialising new `SocialManager` state after an explicit save-version change.
4. Keep read migration for the previous supported save version.
5. Remove `SocialManager` only after repository search and compatibility tests show
   no runtime dependency.

## Validation

- `tests/SocialDynamics.test.js` covers the canonical relationship view and restore.
- `tests/GameRuntime.test.js` fixes system update order so relationship projections
  receive events consistently in browser execution.
- Repository checks must treat new direct `socialManager` reads outside compatibility
  paths as architecture violations.

## Related Decisions

- ADR-0003: EventBus communication
- ADR-0007: Population and stable person identity
- ADR-0008: AI decision pipeline
