import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { bus } from '../src/core/EventBus.js';
import { GameContext } from '../src/core/GameContext.js';
import { budgetSystem } from '../src/systems/BudgetSystem.js';
import { HouseholdPlanner } from '../src/systems/HouseholdPlanner.js';
import { World } from '../src/world/World.js';

class FakeScene {
  add() {}
  remove() {}
}

function member(id = 'alice') {
  return {
    id,
    name: 'Alice',
    gx: 0,
    gz: 0,
    worldX: 0,
    worldZ: 0,
    isMoving: false,
    personality: {
      ambitious: 0.8,
      nice: 0.7,
      outgoing: 0.2,
      playful: 0,
      neurotic: 0,
    },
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
    brain: {
      setHouseholdDirective(value) { this.directive = value; },
    },
    startPath(path, { target } = {}) {
      this.gx = target?.x ?? path.at(-1)?.x ?? this.gx;
      this.gz = target?.z ?? path.at(-1)?.z ?? this.gz;
      this.worldX = this.gx;
      this.worldZ = this.gz;
      this.isMoving = false;
    },
  };
}

function gameWithDirtyKitchen(sim) {
  const world = new World(new FakeScene());
  world.soilKitchen(2);
  const sink = world.furniture.find(item => item.id === 'sink');
  const spot = [
    [sink.gx - 1, sink.gz],
    [sink.gx + 1, sink.gz],
    [sink.gx, sink.gz - 1],
    [sink.gx, sink.gz + 1],
  ].find(([x, z]) => world.isCellAvailable(x, z, sim.id));
  sim.gx = sim.worldX = spot[0];
  sim.gz = sim.worldZ = spot[1];
  return {
    clock: { day: 4, hour: 12, weekday: 3 },
    tick: 50,
    sims: [sim],
    world,
    budgetSystem: {
      funds: 5000,
      summary: () => ({
        avgDailyIncome: 0,
        avgDailyExpense: 0,
        transactionCount: 0,
        observedDays: 0,
        byReason: {},
      }),
      forecast: () => ({
        projectedExpenses: 0,
        projectedNet: 0,
        confidence: 0,
      }),
    },
    population: {
      isHouseholdMember: () => true,
      householdMembers: () => [],
    },
    construction: { _needReason: () => null },
    layoutPlanner: { score: () => ({ issues: [] }) },
    roomDetector: { rooms: [], roomAt: () => ({ type: 'kitchen' }) },
  };
}

describe('BudgetSystem transaction ledger', () => {
  beforeEach(() => budgetSystem.reset());
  afterEach(() => GameContext.reset());

  it('forecasts from actual daily income and expense transactions', () => {
    const game = { clock: { day: 1, hour: 9 }, tick: 1 };
    GameContext.set(game);
    budgetSystem.credit(100, 'salary');
    budgetSystem.debit(30, 'meal', { simId: 'alice' });
    game.clock.day = 2;
    game.clock.hour = 18;
    game.tick = 2;
    budgetSystem.debit(20, 'utilities');

    const summary = budgetSystem.summary(2, 2);
    expect(summary.income).toBe(100);
    expect(summary.expenses).toBe(50);
    expect(summary.net).toBe(50);
    expect(summary.avgDailyIncome).toBe(50);
    expect(summary.avgDailyExpense).toBe(25);
    expect(summary.byReason).toEqual({
      salary: 100,
      meal: -30,
      utilities: -20,
    });
    expect(budgetSystem.forecast(7, 2)).toMatchObject({
      projectedIncome: 233,
      projectedExpenses: 117,
      projectedNet: 117,
      basedOnTransactions: 3,
    });
  });

  it('persists transaction evidence as part of the budget save state', () => {
    GameContext.set({ clock: { day: 3, hour: 14 }, tick: 20 });
    budgetSystem.debit(75, 'repair', { objectId: 'sink' });
    const state = budgetSystem.serialise();
    budgetSystem.reset();
    budgetSystem.restore(state);

    expect(budgetSystem.funds).toBe(state.funds);
    expect(budgetSystem.ledger).toHaveLength(1);
    expect(budgetSystem.ledger[0]).toMatchObject({
      day: 3,
      hour: 14,
      tick: 20,
      delta: -75,
      reason: 'repair',
      item: { objectId: 'sink' },
    });
  });
});

