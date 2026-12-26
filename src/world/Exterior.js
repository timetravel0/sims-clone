import * as THREE from 'three';
import { Batch, softBox, leafBlob, disposeGroup } from './geometry.js';
import { surface, lightPoolMaterial } from './materials.js';
import { radialTexture, makeShadowBlob } from './procTextures.js';

/**
 * Exterior — purely decorative surroundings for the home lot (ADR-0001: view
 * layer only; nothing here touches the tilemap, pathfinding or sim state).
 *
 * Lawn, street with moving cars, pavement, drive, path, fence, trees, planting,
 * mailbox and street lamps, laid out from the size of the lot so an expanded lot
 * keeps its garden. The house itself is HouseShell's.
 *
 * Light on the ground at night — under the lamps and outside the windows — is
 * painted with `lightPoolMaterial`: it brightens the lawn that is already there
 * and adds no light to the scene (the light count is fixed, ADR-0010).
 *
 * `update(dt)` animates the cars with REAL elapsed seconds (not game-scaled
 * time) so street life looks natural at any simulation speed and even while
 * the game is paused. Instantiated only by the browser Game — HeadlessRuntime
 * never constructs it.
 */

const LAWN = new THREE.Color(0x7fa65a);
const FOLIAGE = [[0x4f8a3f, 0x8ab85a], [0x3f7a3f, 0x74a852], [0x5f8f3a, 0xa0bd5c]];
const CAR_COLORS = [0xb8402f, 0x3a6ea5, 0xd9b23c, 0x9aa5ad, 0x3f8a5f];
const ROAD_Z = -4.6;

/** Deterministic 0..1 hash from a position — same yard every boot. */
function hash01(x, z) {
  const n = Math.sin(x * 127.1 + z * 311.7) * 43758.5453;
  return n - Math.floor(n);
}

/** Smooth value noise for the slow colour changes across the lawn. */
function noise(x, z) {
  const ix = Math.floor(x), iz = Math.floor(z), fx = x - ix, fz = z - iz;
  const s = (t) => t * t * (3 - 2 * t), l = (a, b, t) => a + (b - a) * t;
  return l(l(hash01(ix, iz), hash01(ix + 1, iz), s(fx)), l(hash01(ix, iz + 1), hash01(ix + 1, iz + 1), s(fx)), s(fz));
}

export class Exterior {
  /**
   * @param {THREE.Scene} scene
   * @param {import('./World.js').World} world
   * @param {{grass?: number}} [quality]
   */
  constructor(scene, world, quality = {}) {
    this._scene = scene;
    this._world = world;
    this._grassCount = quality.grass ?? 0;
    this._leafDetail = quality.leafDetail ?? 1;
    this._picketGap = quality.picketGap ?? 0.3;
    this._cars = [];
    this._headlights = surface('plastic', { color: 0xfff6d8, unique: true });
    this._lampHeads = surface('plastic', { color: 0xfff3c8, unique: true });
    this._poolMat = lightPoolMaterial(radialTexture(), { glow: true });
    this._group = new THREE.Group();
    this._group.name = 'exterior';
    scene.add(this._group);
    this._buildCars();
    this.rebuild();
  }

  /** Lays the garden out for the current lot; called again when the lot grows. */
  rebuild() {
    disposeGroup(this._yard, this._group);
    this._yard = new THREE.Group();
    this._group.add(this._yard);
    const door = this._world?.getEntryPointByType?.('front_door');
    const doorX = door?.doorGx ?? 5;
    this._w = this._world?.tilemap?.width ?? 16;
    this._h = this._world?.tilemap?.height ?? 16;
    this._driveX = doorX + 5;   // clear of the path, mailbox and both lamps
    this._x1 = this._w + 3.6; this._z1 = this._h + 3.6;
    const batch = new Batch({ grime: 0.12 });
    const flat = new Batch();
    this._buildGround();
    this._buildStreet(flat);
    this._buildDriveway(flat, this._driveX);
    this._buildPath(flat, doorX);
    this._buildFence(batch, doorX);
    this._buildVegetation(batch, doorX);
    this._buildMailbox(batch, doorX + 1.6);
    this._buildLamps(batch, doorX);
    this._buildProps(batch, doorX);
    this._buildFlowers(doorX);
    this._yard.add(batch.build());
    this._yard.add(flat.build(new THREE.Group(), { castShadow: false }));
    if (this._grassCount) this._buildTufts(doorX);
    this._windowKey = null;
  }

