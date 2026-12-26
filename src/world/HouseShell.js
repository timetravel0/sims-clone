/**
 * HouseShell — everything you see of the building: floors, walls, joinery,
 * doors' surrounds, windows, eaves, pictures, curtains, rugs and plants.
 *
 * ADR-0001: view layer only, browser only. The tilemap, WallManager's edges and
 * RoomDetector's rooms are the model; this class reads them and draws. It never
 * raycasts — the ground click target stays World.groundMeshes.
 *
 * ## Cutaway
 * Walls that would stand between the camera and a room are lowered to a stub;
 * the ones behind the room stay at full height and opaque. Each wall belongs to
 * a group (four sides of the lot, two directions of interior wall) and carries
 * the group's index in a vertex attribute; the shader clamps it to the group's
 * current height (materials.js). So the whole shell is a handful of static
 * meshes, always opaque, always written to the depth buffer: there is nothing to
 * sort, whatever the angle.
 */
import * as THREE from 'three';
import { TILE } from './TileMap.js';
import { Batch, disposeGroup, leafBlob } from './geometry.js';
import { VIEW, glassMaterial, lightPoolMaterial } from './materials.js';
import { fitBed } from '../entities/FurnitureMeshFactory.js';
import { LightShafts, shaftStrength } from './LightShafts.js';
import { Mirror } from './Mirror.js';
import { DEFAULT_HOUSE_WINDOWS } from '../config/defaultScenario.js';

export const WALL_H = 2.25;
/** What is left of a lowered outside wall / inside wall. */
const STUB_OUT = 0.62, STUB_IN = 0.46;
/** Outside walls run from INNER to OUTER, measured from the wall tile's centre. */
const INNER = 0.46, OUTER = 0.2;
const DOOR_W = 0.96, DOOR_H = 1.98;
const WIN_W = 1.15, WIN_Y0 = 0.86, WIN_Y1 = 1.82;
const HALF_T = 0.06;      // half thickness of an interior wall

/** Wall groups: index into the uCut uniform. */
export const CUT = { north: 0, south: 1, west: 2, east: 3, alongX: 4, alongZ: 5, never: 6 };
/** Outward normal of each group that can be lowered. */
const NORMALS = [[0, -1], [0, 1], [-1, 0], [1, 0], [0, 1], [1, 0]];

/** Room identity → finishes. Unknown rooms (built by the player) get the default. */
const FINISH = {
  hall:     { floor: 'parquet', floorColor: 0xc79a6b, wall: 0xe9dfcd },
  living:   { floor: 'parquet', floorColor: 0xc79a6b, wall: 0xdfe3d3 },
  bedroom:  { floor: 'carpet',  floorColor: 0xc9bfae, wall: 0xcbd6df },
  kitchen:  { floor: 'tile',    floorColor: 0xe6d6bf, wall: 0xf0e2c0, wainscot: 0xf4f1ea },
  bathroom: { floor: 'tile',    floorColor: 0xcfd9d8, wall: 0xdde6e2, wainscot: 0xf3f7f6 },
};
const DEFAULT_FINISH = FINISH.living;
const PLAYER_ROOM_WALLS = [0xe5dccb, 0xd9e0d2, 0xd6dde6, 0xeadccf];

const TRIM = 0xf5f1e8, SIDING = 0xe8dfcc, ROOF = 0x8a4f3d, CONCRETE = 0xb8b1a4;

/** Lowered height of a wall group for a view direction. Exported for the tests. */
export function cutHeight(group, angle, { wallsUp = false } = {}) {
  if (group === CUT.never) return 99;
  if (wallsUp) return WALL_H + 2;
  const n = NORMALS[group];
  let facing = n[0] * Math.cos(angle) + n[1] * Math.sin(angle);
  const inside = group >= CUT.alongX;
  // An interior wall hides whatever is behind it from both sides.
  if (inside) facing = Math.abs(facing);
  const t = THREE.MathUtils.smoothstep(facing, inside ? 0.12 : 0.02, inside ? 0.42 : 0.3);
  const stub = inside ? STUB_IN : STUB_OUT;
  return t <= 0 ? WALL_H + 2 : WALL_H + (stub - WALL_H) * t;
}

export class HouseShell {
  /** @param {object} [quality] tier (Quality.js): roof relief, mirror, light shafts */
  constructor(scene, world, quality = {}) {
    this._scene = scene;
    this._roofTiles = !!quality.roofTiles;
    this._shafts = quality.shaftSheets ? new LightShafts(quality) : null;
    if (this._shafts) scene.add(this._shafts.group);
    this.mirror = quality.mirrorSize ? new Mirror(quality) : null;
    if (this.mirror) scene.add(this.mirror.mesh);
    this._world = world;
    this._group = new THREE.Group();
    this._group.name = 'house-shell';
    scene.add(this._group);
    this.wallsUp = false;
    this._dirty = true;
    /** Bumped every time the walls are rebuilt. */
    this.version = 0;
    this._decorVersion = -1;
    this._heights = null;
    this._paneIn = glassMaterial({ color: 0xcfe6f0, opacity: 0.75, cut: true });
    this._paneOut = glassMaterial({ color: 0x9fc3d6, opacity: 0.85, cut: true });
    this._sunMat = lightPoolMaterial(null);
    this._sunMat.side = THREE.DoubleSide;
    this._spillMat = null;
  }