describe('verifiable household assignments', () => {
  afterEach(() => {
    bus.clear();
    GameContext.reset();
  });

  it('completes Alice’s chore only after her world action produces evidence', () => {
    const alice = member();
    const game = gameWithDirtyKitchen(alice);
    GameContext.set(game);
    const planner = new HouseholdPlanner(game);
    game.householdPlanner = planner;
    planner.replan();

    const task = planner.getAssignmentFor(alice);
    expect(task).toMatchObject({
      type: 'clean_kitchen',
      assignedSimId: 'alice',
      deadlineDay: 4,
      deadlineHour: 20,
      status: 'pending',
    });

    // An event by somebody else cannot satisfy Alice's assignment.
    bus.emit('household:dishesWashed', {
      taskId: task.id,
      simId: 'bob',
      dishesBefore: 2,
      hygieneBefore: 88,
      hygieneAfter: 100,
    });
    expect(planner.assignments.find(item => item.id === task.id)?.status).toBe('pending');

    const [action] = planner.actionsForAssignment(alice, task);
    expect(planner.assignments.find(item => item.id === task.id)?.status).toBe('in_progress');
    action.enter();
    action.update(3);
    action.exit();

    const completed = planner.assignments.find(item => item.id === task.id);
    expect(completed.status).toBe('completed');
    expect(completed.evidence).toMatchObject({
      event: 'household:dishesWashed',
      simId: 'alice',
      dishesBefore: 2,
      hygieneAfter: 100,
    });
    expect(game.world.dirtyDishes).toBe(0);
    expect(game.world.kitchenHygiene).toBe(100);
    planner.dispose();
  });

  it('records a missed deadline as overdue while keeping the task executable', () => {
    const alice = member();
    const game = gameWithDirtyKitchen(alice);
    GameContext.set(game);
    const planner = new HouseholdPlanner(game);
    game.householdPlanner = planner;
    planner.replan();
    const task = planner.getAssignmentFor(alice);

    game.clock.hour = 21;
    const overdue = planner.getAssignmentFor(alice);
    expect(overdue.id).toBe(task.id);
    expect(overdue.status).toBe('overdue');
    expect(planner.actionsForAssignment(alice, overdue)).toHaveLength(1);
    planner.dispose();
  });

  it('assigns a family meal to the cook and requires that cook’s food evidence', () => {
    const alice = member('alice');
    const bob = member('bob');
    alice.needs.get = key => key === 'hunger' ? 45 : 100;
    bob.needs.get = key => key === 'hunger' ? 40 : 100;
    const game = gameWithDirtyKitchen(alice);
    game.world.dirtyDishes = 0;
    game.world.kitchenHygiene = 100;
    game.world.kitchenClutter = 0;
    game.sims = [alice, bob];
    GameContext.set(game);
    const planner = new HouseholdPlanner(game);
    game.householdPlanner = planner;
    planner.replan();

    const task = planner.assignments.find(item => item.type === 'prepare_meal');
    expect(task).toBeTruthy();
    const cook = game.sims.find(sim => sim.id === task.assignedSimId);
    const [action] = planner.actionsForAssignment(cook, task);
    expect(action.label).toBe('CookMeal');
    expect(action._householdTaskId).toBe(task.id);

    bus.emit('food:cooked', {
      taskId: task.id,
      simId: cook.id === 'alice' ? 'bob' : 'alice',
      recipe: 'salad',
      quality: 'normal',
    });
    expect(planner.assignments.find(item => item.id === task.id).status).toBe('in_progress');

    bus.emit('food:cooked', {
      taskId: task.id,
      simId: cook.id,
      recipe: 'salad',
      quality: 'normal',
    });
    expect(planner.assignments.find(item => item.id === task.id)).toMatchObject({
      status: 'completed',
      evidence: {
        event: 'food:cooked',
        simId: cook.id,
        recipe: 'salad',
        quality: 'normal',
      },
    });
    planner.dispose();
  });

  it('verifies care only when the caregiver comforts the assigned sick member', () => {
    const alice = member('alice');
    const bob = member('bob');
    const game = gameWithDirtyKitchen(alice);
    game.world.dirtyDishes = 0;
    game.world.kitchenHygiene = 100;
    game.world.kitchenClutter = 0;
    game.sims = [alice, bob];
    game.population.householdMembers = () => [{
      id: 'bob',
      name: 'Bob',
      health: { state: 'ill', severity: 0.8 },
      dead: false,
    }];
    GameContext.set(game);
    const planner = new HouseholdPlanner(game);
    game.householdPlanner = planner;
    planner.replan();

    const task = planner.assignments.find(item => item.type === 'care_sick');
    const caregiver = game.sims.find(sim => sim.id === task.assignedSimId);
    const [action] = planner.actionsForAssignment(caregiver, task);
    expect(action._type).toBe('comfort');

    bus.emit('social:interaction', {
      taskId: task.id,
      idA: caregiver.id,
      idB: 'someone_else',
      type: 'comfort',
      accepted: true,
    });
    expect(planner.assignments.find(item => item.id === task.id).status).toBe('in_progress');

    bus.emit('social:interaction', {
      taskId: task.id,
      idA: caregiver.id,
      idB: 'bob',
      type: 'comfort',
      accepted: true,
    });
    expect(planner.assignments.find(item => item.id === task.id)).toMatchObject({
      status: 'completed',
      evidence: {
        event: 'social:interaction',
        simId: caregiver.id,
        targetId: 'bob',
        accepted: true,
      },
    });
    planner.dispose();
  });

  it('physically tidies an accumulated preparation area', () => {
    const alice = member();
    const game = gameWithDirtyKitchen(alice);
    game.world.dirtyDishes = 0;
    game.world.kitchenHygiene = 82;
    game.world.kitchenClutter = 4;
    GameContext.set(game);
    const planner = new HouseholdPlanner(game);
    game.householdPlanner = planner;
    planner.replan();

    const task = planner.assignments.find(item => item.type === 'tidy_kitchen');
    expect(task).toBeTruthy();
    const [action] = planner.actionsForAssignment(alice, task);
    action.enter();
    action.update(3);
    action.exit();

    expect(game.world.kitchenClutter).toBe(0);
    expect(planner.assignments.find(item => item.id === task.id)).toMatchObject({
      status: 'completed',
      evidence: {
        event: 'household:kitchenTidied',
        clutterBefore: 4,
      },
    });
    planner.dispose();
  });
});

