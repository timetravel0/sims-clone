import * as THREE from 'three';
import cfg from '../config/gameConfig.js';
import { World } from '../world/World.js';

import { Sim } from '../entities/Sim.js';
import { bus } from '../core/EventBus.js';
import { memorySystem } from '../systems/MemorySystem.js';
import { NarrativePlanner } from '../systems/NarrativePlanner.js';
import { RelationshipGraph } from '../systems/RelationshipGraph.js';
import { SocialDynamicsSystem } from '../systems/SocialDynamicsSystem.js';
import { PopulationSystem } from '../systems/PopulationSystem.js';
import { VisitorSystem } from '../systems/VisitorSystem.js';
import { OffLotSimulationSystem } from '../systems/OffLotSimulationSystem.js';
import { AutonomousShoppingSystem } from '../systems/AutonomousShoppingSystem.js';
import { RomanceSystem } from '../systems/RomanceSystem.js';
import { ExperimentLogger } from '../systems/ExperimentLogger.js';
import { AgeSystem } from '../systems/AgeSystem.js';
import { CareerSystem } from '../systems/CareerSystem.js';
import { ScheduleSystem } from '../systems/ScheduleSystem.js';
import { PartySystem } from '../systems/PartySystem.js';
import { HealthSystem } from '../systems/HealthSystem.js';
import { skillSystem } from '../systems/SkillSystem.js';
import { weatherSystem } from '../systems/WeatherSystem.js';
import { moodEngine } from '../systems/MoodEngine.js';
import { budgetSystem } from '../systems/BudgetSystem.js';
import { DayNightCycle } from '../world/DayNightCycle.js';
import { WallManager } from '../world/WallManager.js';
import { RoomDetector } from '../world/RoomDetector.js';
import { SIM_DEFS, STARTER_CAREERS } from '../config/defaultPopulation.js';
import { DEFAULT_HOUSE_ROOMS, DEFAULT_HOUSE_WALLS } from '../config/defaultScenario.js';
import { ObjectRegistry } from '../systems/ObjectRegistry.js';
import { GameContext }    from '../core/GameContext.js';
import { LayoutPlanner }  from '../world/LayoutPlanner.js';
import { AutonomousConstructionSystem } from '../systems/AutonomousConstructionSystem.js';
import { describeLocation } from '../systems/LocationService.js';
import { DoctorService }    from '../systems/DoctorService.js';
import { HouseholdPlanner } from '../systems/HouseholdPlanner.js';
import { advanceSimulationTime } from '../core/SimulationTime.js';
import { SimulationScheduler } from '../core/SimulationScheduler.js';

// Fidelity: the browser advances on a fixed 20 Hz timestep (GameLoop TICK_MS),
// i.e. dt=0.05s per frame. Movement (step = SPEED·dt), path-block timers and the
// brain's decision cadence all depend on that small dt. Driving the headless loop
// with a single dt=1 step per game-minute teleported Sims ~3.5 cells/step, which
// made co-location (and therefore social interaction counts) an artifact. We now
// sub-step each game-minute into SUBSTEPS browser-sized frames so behaviour
// matches the browser; linear per-dt integrations (needs, drift, cooldowns) are
// unaffected since 20×0.05 == 1.0.
const SUBSTEP_DT = 0.05;             // seconds; mirrors GameLoop 20 Hz fixed step
const SUBSTEPS   = Math.round(1 / SUBSTEP_DT);  // 20 frames == 1 game-minute at 1×

const HEADLESS_METRIC_EVENTS = [
  'skill:levelUp',
  'career:jobFound',
  'career:promoted',
  'career:switched',
  'career:salary',
  'career:shiftEnd',
  'career:burnout',
  'career:callInSick',
  'food:cooked',
  'food:eaten',
  'food:poisoning',
  'household:roomCreated',
  'household:plan',
  'health:treated',
  'story:entry',
  'household:crafted',
  'household:taskAssigned',
  'household:taskStarted',
  'household:taskCompleted',
  'household:taskOverdue',
  'household:taskBlocked',
  'household:taskReassigned',
  'household:objectBroken',
  'household:objectRepaired',
];

function ensureHeadlessGlobals(game) {
  globalThis.window ??= {};
  globalThis.window._game = game;
  globalThis._game = game;
  globalThis.document ??= { getElementById: () => null };
}

/** A game-minute is 1/1440 of a day, whatever a day is worth in scaled seconds. */
const GAME_MINUTES_PER_DAY = 1440;

