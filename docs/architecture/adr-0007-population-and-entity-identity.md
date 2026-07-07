# ADR-0007: Population and Entity Identity

## Status

Accepted

## Date

2026-06-25 (updated 2026-06-29)

## Engine Compatibility

| Field | Value |
|-------|-------|
| **Engine** | Vanilla JS — no engine APIs; Three.js used for Sim mesh only |
| **Domain** | Core |
| **Knowledge Risk** | LOW |
| **References Consulted** | `src/systems/PopulationSystem.js`, `src/entities/Sim.js`, `src/core/Game.js`, `src/core/SimulationTime.js` |
| **Post-Cutoff APIs Used** | None |
| **Verification Required** | None — shipping in v1.0.0 |

## ADR Dependencies

| Field | Value |
|-------|-------|
| **Depends On** | ADR-0001 (HeadlessRuntime runs with person records, no Sim rendering), ADR-0003 (EventBus carries person-keyed events) |
| **Enables** | None |
| **Blocks** | None |
| **Ordering Note** | Foundational — any system that stores per-Sim state must know which layer owns it |

## Context

### Problem Statement

A life sim has people who exist off-lot, go to work, die, have children before
being embodied, and move in from other households. These people need stable identity
(for relationships, memories, career history) even when no rendered Sim exists. Without
a documented two-layer model, new systems store state on the `Sim` object and lose it
when the Sim is de-rendered, or scatter person state across multiple authority sources.

### Constraints

- Some people exist permanently (household members) while others are transient (visitors).
- Headless runs (no renderer) need the population model but not Sim meshes or brains.
- Dead Sims must keep their person records for relationship graph integrity.
- Identity must be stable across save/load cycles.
- Visitor activation re-uses the same person record — the same person can arrive as a
  visitor multiple times without creating duplicate records.

### Requirements

- Stable person id that survives de-rendering, off-lot periods, and reload.
- State that must outlive a Sim's on-lot time (relationships, memories, career history)
  must live in the person record, not on the Sim object.
- A rendered Sim must bind to the person's stable id before any subsystem (brain,
  needs emitter, memory) uses it.

## Decision

### Two-Layer Identity Model

**Layer 1 — Person Record** (stable, persistent, plain object):

Owned by `PopulationSystem._people` — a `Map<personId, personRecord>`. A person
record is created once and never deleted (dead persons are marked `dead: true`).

Person records survive:
- Sim de-rendering (off-lot, at work, visiting, dead)
- Save/load cycles (serialised in `PopulationSystem.serialise()`)
- Headless runs (PopulationSystem runs without any renderer)

Fields that belong on the person record (not on Sim):
- `id` — stable person id (`p_${uuid}` or `p_${counter}`)
- `role` — `household` | `neighbor` | `visitor` | `townie`
- `name`, `color`, `gender`
- `health` — state, illness, severity, start/recovery/incident deadlines
- `traits` — Big Five values (snapshotted from Sim.personality on deactivation)
- `education`, `fertility`
- `age`, `ageStage`, `ageSeconds`
- `partnerId`, `parentIds`, `childIds`, `familyId`, `householdId`, `homeLotId`
- `dead`, `embodied`
- `relationshipHistory`, `careerHistory`
- off-lot state (`offLotState`, `offLotStateUntilTime`, `offLotReason`,
  `offLotDestination`, `lastOffLotTransitionTime`)

During save compatibility migration, time fields also expose their legacy `*Tick`
aliases. New code reads and writes the `*Time` form.

**Layer 2 — Sim** (transient, rendered, Three.js entity):

Exists only when the person is "activated" (on the lot). Holds all runtime-only state:
mesh, needs, brain, personality object, emotions, mood engine, action queue, walk state.

`game.sims` is the authoritative array of active Sims (currently rendered + simulated).

**Activation / deactivation**:
- `game._spawnSim(def)` — creates a Sim from a person def; adds to `game.sims`
- `game._despawnSim(sim)` — removes mesh from scene, removes from `game.sims`; person record untouched
- `PopulationSystem.deactivatePerson(id)` — removes from `_active` set, calls `_despawnSim`

### Identity Binding — The id Setter

A Sim is constructed with its stable person id directly when activated from a person record:

```js
// PopulationSystem._embodyChild / activateVisitor / spawnSim:
const sim = this._game._spawnSim({ id: person.id, name: person.name, ... });
```

During game load / restore, a Sim may be constructed with a temporary auto-generated id
and then adopt its correct person id via `sim.restore(data)`:

```js
// Sim.restore():
if (data.id && data.id !== this.id) this.id = data.id;

// Sim.id setter — triggered when id changes post-construction:
set id(next) {
  const prev = this._id;
  this._id = next;
  syncCounterFromId(next);
  if (prev && next !== prev && this.brain) {
    this.brain.destroy?.();
    this.brain = new SimBrain(this);  // ← rebuild binds brain to correct id
  }
  if (this.needs) {
    this.needs._emit = (vals) => bus.emit('simNeeds:update', { simId: this.id, vals });
  }
}
```

The brain rebuild ensures all subsystems (memory lookups, relationship graph subscriptions)
bind to the stable person id, not the temporary `sim_N` id.

### Household Adoption — Data vs Visual Split

`PopulationSystem.adoptIntoHousehold(visitorId, partnerId)` is a **data-only** operation:
sets role to `'household'`, wires partner links, emits `household:memberJoined`. It is
runtime-agnostic — works in headless.

The visual side (`Game._moveInVisual()`) is separate and browser-only: flips the Sim's
internal household reference and ensures the mesh is present on the lot.

This split is required so headless runs can simulate household structure without a renderer.

