import * as THREE from 'three';
import { TileMap, TILE } from './TileMap.js';
import { Furniture } from '../entities/Furniture.js';
import { DoorManager } from './DoorManager.js';
import { DEFAULT_HOUSE_FURNITURE } from '../config/defaultScenario.js';
import { bus } from '../core/EventBus.js';
import { ObjectRegistry } from '../systems/ObjectRegistry.js';

export class World {
  constructor(scene) {
    this._scene  = scene;
    this.scene   = scene; // exposed for DoorManager
    this.tilemap = new TileMap(16, 16);
    this.groundMeshes = [];
    this.furniture    = [];
    this._cellReservations = new Map();
    this._furnitureWaiters = new Map();
    this._expansions = [];          // {direction, tiles} log, replayed on load
    this.kitchenHygiene = 100;      // 0..100 — dirtied by cooking, restored by washing
    // Bumped on every furniture add/move/remove so view-layer systems
    // (InteriorLighting) can re-collect without an event subscription.
    this.furnitureVersion = 0;
    this.dirtyDishes = 0;
    this.kitchenClutter = 0;
    this._buildFloor();
    this._placeFurniture();

    this.doorManager = new DoorManager(this);
    this._placeDoors();
    this.entryPoints = this._buildEntryPoints();
  }

  /**
   * The click target for the whole interior: one plane, never drawn.
   *
   * Every raycast consumer derives its grid cell by rounding the hit point, so
   * `groundMeshes` only has to contain something pickable that covers the floor.
   * The floor you see — different per room — is HouseShell's, as are the walls:
   * World stays the model and works the same with nobody drawing it.
   * `material.visible = false` skips rendering but stays raycastable.
   */
  _buildFloor() {
    for (const old of this.groundMeshes) this._scene.remove(old);
    this.groundMeshes = [];
    const w = this.tilemap.width - 2;   // interior spans 1..width-2
    const h = this.tilemap.height - 2;
    if (w <= 0 || h <= 0) return;
    const geo = new THREE.PlaneGeometry(w + 1, h + 1);
    geo.rotateX(-Math.PI / 2);
    const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ visible: false }));
    mesh.position.set((this.tilemap.width - 1) / 2, 0, (this.tilemap.height - 1) / 2);
    mesh.userData = { isGround: true };
    this._scene.add(mesh);
    this.groundMeshes.push(mesh);
  }

  _placeFurniture() {
    for (const item of DEFAULT_HOUSE_FURNITURE) this._addFurniture(item);
  }

  _placeDoors() {
    // Front and back door at either end of the hallway (x=5..6 in the starter
    // plan), so the corridor is a real through-route instead of the back door
    // opening into whatever room happens to be there.
    this.doorManager.addDoor({ gx: 5, gz: 0,  axis: 'z', inset: 0.33 });
    this.doorManager.addDoor({ gx: 6, gz: 15, axis: 'z', inset: -0.33 });
  }

  _buildEntryPoints() {
    const doors = this.doorManager?.doors ?? [];
    const points = doors.map((door, i) => {
      const isNorth = door.gz === 0;
      const insideZ = isNorth ? 1 : this.tilemap.height - 2;
      // The current map has no walkable outside strip. Keep the public entry
      // semantically tied to the door but spawn visitors on the nearest walkable
      // porch/inside tile to avoid pathing into a closed WALL door tile.
      return {
        id: i === 0 ? 'front_door' : `entry_${i + 1}`,
        gx: door.gx,
        gz: insideZ,
        spawnGx: door.gx,
        spawnGz: insideZ,
        porchGx: door.gx,
        porchGz: insideZ,
        doorGx: door.gx,
        doorGz: door.gz,
        insideGx: door.gx,
        insideGz: insideZ,
        outsideVirtual: true,
        type: i === 0 ? 'front_door' : 'back_door',
      };
    });
    if (points.length > 0) return points;
    const x = Math.floor(this.tilemap.width / 2);
    return [{
      id: 'fallback_edge',
      gx: x,
      gz: 1,
      spawnGx: x,
      spawnGz: 1,
      porchGx: x,
      porchGz: 1,
      doorGx: x,
      doorGz: 0,
      insideGx: x,
      insideGz: 1,
      outsideVirtual: true,
      type: 'front_door',
    }];
  }

  getEntryPoint(id) {
    return this.entryPoints?.find(p => p.id === id) ?? null;
  }

  getEntryPointByType(type = 'front_door') {
    return this.entryPoints?.find(p => p.type === type) ?? this.entryPoints?.[0] ?? null;
  }

  _addFurniture(item) {
    const f = new Furniture(item);
    this._scene.add(f.mesh);
    // Overhead fixtures (ceiling lamps, sconces) leave their tile walkable so
    // Sims pass under them and floor furniture can share the tile.
    if (!f.overhead) this.tilemap.set(item.gx, item.gz, TILE.FURNITURE);
    this.furniture.push(f);
    this.furnitureVersion++;
    return f;
  }

  /**
   * Placement rule shared by the build mode and its hover preview.
   * Overhead fixtures hang above the floor, so they only need a tile that is
   * not a wall and has no other fixture already hanging there — a ceiling lamp
   * over the dining table is the natural case, and `isCellAvailable` would
   * reject it because the table makes the tile unwalkable.
   *
   * @param {number} gx
   * @param {number} gz
   * @param {string} [id] furniture type id; omitted → treated as floor furniture
   */
  canPlaceAt(gx, gz, id) {
    if (!ObjectRegistry.get?.(id)?.overhead) return this.isCellAvailable(gx, gz);
    if (this.tilemap.get(gx, gz) === TILE.WALL) return false;
    return !this.furniture.some(f => f.overhead && f.gx === gx && f.gz === gz);
  }

  placeFurniture(item) {
    if (!this.canPlaceAt(item.gx, item.gz, item.id)) return false;
    this._addFurniture(item);
    return true;
  }

  // ── Save/load ──────────────────────────────────────────────────────────────

  /** All current furniture (defaults + player-placed) as plain data. */
  serialiseFurniture() {
    return this.furniture.map(f => ({
      id: f.id, gx: f.gx, gz: f.gz, rot: f.rot, color: f.color,
      needTarget: f.needTarget, restoreRate: f.restoreRate, social: f.social,
      instanceId: f.instanceId, condition: f.condition, broken: f.broken, uses: f.uses,
    }));
  }

  /** Replace the whole furniture set from saved data. */
  restoreFurniture(list) {
    if (!Array.isArray(list)) return;
    for (const f of this.furniture) {
      this._scene.remove(f.mesh);
      if (!f.overhead) this.tilemap.set(f.gx, f.gz, TILE.FLOOR);
    }
    this.furniture = [];
    this._furnitureWaiters.clear();
    for (const item of list) this._addFurniture(item);
  }

  /**
   * Removes the object on a tile. A tile can hold both floor furniture and an
   * overhead fixture hanging over it; the fixture goes first, so erasing a
   * ceiling lamp never takes the table underneath it with it.
   */
  removeFurniture(gx, gz) {
    const here = (f) => f.gx === gx && f.gz === gz;
    let idx = this.furniture.findIndex(f => here(f) && f.overhead);
    if (idx < 0) idx = this.furniture.findIndex(here);
    if (idx < 0) return false;
    const f = this.furniture.splice(idx, 1)[0];
    this._furnitureWaiters.delete(this._furnitureQueueKey(f));
    this._scene.remove(f.mesh);
    if (!f.overhead) this.tilemap.set(gx, gz, TILE.FLOOR);
    this.furnitureVersion++;
    return true;
  }

  moveFurniture(fromGx, fromGz, toGx, toGz) {
    const f = this.furniture.find(o => o.gx === fromGx && o.gz === fromGz);
    if (!f || f.inUse || f.reservedBy) return false;
    // Same rule as placing it: moving an overhead fixture over a table has to be
    // legal if putting one there is. `canPlaceAt` ignores the mover's own tile,
    // which it has to since the object is still standing on it.
    if (f.overhead) {
      if (!(toGx === fromGx && toGz === fromGz) && !this.canPlaceAt(toGx, toGz, f.id)) return false;
    } else if (!this.tilemap.isWalkable(toGx, toGz)) {
      return false;
    }
    if (!f.overhead) {
      this.tilemap.set(fromGx, fromGz, TILE.FLOOR);
      this.tilemap.set(toGx, toGz, TILE.FURNITURE);
    }
    f.gx = toGx; f.gz = toGz;
    f.mesh.position.set(toGx, f.mesh.position.y, toGz);
    this.furnitureVersion++;
    return true;
  }

  getFurnitureFor(needKey) {
    return this.furniture.find(f => f.needTarget === needKey) || null;
  }

  update(dt) {
    this.doorManager.update(dt);
  }

  _cellKey(gx, gz) { return `${gx},${gz}`; }

  isCellOccupied(gx, gz, exceptSimId = null) {
    const sims = globalThis.window?._game?.sims || [];
    return sims.some(sim => {
      if (sim.id === exceptSimId) return false;
      if (sim._atWork || sim._outing) return false;   // off-lot — not a blocker
      const dx = sim.worldX - gx;
      const dz = sim.worldZ - gz;
      return Math.sqrt(dx * dx + dz * dz) < 0.55;
    });
  }

  isCellReserved(gx, gz, exceptSimId = null) {
    const by = this._cellReservations.get(this._cellKey(gx, gz));
    return !!by && by !== exceptSimId;
  }

  isCellAvailable(gx, gz, exceptSimId = null) {
    return this.tilemap.isWalkable(gx, gz) &&
      !this.isCellOccupied(gx, gz, exceptSimId) &&
      !this.isCellReserved(gx, gz, exceptSimId);
  }

  reserveCell(gx, gz, sim) {
    if (!sim || !this.isCellAvailable(gx, gz, sim.id)) return false;
    this.releaseCellFor(sim.id);
    this._cellReservations.set(this._cellKey(gx, gz), sim.id);
    return true;
  }

  releaseCellFor(simId) {
    for (const [key, by] of this._cellReservations) {
      if (by === simId) this._cellReservations.delete(key);
    }
  }

  /** The floor-standing furniture occupying a tile, if any (ignores overhead fixtures). */
  furnitureAt(gx, gz) {
    return this.furniture.find(f => f.gx === gx && f.gz === gz && !f.overhead) ?? null;
  }

  /**
   * The tile a Sim should use an object from: the neighbour its front faces
   * (+z when unrotated, see Furniture.facing). Returns null when that tile is
   * blocked, walled off, or the tile holds no floor furniture.
   */
  frontCellOf(gx, gz, sim) {
    const f = this.furnitureAt(gx, gz);
    if (!f) return null;
    const { dx, dz } = f.facing();
    const fx = gx + dx, fz = gz + dz;
    if (!this.isCellAvailable(fx, fz, sim?.id)) return null;
    if (!(this.wallManager?.isPassable(gx, gz, fx, fz) ?? true)) return null;
    return { x: fx, z: fz };
  }

  findNearestAvailableCell(gx, gz, sim, maxRadius = 3) {
    if (this.isCellAvailable(gx, gz, sim?.id)) return { x: gx, z: gz };
    // Approach furniture head-on when possible. Without this the ring search
    // below starts at dz=-1 and Sims habitually walked round to the *back* of
    // every object, which the interaction poses then made obvious.
    const front = this.frontCellOf(gx, gz, sim);
    if (front) return front;
    for (let r = 1; r <= maxRadius; r++) {
      const cells = [];
      for (let dz = -r; dz <= r; dz++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.abs(dx) + Math.abs(dz) !== r) continue;
          cells.push({ x: gx + dx, z: gz + dz });
        }
      }
      cells.sort((a, b) =>
        Math.abs(a.x - gx) + Math.abs(a.z - gz) -
        (Math.abs(b.x - gx) + Math.abs(b.z - gz))
      );
      const found = cells.find(c => this.isCellAvailable(c.x, c.z, sim?.id));
      if (found) return found;
    }
    return null;
  }

  expandLot(direction, tiles = 8) {
    // Only 'right'/'bottom' append without shifting existing coords — 'left'/'top'
    // would renumber all furniture/sim positions, so we reject them here.
    if (direction !== 'right' && direction !== 'bottom') return false;
    this.tilemap.expand(direction, tiles);
    this._expansions.push({ direction, tiles });
    this._buildFloor();     // the pick plane grows with the lot; HouseShell follows on its own
    bus.emit('wall:placed'); // triggers RoomDetector.analyse()
    return true;
  }

  // ── Kitchen hygiene (WP3/WP8 dish-washing loop) ─────────────────────────────
  /** A cooked meal leaves dirty dishes and lowers kitchen hygiene. */
  soilKitchen(dishes = 1) {
    this.dirtyDishes += dishes;
    this.kitchenClutter = Math.min(10, this.kitchenClutter + dishes);
    this.kitchenHygiene = Math.max(0, this.kitchenHygiene - 6 * dishes);
  }
  /** Wash up — requires a sink on the lot. Returns true if anything was cleaned. */
  washDishes(sim = null, context = {}) {
    if (!this.furniture.some(f => f.functionTags?.includes('wash'))) return false;
    if (this.dirtyDishes === 0 && this.kitchenHygiene >= 100) return false;
    const dishesBefore = this.dirtyDishes;
    const hygieneBefore = this.kitchenHygiene;
    this.dirtyDishes = 0;
    this.kitchenHygiene = 100;
    bus.emit('household:dishesWashed', {
      sim,
      simId: sim?.id ?? null,
      taskId: context.taskId ?? null,
      dishesBefore,
      hygieneBefore,
      hygieneAfter: this.kitchenHygiene,
    });
    return true;
  }
  /** Clear accumulated preparation clutter — requires a counter/prep station. */
  tidyKitchen(sim = null, context = {}) {
    if (!this.furniture.some(f => f.functionTags?.includes('prep'))) return false;
    if (this.kitchenClutter <= 0) return false;
    const clutterBefore = this.kitchenClutter;
    this.kitchenClutter = 0;
    this.kitchenHygiene = Math.min(100, this.kitchenHygiene + 8);
    bus.emit('household:kitchenTidied', {
      sim,
      simId: sim?.id ?? null,
      taskId: context.taskId ?? null,
      clutterBefore,
      clutterAfter: this.kitchenClutter,
      hygieneAfter: this.kitchenHygiene,
    });
    return true;
  }
  serialiseKitchen() {
    return {
      hygiene: this.kitchenHygiene,
      dishes: this.dirtyDishes,
      clutter: this.kitchenClutter,
    };
  }
  restoreKitchen(d) {
    if (d) {
      this.kitchenHygiene = d.hygiene ?? 100;
      this.dirtyDishes = d.dishes ?? 0;
      this.kitchenClutter = d.clutter ?? 0;
    }
  }

  /** Lot expansion log → replayed on load to rebuild the grown grid + meshes. */
  serialiseExpansions() { return this._expansions.map(e => ({ ...e })); }
  restoreExpansions(list) {
    if (!Array.isArray(list)) return;
    for (const e of list) this.expandLot(e.direction, e.tiles);
  }

  randomAvailableCell(sim) {
    const walkable = [];
    for (let z = 0; z < this.tilemap.height; z++) {
      for (let x = 0; x < this.tilemap.width; x++) {
        if (this.isCellAvailable(x, z, sim?.id)) walkable.push({ x, z });
      }
    }
    if (walkable.length === 0) return null;
    return walkable[Math.floor(Math.random() * walkable.length)];
  }

  reserveFurniture(furniture, sim, { allowBroken = false } = {}) {
    if (!furniture || !sim) return false;
    if (furniture.broken && !allowBroken) return false;
    if (furniture.inUse || (furniture.reservedBy && furniture.reservedBy !== sim.id)) return false;
    furniture.reservedBy = sim.id;
    return true;
  }

  _furnitureQueueKey(furniture) {
    return furniture?.instanceId ?? `${furniture?.id}:${furniture?.gx},${furniture?.gz}`;
  }

  enqueueFurnitureWaiter(furniture, sim, priority = 0) {
    if (!furniture || !sim) return false;
    const key = this._furnitureQueueKey(furniture);
    const queue = this._furnitureWaiters.get(key) ?? [];
    const existing = queue.find(row => row.simId === sim.id);
    if (existing) {
      existing.priority = Math.max(existing.priority, priority);
    } else {
      queue.push({ simId: sim.id, priority, order: this._gameWaitSequence = (this._gameWaitSequence ?? 0) + 1 });
    }
    queue.sort((a, b) => b.priority - a.priority || a.order - b.order);
    this._furnitureWaiters.set(key, queue);
    return true;
  }

  isFurnitureWaiterTurn(furniture, sim) {
    const queue = this._furnitureWaiters.get(this._furnitureQueueKey(furniture)) ?? [];
    return queue[0]?.simId === sim?.id;
  }

  dequeueFurnitureWaiter(furniture, sim) {
    if (!furniture || !sim) return;
    const key = this._furnitureQueueKey(furniture);
    const queue = (this._furnitureWaiters.get(key) ?? []).filter(row => row.simId !== sim.id);
    if (queue.length) this._furnitureWaiters.set(key, queue);
    else this._furnitureWaiters.delete(key);
  }

  releaseFurniture(furniture, sim) {
    if (!furniture || !sim) return;
    if (furniture.reservedBy === sim.id) furniture.reservedBy = null;
  }
}