describe('historical household costing', () => {
  it('uses observed purchase prices and cash-flow instead of fixed future costs', () => {
    const alice = member();
    alice.needs.get = key => key === 'fun' ? 10 : 100;
    const game = gameWithDirtyKitchen(alice);
    game.world.dirtyDishes = 0;
    game.world.kitchenHygiene = 100;
    game.budgetSystem = {
      funds: 5000,
      summary: () => ({
        avgDailyIncome: 120,
        avgDailyExpense: 80,
        transactionCount: 12,
        observedDays: 4,
        byReason: { salary: 480, autonomous_purchase: -900 },
        expenseProfiles: {
          autonomous_purchase: {
            count: 2,
            total: 900,
            average: 450,
            min: 400,
            max: 500,
            last: 500,
          },
        },
      }),
      forecast: () => ({
        projectedIncome: 840,
        projectedExpenses: 560,
        projectedNet: 280,
        confidence: 4 / 7,
      }),
    };
    const planner = new HouseholdPlanner(game);
    const plan = planner.replan();
    const purchase = plan.objectives.find(item => item.type === 'buy_object');

    expect(purchase.cost).toBe(468); // 65% historical mean + 35% latest price
    expect(plan.finances.projectedIncome).toBe(840);
    expect(plan.finances.projectedExpenses).toBe(560);
    expect(plan.finances.basedOnTransactions).toBe(12);
    expect(plan.finances.costProfiles.autonomous_purchase.count).toBe(2);
    planner.dispose();
  });
});
