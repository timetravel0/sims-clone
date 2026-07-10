import { describe, expect, it } from 'vitest';
import { ActionQueue } from '../src/ai/ActionQueue.js';

describe('ActionQueue re-entrancy', () => {
  it('survives being cleared synchronously by enter()', () => {
    const queue = new ActionQueue();
    const action = {
      _sim: { id: 'sim_1' },
      enter: () => queue.clear(),
      update: () => { throw new Error('cleared action must not update'); },
      exit() {},
    };

    queue.push(action);
    expect(() => queue.update(0.05)).not.toThrow();
    expect(queue.isEmpty()).toBe(true);
  });

  it('survives being cleared synchronously by update()', () => {
    const queue = new ActionQueue();
    const action = {
      _sim: { id: 'sim_1' },
      update: () => queue.clear(),
      exit() {},
    };

    queue.push(action);
    expect(() => queue.update(0.05)).not.toThrow();
    expect(queue.isEmpty()).toBe(true);
  });
});