  /** Something about the walls may have changed; checked on the next frame. */
  invalidate() { this._dirty = true; }

  /** Rooms are re-detected far more often than they change. */
  _signature(roomDetector) {
    const { tilemap, wallManager, doorManager } = this._world;
    return JSON.stringify([
      tilemap.width, tilemap.height, wallManager?.serialise().edges,
      (roomDetector?.rooms ?? []).map(r => [r.type, r.centroid.x, r.centroid.z]),
      doorManager?.doors.map(d => [d.gx, d.gz]),
    ]);
  }

  /** Tile → finish. Furniture tiles are not in RoomDetector's regions, so they adopt a neighbour's. */
  _finishes(roomDetector) {
    const { tilemap } = this._world;
    const walls = this._world.wallManager;
    const map = new Map();
    const queue = [];
    for (const room of roomDetector?.rooms ?? []) {
      const finish = FINISH[room.type] ?? {
        ...DEFAULT_FINISH, wall: PLAYER_ROOM_WALLS[room.id % PLAYER_ROOM_WALLS.length],
      };
      for (const key of room.tiles) { map.set(key, finish); queue.push(key); }
    }
    while (queue.length) {
      const key = queue.shift();
      const [x, z] = key.split(',').map(Number);
      for (const [nx, nz] of [[x + 1, z], [x - 1, z], [x, z + 1], [x, z - 1]]) {
        const k = `${nx},${nz}`;
        if (map.has(k) || tilemap.get(nx, nz) === TILE.WALL) continue;
        if (walls && (walls.hasWall(x, z, nx, nz) || walls.hasDoor(x, z, nx, nz))) continue;
        map.set(k, map.get(key));
        queue.push(k);
      }
    }
    return (x, z) => map.get(`${x},${z}`) ?? DEFAULT_FINISH;
  }

  rebuild(roomDetector) {
    for (const child of [...this._group.children]) disposeGroup(child, this._group);
    const finish = this._finishes(roomDetector);
    const shell = new Batch({ indoor: true, cut: true });
    const outside = new Batch({ cut: true });
    this._windows = [];
    this._mirrorSpot = null;
    this._floors(finish);
    this._perimeter(shell, outside, finish);
    this._interior(shell, finish);
    this._group.add(shell.build(new THREE.Group(), { raycast: false }));
    this._group.add(outside.build(new THREE.Group(), { raycast: false }));
    this.mirror?.place(this._mirrorSpot);
    this._panes();
    this._decor = null;           // went with the old children
    this._decorVersion = -1;
  }

  // ── Floors ────────────────────────────────────────────────────────────────

  _floors(finish) {
    const { tilemap } = this._world;
    const W = tilemap.width, H = tilemap.height;
    const batch = new Batch({ indoor: true });
    for (let z = 1; z < H - 1; z++) {
      for (let x = 1; x < W - 1; x++) {
        const f = finish(x, z);
        // Edge tiles reach under the wall so no gap shows at the skirting.
        const x0 = x === 1 ? 0.3 : x - 0.5, x1 = x === W - 2 ? W - 1.3 : x + 0.5;
        const z0 = z === 1 ? 0.3 : z - 0.5, z1 = z === H - 2 ? H - 1.3 : z + 0.5;
        const g = new THREE.PlaneGeometry(x1 - x0, z1 - z0);
        batch.add(f.floor, g, f.floorColor, { x: (x0 + x1) / 2, z: (z0 + z1) / 2, rx: -Math.PI / 2, grain: 0 });
      }
    }
    const group = batch.build(new THREE.Group(), { castShadow: false, raycast: false });
    for (const floor of group.children) floor.renderOrder = 5;   // after what stands on it (see Exterior's lawn)
    this._group.add(group);
  }

  // ── Outside walls ─────────────────────────────────────────────────────────

  /**
   * Describes the four sides in one frame: `u` runs along the wall, `v` is the
   * distance from the wall tile's centre toward the inside.
   */
  _sides() {
    const W = this._world.tilemap.width, H = this._world.tilemap.height;
    const doors = this._world.doorManager?.doors ?? [];
    const make = (name, len, toWorld, yaw, inTile, onSide, doorAt) => ({
      name, len, toWorld, yaw, inTile, cut: CUT[name],
      windows: DEFAULT_HOUSE_WINDOWS.filter(w => w.side === name).map(w => w.at),
      doors: doors.filter(onSide).map(doorAt),
    });
    return [
      make('north', W, (u, v) => [u, v], 0, u => [u, 1], d => d.gz === 0, d => d.gx),
      make('south', W, (u, v) => [u, H - 1 - v], Math.PI, u => [u, H - 2], d => d.gz === H - 1, d => d.gx),
      make('west', H, (u, v) => [v, u], Math.PI / 2, u => [1, u], d => d.gx === 0, d => d.gz),
      make('east', H, (u, v) => [W - 1 - v, u], -Math.PI / 2, u => [W - 2, u], d => d.gx === W - 1, d => d.gz),
    ];
  }

