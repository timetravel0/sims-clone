import { afterEach, describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { Action, UseObjectAction } from '../src/ai/Action.js';
import { ActionQueue } from '../src/ai/ActionQueue.js';
import { CookMealAction } from '../src/ai/CookMealAction.js';
import { ExperientialBias } from '../src/ai/ExperientialBias.js';
import { GoalSystem } from '../src/ai/GoalSystem.js';
import { PersonalityDrift } from '../src/ai/PersonalityDrift.js';
import { SocialAction } from '../src/ai/SocialAction.js';
import { bus } from '../src/core/EventBus.js';
import { GameContext } from '../src/core/GameContext.js';
import { SimNeeds } from '../src/entities/SimNeeds.js';
import { ScheduleSystem } from '../src/systems/ScheduleSystem.js';
import { budgetSystem } from '../src/systems/BudgetSystem.js';
import { World } from '../src/world/World.js';

function personality() {
  return {
    outgoing: 0, neurotic: 0, playful: 0, nice: 0, ambitious: 0,
    serialise() {
      return {
        outgoing: this.outgoing, neurotic: this.neurotic,
        playful: this.playful, nice: this.nice, ambitious: this.ambitious,
      };
    },
  };
}

function simStub(id, gx = 1, gz = 1) {
  return {
    id, name: id, gx, gz, worldX: gx, worldZ: gz,
    isMoving: false, personality: personality(), needs: new SimNeeds({}),
    showBubble() {}, mesh: { visible: true },
  };
}

afterEach(() => {
  GameContext.reset();
  budgetSystem.reset();
});

describe('AI execution and learning integrity', () => {
  it('stores social experience under the same key the utility planner reads', () => {
    const bias = new ExperientialBias('alice');

    bus.emit('social:interaction', {
      idA: 'alice', idB: 'bob', type: 'hug', delta: 12,
    });

    expect(bias.get({ verb: 'hug', target: { id: 'bob' } })).toBeGreaterThan(0);
    expect(bias.serialise()).not.toHaveProperty('chat:undefined');
    bias.destroy();
  });

  it('changes personality only for Sims involved in an event', () => {
    const alice = personality();
    const bob = personality();
    const aliceDrift = new PersonalityDrift(alice, 'alice');
    const bobDrift = new PersonalityDrift(bob, 'bob');

    bus.emit('social:interaction', {
      idA: 'alice', idB: 'charlie', delta: 20,
    });

    expect(alice.outgoing).toBeGreaterThan(0);
    expect(bob.outgoing).toBe(0);
    aliceDrift.destroy();
    bobDrift.destroy();
  });

  it('does not complete a social interaction when the target is unreachable', () => {
    const alice = simStub('alice');
    const bob = simStub('bob', 14, 14);
    const world = {
      tilemap: { width: 16, height: 16 },
      isCellAvailable: () => false,
    };
    GameContext.set({ sims: [alice, bob], clock: { hour: 12 } });
    let interactions = 0;
    const off = bus.on('social:interaction', () => interactions++);

    const action = new SocialAction(alice, bob, world, 'chat');
    action.enter();
    action.update(0.05);

    expect(action.failed).toBe(true);
    expect(action.outcome.reason).toBe('social_target_unreachable');
    expect(interactions).toBe(0);
    off();
  });

  it('emits canonical object outcomes and feeds them into direct learning', () => {
    const sim = simStub('alice', 2, 3);
    sim.needs.decay('fun', 60);
    const bias = new ExperientialBias(sim.id);
    sim.brain = { expBias: bias };
    const furniture = {
      id: 'tv', gx: 2, gz: 2, needTarget: 'fun', restoreRate: 20,
      inUse: false, reservedBy: sim.id, onUseTick() {},
    };
    let payload = null;
    const off = bus.on('sim:objectUsed', event => { payload = event; });
    const affordance = {
      verb: 'watch_tv', target: furniture, utility: { fun: 20 },
    };

    const action = new UseObjectAction(sim, furniture, 1, affordance);
    action.enter();
    action.update(1);

    expect(action.succeeded).toBe(true);
    expect(payload).toMatchObject({
      actorId: 'alice', furnitureType: 'tv', objectType: 'tv',
    });
    expect(payload.needsAfter.fun).toBeGreaterThan(payload.needsBefore.fun);
    // The declared +20 and the bounded, urgency-weighted real +20 agree: a
    // calibrated learner should remain neutral rather than invent a penalty.
    expect(bias.get(affordance)).toBeCloseTo(0);
    off();
    bias.destroy();
  });

  it('aborts dependent queued actions after a failed movement', () => {
    class FailingAction extends Action {
      constructor() {
        super('FailingMove');
        this.stopQueueOnFailure = true;
      }
      enter() { this.fail('no_path'); }
    }
    const queue = new ActionQueue();
    let entered = false;
    class DependentAction extends Action {
      enter() { entered = true; }
    }
    queue.push(new FailingAction(), new DependentAction('dependent'));

    queue.update(0.05);

    expect(entered).toBe(false);
    expect(queue.isEmpty()).toBe(true);
  });

  it('does not charge or feed a Sim through an unreachable fridge', () => {
    const sim = simStub('alice');
    sim.needs.decay('hunger', 90);
    const fridge = { id: 'fridge', gx: 12, gz: 2 };
    const world = {
      furniture: [fridge],
      tilemap: { width: 16, height: 16 },
      isCellAvailable: () => false,
    };
    const funds = budgetSystem.funds;

    const action = new CookMealAction(sim, world, fridge);
    action.enter();

    expect(action.failed).toBe(true);
    expect(action.outcome.reason).toBe('fridge_unreachable');
    expect(sim.needs.get('hunger')).toBe(10);
    expect(budgetSystem.funds).toBe(funds);
  });

  it('clears schedule influence when its time slot ends', () => {
    const clock = { hour: 7.5, weekday: 0 };
    const sim = {
      id: 'alice', _atWork: false, personality: {},
      brain: {
        suggestion: null,
        suggestFurniture(id) { this.suggestion = id; },
        clearScheduleSuggestion() { this.suggestion = null; },
      },
    };
    const schedule = new ScheduleSystem([sim], clock);

    schedule.update(1);
    expect(sim.brain.suggestion).toBe('fridge');
    clock.hour = 9;
    schedule.update(1);

    expect(schedule.getSlot(sim)).toBeNull();
    expect(sim.brain.suggestion).toBeNull();
  });

  it('completes a rest goal from a real rest action, not an unrelated happy mood', () => {
    const sim = simStub('alice');
    const goals = new GoalSystem(sim);
    goals.restore([{
      id: 'rest-1', type: 'rest', label: 'Rest', status: 'active',
      deadline: 2, progress: 0, weight: 1,
    }]);

    bus.emit('sim:moodChanged', { simId: sim.id, to: 'happy' });
    expect(goals.allGoals()[0].status).toBe('active');

    bus.emit('sim:objectUsed', {
      simId: sim.id,
      affordance: { verb: 'sleep' },
    });
    expect(goals.allGoals()[0].status).toBe('completed');
    goals.destroy();
  });

  it('can destroy every listener owned by a Sim brain', async () => {
    const { Sim } = await import('../src/entities/Sim.js');
    const world = new World(new THREE.Scene());
    GameContext.set({ sims: [], clock: { day: 0, hour: 12 } });
    const before = bus.listenerCount();
    const sim = new Sim(world.scene, world, bus, 'Alice');

    expect(bus.listenerCount()).toBeGreaterThan(before);
    sim.brain.destroy();

    expect(bus.listenerCount()).toBe(before);
  });
});