export class HeadlessRuntime {
  /**
   * @param {object} [opts]
   * @param {number} [opts.speed]           simulation speed; defaults to the
   *        value the browser boots with (`cfg.time.defaultSpeed`)
   * @param {number} [opts.dayDurationSec]  scaled seconds per game-day; defaults
   *        to the live config, i.e. what the game actually runs
   * @param {boolean} [opts.legacyCadence]  pin the harness's historic 1440s day
   *        at speed 1. That regime gives the AI ~28800 decisions per game-day
   *        against the browser's ~67, so it is the *fine-grained* case, not the
   *        shipped one — opt in deliberately, never by accident.
   *
   * Day length is global state (DayNightCycle reads `cfg.time` directly), so it
   * is applied here and restored in `dispose()`. It used to be overwritten at
   * module import, which silently retuned the whole process — including any
   * Vitest file that merely imported this class.
   */
  constructor({
    household = SIM_DEFS, seed = null,
    speed = cfg.time?.defaultSpeed ?? 1,
    dayDurationSec = cfg.time?.dayDurationSec ?? 1440,
    legacyCadence = false,
  } = {}) {
    if (legacyCadence) { speed = 1; dayDurationSec = 1440; }
    this.seed = seed;
    this._prevDayDurationSec = cfg.time?.dayDurationSec;
    cfg.time = { ...(cfg.time ?? {}), dayDurationSec };
    this._dayDurationSec = dayDurationSec;
    this._stepPending = 0;
    this.clock = { hour: 8, speed, paused: false, day: 0, weekday: 0 };
    this.tick = 0;
    this.simulationTimeSeconds = 0;
    this.sims = [];
    this.selectedSim = null;
    this.relationshipSnapshots = [];
    this.buildMode = { active: false };
    this.objectRegistry = ObjectRegistry;
    this.budgetSystem = budgetSystem;
    // budgetSystem is a module singleton; without this each headless run would
    // inherit the previous run's depleted balance and stop buying after ~4 runs.
    this.budgetSystem.reset();
    this._unsubscribers = [];
    ensureHeadlessGlobals(this);
    GameContext.set(this);

    this._scene = new THREE.Scene();
    this._scene.background = new THREE.Color(0x1a1814);
    this._scene.fog = new THREE.Fog(0x1a1814, 60, 120);

    this.world = new World(this._scene);
    this.dayNight = new DayNightCycle(this._scene);
    this.wallManager = new WallManager(this._scene, this.world.tilemap);
    this.world.wallManager = this.wallManager;
    this.wallManager.restore(DEFAULT_HOUSE_WALLS);
    this.roomDetector = new RoomDetector(this.world.tilemap, this.wallManager, DEFAULT_HOUSE_ROOMS);
    this.roomDetector.analyse();

    for (const def of household) {
      const sim = new Sim(this._scene, this.world, bus, def.name, def.color, def.traits || {}, def.id ?? null, def.gender ?? null, def.appearance ?? {});
      const pos = this.world.randomAvailableCell(sim);
      if (pos) sim.setPosition(pos.x, pos.z);
      this.sims.push(sim);
    }
    this.selectedSim = this.sims[0] ?? null;

    this._narrative = new NarrativePlanner(this.sims);
    this.experimentLogger = new ExperimentLogger(this);
    this._registerMetricEvents();
    this.memorySystem = memorySystem;
    this.relationshipGraph = new RelationshipGraph(this.sims);
    this.socialDynamics = new SocialDynamicsSystem(this.sims);
    this.ageSystem = new AgeSystem(this.sims);
    this.careerSystem = new CareerSystem(this.sims, this.clock, this);
    this.scheduleSystem = new ScheduleSystem(this.sims, this.clock);
    this.sims.forEach((s, i) => this.careerSystem.assign(s.id, STARTER_CAREERS[i % STARTER_CAREERS.length]));
    this.partySystem = new PartySystem(this);
    this.population = new PopulationSystem(this, this.sims);
    this.romanceSystem = new RomanceSystem(this.sims, this.relationshipGraph, this.population);
    this.relationshipGraph.setPopulation?.(this.population);
    this.healthSystem = new HealthSystem(this);
    this.doctor = new DoctorService(this);
    this.visitorSystem = new VisitorSystem(this);
    this.offLotSimulation = new OffLotSimulationSystem(this);
    this.autonomousShopping = new AutonomousShoppingSystem(this);
    this.layoutPlanner      = new LayoutPlanner(this.world);
    this.construction       = new AutonomousConstructionSystem(this);
    this.householdPlanner   = new HouseholdPlanner(this);
    this._weather = weatherSystem;
    this._moodEngine = moodEngine;
    this._simulationScheduler = new SimulationScheduler(this);

    for (const sim of this.sims) skillSystem.register(sim);
  }

