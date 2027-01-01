import * as THREE              from 'three';
import { World }               from '../world/World.js';
import { Sim }                 from '../entities/Sim.js';
import { UIManager }           from '../ui/UIManager.js';
import { CameraControls }      from '../world/CameraControls.js';
import { IsometricCamera }     from '../world/IsometricCamera.js';
import { BuildMode }           from '../world/BuildMode.js';
import { BuildModeWalls }      from '../world/BuildModeWalls.js';
import { WallManager }         from '../world/WallManager.js';
import { RoomDetector }        from '../world/RoomDetector.js';
import { budgetSystem }        from '../systems/BudgetSystem.js';
import { RoomOverlay }         from '../ui/RoomOverlay.js';
import { DayNightCycle }       from '../world/DayNightCycle.js';
import { Exterior }            from '../world/Exterior.js';
import { InteriorLighting }   from '../world/InteriorLighting.js';
import { HouseShell }          from '../world/HouseShell.js';
import { Glow }                from '../world/Glow.js';
import { LightField }          from '../world/LightField.js';
import { SettingsPanel }       from '../ui/SettingsPanel.js';
import { money }               from '../ui/text.js';
import { bootSplash } from '../ui/BootSplash.js';
import { chooseQuality, createFrameGovernor, lowerCeiling, pixelRatioFor, tooSlow } from '../world/Quality.js';
import { configureMaterials, buildEnvironment, VIEW } from '../world/materials.js';
import { configureTextures, setBlobStrength } from '../world/procTextures.js';
import { GameLoop }            from './GameLoop.js';
import { bus }                 from './EventBus.js';
import { memorySystem }        from '../systems/MemorySystem.js';
import { NarrativePlanner }    from '../systems/NarrativePlanner.js';
import { SaveLoad }            from '../systems/SaveLoad.js';
import { SaveSlotPanel }       from '../ui/SaveSlotPanel.js';
import { SimCreator }          from '../ui/SimCreator.js';
import { socialManager }       from '../systems/SocialManager.js';
import { ContextMenu }         from '../ui/ContextMenu.js';
import { GodPanel }            from '../ui/GodPanel.js';
import { GraphPanel }          from '../ui/GraphPanel.js';
import { WalkToAction }        from '../ai/Action.js';
import { GodMode }             from '../systems/GodMode.js';
import { RelationshipGraph }   from '../systems/RelationshipGraph.js';
import { SocialDynamicsSystem } from '../systems/SocialDynamicsSystem.js';
import { PopulationSystem }     from '../systems/PopulationSystem.js';
import { VisitorSystem }        from '../systems/VisitorSystem.js';
import { OffLotSimulationSystem } from '../systems/OffLotSimulationSystem.js';
import { AutonomousShoppingSystem } from '../systems/AutonomousShoppingSystem.js';
import { RomanceSystem }       from '../systems/RomanceSystem.js';
import { ExperimentLogger }    from '../systems/ExperimentLogger.js';
import { LifeCyclePanel }      from '../ui/LifeCyclePanel.js';
import { MemoryInspectorPanel } from '../ui/MemoryInspectorPanel.js';
import { LifecycleNotifier }   from '../ui/LifecycleNotifier.js';
import { AgeSystem }           from '../systems/AgeSystem.js';
import { CareerSystem }        from '../systems/CareerSystem.js';
import { ScheduleSystem }      from '../systems/ScheduleSystem.js';
import { PartySystem }         from '../systems/PartySystem.js';
import { HealthSystem }        from '../systems/HealthSystem.js';
import { DoctorService }       from '../systems/DoctorService.js';
// Sprint 4
import { skillSystem }         from '../systems/SkillSystem.js';
import { weatherSystem }       from '../systems/WeatherSystem.js';
import { moodEngine }          from '../systems/MoodEngine.js';
import { EmoteRenderer }       from '../systems/EmoteRenderer.js';
import { SkillPanel }          from '../ui/SkillPanel.js';
import { PhonePanel }          from '../ui/PhonePanel.js';
import { SIM_DEFS, TRAIT_AXIS, STARTER_CAREERS } from '../config/defaultPopulation.js';
import { DEFAULT_HOUSE_ROOMS, DEFAULT_HOUSE_WALLS } from '../config/defaultScenario.js';
import cfg                      from '../config/gameConfig.js';
import { ObjectRegistry }      from '../systems/ObjectRegistry.js';
import { GameContext }         from './GameContext.js';
import { initRng }            from './Rng.js';
import { HouseholdGoalSystem } from '../systems/HouseholdGoalSystem.js';
import { AutonomousConstructionSystem } from '../systems/AutonomousConstructionSystem.js';
import { HouseholdPlanner }   from '../systems/HouseholdPlanner.js';
import { LayoutPlanner }      from '../world/LayoutPlanner.js';
import { SessionLogger }      from '../systems/SessionLogger.js';
import { advanceSimulationTime } from './SimulationTime.js';
import { SimulationScheduler } from './SimulationScheduler.js';

function creatorDefToSimDef(def) {
  const traits = {};
  for (const t of def.traits ?? []) Object.assign(traits, TRAIT_AXIS[t] ?? {});
  const palette = [0x3f8fc4, 0xc75b7a, 0x4f9d75, 0x8b6cc1, 0xd1873c, 0x5876a8];
  const hash = [...String(def.name || 'Resident')].reduce((n, c) => ((n * 31) + c.charCodeAt(0)) >>> 0, 0);
  const color = palette[hash % palette.length];
  return {
    name: def.name || 'Resident', color, traits, gender: def.gender ?? null,
    appearance: {
      skinTone: def.skintone ? parseInt(def.skintone.slice(1), 16) : 0xf1c27d,
      hairColor: def.hairColor ? parseInt(def.hairColor.slice(1), 16) : 0x3a2418,
      lifeStage: def.age ?? 'youngAdult',
    },
  };
}

/** The shadow map is redrawn when the sun has moved this far (cosine of 0.35°). */
const SUN_STEP_COS = Math.cos(0.35 * Math.PI / 180);

export class Game {
  constructor(container, opts = {}) {
    this._container  = container;
    this._persistenceAdapter = opts.persistenceAdapter ?? null;
    this.sims        = [];
    this.selectedSim = null;
    this.clock       = { hour: 8, speed: cfg.time?.defaultSpeed ?? 1, paused: false, day: 0, weekday: 0 };
    this.tick        = 0;   // monotonic update counter (used by MemorySystem salience)
    this.simulationTimeSeconds = 0;
    this._unsubscribers = [];
    this.ready       = this._boot();
  }

  _listen(type, handler) {
    const off = bus.on(type, handler);
    this._unsubscribers.push(off);
    return off;
  }

