import { afterEach, describe, expect, it, vi } from 'vitest';
import { Game } from '../src/core/Game.js';
import { SimulationScheduler } from '../src/core/SimulationScheduler.js';
import { bus } from '../src/core/EventBus.js';
import { memorySystem } from '../src/systems/MemorySystem.js';
import { skillSystem } from '../src/systems/SkillSystem.js';

function runtimeStub({ day = 0, totalDays = day } = {}) {
  const calls = [];
  const system = name => ({ update: () => calls.push(name) });
  const game = {
    clock: { paused: false, speed: 1, hour: 8, day, weekday: day % 7 },
    tick: 0,
    simulationTimeSeconds: 0,
    dayNight: {
      time: 0.35,
      totalDays,
      update: () => calls.push('dayNight'),
    },
    sims: [],
    experimentLogger: system('experimentLogger'),
    _narrative: system('narrative'),
    world: system('world'),
    ageSystem: system('age'),
    healthSystem: system('health'),
    doctor: system('doctor'),
    careerSystem: system('career'),
    scheduleSystem: system('schedule'),
    partySystem: system('party'),
    socialDynamics: system('socialDynamics'),
    population: system('population'),
    offLotSimulation: system('offLot'),
    visitorSystem: system('visitors'),
    autonomousShopping: system('shopping'),
    layoutPlanner: system('layout'),
    sessionLog: system('sessionLog'),
    _weather: {
      update: () => calls.push('weather'),
      getMoodDeltas: () => ({}),
    },
    roomDetector: { moodBonusAt: () => 0 },
    _moodEngine: { compute: () => 0, getMoodLabel: () => '' },
    _emoteRenderer: system('emotes'),
  };
  game._simulationScheduler = new SimulationScheduler(game);
  return { calls, game };
}

describe('browser runtime composition', () => {
  afterEach(() => vi.restoreAllMocks());

  it('updates simulation systems in the established order', () => {
    const { game, calls } = runtimeStub();
    vi.spyOn(memorySystem, 'update').mockImplementation(() => calls.push('memory'));
    vi.spyOn(skillSystem, 'update').mockImplementation(() => calls.push('skills'));

    Game.prototype._update.call(game, 0.05);

    expect(calls).toEqual([
      'dayNight',
      'memory',
      'experimentLogger',
      'narrative',
      'world',
      'age',
      'health',
      'doctor',
      'career',
      'schedule',
      'party',
      'socialDynamics',
      'population',
      'offLot',
      'visitors',
      'shopping',
      'layout',
      'sessionLog',
      'weather',
      'skills',
      'emotes',
    ]);
  });

  it('emits clock:dayChanged exactly once when the browser crosses midnight', () => {
    const { game } = runtimeStub({ day: 0, totalDays: 1 });
    vi.spyOn(memorySystem, 'update').mockImplementation(() => {});
    vi.spyOn(skillSystem, 'update').mockImplementation(() => {});
    const days = [];
    const off = bus.on('clock:dayChanged', ({ day }) => days.push(day));

    Game.prototype._update.call(game, 0.05);
    Game.prototype._update.call(game, 0.05);
    off();

    expect(days).toEqual([1]);
  });

  it('advances the persistent timeline using the selected speed', () => {
    const { game } = runtimeStub();
    game.clock.speed = 4;
    vi.spyOn(memorySystem, 'update').mockImplementation(() => {});
    vi.spyOn(skillSystem, 'update').mockImplementation(() => {});

    Game.prototype._update.call(game, 0.5);

    expect(game.simulationTimeSeconds).toBe(2);
    expect(game.tick).toBe(1);
  });

  it('starts autosave only after a loaded state has been restored', () => {
    const calls = [];
    const target = {
      _init: () => calls.push('init'),
      restore: () => calls.push('restore'),
      _startAutoSave: () => calls.push('autosave'),
    };

    Game.prototype._startFromSave.call(target, {
      householdName: 'Loaded',
      state: { sims: [{ id: 's', name: 'Saved', personality: {} }] },
    });

    expect(calls).toEqual(['init', 'restore', 'autosave']);
  });
});
