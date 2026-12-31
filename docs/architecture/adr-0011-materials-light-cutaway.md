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
8. **One surface truly reflects**: the bathroom mirror (`Mirror.js`). The view is
   orthographic, so the reflected camera is cropped to the glass and culls nearly
   everything. Other glossy surfaces keep the environment map.
9. **Bloom comes from an inventory, not from bright pixels** (`Glow.js`). Only meshes
   marked `userData.glow` are drawn into the glow target; intensities and threshold
   are in `EMITTERS`. A white wall at noon cannot bloom, and by day the pass is off.
   Known limit: the glow is not occluded by what stands in front of a lamp.
10. **Light shafts are layered sheets** (`LightShafts.js`) between a window and the sun
    patch it already casts, depth-tested, faded out before the sun is high.
11. **Repeated small things are instanced** with per-copy height, lean and tone.
12. **A measured tier is checked on the finished scene** before the first screen. The
    probe is an estimate; a device on the threshold could land one tier too high and
    freeze. Over 50 ms a frame, the ceiling is stored for a week and the page restarts
    one tier lower. Choosing a quality in Settings clears it.

## Low tier

- Mirror at 128 px every sixth frame, halos instead of the blur pass, three shaft
  sheets, no dust, no roof relief.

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
| default, morning | 168.0 ms | 174.5 ms | +4 % |
| default, noon | 167.3 ms | 160.5 ms | −4 % |
| default, sunset | 165.5 ms | 181.7 ms | +10 % |
| default, night | 160.6 ms | 178.2 ms | +11 % |
| living room, noon | 190.3 ms | 169.6 ms | −11 % |
| living room, night | 187.9 ms | 173.4 ms | −8 % |
| morning shafts | 192.4 ms | 179.1 ms | −7 % |
| dusk interior | 181.8 ms | 180.2 ms | −1 % |
| draw calls, default view | 529 | 311–322 | −40 % |
| triangles, default view | 28,940 | 139,188 | ×4.8 |
| walls (all − hidden), measured before the levers of points 8–11 | 26.8 ms | 16.2 ms | −40 % |

Cost of each lever, on/off in the same scene: mirror 4–11 ms per redraw on Low, ~50 on
High; glow at night 4 ms on Low, 42 on High, none by day; shafts below the noise.

Medium and High cost ~600–900 ms per frame on the same software renderer. They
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
