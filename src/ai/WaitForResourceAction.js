import { Action, WalkToAction, UseObjectAction, findReachableInteractionCell } from './Action.js';
import { CookMealAction } from './CookMealAction.js';
import { bus } from '../core/EventBus.js';

/**
 * Fair wait for a shared household resource. The action keeps the Sim committed
 * to the critical need instead of letting an occupied toilet/bed/fridge turn
 * into a plan→idle→plan loop. World owns the FIFO/priority queue; once this Sim
 * reaches the front, the normal physical action pipeline is executed.
 */
export class WaitForResourceAction extends Action {
  constructor(sim, world, furniture, need, affordance = null, { timeout = 30 } = {}) {
    super(`WaitForResource(${need}:${furniture?.id ?? 'missing'})`);
    this._sim = sim;
    this._world = world;
    this._furniture = furniture;
    this._need = need;
    this._affordance = affordance;
    this._timeout = timeout;
    this._elapsed = 0;
    this._phase = 'waiting';
    this._sub = null;
    this.stopQueueOnFailure = true;
  }

  enter() {
    if (!this._furniture || this._furniture.broken) {
      this.fail('resource_unavailable');
      return;
    }
    const priority = Math.max(0, 100 - (this._sim.needs?.get?.(this._need) ?? 100));
    this._world.enqueueFurnitureWaiter?.(this._furniture, this._sim, priority);
    bus.emit('resource:waitStarted', {
      simId: this._sim.id,
      instanceId: this._furniture.instanceId,
      objectId: this._furniture.id,
      need: this._need,
      priority,
    });
  }

  update(dt) {
    if (this.done) return;
    if (!this._world?.furniture?.includes(this._furniture) || this._furniture.broken) {
      this.fail('resource_became_unavailable');
      return;
    }

    if (this._phase === 'waiting') {
      this._elapsed += dt;
      if (this._elapsed >= this._timeout) {
        this.fail('resource_wait_timeout', { waited: this._elapsed });
        return;
      }
      if (!this._world.isFurnitureWaiterTurn?.(this._furniture, this._sim)) return;
      if (!this._world.reserveFurniture(this._furniture, this._sim)) return;
      this._world.dequeueFurnitureWaiter?.(this._furniture, this._sim);
      bus.emit('resource:waitEnded', {
        simId: this._sim.id,
        instanceId: this._furniture.instanceId,
        objectId: this._furniture.id,
        need: this._need,
        waited: this._elapsed,
        outcome: 'acquired',
      });
      if (this._need === 'hunger') {
        this._sub = new CookMealAction(this._sim, this._world, this._furniture);
        this._sub.enter();
        this._phase = 'using';
        return;
      }
      const spot = findReachableInteractionCell(
        this._sim, this._world, this._furniture.gx, this._furniture.gz);
      if (!spot) {
        this.fail('resource_unreachable');
        return;
      }
      this._sub = new WalkToAction(this._sim, this._world, spot.x, spot.z, { exact: true });
      this._sub.enter();
      this._phase = 'walking';
      return;
    }

    this._sub?.update(dt);
    if (!this._sub?.done) return;
    this._sub.exit?.();
    if (this._sub.failed) {
      this.fail(this._sub.outcome?.reason ?? 'resource_action_failed');
      return;
    }
    if (this._phase === 'walking') {
      this._sub = new UseObjectAction(
        this._sim,
        this._furniture,
        this._affordance?.duration ?? 6,
        this._affordance,
      );
      this._sub.enter();
      this._phase = 'using';
      if (this._sub.failed) this.fail(this._sub.outcome.reason);
      return;
    }
    this.succeed({
      need: this._need,
      objectId: this._furniture.id,
      waited: this._elapsed,
    });
  }

  exit() {
    this._sub?.exit?.();
    this._world?.dequeueFurnitureWaiter?.(this._furniture, this._sim);
    this._world?.releaseFurniture?.(this._furniture, this._sim);
    if (this._phase === 'waiting') {
      bus.emit('resource:waitEnded', {
        simId: this._sim?.id,
        instanceId: this._furniture?.instanceId,
        objectId: this._furniture?.id,
        need: this._need,
        waited: this._elapsed,
        outcome: this.outcome?.reason ?? 'cancelled',
      });
    }
  }
}