  _makeSaveLoad() {
    return this._persistenceAdapter
      ? new SaveLoad(this, this._persistenceAdapter)
      : new SaveLoad(this);
  }

  createCustomObject(def) {
    return this.objectRegistry?.registerCustom?.(def);
  }

  /**
   * Boot flow:
   *  - pending load (set by SaveLoad.load before a reload) → rebuild from that save
   *  - else, if any save slot exists → start menu (Load / New Game)
   *  - else → SimCreator (or default household if no UI anchor)
   */
  async _boot() {
    const sl       = this._makeSaveLoad();   // read-only use here (slotList/readSlot)
    const anchorEl = document.getElementById('sim-creator');

    try {
      const pending = sessionStorage.getItem('mulis_pending_load');
      if (pending !== null) {
        sessionStorage.removeItem('mulis_pending_load');
        const data = await sl.readSlot(+pending);
        if (data) { this._startFromSave(data); return; }
      }

      if (!anchorEl) {
        this._init(SIM_DEFS);
        this._startAutoSave();
        return;
      }

      const saves = (await sl.slotList()).filter(s => !s.empty);
      if (saves.length === 0) { await this._showCreator(); return; }
      await this._showStartMenu(saves, sl);
    } catch (err) {
      console.error('[Game] boot persistence failed; starting new game flow', err);
      if (!anchorEl) {
        this._init(SIM_DEFS);
        this._startAutoSave();
      }
      else this._showCreator();
    }
  }

  async _showCreator() {
    if (!await this._firstScreenReady()) return;
    const creator = new SimCreator();
    creator.show();
    this._listen('simcreator:done', ({ householdName, simDefs, relationships, budget }) => {
      this.householdName = householdName;
      const defs = (simDefs ?? []).map(creatorDefToSimDef);
      this._init(defs.length ? defs : SIM_DEFS);
      this._applyCreatorSetup(simDefs ?? [], relationships ?? [], budget);
      this._startAutoSave();
    });
  }

  /**
   * Apply the household-creator choices that the constructor systems don't take
   * directly: per-Sim age/education/job, the starting budget, and the chosen
   * relationships (authoritative — clears any auto-seeded links among founders).
   * Runs right after _init, so all systems and the founder Sims (in def order)
   * already exist.
   */
  _applyCreatorSetup(simDefs, relationships, budget) {
    const STAGE_DAYS = { teen: 13, youngAdult: 18, adult: 30, elder: 60 };
    if (budget != null) this.budgetSystem?.setFunds?.(budget);

    simDefs.forEach((def, i) => {
      const sim = this.sims[i];
      if (!sim) return;
      if (def.age) this.ageSystem?.registerAt?.(sim, STAGE_DAYS[def.age] ?? 18);
      // Set the chosen job, but minors can't work — clear any starter career
      // assigned during _init (before ages were applied). assign() self-gates too.
      if (def.age === 'teen') this.careerSystem?.quit?.(sim.id);
      else if (def.career) this.careerSystem?.assign?.(sim.id, def.career);
      const person = this.population?.getPerson?.(sim.id);
      if (person && def.education != null) person.education = def.education;
    });

    if (relationships.length) {
      // Founders are authored explicitly: drop any auto-seeded links first.
      for (const sim of this.sims) {
        const p = this.population?.getPerson?.(sim.id);
        if (p) { p.partnerId = null; p.parentIds = []; p.childIds = []; }
      }
      for (const rel of relationships) {
        const a = this.sims[rel.a], b = this.sims[rel.b];
        if (!a || !b) continue;
        if (rel.type === 'partner') {
          this.population?.setPartner?.(a.id, b.id);
          this.relationshipGraph?.adjust?.(a.id, b.id, 'romance', 60);
          this.relationshipGraph?.adjust?.(b.id, a.id, 'romance', 60);
        } else if (rel.type === 'sibling') {
          const pa = this.population?.getPerson?.(a.id), pb = this.population?.getPerson?.(b.id);
          const fam = `born_${[a.id, b.id].sort().join('_')}`;   // shared phantom parent → isFamily()
          if (pa && !pa.parentIds.includes(fam)) pa.parentIds.push(fam);
          if (pb && !pb.parentIds.includes(fam)) pb.parentIds.push(fam);
          this.population?.logRelationship?.(a.id, 'sibling', { withId: b.id, withName: b.name });
          this.population?.logRelationship?.(b.id, 'sibling', { withId: a.id, withName: a.name });
        } else if (rel.type === 'parent_child') {
          const parent = this.population?.getPerson?.(a.id), child = this.population?.getPerson?.(b.id);
          if (parent && !parent.childIds.includes(b.id)) parent.childIds.push(b.id);
          if (child && !child.parentIds.includes(a.id)) child.parentIds.push(a.id);
          this.population?.logRelationship?.(a.id, 'child_born', { childId: b.id, childName: b.name });
        }
      }
    }
    bus.emit('sim:selected', { sim: this.selectedSim });
  }

  /** Start screen offering to load an existing save or begin a new game. */
  async _showStartMenu(saves, sl) {
    const el = document.getElementById('start-menu');
    if (!el) { this._showCreator(); return; }   // fallback if HTML anchor missing
    if (!await this._firstScreenReady()) return;
    const rows = saves.map(s => {
      const name = s.slot === 0 ? '🔄 Auto-Save' : `Slot ${s.slot}`;
      const when = s.timestamp ? new Date(s.timestamp).toLocaleString() : '';
      return `<button class="sm-load" data-slot="${s.slot}">
        <b>▶ ${name}</b> — ${s.householdName} · ${s.simCount} Resident${s.simCount !== 1 ? 's' : ''}
        <span class="sm-when">${when}</span></button>`;
    }).join('');
    el.innerHTML = `<div class="sm-modal">
      <h2>Mulis</h2>
      <p class="sm-tag">A little house life</p>
      <button id="sm-new">🆕 Nuova partita</button>
      <div class="sm-loads">${rows}</div>
    </div>`;
    el.style.display = 'flex';
    el.querySelector('#sm-new').addEventListener('click', () => {
      el.style.display = 'none';
      this._showCreator();
    });
    el.querySelectorAll('.sm-load').forEach(b => b.addEventListener('click', async () => {
      el.style.display = 'none';
      const data = await sl.readSlot(+b.dataset.slot);
      if (data) this._startFromSave(data); else this._showCreator();
    }));
  }

  /** Build the game with the saved roster, then restore all state onto it. */
  _startFromSave(saveData) {
    this.householdName = saveData.householdName;
    const state = saveData.state ?? {};
    const defs = (state.sims ?? []).map(s => ({
      id: s.id, name: s.name, color: s.color, traits: s.personality ?? {},
      gender: s.gender ?? null, appearance: s.appearance ?? {},
    }));
    this._init(defs.length ? defs : SIM_DEFS);
    this.restore(state);
    this._startAutoSave();
  }