  /**
   * Advances `gameSeconds` of simulated time using the browser's cadence.
   *
   * GameLoop drains real time in fixed 50ms chunks and `Game._update` multiplies
   * by `clock.speed`, so one update always advances `0.05 * speed` scaled
   * seconds — the AI therefore gets *fewer* decisions per game-day the faster
   * the game runs. Stepping the harness at a fixed 0.05 regardless of speed made
   * it 430x finer than the shipped default and hid every behaviour that only
   * breaks at coarse steps. The fractional remainder is carried, exactly as
   * GameLoop's accumulator does.
   *
   * @param {number} gameSeconds scaled seconds to advance
   */
  advance(gameSeconds) {
    const step = SUBSTEP_DT * (this.clock.speed || 1);
    this._stepPending += gameSeconds;
    let guard = 0;
    while (this._stepPending >= step && guard++ < 1e6) {
      this.update(SUBSTEP_DT);
      this._stepPending -= step;
    }
  }

  /** Scaled seconds in one game-minute at the configured day length. */
  get gameMinuteSeconds() { return this._dayDurationSec / GAME_MINUTES_PER_DAY; }

  run({ ticks = 2000, snapshotEvery = 100 } = {}) {
    // `ticks` counts game-minutes (external semantics unchanged); how many
    // updates that costs now follows the configured speed, as in the browser.
    this._locationTime = {};
    for (let i = 0; i < ticks; i++) {
      this.tick += 1;
      this.advance(this.gameMinuteSeconds);
      for (const sim of this.sims) {
        if (sim._isVisitor) continue;
        const mode = describeLocation(sim, { roomDetector: this.roomDetector, world: this.world }).mode;
        this._locationTime[mode] = (this._locationTime[mode] ?? 0) + 1;
      }
      if (snapshotEvery > 0 && this.tick % snapshotEvery === 0) this.relationshipSnapshots.push(this.relationshipSnapshot());
    }
    return this.summary();
  }

  update(dt = SUBSTEP_DT) {
    if (this.clock.paused) return;
    const scaled = dt * this.clock.speed;
    advanceSimulationTime(this, scaled);

    this.dayNight.update(scaled);
    this.clock.hour = this.dayNight.time * 24;
    this.clock.weekday = Math.floor(this.dayNight.totalDays ?? 0) % 7;
    const newDay = Math.floor(this.dayNight.totalDays ?? 0);
    if (newDay > this.clock.day) { this.clock.day = newDay; bus.emit('clock:dayChanged', { day: newDay }); }
    else this.clock.day = newDay;

    this._simulationScheduler.update(scaled);
  }

  createCustomObject(def) { return this.objectRegistry?.registerCustom?.(def); }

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

  _despawnSim(sim) {
    const i = this.sims.indexOf(sim);
    if (i < 0) return;
    this.sims.splice(i, 1);
    sim.brain?.destroy?.();
    this._scene.remove(sim.mesh);
    this.world.releaseCellFor(sim.id);
    bus.emit('sim:despawned', { simId: sim.id });
  }

  _sendOffLot(sim) {
    sim.mesh.visible = false;
    sim._path = [];
    sim.isMoving = false;
    sim.brain?.override?.([]);
    this.world.releaseCellFor(sim.id);
    sim.showBubble?.('', 0);
  }

  _returnOnLot(sim) { sim.mesh.visible = true; }

  relationshipSnapshot() {
    const people = this.population?.allPeople?.() ?? this.sims;
    const rows = [];
    for (const a of people) for (const b of people) {
      if (!a?.id || !b?.id || a.id === b.id) continue;
      rows.push({ tick: this.tick, fromId: a.id, toId: b.id, affinity: Math.round(this.socialDynamics.affinity(a.id, b.id)), dims: this.socialDynamics.snapshot(a.id, b.id) });
    }
    return { tick: this.tick, rows };
  }

