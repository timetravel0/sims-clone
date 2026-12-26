import * as THREE from 'three';
import { ObjectRegistry } from '../systems/ObjectRegistry.js';
import cfg from '../config/gameConfig.js';
import { VIEW } from './materials.js';

/**
 * InteriorLighting — makes lamps actually light the house after dusk.
 *
 * A fixture is any placed furniture whose catalogue definition carries a
 * `light: { color, intensity, y, range }` descriptor (see objectCatalog.js).
 * Three things happen to it at night:
 *
 *  1. **Every** fixture's shade/bulb fades its emissive up. Free.
 *  2. **Every** fixture lights its room through the light field, which stops at
 *     walls (see LightField.js). One texture fetch for the whole house.
 *  3. A small **fixed pool** of real PointLights is parked on the fixtures
 *     closest to a Sim: they give the room in use shape and highlights.
 *
 * Why a fixed pool instead of one light per lamp: the number of lights in a
 * scene is baked into every material's shader program, so adding lights at
 * dusk would recompile every material mid-game (a visible hitch). The pool is
 * created once at the size the quality tier allows, lives in the scene forever,
 * and is switched with intensity alone.
 *
 * ADR-0001: view layer only — nothing here feeds back into sim state.
 */

/** `render.interiorLightPool` overrides the tier; null or absent leaves it to the tier. */
const POOL_SIZE = cfg.render?.interiorLightPool ?? 1;

/** Field light at full night. The field stores half values (see LightField). */
const FIELD_STRENGTH = 1.5;
/** Real lights add on top of the field, so each carries only part of the lamp. */
const POOL_SHARE = 2.4;
/** Seconds between pool→fixture reassignments (lights need not chase a Sim). */
const REASSIGN_INTERVAL = 0.75;

export class InteriorLighting {
  /**
   * @param {THREE.Scene} scene
   * @param {import('./World.js').World} world
   * @param {{poolSize?: number}} [opts]
   */
  constructor(scene, world, { poolSize = POOL_SIZE } = {}) {
    this._scene = scene;
    this._world = world;
    this._fixtures = [];        // { furniture, light } placed lamps
    this._shadeMats = new Set();
    this._seenVersion = -1;
    this._nightT = -1;
    this._sinceReassign = REASSIGN_INTERVAL;
    this._scratch = new THREE.Color();
    this._pool = [];
    for (let i = 0; i < poolSize; i++) {
      // decay 1.25 (softer than physical 2.0): a room lit by one bulb has to
      // read as lit across the whole room, not as a bright spot on one tile.
      const light = new THREE.PointLight(0xffd9a0, 0, 6, 1.25);
      light.castShadow = false;   // shadow-casting point lights are 6 extra passes
      scene.add(light);
      this._pool.push(light);
    }
  }

  /** Re-collects fixtures from the world's current furniture set. */
  refresh() {
    this._fixtures = [];
    this._shadeMats.clear();
    for (const furniture of this._world.furniture ?? []) {
      const def = ObjectRegistry.get?.(furniture.id);
      if (!def?.light) continue;
      this._fixtures.push({ furniture, light: def.light });
      furniture.mesh.traverse(part => {
        if (part.isMesh && part.userData.lightShade && part.material) {
          this._shadeMats.add(part.material);
        }
      });
    }
    this._seenVersion = this._world.furnitureVersion ?? 0;
    this._sinceReassign = REASSIGN_INTERVAL;   // re-place the pool immediately
    this._nightT = -1;                          // and re-apply the current state
  }

  /**
   * @param {number} f   night factor, 0 = full day … 1 = deep night
   * @param {number} dt  real seconds since the last call
   * @param {Array}  sims live sims, used to pick which lamps get a real light
   */
  update(f, dt = 0, sims = []) {
    if ((this._world.furnitureVersion ?? 0) !== this._seenVersion) this.refresh();
    const t = Math.min(1, Math.max(0, f));

    if (t !== this._nightT) {
      this._nightT = t;
      // Shades: black by day, warm by night. One write per distinct material.
      for (const mat of this._shadeMats) {
        mat.emissive.copy(this._scratch.set(0xffe6b8)).multiplyScalar(t * 1.15);
      }
      VIEW.uLamp.value = t * FIELD_STRENGTH;
    }

    if (t === 0) {
      // Fully off — and no per-frame work at all for the whole daytime.
      if (this._poolLit) {
        for (const light of this._pool) light.intensity = 0;
        this._poolLit = false;
      }
      return;
    }
    this._poolLit = true;

    this._sinceReassign += dt;
    if (this._sinceReassign >= REASSIGN_INTERVAL) {
      this._sinceReassign = 0;
      this._assignPool(sims);
    }
    for (const light of this._pool) {
      light.intensity = (light.userData.baseIntensity ?? 0) * t * POOL_SHARE;
    }
  }

  /**
   * Parks each pooled light on a fixture, preferring the ones nearest to a Sim
   * so the occupied room is lit. Fixtures are ranked by squared distance to the
   * closest Sim; with no Sims on the lot the placement order decides.
   */
  _assignPool(sims) {
    const lit = sims.filter(s => !s._atWork && !s._outing);
    for (const fx of this._fixtures) {
      let best = Infinity;
      for (const sim of lit) {
        const dx = sim.worldX - fx.furniture.gx;
        const dz = sim.worldZ - fx.furniture.gz;
        const d2 = dx * dx + dz * dz;
        if (d2 < best) best = d2;
      }
      fx.score = best;
    }
    const ranked = this._fixtures.slice().sort((a, b) => a.score - b.score);
    this._pool.forEach((light, i) => {
      const fx = ranked[i];
      if (!fx) { light.userData.baseIntensity = 0; return; }
      light.position.set(fx.furniture.gx, fx.light.y ?? 1.1, fx.furniture.gz);
      light.color.set(fx.light.color ?? 0xffd9a0);
      light.distance = fx.light.range ?? 6;
      light.userData.baseIntensity = fx.light.intensity ?? 1;
    });
  }
}