  _perimeter(shell, outside, finish) {
    for (const s of this._sides()) {
      const at = (u, v, extra = {}) => {
        const [x, z] = s.toWorld(u, v);
        return { x, z, ry: s.yaw, side: s.cut, ...extra };
      };
      const box = (batch, cls, color, w, h, d, u, y, v, extra) => {
        const p = at(u, v, extra);
        batch.box(cls, color, w, h, d, p.x, y, p.z, { r: Math.min(0.012, d * 0.3, h * 0.3, w * 0.3), ...p });
      };
      // A vertical quad facing the room (inside) or the street.
      const face = (batch, cls, color, u0, u1, y0, y1, v, inward, extra) => {
        const g = new THREE.PlaneGeometry(u1 - u0, y1 - y0);
        batch.add(cls, g, color, { ...at((u0 + u1) / 2, v, extra), ry: s.yaw + (inward ? 0 : Math.PI), y: (y0 + y1) / 2, grain: 0 });
      };

      const end0 = OUTER, end1 = s.len - 1 - OUTER;
      const openings = [
        ...s.windows.map(u => ({ u, w: WIN_W, y0: WIN_Y0, y1: WIN_Y1, kind: 'window' })),
        ...s.doors.map(u => ({ u, w: DOOR_W, y0: 0, y1: DOOR_H, kind: 'door' })),
      ].filter(o => o.u > 0.8 && o.u < s.len - 1.8);

      /** Splits a rectangle of wall around every opening. */
      const holes = (u0, u1, y0, y1, emit) => {
        let cursor = u0;
        for (const o of openings.slice().sort((a, b) => a.u - b.u)) {
          const a = Math.max(u0, o.u - o.w / 2), b = Math.min(u1, o.u + o.w / 2);
          if (b <= a) continue;
          if (a > cursor) emit(cursor, a, y0, y1);
          if (o.y0 > y0) emit(a, b, y0, Math.min(o.y0, y1));
          if (o.y1 < y1) emit(a, b, Math.max(o.y1, y0), y1);
          cursor = b;
        }
        if (cursor < u1) emit(cursor, u1, y0, y1);
      };

      // Inside: paint per room, tiled to shoulder height in wet rooms.
      for (let t = 1; t < s.len - 1; t++) {
        const f = finish(...s.inTile(t));
        const u0 = t === 1 ? INNER : t - 0.5, u1 = t === s.len - 2 ? s.len - 1 - INNER : t + 0.5;
        const split = f.wainscot ? 1.32 : 0;
        if (split) holes(u0, u1, 0, split, (a, b, c, d) => face(shell, 'tile', f.wainscot, a, b, c, d, INNER, true));
        holes(u0, u1, split, WALL_H, (a, b, c, d) => face(shell, 'paint', f.wall, a, b, c, d, INNER, true));
        if (split) box(shell, 'ceramic', 0x9fb9bb, u1 - u0, 0.03, 0.03, (u0 + u1) / 2, split, INNER + 0.008, { deco: true });
      }
      // Outside: painted boards.
      holes(end0, end1, 0.1, WALL_H, (a, b, c, d) => face(outside, 'siding', SIDING, a, b, c, d, OUTER, false));
      box(outside, 'trim', TRIM, 0.09, WALL_H, 0.09, end0 + 0.02, WALL_H / 2, OUTER, {});
      box(outside, 'trim', TRIM, 0.09, WALL_H, 0.09, end1 - 0.02, WALL_H / 2, OUTER, {});
      // Foundation, skirting, and the cap that closes a lowered wall.
      const solid = [];
      let c0 = end0;
      for (const o of openings.filter(q => q.kind === 'door').sort((a, b) => a.u - b.u)) {
        solid.push([c0, o.u - o.w / 2]); c0 = o.u + o.w / 2;
      }
      solid.push([c0, end1]);
      for (const [a, b] of solid) {
        box(outside, 'concrete', CONCRETE, b - a + 0.06, 0.18, 0.06, (a + b) / 2, 0.03, OUTER - 0.02, { side: CUT.never });
        box(shell, 'trim', TRIM, b - a - (a === end0 ? 0.26 : 0) - (b === end1 ? 0.26 : 0), 0.12, 0.03,
          (a + b) / 2 + (a === end0 ? 0.13 : 0) - (b === end1 ? 0.13 : 0), 0.06, INNER + 0.01, { side: CUT.never });
        const cap = new THREE.PlaneGeometry(b - a, INNER - OUTER);
        shell.add('trim', cap, TRIM, { ...at((a + b) / 2, (INNER + OUTER) / 2), rx: -Math.PI / 2, ry: 0, rz: s.yaw, y: WALL_H, grain: 0 });
      }

      const mid = (INNER + OUTER) / 2, depth = INNER - OUTER + 0.07;
      for (const o of openings) {
        const deco = { deco: true };
        if (o.kind === 'window') {
          const h = o.y1 - o.y0, cy = (o.y0 + o.y1) / 2;
          for (const e of [-1, 1]) box(shell, 'trim', TRIM, 0.07, h, depth, o.u + e * (o.w / 2 - 0.02), cy, mid, deco);
          box(shell, 'trim', TRIM, o.w + 0.1, 0.08, depth, o.u, o.y1, mid, deco);
          box(shell, 'trim', TRIM, o.w + 0.16, 0.05, depth + 0.12, o.u, o.y0, mid, deco);
          box(shell, 'trim', TRIM, 0.035, h, 0.05, o.u, cy, mid, deco);
          box(shell, 'trim', TRIM, o.w, 0.035, 0.05, o.u, cy + h * 0.14, mid, deco);
          // Curtains: gathered panels on a rail.
          const f = finish(...s.inTile(Math.round(o.u)));
          if (!f.wainscot) {
            const tint = new THREE.Color(f.wall).lerp(new THREE.Color(0xb98a6a), 0.42).getHex();
            for (const e of [-1, 1]) for (let i = 0; i < 4; i++) {
              const p = at(o.u + e * (o.w / 2 + 0.02 + i * 0.05), INNER + 0.055 + (i % 2) * 0.012, deco);
              shell.cyl('fabric', tint, 0.03, 0.036, 1.2, p.x, 1.36, p.z, { seg: 8, ...p });
            }
          }
          const rod = at(o.u, INNER + 0.06, deco);
          shell.cyl('metal', 0x8b7a5e, 0.012, 0.012, o.w + 0.5, rod.x, o.y1 + 0.14, rod.z, { ...rod, rz: Math.PI / 2, ry: 0, rx: 0, seg: 8, ...(Math.abs(Math.sin(s.yaw)) > 0.5 ? { rz: 0, rx: Math.PI / 2 } : {}) });
          this._windows.push({ side: s, u: o.u, w: o.w - 0.1, y0: o.y0 + 0.04, y1: o.y1 - 0.04, v: mid });
        } else {
          for (const e of [-1, 1]) {
            box(shell, 'trim', TRIM, 0.1, DOOR_H, depth, o.u + e * (o.w / 2 + 0.03), DOOR_H / 2, mid, { side: CUT.never });
          }
          box(shell, 'trim', TRIM, o.w + 0.2, 0.12, depth, o.u, DOOR_H + 0.05, mid, { side: CUT.never });
          box(outside, 'concrete', CONCRETE, o.w, 0.05, depth + 0.1, o.u, 0.0, mid, { side: CUT.never });
          // Porch hood on two brackets.
          const p = at(o.u, -0.22, deco);
          outside.box('roof', ROOF, o.w + 0.6, 0.07, 0.95, p.x, DOOR_H + 0.32, p.z,
            { ...p, rx: Math.cos(s.yaw) * -0.3, rz: 0 });
          for (const e of [-1, 1]) box(outside, 'trim', TRIM, 0.05, 0.34, 0.05, o.u + e * (o.w / 2 + 0.16), DOOR_H + 0.14, OUTER - 0.04, deco);
        }
      }

      this._eaves(outside, s, at, box);
      this._pictures(shell, s, box, openings, finish);
      this._findMirror(shell, s, box, at, openings, finish);
    }
  }