  summary() {
    const events = this.experimentLogger.events ?? [];
    const social = events.filter(e => e.type === 'social:interaction');
    const visits = events.filter(e => e.type === 'visitor:visitEnded');
    const negative = social.filter(e => ['argue', 'insult', 'confront', 'avoid', 'reject_flirt'].includes(e.interactionType)).length;
    const acceptedVisits = visits.filter(e => e.accepted || e.outcome === 'accepted').length;
    const household = this.sims.filter(s => !s._isVisitor);
    const avgSkillTotal = household.length ? +(household.reduce((sum, sim) => sum + Object.values(skillSystem.getSkills(sim)).reduce((a, b) => a + b, 0), 0) / household.length).toFixed(2) : 0;
    const affinities = this.relationshipSnapshot().rows.map(r => r.affinity);
    const finalMeanAffinity = affinities.length ? +(affinities.reduce((a, b) => a + b, 0) / affinities.length).toFixed(2) : 0;
    const negativeRelationshipRate = affinities.length ? +(affinities.filter(v => v < -50).length / affinities.length).toFixed(3) : 0;
    const activeCareers = household.filter(p => this.careerSystem.getState(p.id)?.careerId !== 'unemployed').length;
    const romanceEdges = this.relationshipGraph.strongest('romance', 25).length;
    const promotionEvents = events.filter(e => e.type === 'career:promoted').length;
    const careerSwitchEvents = events.filter(e => e.type === 'career:switched').length;
    const burnoutEvents = events.filter(e => e.type === 'career:burnout').length;
    const sickEvents = events.filter(e => e.type === 'career:callInSick').length;
    const stresses = household.map(p => this.careerSystem.getState(p.id)?.stress ?? 0);
    const avgWorkStress = stresses.length ? +(stresses.reduce((a, b) => a + b, 0) / stresses.length).toFixed(1) : 0;
    const cookedEvents = events.filter(e => e.type === 'food:cooked');
    const mealsCooked = cookedEvents.length;
    const poorMeals = cookedEvents.filter(e => e.quality === 'poor').length;
    const totalServings = events.filter(e => e.type === 'food:eaten').reduce((a, e) => a + (e.servings ?? 1), 0);
    const QSCORE = { poor: 0.25, normal: 0.55, good: 0.8, excellent: 1.0 };
    const avgFoodQuality = mealsCooked
      ? +(cookedEvents.reduce((a, e) => a + (QSCORE[e.quality] ?? 0), 0) / mealsCooked).toFixed(3) : 0;
    const foodPoisonings = events.filter(e => e.type === 'food:poisoning').length;
    const roomsBuilt = events.filter(e => e.type === 'household:roomCreated').length;
    const planEvents = events.filter(e => e.type === 'household:plan');
    const householdPlans = planEvents.length;
    const planByType = planEvents.reduce((m, e) => {
      const k = e.intervention ?? 'unknown';
      m[k] = (m[k] ?? 0) + 1; return m;
    }, {});
    const householdTasksAssigned = events.filter(e => e.type === 'household:taskAssigned').length;
    const householdTasksCompleted = events.filter(e => e.type === 'household:taskCompleted').length;
    const householdTasksOverdue = events.filter(e => e.type === 'household:taskOverdue').length;
    const householdTasksBlocked = events.filter(e => e.type === 'household:taskBlocked').length;
    const objectsBroken = events.filter(e => e.type === 'household:objectBroken').length;
    const objectsRepaired = events.filter(e => e.type === 'household:objectRepaired').length;
    const actionFailures = events.filter(e => e.type === 'sim:actionFailed').length;
    const actionCancellations = events.filter(e => e.type === 'sim:actionCancelled').length;
    const waitEnded = events.filter(e => e.type === 'resource:waitEnded');
    const resourceWaits = events.filter(e => e.type === 'resource:waitStarted').length;
    const averageResourceWait = waitEnded.length
      ? +(waitEnded.reduce((sum, event) => sum + Number(event.waited ?? 0), 0) / waitEnded.length).toFixed(2)
      : 0;
    const goalsCreated = events.filter(e => e.type === 'goal:created').length;
    const goalsCompleted = events.filter(e => e.type === 'goal:completed').length;
    const goalsFailed = events.filter(e => e.type === 'goal:failed').length;
    const householdTaskCompletionsByType = events
      .filter(e => e.type === 'household:taskCompleted')
      .reduce((counts, event) => {
        const key = event.taskType ?? 'unknown';
        counts[key] = (counts[key] ?? 0) + 1;
        return counts;
      }, {});
    const treatedEvents = events.filter(e => e.type === 'health:treated');
    const treatments = treatedEvents.length;
    const treatmentSpend = treatedEvents.reduce((a, e) => a + (e.cost ?? 0), 0);
    const locTotal = Object.values(this._locationTime ?? {}).reduce((a, b) => a + b, 0) || 1;
    const locationTime = Object.fromEntries(
      Object.entries(this._locationTime ?? {}).map(([k, v]) => [k, +(v / locTotal).toFixed(3)]));
    const craftedEvents = events.filter(e => e.type === 'household:crafted').length;
    const levelUpEvents = events.filter(e => e.type === 'skill:levelUp').length;
    const sparkEvents = events.filter(e => e.type === 'story:entry' && /romantic spark/i.test(String(e.text ?? ''))).length;
    return {
      seed: this.seed,
      ticks: this.tick,
      events: events.length,
      socialInteractions: social.length,
      conflictRate: social.length ? +(negative / social.length).toFixed(3) : 0,
      finalMeanAffinity,
      negativeRelationshipRate,
      totalVisits: visits.length,
      visitAcceptanceRate: visits.length ? +(acceptedVisits / visits.length).toFixed(3) : 0,
      promotions: promotionEvents,
      careerSwitches: careerSwitchEvents,
      careerBurnouts: burnoutEvents,
      callInSick: sickEvents,
      avgWorkStress,
      mealsCooked,
      poorMeals,
      mealServings: totalServings,
      avgFoodQuality,
      foodPoisonings,
      kitchenHygiene: Math.round(this.world?.kitchenHygiene ?? 100),
      roomsBuilt,
      householdPlans,
      planByType,
      householdTasksAssigned,
      householdTasksCompleted,
      householdTasksOverdue,
      householdTasksBlocked,
      householdTaskCompletionsByType,
      objectsBroken,
      objectsRepaired,
      brokenObjects: (this.world?.furniture ?? []).filter(item => item.broken).length,
      actionFailures,
      actionCancellations,
      resourceWaits,
      averageResourceWait,
      goalsCreated,
      goalsCompleted,
      goalsFailed,
      budgetTransactions: this.budgetSystem?.ledger?.length ?? 0,
      treatments,
      treatmentSpend,
      locationTime,
      crafted: craftedEvents,
      careerActiveRate: household.length ? +(activeCareers / household.length).toFixed(3) : 0,
      skillLevelUps: levelUpEvents,
      avgSkillTotal,
      romanceSparks: sparkEvents,
      romanceActivationRate: social.length ? +(romanceEdges / social.length).toFixed(4) : 0,
      relationshipSnapshots: this.relationshipSnapshots.length,
    };
  }

