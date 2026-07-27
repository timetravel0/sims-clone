import { WalkToAction, UseObjectAction, findReachableInteractionCell } from './Action.js';
import { CookMealAction }                from './CookMealAction.js';
import { memorySystem }                  from '../systems/MemorySystem.js';
import { Logger }                        from '../utils/Logger.js';
import { bus }                           from '../core/EventBus.js';
import { GameContext }                   from '../core/GameContext.js';
import { simulationNow }                 from '../core/SimulationTime.js';
import { WaitForResourceAction }         from './WaitForResourceAction.js';

const NEED_EMOJI = {
  hunger:  '🍔 Hungry',
  energy:  '😴 Sleepy',
  bladder: '🚽 Need WC',
  hygiene: '🚿 Dirty',
  social:  '👋 Lonely',
  fun:     '🎮 Bored',
  comfort: '🛋️ Tired',
  room:    '🌿 Stuffy',
};

// Per-need urgency threshold: act when need drops below this value
const THRESHOLD = {
  hunger:  40,
  energy:  35,
  bladder: 50,
  hygiene: 30,
  social:  35,
  fun:     30,
  comfort: 25,
  room:    20,
};

const CRISIS_THRESHOLD = 15;
const CRISIS_COOLDOWN_SECONDS = 180;

export class NeedDrivenPlanner {
  constructor(sim) {
    this._sim = sim;
    this.lastNeedLabel = '';
    this._lastCrisisTickByNeed = new Map();
  }

  plan() {
    // Find the most urgent need below its threshold
    const { key: worstKey } = this._mostUrgentNeed();
    if (!worstKey) return [];

    return this.planFor(worstKey);
  }

  planFor(needKey, opts = {}) {
    if (!needKey) return [];
    const value = this._sim.needs.get(needKey);
    if (!opts.force && value >= (THRESHOLD[needKey] ?? 100)) return [];

    if (value < CRISIS_THRESHOLD) this._emitCrisis(needKey, value);

    // Find furniture — with memory bias:
    // If this Sim has a negative memory associated with a piece of furniture
    // (e.g., broke down there), try alternate furniture for the same need.
    const furniture = this._chooseFurniture(needKey, { includeBusy: true });
    if (!furniture) { Logger.warn(`[Planner] No furniture for: ${needKey}`); return []; }
    const affordance = furniture.getAffordancesFor?.(this._sim, { ignoreAvailability: true })
      ?.find(a => (a.utility?.[needKey] ?? 0) > 0) ?? null;
    if (!this._sim._world.reserveFurniture(furniture, this._sim)) {
      Logger.info(`[Planner] Waiting for busy furniture: ${needKey} → ${furniture.id}`);
      return [new WaitForResourceAction(
        this._sim,
        this._sim._world,
        furniture,
        needKey,
        affordance,
      )];
    }

    this.lastNeedLabel = NEED_EMOJI[needKey] || needKey;
    Logger.info(`[Planner] "${needKey}" (${Math.round(value)}) → ${furniture.id}`);

    // WP3: hunger is solved by the food lifecycle, not a direct fridge use.
    if (needKey === 'hunger') {
      return [new CookMealAction(this._sim, this._sim._world, furniture)];
    }

    const spot = findReachableInteractionCell(
      this._sim, this._sim._world, furniture.gx, furniture.gz);
    if (!spot) {
      this._sim._world.releaseFurniture(furniture, this._sim);
      Logger.warn(`[Planner] No reachable interaction tile for: ${furniture.id}`);
      return [];
    }
    return [
      new WalkToAction(this._sim, this._sim._world, spot.x, spot.z, { exact: true }),
      new UseObjectAction(this._sim, furniture, affordance?.duration ?? 6, affordance),
    ];
  }

  _mostUrgentNeed() {
    let worstKey = null;
    let worstVal = Infinity;
    const vals = this._sim.needs.getAll();
    for (const [key, threshold] of Object.entries(THRESHOLD)) {
      const val = vals[key] ?? 100;
      if (val < threshold && val < worstVal) { worstVal = val; worstKey = key; }
    }
    return { key: worstKey, value: worstVal };
  }

  _emitCrisis(need, value) {
    const tick = simulationNow(GameContext.game);
    const key = `${this._sim.id}:${need}`;
    const last = this._lastCrisisTickByNeed.get(key) ?? -Infinity;
    if (tick - last < CRISIS_COOLDOWN_SECONDS) return;
    this._lastCrisisTickByNeed.set(key, tick);
    bus.emit('need:crisis', {
      simId: this._sim.id,
      simName: this._sim.name,
      need,
      value,
    });
  }

  /**
   * Choose furniture for a need, biased by memory.
   * If the Sim has a negative memory involving the primary furniture for this need,
   * penalise it and prefer an alternative if one exists.
   */
  _chooseFurniture(needKey, { includeBusy = false } = {}) {
    const candidates = this._sim._world.furniture.filter(f =>
      f.needTarget === needKey &&
      !f.broken &&
      (includeBusy || (!f.inUse && (!f.reservedBy || f.reservedBy === this._sim.id)))
    );
    if (candidates.length === 0) return null;

    // Reachability is a hard requirement. Among reachable equivalents, prefer
    // remembered good outcomes and shorter real paths.
    let best = null, bestScore = -Infinity;
    for (const f of candidates) {
      const spot = findReachableInteractionCell(
        this._sim, this._sim._world, f.gx, f.gz);
      if (!spot) continue;
      const memScore = memorySystem.biasWith(this._sim.id, `furniture:${f.id}`);
      const score = 1.0 + memScore - spot.pathLength * 0.03;
      if (score > bestScore) { bestScore = score; best = f; }
    }
    return best;
  }
}
