import { bus } from '../core/EventBus.js';

/**
 * ActionQueue — FIFO sequence of Actions with enter/update/exit lifecycle.
 * override() clears the queue and replaces it with new actions.
 * Accepts single Action or Action[].
 */
export class ActionQueue {
  constructor() { this._queue = []; this._current = null; }

  push(...actions) {
    const flat = actions.flat();
    for (const a of flat) this._queue.push(a);
  }

  clear(reason = null) {
    if (this._current) {
      const action = this._current;
      action.exit?.();
      this._current = null;
      if (reason && action._sim) {
        bus.emit('sim:actionCancelled', {
          simId: action._sim.id,
          label: action.label,
          taskId: action._householdTaskId ?? action.outcome?.taskId ?? null,
          reason,
        });
      }
    }
    for (const action of this._queue) action.exit?.();
    this._queue = [];
  }

  update(dt) {
    if (!this._current && this._queue.length > 0) {
      const action = this._queue.shift();
      this._current = action;
      action.enter?.();
      // enter() may synchronously emit an event whose listener overrides or
      // clears this queue. Never dereference the mutable slot afterwards.
      if (this._current !== action) return;
      if (action._sim) {
        bus.emit('sim:action', { simId: action._sim.id, label: action.label });
      }
    }
    if (!this._current) return;
    const action = this._current;
    action.update(dt);
    // update() has the same re-entrancy risk as enter(). clear() already ran
    // exit() in that case, so there is nothing more for this tick to do.
    if (this._current !== action) return;
    if (action.done) {
      const simId = action._sim?.id;
      action.exit?.();
      this._current = null;
      if (simId && action.outcome?.status !== 'pending') {
        bus.emit('sim:actionOutcome', {
          simId,
          label: action.label,
          taskId: action._householdTaskId ?? action.outcome?.taskId ?? null,
          ...action.outcome,
        });
      }
      if (action.failed && action.stopQueueOnFailure) {
        for (const queued of this._queue) queued.exit?.();
        this._queue = [];
        bus.emit('sim:actionFailed', {
          simId,
          label: action.label,
          taskId: action._householdTaskId ?? action.outcome?.taskId ?? null,
          reason: action.outcome?.reason ?? 'failed',
          outcome: action.outcome,
        });
      }
      if (simId && this._queue.length === 0) bus.emit('sim:action', { simId, label: '' });
    }
  }

  isEmpty() { return !this._current && this._queue.length === 0; }
}
