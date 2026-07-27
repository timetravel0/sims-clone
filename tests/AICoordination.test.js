import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { bus } from '../src/core/EventBus.js';
import { GameContext } from '../src/core/GameContext.js';
import { SimNeeds } from '../src/entities/SimNeeds.js';
import { World } from '../src/world/World.js';
import { WaitForResourceAction } from '../src/ai/WaitForResourceAction.js';
import { HouseholdPlanner } from '../src/systems/HouseholdPlanner.js';
import { memorySystem } from '../src/systems/MemorySystem.js';
import { ExperientialBias } from '../src/ai/ExperientialBias.js';
import { SocialLearning } from '../src/ai/SocialLearning.js';
import { SocialAction } from '../src/ai/SocialAction.js';
import { budgetSystem } from '../src/systems/BudgetSystem.js';

class FakeScene {
  add() {}
  remove() {}
}

function sim(id, overrides = {}) {
  const needs = new SimNeeds({});
  return {
    id,
    name: id,
    gx: 2,
    gz: 2,
    worldX: 2,
    worldZ: 2,
    isMoving: false,
    personality: {
      ambitious: 0,
      nice: 0,
      outgoing: 0,
      playful: 0,
      neurotic: 0,
    },
    needs,
    mesh: { visible: true },
    showBubble() {},
    brain: { setHouseholdDirective() {} },
    startPath(path, { target } = {}) {
      this.gx = this.worldX = target?.x ?? path.at(-1)?.x ?? this.gx;
      this.gz = this.worldZ = target?.z ?? path.at(-1)?.z ?? this.gz;
      this.isMoving = false;
    },
    ...overrides,
  };
}

function game(world, sims, people = []) {
  return {
    tick: 0,
    clock: { day: 1, hour: 10, weekday: 0 },
    sims,
    world,
    budgetSystem,
    population: {
      isHouseholdMember: () => true,
      householdMembers: () => people,
      getPerson: id => people.find(person => person.id === id) ?? null,
    },
    careerSystem: { getInfo: () => null },
    construction: { _needReason: () => null },
    layoutPlanner: { score: () => ({ issues: [] }) },
    roomDetector: { rooms: [], roomAt: () => ({ type: 'living' }) },
  };
}

