import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { DEFAULT_HOUSE_FURNITURE, DEFAULT_HOUSE_WALLS } from '../src/config/defaultScenario.js';
import { SKILL_BY_OBJECT, OBJECT_DEFS } from '../src/config/objectCatalog.js';
import { SKILLS } from '../src/systems/SkillSystem.js';
import { World } from '../src/world/World.js';
import { WallManager } from '../src/world/WallManager.js';
import { Pathfinder } from '../src/ai/Pathfinder.js';

const ids = DEFAULT_HOUSE_FURNITURE.map(f => f.id);
const validIds = new Set(OBJECT_DEFS.map(o => o.id));
const defById = new Map(OBJECT_DEFS.map(o => [o.id, o]));

describe('starter home is minimal-but-complete', () => {
  it('every default object exists in the catalogue', () => {
    for (const id of ids) expect(validIds.has(id)).toBe(true);
  });

  it('covers every restorable need with a dedicated object', () => {
    const needs = ['energy', 'hunger', 'bladder', 'hygiene', 'comfort', 'fun', 'room'];
    for (const need of needs) {
      expect(DEFAULT_HOUSE_FURNITURE.some(f => f.needTarget === need)).toBe(true);
    }
  });

  it('equips the full food lifecycle (storage → prep → cook → wash → eat)', () => {
    for (const id of ['fridge', 'counter', 'stove', 'sink', 'dining_table']) {
      expect(ids).toContain(id);
    }
  });

  it('provides a source for every skill', () => {
    const trained = new Set(ids.map(id => SKILL_BY_OBJECT[id]).filter(Boolean));
    for (const skill of SKILLS) expect(trained.has(skill)).toBe(true);
  });

  it('places at most one object per tile (no overlaps)', () => {
    const cells = DEFAULT_HOUSE_FURNITURE.map(f => `${f.gx},${f.gz}`);
    expect(new Set(cells).size).toBe(cells.length);
  });

  it('keeps all objects inside the lot interior (not on the border)', () => {
    for (const f of DEFAULT_HOUSE_FURNITURE) {
      expect(f.gx).toBeGreaterThanOrEqual(1);
      expect(f.gx).toBeLessThanOrEqual(14);
      expect(f.gz).toBeGreaterThanOrEqual(1);
      expect(f.gz).toBeLessThanOrEqual(14);
    }
  });
});

/**
 * Every furniture mesh is modelled facing +z (couch back and bed headboard at
 * -z; piano keys, toilet bowl, stove controls and treadmill console at +z), so
 * the tile at gz+1 is the one a Sim uses the object *from*. A starter layout
 * that buries an object's front tile under another object leaves it usable only
 * from the side or from behind, which is exactly what the interaction poses then
 * render — a Sim reaching through a stove, or sitting with its back to the room.
 */
describe('starter home leaves every object usable from the front', () => {
  const starter = () => {
    const world = new World(new THREE.Scene());
    const walls = new WallManager(world.scene, world.tilemap);
    world.wallManager = walls;
    walls.restore(DEFAULT_HOUSE_WALLS);
    return { world, walls };
  };

  /** Overhead fixtures (ceiling lamps, sconces) are used from below, not from a side. */
  const floorStanding = DEFAULT_HOUSE_FURNITURE.filter(f => !defById.get(f.id)?.overhead);

  // Independent restatement of the rotation → facing mapping (rot 0 = +z), so
  // these invariants check the layout data rather than trusting Furniture.
  const FACING = [[0, 1], [1, 0], [0, -1], [-1, 0]];
  const frontOf = (f) => {
    const [dx, dz] = FACING[(((f.rot ?? 0) % 4) + 4) % 4];
    return { x: f.gx + dx, z: f.gz + dz };
  };

  it('has a walkable tile in front of each object, whichever way it faces', () => {
    const { world } = starter();
    const offenders = floorStanding
      .filter(f => !world.tilemap.isWalkable(frontOf(f).x, frontOf(f).z))
      .map(f => `${f.id}(${f.gx},${f.gz}) rot${f.rot ?? 0} front tile (${frontOf(f).x},${frontOf(f).z}) is blocked`);
    expect(offenders, offenders.join('\n')).toEqual([]);
  });

  it('has no interior wall between an object and its front tile', () => {
    const { walls } = starter();
    const offenders = floorStanding
      .filter(f => !walls.isPassable(f.gx, f.gz, frontOf(f).x, frontOf(f).z))
      .map(f => `${f.id}(${f.gx},${f.gz}) is walled off from its own front tile`);
    expect(offenders, offenders.join('\n')).toEqual([]);
  });

  it('routes a Sim walking to an object onto its front tile', () => {
    const { world } = starter();
    const offenders = [];
    for (const f of floorStanding) {
      const want = frontOf(f);
      const cell = world.findNearestAvailableCell(f.gx, f.gz, null);
      if (cell?.x !== want.x || cell?.z !== want.z) {
        offenders.push(`${f.id}(${f.gx},${f.gz}) → (${cell?.x},${cell?.z}) instead of (${want.x},${want.z})`);
      }
    }
    expect(offenders, offenders.join('\n')).toEqual([]);
  });

  it('can path from the front door to the front tile of every object', () => {
    const { world, walls } = starter();
    const entry = world.getEntryPointByType('front_door');
    const pf = new Pathfinder(world.tilemap, null,
      (x1, z1, x2, z2) => walls.isPassable(x1, z1, x2, z2));
    const offenders = floorStanding
      .filter(f => pf.find(entry.insideGx, entry.insideGz, frontOf(f).x, frontOf(f).z) === null)
      .map(f => `${f.id}(${f.gx},${f.gz}) front tile is unreachable from the front door`);
    expect(offenders, offenders.join('\n')).toEqual([]);
  });
});