### Architecture Diagram

```
PopulationSystem._people
  Map<personId, personRecord>       ← stable, serialised, never deleted

  personRecord {
    id: 'p_abc...'                  ← stable uuid-based id
    role: 'household' | 'neighbor' | 'visitor'
    name, color, gender, traits
    partnerId, parentIds, childIds
    dead, embodied, outingState
    relationshipHistory, careerHistory
    ...
  }

game.sims []                        ← transient; only active on-lot Sims
  Sim {
    id → person.id                  ← set at spawn; setter rebuilds brain on change
    mesh, needs, brain, personality ← runtime-only; not serialised to person record
    personality → traits            ← snapshotted back to personRecord on deactivation
  }

Activate:   personRecord → _spawnSim(def) → Sim added to game.sims
Deactivate: Sim removed from game.sims + scene → personRecord unchanged
```

### Key Interfaces

```js
// PopulationSystem
population.createPerson(def)                  // → personRecord; emits population:created
population.adoptIntoHousehold(visitorId)      // data-only role + partner assignment
population.deactivatePerson(id)               // de-render; personRecord preserved
population.getPerson(id)                      // → personRecord | null
population.allPeople()                        // → Array of all records
population.householdMembers()                 // → active household personRecords
population.serialise() / .restore(data)       // save/load all person records

// Sim id adoption (post-construction restore path)
sim.id = personId                             // triggers brain rebuild if id changes
```

## Alternatives Considered

### Alternative 1: Sim IS the Persistent Record (always exists, hidden off-lot)

- **Description**: Sims are never de-rendered — they are made invisible off-lot. All state
  stays on the Sim object.
- **Pros**: Single object, no layer split.
- **Cons**: Hundreds of invisible Sims with brains and update() calls consume CPU each frame.
  Headless would need a dummy renderer. Off-lot population (off-lot people who have never
  visited) can't be represented.
- **Rejection Reason**: Incompatible with headless performance requirements and the
  larger off-lot population (20+ external people).

### Alternative 2: Pure ECS (entity id only, all state in components)

- **Description**: Replace person records and Sim objects with an ECS where entities are
  integers and all data lives in typed component arrays.
- **Pros**: Maximum cache efficiency; clean separation of concerns.
- **Cons**: Massive architecture change for an already-shipped sim; no immediate performance
  problem that justifies it.
- **Rejection Reason**: YAGNI at this scale.

### Alternative 3: Sim Object Holds All State; Serialise the Whole Sim

- **Description**: Serialise the full Sim object (including mesh references) to save/load.
- **Pros**: No state sync between layers.
- **Cons**: Three.js objects are not serialisable; mesh state is not meaningful between sessions.
  Off-lot people have no Sim object to serialise.
- **Rejection Reason**: Impractical — mesh state belongs to the view layer (ADR-0001).

## Consequences

### Positive

- Off-lot population (20+ people), dead Sims, and un-embodied children are all first-class
  persons without consuming rendering resources.
- Headless runs work with person records without any Sim construction.
- Save/load is straightforward: serialise `_people`, restore → spawn Sims for active members.

### Negative

- Two objects represent one person while on-lot: systems must know whether to read from
  `Sim` (runtime state) or `personRecord` (persistent state).
- Traits must be snapshotted from Sim.personality to personRecord on deactivation to stay
  in sync; missing snapshots cause drift after reload.

### Risks

- **Risk**: A new system stores persistent state (relationship score, skill level) on the
  Sim object instead of the person record → lost on de-render.
  **Mitigation**: Document the rule here; code review checks state that must outlive on-lot time.
- **Risk**: Brain rebuild on id adoption misses a subsystem binding that used the old id.
  **Mitigation**: All id-keyed subsystems (memory, needs emitter) are updated in the id setter.

## GDD Requirements Addressed

| GDD System | Requirement | How This ADR Addresses It |
|------------|-------------|--------------------------|
| docs/TECHNICAL.md | Persistent person record vs transient rendered Sim, keyed by stable id (TR-pop-001) | PersonRecord in PopulationSystem._people; Sim.id setter adopts stable person id |
| docs/TECHNICAL.md | Sim brain rebuilt on post-construction id adoption (TR-pop-002) | Sim.id setter destroys + recreates SimBrain when id changes post-construction |
| docs/FUNCTIONAL.md | Off-lot simulation, visitors, dead Sims retain identity and relationships | PersonRecord survives de-render; EventBus events keyed by stable person id |

## Performance Implications

- **CPU**: Off-lot persons are plain objects — zero update cost. Rendered Sims are bounded by
  lot capacity (typically 2–6 household + up to 4 visitors).
- **Memory**: PersonRecord is ~300 bytes; scales with population size (~50 people = ~15 KB).
- **Load Time**: `PopulationSystem.restore()` reconstructs all person records from serialised
  data; O(n) in population size.
- **Network**: No impact.

## Migration Plan

Already shipped in v1.0.0. No migration required. This ADR retroactively documents
the design.

## Validation Criteria

- A household Sim that goes off-lot and returns retains its relationship scores and
  memories (person record preserved across de-render cycle).
- A game loaded from save produces the same active Sims as before save, with correct ids.
- `HeadlessRuntime` runs with person records and population updates without constructing
  any Sim objects.

## Related Decisions

- ADR-0001: Three.js View Layer — Sim mesh is view-only; person record is the sim model
- ADR-0003: EventBus — all population events keyed by stable person id (`personId`)
- ADR-0004: Simulation Loop — `PopulationSystem.update(scaled)` runs each tick; off-lot
  persons age and reproductively evaluate without a Sim object
