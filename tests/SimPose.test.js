import { describe, it, expect, beforeEach } from 'vitest';
import { World } from '../src/world/World.js';
import { Sim } from '../src/entities/Sim.js';
import { UseObjectAction } from '../src/ai/Action.js';
import { POSES, POSE_BLEND } from '../src/entities/SimPose.js';
import { OBJECT_DEFS } from '../src/config/objectCatalog.js';
import { bus } from '../src/core/EventBus.js';

class FakeScene { add() {} remove() {} }

/** Sim at (gx,gz) in a real world, with its brain left idle. */
function makeSim(world, gx, gz) {
  const sim = new Sim(new FakeScene(), world, bus, 'Posey', 0x4fc3f7);
  sim.setPosition(gx, gz);
  return sim;
}

/**
 * Poses blend in over POSE_BLEND seconds, so tests have to run the animation to
 * see the finished shape. Steps in 50ms slices — the same clamp the real frame
 * loop uses — and overshoots the blend so the pose is fully settled.
 */
function settle(sim) {
  for (let t = 0; t < POSE_BLEND * 1.5; t += 0.05) sim._updateWalkAnimation(0.05);
}

describe('interaction poses', () => {
  let world;
  beforeEach(() => { world = new World(new FakeScene()); });

  it('every catalogue object declares a pose that exists', () => {
    for (const def of OBJECT_DEFS) {
      expect(def.pose, `${def.id} has no pose`).toBeTruthy();
      expect(POSES[def.pose], `${def.id} declares unknown pose "${def.pose}"`).toBeDefined();
    }
  });

  it('using a bed lays the Sim down on it', () => {
    const bed = world.furniture.find(f => f.id === 'bed');
    const sim = makeSim(world, bed.gx, bed.gz + 1);
    const action = new UseObjectAction(sim, bed, 5, null);
    action.enter();
    expect(sim._pose).toBe('lie');

    // Mid-blend the body is on its way, not yet flat: this is the transition
    // that stops a Sim snapping from standing to horizontal in one frame.
    sim._updateWalkAnimation(POSE_BLEND / 4);
    expect(Math.abs(sim._figure.rotation.x)).toBeGreaterThan(0);
    expect(Math.abs(sim._figure.rotation.x)).toBeLessThan(Math.PI / 2 - 0.01);

    settle(sim);
    // Body ends up on the bed's own tile, reclined.
    expect(sim.mesh.position.x).toBeCloseTo(bed.gx, 5);
    expect(sim.mesh.position.z).toBeCloseTo(bed.gz, 5);
    expect(sim._figure.rotation.x).toBeCloseTo(-Math.PI / 2, 5);
    // …while the logical position is untouched, so pathing/AI see no change.
    expect(sim.gx).toBe(bed.gx);
    expect(sim.gz).toBe(bed.gz + 1);
    expect(sim.worldZ).toBe(bed.gz + 1);
  });

  it('sitting snaps onto the object and standing poses only lean in', () => {
    const couch = world.furniture.find(f => f.id === 'couch');
    const sim = makeSim(world, couch.gx, couch.gz - 1);
    new UseObjectAction(sim, couch, 5, null).enter();
    settle(sim);
    expect(sim._pose).toBe('sit');
    expect(sim.mesh.position.x).toBeCloseTo(couch.gx, 5);
    expect(sim.mesh.position.z).toBeCloseTo(couch.gz, 5);
    // Thigh forward, knee bent back the same amount → shin vertical, feet down.
    expect(sim._limbs.legL.rotation.x).toBeCloseTo(POSES.sit.leg, 4);
    expect(sim._limbs.kneeL.rotation.x).toBeCloseTo(POSES.sit.knee, 4);

    const stove = world.furniture.find(f => f.id === 'stove');
    const cook = makeSim(world, stove.gx, stove.gz - 1);
    new UseObjectAction(cook, stove, 5, null).enter();
    settle(cook);
    expect(cook._pose).toBe('work');
    // Leans toward the stove by the pose's slide, nowhere near a full tile.
    expect(cook.mesh.position.z - (stove.gz - 1)).toBeCloseTo(POSES.work.slide, 4);
  });

  it('keeps the Sim clickable at its logical tile while posed on an object', () => {
    const bed = world.furniture.find(f => f.id === 'bed');
    const sim = makeSim(world, bed.gx, bed.gz + 1);
    new UseObjectAction(sim, bed, 5, null).enter();
    settle(sim);
    // The proxy cancels the visual slide: mesh position + proxy offset lands
    // back on the tile the planner and the UI think the Sim occupies.
    const world_x = sim.mesh.position.x + sim._hitProxy.position.x;
    const world_z = sim.mesh.position.z + sim._hitProxy.position.z;
    expect(world_x).toBeCloseTo(sim.worldX, 5);
    expect(world_z).toBeCloseTo(sim.worldZ, 5);
    expect(sim._hitProxy.material.visible).toBe(false);   // never rendered
    expect(sim._hitProxy.visible).toBe(true);             // but still raycastable
  });

  it('releases the pose when the interaction ends', () => {
    const bed = world.furniture.find(f => f.id === 'bed');
    const sim = makeSim(world, bed.gx, bed.gz + 1);
    const action = new UseObjectAction(sim, bed, 5, null);
    action.enter();
    settle(sim);
    action.exit();
    settle(sim);
    expect(sim._pose).toBeNull();
    expect(sim._figure.rotation.x).toBeCloseTo(0, 4);
    expect(sim._figure.position.z).toBeCloseTo(0, 4);
    expect(sim.mesh.position.z).toBeCloseTo(sim.worldZ, 4);
  });

  it('walking away stands the Sim back up', () => {
    const bed = world.furniture.find(f => f.id === 'bed');
    const sim = makeSim(world, bed.gx, bed.gz + 1);
    new UseObjectAction(sim, bed, 5, null).enter();
    settle(sim);
    expect(sim._pose).toBe('lie');
    sim.startPath([{ x: bed.gx, z: bed.gz + 2 }]);
    expect(sim._pose).toBeNull();
    settle(sim);
    expect(sim.mesh.position.z).toBeCloseTo(sim.worldZ, 4);
  });

  it('a posed Sim holds its shape instead of running the walk cycle', () => {
    const couch = world.furniture.find(f => f.id === 'couch');
    const sim = makeSim(world, couch.gx, couch.gz - 1);
    new UseObjectAction(sim, couch, 5, null).enter();
    settle(sim);
    const seatedLeg = sim._limbs.legL.rotation.x;
    expect(seatedLeg).toBeCloseTo(POSES.sit.leg, 4);
    for (let i = 0; i < 40; i++) sim._updateWalkAnimation(0.05);
    expect(sim._limbs.legL.rotation.x).toBeCloseTo(seatedLeg, 4);
  });
});
