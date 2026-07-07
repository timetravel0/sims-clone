import { describe, expect, it } from 'vitest';
import {
  advanceSimulationTime,
  deadlineAfter,
  simulationNow,
} from '../src/core/SimulationTime.js';

describe('simulation time', () => {
  it('uses the persistent timeline and advances only by valid positive deltas', () => {
    const game = { simulationTimeSeconds: 10, tick: 999 };

    expect(simulationNow(game)).toBe(10);
    expect(advanceSimulationTime(game, 2.5)).toBe(12.5);
    expect(advanceSimulationTime(game, -1)).toBe(12.5);
    expect(game.simulationTimeSeconds).toBe(12.5);
  });

  it('falls back to legacy ticks and creates non-negative deadlines', () => {
    const legacyGame = { tick: 42 };

    expect(simulationNow(legacyGame)).toBe(42);
    expect(deadlineAfter(legacyGame, 8)).toBe(50);
    expect(deadlineAfter(legacyGame, -8)).toBe(42);
  });
});
