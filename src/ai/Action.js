import { Pathfinder }   from './Pathfinder.js';
import { Logger }       from '../utils/Logger.js';
import { bus }          from '../core/EventBus.js';
import { budgetSystem } from '../systems/BudgetSystem.js';

const MEAL_COST = 15; // § per pasto — qualunque oggetto che ripristina hunger

/**
 * Finds the shortest currently reachable free tile around a target. Planning
 * against interaction tiles (rather than a fixed gz+1 guess) prevents walls,
 * furniture and crowded doorways from turning a valid object into a fail loop.
 */
export function findReachableInteractionCell(sim, world, gx, gz) {
  if (!sim || !world?.tilemap) return null;
  const face = world.furnitureAt?.(gx, gz)?.facing?.() ?? { dx: 0, dz: 1 };
  const candidates = [];
  for (let dz = -1; dz <= 1; dz++) {
    for (let dx = -1; dx <= 1; dx++) {
      if (dx === 0 && dz === 0) continue;
      const x = gx + dx, z = gz + dz;
      if (!world.isCellAvailable(x, z, sim.id)) continue;
      // Path over static geometry only. Treating cells occupied or reserved by
      // other Sims as walls made this return null whenever somebody stood in a
      // doorway — and with one-tile doorways off a corridor that is most of the
      // time. The caller then aborted ('fridge_unreachable'), so a Sim with a
      // full bank account starved while repeatedly deciding to cook. Sims move;
      // the destination cell is still checked for availability above, which is
      // the part that has to be true *now*. Same reasoning as WalkToAction.
      const pf = new Pathfinder(
        world.tilemap,
        null,
        (x1, z1, x2, z2) => world.wallManager?.isPassable(x1, z1, x2, z2) ?? true,
      );
      const path = pf.find(sim.gx, sim.gz, x, z);
      // The tile the object's front faces is the one it can be used from
      // head-on, so it wins over a merely closer side/rear tile.
      if (path) candidates.push({ x, z, pathLength: path.length, front: dx === face.dx && dz === face.dz });
    }
  }
  candidates.sort((a, b) => (b.front - a.front) || (a.pathLength - b.pathLength));
  return candidates[0] ?? null;
}

export class Action {
  constructor(label) {
    this.label = label;
    this.done = false;
    this.outcome = { status: 'pending', reason: null };
    this.stopQueueOnFailure = false;
  }
  enter()       {}
  update(_dt)   { this.succeed(); }
  exit()        {}
  succeed(data = {}) {
    if (this.outcome.status === 'pending') this.outcome = { status: 'success', reason: null, ...data };
    this.done = true;
  }
  fail(reason = 'failed', data = {}) {
    if (this.outcome.status === 'pending') this.outcome = { status: 'failure', reason, ...data };
    this.done = true;
  }
  get succeeded() { return this.outcome.status === 'success'; }
  get failed()    { return this.outcome.status === 'failure'; }
}

export class WalkToAction extends Action {
  constructor(sim, world, gx, gz, { exact = false } = {}) {
    super(`WalkTo(${gx},${gz})`);
    this._sim = sim; this._world = world; this._gx = gx; this._gz = gz;
    this._exact = exact;
    this.stopQueueOnFailure = true;
  }
  enter() {
    const target = this._exact
      ? (this._world.isCellAvailable(this._gx, this._gz, this._sim?.id) ? { x: this._gx, z: this._gz } : null)
      : this._world.findNearestAvailableCell(this._gx, this._gz, this._sim);
    if (!target) {
      Logger.warn(`[WalkTo] No free destination near (${this._gx},${this._gz})`);
      this.fail('destination_unavailable');
      return;
    }
    this._gx = target.x;
    this._gz = target.z;
    this.label = `WalkTo(${this._gx},${this._gz})`;
    // ponytail: no isBlocked — other sims are dynamic, blocking on them causes "No path" when corridors are crowded
    const pf = new Pathfinder(this._world.tilemap, null,
      (x1, z1, x2, z2) => this._world.wallManager?.isPassable(x1, z1, x2, z2) ?? true
    );
    const path = pf.find(this._sim.gx, this._sim.gz, this._gx, this._gz);
    if (path && path.length > 0) {
      if (!this._world.reserveCell(this._gx, this._gz, this._sim)) {
        Logger.warn(`[WalkTo] Destination became unavailable (${this._gx},${this._gz})`);
        this.fail('destination_reservation_failed');
        return;
      }
      this._world.doorManager?.resolvePath(path);
      this._sim.startPath(path, { target });
    } else if (path && path.length === 0 &&
               this._sim.gx === this._gx && this._sim.gz === this._gz) {
      this.succeed({ gx: this._gx, gz: this._gz, pathLength: 0 });
    } else {
      Logger.warn(`[WalkTo] No path to (${this._gx},${this._gz})`);
      this.fail('no_path');
    }
  }
  update(_dt) {
    if (this.done || this._sim.isMoving) return;
    if (this._sim.gx === this._gx && this._sim.gz === this._gz) {
      this.succeed({ gx: this._gx, gz: this._gz });
    } else {
      this.fail('movement_interrupted', { gx: this._sim.gx, gz: this._sim.gz });
    }
  }
}