  _startAutoSave() {
    this._saveLoad?.startAutoSave?.(5);
  }

  /**
   * Everything that is there before anybody moves in: renderer, light, garden,
   * street and the furnished house. Built once — the household creator shows it
   * as its backdrop, and the game then starts on the very same stage.
   */
  _buildStage() {
    if (this._scene) return;
    initRng();
    // ── Renderer ──────────────────────────────────────────────────────────
    // Everything the picture costs is decided first, from a measurement.
    this.quality = chooseQuality({
      width: window.innerWidth, height: window.innerHeight,
      dpr: window.devicePixelRatio, search: window.location.search,
      handheld: window.matchMedia?.('(pointer: coarse)').matches,
    });
    this._renderer = new THREE.WebGLRenderer({
      antialias: this.quality.antialias, powerPreference: 'high-performance',
    });
    this._renderer.setSize(window.innerWidth, window.innerHeight);
    // Khronos PBR Neutral over ACES: ACES desaturated the whole palette for
    // filmic highlight roll-off this scene never needs. Neutral keeps the colours
    // as picked and still clamps highlights safely.
    this._renderer.toneMapping = THREE.NeutralToneMapping;
    this._renderer.toneMappingExposure = 1.0;
    const ratio = pixelRatioFor(this.quality, window.devicePixelRatio);
    this._renderer.setPixelRatio(ratio);
    this._frameGovernor = createFrameGovernor({
      ratio, floor: this.quality.minPixelRatio ?? 1, onChange: r => this._renderer.setPixelRatio(r),
    });
    configureTextures({
      anisotropy: Math.min(this.quality.anisotropy, this._renderer.capabilities.getMaxAnisotropy()),
      smoothMips: this.quality.tier !== 'low',
    });
    configureMaterials(this.quality);
    this._renderer.shadowMap.enabled = true;
    this._renderer.shadowMap.type = this.quality.shadowFilter === 'soft' ? THREE.PCFSoftShadowMap : THREE.BasicShadowMap;
    // Redrawn on demand, when something that casts or lights has moved (_render).
    this._renderer.shadowMap.autoUpdate = false;
    this._renderer.shadowMap.needsUpdate = true;
    this._container.appendChild(this._renderer.domElement);

    // ── Scene & light ─────────────────────────────────────────────────────
    // DayNightCycle owns the whole light model; Game adds no light of its own.
    this._scene = new THREE.Scene();
    this._scene.fog = new THREE.Fog(0xffffff, 60, 120);
    this._scene.environment = buildEnvironment(this._renderer);

    // ── World ─────────────────────────────────────────────────────────────
    this.world = new World(this._scene);
    // Decorative surroundings (garden/street/cars) — browser-only view layer.
    this._exterior = new Exterior(this._scene, this.world, this.quality);
    // Working indoor lamps: glowing shades, the light field, and a pool of real
    // point lights whose size the tier fixes at boot.
    this._interiorLighting = new InteriorLighting(this._scene, this.world, {
      poolSize: cfg.render?.interiorLightPool ?? this.quality.lights,
    });
    this._lightField = new LightField(this.world);
    this._glow = new Glow(this._scene, this.quality);
    this._extClock = new THREE.Clock();

    // ── Camera ────────────────────────────────────────────────────────────
    this._camera = new IsometricCamera(window.innerWidth / window.innerHeight);
    this.camera = this._camera;
    this._camera.focusOn(8, 8);
    this.dayNight = new DayNightCycle(this._scene);
    this.dayNight.setQuality(this.quality);

    // ── Walls and rooms ───────────────────────────────────────────────────
    this.wallManager     = new WallManager(this._scene, this.world.tilemap);
    this.world.wallManager = this.wallManager;   // reachable by Sim/Action pathfinding
    this.wallManager.restore(DEFAULT_HOUSE_WALLS);
    this.roomDetector    = new RoomDetector(this.world.tilemap, this.wallManager, DEFAULT_HOUSE_ROOMS);
    this.roomDetector.analyse();
    // The building itself: reads tilemap, walls and rooms, draws all of them.
    this._shell = new HouseShell(this._scene, this.world, this.quality);
    this.wallManager.hideSlabs();
    for (const type of ['rooms:updated', 'wall:placed', 'wall:removed', 'door:placed', 'door:removed']) {
      this._listen(type, () => this._shell.invalidate());
    }
    this._controls = new CameraControls(this._renderer.domElement, this._camera);
    this._onResize = () => {
      this._renderer.setSize(window.innerWidth, window.innerHeight);
      this._camera.onResize(window.innerWidth / window.innerHeight);
    };
    window.addEventListener('resize', this._onResize);
  }

  /**
   * The street and the house behind the first screens. Runs at a calm rate — it is
   * wallpaper — and on the low tier only until the picture is complete.
   */
  /**
   * Draws the house behind the first menu, then takes the splash away.
   * @returns {Promise<boolean>} false when no menu may be shown: the page is
   *   restarting one quality tier lower, or this browser cannot draw the game
   */
  async _firstScreenReady() {
    if (this._backdrop) return true;
    await bootSplash.paint('Drawing the house…');
    try {
      if (this._startBackdrop() === 'restarting') {
        bootSplash.step('Choosing a lighter picture for this device…');
        return false;
      }
    } catch (err) {
      console.error('[Game] the house could not be drawn', err);
      bootSplash.fail('This browser could not draw the game in 3D. Check that WebGL is on, or try another browser.', err);
      return false;
    }
    bootSplash.done();
    return true;
  }

  _startBackdrop() {
    this._buildStage();
    const { source, tier } = this.quality;
    if (source === 'measured' && tier !== 'low'
      && tooSlow(this._renderer, () => this._render()) && lowerCeiling(tier)) {
      window.location.reload();          // the tier is compiled into the shaders
      return 'restarting';
    }
    document.body.classList.add('no-game');
    const every = 1000 / 24;
    let last = 0, frames = 0;
    const tick = (now) => {
      this._backdrop = requestAnimationFrame(tick);
      if (now - last < every || document.hidden) return;
      last = now;
      if (this.quality.tier === 'low' && frames > 3) return;
      frames++;
      this._camera.rotateBy(this.quality.tier === 'low' ? 0 : 0.0007);
      this._render();
    };
    this._backdropResize = () => { frames = 0; };
    window.addEventListener('resize', this._backdropResize);
    this._backdrop = requestAnimationFrame(tick);
  }

