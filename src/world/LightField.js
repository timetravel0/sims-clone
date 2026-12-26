/**
 * LightField — where lamp light and shade fall on the floor plan.
 *
 * A small texture covering the lot (8 texels per tile). RGB is the light every
 * lamp sends to that spot, with a line-of-sight test against walls: light fills
 * its room, spills through doorways and stops at masonry. Alpha is occlusion:
 * darker along walls, in corners and under furniture.
 *
 * It is computed on the CPU, only when a wall or an object changes, and read by
 * every indoor material for a single texture fetch. That is why a house can have
 * thirty lamps while the number of real lights stays what the tier allows — the
 * count is compiled into every shader and cannot grow at dusk (ADR-0010).
 *
 * ADR-0001: view layer only. It reads walls and furniture, and writes a texture.
 */
import * as THREE from 'three';
import { TILE } from './TileMap.js';
import { ObjectRegistry } from '../systems/ObjectRegistry.js';
import { VIEW } from './materials.js';

const PER_TILE = 8;
/** Stored light is halved so that overlapping lamps do not clip at 8 bits. */
const SCALE = 0.5;

/**
 * True if a straight line between two points on the plan crosses no wall.
 * Walks tile to tile; `passable` answers for the edge between two neighbours.
 */
export function hasLineOfSight(x0, z0, x1, z1, passable) {
  let cx = Math.round(x0), cz = Math.round(z0);
  const tx = Math.round(x1), tz = Math.round(z1);
  const dx = x1 - x0, dz = z1 - z0;
  const sx = Math.sign(dx), sz = Math.sign(dz);
  for (let guard = 0; guard < 64 && (cx !== tx || cz !== tz); guard++) {
    const kx = sx ? (cx + sx * 0.5 - x0) / dx : Infinity;
    const kz = sz ? (cz + sz * 0.5 - z0) / dz : Infinity;
    const nx = kx <= kz ? cx + sx : cx, nz = kx <= kz ? cz : cz + sz;
    if (!passable(cx, cz, nx, nz)) return false;
    cx = nx; cz = nz;
  }
  return true;
}

export class LightField {
  constructor(world) {
    this._world = world;
    this._texture = null;
  }

  /** Recomputes the texture from the current walls and furniture. */
  rebuild() {
    const { tilemap, furniture } = this._world;
    const walls = this._world.wallManager;
    const W = tilemap.width, H = tilemap.height;
    const w = W * PER_TILE, h = H * PER_TILE;
    if (!this._texture || this._texture.image.width !== w || this._texture.image.height !== h) {
      this._texture?.dispose();
      this._texture = new THREE.DataTexture(new Uint8Array(w * h * 4), w, h, THREE.RGBAFormat);
      this._texture.minFilter = this._texture.magFilter = THREE.LinearFilter;
      VIEW.uField.value = this._texture;
      // Tile centres sit on integers, so the plan starts at −0.5.
      VIEW.uFieldXf.value.set(1 / W, 1 / H, 0.5 / W, 0.5 / H);
    }
    const data = this._texture.image.data;
    const solid = (x, z) => tilemap.get(x, z) === TILE.WALL;
    const open = (x1, z1, x2, z2) => walls?.isPassable(x1, z1, x2, z2) ?? true;

    const lamps = [];
    for (const f of furniture) {
      const light = ObjectRegistry.get?.(f.id)?.light;
      if (!light) continue;
      const c = new THREE.Color(light.color ?? 0xffd9a0);
      lamps.push({ x: f.gx, z: f.gz, c, power: light.intensity ?? 1, range: light.range ?? 6 });
    }
    const spill = Math.min(1, lamps.length / 4);
    const boxes = furniture.filter(f => !f.overhead);

    for (let j = 0; j < h; j++) {
      const z = (j + 0.5) / PER_TILE - 0.5;
      for (let i = 0; i < w; i++) {
        const x = (i + 0.5) / PER_TILE - 0.5;
        const gx = Math.round(x), gz = Math.round(z);
        // A lit house is never pitch dark in the next room.
        let r = spill * 0.17, g = spill * 0.135, b = spill * 0.1;
        // Perimeter texels stand for the wall face of the tile just inside.
        const lx = Math.min(W - 1.51, Math.max(0.51, x)), lz = Math.min(H - 1.51, Math.max(0.51, z));
        for (const lamp of lamps) {
          const dx = lx - lamp.x, dz = lz - lamp.z, d2 = dx * dx + dz * dz;
          if (d2 > lamp.range * lamp.range) continue;
          if (!hasLineOfSight(lamp.x, lamp.z, lx, lz, open)) continue;
          const edge = 1 - d2 / (lamp.range * lamp.range);
          const k = lamp.power * edge * edge / (1 + d2 * 0.22);
          r += lamp.c.r * k; g += lamp.c.g * k; b += lamp.c.b * k;
        }

        // Occlusion: distance to the nearest wall on each side of this tile.
        let shade = 1;
        const fx = x - gx, fz = z - gz;
        for (const [nx, nz, d] of [[1, 0, 0.5 - fx], [-1, 0, 0.5 + fx], [0, 1, 0.5 - fz], [0, -1, 0.5 + fz]]) {
          if (d < 0.5 && (solid(gx + nx, gz + nz) || !open(gx, gz, gx + nx, gz + nz))) {
            const t = 1 - d / 0.5;
            shade *= 1 - 0.42 * t * t;
          }
        }
        for (const f of boxes) {
          const d = Math.max(Math.abs(x - f.gx), Math.abs(z - f.gz)) - 0.36;
          if (d < 0.22) shade *= 1 - 0.4 * (1 - Math.max(0, d) / 0.22);
        }
        const o = (j * w + i) * 4;
        data[o] = Math.min(255, r * SCALE * 255);
        data[o + 1] = Math.min(255, g * SCALE * 255);
        data[o + 2] = Math.min(255, b * SCALE * 255);
        data[o + 3] = Math.max(0.3, shade) * 255;
      }
    }
    this._texture.needsUpdate = true;
  }

  dispose() { this._texture?.dispose(); }
}
