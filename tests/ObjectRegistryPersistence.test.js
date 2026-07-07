import { afterEach, describe, expect, it } from 'vitest';
import { ObjectRegistry } from '../src/systems/ObjectRegistry.js';

describe('custom object registry persistence', () => {
  afterEach(() => ObjectRegistry.clearCustom());

  it('advances generated ids past restored custom ids', () => {
    ObjectRegistry.restoreCustom([{
      id: 'custom_object_999',
      label: 'Restored',
      needTarget: 'fun',
      restoreRate: 5,
    }]);
    const created = ObjectRegistry.registerCustom({ label: 'New object' });
    expect(created.id).toBe('custom_object_1000');
    expect(ObjectRegistry.get('custom_object_999')?.label).toBe('Restored');
  });

  it('rejects custom ids that collide with catalog objects', () => {
    expect(() => ObjectRegistry.registerCustom({ id: 'fridge', label: 'Fake fridge' })).toThrow(/already registered/);
  });

  it('ignores invalid legacy collisions while restoring a save', () => {
    expect(() => ObjectRegistry.restoreCustom([
      { id: 'fridge', label: 'Legacy fake fridge' },
    ])).not.toThrow();
    expect(ObjectRegistry.get('fridge')?.label).not.toBe('Legacy fake fridge');
  });
});