  _stopBackdrop() {
    if (!this._backdrop) return;
    cancelAnimationFrame(this._backdrop);
    window.removeEventListener('resize', this._backdropResize);
    this._backdrop = null;
    this._camera.resetView();
  }

  _init(simDefs = SIM_DEFS) {
    if (this._initialized) return;
    this._initialized = true;
    this._buildStage();
    this._stopBackdrop();
    bootSplash.done();
    document.body.classList.remove('no-game');

    // ── Sims ──────────────────────────────────────────────────────────────
    for (const def of simDefs) {
      const sim = new Sim(this._scene, this.world, bus, def.name, def.color, def.traits || {}, def.id ?? null, def.gender ?? null, def.appearance ?? {});
      const pos = this.world.randomAvailableCell(sim);
      if (pos) sim.setPosition(pos.x, pos.z);
      this.sims.push(sim);
    }
    this.selectedSim = this.sims[0];
    this.selectedSim.setSelected(true);

    // ── Systems ────────────────────────────────────────────────────────────
    this._narrative      = new NarrativePlanner(this.sims);
    this.experimentLogger = new ExperimentLogger(this);
    // Global cross-Sim episodic store (used by GoalSystem avoidance, UI, experiments).
    // Distinct from each Sim's autobiographical brain.memory (src/ai/MemorySystem.js),
    // which is persisted via Sim.serialise(). See docs/TECHNICAL.md.
    this.memorySystem    = memorySystem;
    this.objectRegistry  = ObjectRegistry;
    this.socialManager   = socialManager;   // exposed for console experiments
    this.relationshipGraph = new RelationshipGraph(this.sims);
    this.socialDynamics  = new SocialDynamicsSystem(this.sims);   // Social Core 2.0
    this._saveLoad       = this._makeSaveLoad();
    this._saveSlotPanel  = new SaveSlotPanel(this._saveLoad, this.clock);
    this.godMode         = new GodMode(this);
    // ── Build: budget, walls, rooms ───────────────────────────────────────
    this.budgetSystem    = budgetSystem;
    this.buildMode       = new BuildMode(this.world, this._scene, this._renderer, this._camera);
    this._buildWalls     = new BuildModeWalls(this.buildMode, this.wallManager, this._scene, this._renderer, this._camera, this.world);
    this._contextMenu    = new ContextMenu(this, this._renderer);
    this.ageSystem       = new AgeSystem(this.sims);
    this.careerSystem    = new CareerSystem(this.sims, this.clock, this);
    this._listen('career:atWork', ({ sim }) => this._handleSimAtWork(sim));
    this.scheduleSystem  = new ScheduleSystem(this.sims, this.clock);
    // Give each Sim a starting career so the career world is alive from launch
    // (overwritten by save data on load). Config lives in src/config.
    this.sims.forEach((s, i) => this.careerSystem.assign(s.id, STARTER_CAREERS[i % STARTER_CAREERS.length]));
    this.partySystem     = new PartySystem(this);
    this.population      = new PopulationSystem(this, this.sims);   // household + external people
    this.romanceSystem   = new RomanceSystem(this.sims, this.relationshipGraph, this.population);
    this.relationshipGraph.setPopulation?.(this.population);
    this.careerSystem._game = this;
    this.healthSystem    = new HealthSystem(this);
    this.doctor          = new DoctorService(this);
    this.visitorSystem   = new VisitorSystem(this);
    this.offLotSimulation = new OffLotSimulationSystem(this);
    this.autonomousShopping = new AutonomousShoppingSystem(this);

    for (const sim of this.sims) skillSystem.register(sim);
    this._weather       = weatherSystem;
    this._moodEngine    = moodEngine;

    // React to weather light updates
    this._listen('weather:lightUpdate', ({ state, intensity }) => this.dayNight.setWeather(state, intensity));

    // ── Expose globally for UI panels ─────────────────────────────────────
    window._game = this;
    GameContext.set(this);

    // ── UI ────────────────────────────────────────────────────────────────
    this._ui         = new UIManager(this.sims, this.selectedSim, bus);
    this._godPanel   = new GodPanel(this);
    this._graphPanel = new GraphPanel(this);
    this._phonePanel = new PhonePanel(this);

    this._lifecyclePanel    = new LifeCyclePanel(this); // fallback overlay if popups blocked
    this._lifePage          = null;
    this._controlPage       = null;
    this._memoryInspector   = new MemoryInspectorPanel();
    this.householdGoalSystem = new HouseholdGoalSystem(this);
    this.construction        = new AutonomousConstructionSystem(this);
    this.layoutPlanner       = new LayoutPlanner(this.world);
    this.householdPlanner    = new HouseholdPlanner(this);
    this.sessionLog          = new SessionLogger(this);
    this._lifecycleNotifier = new LifecycleNotifier('lifecycle-toast');
    this._skillPanel    = new SkillPanel(this);
    this._settings      = new SettingsPanel(this);
    // BuildPanel is created by UIManager — don't duplicate it here.
    this._roomOverlay   = new RoomOverlay(this.roomDetector);
    this._experimentDashboard = null;
    this._emoteRenderer = new EmoteRenderer(this._scene, this.sims);
    this._simulationScheduler = new SimulationScheduler(this);

    if (this.selectedSim?._atWork) this._handleSimAtWork(this.selectedSim);
    else if (this.selectedSim) this._selectSim(this.selectedSim);

    // ── Input ─────────────────────────────────────────────────────────────
    this._setupInput();

    // ── Game loop ─────────────────────────────────────────────────────────
    // Game loop
    this._loop = new GameLoop({
      onUpdate: dt => this._update(dt),
      onRender: () => this._render(),
    });
    this._loop.start();

    // ── Camera controls (dragging, wheel and touch live in CameraControls) ──
    document.getElementById('btn-camera-left')?.addEventListener('click', () => this._camera.rotateLeft());
    document.getElementById('btn-camera-right')?.addEventListener('click', () => this._camera.rotateRight());
    document.getElementById('btn-zoom-in')?.addEventListener('click', () => this._camera.zoomIn());
    document.getElementById('btn-zoom-out')?.addEventListener('click', () => this._camera.zoomOut());
    const wallsButton = document.getElementById('btn-walls');
    wallsButton?.addEventListener('click', () => {
      this._shell.wallsUp = !this._shell.wallsUp;
      wallsButton.textContent = this._shell.wallsUp ? 'Walls: up' : 'Walls: cut';
      wallsButton.classList.toggle('active', this._shell.wallsUp);
    });

    window.addEventListener('keydown', e => {
      if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT' || e.target.tagName === 'TEXTAREA') return;
      if (e.key === 'q' || e.key === 'Q') this._camera.rotateLeft();
      if (e.key === 'e' || e.key === 'E') this._camera.rotateRight();
    });
  }

