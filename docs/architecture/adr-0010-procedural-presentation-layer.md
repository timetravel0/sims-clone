# ADR-0010 — Procedural presentation layer (bodies, poses, textures, decor, indoor light)

- **Status**: Accepted — partly superseded by ADR-0011 (walls, interior shadows, shadow cadence, lights)
- **Date**: 2026-07-26
- **Supersedes / relates to**: ADR-0001 (Three.js as a write-only view layer)

## Context

The renderer had grown a set of presentation concerns with no home: Sim bodies
were assembled inline in `Sim._buildMesh`, life stages were a table of uniform
scales, there was no way for a Sim to occupy an object it was using, and every
surface was a flat colour. Adding these one at a time inside `Sim.js` /
`World.js` would have buried gameplay-relevant code under mesh construction.

Five modules were introduced instead. This ADR records the decisions they encode,
because each one constrains what the rest of the codebase may assume.

## Decision

### 1. `src/entities/SimBody.js` — one rig, stages as shape

A single `RIG` table defines the figure's landmarks (hip, knee, shoulder, head)
in figure-local units, ~6 heads tall. Life stages are `{height, headScale,
build, limb, stoop, grey}`.

`height` is deliberately a **uniform** scale. Interaction poses are expressed in
the same rig units, so scaling the figure uniformly keeps every pose landing
correctly on furniture at any age; the other knobs only change widths, head size
and posture, which no pose depends on. Anything that changes `RIG` must re-derive
the pose offsets in `SimPose.js`.

### 2. `src/entities/SimPose.js` — poses are view state, never sim state

A pose slides the *mesh* onto an object and re-poses the limbs. It never touches
`gx/gz`, `worldX/worldZ`, reservations or pathfinding, so the planner and the AI
cannot observe it. Consequence: a posed Sim's body is not where the Sim is, which
is why `Sim._hitProxy` exists — an invisible, non-rendered but raycastable box
pinned to the logical tile, so "a Sim is selectable where the Sim is" stays true.

Snapped poses (sit/lie/run) take the object's own facing rather than the
direction the Sim arrived from, which is what makes a body line up with furniture
instead of straddling its edge. That requires `Furniture.rot`/`facing()`.

### 3. `src/world/procTextures.js` — greyscale procedural CanvasTextures

Surface textures are near-greyscale so they *multiply* a material's `color`
instead of replacing it; existing per-object palettes therefore survive
untouched. Every factory is cached per key at module level and returns `null`
when there is no DOM, because the headless Vitest runtime builds `World` and
`Furniture` without a document. Callers must handle the null and fall back to a
flat colour.

Known debt: `makeParquetTexture` (World.js) and `makeGrassTexture` (Exterior.js)
predate this module and still live at their call sites.

### 4. `src/world/InteriorDecor.js` — dressing, not entities

Rugs, art, plants and curtains are one rebuildable group. They are not
furniture: no tilemap footprint, no pathfinding cost, not raycastable. They are
laid out *relative to furniture* and clipped to the room floor, because furniture
can be rotated and stood against a wall.

### 5. `src/world/InteriorLighting.js` — a fixed pool, plus a free channel

Every lamp's shade glows after dusk (free). A **fixed** pool of real point lights
(`render.interiorLightPool`, default 1) is parked on the fixtures nearest a Sim.
The pool is fixed and never grows at runtime because the number of lights in a
scene is compiled into every material's shader program; adding lights at dusk
would recompile every material mid-game. The rest of the "lit house" reading
comes from a small emissive lift on the floor, which costs nothing per fragment.

## Consequences

- Pose and rig numbers live in JS modules, not `config/gameConfig.json`. They are
  view-layer geometry, not gameplay balance, and are meaningless without the mesh
  they describe. Only the light-pool budget — which is a performance trade — is
  exposed as config.
- Presentation now has measurable performance weight. Two findings recorded here
  so they are not re-litigated (GPU, 1440×900, 4 Sims, deterministic render loop):
  - The translucent wall set cost **10.0 ms of a 14.4 ms** render pass while
    `DoubleSide`. Closed slabs never show their back faces, so they are
    `FrontSide`; this halved the fragment work and took the live frame from
    69.9 ms to 33.2 ms.
  - Draw-call count was **not** the bottleneck: merging the 196 per-tile floor
    meshes into one plane removed 246 draw calls and moved the GPU frame by
    roughly nothing. It is kept because it also cuts scene traversal and helps
    the software-WebGL test environment, not because it bought frame time.
  - The shadow pass costs **0.7 ms** on GPU (it cost ~10 ms under SwiftShader).
    It is refreshed every 8 frames rather than every frame; the gain is in the
    test environment, not on real hardware.
- Anything that changes wall opacity, wall sidedness, or the number of scene
  lights should be re-measured against these numbers before being accepted.
