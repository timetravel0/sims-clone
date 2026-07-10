import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { World } from '../src/world/World.js';

class FakeScene { add() {} remove() {} }

// Root cause (found via HeadlessRuntime instrumentation while chasing repeated
// "[UseObject] X is not adjacent to Y" spam): World.isCellOccupied() excludes
// sims that are `_atWork` but not sims that are `_outing`. Every other
// household-membership check in the codebase (SimBrain, SocialAction,
// SimulationScheduler, VisitorSystem, ...) excludes both. An outing sim's
// worldX/worldZ are frozen at whatever they were when they left (the
// off-lot transition only releases their cell *reservation*, not this
// proximity check), so they become a permanent phantom blocker at that cell.
// Sim._blockerAt() (the deadlock "phase through" escape valve) *does*
// exclude `_outing`, so it never recognises this phantom as a passable
// blocker — any path routing through that cell blocks for the full 2.5s
// giveup window, abandons silently, and the planner retries the same route
// next tick, forever, until the outing sim returns.
describe('World.isCellOccupied excludes off-lot sims (outing, not just at work)', () => {
  let world;
  beforeEach(() => { world = new World(new FakeScene()); });
  afterEach(() => { delete globalThis.window; });

  it('does not treat an outing sim as occupying its frozen last position', () => {
    globalThis.window = {
      _game: {
        sims: [{ id: 'sim_1', _atWork: false, _outing: true, worldX: 10, worldZ: 13 }],
      },
    };
    expect(world.isCellOccupied(10, 13)).toBe(false);
  });

  it('still treats an on-lot sim as occupying its cell (control case)', () => {
    globalThis.window = {
      _game: {
        sims: [{ id: 'sim_1', _atWork: false, _outing: false, worldX: 10, worldZ: 13 }],
      },
    };
    expect(world.isCellOccupied(10, 13)).toBe(true);
  });

  it('still excludes an at-work sim (existing behaviour, unchanged)', () => {
    globalThis.window = {
      _game: {
        sims: [{ id: 'sim_1', _atWork: true, _outing: false, worldX: 10, worldZ: 13 }],
      },
    };
    expect(world.isCellOccupied(10, 13)).toBe(false);
  });
});
