import { describe, it, expect, beforeEach } from 'vitest';
import { World } from '../src/world/World.js';
import { TILE } from '../src/world/TileMap.js';
import { InteriorLighting } from '../src/world/InteriorLighting.js';
import { FurnitureMeshFactory } from '../src/entities/FurnitureMeshFactory.js';
import { OBJECT_DEFS } from '../src/config/objectCatalog.js';

class FakeScene { add() {} remove() {} }

const LIT_IDS = OBJECT_DEFS.filter(d => d.light).map(d => d.id);
const OVERHEAD_IDS = OBJECT_DEFS.filter(d => d.overhead).map(d => d.id);

describe('working light fixtures', () => {
  let world;
  beforeEach(() => { world = new World(new FakeScene()); });

  it('the catalogue ships at least one fixture of each mounting kind', () => {
    expect(LIT_IDS.length).toBeGreaterThan(0);
    expect(OVERHEAD_IDS.length).toBeGreaterThan(0);
  });

  it('every fixture mesh carries at least one shade surface to light up', () => {
    for (const id of LIT_IDS) {
      const mesh = FurnitureMeshFactory.build(id, 0xffffff);
      let shades = 0;
      mesh.traverse(part => { if (part.userData?.lightShade) shades++; });
      expect(shades, `${id} has no lightShade mesh`).toBeGreaterThan(0);
    }
  });

  it('overhead fixtures leave their tile walkable so Sims pass under them', () => {
    const [id] = OVERHEAD_IDS;
    expect(world.placeFurniture({ id, gx: 6, gz: 6 })).toBe(true);
    expect(world.tilemap.get(6, 6)).toBe(TILE.FLOOR);
    expect(world.tilemap.isWalkable(6, 6)).toBe(true);
  });

  it('floor furniture still blocks its tile', () => {
    expect(world.placeFurniture({ id: 'bookshelf', gx: 6, gz: 7 })).toBe(true);
    expect(world.tilemap.get(6, 7)).toBe(TILE.FURNITURE);
  });

  it('an overhead fixture may hang over existing floor furniture', () => {
    expect(world.placeFurniture({ id: 'bookshelf', gx: 5, gz: 5 })).toBe(true);
    const [id] = OVERHEAD_IDS;
    expect(world.canPlaceAt(5, 5, id)).toBe(true);
    expect(world.placeFurniture({ id, gx: 5, gz: 5 })).toBe(true);
  });

  it('rejects a second overhead fixture on the same tile, and any wall tile', () => {
    const [id] = OVERHEAD_IDS;
    expect(world.placeFurniture({ id, gx: 8, gz: 6 })).toBe(true);
    expect(world.canPlaceAt(8, 6, id)).toBe(false);
    expect(world.canPlaceAt(0, 0, id)).toBe(false);   // perimeter wall
  });

  it('erasing a shared tile removes the hanging fixture, not the furniture under it', () => {
    expect(world.placeFurniture({ id: 'bookshelf', gx: 3, gz: 6 })).toBe(true);
    const [id] = OVERHEAD_IDS;
    world.placeFurniture({ id, gx: 3, gz: 6 });
    expect(world.removeFurniture(3, 6)).toBe(true);
    expect(world.furniture.some(f => f.gx === 3 && f.gz === 6 && f.id === 'bookshelf')).toBe(true);
    expect(world.furniture.some(f => f.gx === 3 && f.gz === 6 && f.overhead)).toBe(false);
    expect(world.tilemap.get(3, 6)).toBe(TILE.FURNITURE);
  });
});

describe('InteriorLighting', () => {
  let world, lighting;
  beforeEach(() => {
    world = new World(new FakeScene());
    lighting = new InteriorLighting(new FakeScene(), world, { poolSize: 2 });
    lighting.refresh();
  });

  it('collects every placed fixture from the starter home', () => {
    const expected = world.furniture.filter(f => LIT_IDS.includes(f.id)).length;
    expect(expected).toBeGreaterThan(0);
    expect(lighting._fixtures.length).toBe(expected);
    expect(lighting._shadeMats.size).toBeGreaterThan(0);
  });

  it('shades are dark by day and glowing at night', () => {
    lighting.update(0, 1, []);
    for (const mat of lighting._shadeMats) expect(mat.emissive.getHex()).toBe(0x000000);
    lighting.update(1, 1, []);
    for (const mat of lighting._shadeMats) expect(mat.emissive.getHex()).not.toBe(0x000000);
  });

  it('pooled lights are off by day and lit at night', () => {
    lighting.update(1, 1, []);
    expect(lighting._pool.some(l => l.intensity > 0)).toBe(true);
    lighting.update(0, 1, []);
    expect(lighting._pool.every(l => l.intensity === 0)).toBe(true);
  });

  it('re-collects fixtures when furniture changes, without an explicit call', () => {
    const before = lighting._fixtures.length;
    world.placeFurniture({ id: 'floor_lamp', gx: 6, gz: 9 });
    lighting.update(1, 1, []);
    expect(lighting._fixtures.length).toBe(before + 1);
  });

  it('parks the pool on the fixtures nearest to a Sim', () => {
    const target = lighting._fixtures[lighting._fixtures.length - 1];
    const sim = { worldX: target.furniture.gx, worldZ: target.furniture.gz };
    lighting.update(1, 999, [sim]);   // large dt forces a reassignment
    const lit = lighting._pool[0];
    expect(lit.position.x).toBe(target.furniture.gx);
    expect(lit.position.z).toBe(target.furniture.gz);
  });
});
