# ADR-0011 — Material library, one light model, wall cutaway, measured tiers

- **Status**: Accepted
- **Date**: 2026-12-26
- **Extends**: ADR-0001 (view layer only — unchanged), ADR-0010
- **Supersedes in ADR-0010**: the translucent `FrontSide` walls, the shadow-free
  interior, the eight-frame shadow cadence, the floor emissive bounce, and the
  known debt about textures living at their call sites. Everything else there —
  rig, poses, hit proxy, greyscale textures, fixed light pool — still holds.

## Decision

1. **`src/world/materials.js` is the only place materials are made.** A surface
   class owns roughness, metalness, texture and texture size in world units.
   Colour lives in vertex colours, so `geometry.js` can merge an object into one
   mesh per class. Shared materials are never disposed.
2. **`HouseShell` draws the building; `World` and `WallManager` are its model.**
   Walls are opaque. Each belongs to one of six groups and is clamped in the
   vertex shader to that group's current height (`cutHeight`), a continuous
   function of the camera angle. Nothing is transparent, so nothing needs sorting.
3. **Two lights.** One directional key (sun, then moon; swapped at zero
   intensity) and one hemisphere, both from one keyframe table in
   `DayNightCycle`. Weather bends the table. No other global light may be added.
4. **`LightField`: lamps and occlusion as a texture of the floor plan.** Eight
   texels per tile, line of sight against walls, rebuilt only when walls or objects
   change. One fetch per pixel for any number of lamps. The pool of real point
   lights stays fixed at boot, as ADR-0010 requires.
5. **Shadows are redrawn for a reason**: the sun moved 0.35°, the layout changed,
   or a Sim is moving (throttled by tier). The shadow camera fits the lot.
6. **Quality is measured, once, before the scene is built** (`Quality.js`): the
   light count and multisampling cannot change later. Afterwards only the pixel
   ratio may step down.
7. **View code never calls `Math.random`** — it would shift the seeded stream of
   the simulation (ADR-0006).

## Low tier

- No multisampling, drawn at 1.25× pixels instead: multisampling was half of a
  software-rendered frame (207 → 96 ms).
- Matt classes (roughness ≥ 0.5) are Lambert: without an environment map or
  detail maps their highlight is not visible. Floors, ceramics, metal and glass
  stay standard. This is the one exception to "standard materials everywhere".
- Four shadow-map reads instead of seventeen.

## Measurements

1440×900, default household, software renderer (llvmpipe, 2 cores), median of 32
frames, baseline `81d8bf5` and result run back to back. **There was no GPU on this
machine: these numbers compare two revisions, they do not predict a phone.**

| View | Baseline | Now, automatic tier (Low) | |
|---|---|---|---|
| default, morning | 165.3 ms | 160.1 ms | −3 % |
| default, noon | 165.6 ms | 154.4 ms | −7 % |
| default, sunset | 166.6 ms | 166.4 ms | 0 % |
| default, night | 174.7 ms | 162.8 ms | −7 % |
| living room, noon | 194.2 ms | 163.1 ms | −16 % |
| living room, night | 191.7 ms | 169.5 ms | −12 % |
| draw calls, default view | 529 | 303–313 | −41 % |
| triangles, default view | 28,940 | 119,938 | ×4.1 |
| walls (all − hidden) | 26.8 ms | 16.2 ms | −40 % |

Medium and High cost ~630–760 ms per frame on the same software renderer. They
exist for GPUs, and the speed test only hands them to one. ADR-0010's 3.5 ms wall
figure was taken on a GPU and cannot be reproduced here; the relative cost fell.

## Consequences

- Anything that adds a light, a transparent surface or a full-screen pass must be
  measured with `scripts/visual-capture.mjs` against this table.
- Poses were left alone. A lying Sim is 1.68 tiles long with its head at −0.89, so
  a bed needs a free tile behind it to look right; `bed-long`/`bed-short` choose
  by surroundings, and a bed pushed against a wall still hides the sleeper's head.
- The import map is gone from `index.html`: Vite resolves modules in development
  and in the build. ADR-0001's "runs without a bundler" no longer applies.
