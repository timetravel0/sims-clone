import { describe, it, expect } from 'vitest';
import { HouseholdPlanner } from '../src/systems/HouseholdPlanner.js';
import { ScheduleSystem } from '../src/systems/ScheduleSystem.js';

function makeSim(id, personality = {}, needs = {}) {
  const values = {
    hunger: 100,
    energy: 100,
    bladder: 100,
    hygiene: 100,
    fun: 100,
    social: 100,
    comfort: 100,
    ...needs,
  };
  return {
    id,
    name: id,
    personality: {
      ambitious: 0,
      neurotic: 0,
      nice: 0,
      outgoing: 0,
      playful: 0,
      ...personality,
    },
    needs: {
      get: key => values[key] ?? 100,
      getAll: () => ({ ...values }),
    },
    brain: {
      setHouseholdDirective(value) { this.directive = value; },
      suggestFurniture(id) { this.suggestion = id; },
      suggestSocial(_priority, options) { this.socialOptions = options; },
      clearScheduleSuggestion() { this.suggestion = null; },
    },
  };
}

function makeGame({ funds = 5000, sims = [], day = 2, furniture = [] } = {}) {
  return {
    clock: { day, hour: 8, weekday: 0 },
    sims,
    budgetSystem: { funds },
    population: {
      isHouseholdMember: () => true,
      householdMembers: () => [],
    },
    careerSystem: {
      getInfo: simId => ({
        career: { salaryPerDay: simId === 'provider' ? 700 : 140 },
      }),
    },
    world: {
      furniture,
      kitchenHygiene: 100,
    },
    roomDetector: {
      rooms: [
        { id: 1, type: 'bedroom', size: 20 },
        { id: 2, type: 'kitchen', size: 20 },
        { id: 3, type: 'living', size: 20 },
        { id: 4, type: 'bathroom', size: 12 },
      ],
      roomAt: (x) => ({ type: x < 5 ? 'kitchen' : 'bedroom' }),
    },
    construction: { _needReason: () => null },
    layoutPlanner: { score: () => ({ issues: [] }) },
  };
}

describe('HouseholdPlanner long-term coordination', () => {
  it('creates a seven-day plan with finances, roles, routines and room policy', () => {
    const provider = makeSim('provider', { ambitious: 0.9 });
    const carer = makeSim('carer', { nice: 0.9, outgoing: 0.7 });
    const game = makeGame({
      sims: [provider, carer],
      furniture: [
        { id: 'fridge', functionTags: ['food_storage'] },
        { id: 'bed' },
        { id: 'toilet' },
      ],
    });
    const planner = new HouseholdPlanner(game);
    const plan = planner.replan();

    expect(plan.horizonEndDay).toBe(game.clock.day + 7);
    expect(plan.finances.reserveTarget).toBeGreaterThanOrEqual(1600);
    expect(plan.responsibilities.budget).toBe('provider');
    expect(plan.responsibilities.care).toBe('carer');
    expect(plan.roomPolicy.sleep).toBe('bedroom');
    expect(plan.roomPolicy.eat).toBe('kitchen');
    expect(provider.brain.directive.roles).toContain('budget');
    expect(carer.brain.directive.roles).toContain('care');
  });

  it('staggered routines reduce contention but preserve shared family time', () => {
    const sims = [makeSim('a'), makeSim('b'), makeSim('c')];
    const planner = new HouseholdPlanner(makeGame({
      sims,
      furniture: [{ id: 'fridge' }, { id: 'bed' }, { id: 'toilet' }],
    }));
    const routines = planner.replan().routines;

    expect(new Set(Object.values(routines).map(r => r.mealOffset)).size).toBe(3);
    expect(new Set(Object.values(routines).map(r => r.sleepOffset)).size).toBe(3);
    expect(new Set(Object.values(routines).map(r => r.familyHour))).toEqual(new Set([19]));
  });

  it('protects both the reserve and already allocated objectives from incidental spending', () => {
    const planner = new HouseholdPlanner(makeGame({
      funds: 3000,
      sims: [makeSim('a', {}, { fun: 10 })],
    }));
    const plan = planner.replan();
    const floor = plan.finances.reserveTarget + plan.finances.allocatedBudget;

    expect(planner.canSpend(3000 - floor + 1, 'discretionary')).toBe(false);
    expect(planner.canSpend(Math.max(1, 3000 - plan.finances.reserveTarget), 'planned')).toBe(true);
    expect(planner.canSpend(3001, 'essential')).toBe(false);
  });

  it('round-trips the whole planning horizon and reapplies directives', () => {
    const sourceSim = makeSim('a');
    const source = new HouseholdPlanner(makeGame({ sims: [sourceSim] }));
    const original = source.replan();

    const restoredSim = makeSim('a');
    const restored = new HouseholdPlanner(makeGame({ sims: [restoredSim] }));
    restored.restore(source.serialise());

    expect(restored.currentPlan.generatedDay).toBe(original.generatedDay);
    expect(restored.currentPlan.roomPolicy).toEqual(original.roomPolicy);
    expect(restoredSim.brain.directive.horizonEndDay).toBe(original.horizonEndDay);
  });

  it('favours furniture in the room intended for the activity', () => {
    const sim = makeSim('a');
    const planner = new HouseholdPlanner(makeGame({ sims: [sim] }));
    planner.replan();
    const kitchenFridge = {
      targetType: 'furniture',
      target: { id: 'fridge', gx: 2, gz: 2 },
      utility: { hunger: 20 },
    };
    const bedroomFridge = {
      ...kitchenFridge,
      target: { id: 'fridge', gx: 8, gz: 2 },
    };

    expect(planner.scoreAffordance(sim, kitchenFridge))
      .toBeGreaterThan(planner.scoreAffordance(sim, bedroomFridge));
  });
});

describe('ScheduleSystem household policy', () => {
  it('applies meal offsets and creates an overlapping household-only family slot', () => {
    const a = makeSim('a');
    const b = makeSim('b');
    const clock = { hour: 7.1, weekday: 0 };
    const schedule = new ScheduleSystem([a, b], clock);
    schedule.setHouseholdPlan({
      routines: {
        a: { mealOffset: 0, sleepOffset: 0, familyHour: 19 },
        b: { mealOffset: 0.5, sleepOffset: 0.5, familyHour: 19 },
      },
    });

    schedule.update(0);
    expect(schedule.getSlot(a)?.type).toBe('eat');
    expect(schedule.getSlot(b)?.type).not.toBe('eat');

    clock.hour = 19.2;
    schedule.update(0);
    expect(schedule.getSlot(a)?.label).toBe('Family time');
    expect(schedule.getSlot(b)?.label).toBe('Family time');
    expect(a.brain.socialOptions).toEqual({ householdOnly: true });
    expect(b.brain.socialOptions).toEqual({ householdOnly: true });
  });
});