  _update(dt) {
    if (this.clock.paused) return;
    const scaled = dt * this.clock.speed;
    advanceSimulationTime(this, scaled);

    this.dayNight.update(scaled);
    this.clock.hour = this.dayNight.time * 24;
    this.clock.weekday = Math.floor(this.dayNight.totalDays ?? 0) % 7;
    const previousDay = this.clock.day;
    this.clock.day = Math.floor(this.dayNight.totalDays ?? 0);
    if (this.clock.day > previousDay) {
      bus.emit('clock:dayChanged', { day: this.clock.day, previousDay });
    }
    this.tick += 1;

    this._simulationScheduler.update(scaled);
  }

  _render() {
    // Street life runs on real time (clamped so a backgrounded tab doesn't
    // teleport cars) — independent of sim speed and pause, it's decorative.
    const frameSeconds = this._extClock?.getDelta() ?? 0;
    const realDt = Math.min(frameSeconds, 0.1);
    this._frameGovernor?.sample(frameSeconds * 1000);
    const { dayNight } = this;
    const night = dayNight.nightFactor;

    const shellMoved = this._shell.update(realDt, this._camera.angle, this.roomDetector);
    const layout = `${this.world.furnitureVersion}|${this._shell.version}`;
    if (this._layoutKey !== layout) {
      // Walls or objects changed: lamp light and shade fall differently now.
      this._layoutKey = layout;
      this._lightField.rebuild();
      const { width, height } = this.world.tilemap;
      dayNight.setLot(width, height);
      this._camera.setLot(width, height);
      this._layoutChanged = true;
      this._glowKey = null;
    }
    this._exterior.update(realDt, this._shell.windows);
    this._exterior.setNight(night);
    this._interiorLighting.update(night, realDt, this.sims);
    this._applySun(night);
    const pixelsPerTile = this._renderer.domElement.height / (2 * this._camera._zoom);
    this._shell.updateShafts(realDt, dayNight.keyDir.y, dayNight.sunlight, dayNight._sun.color, pixelsPerTile);
    const glowKey = `${layout}|${this._exterior.lotKey}`;
    if (this._glowKey !== glowKey) {
      this._glowKey = glowKey;
      this._glow.collect([this._exterior._group, ...this.world.furniture.map(f => f.mesh)]);
    }

    // Shadows are redrawn for a reason, never on a fixed count: the sun moved, a
    // wall or an object changed, or a Sim is walking (throttled by the tier).
    this._frame = (this._frame ?? 0) + 1;
    const simsMoving = this._frame % this.quality.simShadowEvery === 0
      && this.sims.some(s => s.mesh.visible && (s.isMoving || s._poseMix < 1 || s._pose === 'run'));
    if (shellMoved || this._layoutChanged || this._sunMoved || simsMoving) {
      this._renderer.shadowMap.needsUpdate = true;
      this._layoutChanged = this._sunMoved = false;
    }
    const camera = this._camera.camera;
    const viewKey = `${this._camera.angle.toFixed(3)}|${dayNight.time.toFixed(3)}`;
    const mirror = this._shell.mirror;
    mirror?.update(this._renderer, this._scene, camera, this._shell.isUp(mirror._spot?.side ?? 6),
      shellMoved || this._viewKey !== viewKey || this.sims.some(s => s.mesh.visible));
    this._viewKey = viewKey;
    this._glow.before(camera, night);
    this._renderer.render(this._scene, camera);
    this._glow.after(this._renderer, camera, night);
  }

  /** What follows the sun indoors: window patches and the lean of contact shadows. */
  _applySun(night) {
    const { dayNight } = this;
    const sun = dayNight.sunlight;
    this._lastKeyDir ??= new THREE.Vector3();
    if (this._lastKeyDir.dot(dayNight.keyDir) < SUN_STEP_COS) {
      this._lastKeyDir.copy(dayNight.keyDir);
      this._sunMoved = true;
    }
    if (this._sunMoved || this._lastSun !== sun) {
      this._lastSun = sun;
      this._sunTint ??= new THREE.Color();
      this._shell.setSun(dayNight.keyDir, this._sunTint.copy(dayNight._sun.color).lerp(this._white ??= new THREE.Color(0xffffff), 0.45).multiplyScalar(sun * 0.38));
      this._shell.setNight(night);
      setBlobStrength(0.62 - 0.28 * sun);
      VIEW.uBlobShift.value.set(-dayNight.keyDir.x, -dayNight.keyDir.z).multiplyScalar(0.1 * sun);
      VIEW.uIndoorSun.value = night >= 1 ? 0.55 : 0.78;
    }
  }

  _setupInput() {
    const canvas    = this._renderer.domElement;
    const raycaster = new THREE.Raycaster();
    const mouse     = new THREE.Vector2();

    canvas.addEventListener('click', (e) => {
      if (e.button !== 0) return;
      if (this.buildMode?.active) { this._buildWalls.handleClick(e); return; }

      mouse.set(
        (e.clientX / window.innerWidth)  * 2 - 1,
        -(e.clientY / window.innerHeight) * 2 + 1,
      );
      raycaster.setFromCamera(mouse, this._camera.camera);
      // Sim selection (Sims away at work/outing are hidden and not selectable)
      const simMeshes = this.sims.filter(s => !s._atWork && !s._outing).map(s => s.mesh);
      const simHits   = raycaster.intersectObjects(simMeshes, true);
      if (simHits.length > 0) {
        const hit = simHits[0].object;
        const sim = this.sims.find(s => {
          for (let node = hit; node; node = node.parent) if (node === s.mesh) return true;
          return false;
        });
        if (sim) { this._selectSim(sim); return; }
      }
      // Ground click → move selected sim
      const groundHits = raycaster.intersectObjects(this.world.groundMeshes);
      if (groundHits.length > 0 && this.selectedSim) {
        // The floor is one merged plane, so the cell comes from the hit point —
        // the same rounding every other ground raycast in the codebase uses.
        const gridX = Math.round(groundHits[0].point.x);
        const gridZ = Math.round(groundHits[0].point.z);
        this.selectedSim.brain.override([new WalkToAction(this.selectedSim, this.world, gridX, gridZ)]);
      }
    });

    this._bindToolbar();
  }

  _selectSim(sim) {
    if (!sim || sim._atWork) return false;
    for (const s of this.sims) s.setSelected(false);
    sim.setSelected(true);
    this.selectedSim = sim;
    bus.emit('sim:selected', { sim });
    // LifeCyclePanel re-renders itself on sim:selected (see its constructor).
    return true;
  }

