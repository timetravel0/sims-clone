import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { CookMealAction, } from '../src/ai/CookMealAction.js';
import { findReachableInteractionCell } from '../src/ai/Action.js';
import { World } from '../src/world/World.js';
import { WallManager } from '../src/world/WallManager.js';
import { DEFAULT_HOUSE_WALLS } from '../src/config/defaultScenario.js';
import { HealthSystem }   from '../src/systems/HealthSystem.js';
import { SimNeeds }       from '../src/entities/SimNeeds.js';

// Regression (2026-06-24 log): Sims cooked poor meals repeatedly yet stayed at
// hunger 0 and starved with a reachable fridge. Fixes: a satiety floor on a
// completed meal, and a starvation safety net while a fridge exists.

function hungrySim(id = 's', hunger = 0) {
  const needs = new SimNeeds({});
  needs.decay('hunger', 100 - hunger); // drop to target
  return { id, name: id, needs, _nutrition: 0.6 };
}

describe('CookMealAction satiety floor', () => {
  it('a completed poor meal lifts a starving cook to the satiety floor', () => {
    const sim = hungrySim('cook', 0);
    const world = { furniture: [{ id: 'fridge' }], soilKitchen() {}, kitchenHygiene: 100 };
    const a = new CookMealAction(sim, world);
    // simulate the pipeline state a low-skill, appliance-less cook reaches
    a._cookSkill = 0; a._appliance = null; a._prep = null; a._table = null;
    a._recipe = { id: 'sandwich', label: 'Sandwich', servings: 1 };
    a._finish();
    expect(sim.needs.get('hunger')).toBeGreaterThanOrEqual(75); // not stuck near 0
  });

  it('still tops up additively above the floor for an already-fed cook', () => {
    const sim = hungrySim('cook', 70);
    const world = { furniture: [{ id: 'fridge' }], soilKitchen() {}, kitchenHygiene: 100 };
    const a = new CookMealAction(sim, world);
    a._cookSkill = 0; a._appliance = null; a._prep = null; a._table = null;
    a._recipe = { id: 'sandwich', label: 'Sandwich', servings: 1 };
    a._finish();
    expect(sim.needs.get('hunger')).toBeGreaterThan(75); // 70 + poor gain (30) clamped at 100
  });
});

describe('HealthSystem starvation safety net', () => {
  function makeGame(furniture) {
    const sim = { id: 'p1', name: 'Chiara', needs: new SimNeeds({}), mesh: { visible: true } };
    sim.needs.decay('hunger', 100); // hunger 0
    const person = { id: 'p1', name: 'Chiara', dead: false, health: { state: 'healthy', severity: 0 }, _starveCycles: 24 };
    return {
      tick: 0, sims: [sim],
      world: { furniture },
      population: {
        allPeople: () => [person],
        getPerson: (id) => (id === 'p1' ? person : null),
        deactivatePerson() {},
      },
      _person: person, _sim: sim,
    };
  }

  it('does NOT kill a starving Sim when a fridge exists — feeds instead', () => {
    const g = makeGame([{ id: 'fridge' }]);
    const hs = new HealthSystem(g);
    let died = false;
    import('../src/core/EventBus.js').then(({ bus }) => bus.on('sim:died', () => { died = true; }));
    hs._updatePerson(g._person);            // pushes _starveCycles 24 → 25 (death threshold)
    expect(g._person.dead).toBe(false);     // survived
    expect(g._person._starveCycles).toBe(0); // reset by the emergency feed
    expect(g._sim.needs.get('hunger')).toBeGreaterThan(0);
  });

  it('kills the Sim only when there is no food source at all', () => {
    const g = makeGame([]); // no fridge anywhere
    const hs = new HealthSystem(g);
    hs._updatePerson(g._person);
    expect(g._person.dead).toBe(true);
  });

  it('does not treat a broken fridge as an emergency food source', () => {
    const g = makeGame([{ id: 'fridge', broken: true }]);
    const hs = new HealthSystem(g);
    hs._updatePerson(g._person);
    expect(g._person.dead).toBe(true);
    expect(g._sim.needs.get('hunger')).toBe(0);
  });
});


/**
 * Regression (2026-07-26): a Sim with a full bank account starved while its
 * current action was `CookMeal`, aborting over and over with
 * 'fridge_unreachable'. `findReachableInteractionCell` pathed with other Sims'
 * occupied *and reserved* cells treated as walls, so anyone standing in a
 * doorway made the whole room unreachable — and the hallway floor plan gives
 * each room exactly one doorway. `WalkToAction` already avoided this trap
 * ("other sims are dynamic, blocking on them causes 'No path' when corridors
 * are crowded"); this path had not learnt the same lesson.
 *
 * Measured over five headless seeds: 34-40 'fridge_unreachable' aborts and
 * recurring starvation illness before, zero of either after.
 */
describe('a busy doorway must not make a room unreachable', () => {
  const starterHouse = () => {
    const world = new World(new THREE.Scene());
    const walls = new WallManager(world.scene, world.tilemap);
    world.wallManager = walls;
    walls.restore(DEFAULT_HOUSE_WALLS);
    return world;
  };
  /** Enough of a Sim for the pathing helpers: an id and a grid position. */
  const walker = (id, gx, gz) => ({ id, gx, gz, worldX: gx, worldZ: gz });

  it('reaches the fridge from another room across an empty house', () => {
    const world = starterHouse();
    const fridge = world.furniture.find(f => f.id === 'fridge');
    const sim = walker('sim_hungry', 10, 5);          // living room
    expect(findReachableInteractionCell(sim, world, fridge.gx, fridge.gz)).not.toBeNull();
  });

  it('still reaches the fridge when another Sim holds the kitchen doorway', () => {
    const world = starterHouse();
    const fridge = world.furniture.find(f => f.id === 'fridge');
    const sim = walker('sim_hungry', 10, 5);
    // The kitchen opens onto the hallway through a single door on the x=4|5 edge
    // at z=2. Park a housemate on the hall side of it.
    const blocker = walker('sim_blocker', 5, 2);
    expect(world.reserveCell(5, 2, blocker), 'doorway cell should be reservable').toBe(true);

    const cell = findReachableInteractionCell(sim, world, fridge.gx, fridge.gz);
    expect(cell, 'a housemate in the doorway must not mean "no food"').not.toBeNull();
    // And the chosen cell is a real approach tile for the fridge.
    expect(Math.abs(cell.x - fridge.gx)).toBeLessThanOrEqual(1);
    expect(Math.abs(cell.z - fridge.gz)).toBeLessThanOrEqual(1);
  });

  it('does not hand back a cell that is itself taken', () => {
    const world = starterHouse();
    const fridge = world.furniture.find(f => f.id === 'fridge');
    const sim = walker('sim_hungry', 10, 5);
    const face = fridge.facing();
    const front = { x: fridge.gx + face.dx, z: fridge.gz + face.dz };
    expect(world.reserveCell(front.x, front.z, walker('sim_other', front.x, front.z))).toBe(true);
    const cell = findReachableInteractionCell(sim, world, fridge.gx, fridge.gz);
    // The front tile is spoken for, so it must pick a different approach cell.
    expect(cell && (cell.x !== front.x || cell.z !== front.z)).toBe(true);
  });
});