  get lotKey() { return `${this._world.tilemap.width}x${this._world.tilemap.height}`; }

  _buildGround() {
    const size = 150, seg = 60;
    const batch = new Batch();
    const c = new THREE.Color();
    batch.add('grass', new THREE.PlaneGeometry(size, size, seg, seg), (x, _y, z) => {
      const slow = noise(x * 0.13, z * 0.13), fine = noise(x * 0.6 + 40, z * 0.6);
      return c.copy(LAWN).offsetHSL((slow - 0.5) * 0.035, (fine - 0.5) * 0.08, (slow - 0.5) * 0.05 + (fine - 0.5) * 0.03);
    }, { x: this._w / 2, y: -0.06, z: this._h / 2, rx: -Math.PI / 2, grain: 0 });
    const lawn = batch.build(new THREE.Group(), { castShadow: false, raycast: false });
    // Drawn last of the solid things: the depth test then skips every pixel that
    // the house, the street or a tree already covers.
    lawn.children[0].renderOrder = 10;
    this._yard.add(lawn);
  }

  _buildStreet(b) {
    const cx = 8;
    b.box('asphalt', 0x5b5d64, 150, 0.06, 3.6, cx, -0.05, ROAD_Z, { r: 0.01, grain: 0 });
    for (const z of [ROAD_Z - 1.85, ROAD_Z + 1.85]) b.box('concrete', 0xc9c4b8, 150, 0.14, 0.14, cx, -0.02, z, { r: 0.02, grain: 0 });
    for (let x = -58; x <= 74; x += 3) b.box('paint', 0xe9e6d8, 1.1, 0.012, 0.11, x, -0.016, ROAD_Z, { r: 0.004 });
    for (const z of [ROAD_Z - 1.62, ROAD_Z + 1.62]) b.box('paint', 0xd9d6c8, 150, 0.01, 0.06, cx, -0.018, z, { r: 0.003 });
    // Pavement: separate slabs, so the joints are real gaps.
    for (let x = -50; x <= 66; x += 1.25) {
      const k = 0.94 + hash01(x, 1) * 0.1;
      b.box('concrete', new THREE.Color(0xc6bfb1).multiplyScalar(k), 1.22, 0.1, 1.3, x, -0.03, ROAD_Z + 2.58, { r: 0.018, grain: 0 });
    }
  }

  _buildDriveway(b, x) {
    const z0 = ROAD_Z + 1.9, z1 = 0.1;
    for (let i = 0; i < 4; i++) {
      const d = (z1 - z0) / 4;
      for (const e of [-0.61, 0.61]) {
        b.box('concrete', 0xcac3b5, 1.18, 0.09, d - 0.04, x + e, 0.0, z0 + d * (i + 0.5), { r: 0.016, grain: 0 });
      }
    }
    const parked = this._car(0x8693a0);
    parked.position.set(x, 0.045, -1.25);
    parked.rotation.y = -Math.PI / 2;   // nose to the street
    parked.traverse(o => { if (o.isMesh && o.name !== 'blob') o.castShadow = true; });
    this._yard.add(parked);
  }

  _buildPath(b, doorX) {
    // Porch, two steps, then irregular flags with grass showing between them.
    b.box('concrete', 0xcfc7b8, 1.9, 0.14, 1.0, doorX, 0.0, -0.32, { r: 0.02, grain: 0 });
    b.box('concrete', 0xc6bdad, 1.5, 0.08, 0.36, doorX, -0.01, -0.98, { r: 0.02, grain: 0 });
    for (let i = 0; i < 3; i++) for (const e of [-0.3, 0.3]) {
      const h = hash01(i * 3.1, e * 10);
      b.box('stone', new THREE.Color(0xbfb6a5).multiplyScalar(0.92 + h * 0.16), 0.5 + h * 0.07, 0.07, 0.3,
        doorX + e + (h - 0.5) * 0.06, -0.025, -1.34 - i * 0.28, { r: 0.03, ry: (h - 0.5) * 0.12, grain: 0 });
    }
  }