  _handleSimAtWork(sim) {
    if (!sim || this.selectedSim !== sim) return;
    const replacement = this.sims.find(candidate =>
      candidate !== sim && !candidate._isVisitor && !candidate._atWork && !candidate._outing);
    if (replacement) {
      this._selectSim(replacement);
      return;
    }
    for (const candidate of this.sims) candidate.setSelected(false);
    this.selectedSim = null;
    bus.emit('sim:selectionCleared', { reason: 'work', sim });
  }

  /** Spawn a Sim on the lot (used for visitors via PopulationSystem). */
  _spawnSim(def, gx, gz) {
    const sim = new Sim(this._scene, this.world, bus, def.name, def.color, def.traits || {}, def.id ?? null, def.gender ?? null, def.appearance ?? {});
    sim._isVisitor = !!def.visitor;
    const pos = (gx != null && gz != null) ? { x: gx, z: gz } : this.world.randomAvailableCell(sim);
    if (pos) sim.setPosition(pos.x, pos.z);
    this.sims.push(sim);
    skillSystem.register(sim);
    bus.emit('sim:spawned', { sim, visitor: sim._isVisitor });
    return sim;
  }

  /** Remove a Sim's mesh and take it out of the active roster (keeps identity). */
  _despawnSim(sim) {
    const i = this.sims.indexOf(sim);
    if (i < 0) return;
    this.sims.splice(i, 1);
    sim.brain?.destroy?.();
    this._scene.remove(sim.mesh);
    this.world.releaseCellFor(sim.id);
    if (this.selectedSim === sim) {
      const replacement = this.sims.find(candidate =>
        !candidate._isVisitor && !candidate._atWork && !candidate._outing) ?? null;
      this.selectedSim = null;
      if (replacement) this._selectSim(replacement);
      else bus.emit('sim:selectionCleared', { reason: 'despawn', sim });
    }
    bus.emit('sim:despawned', { simId: sim.id });
  }

  _handleSimDeath({ simId, simName, cause }) {
    const sim = this.sims.find(s => s.id === simId);
    if (!sim) return false;
    this.population?.markDead?.(simId, { cause });
    this.careerSystem?.remove?.(simId);
    this._despawnSim(sim);
    bus.emit('sim:died', { personId: simId, personName: simName ?? sim.name, cause });
    bus.emit('story:entry', {
      text: `${simName ?? sim.name} è morto/a di ${cause === 'old_age' ? 'vecchiaia' : cause}.`,
      cat: 'life_event',
    });
    return true;
  }

  /** Instantly hide a Sim and halt its AI (final step of leaving the lot). */
  _hideOffLot(sim) {
    sim.mesh.visible = false;
    sim._path = [];
    sim.isMoving = false;
    sim._departing = false;
    sim.brain?.override?.([]);            // drop current action
    this.world.releaseCellFor(sim.id);    // free its tile/reservation
    sim.showBubble?.('', 0);
  }

  /** Send a Sim off-lot: walk to the front door first, then vanish there
   * (instead of blinking out mid-room). Falls back to an instant hide if no
   * entry point exists or the walk gets dropped. */
  _sendToWork(sim) {
    if (sim._departing) {
      // Self-heal: if the walk-out queue was cleared by something else,
      // don't leave the Sim stranded visible-but-at-work forever.
      if (sim.brain?._queue?.isEmpty?.()) this._hideOffLot(sim);
      return;
    }
    const entry = this.world.getEntryPointByType?.('front_door');
    if (!entry) { this._hideOffLot(sim); return; }
    sim._departing = true;
    const game = this;
    sim.brain?.override?.([
      new WalkToAction(sim, this.world, entry.insideGx, entry.insideGz),
      // Tiny terminal action: hide at the door.
      { label: 'Depart', done: false,
        enter() { game._hideOffLot(sim); this.done = true; },
        update() {}, exit() {} },
    ]);
    if (!sim.brain) this._hideOffLot(sim);
  }

  /** Bring a Sim back onto the lot after work — re-entering at the front door. */
  _returnFromWork(sim) {
    const entry = this.world.getEntryPointByType?.('front_door');
    if (entry) {
      const cell = this.world.findNearestAvailableCell(entry.insideGx, entry.insideGz, sim, 4);
      if (cell) sim.setPosition(cell.x, cell.z);
    }
    sim.mesh.visible = true;
  }

  selectSimByIndex(index) {
    const sim = this.sims[index];
    return this._selectSim(sim);
  }

  togglePause() {
    this.clock.paused = !this.clock.paused;
    return this.clock.paused;
  }

  setSpeed(mult) {
    // `mult` is the literal time multiplier: 1× = real-time (cfg.time.dayDurationSec
    // = 86400 ⇒ a game-day takes 24 real hours), higher presets accelerate play.
    this.clock.speed = mult;
    this.clock.speedLabel = mult;
  }

  start() {
    if (!this._loop?._running) this._loop?.start();
  }

  dispose() {
    this._loop?.stop?.();
    this._saveLoad?.stopAutoSave?.();
    for (const system of [
      this.romanceSystem,
      this.relationshipGraph,
      this.socialDynamics,
      this.careerSystem,
      this.doctor,
      this.visitorSystem,
      this.autonomousShopping,
      this.partySystem,
      this.construction,
      this.householdPlanner,
      this.householdGoalSystem,
      this.experimentLogger,
      this.sessionLog,
      this._narrative,
      this._emoteRenderer,
      this._lifePage,
      this._controlPage,
      this._experimentDashboard,
    ]) {
      system?.dispose?.();
    }
    for (const off of this._unsubscribers) off?.();
    this._unsubscribers = [];
    if (window._game === this) window._game = null;
    if (GameContext.game === this) GameContext.reset();
  }

