# Sims Clone - Technical Reference

This document describes the current implementation state of the codebase. The runtime source of truth is `src/core/Game.js`: a module is considered active only if it is instantiated or called from the main game flow.

## Architecture

The project is a browser-based Three.js application using vanilla ES modules. Vite serves it in development and builds it for release; `index.html` loads `src/main.js`.

`src/core/Game.js` is the composition root. It creates the renderer, scene, world, camera, Sims, UI panels, persistence, social systems, population/visitor systems and the simulation loop. Three.js remains the view layer; simulation state lives in entities and systems, with shared communication through `src/core/EventBus.js`.

## Runtime Status

| Area | Status | Notes |
|---|---|---|
| Isometric rendering | Implemented | Three.js scene, camera, world grid and furniture rendering are active. |
| Sims and needs | Implemented | Sims have needs, personality, mood, emotions, brain and action queue. |
| Utility AI | Implemented | `SimBrain` preempts critical physical needs before Utility AI; `UtilityAIPlanner` scores object/social affordances and suppresses non-essential actions under hunger/bladder/energy crisis. Execution is outcome-aware: actions expose success/failure reasons, a failed movement aborts dependent queue entries, and object/social targets require a reachable adjacent interaction tile. The planner falls through to the next ranked candidate when the first is no longer executable. |
| Smart Objects | Implemented | Furniture advertises actions through `getAffordancesFor(sim)`. |
| Object exclusivity | Implemented | Furniture reservation and `inUse` state prevent concurrent use. Busy critical resources use a per-instance priority/FIFO wait queue; wait acquisition, duration, timeout and cancellation are evented. |
| Anti-overlap movement | Implemented | Tile reservations and occupancy checks prevent Sims from sharing a destination or occupied path cell; blocked walks reroute briefly and time out instead of freezing. Head-on deadlocks are broken by phase-through: a Sim blocked by another Sim's *body* for >0.6 s steps into the cell anyway (brief overlap), so two Sims meeting head-on swap cells instead of looping. |
| Social interactions | Implemented | Social actions include context, consent, acceptance/rejection payoff and event emission. |
| Social Dynamics 2.0 | Implemented | Directional 8-dimension relationships drive social affordances and dashboard explanations. |
| Population model | Implemented | `PopulationSystem` separates household, active Sims, active visitors and off-lot people. |
| Visitor lifecycle | Implemented | `VisitorSystem` schedules external visitors, doorbell, household responder selection, accept/reject/no-answer, visiting, hard timeout and return-home cleanup. |
| Off-lot simulation | Implemented, lightweight | External people change off-lot state with minimum state durations, drift relationships and can generate visit intent. Household Sims also take autonomous outings (meal out / trip / visit / other) with a logged reason and possible accidents. |
| Relationship graph | Implemented | Directed typed edges for friendship, rivalry, romance and kinship/family are active. |
| Romance/jealousy | Implemented | Positive interactions and compatibility can create romance; committed cohabiting partners trigger jealousy and penalise monogamy breaches. Committed Sims don't pursue flirts (UtilityAIPlanner penalty) and reject outside flirts ~92% of the time (`SocialAction`). **One relationship at a time (2026-06-25):** `RelationshipGraph.adjust` blocks *positive* romance growth from a partnered Sim toward anyone but their partner (souring is still allowed), so a Sim can't accumulate romance with several at once. `tests/Monogamy.test.js`. |
| Health/illness | Implemented | `HealthSystem` cycles healthy→ill→recovering→healthy and applies off-lot incident injuries via `reportIncident`. Starvation path: hunger < 10 for ≥ 5 health cycles → starvation illness (severity 0.75); ≥ 25 cycles → death. **Safety net (2026-06-24 log):** at the death threshold `_emergencyFeed()` grabs a bite (+45 hunger) and resets the counter **if the household has a fridge/food storage** — so starvation death only happens when there is genuinely no reachable food source. **Illness-rate calibration (2026-06-25):** `_illnessChance` is rolled ~51×/game-day; the old constants gave even a perfectly-healthy Sim ~60%/day illness, so founders were ill 25–55% of the time (and the constant energy/fun/social drain from illness made them listless — read as "idle"). Constants cut ~7× (base 0.005→0.0008, pressure/nutrition/kitchen/weather terms down, cap 0.1→0.02): a well-kept Sim is now sick a few %/day, only sustained neglect approaches the cap. Headless (seed 5, 10k ticks): natural illness onsets 31→3. Per-illness duration was always fine (~3–4 game-hours); frequency was the bug. `tests/IllnessRate.test.js` pins the calibration. |
| Household planner (WP9) | Implemented | `HouseholdPlanner` maintains a persisted rolling **seven-day plan** with recurring meal/hygiene/sleep windows, family time and maintenance review. `observe()` combines needs, health, careers, funds, rooms, working shared-object capacity and the real budget ledger. Forecast averages use elapsed calendar days (including no-spend days), while intervention prices use historical matching transactions. **Assignments are commitments:** chores carry assignee, target, deadline, attempts, retry backoff, evidence and state (`pending/waiting/in_progress/overdue/completed/blocked`). Assignment scores combine role, relevant skill, safety, distance, active workload and recent completions. Temporary absence defers without burning attempts. `SimBrain` executes commitments after physical crises but before ordinary autonomy. Five verified types are active: `clean_kitchen`, `tidy_kitchen`, `prepare_meal`, `care_sick` and `repair_object`. Strategy adapters return structured `completed/started/waiting/failed` outcomes; `null` can no longer create false completion. Status and finances are visible in `LifeCyclePanel`, evented, measurable headlessly and persisted. Deferred: a player-facing plan editor. |
| Furniture wear and repair | Implemented | Every completed `UseObjectAction` applies per-instance wear; the cooking pipeline wears only stations actually used. Condition, use count, broken state and stable instance identity survive save/load. Broken objects expose no ordinary affordances, reject normal reservations, are excluded from room capacity and emergency-food checks, and emit `household:objectBroken`. Successful paid repair restores condition to 100 and emits `household:objectRepaired`. Headless summaries expose `objectsBroken`, `objectsRepaired` and remaining `brokenObjects`. |
| Household budget ledger | Implemented | `BudgetSystem` records the last 500 real transactions with id, game day/hour/tick, delta, balances, reason and item metadata. `summary(days)` reports income, expenses, net, daily averages, totals and expense price profiles by reason; `forecast(days)` projects cash-flow with a confidence derived from observed days. Ledger and sequence survive save/load and reset between headless runs. Emits both enriched `budget:changed` and canonical `budget:transaction`. |
| Food↔health↔doctor (WP8) | Implemented | Food poisoning arises from real meals: `CookMealAction` emits `food:poisoning` with `poisoningChance(tier, cookSkill)` (worse quality ↑, skill ↓; skill-10 = safe), amplified by a dirty kitchen. `QUALITY_SCORE` feeds `updateNutrition()` (rolling `sim._nutrition`) and a small energy restore; `HealthSystem._illnessChance` adds nutrition + kitchen-hygiene terms (malnourished / dirty kitchen → more illness). `pickTreatment` routes food poisoning → urgent care (fast resolve). Headless summary adds `avgFoodQuality`/`foodPoisonings`. |
| Kitchen hygiene (WP3/WP8) | Implemented | `World` tracks `kitchenHygiene`, `dirtyDishes` and preparation `kitchenClutter`. Cooking increases all relevant pressure. Dish washing is batched (at least two dishes or hygiene <82) and requires the assigned Sim at the sink; clutter ≥3 creates a separate counter-tidying task. Both mutations emit actor/task-bound evidence and persist across save/load. Drives food-poisoning and illness risk. |
| Medical treatment (WP7) | Implemented | `DoctorService` makes illness actionable: manual `book()` (UI 🩺 button in `LifeCyclePanel`) and autonomous booking when a household Sim is ill at severity ≥ 0.45 and can afford it (listens to `health:stateChanged`). Booking → arrival delay → fee debited → `HealthSystem.treat()` resolves/reduces. `config/treatments.js` (consultation/medicine/urgent care/home visit) + `pickTreatment`. Emits `health:treatmentBooked`/`health:treated`; summary adds `treatments`/`treatmentSpend`. **Survival reserve:** autonomous booking may only spend funds above a food reserve (`_foodReserve()` = `MEAL_COST × householdMembers × 6` ≈ 2 days of meals) — `pickTreatment` is fed `funds − reserve` and a post-check blocks any auto-treatment that would breach it; a manual (player) booking can still spend to zero. Prevents the 2026-06-24 log failure where §18.9k of auto-medical drained the household and Sims then starved (couldn't afford §15 meals). Deferred: off-lot clinic travel, treatment quality. |
| Death | Implemented (starvation only) | `HealthSystem._killSim()`: sets `person.dead`, hides mesh, removes from `game.sims`, calls `population.deactivatePerson()`, emits `sim:died` + `story:entry`. |
| Food economy | Implemented | `CookMealAction.enter()` debits `MEAL_COST = §15` per meal. If budget insufficient, the action aborts (`food:eatAborted`) — Sim cannot eat. |
| Food lifecycle (WP3) | Implemented | `CookMealAction` (`src/ai/CookMealAction.js`) replaces the fridge's direct hunger fix with a composite phase machine: fridge → counter (prep) → stove (cook) → table → eat. The fridge is mandatory and must be reachable; optional prep/stove/table bonuses apply only when their station is actually reached. Fridge affordance is `cook` (not `eat`); both planners redirect hunger-restoring intents to `CookMealAction`. Quality (poor/normal/good/excellent) comes from cooking skill plus reached appliances; table use adds comfort/social/status, while eating without it costs comfort. Group servings feed only nearby hungry household members. **Satiety floor:** a successfully completed meal lifts its recipients to at least `SATIETY_FLOOR = 75`, so a real completed meal cannot leave its cook starving. Emits `food:cooked`/`food:eaten`; headless summary adds `mealsCooked`/`poorMeals`/`mealServings`. Deferred: ingredient depletion and spoilage. |
| Starter home (four rooms, minimal-complete) | Implemented | A new game restores `DEFAULT_HOUSE_WALLS`: two full internal partitions divide the 16×16 lot into **camera da letto, cucina, salotto e bagno**, using 24 wall edges and four door edges. `DEFAULT_HOUSE_ROOMS` supplies stable semantic names while `RoomDetector` retains its dimensional classification in `sizeType`; the same layout is installed in browser and headless runtimes. `DEFAULT_HOUSE_FURNITURE` remains the smallest set that satisfies every restorable need and trains every skill, organised inside those functional rooms, including the full food lifecycle (fridge→counter→stove→sink→dining_table) and a phone. `tests/StarterHouseLayout.test.js` guards separation, labels, mutual reachability through doors and safe wall restoration; `tests/StarterHome.test.js` guards furniture coverage and placement. |
| Autonomous objects | Implemented | `AutonomousShoppingSystem` buys/places furniture by need pressure and lets a high-handiness Sim craft custom objects at the workbench. Purchases can be constrained by a planned need and maximum cost; incidental purchases and crafting respect the household planner's dynamic reserve and committed budget. |
| Furniture meshes | Implemented | `FurnitureMeshFactory` builds a distinct procedural silhouette per object id (all 21 catalog ids: bed/fridge/toilet/couch/tv/shower/bookshelf/desk/piano/treadmill/workbench/counter/stove/sink/dining_table/bar/chess/lamp/phone/fire_pit/hot_tub). Crafted objects (`custom_object_*`) pick a shape by `needTarget` via `CRAFT_BUILDERS` (gadget/stool/sculpture/recliner) — `Furniture` passes `needTarget` into `build`. Only a genuinely unknown id with no need falls back to a plain cube. `tests/Mesh.test.js` guards that every catalog id + craft type is multi-part (not the cube). |
| Autonomous room creation (WP4) | Implemented | `AutonomousConstructionSystem` executes land/room construction when beds or bathrooms are insufficient (`sims > beds*2`, `sims > baths*3`), gated by funds reserve (§5000), land cost (§2500), 2-day cooldown and a 3-room cap. When `HouseholdPlanner` is present it owns the expansion date and allocation; construction remains the guarded executor. Staged: `World.expandLot('bottom'\|'right')` grows the grid, encloses a room with `WallManager` edge-walls + one door and places the essential fixture. State survives save/load. `RoomDetector` stops at doors, so a doored room remains semantically separate. **Room furnishing:** `LayoutPlanner` relocates up to 2 compatible existing items into a new room, connectivity-checked. Deferred: multiple expansion shapes. |
| Episodic memory | Implemented | Global memory and per-Sim autobiographical memory both exist and are persisted. |
| Narrative log | Implemented | `NarrativePlanner` emits story entries for relevant events. |
| God Mode | Implemented | Whisper, impose, bless, curse and life-event injection are active. |
| Life cycle | Implemented | `AgeSystem` tracks age and life stage; children grow from data records and are embodied as teens. |
| Career system | Implemented (WP2) | `CareerSystem` tracks job, level, performance, salary, shifts, promotions, firing, work-stress and player-driven/autonomous job changes. Catalogue: 34 tracks across 10 families in `config/careers.js` with differentiated schedule presets (`DAY/EARLY/SWING/NIGHT/HOSPI/PART/FLEX/EMERG`, including overnight via `_isInShift` and weekend hospitality). Each career has a `stress` factor (0..1): `state.stress` (0..100) drifts per shift around `STRESS_NEUTRAL=0.35`, drains `fun`, and fires `career:burnout` (mood hit) at `BURNOUT_STRESS=80`. Shift end rolls a career event (~15% good day = salary bonus + perf, ~10% bad day = penalty). `_considerCareerChange` fires on stagnation (`STAGNATION_DAYS=3`) OR burnout (3× probability, prefers a calmer job). `getInfo` exposes `stress`; serialised/restored. **Minors can't work (2026-06-25):** `_setCareer` rejects any non-`unemployed` career while `ageSystem.getStage` is baby/child/teen (covers assign/switch/founders), `_startShift` is guarded, and `_applyCreatorSetup` clears a teen founder's starter career. They become employable automatically on ageing up. `tests/TeenWork.test.js`. |
| Schedule system | Implemented, policy-driven | `ScheduleSystem` tracks weekly slots and contributes expiring score suggestions to `SimBrain`; suggestions clear when a slot ends or a Sim goes to work. `HouseholdPlanner` installs per-member meal/sleep offsets derived from shared fixture capacity, reducing contention, while preserving an overlapping daily family hour. Family-time suggestions target household members rather than visitors. Study targets the starter desk. Deferred: multi-step calendar commitments and player editing. |
| Skill system | Implemented | `SkillSystem` is the single source of truth; `CareerSystem` delegates to it and no longer maintains its own copy. |
| Lot expansion | Implemented | `TileMap.expand(direction, tiles)` and `World.expandLot(direction, tiles)` widen the grid in any direction and add floor meshes. `RoomDetector` uses dynamic `this._tileMap.width/height` instead of the old `GRID=16` constant. Purchasable via build toolbar for §1500. |
| Romance move-in | Implemented | `RomanceSystem._maybeCommitPair()` detects cross-household romantic pairs and decides **fully autonomously — no player prompt** (per user 2026-06-24: "la decisione deve essere presa in autonomia"). A partner moves in only when both directions reach `AUTO_MOVEIN_ROMANCE` (75) **and** there's household room (`< FAMILY_RULES.maxHouseholdSize`): it calls the canonical `population.adoptIntoHousehold(visitorId, partnerId)` (data join, runtime-agnostic) and emits `romance:moveInAccepted`. Below threshold or with no room it simply **waits** and re-evaluates later (the pair is deliberately *not* marked resolved). The old `romance:moveInProposal` consent dialog (`Game._showMoveInDialog`) is removed. `adoptIntoHousehold` sets `role:'household'` + `setPartner` + emits `household:memberJoined`/`family:partnerChanged`/join story (idempotent); `Game._moveInVisual()` does the browser-only flip/spawn. |
| Household goal | Implemented | `HouseholdGoalSystem` listens to `clock:dayChanged` and awards §500 when all household Sims maintain average needs ≥ 60 for 3 consecutive days; resets after 7 days. Progress bar visible in LifeCyclePanel. |
| Weather system | Implemented, limited UI | `WeatherSystem` updates weather state and need deltas; no dedicated weather panel is mounted. |
| Mood engine | Implemented | `MoodEngine` computes additional mood labels and effects. |
| Experiment logger | Implemented | Logs social, visitor and off-lot events; CSV/JSON export and dashboard views are active. |
| Persistence adapter | Implemented | Browser runtime uses `SqlJsAdapter` on OPFS when available and falls back to `LocalStorageAdapter`. |
| Save/load | Implemented | Multi-slot panel is mounted; full game state is persisted through `Game.serialise()`. |
| Build mode | Implemented | Furniture, wall/door tools, room overlay and budget are wired into runtime. |
| Sim creator | Implemented | Mounted at startup when no save is selected. Per founder: name, gender, look, 2 traits, **age/life-stage** (teen/young-adult/adult/elder), **education**, and **job** (any of the 34 `CAREERS`). Household-level **starting budget**, and a **Relations** step (shown for 2+ Sims) to set each pair as partner / siblings / parent→child. `Game._applyCreatorSetup` applies these after `_init` (authoritative — clears auto-seeded founder links): `ageSystem.registerAt`, `person.education`, `careerSystem.assign`, `budgetSystem.setFunds`, and partner/kinship wiring (siblings share a phantom parent id so `isFamily` holds). **Evil/Mean traits (2026-06-25):** selectable in the creator (`TRAIT_AXIS` `Evil:{nice:-0.8,neurotic:0.4}`, `Mean:{nice:-0.6}`); low `nice` (+ the global `cfg.world.meanness`) raises hostile-social scoring in `UtilityAIPlanner` so they actually argue/insult. Set live per-sim from the God/Admin page. `tests/EvilTrait.test.js`. |
| Headless research mode | Implemented, separate model | `npm run headless` runs a pure JS social simulation without Three.js/DOM and writes SQLite batch output. |
| Family model (WP5) | Implemented | Household membership + autonomous reproduction (same household, mutual romance, opposite sex, non-blood). Births are now gated by explicit constraints (`PopulationSystem._birthBlockedReason` + `config/familyRules.js`): household size, per-couple child limit, dependent cap, funds (§3000), romance stability (≥45), parent health, bed capacity. `seedHouseholdStructure()` seeds spouses/siblings/education at start (gap-fill only). `education` (none/highschool/college/university) is on the person record and biases career entry (`CareerSystem._setCareer`: higher level + skill bump). M9-rich: per-person `fertility {desire, fecundity}` drives birth probability/conception; `FAMILY_RULES.allowAutonomousBirths` master switch; `logRelationship()` records `partnered`/`child_born`/`sibling`; `CareerSystem._recordCareerHistory()` records `joined`/`switched`/`promoted`. Children grow into teen Sims; full family tree + `education`/`fertility`/`relationshipHistory`/`careerHistory` survive save/load. Death (starvation) implemented; inheritance not. |

## Main Folders

| Folder | Responsibility |
|---|---|
| `src/core` | Game orchestration, loop, event bus, life-event bus and clock helpers. |
| `src/world` | World grid, pathing, doors, day/night cycle, build placement, walls and room utilities. View side: `materials.js` (every surface), `geometry.js` (soft primitives, batching), `HouseShell.js` (building and cutaway), `LightField.js` (lamp light and occlusion), `Quality.js` (measured tiers), `CameraControls.js` (mouse and touch). See ADR-0011. |
| `src/entities` | Sims, furniture, needs, mood, personality and emotions. |
| `src/ai` | Utility AI, action FSM, walking, object usage, visitor actions and social actions. |
| `src/systems` | Social state, population, visitors, memories, narrative, God Mode, careers, aging, schedules, skills, weather, romance, persistence and logging. |
| `src/ui` | Runtime panels and dashboards. |
| `src/styles` | Extracted CSS, one file per concern (see "Frontend shell"). |
| `src/persistence` | Storage adapter abstraction, sql.js/OPFS backend and localStorage fallback. |
| `src/config` | Extracted static definitions for scenarios, population, objects, interactions and careers. |
| `src/headless` | Pure JS headless simulation model used by the CLI batch runner. |

## Runtime Loop

`GameLoop` drives fixed simulation updates and render callbacks. `Game._update(dt)` currently performs:

```text
scaled = dt * clock.speed
dayNight.update(scaled)
clock.hour / day / weekday update
visible non-work Sims update
memorySystem.update(scaled)
experimentLogger.update(scaled)
narrativePlanner.update(scaled)
world.update(scaled)
ageSystem.update(scaled)
careerSystem.update(scaled)
scheduleSystem.update(scaled)
partySystem.update(scaled)
socialDynamics.update(scaled)
offLotSimulation.update(scaled)
visitorSystem.update(scaled)
weatherSystem.update(scaled)
weather/room need effects are applied
moodEngine computes labels
skillSystem.update(scaled / 86400)
emoteRenderer.update(scaled)
```

The toolbar supports pause plus `1x`, `2x` and `5x` simulation speed.

## Active UI

| UI | Entry point | Status |
|---|---|---|
| Needs/status panels | `UIManager` | Active. |
| Sim selector | `UIManager` | Active. |
| Story log | `UIManager` / toolbar | Active. |
| Relations panel | `UIManager` / toolbar | Active. |
| Graph panel | `GraphPanel` / toolbar | Active. |
| God panel | `GodPanel` / toolbar | Active. |
| Build panel | `BuildMode` + `BuildModeWalls` / toolbar | Active. |
| Room overlay | `RoomOverlay` / toolbar | Active. |
| Life page | `LifePage` / toolbar "Life" (`btn-lifecycle`) | Opens a **separate, scrollable window** with one card per **living** household member: life stage/age, mood + current action, full needs bars (incl. room/autonomy), career card with **change-career picker** (`switchCareer`), money, skills, active goals, today's schedule, health + **🩺 doctor call** when ill, **lineage (Partner / Genitori / Figli by name** via `parentIds`/`childIds`), education, location. Refreshed ~1.5s from the opener's game objects; the refresh **pauses while a `<select>` is focused** and interactive controls use **event delegation** on the window document so they survive re-renders. Dead Sims drop off (filtered on `person.dead`; also re-renders on `sim:died`). Body is the scroll container (`height:100vh; overflow-y:auto`). Popup blocked → falls back to the single-Sim `LifeCyclePanel` overlay. |
| Phone | `objectCatalog` `phone` → `PhonePanel` | Using the phone gives social/fun via the affordance. The call menu (chat/invite/outing) only opens when the **player** directed the Sim there (`sim.brain._playerOverride`); autonomous phone use is the Sim's own decision and shows no prompt (per user 2026-06-24). |
| Location detail (WP6) | Implemented | `LocationService.describeLocation(sim, {roomDetector, world})` → `{mode, activity, reason, roomType, objectId, objectLabel, gx, gz, action}`; `locationSummary` gives a one-liner. `Sim.currentAction` exposes the running action label. Surfaced in `LifeCyclePanel` (selected Sim) and `SimSelector` tooltips (roster, throttled). `SimSelector` now **rebuilds the portrait strip on roster changes** (`sim:spawned`/`sim:despawned`/`sim:died`/`population:activated`, reading live `window._game.sims`, visitors excluded) so grown children and moved-in partners get controllable icons — not just the founders present at construction (2026-06-24 report). Headless `run()` accumulates per-tick time-by-mode → summary `locationTime` (normalised). Deferred: roomId/lotId/since/until fields, dedicated roster panel, per-Sim debug overlay. |
| Skill panel | `SkillPanel` / toolbar | Active. |
| Save slots | `SaveSlotPanel` / toolbar | Active. |
| Sim creator | `SimCreator` | Active in startup flow. |
| Experiment dashboard | `dashboard.html` via 🧪 Lab | Active; opens separate window and falls back to inline panel. **Relationship tab fix (2026-06-25):** `SocialDynamicsSystem.explainRelation()` now returns an object `{fromName,toName,label,affinity,summary,dims}` (was a bare string) — the tab read `ex.dims.trust` and crashed; the dims object feeds the bars, `summary` keeps the human-readable line. |

## Frontend shell

`index.html` is a minimal shell: stable DOM anchors, the stylesheet links, the
Three.js import map, and `main.js`. It contains no inline CSS. Styles live in
`src/styles/`, one file per concern, linked in this order:

| File | Covers |
|---|---|
| `base.css` | Reset, document/body, `#canvas-container`, speech bubbles, hint, drama/lifecycle toasts. |
| `toolbar.css` | `#toolbar` and `#clock`. |
| `panels.css` | Needs, sim portraits, story log, relations, build catalogue, god, graph, lifecycle, skill, save-slot modal. |
| `build-mode.css` | `#build-tools`, `#bt-funds`, `#room-overlay`. |
| `sim-creator.css` | `#sim-creator` onboarding modal. |
| `start-menu.css` | `#start-menu` launch screen. |
| `dashboard.css` | `#experiment-panel` inline dashboard. |

**UI anchor contract.** UI managers attach to these stable IDs (do not rename
without updating the corresponding manager): `#canvas-container`, `#sim-selector`,
`#bubbles`, `#drama-toast`, `#lifecycle-toast`, `#needs-panel` (+ `#sim-name`,
`#sim-mood`, `#sim-traits`, `#sim-status`, `#sim-missing`, `#needs-bars`),
`#story-panel`/`#story-log`/`#btn-story-close`, `#rel-panel`, `#god-panel`,
`#graph-panel`, `#skill-panel`, `#save-slot-panel`, `#sim-creator`, `#start-menu`,
`#experiment-panel`, `#build-panel`/`#build-tools`/`#build-catalog`,
`#room-overlay`, `#hint`, `#toolbar` (+ the `#btn-*` buttons), `#clock`.

## Social Simulation Core 2.0

There are three active social layers:

| Layer | File | Role |
|---|---|---|
| Scalar score/familiarity | `src/systems/SocialManager.js` | Legacy pair score and familiarity. |
| Typed directed edges | `src/systems/RelationshipGraph.js` | Friendship, rivalry, romance and kinship. |
| Directional dimensions | `src/systems/SocialDynamicsSystem.js` | High-resolution 8-dimension relationship model. |

`SocialDynamicsSystem` stores directional relations `from → to` with these dimensions: `trust, affection, respect, attraction, resentment, fear, familiarity, dependency`.

The exported `INTERACTIONS` catalogue is the single source of truth for social acts. `UtilityAIPlanner` now generates social affordances from this catalogue, filtering by cooldown, requirements, energy and target presence. `SocialAction` applies SocialDynamics effects before logging `relationshipAfter`, then emits `socialDynamicsApplied: true` so the listener does not double-apply the same interaction.

Interaction cooldowns are serialised with the relationship dimensions. This preserves short-term anti-spam state across save/load and avoids unrealistic repeated apologies, confrontations or flirting immediately after loading.

**Affinity balance (headless-tuned).** `affinity()` includes a small `familiarity * 0.1` term: without it, repeated positive contact built familiarity but left net affinity at 0, so relationships never warmed. The generic `DEFAULT_REJECT` was softened (`resentment 1, affection -1`; was `4 / -3`) and `SocialAction._baseAcceptance` gained a `+10` baseline (cold-start acceptance ~47% → ~60-65%). Together these make the expected value of a social attempt positive even at coin-flip acceptance (≈ +1.5 per accepted chat vs ≈ −1.4 per rejection), so relationships drift upward with contact and warm pairs accelerate. With faithful (sub-stepped) headless movement the dominant limiter on relationships turned out to be **opportunity**, not payoff: household Sims are at work 08:00–17:00 and then disperse across scattered furniture, so they rarely co-located while both free, and their social need was anyway well supplied by visitors (~86/100). Household-to-household contact was ~1 interaction/run, so romance never started.

**Household bonding drive** (`SimBrain`): a timer-gated step (between critical-need preemption and the utility planner) periodically sends a Sim to bond with a present housemate — `_findCompanion()` picks the most *compatible* present, non-visitor household member, and `SocialAction` walks to them. It is driven by `BOND_COOLDOWN_MIN`/`_JITTER` (≈1–2 game-hours), not by the satiated social need, because measurement showed the need rarely drops. This produced the co-location romance needs: in 20×5000-tick seeds, household-to-household interactions rose from ~20 to ~1010, flirts from 0 to ~120, committed couples from 0 to ~20, and strongest relationship edges from ~5 to ~33. (Note: seeded-PRNG runs can't be compared one-to-one across code changes — any change in `Math.random()` call count reshuffles the stream — so judge by aggregate distributions across seeds.)

## Population, Visitors and Off-lot People

`PopulationSystem` separates persistent people from active rendered Sims:

```text
Population    = every person that exists
Household     = people who live in the current home
Active Sims   = people currently instantiated/rendered in game.sims
Visitors      = external people temporarily active on the lot
Off-lot       = external people that exist but are not rendered
```

A person activated as a visitor becomes a real `Sim`; when they leave, `PopulationSystem.deactivatePerson()` removes the mesh and active Sim but keeps the person record, relationships and memories keyed by the persistent id.

`Sim` now protects identity consistency: if an id is adopted after construction, the Sim brain is rebuilt so per-Sim systems such as memory, experience bias and goals bind to the correct persistent id rather than a temporary `sim_*` id.

`VisitorSystem` manages this lifecycle:

```text
off_lot → arriving → ringing_doorbell → waiting_response
→ invited_in | rejected | no_answer
→ visiting → leaving → returned_home
```

Visitor decisions consider relationship affinity, trust, affection, resentment, fear, hour, host energy, personality and visit reason. Door/entry points are semantically tied to doors, but because the current map has no real outside strip, visitors spawn and navigate via the nearest walkable porch/inside point and return home virtually after leaving.

Visits are time-gated: `VisitorSystem._visitsAllowedNow()` allows scheduling only on weekends (`weekday >= 5`, since careers work days 0–4) or on weekday evenings (`hour >= 18`), and never before 08:00 or from 22:00 on; `scheduleVisit` enforces this (an `opts.force` bypass exists for scripted visits). `_nightCurfew()` sends guests home from 23:00 and hard-removes anyone still present between 00:00 and 06:00, so the lot is empty overnight. In the same window household Sims don't start outings (`OffLotSimulationSystem._canStartOuting`) and `UtilityAIPlanner` adds a strong sleep bias (critical needs still preempt it).

The door responder is selected from available household Sims, not fixed to the initially requested host. The selected responder is logged as `respondingHostId`/`hostId` for the visit. Active visits have a hard timeout and always deactivate the external person on forced end, preventing saved `offLotState: visiting` records from staying active forever. Visitor need decay is slower than household decay while they are guests; low hunger, bladder or energy pushes them to leave instead of producing household-level crisis loops.

`OffLotSimulationSystem` updates external people periodically, changing `offLotState`, applying lightweight relationship drift and emitting `offlot:visitIntent` events that can schedule visits. Each person carries `offLotStateUntilTick` and `lastOffLotTransitionTick`; state transitions are blocked until the minimum duration for the current state expires, reducing home/work/socializing churn.

Default external people can define `relationshipSeeds` in `src/config/defaultPopulation.js`. `PopulationSystem.applyRelationshipSeeds()` applies these only to neutral relations, so new games and old neutral saves receive an initial outside network without compounding values on every load.

## Family lifecycle, household outings, health and crafting

**Reproduction & children.** `PopulationSystem.update(dt)` (driven from `Game._update`) periodically scans committed household couples and calls `createChild(aId, bId)` when `canHaveChild` holds: same `householdId`, mutual `partnerId`, romance ≥ 35, opposite sex (`_sexOf`) and not blood-related (`isFamily`). A birth is data-only — the child record carries `embodied:false` and `ageSeconds`; **no Sim is spawned**. `_growChildren` accumulates `ageSeconds` and `_embodyChild` spawns the Sim (via `Game._spawnSim` + `adoptHouseholdSim`) once it reaches `CHILD_GROW_SECONDS`, registering it with `AgeSystem.registerAt(sim, 13)` so it appears as a teen and keeps aging. `embodied`/`ageSeconds` are persisted through `_person`. Guards: `MAX_HOUSEHOLD` cap and a per-couple `BIRTH_COOLDOWN_SECONDS`. `CHILD_GROW_SECONDS` is deliberately decoupled from `AgeSystem`'s 86400 s/day scale (a `ponytail:` tuning knob). `_compatibleAgesForChild` allows `youngAdult` and `adult` stages: it normalises the stage to letters-only before matching, because the `AgeSystem` stage **id** is camelCase `youngAdult` while the check previously compared against `'young adult'` (with a space) — a mismatch that silently made births impossible for the default population (everyone starts as `youngAdult`). Headless confirms births now occur (~46 across 18/20 seeds once the bonding drive supplies couples).

**Household outings.** `OffLotSimulationSystem` also iterates household Sims. A Sim can autonomously start an outing (`meal_out`, `trip`, `visit_friend`, `other`) unless a need is critical; it sets `sim._outing`, `sim._outingReason`/`_offLotReason` and `_outingUntilTick`, and emits a story entry naming the reason. `Game._update` treats `sim._atWork || sim._outing` as off-lot (hidden via `_sendToWork`, needs frozen, not selectable). On return the Sim recovers needs by outing type. Work departures also set `sim._offLotReason='work'` and log a reason (`CareerSystem._startShift`). While off-lot a Sim may have an accident → `HealthSystem.reportIncident`. Filters that skip hidden Sims (raycast, social witnesses, visitor door responder, family scoring, autonomous placement) all exclude `_outing` as well as `_atWork`.

**Health.** `HealthSystem` (constructed in `Game`, ticked in `_update`) moves a person through `healthy → ill → recovering → healthy` with chance driven by hygiene/energy/hunger/weather, and exposes `reportIncident(personId, severity, cause, details)` used by off-lot accidents.

**Autonomous crafting.** `AutonomousShoppingSystem` subscribes to `sim:objectUsed`; when a household Sim finishes at the `workbench` with handiness ≥ 2 (was ≥ 3; lowered because 8 workbench uses are reliably reachable in a 3.5-day run), `_maybeCraft` builds a custom object via `Game.createCustomObject` (→ `ObjectRegistry.registerCustom`) whose `needTarget`/`restoreRate`/utility scale with handiness, places it with the same placement validation as purchases, and is gated by a craft cooldown. The `_needsAdditionalInstance` capacity check is skipped for crafted items — they cost nothing, so the "do we need another?" gate was over-conservative and blocked crafting entirely when the house already had equivalents. Custom objects persist via `serialiseCustom`/`restoreCustom`.

**Crafted-object COUNT cap (the definitive clutter fix).** Each handcrafted object turns its tile into `TILE.FURNITURE`, so an ungated handy Sim crafts one per cooldown forever, packs the house core (placement anchors to existing furniture), and strangles paths to fridge/shower → chronic starvation + hygiene 0 (2026-06-24 logs, `custom_object_147`). **Earlier free-space heuristics all failed:** a *global* `freeFloorCount` stays high because the lot's edges stay empty while the core packs solid, and land-buying-to-expand can't fire when the spiral has bankrupted the household (log: funds 1335→185) — and new land only appends tiles at the edge, never reopening the original house. The robust fix is a hard **count** cap, immune to placement and to funds: `craftCapFor(world) = max(3, floor(width·height / 64))` ≈ 1 object per 64 tiles (4 on a 16×16 starter lot). `_maybeCraft` stops once `custom_object_*` count ≥ cap; the cap **scales with the lot**, so building rooms genuinely raises the allowance. **Crafting costs materials** (`craftCost(handiness) = 40 + 10·handiness`, charged via `budgetSystem.debit(_, 'craft')` only on successful placement); it's skipped if funds would drop below `HOUSEHOLD_RESERVE`. `tests/CraftCap.test.js` covers the scaling, both gate directions, and the cost/affordability path.

**Count-based decluttering** (heals existing saves, money-independent). `AutonomousConstructionSystem._consider()` (on `clock:dayChanged`) calls `_declutterCrafted(craftCapFor(world))`: it scraps the oldest `custom_object_*` furniture (skipping in-use/reserved) via `world.removeFurniture` until the count is back within the cap. Free of charge, so it works for a bankrupt household and clears an already-cluttered save on the next in-game day. (The old `expandLand`/`freeFloorCount` open-land path was removed — it relied on the broken global metric and never reopened the core; rooms are still bought for genuine bed/bathroom needs via `build()`.) `tests/Construction.test.js` covers broke→scrap-to-cap and within-cap→untouched.

**Chronic-contention buying.** `AutonomousShoppingSystem`'s `_needsAdditionalInstance` only sees an *instantaneous* snapshot ("is an equivalent object free right now?"), which misses bursty contention — a single toilet/bed serving the household looks free at most random check instants yet drives most need crises. The system subscribes to `need:crisis` and accumulates a decaying per-need pressure (`CRISIS_DECAY`, `CRISIS_THRESHOLD`). A chronic crisis may bypass the instantaneous free-object snapshot and add a strong score bonus, but it can no longer bypass the hard exact-ID and primary-function capacity caps. Successful purchases consume the pressure for the needs they serve, and the 420-second same-ID cooldown is a gate rather than a score penalty. Functional equivalence uses the primary `needTarget` or matching affordance verb, not incidental secondary utility such as `autonomy`. Placement additionally enforces a local 5×5 density budget and preserves a reachable interaction tile for existing and new furniture. Crisis pressure remains serialised so interrupted sessions preserve genuine unmet demand without reopening an unlimited purchase loop. Need-crisis preemption was also tuned in `UtilityAIPlanner._criticalNeedAdjustment`: thresholds raised from 14-18 to 20-26 so Sims leave to eat/pee/sleep before a need craters (not after).

## Persistence

`SaveLoad` delegates storage to a `PersistenceAdapter`. The app default is `src/persistence/SqlJsAdapter.js` — real SQLite compiled to WebAssembly (sql.js). Under `npm run app`, `scripts/launch.mjs` also starts a local filesystem persistence endpoint that writes `.data/sims-clone.sqlite` automatically. When that endpoint is unavailable, the adapter can persist to browser-private OPFS or a user-selected `.sqlite`/`.db` file via Chrome File System Access API. If sql.js fails entirely it falls back to `src/persistence/LocalStorageAdapter.js`, the only backend that touches `localStorage`.

`Game.serialise()` persists:

- clock/day-night state;
- household Sims and their brain state;
- furniture;
- global memories;
- legacy social state;
- relationship graph;
- SocialDynamics dimensions and cooldowns;
- population;
- visitor history/state;
- off-lot simulation state;
- romance;
- experiment log;
- age/career/weather/skills;
- budget and walls.

`ExperimentLogger` keeps the in-memory log and also performs a best-effort append to the active persistence adapter when available. `SqlJsAdapter` stores normalized event columns plus the full JSON payload; `LocalStorageAdapter` keeps compatible JSON arrays. Every few simulated minutes, `ExperimentLogger` persists directional relationship snapshots so long runs can be queried without reconstructing every relationship from events.

**Persistence cost controls.** High-churn AI/debug events (`sim:action`, `relationship:graphChanged`, `wellbeing:evaluated`) are kept only in the in-memory dashboard buffer and **not** written to SQLite (`SKIP_PERSIST` in `ExperimentLogger`) — in real saves they were ~87% of rows and ~80% of event-log bytes. `SqlJsAdapter` bounds storage and flush cost three ways: (1) each flush serializes the whole DB, so the hot event/snapshot log flushes on a long throttle (`FLUSH_MS`, 30 s) while slot saves still flush immediately; (2) `event_log` and `relationship_snapshots` are capped (`EVENT_LOG_CAP`/`REL_SNAPSHOT_CAP`) by id-based pruning every `PRUNE_EVERY` appends, so the file plateaus instead of growing without limit; (3) `_initSchema` prunes and `VACUUM`s once on connect to reclaim space from earlier bloat. (Measured: an existing 42.5 MB / 68k-event DB drops to 18.7 MB / 20k events on first connect.)

Legacy social payloads are normalized as `social:legacy`; payload fields named `type` can no longer overwrite the logger's canonical event type. This keeps SQLite `event_type` stable for dashboards and post-run analysis.

## Experiment Logger and Dashboard

`ExperimentLogger` records normalized rows for:

- `social:interaction`;
- `visitor:*` lifecycle events;
- `offlot:*` events;
- mood, emotion, life, God, relationship, need and action events.

Useful helpers:

```js
window._game.experimentLogger.summaryBySim()
window._game.experimentLogger.summaryByPair()
window._game.experimentLogger.relationshipTimeline([a, b])
window._game.experimentLogger.summaryByVisitor()
window._game.experimentLogger.summaryByVisitReason()
window._game.experimentLogger.externalSocialityMetrics()
window._game.experimentLogger.simulationHealthMetrics()
await window._game.experimentLogger.queryPersistedEvents({ type: 'social:interaction' })
await window._game.experimentLogger.persistedRunComparison()
await window._game.experimentLogger.persistedRelationshipSnapshots()
window._game.experimentLogger.downloadCSV()
window._game.experimentLogger.downloadJSON()
```

The 🧪 Lab button opens `dashboard.html`, which displays overview metrics, Sims, Visitors, Relationships, Events and an **AI Debug** tab. The AI tab shows the selected Sim's top-5 positive/negative `ExperientialBias` entries, active goals with progress bars, top-5 memories by salience (from `MemorySystem.topN(5)`), last `UtilityAIPlanner` decision and current emotion tier. Relationship views include household and off-lot people when they exist in `PopulationSystem`.

**GameContext.** `src/core/GameContext.js` is a singleton that provides typed accessors (`sims()`, `simById()`, `.hour`, `.day`, `.socialDynamics`, `.relationshipGraph`, `.population`, `.memorySystem`). `Game.js` calls `GameContext.set(this)` immediately after `window._game = this`; `HeadlessRuntime.js` calls it after `ensureHeadlessGlobals` and resets it in `dispose()`. All AI modules (`SocialAction`, `SocialLearning`, `SimBrain`, `GoalSystem`, `UtilityAIPlanner`) use `GameContext.game` instead of `window._game`.

**ContextualNoise.** Constructor now takes 5 params: `simSeed, getClock, getMood, getEmotion, neurotic`. `getEmotion` (a lambda returning the dominant emotion type from `EmotionEngine.emotion`) drives `EMOTION_NOISE_MOD`: `joy/love` amplify social affordances, `fear/anger/sadness` dampen them. `neurotic > 0.4` selects `HOUR_SOCIAL_CURVE_NEUROTIC` (peak at 20:00–21:00 vs. 19:00–20:00, lower morning energy) instead of the default circadian curve.

**ExperientialBias.setRaw(key, delta).** Public method that clamps to `[BIAS_MIN, BIAS_MAX]` — `SocialLearning` uses it instead of accessing `_table` directly.

**AI execution integrity (2026-07-26).** `Action` carries an explicit `outcome {status, reason}`; `ActionQueue` emits outcomes, failures and reasoned cancellations. Failed prerequisite movement cancels dependent actions instead of executing remotely. Object and social planning select reachable adjacent tiles through the wall graph. A critical busy object produces `WaitForResourceAction`, backed by the world's priority/FIFO queue, rather than an empty-plan loop. Social interaction locks both participants, revalidates adjacency and releases both locks on every exit. `CookMealAction` requires a reachable fridge; optional stations contribute only when reached and group servings require nearby household members. `sim:objectUsed` is the canonical outcome feeding memory, emotions, observational learning and `ExperientialBias`; learning keys match the planner and expected gains are bounded by what the current need could actually receive. Contextual noise is stable within a 15-minute context bucket and independent of candidate enumeration order. Skill goals carry a specific skill, career goals favor the largest required-skill gap, and `skill:levelUp` includes canonical `simId`. `tests/AIIntegrity.test.js` and `tests/AICoordination.test.js` guard these contracts.

**LifeCyclePanel goal bars.** Active goals section added between skills and career picker. Reads `sim.brain.goalSystem.activeGoals()`, renders progress bars (gold fill, 0–100%), refreshes on `goal:completed` event.

## How to run a social experiment manually

Open the browser console; the game is exposed as `window._game`:

```js
const g = window._game;

// Inspect directional relationship state
g.socialDynamics.explainRelation(g.sims[0].id, g.sims[1].id);
g.socialDynamics.get(g.sims[0].id, g.sims[1].id);

// Inspect population and visitors
g.population.allPeople();
g.population.householdMembers();
g.population.offLotPeople();
g.population.activeVisitors();
g.visitorSystem.activeVisits();
g.visitorSystem.history();

// Schedule a visit from the first off-lot person
const visitor = g.population.offLotPeople()[0];
g.visitorSystem.scheduleVisit(visitor.id, g.sims[0].id, 'spontaneous_neighbor');

// Aggregate and export
g.experimentLogger.externalSocialityMetrics();
g.experimentLogger.downloadCSV();
g.experimentLogger.downloadJSON();
```

Tip: save to a manual slot, run an intervention, then load to compare. `socialDynamics`, population, visitor history, brain memory and goals are preserved.

## Headless Batch Runs

`npm run headless` runs the pure JS model in `src/headless/HeadlessRuntime.js`
(the CLI entry point in `scripts/headless.mjs`).
It does not instantiate `Game`, Three.js, DOM UI or pathfinding meshes. It uses
the same extracted population and interaction configuration, emits social and
visitor experiment rows, stores periodic relationship snapshots, and writes a
SQLite file through `sql.js`.

```bash
npm run headless -- --runs=5 --ticks=5000 --seed=42 --out=headless-runs
```

Outputs:

- `headless-runs/sims-headless.sqlite`;
- `headless-runs/latest-summary.json`.

**Faithful movement (sub-stepping).** `run()` counts game-minutes (`ticks`), but advances each one through `SUBSTEPS` (=20) browser-sized frames of `SUBSTEP_DT` (=0.05s), mirroring `GameLoop`'s 20 Hz fixed timestep. Previously the loop took one `dt=1` step per game-minute, which teleported Sims ~3.5 cells/step and made co-location (hence social interaction counts) an artifact; sub-stepping makes movement, path-block timers and the brain's decision cadence behave exactly as in the browser, so social/idle/deadlock metrics are now trustworthy. Linear per-`dt` integrations (need decay, relationship drift, cooldowns) are unaffected since `20 × 0.05 == 1.0`. Cost: ~1.8 s per 1000 game-minutes per run.

Sub-stepping surfaced (and fixed) a latent bug that affects the browser too: `UseObjectAction` required *orthogonal* adjacency (Manhattan ≤ 1), but `WalkToAction` falls back to the nearest free cell when its target side is taken — often a *diagonal* neighbour. The use was then rejected, the Sim re-planned the same object, and span in a walk→fail→replan loop (slow at `dt=1`, a fast infinite spin under fine timesteps — and a real glitch in the browser). The adjacency test is now Chebyshev (any of the 8 surrounding cells).

**Run isolation caveat.** `HeadlessRuntime` builds fresh per-run instances of most systems, but a few module singletons (`budgetSystem`, `skillSystem`, `socialManager`, `memorySystem`) persist across the run loop even though `bus.clear()` is called between runs. `budgetSystem.reset()` is now called per run in the constructor — without it, autonomous purchases drained the shared balance after ~4 runs and the rest of the batch could buy nothing, masking the auto-shopping behaviour. The remaining singletons still carry state across runs (skills/scalar-score/memories accumulate); treat cross-run skill/affinity aggregates with that in mind.

## Game Config — parametri centralizzati

Tutti i parametri numerici tunable sono estratti in `config/gameConfig.json` (unica fonte di verità) e importati dai moduli via `src/config/gameConfig.js`.

**Sezioni del JSON:**

| Sezione | Modulo che la usa | Contenuto |
|---|---|---|
| `time` | `DayNightCycle.js`, `Game.js` | `dayDurationSec` (sec reali per giorno a 1× — default **86400 = tempo reale**), `speeds` (preset moltiplicatori dei bottoni velocità), `defaultSpeed` (velocità all'avvio, default 60×). Letti **live**: il pulsante velocità è un moltiplicatore letterale, 1× = tempo reale. La cadenza headless resta invariata perché `HeadlessRuntime` fissa `dayDurationSec=1440` (1 tick = 1 minuto di gioco). |
| `health` | `HealthSystem.js` | Costanti del rischio malattia (`illnessBase/Hygiene/Energy/Hunger/Nutrition/Kitchen/Weather/Cap`) e guarigione (`recoveryBase`, `recoverySeverity`). Letti live in `_illnessChance`/recovery (default = calibrazione 2026-06-25). |
| `world.meanness` | `UtilityAIPlanner.js` | Leva globale 0–1 di "cattiveria": spinge tutti i sim verso interazioni ostili. |
| `needDecay` | `SimNeeds.js` | Tasso di decadimento per ogni bisogno (hunger, energy, …). Letto **live**: la base per-bisogno e `decayScale` sono lette a ogni tick (il fattore-personalità è in cache), così l'Admin li ritocca con effetto immediato. |
| `decayScale` | `SimNeeds.js` | Fattore di scala globale del decadimento (letto live). |
| `ai.goalBonus` | `GoalSystem.js` | Moltiplicatore del match-score goal sull'utility score |
| `ai.topK` | `UtilityAIPlanner.js` | Candidati top-K per la selezione softmax |
| `ai.noiseAmplitude` | `UtilityAIPlanner.js` | Ampiezza del rumore contestuale (ContextualNoise) |
| `ai.avoidMatchScore` | `GoalSystem.js` | Penalty per interazioni positive con Sim da evitare |
| `ai.avoidVerbBonus` | `GoalSystem.js` | Bonus per il verbo `avoid` quando goal è `avoid_sim` |
| `socialAcceptance` | `SocialAction.js` | 12 pesi della formula `_baseAcceptance()` |
| `socialUtility` | `UtilityAIPlanner.js` | Utility need per ogni verbo sociale (15 verbi) |
| `emotionTierDelta` | `EmotionEngine.js` | Delta tier per ogni tipo di emozione |
| `drift` | `interactions.js` | Drift passivo per ogni dimensione relazione |
| `objects[id].utility` | `objectCatalog.js` | Utility need per affordance principale di ogni oggetto |
| `objects[id].price` | `objectCatalog.js` | Prezzo di acquisto (usato da `OBJECT_COSTS`) |

**Compatibilità Node/Vite:** il loader usa `import … with { type: 'json' }` (supportato da Node ≥ 22 e da Vite 5 via esbuild).

**God/Admin page (`ControlPage`, toolbar `btn-god` "⚡ God/Admin", like Life/Lab):** opens a separate window (opener-side, modelled on `LifePage`, so controls mutate the live `cfg`/game directly = **immediate effect**). Two parts: **Parametri** (time, need decay, health/illness, world meanness — each row label + spiegazione + input; edits apply live and debounce-`POST /admin/save` to persist) and **Macro** (per-sim Make Evil/Good via `GodMode.setTrait`, life events, give §; world levers: tutti cattivi/buoni, fondi famiglia). Popup-blocked → fallback all'inline `GodPanel`. The old standalone `admin.html` + `/admin/save` endpoint remain for persistence.

**Per-game logs on disk:** `SessionLogger` keeps its localStorage buffer **and** flushes the full session to `POST http://127.0.0.1:1421/log` each snapshot; the launcher (`scripts/launch.mjs`) writes `logs/sims-log-<sessionStart>.json` under the app root and rewrites it live, so each game is analysable on the fly. Silent no-op under plain `npm run dev` (no persistence server).

## Missing Work

| Item | Status | Note |
|---|---|---|
| True neighborhood map | ❌ Fuori scope | Richiederebbe seconda TileMap + renderer separato |
| True headless senza Three.js | ❌ Fuori scope | Sims usano THREE.Object3D per posizione/movimento |
| Richer off-lot causality / scheduled invitations | ✅ Implementato | `scheduleInvitation(toId, fromId, targetTick, reason)` in VisitorSystem; pulsante "Domani" in PhonePanel; visite pre-accettate bypassano il citofono |
| Reputation e gossip propagation | ✅ Implementato | `getReputation(simId)` in SocialDynamicsSystem; gossip discovery 30% in DramaEngine |
| Unified skill model | ✅ Implementato | CareerSystem delega a SkillSystem; duplicazione eliminata |
| Schedule → SimBrain integration | ✅ Implementato | `suggestFurniture()` e `suggestSocial()` in SimBrain; bonus in UtilityAIPlanner |
| Memory inspection UI | ✅ Implementato | `MemoryInspectorPanel` — tasto `M` apre pannello memorie del Sim selezionato |
| Family simulation | ✅ Implementato | AgeSystem emette `lifecycle:stageChanged`; blood relation bonus (+4) per comfort/hug/chat; morte elders per vecchiaia dopo 3 giorni critici → `sim:death` gestito in Game.js |
| Deterministic seeded experiments | ✅ Implementato | `src/core/Rng.js` monkey-patcha `Math.random` da `?seed=` URL; headless usa già Mulberry32 |
| Automated tests | ✅ Implementato | Vitest, 47 test in 6 suite (`npm test`) — include WallManager/Pathfinder |
| Session diagnostics | ✅ Implementato | `SessionLogger` — localStorage rolling buffer (max 3000 eventi), snapshot bisogni ogni 60 tick, export JSON; nuovi eventi: `food:eatAborted` (motivo + hunger + budget), `health:starvationProgressed` (ciclo + contatore + budget) |

## Evolution Roadmap — WP Status

| WP | Milestones | Status | Note |
|---|---|---|---|
| WP1 — Spatial Reliability & Layout Intelligence | M2 (walls/doors), M3 (camera), M4 (obj tags), M5 (LayoutPlanner) | ✅ Completato | Wall/door tests, zoom+rotation camera, function tags catalog, LayoutPlanner score+suggest |

### WP1 — Dettaglio implementato

**Milestone 2 — Walls/doors/rooms:**
- `tests/WallManager.test.js` (7 test: placeWall, placeDoor, removeEdge, edgeKey canonicità, serialise/restore, Pathfinder con mure/porte)
- Confermato: Sims non attraversano muri (Pathfinder usa `wallManager.isPassable()`), attraversano porte, RoomDetector BFS rispetta i muri

**Milestone 3 — Camera zoom + rotazione:**
- `IsometricCamera.js`: aggiunto `_zoom` (default 12, range 5–30) e `_angle` (rotazione snapped 90°)
- API pubblica: `zoomIn()`, `zoomOut()`, `onWheel(delta)`, `rotateLeft()`, `rotateRight()`
- `Game.js`: `wheel` listener su canvas (zoom con scroll), `keydown` Q/E per rotazione

**Milestone 4 — Object function tags:**
- Tutti gli oggetti in `objectCatalog.js` hanno `category`, `functionTags: []`, `roomTags: []`
- `adjacencyPrefs` aggiunti a desk, bookshelf, tv, dining_table per layout reasoning

**Milestone 5 — LayoutPlanner (score + esecuzione autonoma):**
- `src/world/LayoutPlanner.js` — esposto via `window._game.layoutPlanner`
- `score()` → `{ total, zones, issues }` — valuta coesione per zone bedroom/bathroom/kitchen/dining/living/study
- `suggestMoves()` → `[{ objectId, label, from, to, reason, gain }]` — lista ordinata per guadagno stimato
- `autoRearrange()` — esegue la miglior mossa valida: verifica `inUse`, check connettività BFS, emette `household:furnitureMoved` + `story:entry`
- `update(dt)` — chiamato ogni frame; scatta ogni ~1 ora di gioco (3600 game-seconds)
- `World.moveFurniture(fromGx, fromGz, toGx, toGz)` — primitiva di spostamento: aggiorna tilemap + mesh position
- `Furniture.js` — aggiunto `label`, `functionTags`, `category`, `roomTags` (letti da `ObjectRegistry` def al costruttore)