  _buildFence(b, doorX) {
    const x0 = -4.4, x1 = this._x1, z0 = -1.15, z1 = this._z1, white = 0xf4f0e6;
    const gaps = [[doorX - 1.15, doorX + 1.15], [this._driveX - 1.45, this._driveX + 1.45]];
    const pickets = [];
    const run = (from, to, fixed, alongX) => {
      const len = to - from;
      if (len < 0.3) return;
      const n = Math.max(1, Math.round(len / 1.5));
      for (let i = 0; i <= n; i++) {
        const u = from + (len * i) / n, x = alongX ? u : fixed, z = alongX ? fixed : u;
        b.box('trim', white, 0.11, 0.72, 0.11, x, 0.3, z);
        b.box('trim', white, 0.15, 0.04, 0.15, x, 0.68, z);
      }
      // Slats: instanced, each a touch different in height, lean and tone.
      const slats = Math.floor(len / this._picketGap);
      for (let i = 1; i < slats; i++) pickets.push({ u: from + (len * i) / slats, fixed, alongX });
      for (const y of [0.24, 0.5]) {
        b.box('trim', white, alongX ? len : 0.035, 0.075, alongX ? 0.035 : len,
          alongX ? (from + to) / 2 : fixed, y, alongX ? fixed : (from + to) / 2, { r: 0.008 });
      }
    };
    let cursor = x0;
    for (const [a, c] of gaps) { run(cursor, a, z0, true); cursor = c; }
    run(cursor, x1, z0, true);
    run(x0, x1, z1, true);
    run(z0, z1, x0, false);
    run(z0, z1, x1, false);
    this._instances(softBox(0.075, 0.58, 0.022, 0.008), 'trim', pickets.length, (i, o, c) => {
      const { u, fixed, alongX } = pickets[i], h = hash01(u * 3.3, fixed);
      o.position.set(alongX ? u : fixed + 0.03, 0.29 + h * 0.02, alongX ? fixed + 0.03 : u);
      o.rotation.set(0, alongX ? 0 : Math.PI / 2, (h - 0.5) * 0.05);
      o.scale.set(1, 0.94 + h * 0.12, 1);
      c.set(white).multiplyScalar(0.9 + hash01(fixed, u) * 0.1);
    });
  }

