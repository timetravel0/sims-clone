/**
 * WallManager — Sprint 5
 * Manages walls and doors on the tile grid.
 *
 * Architecture:
 *  - Walls are stored as edges between adjacent tiles.
 *  - An edge is identified by a canonical key: "x1,z1:x2,z2" (smaller coord first).
 *  - Walls block movement between adjacent tiles (TileMap walkability).
 *  - Doors replace a wall segment and allow passage (walkable edge).
 *
 * Emits:
 *   wall:placed   { x1, z1, x2, z2 }
 *   wall:removed  { x1, z1, x2, z2 }
 *   door:placed   { x1, z1, x2, z2 }
 *   door:removed  { x1, z1, x2, z2 }
 */
import * as THREE from 'three';
import { bus }    from '../core/EventBus.js';
import { surface } from './materials.js';

const WALL_H      = 1.8;   // height in world units
const WALL_T      = 0.1;   // thickness
const WALL_COLOR  = 0xd4c9b0;

function edgeKey(x1, z1, x2, z2) {
  // Canonical: smaller grid coord first
  if (x1 < x2 || (x1 === x2 && z1 < z2)) return `${x1},${z1}:${x2},${z2}`;
  return `${x2},${z2}:${x1},${z1}`;
}

function edgeMidAndRot(x1, z1, x2, z2) {
  const mx = (x1 + x2) / 2;
  const mz = (z1 + z2) / 2;
  // The slab (1 wide along x, thin along z) has to lie in the plane that
  // *separates* the two tiles, which is perpendicular to the line joining them:
  // tiles side by side in x (same z) are divided by a wall running along z, so
  // that case is the one that needs the 90° turn. Having this backwards drew
  // every wall and door across its own opening, turning wall runs into rows of
  // detached panels sticking out at right angles to the room they enclose.
  const rotY = (z1 === z2) ? Math.PI / 2 : 0;
  return { mx, mz, rotY };
}

export class WallManager {
  constructor(scene, tileMap) {
    this._scene   = scene;
    this._tileMap = tileMap;
    /** @type {Map<string, {type:'wall'|'door', mesh: THREE.Mesh}>} */
    this._edges   = new Map();
    /** True once HouseShell draws the walls; the slabs then only mark the edges. */
    this._drawnElsewhere = false;
  }

  /**
   * Hands the drawing to HouseShell. The per-edge slabs stay in the scene as the
   * record of where each wall stands and which way it runs, but are not rendered.
   */
  hideSlabs() {
    this._drawnElsewhere = true;
    for (const { mesh } of this._edges.values()) mesh.visible = false;
  }

  // ── Public API ────────────────────────────────────────────────────────────

  placeWall(x1, z1, x2, z2) {
    const key = edgeKey(x1, z1, x2, z2);
    if (this._edges.has(key)) return false; // already occupied
    const mesh = this._buildMesh('wall', x1, z1, x2, z2);
    this._scene.add(mesh);
    this._edges.set(key, { type: 'wall', mesh });
    this._tileMap?.blockEdge?.(x1, z1, x2, z2, true);
    bus.emit('wall:placed', { x1, z1, x2, z2 });
    return true;
  }

  placeDoor(x1, z1, x2, z2) {
    const key = edgeKey(x1, z1, x2, z2);
    // Remove existing wall first if present
    if (this._edges.has(key)) this._removeEdge(key);
    const mesh = this._buildMesh('door', x1, z1, x2, z2);
    this._scene.add(mesh);
    this._edges.set(key, { type: 'door', mesh });
    this._tileMap?.blockEdge?.(x1, z1, x2, z2, false); // doors are passable
    bus.emit('door:placed', { x1, z1, x2, z2 });
    return true;
  }

  removeEdge(x1, z1, x2, z2) {
    return this._removeEdge(edgeKey(x1, z1, x2, z2));
  }

  hasWall(x1, z1, x2, z2) {
    const e = this._edges.get(edgeKey(x1, z1, x2, z2));
    return e?.type === 'wall';
  }

  hasDoor(x1, z1, x2, z2) {
    const e = this._edges.get(edgeKey(x1, z1, x2, z2));
    return e?.type === 'door';
  }

  isPassable(x1, z1, x2, z2) {
    const e = this._edges.get(edgeKey(x1, z1, x2, z2));
    // No edge = open; door = open; wall = blocked
    return !e || e.type === 'door';
  }

  // ── Internal ──────────────────────────────────────────────────────────────

  _removeEdge(key) {
    const entry = this._edges.get(key);
    if (!entry) return false;
    this._scene.remove(entry.mesh);
    // Walls are Meshes, doors are Groups: traverse covers both.
    entry.mesh.traverse?.(part => part.geometry?.dispose?.());   // materials are shared
    this._edges.delete(key);
    // Unblock edge in tileMap
    const [a, b] = key.split(':').map(p => p.split(',').map(Number));
    this._tileMap?.blockEdge?.(a[0], a[1], b[0], b[1], false);
    const evName = entry.type === 'wall' ? 'wall:removed' : 'door:removed';
    bus.emit(evName, { x1: a[0], z1: a[1], x2: b[0], z2: b[1] });
    return true;
  }

  _buildMesh(type, x1, z1, x2, z2) {
    const { mx, mz, rotY } = edgeMidAndRot(x1, z1, x2, z2);
    let mesh;
    if (type === 'wall') {
      mesh = new THREE.Mesh(new THREE.BoxGeometry(1.0, WALL_H, WALL_T), surface('paint', { color: WALL_COLOR }));
    } else {
      mesh = new THREE.Group();
      const frame = surface('trim', { color: WALL_COLOR });
      for (const [w, h, x, y] of [
        [WALL_T * 2, WALL_H, -0.45, 0], [WALL_T * 2, WALL_H, 0.45, 0], [1.0, WALL_T * 2, 0, WALL_H / 2 - WALL_T],
      ]) {
        const part = new THREE.Mesh(new THREE.BoxGeometry(w, h, WALL_T), frame);
        part.position.set(x, y, 0);
        mesh.add(part);
      }
    }

    mesh.position.set(mx, WALL_H / 2, mz);
    mesh.rotation.y = rotY;
    mesh.visible = !this._drawnElsewhere;
    return mesh;
  }

  // ── Serialise ─────────────────────────────────────────────────────────────

  serialise() {
    const edges = [];
    for (const [key, { type }] of this._edges) {
      const [a, b] = key.split(':').map(p => p.split(',').map(Number));
      edges.push({ type, x1: a[0], z1: a[1], x2: b[0], z2: b[1] });
    }
    return { edges };
  }

  restore(data) {
    if (!data?.edges) return;
    // Clear existing
    for (const key of [...this._edges.keys()]) this._removeEdge(key);
    for (const e of data.edges) {
      if (e.type === 'wall') this.placeWall(e.x1, e.z1, e.x2, e.z2);
      else                   this.placeDoor(e.x1, e.z1, e.x2, e.z2);
    }
  }
}
