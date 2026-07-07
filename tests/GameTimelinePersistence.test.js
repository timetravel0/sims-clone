import { describe, expect, it } from 'vitest';
import { Game } from '../src/core/Game.js';

describe('game timeline persistence', () => {
  it('restores the monotonic tick used by temporal systems', () => {
    const target = {
      tick: 0,
      clock: {},
      dayNight: null,
      selectedSim: null,
    };
    Game.prototype.restore.call(target, { tick: 4321, clock: { day: 3 } });
    expect(target.tick).toBe(4321);
  });

  it('removes a dead sim without replacing the shared roster array', () => {
    const dead = { id: 'dead', name: 'Dead' };
    const living = { id: 'living', name: 'Living' };
    const roster = [dead, living];
    const marked = [];
    const removedCareers = [];
    const target = {
      sims: roster,
      selectedSim: dead,
      population: { markDead: id => marked.push(id) },
      careerSystem: { remove: id => removedCareers.push(id) },
      _despawnSim(sim) {
        this.sims.splice(this.sims.indexOf(sim), 1);
        this.selectedSim = this.sims[0] ?? null;
      },
    };

    expect(Game.prototype._handleSimDeath.call(target, {
      simId: dead.id, simName: dead.name, cause: 'old_age',
    })).toBe(true);
    expect(target.sims).toBe(roster);
    expect(target.sims).toEqual([living]);
    expect(marked).toEqual([dead.id]);
    expect(removedCareers).toEqual([dead.id]);
  });
});