  /**
   * The start of a roof: a tiled slope rising from gutter to wall head. It hangs
   * outward only, and goes away with its wall, so it can never cover a room.
   */
  _eaves(outside, s, at, box) {
    const out = 0.62, yEave = WALL_H - 0.1, yHead = WALL_H + 0.36;
    const a0 = OUTER - out, a1 = s.len - 1 - OUTER + out;    // eave line, corner to corner
    const b0 = INNER, b1 = s.len - 1 - INNER;                // wall head
    const p = (u, y, v) => { const [x, z] = s.toWorld(u, v); return [x, y, z]; };
    const quad = (A, B, C, D) => {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute([...A, ...B, ...C, ...D], 3));
      g.setIndex([0, 1, 2, 0, 2, 3]);
      g.computeVertexNormals();
      if (g.attributes.normal.getY(0) < 0) { g.setIndex([0, 2, 1, 0, 3, 2]); g.computeVertexNormals(); }
      return g;
    };
    const deco = { side: s.cut, deco: true };
    outside.add('roof', quad(p(a0, yEave, OUTER - out), p(a1, yEave, OUTER - out), p(b1, yHead, INNER), p(b0, yHead, INNER)),
      ROOF, { ...deco, grain: 0 });
    if (this._roofTiles) {
      // Real tiles on the slope: rows overlap, no two quite the same red or tilt.
      const rows = 5, slope = Math.atan2(yHead - yEave, INNER - OUTER + out), tone = new THREE.Color();
      for (let j = 0; j < rows; j++) {
        const k = (j + 0.5) / rows, v = OUTER - out + (INNER - OUTER + out) * k, y = yEave + (yHead - yEave) * k + 0.02;
        const u0 = a0 + (b0 - a0) * k + 0.1, u1 = a1 + (b1 - a1) * k - 0.1;
        for (let u = u0 + (j % 2) * 0.12, i = 0; u < u1; u += 0.245, i++) {
          const h = Math.abs(Math.sin(u * 91.7 + j * 47.3 + s.cut * 13));
          const p = at(u, v, deco);
          const g = new THREE.BoxGeometry(0.225, 0.028, 0.24).rotateX(-slope + 0.1 + h * 0.03);
          outside.add('roof', g, tone.set(ROOF).multiplyScalar(0.8 + h * 0.42).clone(), { ...p, y: y + h * 0.008, grain: 0 });
        }
      }
    }
    box(outside, 'trim', TRIM, a1 - a0, 0.16, 0.04, (a0 + a1) / 2, yEave - 0.05, OUTER - out + 0.02, deco);
    box(outside, 'metal', 0xd8d4cb, a1 - a0 + 0.04, 0.08, 0.09, (a0 + a1) / 2, yEave + 0.01, OUTER - out - 0.03, deco);
    box(outside, 'trim', TRIM, b1 - b0 + 0.1, 0.4, 0.05, (b0 + b1) / 2, WALL_H + 0.18, INNER + 0.0, deco);
    box(outside, 'trim', 0xe9e3d6, b1 - b0 + 0.16, 0.05, 0.12, (b0 + b1) / 2, WALL_H + 0.39, INNER - 0.01, deco);
    // Downpipe at one corner.
    const d = at(a0 + out + 0.14, OUTER - 0.06, deco);
    outside.cyl('metal', 0xd8d4cb, 0.03, 0.03, WALL_H, d.x, WALL_H / 2, d.z, { ...d, ry: 0, seg: 8 });
  }

  /** Framed pictures on free stretches of wall: never on a window, a door or behind tall furniture. */
  _pictures(shell, s, box, openings, finish) {
    const tall = new Set(['fridge', 'bookshelf', 'shower', 'workbench', 'piano', 'floor_lamp', 'wall_sconce']);
    const busy = this._world.furniture.filter(f => tall.has(f.id)).map(f => `${f.gx},${f.gz}`);
    const art = [0x6f9486, 0xc08a52, 0x5c749c, 0xb0606e, 0xd3b45a];
    let hung = 0;
    for (let t = 2; t < s.len - 2 && hung < 3; t++) {
      if (openings.some(o => Math.abs(o.u - t) < 1.35)) continue;
      const [x, z] = s.inTile(t);
      if (finish(x, z).wainscot || busy.includes(`${x},${z}`)) continue;
      if ((t * 5 + s.cut * 3) % 3 !== 0) continue;
      const w = 0.5 + ((t * 7) % 3) * 0.12, h = 0.42 + ((t * 5) % 3) * 0.1, tint = art[(t + s.cut) % art.length];
      box(shell, 'wood', 0x4b3626, w, h, 0.04, t, 1.45, INNER + 0.02, { deco: true });
      box(shell, 'paint', 0xf3efe6, w - 0.08, h - 0.08, 0.02, t, 1.45, INNER + 0.036, { deco: true });
      box(shell, 'paint', tint, w - 0.2, h - 0.2, 0.02, t, 1.45, INNER + 0.042, { deco: true });
      hung++;
    }
  }

  /** The first washbasin standing against an outside wall of a bathroom gets the mirror. */
  _findMirror(shell, s, box, at, openings, finish) {
    if (this._mirrorSpot || !this.mirror) return;
    const basin = this._world.furniture.find(f => {
      if (f.id !== 'sink' || finish(f.gx, f.gz) !== FINISH.bathroom) return false;
      const t = s.cut === CUT.north || s.cut === CUT.south ? f.gx : f.gz, [x, z] = s.inTile(t);
      return x === f.gx && z === f.gz && !openings.some(o => Math.abs(o.u - t) < 1.05);
    });
    if (!basin) return;
    const u = s.cut === CUT.north || s.cut === CUT.south ? basin.gx : basin.gz, w = 0.92, h = 0.92, y = 1.52;
    for (const e of [-1, 1]) {
      box(shell, 'wood', 0x7a5a40, 0.05, h + 0.1, 0.05, u + e * (w / 2 + 0.02), y, INNER + 0.025, { deco: true });
      box(shell, 'wood', 0x7a5a40, w + 0.09, 0.05, 0.05, u, y + e * (h / 2 + 0.02), INNER + 0.025, { deco: true });
    }
    const p = at(u, INNER + 0.032);
    this._mirrorSpot = { x: p.x, y, z: p.z, yaw: s.yaw, w, h, side: s.cut };
  }

  // ── Inside walls ──────────────────────────────────────────────────────────

  _interior(shell, finish) {
    const wm = this._world.wallManager;
    if (!wm) return;
    const { edges } = wm.serialise();
    const has = (x1, z1, x2, z2) => wm.hasWall(x1, z1, x2, z2) || wm.hasDoor(x1, z1, x2, z2);
    for (const e of edges) {
      const acrossX = e.z1 === e.z2;                        // tiles side by side in x → wall runs along z
      const cx = (e.x1 + e.x2) / 2, cz = (e.z1 + e.z2) / 2;
      const side = acrossX ? CUT.alongZ : CUT.alongX;
      const [dx, dz] = acrossX ? [0, 1] : [1, 0];
      // Run into the neighbouring wall where this one ends, so corners close.
      const lo = has(e.x1 - dx, e.z1 - dz, e.x2 - dx, e.z2 - dz) ? 0.5 : 0.5 + HALF_T;
      const hi = has(e.x1 + dx, e.z1 + dz, e.x2 + dx, e.z2 + dz) ? 0.5 : 0.5 + HALF_T;
      const len = lo + hi, shift = (hi - lo) / 2;
      const a = finish(Math.min(e.x1, e.x2), Math.min(e.z1, e.z2));
      const b = finish(Math.max(e.x1, e.x2), Math.max(e.z1, e.z2));
      const box = (cls, color, l, h, t, along, y, off, extra = {}) => {
        const x = cx + dx * along + (acrossX ? off : 0), z = cz + dz * along + (acrossX ? 0 : off);
        shell.box(cls, color, acrossX ? t : l, h, acrossX ? l : t, x, y, z,
          { r: Math.min(0.01, t * 0.3, h * 0.3), side, ...extra });
      };
      const painted = (l, y0, y1, along) => {
        for (const [f, sgn] of [[a, -1], [b, 1]]) {
          const split = f.wainscot ? Math.min(y1, Math.max(y0, 1.32)) : y0;
          for (const [cls, color, c, d] of [['tile', f.wainscot, y0, split], ['paint', f.wall, split, y1]]) {
            if (d - c < 0.01) continue;
            const g = new THREE.PlaneGeometry(l, d - c);
            const ry = acrossX ? sgn * Math.PI / 2 : (sgn > 0 ? 0 : Math.PI);
            shell.add(cls, g, color, {
              x: cx + dx * along + (acrossX ? sgn * HALF_T : 0), y: (c + d) / 2,
              z: cz + dz * along + (acrossX ? 0 : sgn * HALF_T), ry, side, grain: 0,
            });
          }
        }
      };
      const cap = (l, along) => {
        const g = new THREE.PlaneGeometry(acrossX ? HALF_T * 2 : l, acrossX ? l : HALF_T * 2);
        shell.add('trim', g, TRIM, { x: cx + dx * along, y: WALL_H, z: cz + dz * along, rx: -Math.PI / 2, side, grain: 0 });
      };
      if (e.type === 'wall') {
        painted(len, 0, WALL_H, shift);
        cap(len, shift);
        for (const sgn of [-1, 1]) box('trim', TRIM, len, 0.11, 0.024, shift, 0.055, sgn * (HALF_T + 0.008), { side: CUT.never });
        // Closed ends, for the last segment of a run.
        for (const [end, open] of [[-lo, lo > 0.5], [hi, hi > 0.5]]) {
          if (!open) continue;
          const g = new THREE.PlaneGeometry(HALF_T * 2, WALL_H);
          const s = Math.sign(end);
          shell.add('trim', g, TRIM, { x: cx + dx * end, y: WALL_H / 2, z: cz + dz * end,
            ry: acrossX ? (s > 0 ? 0 : Math.PI) : s * Math.PI / 2, side, grain: 1 });
        }
      } else {
        // Doorway: jambs and lintel stay up so a door always reads as a door.
        const never = { side: CUT.never };
        for (const sgn of [-1, 1]) box('trim', TRIM, 0.08, DOOR_H, HALF_T * 2 + 0.05, sgn * 0.46, DOOR_H / 2, 0, never);
        box('trim', TRIM, 1.04, 0.09, HALF_T * 2 + 0.06, 0, DOOR_H + 0.02, 0, never);
        painted(1, DOOR_H + 0.06, WALL_H, 0);
        const g = new THREE.PlaneGeometry(acrossX ? HALF_T * 2 : 1, acrossX ? 1 : HALF_T * 2);
        shell.add('trim', g, TRIM, { x: cx, y: WALL_H, z: cz, rx: -Math.PI / 2, side, deco: true, grain: 0 });
        // The leaf stands open against the wall of the room it serves.
        const swing = 0.4, hx = cx + dx * -0.4, hz = cz + dz * -0.4;
        const into = finish(e.x1, e.z1) === FINISH.hall ? 1 : -1;
        const leaf = acrossX
          ? { w: 0.8, x: hx + into * (HALF_T + swing), z: hz, d: 0.045 }
          : { w: 0.045, x: hx, z: hz + into * (HALF_T + swing), d: 0.8 };
        shell.box('wood', 0xa9743f, leaf.w, DOOR_H - 0.06, leaf.d, leaf.x, DOOR_H / 2, leaf.z, { ...never, grain: 1 });
        for (const y of [0.55, 1.38]) {
          shell.box('wood', 0x946233, leaf.w > 0.1 ? 0.52 : 0.06, y > 1 ? 0.74 : 0.62, leaf.d > 0.1 ? 0.52 : 0.06,
            leaf.x, y, leaf.z, { ...never, grain: 1 });
        }
        shell.ball('metal', 0xd1b06a, 0.03, leaf.x + (acrossX ? into * 0.32 : 0.05), 0.98, leaf.z + (acrossX ? 0.05 : into * 0.32), { ...never, seg: 8 });
      }
    }
  }

  // ── Glass and light through it ────────────────────────────────────────────

  _panes() {
    const pane = (win, inward, mat) => {
      const g = new THREE.PlaneGeometry(win.w, win.y1 - win.y0);
      const [x, z] = win.side.toWorld(win.u, win.v);
      g.applyMatrix4(new THREE.Matrix4().makeRotationY(win.side.yaw + (inward ? 0 : Math.PI)).setPosition(x, (win.y0 + win.y1) / 2, z));
      const n = g.attributes.position.count, cut = new Float32Array(n * 2);
      for (let i = 0; i < n; i++) { cut[i * 2] = win.side.cut; cut[i * 2 + 1] = 1; }
      g.setAttribute('aCut', new THREE.BufferAttribute(cut, 2));
      const m = new THREE.Mesh(g, mat);
      m.raycast = () => {};
      m.renderOrder = 6;
      this._group.add(m);
    };
    for (const w of this._windows) { pane(w, true, this._paneIn); pane(w, false, this._paneOut); }

    // One quad per window, re-projected along the sun every time it moves.
    const n = this._windows.length;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 12), 3));
    geo.setIndex(Array.from({ length: n }, (_, i) => [0, 1, 2, 0, 2, 3].map(k => k + i * 4)).flat());
    this._sunPatches = new THREE.Mesh(geo, this._sunMat);
    this._sunPatches.frustumCulled = false;
    this._sunPatches.renderOrder = -2;
    this._sunPatches.raycast = () => {};
    this._sunPatches.visible = false;
    this._group.add(this._sunPatches);
  }

  /**
   * Projects each window onto the floor along the sun.
   * @param {THREE.Vector3} toSun unit vector toward the sun
   * @param {THREE.Color} color light added inside the patch
   */
  setSun(toSun, color) {
    if (!this._sunPatches) return;
    this._sunMat.color.copy(color);
    const lit = color.r + color.g + color.b > 0.01 && toSun.y > 0.12;
    this._sunPatches.visible = lit;
    this._beams = [];
    this._beamsStale = true;
    if (!lit) return;
    const W = this._world.tilemap.width, H = this._world.tilemap.height;
    const pos = this._sunPatches.geometry.attributes.position;
    const kx = -toSun.x / toSun.y, kz = -toSun.z / toSun.y;
    this._windows.forEach((w, i) => {
      const [nx, nz] = NORMALS[w.side.cut];
      const into = nx * toSun.x + nz * toSun.z > 0.08;       // the sun is on this window's side
      const corners = [[-1, w.y0], [1, w.y0], [1, w.y1], [-1, w.y1]];
      const beam = { lit: into, side: w.side.cut, top: [], floor: [] };
      this._beams.push(beam);
      corners.forEach(([e, y], c) => {
        const [x, z] = w.side.toWorld(w.u + e * w.w / 2, INNER);
        const fx = Math.min(W - 1.5, Math.max(0.5, x + kx * y)), fz = Math.min(H - 1.5, Math.max(0.5, z + kz * y));
        beam.top.push([x, y, z]);
        beam.floor.push([fx, 0.02, fz]);
        pos.setXYZ(i * 4 + c, into ? fx : 0, into ? 0.016 : -5, into ? fz : 0);
      });
    });
    pos.needsUpdate = true;
  }

  /** Window centres on the outside, for the light that spills onto the lawn. */
  get windows() {
    return (this._windows ?? []).map(w => {
      const [x, z] = w.side.toWorld(w.u, OUTER);
      const [nx, nz] = NORMALS[w.side.cut];
      return { x, z, nx, nz };
    });
  }

  /** 0 day … 1 night: from outside the panes glow, from inside they go dark. */
  setNight(t) {
    this._paneOut.emissive.setRGB(1.0 * t, 0.66 * t, 0.3 * t);
    this._paneIn.color.setHex(0xcfe6f0).lerp(new THREE.Color(0x1d2b45), t);
    this._paneIn.emissive.setRGB(0.42, 0.55, 0.62).multiplyScalar(0.45 * (1 - t));
  }

  // ── Rugs and plants ───────────────────────────────────────────────────────

  /** Loose dressing, laid relative to the furniture and rebuilt when it moves. */
  _dress() {
    if (this._decor) disposeGroup(this._decor, this._group);
    const world = this._world;
    const W = world.tilemap.width, H = world.tilemap.height;
    const batch = new Batch({ indoor: true, grime: 0.25 });
    const find = (id) => world.furniture.filter(f => f.id === id);
    const roomBounds = (gx, gz) => {
      // Grow from the anchor until a wall in each direction: a rug never crosses one.
      const pass = (a, b, c, d) => world.wallManager?.isPassable(a, b, c, d) ?? true;
      const reach = (dx, dz) => {
        let n = 0;
        while (n < 6 && world.tilemap.get(gx + dx * (n + 1), gz + dz * (n + 1)) !== TILE.WALL
          && pass(gx + dx * n, gz + dz * n, gx + dx * (n + 1), gz + dz * (n + 1))
          && !world.wallManager?.hasDoor(gx + dx * n, gz + dz * n, gx + dx * (n + 1), gz + dz * (n + 1))) n++;
        return n + 0.4;
      };
      return { x0: gx - reach(-1, 0), x1: gx + reach(1, 0), z0: gz - reach(0, -1), z1: gz + reach(0, 1) };
    };
    const rug = (ax, az, cx, cz, w, d, field, border) => {
      const b = roomBounds(ax, az);
      const x0 = Math.max(b.x0, cx - w / 2), x1 = Math.min(b.x1, cx + w / 2);
      const z0 = Math.max(b.z0, cz - d / 2), z1 = Math.min(b.z1, cz + d / 2);
      const rw = x1 - x0, rd = z1 - z0;
      if (rw < 0.8 || rd < 0.8) return;
      const x = (x0 + x1) / 2, z = (z0 + z1) / 2;
      batch.box('carpet', border, rw, 0.012, rd, x, 0.006, z, { r: 0.005 });
      batch.box('carpet', field, rw - 0.26, 0.004, rd - 0.26, x, 0.013, z, { r: 0.001 });
      batch.box('carpet', border, rw - 0.5, 0.003, 0.05, x, 0.0155, z - rd / 2 + 0.32, { r: 0.001 });
      batch.box('carpet', border, rw - 0.5, 0.003, 0.05, x, 0.0155, z + rd / 2 - 0.32, { r: 0.001 });
    };
    const couches = find('couch');
    if (couches.length) {
      const f = couches[0].facing();
      const mx = couches.reduce((s, c) => s + c.gx, 0) / couches.length;
      const mz = couches.reduce((s, c) => s + c.gz, 0) / couches.length;
      rug(couches[0].gx, couches[0].gz, mx + f.dx * 1.6, mz + f.dz * 1.6, f.dx ? 2.7 : 3.6, f.dx ? 3.6 : 2.7, 0x9a4c3c, 0xdccfae);
    }
    for (const b of find('bed')) {
      const { dx, dz } = b.facing(), bx = b.gx - dx, bz = b.gz - dz;
      fitBed(b.mesh, world.tilemap.get(bx, bz) === TILE.FLOOR
        && (world.wallManager?.isPassable(b.gx, b.gz, bx, bz) ?? true)
        && !world.wallManager?.hasDoor(b.gx, b.gz, bx, bz));
    }
    for (const b of find('bed').slice(0, 2)) {
      const f = b.facing();
      rug(b.gx, b.gz, b.gx + f.dx * 0.9, b.gz + f.dz * 0.9, f.dx ? 1.5 : 1.7, f.dx ? 1.7 : 1.5, 0x6e83a0, 0xe5ddca);
    }
    const shower = find('shower')[0];
    if (shower) {
      const f = shower.facing();
      rug(shower.gx, shower.gz, shower.gx + f.dx * 0.95, shower.gz + f.dz * 0.95, 0.95, 0.85, 0xe9efee, 0x8fb4b8);
    }

    // Plants in free corners: the least-trafficked tiles (decor is no obstacle).
    const taken = new Set(world.furniture.map(f => `${f.gx},${f.gz}`));
    for (const [x, z, i] of [[1, 1, 0], [1, H - 2, 1], [W - 2, 1, 2], [W - 2, H - 2, 3]]) {
      if (taken.has(`${x},${z}`)) continue;
      const px = x + (x === 1 ? -0.18 : 0.18), pz = z + (z === 1 ? -0.18 : 0.18);
      batch.cyl('ceramic', [0xb7694a, 0xe8e2d4, 0x6f8f8c, 0xb7694a][i], 0.17, 0.12, 0.3, px, 0.15, pz, { seg: 16 });
      batch.cyl('ceramic', [0xc27a5b, 0xf2ede2, 0x7fa09d, 0xc27a5b][i], 0.185, 0.185, 0.04, px, 0.3, pz, { seg: 16 });
      batch.cyl('soil', 0x4a3626, 0.16, 0.16, 0.02, px, 0.315, pz, { seg: 12 });
      for (let k = 0; k < 9; k++) {
        const a = k * 2.4 + i, r = 0.1 + (k % 3) * 0.05, y = 0.5 + (k % 4) * 0.13;
        batch.add('leaf', leafBlob(0.12, k + i * 5, 1), k % 2 ? 0x5e9a4c : 0x3f7a3c, {
          x: px + Math.cos(a) * r, y, z: pz + Math.sin(a) * r, rz: Math.cos(a) * -0.7, rx: Math.sin(a) * 0.7,
          scale: new THREE.Vector3(0.5, 1.5, 0.75),
        });
      }
      batch.cyl('wood', 0x6b5236, 0.012, 0.02, 0.4, px, 0.5, pz, { seg: 6 });
    }
    this._decor = batch.build(new THREE.Group(), { raycast: false });
    this._decor.name = 'interior-decor';
    this._group.add(this._decor);
  }

  /** True while a wall group stands at (nearly) full height. */
  isUp(group) { return VIEW.uCut.value[group] > WALL_H - 0.15; }

  /** Sunbeams: rebuilt when the sun or the cutaway moves, animated every frame. */
  updateShafts(dt, sunHeight, sunlight, color, pixelsPerTile) {
    if (!this._shafts) return;
    const strength = shaftStrength(sunHeight, sunlight);
    const walls = [0, 1, 2, 3].map(g => (this.isUp(g) ? 1 : 0)).join('');
    if (strength > 0.01 && (this._beamsStale || this._beamWalls !== walls)) {
      this._beamsStale = false;
      this._beamWalls = walls;
      this._shafts.rebuild(this._beams ?? [], g => this.isUp(g));
    }
    this._shafts.update(dt, strength, color, pixelsPerTile);
  }

  // ── Per frame ─────────────────────────────────────────────────────────────

  /**
   * @param {number} dt real seconds
   * @param {number} angle camera azimuth
   * @returns {boolean} true while anything that casts a shadow is changing
   */
  update(dt, angle, roomDetector) {
    let changed = false;
    if (this._dirty) {
      this._dirty = false;
      const signature = this._signature(roomDetector);
      if (signature !== this._built) {
        this._built = signature;
        this.version++;
        this.rebuild(roomDetector);
        changed = true;
      }
    }
    if (this._decorVersion !== this._world.furnitureVersion) {
      this._decorVersion = this._world.furnitureVersion;
      this._dress();
      changed = true;
    }
    const cut = VIEW.uCut.value;
    const first = !this._heights;
    this._heights ??= new Float32Array(6);
    const k = first ? 1 : 1 - Math.exp(-dt * 11);
    for (let g = 0; g < 6; g++) {
      const target = cutHeight(g, angle, { wallsUp: this.wallsUp });
      const next = this._heights[g] + (target - this._heights[g]) * k;
      this._heights[g] = Math.abs(target - next) < 0.004 ? target : next;
      if (Math.abs(cut[g] - this._heights[g]) > 0.001) { cut[g] = this._heights[g]; changed = true; }
    }
    return changed;
  }
}
