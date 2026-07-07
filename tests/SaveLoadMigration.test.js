import { describe, expect, it } from 'vitest';
import { SaveLoad } from '../src/systems/SaveLoad.js';

function adapterWith(data) {
  return {
    readSlot: async () => data,
    hasSlot: async () => !!data,
  };
}

describe('save format migration', () => {
  it('migrates v2 saves to the current timeline format', async () => {
    const save = {
      _version: 2,
      state: { tick: 321, clock: { day: 2 }, population: { people: [] } },
    };
    const load = new SaveLoad({}, adapterWith(save));

    const migrated = await load.readSlot(0);

    expect(migrated._version).toBe(3);
    expect(migrated.state.simulationTimeSeconds).toBe(321);
    expect(save._version).toBe(2);
  });

  it('rejects saves produced by an unsupported future version', async () => {
    const load = new SaveLoad({}, adapterWith({ _version: 99, state: {} }));
    expect(await load.readSlot(0)).toBeNull();
  });
});