  _bindToolbar() {
    const q = id => document.getElementById(id);
    q('btn-pause')?.addEventListener('click', () => {
      const paused = this.togglePause();
      q('btn-pause').textContent = paused ? '▶ Resume' : '⏸ Pause';
    });
    // Speed presets from cfg.time.speeds mapped onto the three speed buttons.
    // 1× = real-time; higher presets accelerate. Labels reflect the multiplier.
    const speeds = cfg.time?.speeds ?? [1, 60, 300];
    const speedIds = ['btn-1x', 'btn-3x', 'btn-5x'];
    // Buttons and label come from the same number, at boot as after a click.
    const applyActive = (mult) => {
      speedIds.forEach((id, i) => {
        q(id)?.classList.toggle('active', (speeds[i] ?? speeds[speeds.length - 1]) === mult);
      });
      if (q('speed-label')) q('speed-label').textContent = `Speed: ${mult}×`;
    };
    speedIds.forEach((id, i) => {
      const mult = speeds[i] ?? speeds[speeds.length - 1];
      const btn = q(id);
      if (!btn) return;
      btn.textContent = `${mult}×`;
      btn.addEventListener('click', () => {
        this.setSpeed(mult);
        applyActive(mult);
      });
    });
    applyActive(this.clock.speed); // reflect the default preset
    // A loaded game brings its own speed and may be paused.
    this._syncClockControls = () => {
      applyActive(this.clock.speed);
      if (q('btn-pause')) q('btn-pause').textContent = this.clock.paused ? '▶ Resume' : '⏸ Pause';
    };
    q('btn-rel')?.addEventListener('click', () => {
      const el = q('rel-panel');
      // The panel starts hidden via CSS with an EMPTY inline style, so the
      // inline value must be treated as "hidden" too — comparing it to 'none'
      // alone made the first click a no-op (and desynced the button state).
      const opening = !!el && (el.style.display === 'none' || el.style.display === '');
      if (el) el.style.display = opening ? 'block' : 'none';
      q('btn-rel')?.classList.toggle('active', opening);
    });
    q('btn-export-log')?.addEventListener('click', () => this.sessionLog?.export());
    q('btn-save')?.addEventListener('click', () => this._saveSlotPanel?.open('save'));
    q('btn-load')?.addEventListener('click', () => this._saveSlotPanel?.open('load'));

    // "Life" opens a separate page listing every family member's info.
    // Popup blocked → fall back to the single-Sim LifeCyclePanel overlay.
    const lifeButton = q('btn-lifecycle');
    lifeButton?.addEventListener('pointerenter', () => void this._loadLifePage());
    lifeButton?.addEventListener('focus', () => void this._loadLifePage());
    lifeButton?.addEventListener('click', () => {
      const opened = this._lifePage?.open();
      if (!opened) {
        void this._loadLifePage();
        this._lifecyclePanel?.toggle();
      }
    });

    // "God" opens the unified God/Admin page; popup blocked → inline GodPanel.
    const godButton = q('btn-god');
    godButton?.addEventListener('pointerenter', () => void this._loadControlPage());
    godButton?.addEventListener('focus', () => void this._loadControlPage());
    godButton?.addEventListener('click', () => {
      const opened = this._controlPage?.open();
      if (!opened) {
        void this._loadControlPage();
        this._godPanel?.toggle();
      }
    });

    // Sprint 4 — skill panel
    const skEl = q('skill-panel');
    q('btn-skills')?.addEventListener('click', () => {
      const opening = !skEl || skEl.style.display === 'none' || skEl.style.display === '';
      if (skEl) skEl.style.display = opening ? 'block' : 'none';
      q('btn-skills')?.classList.toggle('active', opening);
    });

    // Sprint 5/6 — build tools (furniture/wall/door/eraser), rooms overlay, funds
    document.querySelectorAll('#build-tools .bt-tool').forEach(b => {
      b.addEventListener('click', () => {
        this._buildWalls.setTool(b.dataset.tool);
        document.querySelectorAll('#build-tools .bt-tool')
          .forEach(x => x.classList.toggle('active', x === b));
      });
    });
    q('bt-rooms')?.addEventListener('click', () => {
      this.roomDetector.analyse();
      this._roomOverlay.toggle();
      q('bt-rooms')?.classList.toggle('active');
    });
    const fundsEl = q('bt-funds');
    const hudFundsEl = q('hud-funds');   // always-visible ◉ readout in the HUD bar
    const renderFunds = v => {
      const text = money(v);
      if (fundsEl) fundsEl.textContent = text;
      if (hudFundsEl) hudFundsEl.textContent = text;
    };
    renderFunds(this.budgetSystem.funds);
    this._listen('budget:changed', ({ next }) => renderFunds(next));

    q('btn-expand-lot')?.addEventListener('click', () => this._showExpandMenu());

    // Party: host = selected Sim, guests = everyone else
    const partyBtn = q('btn-party');
    partyBtn?.addEventListener('click', () => {
      if (this.partySystem.active) return;   // one party at a time
      const host = this.selectedSim;
      const guests = this.sims.filter(s => s !== host);
      this.partySystem.start(host, guests);
    });
    this._listen('party:started', () => partyBtn?.classList.add('active'));
    this._listen('party:ended',   () => partyBtn?.classList.remove('active'));

    this._listen('sim:death', payload => this._handleSimDeath(payload));

    // Move-in is fully autonomous (RomanceSystem decides + does the data join);
    // we just reflect it visually (flip an on-lot visitor, or spawn a partner).
    this._listen('romance:moveInAccepted', ({ visitorId }) => this._moveInVisual(visitorId));

    // Social Core 2.0 — experiment dashboard (opens in its own window)
    q('btn-lab')?.addEventListener('click', () => this._openLab());
  }

  _showExpandMenu() {
    if (document.getElementById('expand-menu')) return;
    const el = document.createElement('div');
    el.id = 'expand-menu';
    Object.assign(el.style, {
      position: 'fixed', top: '50%', left: '50%', transform: 'translate(-50%,-50%)',
      background: 'rgba(15,20,40,0.97)', border: '1px solid #1a4a7a', borderRadius: '10px',
      zIndex: '250', padding: '20px', textAlign: 'center', color: '#ddd', fontFamily: 'monospace',
    });
    // Only right/bottom append without renumbering existing tiles (see World.expandLot).
    const dirs = [['right', '→ Est'], ['bottom', '↓ Sud']];
    el.innerHTML = `<div style="font-weight:bold;margin-bottom:14px;color:#e94560">🏗️ Espandi lotto (◉1500)</div>` +
      dirs.map(([d, label]) =>
        `<button data-dir="${d}" style="display:block;width:100%;margin:4px 0;padding:8px;background:rgba(255,255,255,0.08);border:1px solid rgba(255,255,255,0.15);color:#ddd;border-radius:6px;cursor:pointer">${label}</button>`
      ).join('') +
      `<button id="expand-cancel" style="margin-top:10px;background:none;border:none;color:#666;cursor:pointer">Annulla</button>`;
    document.body.appendChild(el);
    el.querySelectorAll('[data-dir]').forEach(btn => {
      btn.addEventListener('click', () => {
        const dir = btn.dataset.dir;
        const labels = { right: 'Est', bottom: 'Sud' };
        if (budgetSystem.funds < 1500) {
          bus.emit('story:entry', { text: 'Fondi insufficienti per espandere il lotto.', cat: 'neutral' });
          el.remove(); return;
        }
        if (this.world?.expandLot?.(dir)) {
          budgetSystem.debit(1500, 'lot_expansion');
          bus.emit('story:entry', { text: `Lotto espanso verso ${labels[dir]}! Nuove stanze disponibili.`, cat: 'family' });
        }
        el.remove();
      });
    });
    el.querySelector('#expand-cancel')?.addEventListener('click', () => el.remove());
  }