  /** One draw call for any number of copies; `lay(i, object, color)` places each. */
  _instances(geo, cls, count, lay) {
    if (!count) return;
    const n = geo.attributes.position.count;
    geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3).fill(1), 3));
    if (!geo.attributes.uv) geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(n * 2), 2));
    const mesh = new THREE.InstancedMesh(geo, surface(cls), count);
    const o = new THREE.Object3D(), c = new THREE.Color();
    for (let i = 0; i < count; i++) {
      o.position.set(0, 0, 0); o.rotation.set(0, 0, 0); o.scale.set(1, 1, 1);
      lay(i, o, c);
      o.updateMatrix();
      mesh.setMatrixAt(i, o.matrix);
      mesh.setColorAt(i, c);
    }
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.raycast = () => {};
    this._yard.add(mesh);
  }

  /** What collects around a house and along a street. */
  _buildProps(b, doorX) {
    const kerb = ROAD_Z + 2.15, wx = this._driveX + 1.75;
    for (const [i, col] of [[0, 0x3d5c48], [1, 0x3b5878]]) {           // wheelie bins
      const x = wx + i * 0.52, z = -0.55;
      b.box('plastic', col, 0.42, 0.72, 0.46, x, 0.36, z, { r: 0.03 });
      b.box('plastic', new THREE.Color(col).multiplyScalar(1.25), 0.46, 0.06, 0.52, x, 0.75, z, { r: 0.02, rx: -0.05 });
      for (const e of [-0.15, 0.15]) b.cyl('rubber', 0x222428, 0.07, 0.07, 0.05, x + e, 0.03, z + 0.22, { rz: Math.PI / 2, seg: 12 });
    }
    const hx = doorX - 3.6;                                              // hydrant
    b.cyl('enamel', 0xc0392b, 0.1, 0.12, 0.42, hx, 0.22, kerb);
    b.ball('enamel', 0xc0392b, 0.11, hx, 0.44, kerb);
    b.cyl('enamel', 0xd9d4c8, 0.04, 0.04, 0.32, hx, 0.3, kerb, { rz: Math.PI / 2 });
    const bx = doorX - 9.5;                                              // bench
    for (let i = 0; i < 3; i++) b.box('wood', 0x9a6b42, 1.5, 0.04, 0.11, bx, 0.42, kerb + 0.5 + i * 0.13);
    for (let i = 0; i < 2; i++) b.box('wood', 0x9a6b42, 1.5, 0.1, 0.035, bx, 0.6 + i * 0.14, kerb + 0.84);
    for (const e of [-0.6, 0.6]) b.box('enamel', 0x39424a, 0.05, 0.75, 0.4, bx + e, 0.36, kerb + 0.68, { r: 0.012 });
    for (const e of [-0.72, 0.72]) {                                     // pots by the door
      b.cyl('ceramic', 0xb0603f, 0.17, 0.12, 0.28, doorX + e, 0.2, -0.45, { seg: 16 });
      this._shrub(b, doorX + e, -0.45, 0.62, 0xa8c85c);
    }
    // Garden: a round table with two chairs, and a bird bath.
    const gx = this._x1 - 2.2, gz = this._h * 0.52;
    b.cyl('enamel', 0xe9efe9, 0.42, 0.42, 0.035, gx, 0.62, gz, { seg: 26 });
    b.cyl('enamel', 0xcfd8d2, 0.03, 0.03, 0.62, gx, 0.3, gz);
    b.cyl('enamel', 0xcfd8d2, 0.2, 0.24, 0.03, gx, -0.03, gz);
    for (const e of [-1, 1]) {
      b.box('enamel', 0xe9efe9, 0.36, 0.03, 0.36, gx, 0.36, gz + e * 0.66, { r: 0.012 });
      b.box('enamel', 0xe9efe9, 0.36, 0.4, 0.03, gx, 0.58, gz + e * 0.84, { r: 0.012 });
      for (const sx of [-0.15, 0.15]) for (const sz of [-0.15, 0.15]) b.cyl('enamel', 0xcfd8d2, 0.014, 0.014, 0.42, gx + sx, 0.15, gz + e * 0.66 + sz, { seg: 6 });
    }
    b.cyl('stone', 0xc9c2b3, 0.08, 0.14, 0.6, -2.4, 0.24, this._h * 0.55);
    b.cyl('stone', 0xd6cfc0, 0.34, 0.16, 0.12, -2.4, 0.58, this._h * 0.55, { seg: 24 });
    b.cyl('ceramic', 0x7fb4c0, 0.28, 0.28, 0.01, -2.4, 0.638, this._h * 0.55, { seg: 24 });
  }

  /** Beds in bloom: under the front windows and along the back fence. */
  _buildFlowers(doorX) {
    const spots = [];
    for (let i = 0; i < 190; i++) {
      const back = i % 3 === 0;
      const x = back ? 0.5 + hash01(i, 2.2) * (this._w - 1) : 0.5 + hash01(i, 3.1) * (this._w - 1.5);
      const z = back ? this._z1 - 0.3 - hash01(i, 4.4) * 0.35 : -0.52 - hash01(i, 5.5) * 0.34;
      if (!back && (Math.abs(x - this._driveX) < 2.6 || Math.abs(x - doorX) < 1.3)) continue;
      spots.push([x, z, hash01(i, 6.6), hash01(i, 7.7)]);
    }
    const blooms = [0xe0607a, 0xf2b04a, 0xb58ad6, 0xf6e27a, 0xf4f0ea];
    this._instances(new THREE.CylinderGeometry(0.008, 0.012, 0.2, 4), 'leaf', spots.length, (i, o, c) => {
      const [x, z, h] = spots[i];
      o.position.set(x, 0.02 + h * 0.06, z); o.scale.y = 0.8 + h * 0.9; c.set(0x4d8a3c);
    });
    this._instances(new THREE.IcosahedronGeometry(0.05, 0), 'fabric', spots.length, (i, o, c) => {
      const [x, z, h, k] = spots[i];
      o.position.set(x, 0.11 + h * 0.14, z); o.rotation.set(k * 3, h * 6, 0); o.scale.setScalar(0.7 + k * 0.7);
      c.set(blooms[Math.floor(k * 5) % 5]);
    });
  }

  /** Tapered, slightly leaning trunk with limbs, and a crown of many soft masses. */
  _tree(b, x, z, s) {
    const h = hash01(x, z), [dark, light] = FOLIAGE[Math.floor(h * 3) % 3];
    const lean = (h - 0.5) * 0.16, turn = h * 6.28;
    b.cyl('wood', 0x7a5d44, 0.075 * s, 0.17 * s, 1.5 * s, x, 0.72 * s, z, { seg: 9, rz: lean, grain: 1 });
    b.cyl('wood', 0x7a5d44, 0.16 * s, 0.26 * s, 0.2 * s, x + lean * 0.7 * s, 0.03, z, { seg: 9 });
    for (let i = 0; i < 3; i++) {
      const a = turn + i * 2.1;
      b.cyl('wood', 0x745840, 0.03 * s, 0.06 * s, 0.8 * s, x + Math.cos(a) * 0.24 * s, 1.5 * s, z + Math.sin(a) * 0.24 * s,
        { seg: 6, rz: Math.cos(a) * -0.75, rx: Math.sin(a) * 0.75 });
    }
    const lo = new THREE.Color(dark), hi = new THREE.Color(light), c = new THREE.Color();
    const top = 2.9 * s, base = 1.3 * s;
    const tone = (_px, py, _pz, _nx, ny) =>
      c.lerpColors(lo, hi, THREE.MathUtils.clamp(((py - base) / (top - base)) * 0.7 + ny * 0.3, 0, 1)).clone().multiplyScalar(ny < -0.3 ? 0.72 : 1);
    const crown = [[0, 2.05, 0, 0.78], [0.55, 1.75, 0.2, 0.55], [-0.5, 1.8, 0.3, 0.56], [0.1, 1.72, -0.6, 0.54],
      [-0.25, 2.5, -0.1, 0.52], [0.35, 2.4, 0.15, 0.46], [-0.5, 1.95, -0.42, 0.42]];
    crown.forEach(([dx, y, dz, r], i) => {
      const cs = Math.cos(turn), sn = Math.sin(turn), k = 0.92 + hash01(x + i, z) * 0.2;
      b.add('leaf', leafBlob(r * s * k, i + h * 10, this._leafDetail), tone, {
        x: x + (dx * cs - dz * sn) * s, y: y * s, z: z + (dx * sn + dz * cs) * s, scale: new THREE.Vector3(1, 0.86, 1),
      });
    });
  }

  _shrub(b, x, z, s, light = 0x7fae4e) {
    const lo = new THREE.Color(0x3c6b34), hi = new THREE.Color(light), c = new THREE.Color();
    for (let i = 0; i < 3; i++) {
      const a = i * 2.1 + x;
      b.add('leaf', leafBlob(0.27 * s, i + x * 3, 1), (_x, y) => c.lerpColors(lo, hi, THREE.MathUtils.clamp(y / (0.55 * s), 0, 1)).clone(),
        { x: x + Math.cos(a) * 0.17 * s, y: 0.2 * s, z: z + Math.sin(a) * 0.12 * s });
    }
  }

  _buildVegetation(b, doorX) {
    const X = this._x1, Z = this._z1, W = this._w, H = this._h;
    for (const [x, z, s] of [
      [-2.7, 3, 1.15], [-2.9, H - 3.5, 0.95], [X - 1.4, 4.5, 1.0], [X - 1.6, H - 3, 1.2],
      [2, Z - 1.4, 1.1], [W - 3.5, Z - 1.2, 1.0],
      [-1, -8.2, 1.25], [9.5, -8.6, 1.05], [17, -8.1, 1.3], [-9, -2, 1.0], [X + 6, 2, 1.15], [-9.5, 9, 1.3], [X + 5, 13, 1.2],
      [4, Z + 5, 1.2], [13, Z + 6, 1.3],
    ]) this._tree(b, x, z, s);

    // Planting bed along the front, broken by the porch and the drive.
    const free = (x) => Math.abs(x - this._driveX) > 1.6 && Math.abs(x - doorX) > 1.35;
    for (let x = 0.8; x < W - 1; x += 0.72) {
      if (!free(x)) continue;
      const h = hash01(x, 5);
      this._shrub(b, x, -0.22, 0.8 + h * 0.45, h > 0.6 ? 0x9fbf5c : 0x6fa04a);
    }
    // Shrubs outside the fence corners and along the sides.
    for (const [x, z] of [[-3.7, 8], [-3.8, 9], [X - 0.7, 9], [X - 0.7, 10], [7, Z - 0.7], [8, Z - 0.6], [-3.6, 0], [X - 0.8, 0]]) {
      this._shrub(b, x, z, 1.15);
    }
    // Flowers either side of the path.
    const blooms = [0xe0607a, 0xf2b04a, 0xb58ad6, 0xf6e27a, 0xffffff];
    for (let i = 0; i < 26; i++) {
      const e = i % 2 ? 1 : -1, x = doorX + e * (0.86 + hash01(i, 3) * 0.5), z = -0.55 - hash01(i, 7) * 1.35, y = 0.1 + hash01(i, 9) * 0.12;
      b.cyl('leaf', 0x4d8a3c, 0.008, 0.012, y * 2, x, y, z, { seg: 4 });
      b.ball('fabric', blooms[i % blooms.length], 0.045, x, y * 2, z, { seg: 6 });
    }
  }

  /** Blades of grass near the house, where the eye can resolve them. */
  _buildTufts(doorX) {
    const g = new THREE.BufferGeometry(), pos = [], nor = [], col = [];
    for (let i = 0; i < 3; i++) {
      const a = i * 2.1, cx = Math.cos(a), sz = Math.sin(a);
      pos.push(-0.028 * sz + cx * 0.02, 0, 0.028 * cx + sz * 0.02, 0.028 * sz + cx * 0.02, 0, -0.028 * cx + sz * 0.02, cx * 0.09, 0.17, sz * 0.09);
      for (let k = 0; k < 3; k++) { nor.push(0, 1, 0); const s = k === 2 ? 1.12 : 0.78; col.push(s, s, s); }
    }
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(18), 2));
    const mat = surface('rubber', { unique: true });
    mat.side = THREE.DoubleSide;
    const mesh = new THREE.InstancedMesh(g, mat, this._grassCount);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), c = new THREE.Color();
    let n = 0;
    for (let i = 0; n < this._grassCount && i < this._grassCount * 8; i++) {
      const x = -4.1 + hash01(i, 1.3) * (this._x1 + 3.8), z = -1.0 + hash01(i, 8.7) * (this._z1 + 0.7);
      if (x > -0.4 && x < this._w - 0.6 && z > -0.5 && z < this._h - 0.6) continue;         // the house
      if (z < 0 && (Math.abs(x - this._driveX) < 1.4 || Math.abs(x - doorX) < 1.05)) continue;
      const s = 0.6 + hash01(i, 4) * 0.8;
      m.compose(new THREE.Vector3(x, -0.06, z), q.setFromAxisAngle(up, hash01(i, 2) * 6.28), new THREE.Vector3(s, s, s));
      mesh.setMatrixAt(n, m);
      mesh.setColorAt(n, c.copy(LAWN).offsetHSL((hash01(i, 6) - 0.5) * 0.05, 0.03, (hash01(i, 5) - 0.42) * 0.12));
      n++;
    }
    mesh.count = n;
    mesh.receiveShadow = true;
    mesh.raycast = () => {};
    this._yard.add(mesh);
  }

  _buildMailbox(b, x) {
    const z = ROAD_Z + 2.05 + 1.15;
    b.box('wood', 0x7a5a3e, 0.09, 0.8, 0.09, x, 0.32, z);
    b.box('enamel', 0xa8392e, 0.24, 0.2, 0.42, x, 0.76, z);
    b.cyl('enamel', 0xa8392e, 0.12, 0.12, 0.42, x, 0.86, z, { rx: Math.PI / 2 });
    b.box('enamel', 0xf0d060, 0.02, 0.16, 0.05, x + 0.14, 0.94, z + 0.08);
  }

  /** Street lamps flanking the gate: emissive heads, painted pools, no lights. */
  _buildLamps(b, doorX) {
    const z = ROAD_Z + 2.25;
    this._lampSpots = [doorX - 6.4, doorX + 8.6, doorX - 21, doorX + 23].map(x => ({ x, z: z - 0.42 }));
    const heads = [];
    for (const { x } of this._lampSpots) {
      b.cyl('enamel', 0x39424a, 0.09, 0.13, 0.3, x, 0.12, z);
      b.cyl('enamel', 0x39424a, 0.04, 0.06, 3.0, x, 1.6, z, { seg: 10 });
      b.box('enamel', 0x39424a, 0.05, 0.05, 0.6, x, 3.08, z - 0.26);
      b.cyl('enamel', 0x39424a, 0.05, 0.19, 0.12, x, 3.04, z - 0.5, { seg: 16 });
      const g = new THREE.SphereGeometry(0.12, 14, 8);
      heads.push(g.translate(x, 2.97, z - 0.5));
    }
    for (const g of heads) {
      const m = new THREE.Mesh(g, this._lampHeads);
      m.raycast = () => {};
      m.userData.glow = 'street';
      this._yard.add(m);
    }
  }

  /** Painted light: one quad per street lamp and per window, on one material. */
  _buildPools(windows) {
    disposeGroup(this._pools, this._group);
    this._pools = new THREE.Group();
    const geo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    const add = (x, z, w, d, y) => {
      const m = new THREE.Mesh(geo, this._poolMat);
      m.position.set(x, y, z);
      m.scale.set(w, 1, d);
      m.renderOrder = -2;
      m.raycast = () => {};
      this._pools.add(m);
    };
    for (const { x, z } of this._lampSpots) add(x, z - 0.6, 9.5, 8, 0.04);
    for (const w of windows) add(w.x + w.nx * 1.0, w.z + w.nz * 1.0, w.nx ? 4.4 : 3.4, w.nz ? 4.4 : 3.4, -0.035);
    this._pools.visible = (this._nightT ?? 0) > 0;
    this._group.add(this._pools);
  }

  /** Side profile extruded with a bevel: a body with shoulders instead of a brick. */
  _car(color) {
    const g = new THREE.Group();
    const body = new THREE.Shape();
    body.moveTo(-0.98, 0.2);
    body.lineTo(-0.98, 0.44); body.quadraticCurveTo(-0.96, 0.55, -0.8, 0.56);
    body.lineTo(0.42, 0.56); body.quadraticCurveTo(0.86, 0.53, 0.97, 0.42);
    body.lineTo(0.98, 0.2);
    for (const cx of [0.6, -0.6]) { body.lineTo(cx + 0.2, 0.2); body.absarc(cx, 0.2, 0.2, 0, Math.PI, false); }
    body.lineTo(-0.98, 0.2);
    const cabin = new THREE.Shape();
    cabin.moveTo(-0.72, 0.54); cabin.quadraticCurveTo(-0.66, 0.84, -0.46, 0.86);
    cabin.lineTo(0.08, 0.86); cabin.quadraticCurveTo(0.2, 0.84, 0.44, 0.54);
    const extrude = (shape, d, bevel) => new THREE.ExtrudeGeometry(shape, {
      depth: d - bevel * 2, bevelEnabled: true, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 2, curveSegments: 6,
    }).translate(0, 0, -(d - bevel * 2) / 2);
    const b = new Batch();
    b.add('carpaint', extrude(body, 0.86, 0.045), color);
    b.add('darkglass', extrude(cabin, 0.72, 0.04), 0x24323c);
    b.box('carpaint', color, 0.56, 0.035, 0.6, -0.19, 0.905, 0, { r: 0.015 });
    for (const e of [-1, 1]) {
      b.box('carpaint', color, 0.04, 0.32, 0.03, -0.2, 0.72, e * 0.385, { r: 0.008 });
      b.box('rubber', 0x23262b, 1.1, 0.06, 0.03, 0, 0.2, e * 0.43, { r: 0.01 });
      b.box('carpaint', color, 0.08, 0.06, 0.1, 0.3, 0.6, e * 0.46, { r: 0.02 });
    }
    b.box('metal', 0xbfc4c8, 0.05, 0.09, 0.7, 1.02, 0.28, 0, { r: 0.02 });
    b.box('metal', 0xbfc4c8, 0.05, 0.09, 0.7, -1.02, 0.28, 0, { r: 0.02 });
    for (const e of [-0.28, 0.28]) b.box('enamel', 0xb02a22, 0.03, 0.08, 0.16, -1.02, 0.44, e, { r: 0.01 });
    // Wheels: 0.17 radius, centred at 0.17 — they touch the road.
    for (const wx of [-0.6, 0.6]) for (const e of [-1, 1]) {
      b.cyl('rubber', 0x1f2125, 0.17, 0.17, 0.14, wx, 0.17, e * 0.37, { seg: 18, rx: Math.PI / 2 });
      b.cyl('metal', 0xc2c7cb, 0.095, 0.095, 0.15, wx, 0.17, e * 0.375, { seg: 12, rx: Math.PI / 2 });
    }
    b.build(g, { castShadow: false });
    for (const e of [-0.28, 0.28]) {
      const hl = new THREE.Mesh(softBox(0.04, 0.09, 0.17, 0.015), this._headlights);
      hl.position.set(1.0, 0.42, e);
      hl.userData.glow = 'headlight';
      g.add(hl);
    }
    const blob = makeShadowBlob(2.9, 1.7);
    if (blob) { blob.name = 'blob'; blob.position.y = 0.012; g.add(blob); }
    return g;
  }

  _buildCars() {
    // Two lanes. Cars in the same lane share one speed so they never overtake
    // through each other.
    const fleet = [
      { z: ROAD_Z + 0.85, dir: 1, x: -28, speed: 5.5 }, { z: ROAD_Z + 0.85, dir: 1, x: 2, speed: 5.5 },
      { z: ROAD_Z + 0.85, dir: 1, x: 30, speed: 5.5 },
      { z: ROAD_Z - 0.85, dir: -1, x: -12, speed: 6.5 }, { z: ROAD_Z - 0.85, dir: -1, x: 22, speed: 6.5 },
    ];
    fleet.forEach((lane, i) => {
      const mesh = this._car(CAR_COLORS[i % CAR_COLORS.length]);
      mesh.position.set(lane.x, -0.02, lane.z);
      if (lane.dir < 0) mesh.rotation.y = Math.PI;
      this._cars.push({ mesh, dir: lane.dir, speed: lane.speed });
      this._group.add(mesh);
    });
  }

  /** Night factor 0 (full day) → 1: lamp heads, headlights and painted pools. */
  setNight(f) {
    const t = Math.min(1, Math.max(0, f));
    if (t === this._nightT) return;
    this._nightT = t;
    this._headlights.emissive.setRGB(1.0 * t, 0.9 * t, 0.6 * t);
    this._lampHeads.emissive.setRGB(1.5 * t, 1.1 * t, 0.6 * t);
    this._poolMat.color.setRGB(0.30 * t, 0.205 * t, 0.085 * t);
    if (this._pools) this._pools.visible = t > 0;
  }

  /**
   * Advance car animation. `dt` = real (unscaled) seconds.
   * @param {{x:number,z:number,nx:number,nz:number}[]} [windows] current windows of the house
   */
  update(dt, windows = []) {
    const lot = this.lotKey;
    if (this._lotKey !== lot) {
      if (this._lotKey) this.rebuild();
      this._lotKey = lot;
    }
    const key = `${lot}|${windows.length}`;
    if (this._windowKey !== key) { this._windowKey = key; this._buildPools(windows); }
    for (const car of this._cars) {
      car.mesh.position.x += car.dir * car.speed * dt;
      if (car.mesh.position.x > 60) car.mesh.position.x = -44;
      if (car.mesh.position.x < -44) car.mesh.position.x = 60;
    }
  }
}
