import { describe, it, expect } from 'vitest';
import { OffLotSimulationSystem } from '../src/systems/OffLotSimulationSystem.js';
import { SimNeeds } from '../src/entities/SimNeeds.js';

// A meal out must substantially feed a Sim (2026-06-25). At +35 they returned still
// half-hungry and slid back into the starvation zone; a real meal fills toward full.
function makeSim() {
  const needs = new SimNeeds({});
  needs.decay('hunger', 80); // hunger 100 → 20
  return { id: 's', name: 'S', needs, showBubble() {} };
}

describe('meal out fills the Sim', () => {
  it('restores hunger well past half (≈full), not a token amount', () => {
    const sim = makeSim();
    const game = { sims: [sim], tick: 0, clock: { hour: 12 },
      population: { offLotPeople: () => [], isHouseholdMember: () => true } };
    const sys = new OffLotSimulationSystem(game);
    sys.forceOuting(sim, 'meal_out');
    sys._endOuting(sim);
    expect(sim.needs.get('hunger')).toBeGreaterThanOrEqual(90); // 20 + 75, capped 100
  });

  it('keeps the population record as the canonical outing state', () => {
    const sim = makeSim();
    const person = { id: sim.id, offLotState: 'home', offLotReason: null, offLotStateUntilTick: 0 };
    const population = {
      offLotPeople: () => [],
      isHouseholdMember: () => true,
      setOuting: (_id, next) => Object.assign(person, {
        offLotState: next.state,
        offLotReason: next.reason,
        offLotDestination: next.destination ?? null,
        offLotStateUntilTick: next.untilTick,
      }),
    };
    const game = { sims: [sim], tick: 20, clock: { hour: 12 }, population };
    const sys = new OffLotSimulationSystem(game);

    sys.forceOuting(sim, 'meal_out');
    expect(person.offLotState).toBe('outing');
    expect(person.offLotReason).toBe('meal_out');
    expect(person.offLotStateUntilTick).toBe(sim._outingUntilTick);

    sys._endOuting(sim);
    expect(person.offLotState).toBe('home');
    expect(person.offLotReason).toBeNull();
    expect(person.offLotStateUntilTick).toBe(0);
  });
});
