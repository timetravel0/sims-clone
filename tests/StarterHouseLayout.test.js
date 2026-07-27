import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { World } from '../src/world/World.js';
import { WallManager } from '../src/world/WallManager.js';
import { RoomDetector } from '../src/world/RoomDetector.js';
import { Pathfinder } from '../src/ai/Pathfinder.js';
import { DEFAULT_HOUSE_ROOMS, DEFAULT_HOUSE_WALLS, DEFAULT_HOUSE_WINDOWS } from '../src/config/defaultScenario.js';

function starterHouse() {
  const world = new World(new THREE.Scene());
  const walls = new WallManager(world.scene, world.tilemap);
  world.wallManager = walls;
  walls.restore(DEFAULT_HOUSE_WALLS);
  const detector = new RoomDetector(world.tilemap, walls, DEFAULT_HOUSE_ROOMS);
  detector.analyse();
  return { world, walls, detector };
}

// One tile well inside each room, used to check the regions land where the
// scenario says they do.
const INSIDE = {
  hall:     [5, 7],
  kitchen:  [2, 3],
  bedroom:  [2, 10],
  living:   [12, 3],
  bathroom: [12, 12],
};

describe('starter house floor plan', () => {
  it('is organised around a hallway that every room opens onto', () => {
    const { walls, detector } = starterHouse();
    const edges = walls.serialise().edges;

    expect(DEFAULT_HOUSE_ROOMS.map(room => room.id)).toEqual([
      'hall', 'kitchen', 'bedroom', 'living', 'bathroom',
    ]);
    // Two full-depth hallway walls (14 edges each) plus the two room splits.
    expect(edges.filter(edge => edge.type === 'wall')).toHaveLength(36);
    expect(edges.filter(edge => edge.type === 'door')).toHaveLength(4);
    expect(detector.rooms).toHaveLength(5);
    expect(new Set(detector.rooms.map(room => room.type))).toEqual(
      new Set(Object.keys(INSIDE)),
    );
  });

  it('puts each semantic room in its own enclosed region', () => {
    const { detector } = starterHouse();
    for (const [id, [x, z]] of Object.entries(INSIDE)) {
      expect(detector.roomAt(x, z)?.type, `${id} at (${x},${z})`).toBe(id);
    }
    const ids = Object.values(INSIDE).map(([x, z]) => detector.roomAt(x, z)?.id);
    expect(new Set(ids).size).toBe(Object.keys(INSIDE).length);
  });

  it('gives the rooms visibly different sizes rather than four equal boxes', () => {
    const { detector } = starterHouse();
    const sizeOf = (id) => detector.rooms.find(r => r.type === id)?.size ?? 0;
    expect(sizeOf('living')).toBeGreaterThan(sizeOf('kitchen'));
    expect(sizeOf('bathroom')).toBeGreaterThan(sizeOf('kitchen'));
    expect(new Set(Object.keys(INSIDE).map(sizeOf)).size).toBeGreaterThan(3);
  });

  it('reaches every room from the front door through the hallway', () => {
    const { world, walls } = starterHouse();
    const pathfinder = new Pathfinder(
      world.tilemap,
      null,
      (x1, z1, x2, z2) => walls.isPassable(x1, z1, x2, z2),
    );
    const entry = world.getEntryPointByType('front_door');
    for (const [id, [x, z]] of Object.entries(INSIDE)) {
      expect(
        pathfinder.find(entry.insideGx, entry.insideGz, x, z),
        `no path from the front door to ${id}`,
      ).not.toBeNull();
    }
  });

  it('runs the hallway from the front door through to the back door', () => {
    const { world, walls } = starterHouse();
    const pathfinder = new Pathfinder(world.tilemap, null,
      (x1, z1, x2, z2) => walls.isPassable(x1, z1, x2, z2));
    const front = world.getEntryPointByType('front_door');
    const back = world.getEntryPointByType('back_door');
    expect(back, 'starter home should have a back door').not.toBeNull();
    expect(pathfinder.find(front.insideGx, front.insideGz, back.insideGx, back.insideGz))
      .not.toBeNull();
  });

  it('gives every habitable room a window', () => {
    const { world } = starterHouse();
    const W = world.tilemap.width - 1, H = world.tilemap.height - 1;
    // The tile a window looks into, per elevation.
    const insideOf = {
      north: (w) => [w.at, 1],
      south: (w) => [w.at, H - 1],
      west:  (w) => [1, w.at],
      east:  (w) => [W - 1, w.at],
    };
    const lit = new Set();
    for (const w of DEFAULT_HOUSE_WINDOWS) {
      const [x, z] = insideOf[w.side]?.(w) ?? [];
      const room = DEFAULT_HOUSE_ROOMS.find(r =>
        x >= r.x0 && x <= r.x1 && z >= r.z0 && z <= r.z1);
      expect(room, `window ${w.side}@${w.at} looks into no room (tile ${x},${z})`).toBeTruthy();
      lit.add(room.id);
    }
    // The hallway is lit by the two exterior doors, every other room needs glass.
    const habitable = DEFAULT_HOUSE_ROOMS.filter(r => r.id !== 'hall').map(r => r.id);
    for (const id of habitable) {
      expect(lit.has(id), `${id} has no window`).toBe(true);
    }
  });

  it('keeps windows clear of the exterior doorways', () => {
    const { world } = starterHouse();
    const doors = (world.doorManager?.doors ?? []).map(d => `${d.gx},${d.gz}`);
    const H = world.tilemap.height - 1;
    for (const w of DEFAULT_HOUSE_WINDOWS) {
      const tile = w.side === 'north' ? `${w.at},0`
        : w.side === 'south' ? `${w.at},${H}` : null;
      if (tile) expect(doors, `window ${w.side}@${w.at} sits on a doorway`).not.toContain(tile);
    }
  });

  it('can restore over starter doors without crashing or duplicating edges', () => {
    const { walls } = starterHouse();

    expect(() => walls.restore(DEFAULT_HOUSE_WALLS)).not.toThrow();
    expect(walls.serialise().edges).toHaveLength(40);
  });
});
