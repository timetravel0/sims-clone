# Architecture Review Report

> Date: 2026-06-25 (implementation status updated 2026-06-29)
> Engine: Three.js r0.164 / vanilla JS (no game engine — see ADR-0001)
> GDDs Reviewed: 0 (no `design/gdd/`; baseline = `docs/FUNCTIONAL.md` + `docs/TECHNICAL.md`)
> ADRs Reviewed: 9
> Baseline: retroactive, shipped v1.0.0

---

## Traceability Summary

Implementation update 2026-06-29:

- Browser and headless now share `SimulationScheduler`.
- Save v3 persists simulation time and migrates v2 data.
- SocialDynamics exposes the canonical scalar relationship view; SocialManager is
  now documented as compatibility-only.
- CI exists at `.github/workflows/ci.yml`.
- Current implementation boundaries and residual debt are recorded in
  `docs/architecture/current-state.md`.

Total requirements: 18
- ✅ Covered: 15
- ⚠️ Partial: 3
- ❌ Gaps: 0

Prior review (same date, before ADRs 0004–0009): 7 covered, 3 partial, 8 gaps.
**All 8 prior coverage gaps are now closed** by the new ADRs.

## Traceability Matrix

| TR-ID | Requirement | ADR | Status |
|-------|-------------|-----|--------|
| TR-render-001 | Browser isometric 3D, no install | ADR-0001 | ✅ |
| TR-render-002 | Three.js view-only; write-only mesh projection | ADR-0001 | ✅ |
| TR-render-003 | Camera zoom/rotate + raycast selection after rotation | ADR-0001 | ⚠️ partial |
| TR-headless-001 | All systems run under HeadlessRuntime | ADR-0001 | ✅ |
| TR-headless-002 | Fixed 20 Hz loop + sub-stepping (20×0.05s) | ADR-0004 | ✅ |
| TR-headless-003 | Per-run isolation despite module singletons | ADR-0004 | ✅ |
| TR-persist-001 | Full world state save/load survives reload | ADR-0002 | ✅ |
| TR-persist-002 | Backend-agnostic layered adapter fallback | ADR-0002 | ✅ |
| TR-persist-003 | Bounded analytics/event-log persistence | ADR-0002 | ⚠️ partial |
| TR-bus-001 | All cross-system comms via namespaced EventBus | ADR-0003 | ✅ |
| TR-bus-002 | Two listener tiers (transient / persistent) | ADR-0003 | ✅ |
| TR-config-001 | Numeric tuning externalized in gameConfig.json | ADR-0005 | ✅ * |
| TR-ai-001 | 6-stage Sim decision pipeline | ADR-0008 | ✅ |
| TR-ai-002 | GameContext accessor replaces window._game | ADR-0008 | ✅ |
| TR-pop-001 | Persistent person record vs transient Sim | ADR-0007 | ✅ |
| TR-pop-002 | Brain rebuilt on post-construction id adoption | ADR-0007 | ✅ |
| TR-det-001 | Seeded RNG reproducibility | ADR-0006 | ⚠️ partial |
| TR-social-001 | Relationship model authority designated | ADR-0009 | ✅ |

\* ADR-0005 self-documents an implementation gap: several tuning consts
(`MEAL_COST`, `STAGNATION_DAYS`, `AUTO_MOVEIN_ROMANCE`, …) remain inline rather than
in `gameConfig.json`. Architecturally covered; implementation partial.

### Partial-coverage notes

- **TR-render-003** — ADR-0001 covers the view layer but does not fully specify the
  zoom/rotate/raycast-selection-after-rotation interaction contract.
- **TR-persist-003** — bounded analytics persistence (SKIP_PERSIST, pruning caps,
  throttled flush, connect-time VACUUM) is described in ADR-0002 but not fully
  formalised as guarantees.
- **TR-det-001** — see Blocking Issues #2.

## Cross-ADR Conflicts

**None.** The highest-risk area — three coexisting relationship systems
(`SocialManager`, `RelationshipGraph`, `SocialDynamicsSystem`) all writing from the same
`social:interaction` event — is explicitly resolved by ADR-0009, which assigns each a
distinct authority domain and a single documented read-path per query. No data-ownership,
performance-budget, dependency, pattern, or state-authority conflicts detected.

## ADR Dependency Order (topologically sorted, no cycles)

```
Foundation (no deps):        ADR-0001, ADR-0002, ADR-0003   [Accepted]
Depends on Foundation:       ADR-0004 (←0001)               [Accepted]
                             ADR-0005 (←0001)               [Accepted]
                             ADR-0007 (←0001, 0003)         [Accepted]
Depends on Layer 2:          ADR-0006 (←0004)               [Accepted]
                             ADR-0008 (←0003, 0004, 0007)   [Accepted]
Feature layer:               ADR-0009 (←0003, 0007, 0008)   [Accepted]
```

No dependency cycles. All dependency targets exist and are `Accepted` — stories may now
reference any ADR.

## GDD Revision Flags

None — no `design/gdd/` exists, and no ADR records engine behaviour that contradicts a
design assumption.

## Engine Compatibility

Engine: Three.js r0.164 / vanilla JS. ADRs with Engine Compatibility section: 9 / 9.

- No deprecated API references.
- No post-cutoff API conflicts (all ADRs declare "Post-Cutoff APIs Used: None").
- All ADRs declare LOW knowledge risk.
- No engine specialist configured (`Primary: None`) → specialist consultation skipped.

Two self-declared verification items (not engine conflicts):
- ADR-0005: confirm `import … with { type: 'json' }` works in the CI Node.js version.
- ADR-0006: `mulberry32` must be exported from `src/core/Rng.js` for the headless fix.

## Architecture Document Coverage

No `docs/architecture/architecture.md` exists — Phase 6 skipped. ADRs are the
authoritative architecture record.

---

## Verdict: PASS WITH RECORDED DEBT

No coverage gaps or cross-ADR conflicts remain. Remaining debt is non-blocking and
listed in `current-state.md`; notably the SocialManager compatibility adapter and
partial repository-wide type coverage.

### Blocking Issues (resolve before PASS)

1. ~~ADRs 0004–0009 are all `Proposed`.~~ **RESOLVED 2026-06-25** — all six promoted to
   `Accepted` (they document shipped v1.0.0 code with no open design questions).
2. ~~TR-det-001 is a live implementation gap.~~ **RESOLVED 2026-06-26** — `mulberry32`
   exported from `src/core/Rng.js`; `HeadlessRuntime` constructor now applies the seed
   before any system is instantiated. All 177 tests pass.

### Required ADRs

None — coverage is complete. No new ADRs needed.

---

## Handoff

Immediate follow-up actions:
1. Calibrate and migrate the remaining SocialManager fallback consumers.
2. Expand `checkJs` incrementally beyond architecture boundary files.
3. Formalise the partial items TR-render-003 and TR-persist-003.

Pre-gate checklist (all ❌ → resolve before `/gate-check`):
- `tests/unit/` and `tests/integration/` — ❌ `tests/` exists with 33 flat test files but no `unit/`/`integration/` structure → run `/test-setup`
- `.github/workflows/ci.yml` — ✅ lint, typecheck, tests, build, headless smoke
- `design/accessibility-requirements.md` — ❌ run `/ux-design`
- `design/ux/interaction-patterns.md` — ❌ run `/ux-design`

Re-run `/architecture-review` after promoting the ADRs to confirm the verdict moves to PASS.
