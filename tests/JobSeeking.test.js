import { describe, it, expect, beforeEach } from 'vitest';
import { CareerSystem, CAREERS } from '../src/systems/CareerSystem.js';
import { Personality } from '../src/entities/Personality.js';
import { bus } from '../src/core/EventBus.js';

/**
 * Unemployment used to be an absorbing state. The whole career loop in
 * `CareerSystem.update()` sits below an early `continue` for jobless Sims, and
 * the only other route into a career — `_considerCareerChange` — is reachable
 * only from `_endShift`, which requires already having a job. So a Sim who
 * started unemployed (the household creator's default), aged out of being a
 * teen, quit, or was fired never worked again and never sought work.
 */

/** Minimal Sim stand-in: CareerSystem only needs id, name, needs and personality. */
function fakeSim(id, { ambitious = 0 } = {}) {
  return {
    id, name: `Sim ${id}`,
    personality: new Personality({ ambitious }),
    needs: { restore() {}, decay() {}, get: () => 50 },
    emotions: { trigger() {} },
    _atWork: false,
  };
}

/** Runs whole game-days past the system so daily rolls actually get a chance. */
function runDays(system, clock, days, hour = 10) {
  for (let d = 0; d < days; d++) {
    clock.day += 1;
    clock.hour = hour;
    system.update(1);
  }
}

describe('an unemployed Sim looks for work', () => {
  let clock, sims, system;
  beforeEach(() => {
    clock = { hour: 10, day: 0, weekday: 2, paused: false };
    sims = [fakeSim('sim_seek')];
    system = new CareerSystem(sims, clock, null);
  });

  it('starts unemployed when nothing assigns a career', () => {
    expect(system.getState('sim_seek')?.careerId).toBe('unemployed');
  });

  it('finds a job within a working fortnight', () => {
    runDays(system, clock, 14);
    const state = system.getState('sim_seek');
    expect(state.careerId, 'still jobless after 14 days of searching').not.toBe('unemployed');
    expect(CAREERS.some(c => c.id === state.careerId)).toBe(true);
  });

  it('does not job-hunt outside daytime hours', () => {
    runDays(system, clock, 14, 3);       // 3am every day
    expect(system.getState('sim_seek').careerId).toBe('unemployed');
  });

  it('applies at most once per game-day, however many ticks run', () => {
    // Asserted on the event stream rather than an internal counter: `getState`
    // hands back a copy, and the property that matters is that a day of ticks
    // is one opportunity, not hundreds.
    const found = [];
    const off = bus.on('career:jobFound', (e) => found.push(e));
    clock.day = 5; clock.hour = 10;
    for (let i = 0; i < 60; i++) system.update(1);
    off?.();
    expect(found.length).toBeLessThanOrEqual(1);
  });

  it('only ever applies to a real, non-idle career', () => {
    const picks = new Set();
    for (let i = 0; i < 60; i++) {
      const pick = system._bestFittingCareer(sims[0]);
      expect(pick, 'the chooser must always return a career').toBeTruthy();
      expect(pick.id).not.toBe('unemployed');
      picks.add(pick.id);
    }
    // The random term exists so a whole household does not pile into one job.
    expect(picks.size, 'every Sim would choose identically').toBeGreaterThan(1);
  });
});

describe('losing a job is not a life sentence', () => {
  it('lets a fired Sim be re-employed by searching', () => {
    const clock = { hour: 10, day: 0, weekday: 2, paused: false };
    const sims = [fakeSim('sim_fired', { ambitious: 1 })];
    const system = new CareerSystem(sims, clock, null);
    const paid = CAREERS.find(c => c.id !== 'unemployed');
    expect(system.assign('sim_fired', paid.id)).toBe(true);

    expect(system._fire(sims[0])).toBe(true);
    expect(system.getState('sim_fired').careerId).toBe('unemployed');

    runDays(system, clock, 14);
    expect(system.getState('sim_fired').careerId,
      'a fired Sim must be able to find work again').not.toBe('unemployed');
  });
});

describe('minors are not employable', () => {
  it('never gives a teen a job, however long they wait', () => {
    const clock = { hour: 10, day: 0, weekday: 2, paused: false };
    const sims = [fakeSim('sim_teen')];
    // CareerSystem asks the age system for the stage; a teen must be refused.
    const game = { ageSystem: { getStage: () => 'teen' } };
    const system = new CareerSystem(sims, clock, game);
    runDays(system, clock, 30);
    expect(system.getState('sim_teen').careerId).toBe('unemployed');
  });

  it('employs the same Sim once they age up', () => {
    const clock = { hour: 10, day: 0, weekday: 2, paused: false };
    const sims = [fakeSim('sim_grown')];
    let stage = 'teen';
    const system = new CareerSystem(sims, clock, { ageSystem: { getStage: () => stage } });
    runDays(system, clock, 10);
    expect(system.getState('sim_grown').careerId).toBe('unemployed');
    stage = 'youngAdult';                     // birthday
    runDays(system, clock, 14);
    expect(system.getState('sim_grown').careerId,
      'ageing into adulthood should open the job market').not.toBe('unemployed');
  });
});
