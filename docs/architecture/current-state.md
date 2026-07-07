# Current Architecture State

Last verified: 2026-06-29

## Runtime Composition

`Game` is the browser composition root and `HeadlessRuntime` is the batch/test
composition root. Both:

1. own clock, tick, and `simulationTimeSeconds`;
2. update `DayNightCycle`;
3. emit `clock:dayChanged` on rollover;
4. delegate the same ordered system pipeline to `SimulationScheduler`.

The browser uses `GameLoop` at a fixed 20 Hz update rate. Headless execution uses
twenty 0.05-second substeps for each externally reported game-minute.

`GameContext` is the runtime service locator used by AI and systems that cannot
receive the composition root directly. `window._game` remains only as a browser
console/UI compatibility exposure and is not the supported dependency path.

## Persistent Time

`simulationTimeSeconds` is the monotonic authority for gameplay deadlines.
`SimulationTime` provides:

- `simulationNow(game)`
- `advanceSimulationTime(game, deltaSeconds)`
- `deadlineAfter(game, durationSeconds)`

Health transitions, medical appointments, outings, external-person transitions,
and visitor invitations use this timeline. Legacy `*Tick` fields remain aliases
for v2 save and call-site compatibility.

Save format v3 persists the timeline. `SaveLoad` migrates v2 data in memory and
rejects unsupported future versions.

## State Authority

| Domain | Authority | Compatibility/projection |
|--------|-----------|--------------------------|
| Person identity, family, health, off-lot state | `PopulationSystem` person record | Active `Sim` projects runtime/render state |
| Social affinity and familiarity | `SocialDynamicsSystem.relationshipView()` | `SocialManager` legacy fallback |
| Romance, kinship, rivalry, friendship edges | `RelationshipGraph` | Population stores partner/parent/child links |
| Career | `CareerSystem` | Person career history and logger events |
| User-authored object definitions | `ObjectRegistry` custom blueprints | World furniture instances |
| Save orchestration | `SaveLoad` + persistence adapter | LocalStorage/SQL.js adapters |

## Lifecycle

Autosave starts only after initialization and, for loaded games, after restore.
`Game.dispose()` and `HeadlessRuntime.dispose()` stop loops/autosave and release
system subscriptions. Event-driven systems expose `dispose()` where they own bus
listeners.

Deferred state that must survive reload is serialised explicitly, including doctor
appointments and visitor invitations.

## Frontend Delivery

The main browser bundle keeps simulation code eager. Life, God/Admin, and inline
experiment panels are dynamic chunks. Three.js and SQL.js are separate vendor
chunks. Popup-oriented modules are preloaded on button hover/focus so opening still
occurs synchronously inside the user gesture; an inline fallback remains available.

## Verification

The repository provides:

- ESLint flat configuration;
- scoped JavaScript type checking through `jsconfig.json`;
- Vitest unit/characterization tests;
- production Vite build;
- GitHub Actions checks for lint, typecheck, tests, build, and headless smoke.

`npm run check` runs lint, typecheck, tests, and build locally.

## Known Residual Debt

- `SocialManager` is still updated for compatibility and cannot yet be deleted.
- `window._game` is still exposed for console and older UI integration.
- Type checking covers the new architecture boundary files, not the entire source tree.
- ESLint currently reports warnings but no errors; warning cleanup is incremental.
- Three.js remains a large vendor chunk even after application code splitting.
- Some older product documentation outside `docs/architecture/` may describe
  pre-v3 timing or relationship authority and should not override these ADRs.
