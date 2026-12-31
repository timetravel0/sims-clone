import { describe, it, expect } from 'vitest';
import { RESIDENT_NAMES, suggestName } from '../src/config/residentNames.js';
import * as population from '../src/config/defaultPopulation.js';

describe('suggested names', () => {
  it('follow the gender and are never taken while one is free', () => {
    for (const [gender, pool] of [['♂ Male', 'male'], ['♀ Female', 'female'], ['⚧ Other', 'other']]) {
      const taken = [];
      for (let i = 0; i < RESIDENT_NAMES[pool].length; i++) taken.push(suggestName(gender, taken));
      expect([...taken].sort()).toEqual([...RESIDENT_NAMES[pool]].sort());
      expect(RESIDENT_NAMES[pool]).toContain(suggestName(gender, taken));   // all used: still a name
    }
  });

  it('are not those of the visitors', () => {
    const text = JSON.stringify(population);
    for (const name of Object.values(RESIDENT_NAMES).flat()) expect(text).not.toContain(`"name":"${name}"`);
  });
});
