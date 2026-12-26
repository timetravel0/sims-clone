# Opus prompt — believable realism (materials, depth, light), then Cloudflare-ready

Repo: `timetravel0/sims-clone`, branch `master`. Work autonomously to the
endpoint below. Do not stop to ask about anything this prompt already decides.
Stop only at the named stop points, which belong to Daniele.

## Endpoint

The same game, recognisably itself, but no longer flat: real materials with
roughness and surface detail, real depth (shadows, occlusion, wall cutaway),
and one coherent light model across day, sunset and night — then a repo that
deploys to Cloudflare Workers with one dashboard connection by Daniele, a
visible version badge proving what is live, and a report that separates what
was measured from what only Daniele's iPhone can judge.

Target look, in one sentence: **believable dollhouse realism** — a lived-in
house you read instantly from the isometric camera, with surfaces, shadows and
light behaving like the real materials they imitate. Not photorealism, not a
new art style, not a new game.

## Ground truth (audited 26 Dec 2026, master `67c7b77` — re-verify, other agents merge)

- Three.js 0.164.1, Vite 5, vanilla ES modules, sql.js/OPFS persistence,
  orthographic isometric camera. 321/321 Vitest tests pass; production build
  succeeds **only** with `npm install --legacy-peer-deps`: a plain
  `npm install` fails (`Cannot read properties of null (reading 'edgesOut')`,
  peer resolution around vitest) and there is **no `package-lock.json`**, so
  no build anywhere — including Cloudflare — is reproducible today.
- `dist/` is ~1.9 MB (three 670 kB, sql-wasm 688 kB, app 489 kB). Only
  `index.html` is built; `admin.html`/`dashboard.html` are not in `dist/`.
  No `wrangler` config, no version badge anywhere, package version `0.1.0`.
- Every surface is `MeshLambertMaterial` (24 construction sites, 9 files):
  no specular, no roughness, no metalness, no environment reflections.
  Procedural greyscale CanvasTextures exist (`src/world/procTextures.js`:
  wood, fabric, plaster, speckle, parquet, grass) and multiply material
  colour — that mechanism is good and stays.
- Interior is deliberately shadow-free: floor `receiveShadow = false`, walls
  translucent (`opacity 0.38`, FrontSide, a measured performance decision),
  furniture and Sims grounded only by fake radial contact blobs. The sun is
  the single shadow caster (1024² PCF, refreshed every 8 frames); only the
  exterior receives. ADR-0010 records the measurements behind these choices —
  read it before changing any of them, and re-measure what you change.
- Light stack today: ambient + hemisphere + weather fill directional + sun +
  moon + 1 pooled interior PointLight + 1 street PointLight. Neutral tone
  mapping, exposure 1.15 (ACES was rejected for desaturating the palette —
  that judgement stands). Fog 60–120. `setPixelRatio(devicePixelRatio)`
  uncapped.
- Played baseline (1440×900, SwiftShader, default household): 491 draw
  calls, 19.6k triangles, 22 furniture items. The house reads sparse and
  flat: one parquet everywhere including bathroom/kitchen, glass-like walls,
  a huge flat brown cornice slab dominating the roofline, lollipop trees,
  boxy cars, blotchy grass, furniture small and floating-looking, night rooms
  uniformly brown with glowing lamp discs. The creator opens over a black
  void. Visible defects in the same screenshots: Life Events timestamps like
  `14.520000000000005:00`, raw `WalkTo(8,13)` in Sim details, `$19,285` in
  the HUD vs `§` elsewhere, speed buttons `60×/300×` beside a `Speed: 1×`
  label.

## Hard rules

1. **View layer only.** ADR-0001 stands: nothing in this run changes sim
   state, AI, pathfinding, reservations, save format or balance. Poses, rig
   landmarks (`SimBody.RIG`) and the hit-proxy contract stay untouched.
2. **Original assets only.** No EA/The Sims assets, names, logos or copied
   UI. Everything procedural/in-code as today: no downloaded textures, HDRIs
   or models, no binary assets added to the repo, no external requests at
   runtime (the jsdelivr importmap in `index.html` must not survive into the
   deployed build — verify in `dist/`).
3. **Readability beats realism.** If a change makes Sims, furniture or room
   boundaries harder to read at default zoom, it is wrong however pretty the
   close-up is. Judge every change at default zoom first, close-up second.
4. **Measured, not assumed.** Every performance-relevant change (material
   class, shadow size/type/cadence, light count, wall opacity/sidedness,
   pixel ratio, post-processing) is measured before/after on the same scene
   and the numbers go in the report. ADR-0010's numbers are the baseline to
   beat or consciously spend.
5. **iPhone is a target, not an afterthought.** Daniele judges on iPhone
   Safari. Portrait layout, touch camera (pan/pinch/rotate), safe areas and
   panel sizes are part of done. Chromium/SwiftShader numbers are never
   presented as iPhone evidence; say plainly what remains for his device.
