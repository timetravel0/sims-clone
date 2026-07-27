import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { bus } from '../src/core/EventBus.js';
import { GameContext } from '../src/core/GameContext.js';
import { Furniture } from '../src/entities/Furniture.js';
import { HouseholdPlanner } from '../src/systems/HouseholdPlanner.js';
import { budgetSystem } from '../src/systems/BudgetSystem.js';
import { World } from '../src/world/World.js';
import { CookMealAction } from '../src/ai/CookMealAction.js';

class FakeScene {
  add() {}
  remove() {}
}

function sim(id = 'alice') {
  return {
    id,
    name: 'Alice',
    gx: 0,
    gz: 0,
    worldX: 0,
    worldZ: 0,
    isMoving: false,
    personality: { ambitious: 0.9, nice: 0.5, playful: 0, neurotic: 0 },
    needs: {
      get: () => 100,
      getAll: () => ({
        hunger: 100,
        energy: 100,
        bladder: 100,
        hygiene: 100,
        fun: 100,
        social: 100,
        comfort: 100,
      }),
    },
    brain: { setHouseholdDirective() {} },
    startPath(path, { target } = {}) {
      this.gx = this.worldX = target?.x ?? path.at(-1)?.x ?? this.gx;
      this.gz = this.worldZ = target?.z ?? path.at(-1)?.z ?? this.gz;
      this.isMoving = false;
    },
  };
}

function gameFor(world, member) {
  return {
    clock: { day: 2, hour: 10, weekday: 1 },
    tick: 20,
    sims: [member],
    world,
    budgetSystem,
    population: {
      isHouseholdMember: () => true,
      householdMembers: () => [],
    },
    construction: { _needReason: () => null },
    layoutPlanner: { score: () => ({ issues: [] }) },
    roomDetector: { rooms: [], roomAt: () => ({ type: 'kitchen' }) },
  };
}

describe('furniture wear and autonomous repairs', () => {
  beforeEach(() => budgetSystem.reset());
  afterEach(() => {
    bus.clear();
    GameContext.reset();
  });

  it('breaks a worn object and makes it unavailable to normal interactions', () => {
    const sink = new Furniture({ id: 'sink', gx: 2, gz: 2, condition: 1 });
    const brokenEvents = [];
    bus.on('household:objectBroken', event => brokenEvents.push(event));

    expect(sink.applyWear(2, { simId: 'alice', source: 'wash' })).toBe(true);
    expect(sink).toMatchObject({ broken: true, condition: 0, uses: 1 });
    expect(sink.getAffordancesFor({ id: 'alice' })).toEqual([]);
    expect(brokenEvents[0]).toMatchObject({
      instanceId: sink.instanceId,
      objectId: 'sink',
      simId: 'alice',
      conditionBefore: 1,
      conditionAfter: 0,
    });
  });

  it('persists the identity, wear and broken state through a world save', () => {
    const world = new World(new FakeScene());
    const fridge = world.furniture.find(item => item.id === 'fridge');
    fridge.applyWear(1000, { source: 'test' });
    const saved = world.serialiseFurniture();

    const restored = new World(new FakeScene());
    restored.restoreFurniture(saved);
    const loadedFridge = restored.furniture.find(item => item.instanceId === fridge.instanceId);

    expect(loadedFridge).toMatchObject({
      id: 'fridge',
      instanceId: fridge.instanceId,
      broken: true,
      condition: 0,
      uses: 1,
    });
  });

  it('assigns the exact broken instance and verifies a paid physical repair', () => {
    const alice = sim();
    const world = new World(new FakeScene());
    const sink = world.furniture.find(item => item.id === 'sink');
    sink.applyWear(1000, { source: 'test' });
    const spot = [
      [sink.gx - 1, sink.gz],
      [sink.gx + 1, sink.gz],
      [sink.gx, sink.gz - 1],
      [sink.gx, sink.gz + 1],
    ].find(([x, z]) => world.isCellAvailable(x, z, alice.id));
    alice.gx = alice.worldX = spot[0];
    alice.gz = alice.worldZ = spot[1];
    const game = gameFor(world, alice);
    GameContext.set(game);
    const planner = new HouseholdPlanner(game);
    game.householdPlanner = planner;
    planner.replan();

    const task = planner.assignments.find(item => item.type === 'repair_object');
    expect(task).toMatchObject({
      assignedSimId: 'alice',
      targetId: sink.instanceId,
      status: 'pending',
      urgency: 1,
    });

    const fundsBefore = budgetSystem.funds;
    const [action] = planner.actionsForAssignment(alice, task);
    action.enter();
    action.update(5);
    action.exit();

    expect(sink).toMatchObject({ broken: false, condition: 100 });
    expect(budgetSystem.funds).toBe(fundsBefore - sink.repairCost);
    expect(budgetSystem.ledger.at(-1)).toMatchObject({
      reason: 'repair',
      item: {
        instanceId: sink.instanceId,
        objectId: 'sink',
        simId: 'alice',
        taskId: task.id,
      },
    });
    expect(planner.assignments.find(item => item.id === task.id)).toMatchObject({
      status: 'completed',
      evidence: {
        event: 'household:objectRepaired',
        simId: 'alice',
        targetId: sink.instanceId,
        objectId: 'sink',
        conditionBefore: 0,
        conditionAfter: 100,
        cost: sink.repairCost,
      },
    });
    planner.dispose();
  });

  it('does not let evidence for a different duplicate satisfy the assignment', () => {
    const alice = sim();
    const world = new World(new FakeScene());
    const sink = world.furniture.find(item => item.id === 'sink');
    sink.applyWear(1000, { source: 'test' });
    const game = gameFor(world, alice);
    GameContext.set(game);
    const planner = new HouseholdPlanner(game);
    game.householdPlanner = planner;
    planner.replan();
    const task = planner.assignments.find(item => item.type === 'repair_object');
    planner.actionsForAssignment(alice, task);

    bus.emit('household:objectRepaired', {
      taskId: task.id,
      simId: 'alice',
      instanceId: 'furniture:some-other-sink',
      objectId: 'sink',
    });

    expect(planner.assignments.find(item => item.id === task.id).status).toBe('in_progress');
    planner.dispose();
  });

  it('aborts cooking at a broken fridge before charging for a meal', () => {
    const alice = sim();
    const fridge = new Furniture({ id: 'fridge', gx: 2, gz: 2, condition: 0, broken: true });
    const world = { furniture: [fridge] };
    const aborted = [];
    bus.on('food:eatAborted', event => aborted.push(event));
    const fundsBefore = budgetSystem.funds;

    const action = new CookMealAction(alice, world, fridge);
    action.enter();

    expect(action.failed).toBe(true);
    expect(action.outcome.reason).toBe('food_source_broken');
    expect(budgetSystem.funds).toBe(fundsBefore);
    expect(aborted[0]).toMatchObject({
      simId: 'alice',
      reason: 'food_source_broken',
    });
  });
});
