import { describe, it, expect, beforeEach } from 'vitest';
import { WallManager } from '../src/world/WallManager.js';
import { TileMap }     from '../src/world/TileMap.js';
import { Pathfinder }  from '../src/ai/Pathfinder.js';

// Minimal THREE mock — WallManager only needs add/remove + Mesh construction
class FakeScene {
  add()    {}
  remove() {}
}

let scene, tileMap, wm;

beforeEach(() => {
  scene   = new FakeScene();
  tileMap = new TileMap(8, 8);
  wm      = new WallManager(scene, tileMap);
});

/**
 * Regression (2026-07-26): the mesh for every wall and door was rotated 90° from
 * the plane it blocks, because the orientation test asked "do the tiles share a
 * z?" and answered "then no rotation" — but the wall plane is perpendicular to
 * the line joining the two tiles. On screen a corridor came out as a row of
 * detached panels lying across its own doorways. Purely a view-layer bug, which
 * is why every passability test in this file stayed green through it: these
 * assertions pin the geometry that the eye was catching and the suite was not.
 */
describe('WallManager mesh orientation', () => {
  /** A wall's slab must be thin across the edge it blocks and 1 tile long along it. */
  const spanOf = (mesh) => {
    // BoxGeometry(1, H, T) rotated about Y: |sin/cos| picks the world extents.
    const s = Math.abs(Math.sin(mesh.rotation.y)), c = Math.abs(Math.cos(mesh.rotation.y));
    return { x: 1.0 * c + 0.1 * s, z: 1.0 * s + 0.1 * c };
  };

  it('runs a wall between two side-by-side tiles along z, not across the gap', () => {
    wm.placeWall(2, 2, 3, 2);              // tiles differ in x → wall plane at x=2.5
    const { mesh } = wm._edges.get('2,2:3,2');
    const span = spanOf(mesh);
    expect(mesh.position.x).toBeCloseTo(2.5, 5);
    expect(mesh.position.z).toBeCloseTo(2, 5);
    expect(span.z, 'wall should span the full tile along z').toBeCloseTo(1.0, 5);
    expect(span.x, 'wall should be thin across x').toBeCloseTo(0.1, 5);
  });

  it('runs a wall between two stacked tiles along x', () => {
    wm.placeWall(2, 2, 2, 3);              // tiles differ in z → wall plane at z=2.5
    const { mesh } = wm._edges.get('2,2:2,3');
    const span = spanOf(mesh);
    expect(mesh.position.z).toBeCloseTo(2.5, 5);
    expect(span.x).toBeCloseTo(1.0, 5);
    expect(span.z).toBeCloseTo(0.1, 5);
  });

  it('orients doors exactly like the wall they replace', () => {
    wm.placeWall(4, 4, 5, 4);
    const wallRot = wm._edges.get('4,4:5,4').mesh.rotation.y;
    wm.placeDoor(4, 4, 5, 4);
    const door = wm._edges.get('4,4:5,4').mesh;
    expect(door.rotation.y).toBeCloseTo(wallRot, 5);
    expect(door.position.x).toBeCloseTo(4.5, 5);
  });

  it('gives a run of adjacent wall segments one continuous plane', () => {
    for (const z of [1, 2, 3]) wm.placeWall(4, z, 5, z);
    const xs = new Set();
    const rots = new Set();
    for (const z of [1, 2, 3]) {
      const { mesh } = wm._edges.get(`4,${z}:5,${z}`);
      xs.add(+mesh.position.x.toFixed(5));
      rots.add(+mesh.rotation.y.toFixed(5));
    }
    // All three sit in the same plane with the same facing — a wall, not a picket fence.
    expect(xs.size).toBe(1);
    expect(rots.size).toBe(1);
  });
});

describe('WallManager', () => {
  it('placeWall: hasWall true, isPassable false', () => {
    wm.placeWall(2, 2, 3, 2);
    expect(wm.hasWall(2, 2, 3, 2)).toBe(true);
    expect(wm.isPassable(2, 2, 3, 2)).toBe(false);
  });

  it('placeDoor: hasDoor true, isPassable true', () => {
    wm.placeDoor(2, 2, 3, 2);
    expect(wm.hasDoor(2, 2, 3, 2)).toBe(true);
    expect(wm.isPassable(2, 2, 3, 2)).toBe(true);
  });

  it('placeDoor over wall replaces it', () => {
    wm.placeWall(2, 2, 3, 2);
    wm.placeDoor(2, 2, 3, 2);
    expect(wm.hasWall(2, 2, 3, 2)).toBe(false);
    expect(wm.hasDoor(2, 2, 3, 2)).toBe(true);
    expect(wm.isPassable(2, 2, 3, 2)).toBe(true);
  });

  it('removeEdge restores passability', () => {
    wm.placeWall(2, 2, 3, 2);
    wm.removeEdge(2, 2, 3, 2);
    expect(wm.hasWall(2, 2, 3, 2)).toBe(false);
    expect(wm.isPassable(2, 2, 3, 2)).toBe(true);
  });

  it('edgeKey is canonical regardless of direction', () => {
    wm.placeWall(3, 2, 2, 2); // reversed coords
    expect(wm.hasWall(2, 2, 3, 2)).toBe(true); // forward key works too
  });

  it('serialise/restore round-trip', () => {
    wm.placeWall(1, 1, 2, 1);
    wm.placeDoor(3, 3, 3, 4);
    const data = wm.serialise();
    const wm2  = new WallManager(scene, tileMap);
    wm2.restore(data);
    expect(wm2.hasWall(1, 1, 2, 1)).toBe(true);
    expect(wm2.hasDoor(3, 3, 3, 4)).toBe(true);
    expect(wm2.isPassable(1, 1, 2, 1)).toBe(false);
    expect(wm2.isPassable(3, 3, 3, 4)).toBe(true);
  });

  it('Pathfinder cannot cross wall, can cross door', () => {
    // Block the entire edge x=3↔x=4 across all walkable rows (z=1..6)
    for (let z = 1; z <= 6; z++) wm.placeWall(3, z, 4, z);

    const edgePassable = (x1, z1, x2, z2) => wm.isPassable(x1, z1, x2, z2);
    const pf = new Pathfinder(tileMap, null, edgePassable);

    // Path from (2,3) to (5,3) must cross the wall — should return null with pure wall
    const blocked = pf.find(2, 3, 5, 3);
    expect(blocked).toBeNull();

    // Place a door in the middle row
    wm.placeDoor(3, 3, 4, 3);
    const pf2    = new Pathfinder(tileMap, null, (x1, z1, x2, z2) => wm.isPassable(x1, z1, x2, z2));
    const routed = pf2.find(2, 3, 5, 3);
    expect(routed).not.toBeNull();
  });
});
