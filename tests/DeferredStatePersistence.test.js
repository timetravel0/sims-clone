import { describe, expect, it } from 'vitest';
import { DoctorService } from '../src/systems/DoctorService.js';
import { VisitorSystem } from '../src/systems/VisitorSystem.js';

describe('deferred system state persistence', () => {
  it('restores pending doctor treatments from legacy tick deadlines', () => {
    const service = new DoctorService({ simulationTimeSeconds: 100 });

    service.restore({
      pending: {
        sim_1: { treatmentId: 'checkup', dueTick: 130, auto: true },
      },
    });

    expect(service.serialise().pending.sim_1).toMatchObject({
      treatmentId: 'checkup',
      dueTime: 130,
      dueTick: 130,
      auto: true,
    });
    service.dispose();
  });

  it('round-trips future visitor invitations on the persistent timeline', () => {
    const visitors = new VisitorSystem({ simulationTimeSeconds: 50 });

    visitors.restore({
      pendingInvitations: [
        { toId: 'guest', fromId: 'host', targetTick: 75, reason: 'invited_friend' },
      ],
    });

    expect(visitors.serialise().pendingInvitations).toEqual([
      {
        toId: 'guest',
        fromId: 'host',
        targetTime: 75,
        targetTick: 75,
        reason: 'invited_friend',
      },
    ]);
    visitors.dispose();
  });
});