export class UseObjectAction extends Action {
  constructor(sim, furniture, duration = 5, affordance = null) {
    super(affordance?.label ? `${affordance.label}(${furniture.id})` : `UseObject(${furniture.id})`);
    this._sim = sim; this._furniture = furniture;
    this._duration = duration; this._elapsed = 0;
    this._affordance = affordance;
    this._using = false;
    this._wait = 0; // seconds to wait before aborting when object_in_use
  }
  enter() {
    if (this._furniture.broken) {
      Logger.warn(`[UseObject] ${this._furniture.id} is broken`);
      if (this._furniture.reservedBy === this._sim.id) this._furniture.reservedBy = null;
      this.fail('object_broken', { instanceId: this._furniture.instanceId });
      return;
    }
    if (this._furniture.inUse || (this._furniture.reservedBy && this._furniture.reservedBy !== this._sim.id)) {
      Logger.warn(`[UseObject] ${this._furniture.id} is already in use`);
      // Wait 30 game-seconds (≈ 1 meal duration) before replanning — breaks fridge-contention loop
      this._wait = 30;
      return;
    }
    const dx = this._sim.gx - this._furniture.gx;
    const dz = this._sim.gz - this._furniture.gz;
    // Chebyshev adjacency (any of the 8 surrounding cells), not just orthogonal:
    // WalkToAction targets one side (gz±1) but falls back to the nearest free
    // cell when it's taken, which is often a diagonal neighbour. Requiring
    // Manhattan ≤ 1 then rejected the use, the Sim re-planned the same object and
    // span in a walk→fail→replan loop — harmless-looking at dt=1 (one game-minute
    // per spin) but a fast infinite loop under fine timesteps (and in the browser).
    if (Math.max(Math.abs(dx), Math.abs(dz)) > 1) {
      Logger.warn(`[UseObject] ${this._sim.name} is not adjacent to ${this._furniture.id}`);
      if (this._furniture.reservedBy === this._sim.id) this._furniture.reservedBy = null;
      this.fail('not_adjacent');
      return;
    }
    // Food costs money — can't eat if broke
    const isFood = this._furniture.needTarget === 'hunger'
      || this._affordance?.verb === 'eat'
      || this._affordance?.verb === 'dine';
    if (isFood && !budgetSystem.debit(MEAL_COST, 'meal', { simId: this._sim.id, simName: this._sim.name })) {
      bus.emit('food:eatAborted', {
        simId: this._sim.id, simName: this._sim.name,
        reason: 'budget_insufficient',
        hunger: this._sim.needs?.get?.('hunger') ?? -1,
        budget: budgetSystem.funds,
        objectId: this._furniture?.id,
      });
      this.fail('budget_insufficient');
      return;
    }

    this._needsBefore = this._sim.needs.getAll?.() ?? {};
    this._furniture.reservedBy = this._sim.id;
    this._furniture.inUse = true;
    this._using = true;
    // Sit down / lie down / get to work on the object instead of standing in
    // front of it. Purely visual (see SimPose.js) — the Sim's tile is unchanged.
    this._sim.setPose?.(this._furniture.pose ?? true, { furniture: this._furniture });
  }
  update(dt) {
    if (this._wait > 0) {
      this._wait -= dt;
      if (this._wait <= 0) this.fail('object_busy');
      return;
    }
    this._elapsed += dt;
    if (this._affordance?.utility) {
      for (const [need, amount] of Object.entries(this._affordance.utility)) {
        const tickAmount = (amount / Math.max(0.1, this._duration)) * dt;
        if (tickAmount >= 0) this._sim.needs.restore(need, tickAmount);
        else this._sim.needs.decay(need, Math.abs(tickAmount));
      }
    } else {
      this._sim.needs.restore(this._furniture.needTarget, this._furniture.restoreRate * dt);
    }
    this._furniture.onUseTick?.(this._sim, dt);
    if (this._elapsed >= this._duration) {
      const needsAfter = this._sim.needs.getAll?.() ?? {};
      const needDeltas = Object.entries(needsAfter).map(([need, after]) => ({
        need,
        delta: after - (this._needsBefore?.[need] ?? after),
      }));
      const dominantDelta = needDeltas.reduce(
        (best, item) => Math.abs(item.delta) > Math.abs(best.delta) ? item : best,
        { need: null, delta: 0 },
      );
      // Object memory/emotion should reflect the noticeable outcome, not an
      // average diluted across every unrelated need.
      const moodDelta = dominantDelta.delta;
      const affordance = this._affordance ?? {
        verb: `use_${this._furniture.id}`,
        target: this._furniture,
        utility: this._furniture.needTarget
          ? { [this._furniture.needTarget]: this._furniture.restoreRate ?? 0 }
          : {},
      };
      this._sim.brain?.expBias?.recordOutcome?.(affordance, this._needsBefore ?? {}, needsAfter);
      bus.emit('sim:objectUsed', {
        sim: this._sim,
        simId: this._sim.id,
        actorId: this._sim.id,
        furniture: this._furniture,
        objectType: this._furniture.id,
        furnitureType: this._furniture.id,
        affordance,
        needsBefore: this._needsBefore ?? {},
        needsAfter,
        moodDelta,
        dominantNeed: dominantDelta.need,
      });
      this._furniture.applyWear?.(undefined, {
        simId: this._sim.id,
        source: this._affordance?.verb ?? `use_${this._furniture.id}`,
      });
      this.succeed({ objectType: this._furniture.id, moodDelta });
    }
  }
  exit() {
    if (this._using) this._furniture.inUse = false;
    if (this._furniture.reservedBy === this._sim.id) this._furniture.reservedBy = null;
    this._using = false;
    this._sim.setPose?.(null);
  }
}

export class IdleAction extends Action {
  constructor(sim, duration = 2) {
    super('Idle'); this._sim = sim; this._duration = duration; this._elapsed = 0;
  }
  update(dt) {
    this._elapsed += dt;
    if (this._elapsed >= this._duration) this.succeed();
  }
}

// Register globally for ContextMenu lazy access.
if (typeof window !== 'undefined') {
  window._actionClasses = { WalkToAction, UseObjectAction, IdleAction };
}
