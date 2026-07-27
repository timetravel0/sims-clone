import { Action, WalkToAction, findReachableInteractionCell } from './Action.js';
import { bus } from '../core/EventBus.js';
import { budgetSystem } from '../systems/BudgetSystem.js';
import { skillSystem } from '../systems/SkillSystem.js';
import { GameContext } from '../core/GameContext.js';

/**
 * Executes a verifiable household chore.  Unlike a utility-score suggestion,
 * this action carries the assignment id through success/failure and only
 * succeeds after the world mutation itself confirms the result.
 */
export class HouseholdTaskAction extends Action {
  constructor(sim, world, assignment) {
    super(`HouseholdTask(${assignment?.type ?? 'unknown'})`);
    this._sim = sim;
    this._world = world;
    this._assignment = assignment;
    this._elapsed = 0;
    this._duration = 3;
    this._walk = null;
    this._target = null;
    this._waiting = false;
    this._waitElapsed = 0;
    this.stopQueueOnFailure = true;
  }

  enter() {
    if (!this._assignment?.id) {
      this.fail('missing_assignment');
      return;
    }
    if (!['clean_kitchen', 'tidy_kitchen', 'repair_object'].includes(this._assignment.type)) {
      this.fail('unsupported_household_task', { taskId: this._assignment.id });
      return;
    }

    const repairing = this._assignment.type === 'repair_object';
    const targetTag = this._assignment.type === 'clean_kitchen' ? 'wash' : 'prep';
    this._target = repairing
      ? this._world?.furniture?.find(item => item.instanceId === this._assignment.targetId) ?? null
      : this._world?.furniture?.find(item => item.functionTags?.includes(targetTag) && !item.broken) ?? null;
    if (!this._target) {
      const reason = repairing
        ? 'repair_target_missing'
        : this._assignment.type === 'clean_kitchen' ? 'missing_sink' : 'missing_counter';
      this.fail(reason, {
        taskId: this._assignment.id,
      });
      return;
    }
    if (repairing && !this._target.broken) {
      this.fail('repair_target_already_working', { taskId: this._assignment.id });
      return;
    }
    if (!this._world.reserveFurniture(this._target, this._sim, { allowBroken: repairing })) {
      this._waiting = true;
      this._world.enqueueFurnitureWaiter?.(
        this._target,
        this._sim,
        (this._assignment.urgency ?? 0.5) * 100,
      );
      bus.emit('resource:waitStarted', {
        simId: this._sim.id,
        taskId: this._assignment.id,
        instanceId: this._target.instanceId,
        objectId: this._target.id,
        need: this._assignment.type,
      });
      return;
    }
    if (repairing) this._duration = 5;
    this._beginWalk();
  }

  _beginWalk() {
    const spot = findReachableInteractionCell(
      this._sim,
      this._world,
      this._target.gx,
      this._target.gz,
    );
    if (!spot) {
      this.fail('task_station_unreachable', { taskId: this._assignment.id });
      return;
    }
    this._walk = new WalkToAction(this._sim, this._world, spot.x, spot.z, { exact: true });
    this._walk.enter();
    if (this._walk.failed) this.fail(this._walk.outcome.reason, { taskId: this._assignment.id });
  }

  update(dt) {
    if (this.done) return;
    if (this._waiting) {
      this._waitElapsed += dt;
      if (this._waitElapsed >= 30) {
        this.fail('task_station_wait_timeout', {
          taskId: this._assignment.id,
          waited: this._waitElapsed,
        });
        return;
      }
      if (!this._world.isFurnitureWaiterTurn?.(this._target, this._sim)) return;
      const repairing = this._assignment.type === 'repair_object';
      if (!this._world.reserveFurniture(this._target, this._sim, { allowBroken: repairing })) return;
      this._world.dequeueFurnitureWaiter?.(this._target, this._sim);
      this._waiting = false;
      bus.emit('resource:waitEnded', {
        simId: this._sim.id,
        taskId: this._assignment.id,
        instanceId: this._target.instanceId,
        objectId: this._target.id,
        need: this._assignment.type,
        waited: this._waitElapsed,
        outcome: 'acquired',
      });
      if (repairing) this._duration = 5;
      this._beginWalk();
      if (this.done) return;
    }
    if (this._walk && !this._walk.done) {
      this._walk.update(dt);
      if (!this._walk.done) return;
      this._walk.exit?.();
      if (this._walk.failed) {
        this.fail(this._walk.outcome.reason, { taskId: this._assignment.id });
        return;
      }
      // Arrived at the station: get to work on it instead of standing idle.
      this._sim.setPose?.(this._target?.pose ?? true, { furniture: this._target });
    }

    this._elapsed += dt;
    if (this._elapsed < this._duration) return;
    let completed;
    let evidence;
    if (this._assignment.type === 'repair_object') {
      const cost = this._target.repairCost ?? 25;
      const budget = GameContext.game?.budgetSystem ?? budgetSystem;
      if (!budget.debit(cost, 'repair', {
        instanceId: this._target.instanceId,
        objectId: this._target.id,
        simId: this._sim.id,
        taskId: this._assignment.id,
      })) {
        this.fail('repair_budget_insufficient', {
          taskId: this._assignment.id,
          needed: cost,
        });
        return;
      }
      completed = this._target.repair({
        simId: this._sim.id,
        taskId: this._assignment.id,
        cost,
      });
      if (completed) skillSystem.gain?.(this._sim, 'handiness', 0.25);
      evidence = 'object_repaired';
    } else {
      const operation = this._assignment.type === 'clean_kitchen'
        ? this._world.washDishes?.bind(this._world)
        : this._world.tidyKitchen?.bind(this._world);
      completed = operation?.(this._sim, { taskId: this._assignment.id });
      evidence = this._assignment.type === 'clean_kitchen'
        ? 'dishes_washed'
        : 'kitchen_tidied';
    }
    if (!completed) {
      this.fail(this._assignment.type === 'repair_object' ? 'repair_failed' : 'nothing_to_clean', {
        taskId: this._assignment.id,
      });
      return;
    }
    bus.emit('household:taskEvidence', {
      taskId: this._assignment.id,
      simId: this._sim.id,
      type: this._assignment.type,
      evidence,
    });
    this.succeed({
      taskId: this._assignment.id,
      evidence,
    });
  }

  exit() {
    this._walk?.exit?.();
    this._sim.setPose?.(null);
    this._world?.dequeueFurnitureWaiter?.(this._target, this._sim);
    if (this._target) this._world?.releaseFurniture?.(this._target, this._sim);
  }
}