describe('AI household coordination', () => {
  beforeEach(() => {
    budgetSystem.reset();
    memorySystem.restore({});
  });

  afterEach(() => {
    bus.clear();
    GameContext.reset();
    memorySystem.restore({});
  });

  it('waits for a critical shared resource and uses it when released', () => {
    const world = new World(new FakeScene());
    const toilet = world.furniture.find(item => item.id === 'toilet');
    const alice = sim('alice');
    const bob = sim('bob');
    alice.needs.decay('bladder', 95);
    const spot = [
      [toilet.gx - 1, toilet.gz],
      [toilet.gx + 1, toilet.gz],
      [toilet.gx, toilet.gz - 1],
      [toilet.gx, toilet.gz + 1],
    ].find(([x, z]) => world.isCellAvailable(x, z, alice.id));
    alice.gx = alice.worldX = spot[0];
    alice.gz = alice.worldZ = spot[1];
    world.reserveFurniture(toilet, bob);
    const affordance = toilet.getAffordancesFor(alice, { ignoreAvailability: true })[0];
    const action = new WaitForResourceAction(alice, world, toilet, 'bladder', affordance);

    action.enter();
    action.update(2);
    expect(action.done).toBe(false);
    expect(world.isFurnitureWaiterTurn(toilet, alice)).toBe(true);

    world.releaseFurniture(toilet, bob);
    action.update(0.1);
    action.update(0.1);
    action.update(4);

    expect(action.succeeded).toBe(true);
    expect(alice.needs.get('bladder')).toBeGreaterThan(5);
    action.exit();
  });

  it('distributes simultaneous repairs according to current workload', () => {
    const world = new World(new FakeScene());
    const sims = [sim('a'), sim('b'), sim('c')];
    for (const id of ['sink', 'toilet', 'fridge']) {
      world.furniture.find(item => item.id === id).applyWear(1000, { source: 'test' });
    }
    const g = game(world, sims);
    GameContext.set(g);
    const planner = new HouseholdPlanner(g);
    g.householdPlanner = planner;
    planner.replan();

    const repairs = planner.assignments.filter(task => task.type === 'repair_object');
    expect(repairs).toHaveLength(3);
    expect(new Set(repairs.map(task => task.assignedSimId)).size).toBe(3);
    planner.dispose();
  });

  it('defers care while its target is away without consuming an attempt', () => {
    const world = new World(new FakeScene());
    const alice = sim('alice', { personality: { nice: 1, outgoing: 1, ambitious: 0, playful: 0, neurotic: 0 } });
    const bob = sim('bob');
    const person = {
      id: 'bob',
      name: 'bob',
      dead: false,
      health: { state: 'ill', severity: 0.8 },
    };
    const g = game(world, [alice, bob], [person]);
    GameContext.set(g);
    const planner = new HouseholdPlanner(g);
    g.householdPlanner = planner;
    planner.replan();
    const task = planner.assignments.find(item => item.type === 'care_sick');
    const caregiver = g.sims.find(member => member.id === task.assignedSimId);
    bob._outing = true;

    expect(planner.actionsForAssignment(caregiver, task)).toEqual([]);
    expect(planner.assignments.find(item => item.id === task.id)).toMatchObject({
      status: 'waiting',
      attempts: 0,
      waitReason: 'target_temporarily_unavailable',
    });
    planner.dispose();
  });

  it('does not mark a strategic intervention completed when its service defers', () => {
    const world = new World(new FakeScene());
    const alice = sim('alice');
    const person = {
      id: 'alice',
      name: 'alice',
      dead: false,
      health: { state: 'ill', severity: 0.8 },
    };
    const g = game(world, [alice], [person]);
    g.doctor = { book: () => null };
    GameContext.set(g);
    const planner = new HouseholdPlanner(g);
    g.householdPlanner = planner;

    expect(planner.plan()).toBeNull();
    expect(planner.currentPlan.objectives.find(item => item.type === 'treat_illness')?.status)
      .toBe('waiting');
    planner.dispose();
  });

  it('records canonical bus crises in long-term memory', () => {
    bus.emit('need:crisis', { simId: 'alice', need: 'energy', value: 4 });
    expect(memorySystem.of('alice')).toEqual(expect.arrayContaining([
      expect.objectContaining({
        type: 'need_crisis',
        data: { need: 'energy', value: 4 },
      }),
    ]));
  });

  it('stores observed object learning under the affordance key the planner reads', () => {
    const observer = sim('observer');
    const actor = sim('actor', { gx: 3, gz: 2 });
    const bias = new ExperientialBias(observer.id);
    const learning = new SocialLearning(observer, bias);
    GameContext.set({ sims: [observer, actor] });

    bus.emit('sim:objectUsed', {
      actorId: actor.id,
      furnitureType: 'tv',
      moodDelta: 12,
      affordance: { verb: 'watch_tv' },
    });

    expect(bias.get({ verb: 'watch_tv', target: { id: 'tv' } })).toBeGreaterThan(0);
    learning.destroy();
    bias.destroy();
  });

  it('reserves both participants for the duration of a social action', () => {
    const world = new World(new FakeScene());
    const alice = sim('alice', { gx: 5, gz: 5, worldX: 5, worldZ: 5 });
    const bob = sim('bob', { gx: 6, gz: 5, worldX: 6, worldZ: 5 });
    GameContext.set({ sims: [alice, bob], world });
    const action = new SocialAction(alice, bob, world, 'chat');

    action.enter();
    expect(alice._socialEngagedWith).toBe('bob');
    expect(bob._socialEngagedWith).toBe('alice');
    expect(alice._socialActing).toBe(true);

    action.exit();
    expect(alice._socialEngagedWith).toBeNull();
    expect(bob._socialEngagedWith).toBeNull();
    expect(alice._socialActing).toBe(false);
  });
});