  dispose() {
    if (this._prevDayDurationSec !== undefined) {
      cfg.time = { ...(cfg.time ?? {}), dayDurationSec: this._prevDayDurationSec };
    }
    for (const off of this._unsubscribers) off?.();
    this._unsubscribers = [];
    this.romanceSystem?.dispose?.();
    this.relationshipGraph?.dispose?.();
    this.careerSystem?.dispose?.();
    this.socialDynamics?.dispose?.();
    this.visitorSystem?.dispose?.();
    this.autonomousShopping?.dispose?.();
    this.partySystem?.dispose?.();
    this.construction?.dispose?.();
    this._narrative?.dispose?.();
    this.experimentLogger?.dispose?.();
    this.doctor?.dispose?.();
    this.householdPlanner?.dispose?.();
    for (const sim of this.sims) {
      sim.brain?.destroy?.();
      this.world?.releaseCellFor?.(sim.id);
      this._scene?.remove?.(sim.mesh);
    }
    if ((globalThis.window?._game) === this) globalThis.window._game = null;
    if (globalThis._game === this) globalThis._game = null;
    if (GameContext.game === this) GameContext.reset();
    bus.clear();  // remove all child-system listeners registered during this run
  }

  _isHHPayload(p) {
    const ids = [p?.simId, p?.personId, p?.sim?.id, p?.simA?.id, p?.simB?.id, p?.idA, p?.idB].filter(Boolean);
    if (!ids.length) return true;
    return ids.some(id => this.population?.isHouseholdMember?.(id));
  }

  _registerMetricEvents() {
    const supplemental = HEADLESS_METRIC_EVENTS.filter(type => !ExperimentLogger.handles(type));
    this._unsubscribers.push(...supplemental.map(type =>
      bus.on(type, payload => { if (this._isHHPayload(payload)) this.experimentLogger.record(type, payload); })
    ));
  }

  get events() { return this.experimentLogger.events ?? []; }
}