  /** Reflect a completed move-in on the lot: flip an on-lot visitor, else spawn. */
  _moveInVisual(visitorId) {
    const vSim = this.sims?.find(s => s.id === visitorId);
    if (vSim) vSim._isVisitor = false;
    else this.population.activatePerson(visitorId);
  }

  async _loadLifePage() {
    if (this._lifePage) return this._lifePage;
    const { LifePage } = await import('../ui/LifePage.js');
    return this._lifePage ??= new LifePage(this);
  }

  async _loadControlPage() {
    if (this._controlPage) return this._controlPage;
    const { ControlPage } = await import('../ui/ControlPage.js');
    return this._controlPage ??= new ControlPage(this);
  }

  /** Open the rich dashboard in a separate window; fall back to inline panel. */
  async _openLab() {
    if (this._labWin && !this._labWin.closed) { this._labWin.focus(); return; }
    // The lab page is a development tool and is not part of the published build.
    const win = import.meta.env?.PROD ? null : window.open('dashboard.html', 'sims-lab', 'width=1180,height=820');
    if (win) { this._labWin = win; return; }
    // Popup blocked, or published build → use the inline panel instead
    if (!this._experimentDashboard) {
      const { ExperimentDashboard } = await import('../ui/ExperimentDashboard.js');
      this._experimentDashboard = new ExperimentDashboard(this);
    }
    this._experimentDashboard.toggle();
  }

  serialise() {
    return {
      tick:     this.tick,
      simulationTimeSeconds: this.simulationTimeSeconds,
      clock:    this.clock,
      dayNight: {
        time:      this.dayNight?.time ?? this.clock.hour / 24,
        totalDays: this.dayNight?.totalDays ?? 0,
      },
      sims:     this.sims
        .filter(s => !s._isVisitor && (this.population?.isHouseholdMember?.(s.id) ?? true))
        .map(s => s.serialise()),
      furniture: this.world.serialiseFurniture(),
      memories: memorySystem.serialise(),
      social:   socialManager.serialise(),
      relationshipGraph: this.relationshipGraph.serialise(),
      socialDynamics: this.socialDynamics.serialise(),
      population: this.population.serialise(),
      visitors: this.visitorSystem.serialise(),
      offLotSimulation: this.offLotSimulation.serialise(),
      autonomousShopping: this.autonomousShopping.serialise(),
      romance:  this.romanceSystem.serialise(),
      experimentLog: this.experimentLogger.serialise(),
      age: this.ageSystem.serialise(),
      career: this.careerSystem.serialise(),
      health: this.healthSystem?.serialise?.() ?? null,
      doctor: this.doctor?.serialise?.() ?? null,
      customObjects: this.objectRegistry?.serialiseCustom?.() ?? [],
      // Sprint 4
      weather:  this._weather.serialise(),
      skills:   skillSystem.serialise(),
      // Sprint 5/6 — build
      budget:   this.budgetSystem.serialise(),
      walls:    this.wallManager.serialise(),
      lot:      this.world.serialiseExpansions(),
      kitchen:  this.world.serialiseKitchen?.() ?? null,
      construction: this.construction?.serialise?.() ?? null,
      householdPlanner: this.householdPlanner?.serialise?.() ?? null,
    };
  }

  restore(state) {
    if (!state) return;
    this.tick = state.tick ?? this.tick ?? 0;
    this.simulationTimeSeconds = state.simulationTimeSeconds ?? state.tick ?? this.simulationTimeSeconds ?? 0;
    Object.assign(this.clock, state.clock);
    this._syncClockControls?.();
    if (this.dayNight && state.dayNight?.time !== undefined) {
      this.dayNight.time = state.dayNight.time;
      this.dayNight.totalDays = state.dayNight.totalDays ?? 0;
      this.dayNight.update(0);
      this.clock.hour = this.dayNight.time * 24;
      this.clock.day = Math.floor(this.dayNight.totalDays);
      this.clock.weekday = this.clock.day % 7;
    }
    if (state.customObjects)      this.objectRegistry?.restoreCustom?.(state.customObjects);
    // Replay lot expansions BEFORE furniture/walls so the grown grid exists.
    if (state.lot)                this.world.restoreExpansions(state.lot);
    if (state.kitchen)            this.world.restoreKitchen?.(state.kitchen);
    if (state.construction)       this.construction?.restore?.(state.construction);
    if (state.householdPlanner)   this.householdPlanner?.restore?.(state.householdPlanner);
    if (state.furniture) this.world.restoreFurniture(state.furniture);
    // Roster was rebuilt from state.sims in _startFromSave, so match by index
    // and adopt the saved id (subsystems below are keyed by Sim id).
    (state.sims ?? []).forEach((data, i) => {
      const sim = this.sims[i];
      if (sim) { sim.id = data.id; sim.restore(data); }
    });
    if (state.memories)           memorySystem.restore(state.memories);
    if (state.social)             socialManager.restore(state.social);
    if (state.relationshipGraph)  this.relationshipGraph.restore(state.relationshipGraph);
    if (state.socialDynamics)     this.socialDynamics.restore(state.socialDynamics);
    if (state.population)         this.population.restore(state.population);
    if (state.visitors)           this.visitorSystem.restore(state.visitors);
    if (state.offLotSimulation)   this.offLotSimulation.restore(state.offLotSimulation);
    if (state.autonomousShopping) this.autonomousShopping.restore(state.autonomousShopping);
    if (state.romance)            this.romanceSystem.restore(state.romance);
    if (state.experimentLog)      this.experimentLogger.restore(state.experimentLog);
    if (state.age)                this.ageSystem.restore(state.age);
    if (state.career)             this.careerSystem.restore(state.career);
    if (state.health)             this.healthSystem?.restore?.(state.health);
    if (state.doctor)             this.doctor?.restore?.(state.doctor);
    // Sprint 4
    if (state.weather)            this._weather.restore(state.weather);
    if (state.skills)             skillSystem.restore(state.skills);
    // Sprint 5/6 — build
    if (state.budget)             this.budgetSystem.restore(state.budget);
    if (state.walls)            { this.wallManager.restore(state.walls); this.roomDetector.analyse(); }
    if (this.selectedSim?._atWork) this._handleSimAtWork(this.selectedSim);
    else if (this.selectedSim) this._selectSim(this.selectedSim);
  }

  async _save() {
    await this._saveLoad?.save();
  }

  async _load() {
    await this._saveLoad?.load();
  }
}
