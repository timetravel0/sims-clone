import { describe, it, expect, afterEach } from 'vitest';
import { AutonomousShoppingSystem } from '../src/systems/AutonomousShoppingSystem.js';
import { ObjectRegistry } from '../src/systems/ObjectRegistry.js';

const systems = [];
afterEach(() => {
  for (const system of systems.splice(0)) system.dispose();
});

function sim(id, needs = {}, gx = 1, gz = 1) {
  const values = {
    hunger: 100, energy: 100, bladder: 100, hygiene: 100,
    comfort: 100, fun: 100, social: 100, room: 100,
    ...needs,
  };
  return {
    id, name: id, gx, gz, worldX: gx, worldZ: gz,
    personality: {},
    needs: { getAll: () => ({ ...values }) },
  };
}

function tilemap(width = 9, height = 9, furniture = []) {
  return {
    width,
    height,
    get(x, z) {
      if (x <= 0 || z <= 0 || x >= width - 1 || z >= height - 1) return 1;
      return furniture.some(f => !f.overhead && f.gx === x && f.gz === z) ? 2 : 0;
    },
    isWalkable(x, z) { return this.get(x, z) === 0; },
  };
}

function gameWith({ sims = [sim('s1')], furniture = [], funds = 20_000 } = {}) {
  const tm = tilemap(9, 9, furniture);
  const budget = {
    funds,
    debits: [],
    debit(amount) {
      if (amount > this.funds) return false;
      this.funds -= amount;
      this.debits.push(amount);
      return true;
    },
    credit(amount) { this.funds += amount; },
  };
  return {
    tick: 0,
    sims,
    buildMode: { active: false },
    population: { isHouseholdMember: () => true },
    budgetSystem: budget,
    world: {
      furniture,
      tilemap: tm,
      wallManager: { isPassable: () => true },
      entryPoints: [{ insideGx: 1, insideGz: 1, spawnGx: 1, spawnGz: 1 }],
      isCellAvailable: (x, z) => tm.isWalkable(x, z),
      placeFurniture: () => true,
    },
  };
}

function systemFor(game) {
  const system = new AutonomousShoppingSystem(game);
  systems.push(system);
  return system;
}

describe('autonomous shopping invariants', () => {
  it('never lets chronic crisis bypass the exact duplicate hard cap', () => {
    const household = Array.from({ length: 10 }, (_, i) => sim(`s${i}`, { bladder: 0 }, 1 + (i % 2), 1));
    const furniture = Array.from({ length: 3 }, (_, i) => ({
      id: 'toilet', needTarget: 'bladder', gx: i + 3, gz: 4,
    }));
    const system = systemFor(gameWith({ sims: household, furniture }));
    system._crisis.set('bladder', 20);

    const toilets = system._rankCandidates(household, household[0])
      .filter(candidate => candidate.def.id === 'toilet');

    expect(toilets).toHaveLength(0);
  });

  it('caps equivalent functional capacity even when object ids differ', () => {
    const household = [sim('a', { bladder: 0 }), sim('b', { bladder: 0 }), sim('c', { bladder: 0 })];
    const furniture = [
      { id: 'toilet', needTarget: 'bladder', gx: 3, gz: 4 },
      { id: 'bidet', needTarget: 'bladder', gx: 5, gz: 4 },
    ];
    const system = systemFor(gameWith({ sims: household, furniture }));
    system._crisis.set('bladder', 20);

    const candidates = system._rankCandidates(household, household[0]);

    expect(candidates.some(candidate => candidate.def.needTarget === 'bladder')).toBe(false);
  });

  it('does not confuse a secondary utility bonus with the primary function', () => {
    // Bed and toilet both expose a small autonomy utility, but a bed is not
    // bladder capacity and must not consume the toilet functional cap.
    const furniture = [{ id: 'bed', needTarget: 'energy', gx: 4, gz: 4 }];
    const system = systemFor(gameWith({ furniture }));

    expect(system._equivalentFurniture(ObjectRegistry.get('toilet'))).toHaveLength(0);
  });

  it('treats the recent-purchase cooldown as a gate rather than a score penalty', () => {
    const household = Array.from({ length: 10 }, (_, i) => sim(`s${i}`, { bladder: 0 }));
    const furniture = [{ id: 'toilet', needTarget: 'bladder', gx: 4, gz: 4 }];
    const system = systemFor(gameWith({ sims: household, furniture }));
    system._crisis.set('bladder', 20);
    system._recent.set('toilet', 420);

    expect(system._rankCandidates(household, household[0]).some(c => c.def.id === 'toilet')).toBe(false);
  });

  it('consumes served crisis pressure after a successful intervention', () => {
    const system = systemFor(gameWith());
    system._crisis.set('bladder', 12);
    system._crisis.set('hunger', 7);

    system._consumeCrisis(ObjectRegistry.get('toilet'));

    expect(system._crisis.has('bladder')).toBe(false);
    expect(system._crisis.get('hunger')).toBe(7);
  });

  it('does not spend through the household reserve', () => {
    const game = gameWith({ funds: 1_500 });
    const system = systemFor(game);
    system._rankCandidates = () => [{
      def: ObjectRegistry.get('toilet'), cost: 700, score: 100, reasonNeed: 'bladder',
    }];
    system._findPlacementFor = () => ({ gx: 4, gz: 4 });

    system._considerPurchase();

    expect(game.budgetSystem.debits).toHaveLength(0);
    expect(game.budgetSystem.funds).toBe(1_500);
  });

  it('rejects a placement that removes the final approach to existing furniture', () => {
    const furniture = [
      { id: 'toilet', gx: 3, gz: 3 },
      ...[[2, 2], [4, 2], [2, 3], [4, 3], [2, 4], [3, 4], [4, 4]]
        .map(([gx, gz], i) => ({ id: `blocker_${i}`, gx, gz })),
    ];
    const system = systemFor(gameWith({ sims: [sim('s', {}, 1, 1)], furniture }));

    expect(system._preservesFurnitureAccess(3, 2)).toBe(false);
  });

  it('rejects placement when the local 5x5 area exceeds its furniture budget', () => {
    const furniture = [
      [2, 2], [3, 2], [4, 2], [2, 3], [4, 3], [2, 4], [3, 4],
    ].map(([gx, gz], i) => ({ id: `item_${i}`, gx, gz }));
    const system = systemFor(gameWith({ furniture }));

    expect(system._wouldExceedLocalDensity(4, 4)).toBe(true);
  });
});
