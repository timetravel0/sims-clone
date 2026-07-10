import { memorySystem } from '../systems/MemorySystem.js';
import { skillSystem } from '../systems/SkillSystem.js';

export class SimulationScheduler {
  constructor(game) {
    this._game = game;
  }

  update(scaled) {
    const game = this._game;

    for (const sim of game.sims ?? []) {
      if (sim._atWork || sim._outing) {
        if (sim.mesh?.visible) {
          (game._sendToWork ?? game._sendOffLot)?.call(game, sim);
          // Browser sims walk to the front door before vanishing; keep the
          // sim ticking so that walk actually advances. (Headless hides
          // instantly — _departing is never set there.)
          if (sim._departing) sim.update?.(scaled);
        }
        continue;
      }
      if (sim.mesh && !sim.mesh.visible) (game._returnFromWork ?? game._returnOnLot)?.call(game, sim);
      sim.update?.(scaled);
    }

    memorySystem.update(scaled);
    game.experimentLogger?.update?.(scaled);
    game._narrative?.update?.(scaled);
    game.world?.update?.(scaled);
    game.ageSystem?.update?.(scaled);
    game.healthSystem?.update?.(scaled);
    game.doctor?.update?.();
    game.careerSystem?.update?.(scaled);
    game.scheduleSystem?.update?.(scaled);
    game.partySystem?.update?.(scaled);
    game.socialDynamics?.update?.(scaled);
    game.population?.update?.(scaled);
    game.offLotSimulation?.update?.(scaled);
    game.visitorSystem?.update?.(scaled);
    game.autonomousShopping?.update?.(scaled);
    game.layoutPlanner?.update?.(scaled);
    game.sessionLog?.update?.(scaled);

    game._weather?.update?.(scaled);
    const deltas = game._weather?.getMoodDeltas?.() ?? {};
    for (const sim of game.sims ?? []) {
      if (sim._atWork || sim._outing) continue;
      for (const [need, delta] of Object.entries(deltas)) {
        sim.needs?.delta?.(need, delta * scaled);
      }
      const roomBonus = game.roomDetector?.moodBonusAt?.(sim.gx, sim.gz) ?? 0;
      if (roomBonus) sim.needs?.delta?.('room', roomBonus * scaled * 0.5);
      sim._mood = game._moodEngine?.compute?.(sim);
      sim._moodLabel = game._moodEngine?.getMoodLabel?.(sim);
    }
    skillSystem.update(scaled / 86400);
    game._emoteRenderer?.update?.(scaled);
  }
}
