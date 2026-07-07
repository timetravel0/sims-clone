import { describe, expect, it } from 'vitest';
import { ExperimentLogger } from '../src/systems/ExperimentLogger.js';

describe('experiment event ownership', () => {
  it('identifies events already recorded by the logger', () => {
    expect(ExperimentLogger.handles('career:switched')).toBe(true);
    expect(ExperimentLogger.handles('career:callInSick')).toBe(true);
    expect(ExperimentLogger.handles('career:salary')).toBe(false);
  });
});