6. **Clean commit messages, never `[skip ci]`** — Cloudflare Workers Builds
   honours the token and would silently skip the deploy. Batch defects into
   few commits, one full test run, one report. No GitHub Actions workflows
   added.
7. **Deployment decision, already made by Daniele (26 Dec 2026): private,
   behind Cloudflare Access, like Home3D** — his email only, Access created
   *before* the first deploy, default `workers.dev` address, no custom
   domain unless he asks later. The name "Sims Clone" therefore stays as-is;
   no rename work in this run. **Stop points (Daniele's, never yours):**
   creating the Access application, connecting Workers Builds to the repo,
   the first deploy, any later public opening or custom domain, spending
   money. Prepare everything up to those clicks and list them exactly.
8. Version becomes **0.2.0** with the badge visible in-game (small, corner,
   readable on iPhone) and in `package.json`. A merge is not live; only the
   badge on the served site proves a deploy.

## Milestones

### M0 — Reproducible baseline
Fix dependency resolution so a clean clone installs with plain `npm ci`:
pin/align the peer-conflicting devDependencies (vitest/vite/eslint) at
versions that resolve without `--legacy-peer-deps`, commit
`package-lock.json`, and prove it from a fresh clone: `npm ci`,
`npm run check` (lint, typecheck, 321+ tests, build). Capture the visual
baseline: fixed-camera screenshots (default view, one close room view) at
morning, noon, sunset, night, plus draw calls / triangles / frame time.
These pairs are the evidence for every later claim.

### M1 — Material system
One central material library (extend `procTextures.js` or a sibling module)
that every surface goes through: `MeshStandardMaterial` with per-surface-class
roughness/metalness (painted wall, wood, fabric, ceramic, metal appliance,
glass, screen, skin, hair, cloth, asphalt, concrete, foliage), procedural
albedo + roughness variation + bump/normal detail generated deterministically
in code, world-unit texture scale (a plank is the same size in every room),
anisotropy where the GPU offers it. `MeshPhysicalMaterial` only where it
earns it (window glass, TV/phone screens). Keep the greyscale-multiplies-
colour mechanism and the headless null-texture fallback. Per-room floors:
tile in bathroom/kitchen, wood in living/bedrooms, carpet where it belongs —
room identity comes from `RoomDetector`, not hard-coded tiles. Walls get
paint variation per room, skirting and trim that read as joinery, not stripes.

### M2 — Depth: shadows, occlusion, cutaway
- Sun shadow camera tightened to the lot (not ±30), shadow map size and
  PCFSoft chosen by measurement per quality tier; interior floor and walls
  receive, furniture and Sims cast. Refresh cadence driven by sun movement,
  not a fixed frame count. Contact blobs stay but become directional/
  elliptical and weaker where real shadows land — no double-dark pools.
- Ambient occlusion without a full-screen pass by default: corner/junction
  gradient strips, under-furniture and wall-base occlusion, baked vertex
  darkening where geometry allows. SSAO only if measured cheap at iPhone
  resolution, behind the quality tier, with the fake-AO path as fallback.
- Replace uniform 0.38 glass walls with a Sims-style cutaway: walls between
  camera and interior lower or fade by height/angle, far walls opaque.
  Depth sorting must be correct in all four rotations and during continuous
  orbit — no see-through furniture, no walls swallowing Sims. Re-measure the
  wall fragment cost against ADR-0010's 3.5 ms figure.
- Roofline: replace the flat cornice slab with believable eaves/fascia/
  gutter and a roof hint that never covers the interior. Doors, windows
  (glass with reflection + frame depth), porch and facade dressing to the
  same standard.

### M3 — One light model
Remove redundancy (ambient + hemisphere + fill + sun is three answers to the
same question). Sun with colour-temperature keyframes across the day,
hemisphere/sky bounce tied to the same keyframes, a procedural environment
(PMREM from a generated gradient/`RoomEnvironment`-style scene — no HDR
download) so PBR surfaces have something to reflect, `scene.environmentIntensity`
tuned so interiors do not wash out. Window light pools on floors by day;
lamps as pooled real lights (pool size by quality tier, fixed at boot as
ADR-0010 requires) with emissive shades and warm falloff by night; street
lamps and lit windows outside. Night must read as a lit house in a dark
street, not a brown box. Keep Neutral tone mapping; retune exposure only
with before/after pairs. Weather (cloudy/rain/fog) modulates the same model
instead of a separate fill light.

### M4 — Geometry and density where the eye lands
Bevelled/rounded edges on furniture and appliances (no razor-sharp boxes),
cushions that sag, handles/seams/vents where the catalogue already implies
them, trees as tapered trunk + multi-blob foliage with colour variation,
cars with rounded body, glass cabin, wheels that touch the road, instanced
grass tufts/flowers near the house only, path stones with joints, fence with
posts and rails. Starter home furnished like someone lives there — sofa,
rug, TV stand, dining set, kitchen counters, bathroom fixtures, beds,
lamps — using the existing catalogue, without breaking pathfinding,
reservations or the starter-layout tests (update tests only where the
layout intentionally changed, and say so). Sims: standard-material skin/
cloth/hair, clothing texture, minimal readable face at close zoom, real
shadow. Creator screen over a living scene or a designed backdrop, never a
black void.

### M5 — Camera, UI, visible-defect sweep
Default framing closer (house fills the view, furniture readable), zoom range
and portrait behaviour fixed, touch pan/pinch/rotate working without
fighting panels, panels sized so the house stays visible on iPhone. Sweep
the whole visible surface for the defect class found in the baseline:
float timestamps, raw internal ids/actions (`WalkTo(8,13)`), `$` vs `§`,
speed label vs buttons, `undefined`/`NaN` — fix the class everywhere, with
a visible-text test in the existing e2e style. Text labels on controls, not
icon-only where meaning is ambiguous.

### M6 — Quality tiers and performance budget
Auto quality tier at boot (pixel-ratio cap, shadow size/type, interior light
pool, AO mode, grass density) from measured frame time, with a manual
override in settings and the current tier visible in diagnostics. Budget:
no regression beyond +15% frame time vs M0 baseline on the same machine at
the same view for the default tier; draw calls not above baseline without a
named reason. Report the table: baseline vs final, day and night.

### M7 — Cloudflare-ready (prepare, do not publish)
- `wrangler.jsonc`: Worker serving `dist/` as static assets, build command
  `npm run build`, no server code, no secrets, free-plan limits respected
  (state them: static assets, request limits, no surprise bill).
- `_headers`: immutable caching for hashed `/assets/*`, no-cache for
  `index.html`, CSP that allows the sql.js WASM and nothing external,
  `X-Content-Type-Options`, referrer policy. Verify OPFS/localStorage saves
  still work served this way; admin/dashboard stay out of the deployed build
  (their dev-server config-write middleware must never ship).
- `version.json` (or equivalent) served beside the badge so a deploy can be
  verified from outside without opening the game.
- README: exact dashboard steps for Daniele, in order — **Access first**
  (Zero Trust → Access → Applications → Add application → Self-hosted, the
  Worker's `workers.dev` hostname, policy Allow only his email), then create
  the Worker from this repo (Workers Builds, branch `master`, build
  `npm run build`, deploy `npx wrangler deploy`), then verify signed-out
  requests redirect to Access and the badge/`version.json` show 0.2.0 after
  login. No custom domain in this run.
- Prove the shape locally: `npx wrangler dev` (or `wrangler deploy --dry-run`)
  serving the production build, cold load timed, save/load round-trip,
  zero external requests in the network log.

### M8 — Played gate and report
Play it end to end yourself before claiming anything: creator → household →
live simulation at each speed → build mode (place/move/erase furniture,
walls, doors) → save → reload → load, at desktop and iPhone-portrait
viewports, day and night. Full suite green (`npm run check` + e2e), clean-
clone `npm ci` build green. Before/after contact sheet from the M0 fixed
cameras. ADR-0011 recording the material/light/cutaway decisions and what
they supersede in ADR-0010, with the measured numbers. Final report:
what changed per milestone, the perf table, screenshots, exact Daniele
dashboard steps, and residuals declared plainly (real iPhone
fps/touch/Safari, the Access/Workers Builds clicks that are Daniele's) —
never presented as verified.

## Six-lever addendum (26 Dec 2026, from a reference reel Daniele shared)

A reference reel transformed one driving scene with six named levers:
procedural instancing, PBR textures, planar reflections, emissive bloom,
volumetric light, colour grading. Apply them to this isometric house,
translated, with the same before/after evidence rule:

1. **Instancing for lived-in density.** Books, plants, fence slats, roof
   tiles, garden detail and street props instanced to believable density
   at measured draw-call cost; no repeated silhouette readable as a copy
   at the default camera.
2. **Planar reflections on hero surfaces.** Bathroom mirror, window glass
   at night and any polished floor reflect the real room (planar reflector
   or measured cheaper equivalent), one hero surface truly done over all
   surfaces faked; state ms cost and quality tier.
3. **Emissive bloom with an inventory.** Lamps, TV, fireplace and street
   lights are emissive materials with stated intensity, blooming only
   above threshold at dusk/night; daylight albedo never blooms. The
   existing ADR-0010 lamp work is the base, not the finish.
4. **Volumetric light, honestly faked if needed.** Sun shafts through
   windows and dust in the air at morning/sunset presets, by true
   volumetrics or layered fakes with correct occlusion; none at noon.
5. PBR materials (M1) and the single light model with grading (M3) remain
   as specified; before/after pairs must include one dusk interior and
   one morning shaft viewpoint so levers 2–4 are scored, not assumed.
   ACES stays rejected per the recorded palette decision; grading means
   exposure/white-balance discipline within that decision.
