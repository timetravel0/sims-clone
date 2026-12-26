/**
 * FurnitureMeshFactory — procedural 3D meshes for each furniture type.
 *
 * Philosophy:
 *   - Zero external assets: everything is built from primitives in code.
 *   - Silhouette first: instantly recognisable from the isometric view; then
 *     the things a hand touches — handles, seams, knobs, cushions.
 *   - No razor edges: boxes come from `softBox`, upholstery from `cushion`.
 *   - Parts are free, meshes are not: a `Kit` merges an object into one mesh per
 *     surface class, so ten more knobs cost triangles, never draw calls.
 *   - Modelled facing +z, centred on the tile, floor at y=0. Seat tops sit at
 *     0.42 and mattresses at 0.30 because the poses in SimPose.js land there.
 *     Nothing reaches further than half a tile sideways: neighbours must fit.
 *   - A seated Sim ends up on the object's own tile, at z≈−0.1, looking toward
 *     +z (SimPose `sit`). Things one sits *at* — desk, table, piano — are
 *     therefore a seat at that spot with the working surface in front of it.
 *     They are written with the user in front, as one thinks of them, and turned
 *     round by `done({ turned: true })`.
 *
 * Exported:
 *   FurnitureMeshFactory.build(id, color, needTarget) → THREE.Group
 */

import * as THREE from 'three';
import { Batch } from '../world/geometry.js';
import { surface } from '../world/materials.js';

const TAU = Math.PI * 2;
const DARK_WOOD = 0x5d4333, WHITE = 0xf4f3ee, CHROME = 0xd3d8db, STEEL = 0xaab2b7, BLACK = 0x24262b;

/** Lighter/darker variant of a hex colour. */
const tone = (hex, k) => new THREE.Color(hex ?? 0xffffff).multiplyScalar(k).getHex();
const mix = (a, b, t) => new THREE.Color(a).lerp(new THREE.Color(b), t).getHex();

const _shadeMats = new Map();
const _screenMats = new Map();

/** One object under construction. */
class Kit extends Batch {
  constructor() {
    super({ indoor: true, grime: 0.22 });
    this.group = new THREE.Group();
  }

  /** Four identical legs. */
  legs(cls, color, x, z, h, r = 0.022, { taper = 0.75, splay = 0 } = {}) {
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      this.cyl(cls, color, r, r * taper, h, sx * x, h / 2, sz * z, { seg: 10, rz: sx * splay, rx: -sz * splay });
    }
    return this;
  }

  /** A bar handle standing off a front. */
  handle(x, y, z, len, { vertical = false, color = CHROME } = {}) {
    this.cyl('metal', color, 0.011, 0.011, len, x, y, z + 0.03, { seg: 8, rz: vertical ? 0 : Math.PI / 2 });
    for (const e of [-1, 1]) {
      const o = e * (len / 2 - 0.02);
      this.cyl('metal', color, 0.008, 0.008, 0.03, x + (vertical ? 0 : o), y + (vertical ? o : 0), z + 0.015, { seg: 6, rx: Math.PI / 2 });
    }
    return this;
  }

  /** A cabinet front: slab, shadow gap around it, optional handle. */
  front(cls, color, w, h, x, y, z, handle = null) {
    this.box('plastic', 0x3a3834, w + 0.012, h + 0.012, 0.01, x, y, z - 0.004, { r: 0.002 });
    this.box(cls, color, w, h, 0.022, x, y, z + 0.006, { r: 0.007 });
    if (handle) this.handle(x + (handle.dx ?? 0), y + (handle.dy ?? 0), z + 0.016, handle.len ?? 0.16, handle);
    return this;
  }

  /**
   * A lamp shade / bulb. InteriorLighting collects these materials and fades
   * their emissive up after dusk. Same colour → same material, so a house full
   * of identical lamps costs one emissive write.
   */
  shade(geo, color, x, y, z) {
    if (!_shadeMats.has(color)) {
      const m = surface('linen', { color, unique: true });
      m.side = THREE.DoubleSide;
      m.emissive.setHex(0x000000);
      _shadeMats.set(color, m);
    }
    const mesh = new THREE.Mesh(geo, _shadeMats.get(color));
    mesh.position.set(x, y, z);
    mesh.userData.lightShade = true;
    mesh.userData.glow = 'lamp';
    this.group.add(mesh);
    return this;
  }

  /** A display: near-black glass with a faint picture. */
  screen(w, h, x, y, z, glow = 0x16324f) {
    if (!_screenMats.has(glow)) {
      const m = surface('darkglass', { color: 0x10151d, unique: true });
      m.emissive.setHex(glow);
      _screenMats.set(glow, m);
    }
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), _screenMats.get(glow));
    mesh.position.set(x, y, z);
    mesh.userData.glow = 'screen';
    this.group.add(mesh);
    return this;
  }

  /** See-through panel. */
  glass(w, h, d, x, y, z, opacity = 0.28) {
    const m = surface('ceramic', { color: 0xbfe0ea, unique: true });
    m.transparent = true; m.opacity = opacity; m.depthWrite = false;
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
    mesh.position.set(x, y, z);
    mesh.userData.noShadow = true;
    this.group.add(mesh);
    return this;
  }

  done({ turned = false } = {}) {
    if (turned) {
      for (const list of this._parts.values()) for (const g of list) g.rotateY(Math.PI);
      for (const m of this.group.children) {
        m.position.set(-m.position.x, m.position.y, -m.position.z);
        m.rotation.y += Math.PI;
      }
    }
    return this.build(this.group);
  }
}

// ─── Bedroom ──────────────────────────────────────────────────────────────────

/**
 * A lying Sim is 1.68 long and its head comes to rest at z≈−0.89, beyond the
 * tile. So the bed exists in two lengths: the long one reaches the head and is
 * shown wherever the tile behind is free; the short one is for a bed pushed
 * against a wall. HouseShell, which knows the surroundings, picks (fitBed).
 */
function bed(accent) {
  const g = new THREE.Group();
  for (const [name, z0] of [['bed-short', -0.48], ['bed-long', -1.02]]) {
    const v = bedOf(accent, z0);
    v.name = name;
    v.visible = name === 'bed-short';
    g.add(v);
  }
  return g;
}

/** @param {THREE.Object3D} mesh a bed's mesh; @param {boolean} long */
export function fitBed(mesh, long) {
  for (const c of mesh.children) {
    if (c.name === 'bed-short') c.visible = !long;
    if (c.name === 'bed-long') c.visible = long;
  }
}

function bedOf(accent, z0) {
  const k = new Kit(), quilt = accent ?? 0x6b9ac4;
  const z1 = 0.7, zc = (z0 + z1) / 2, len = z1 - z0;
  for (const x of [-0.42, 0.42]) for (const z of [z0 + 0.08, z1 - 0.08]) k.cyl('wood', DARK_WOOD, 0.03, 0.024, 0.1, x, 0.05, z, { seg: 10 });
  k.box('wood', DARK_WOOD, 0.98, 0.12, len, 0, 0.13, zc, { r: 0.02 });
  k.box('wood', DARK_WOOD, 1.0, 0.72, 0.07, 0, 0.42, z0 + 0.02, { r: 0.03 });
  for (const x of [-0.24, 0.24]) k.box('wood', tone(DARK_WOOD, 1.2), 0.42, 0.34, 0.03, x, 0.55, z0 + 0.06, { r: 0.015 });
  k.box('wood', DARK_WOOD, 0.98, 0.2, 0.05, 0, 0.19, z1 - 0.01, { r: 0.02 });
  k.cushion('linen', WHITE, 0.94, 0.17, len - 0.08, 0, 0.225, zc, { square: 0.22 });
  k.cushion('linen', quilt, 1.0, 0.15, len * 0.62, 0, 0.262, zc + len * 0.17, { square: 0.24 });
  k.cushion('linen', mix(quilt, WHITE, 0.72), 0.985, 0.06, 0.17, 0, 0.335, zc - len * 0.13, { square: 0.3 });
  for (const x of [-0.23, 0.23]) k.cushion('linen', WHITE, 0.42, 0.13, 0.27, x, 0.355, z0 + 0.22, { sag: 0.35, rx: 0.18 });
  k.cushion('fabric', mix(quilt, 0xd9a05b, 0.65), 0.24, 0.1, 0.2, 0.02, 0.4, z0 + 0.36, { rx: 0.5 });
  return k.done();
}

function lamp(accent) {
  const k = new Kit();
  k.box('wood', 0x8a6446, 0.46, 0.05, 0.42, 0, 0.47, 0);
  k.box('wood', 0x7b583d, 0.42, 0.2, 0.38, 0, 0.35, 0);
  k.front('wood', 0x92694a, 0.36, 0.14, 0, 0.35, 0.19, { len: 0.1 });
  k.legs('wood', 0x5f4330, 0.17, 0.15, 0.26, 0.02);
  k.cyl('ceramic', 0x5f8a8b, 0.05, 0.07, 0.04, 0, 0.51, 0);
  k.ball('ceramic', 0x6d9a9a, 0.085, 0, 0.59, 0, { scale: new THREE.Vector3(1, 1.15, 1) });
  k.cyl('metal', 0xc9b27c, 0.012, 0.012, 0.14, 0, 0.73, 0, { seg: 8 });
  k.shade(new THREE.CylinderGeometry(0.11, 0.18, 0.21, 20, 1, true), accent ?? 0xffe082, 0, 0.88, 0);
  k.shade(new THREE.SphereGeometry(0.05, 10, 8), 0xfff6d8, 0, 0.86, 0);
  return k.done();
}

// ─── Kitchen ──────────────────────────────────────────────────────────────────

const CAB_H = 0.78, TOP_Y = 0.82;

function carcass(k, color, w = 0.99) {
  k.box('plastic', 0x4a453f, w - 0.04, 0.09, 0.5, 0, 0.045, -0.1, { r: 0.005 });
  k.box('enamel', color, w, CAB_H - 0.09, 0.62, 0, 0.09 + (CAB_H - 0.09) / 2, -0.14, { r: 0.008 });
}
function worktop(k, color, w = 1.0) { k.box('stone', color, w, 0.05, 0.68, 0, TOP_Y - 0.02, -0.12, { r: 0.014 }); }

function fridge(accent) {
  const k = new Kit(), c = accent ?? 0xdde7ea;
  k.box('plastic', 0x3d4145, 0.74, 0.07, 0.62, 0, 0.035, -0.12);
  k.box('enamel', tone(c, 0.92), 0.8, 1.62, 0.62, 0, 0.88, -0.17, { r: 0.03 });
  k.box('enamel', c, 0.8, 0.52, 0.07, 0, 0.34, 0.185, { r: 0.028 });
  k.box('enamel', c, 0.8, 1.05, 0.07, 0, 1.155, 0.185, { r: 0.028 });
  k.handle(0.31, 1.0, 0.22, 0.5, { vertical: true });
  k.handle(0, 0.53, 0.22, 0.5);
  for (let i = 0; i < 4; i++) k.box('plastic', 0x22262a, 0.12, 0.012, 0.01, -0.24 + i * 0.16, 0.035, 0.192, { r: 0.002 });
  k.box('paper', 0xf6e7a8, 0.09, 0.09, 0.006, -0.18, 1.32, 0.224, { r: 0.002, rz: 0.06 });
  k.box('paper', 0xf2b8a0, 0.08, 0.1, 0.006, -0.05, 1.2, 0.224, { r: 0.002, rz: -0.08 });
  return k.done();
}

function counter(accent) {
  const k = new Kit(), c = mix(accent ?? 0xcfd8dc, 0xf1ece0, 0.45);
  carcass(k, c);
  for (const x of [-0.245, 0.245]) {
    k.front('enamel', c, 0.465, 0.15, x, 0.68, 0.172, { len: 0.14 });
    k.front('enamel', c, 0.465, 0.48, x, 0.35, 0.172, { len: 0.14, vertical: true, dx: x < 0 ? 0.17 : -0.17, dy: 0.12 });
  }
  worktop(k, 0xe9e4d8);
  k.box('wood', 0xb98652, 0.3, 0.024, 0.2, -0.24, TOP_Y + 0.017, -0.06, { r: 0.008, ry: 0.15 });
  k.ball('plastic', 0xd2503f, 0.034, -0.28, TOP_Y + 0.055, -0.05, { seg: 10 });
  k.ball('plastic', 0x7fa845, 0.03, -0.2, TOP_Y + 0.052, -0.08, { seg: 10 });
  for (const [x, h, col] of [[0.2, 0.17, 0xe4ddcd], [0.32, 0.14, 0x8fb0ad]]) {
    k.cyl('ceramic', col, 0.05, 0.05, h, x, TOP_Y + h / 2, -0.3);
    k.cyl('wood', 0xa9774a, 0.052, 0.052, 0.02, x, TOP_Y + h + 0.01, -0.3);
  }
  return k.done();
}

function stove(accent) {
  const k = new Kit(), c = accent ?? 0xb0bec5;
  k.box('plastic', 0x33363a, 0.94, 0.07, 0.5, 0, 0.035, -0.1);
  k.box('metal', c, 0.98, 0.73, 0.64, 0, 0.43, -0.14, { r: 0.012 });
  k.box('metal', tone(c, 1.1), 0.96, 0.12, 0.03, 0, 0.73, 0.185, { r: 0.01 });
  for (let i = 0; i < 5; i++) {
    k.cyl('plastic', BLACK, 0.026, 0.03, 0.035, -0.34 + i * 0.17, 0.73, 0.215, { seg: 14, rx: Math.PI / 2 });
    k.box('plastic', 0xf0f0f0, 0.006, 0.02, 0.006, -0.34 + i * 0.17, 0.742, 0.234, { r: 0.001 });
  }
  k.box('metal', tone(c, 1.05), 0.92, 0.46, 0.04, 0, 0.42, 0.185, { r: 0.014 });
  k.box('darkglass', 0x191c21, 0.66, 0.25, 0.012, 0, 0.4, 0.207, { r: 0.005 });
  k.handle(0, 0.6, 0.205, 0.72);
  k.box('metal', tone(c, 0.95), 0.92, 0.09, 0.03, 0, 0.13, 0.185, { r: 0.01 });
  k.box('enamel', 0x202327, 1.0, 0.035, 0.66, 0, TOP_Y - 0.012, -0.13, { r: 0.012 });
  for (const [x, z, r] of [[-0.24, -0.28, 0.09], [0.24, -0.28, 0.075], [-0.24, 0.03, 0.075], [0.24, 0.03, 0.095]]) {
    k.cyl('metal', 0x5b6066, r * 0.55, r * 0.6, 0.016, x, TOP_Y + 0.012, z, { seg: 18 });
    k.cyl('plastic', 0x15171a, r * 0.4, r * 0.4, 0.012, x, TOP_Y + 0.024, z, { seg: 16 });
    for (const ry of [0, Math.PI / 2]) k.box('plastic', 0x15171a, r * 2.3, 0.014, 0.014, x, TOP_Y + 0.036, z, { r: 0.003, ry });
  }
  k.cyl('enamel', 0xb8493c, 0.095, 0.085, 0.12, -0.24, TOP_Y + 0.1, -0.28, { seg: 22 });
  k.cyl('enamel', 0xc55a4b, 0.098, 0.098, 0.012, -0.24, TOP_Y + 0.166, -0.28, { seg: 22 });
  k.ball('plastic', BLACK, 0.017, -0.24, TOP_Y + 0.185, -0.28, { seg: 8 });
  for (const e of [-1, 1]) k.box('enamel', 0xb8493c, 0.04, 0.015, 0.05, -0.24 + e * 0.11, TOP_Y + 0.125, -0.28, { r: 0.006 });
  return k.done();
}

function sink(accent) {
  const k = new Kit(), c = mix(accent ?? 0xcfd8dc, 0xf1ece0, 0.45);
  carcass(k, c);
  for (const x of [-0.245, 0.245]) k.front('enamel', c, 0.465, 0.65, x, 0.435, 0.172, { len: 0.14, vertical: true, dx: x < 0 ? 0.17 : -0.17, dy: 0.18 });
  // Worktop as a frame, so the basin is a real recess.
  const top = 0xe9e4d8, y = TOP_Y - 0.02;
  k.box('stone', top, 1.0, 0.05, 0.14, 0, y, -0.39, { r: 0.012 });
  k.box('stone', top, 1.0, 0.05, 0.12, 0, y, 0.16, { r: 0.012 });
  for (const e of [-1, 1]) k.box('stone', top, 0.22, 0.05, 0.46, e * 0.39, y, -0.12, { r: 0.012 });
  k.box('metal', 0x8b959b, 0.56, 0.02, 0.44, 0, 0.67, -0.11, { r: 0.004 });
  for (const e of [-1, 1]) {
    k.box('metal', STEEL, 0.015, 0.17, 0.44, e * 0.277, 0.752, -0.11, { r: 0.004 });
    k.box('metal', STEEL, 0.56, 0.17, 0.015, 0, 0.752, -0.11 + e * 0.213, { r: 0.004 });
  }
  k.cyl('metal', 0x5d666c, 0.03, 0.03, 0.008, 0, 0.684, -0.11);
  tap(k, 0, TOP_Y, -0.38, 0.24, 0.2);
  k.cyl('plastic', 0x7fb069, 0.025, 0.028, 0.11, 0.3, TOP_Y + 0.055, -0.36);
  return k.done();
}

/** A swan-neck tap with a lever. */
function tap(k, x, y, z, h, reach) {
  k.cyl('metal', CHROME, 0.026, 0.03, 0.03, x, y + 0.015, z, { seg: 14 });
  k.cyl('metal', CHROME, 0.013, 0.013, h, x, y + h / 2, z, { seg: 10 });
  k.add('metal', new THREE.TorusGeometry(reach / 2, 0.013, 8, 14, Math.PI), CHROME, { x, y: y + h, z: z + reach / 2, ry: -Math.PI / 2 });
  k.cyl('metal', CHROME, 0.013, 0.013, 0.05, x, y + h - 0.025, z + reach, { seg: 10 });
  k.box('metal', CHROME, 0.07, 0.012, 0.018, x + 0.045, y + 0.06, z, { r: 0.004, rz: 0.3 });
}

/** Where a seated Sim's hips are, in the user-in-front frame. */
const SEAT_Z = 0.1;

function chair(k, color, z = SEAT_Z) {
  k.cushion('fabric', mix(color, 0xd8c39a, 0.45), 0.36, 0.06, 0.34, 0, 0.415, z, { square: 0.3 });
  k.box('wood', color, 0.39, 0.03, 0.37, 0, 0.385, z, { r: 0.012 });
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) k.cyl('wood', color, 0.018, 0.013, 0.37, sx * 0.16, 0.185, z + sz * 0.15, { seg: 8 });
    k.box('wood', color, 0.03, 0.5, 0.03, sx * 0.165, 0.62, z + 0.185, { r: 0.008, rx: 0.1 });
  }
  for (const y of [0.6, 0.71, 0.82]) k.box('wood', color, 0.33, 0.055, 0.018, 0, y, z + 0.185 + (y - 0.62) * 0.1, { r: 0.006, rx: 0.1 });
}

function diningTable(accent) {
  const k = new Kit(), c = accent ?? 0x8d6e63, z = -0.27;
  k.box('wood', c, 1.0, 0.045, 0.46, 0, 0.7, z, { r: 0.018 });
  k.box('wood', tone(c, 0.85), 0.86, 0.06, 0.34, 0, 0.65, z, { r: 0.008 });
  for (const x of [-0.43, 0.43]) for (const e of [-0.16, 0.16]) k.cyl('wood', tone(c, 0.9), 0.032, 0.022, 0.64, x, 0.33, z + e, { seg: 12 });
  // A bench, so whoever sits down is sitting on something.
  k.box('wood', tone(c, 0.92), 0.9, 0.035, 0.32, 0, 0.385, SEAT_Z + 0.02, { r: 0.012 });
  k.cushion('fabric', 0xc98a5a, 0.86, 0.05, 0.29, 0, 0.415, SEAT_Z + 0.02, { square: 0.22 });
  for (const x of [-0.38, 0.38]) k.box('wood', tone(c, 0.85), 0.04, 0.37, 0.26, x, 0.19, SEAT_Z + 0.02, { r: 0.008 });
  // Laid for a meal.
  k.box('linen', 0xe9e2d0, 0.2, 0.006, 0.46, 0, 0.726, z, { r: 0.002 });
  for (const x of [-0.29, 0.29]) {
    k.cyl('ceramic', WHITE, 0.1, 0.065, 0.014, x, 0.73, z + 0.08, { seg: 24 });
    k.cyl('ceramic', 0xdfe8ea, 0.064, 0.064, 0.004, x, 0.739, z + 0.08, { seg: 20 });
    k.box('metal', CHROME, 0.012, 0.005, 0.13, x - 0.13, 0.726, z + 0.08, { r: 0.002 });
    k.box('metal', CHROME, 0.012, 0.005, 0.13, x + 0.13, 0.726, z + 0.08, { r: 0.002 });
    k.cyl('ceramic', 0xbfe0ea, 0.026, 0.02, 0.08, x + 0.1, 0.763, z - 0.08, { seg: 14 });
  }
  k.cyl('ceramic', 0x5f8a8b, 0.05, 0.035, 0.12, 0, 0.785, z, { seg: 16 });
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * TAU;
    k.cyl('leaf', 0x5b8f47, 0.004, 0.004, 0.14, Math.cos(a) * 0.025, 0.895, z + Math.sin(a) * 0.025, { seg: 4 });
    k.ball('fabric', [0xf0c04f, 0xe58a5a, 0xf5ecd8][i % 3], 0.03, Math.cos(a) * 0.04, 0.975 + (i % 2) * 0.03, z + Math.sin(a) * 0.04, { seg: 8 });
  }
  return k.done({ turned: true });
}

function bar(accent) {
  const k = new Kit(), c = accent ?? 0x6d4c41, z = -0.32;
  k.box('wood', tone(c, 0.9), 0.96, 0.86, 0.3, 0, 0.45, z, { r: 0.012 });
  for (const x of [-0.31, 0, 0.31]) k.box('wood', tone(c, 1.15), 0.27, 0.66, 0.02, x, 0.46, z + 0.155, { r: 0.012 });
  k.box('lacquer', tone(c, 1.35), 1.0, 0.05, 0.42, 0, 0.9, z + 0.02, { r: 0.018 });
  k.cyl('metal', 0xc9a659, 0.017, 0.017, 0.94, 0, 0.17, z + 0.2, { rz: Math.PI / 2 });
  k.cyl('metal', 0x8b8f94, 0.15, 0.17, 0.025, 0, 0.013, SEAT_Z + 0.04, { seg: 20 });
  k.cyl('metal', 0x8b8f94, 0.02, 0.02, 0.36, 0, 0.2, SEAT_Z + 0.04);
  k.cyl('fabric', 0x7c2f2c, 0.18, 0.17, 0.07, 0, 0.4, SEAT_Z + 0.04, { seg: 22 });
  for (const [x, col, h] of [[-0.38, 0x3f6b4a, 0.26], [-0.3, 0x8a5a2b, 0.23], [-0.22, 0xb9d2d8, 0.28]]) {
    k.cyl('ceramic', col, 0.033, 0.035, h * 0.66, x, 0.925 + h * 0.33, z - 0.05, { seg: 12 });
    k.cyl('ceramic', col, 0.012, 0.018, h * 0.34, x, 0.925 + h * 0.83, z - 0.05, { seg: 10 });
  }
  for (const x of [0.2, 0.32]) k.cyl('ceramic', 0xd8ecf0, 0.03, 0.022, 0.1, x, 0.975, z + 0.06, { seg: 14 });
  return k.done({ turned: true });
}

// ─── Bathroom ─────────────────────────────────────────────────────────────────

function toilet(accent) {
  const k = new Kit(), c = accent ?? 0xf0f0e8, oval = new THREE.Vector3(0.88, 1, 1.18);
  k.cyl('ceramic', c, 0.15, 0.19, 0.24, 0, 0.12, 0, { seg: 24, scale: oval });
  k.cyl('ceramic', c, 0.235, 0.15, 0.17, 0, 0.3, 0.04, { seg: 28, scale: oval });
  k.add('ceramic', new THREE.TorusGeometry(0.19, 0.036, 8, 28), WHITE, { y: 0.4, z: 0.04, rx: -Math.PI / 2, scale: new THREE.Vector3(0.88, 1.18, 0.7) });
  k.cyl('ceramic', 0x9fc4cf, 0.16, 0.16, 0.01, 0, 0.35, 0.05, { seg: 20, scale: oval });
  k.box('ceramic', WHITE, 0.38, 0.46, 0.035, 0, 0.62, -0.17, { r: 0.016, rx: -0.12 });
  k.box('ceramic', c, 0.46, 0.4, 0.19, 0, 0.6, -0.33, { r: 0.03 });
  k.box('ceramic', WHITE, 0.5, 0.045, 0.23, 0, 0.82, -0.33, { r: 0.018 });
  k.cyl('metal', CHROME, 0.035, 0.035, 0.02, 0, 0.848, -0.33, { seg: 16 });
  k.cyl('paper', 0xffffff, 0.055, 0.055, 0.1, 0.36, 0.55, -0.36, { rz: Math.PI / 2 });
  k.cyl('metal', CHROME, 0.008, 0.008, 0.5, 0.36, 0.28, -0.36, { seg: 8 });
  k.cyl('metal', CHROME, 0.07, 0.08, 0.015, 0.36, 0.008, -0.36);
  return k.done();
}

function shower(accent) {
  const k = new Kit(), c = accent ?? 0xa8d8ea;
  k.box('ceramic', WHITE, 0.98, 0.09, 0.98, 0, 0.045, 0, { r: 0.03 });
  k.box('ceramic', 0xdfe6e6, 0.84, 0.02, 0.84, 0, 0.085, 0, { r: 0.01 });
  k.cyl('metal', 0x8b959b, 0.05, 0.05, 0.012, 0.2, 0.098, 0.2, { seg: 18 });
  k.box('tile', mix(c, WHITE, 0.25), 0.98, 1.95, 0.05, 0, 1.06, -0.465, { r: 0.006 });
  k.box('tile', mix(c, WHITE, 0.25), 0.05, 1.95, 0.93, -0.465, 1.06, 0, { r: 0.006 });
  k.cyl('metal', CHROME, 0.013, 0.013, 1.0, -0.12, 1.35, -0.41);
  k.cyl('metal', CHROME, 0.012, 0.012, 0.26, -0.12, 1.85, -0.29, { rx: Math.PI / 2 });
  k.cyl('metal', CHROME, 0.03, 0.1, 0.05, -0.12, 1.82, -0.17, { seg: 22 });
  k.cyl('metal', CHROME, 0.04, 0.04, 0.04, -0.12, 1.0, -0.42, { rx: Math.PI / 2 });
  k.box('metal', CHROME, 0.02, 0.09, 0.02, -0.12, 1.02, -0.385, { r: 0.005 });
  k.box('metal', CHROME, 0.26, 0.012, 0.1, 0.24, 1.15, -0.39, { r: 0.004 });
  for (const [x, col] of [[0.17, 0xe08a5b], [0.25, 0x6fa8a0], [0.33, 0xf1e3b8]]) k.cyl('plastic', col, 0.024, 0.026, 0.13, x, 1.22, -0.39);
  k.glass(0.02, 1.82, 0.94, 0.475, 1.0, 0);
  k.glass(0.5, 1.82, 0.02, 0.23, 1.0, 0.475);
  for (const [x, z] of [[0.475, 0.475], [-0.02, 0.475]]) k.cyl('metal', CHROME, 0.012, 0.012, 1.84, x, 1.0, z, { seg: 8 });
  k.box('metal', CHROME, 0.98, 0.025, 0.025, 0, 1.93, 0.475, { r: 0.006 });
  k.box('metal', CHROME, 0.025, 0.025, 0.96, 0.475, 1.93, 0, { r: 0.006 });
  return k.done();
}

function hotTub(accent) {
  const k = new Kit(), c = accent ?? 0x6d4c41;
  for (let i = 0; i < 20; i++) {
    const a = (i / 20) * TAU;
    k.box('wood', tone(c, 0.92 + (i % 3) * 0.08), 0.15, 0.5, 0.04, Math.cos(a) * 0.46, 0.25, Math.sin(a) * 0.46, { r: 0.008, ry: Math.PI / 2 - a, grain: 1 });
  }
  k.add('ceramic', new THREE.TorusGeometry(0.43, 0.055, 10, 30), WHITE, { y: 0.5, rx: -Math.PI / 2 });
  k.add('metal', new THREE.TorusGeometry(0.483, 0.01, 6, 30), 0x6c7277, { y: 0.16, rx: -Math.PI / 2 });
  k.cyl('ceramic', 0x57b8c4, 0.4, 0.4, 0.02, 0, 0.46, 0, { seg: 30 });
  for (let i = 0; i < 9; i++) k.ball('ceramic', 0xd8f1f4, 0.018 + (i % 3) * 0.008, Math.cos(i * 2.3) * (0.1 + (i % 4) * 0.07), 0.475, Math.sin(i * 2.3) * (0.1 + (i % 4) * 0.07), { seg: 8 });
  return k.done();
}

// ─── Living ───────────────────────────────────────────────────────────────────

function couch(accent) {
  const k = new Kit(), c = accent ?? 0xc9a96e, c2 = tone(c, 0.9);
  k.legs('wood', DARK_WOOD, 0.41, 0.26, 0.1, 0.024);
  k.box('fabric', c2, 0.99, 0.2, 0.74, 0, 0.2, -0.06, { r: 0.04 });
  k.box('fabric', c2, 0.99, 0.62, 0.17, 0, 0.42, -0.39, { r: 0.06 });
  for (const x of [-0.42, 0.42]) {
    k.box('fabric', c2, 0.16, 0.46, 0.74, x, 0.33, -0.06, { r: 0.05 });
  }
  k.cushion('fabric', c, 0.7, 0.19, 0.58, 0, 0.36, 0.02, { sag: 0.3, square: 0.28 });
  for (const x of [-0.175, 0.175]) k.cushion('fabric', tone(c, 1.05), 0.36, 0.42, 0.19, x, 0.6, -0.27, { square: 0.42, rx: -0.14 });
  k.cushion('fabric', 0xb4583f, 0.25, 0.25, 0.1, -0.25, 0.55, -0.1, { rx: -0.35, rz: 0.2, ry: 0.3 });
  return k.done();
}

function tv(accent) {
  const k = new Kit(), c = accent ?? 0x1a1a2e, w = 0x9b7350;
  // The stand it lives on, with a shelf and a door.
  for (const x of [-0.44, 0.44]) for (const z of [-0.3, -0.03]) k.cyl('metal', 0x2d2f33, 0.014, 0.011, 0.1, x, 0.05, z, { seg: 8 });
  k.box('wood', w, 1.0, 0.035, 0.38, 0, 0.46, -0.16, { r: 0.01 });
  k.box('wood', w, 1.0, 0.035, 0.38, 0, 0.12, -0.16, { r: 0.01 });
  for (const x of [-0.485, 0.485, 0.06]) k.box('wood', w, 0.03, 0.31, 0.37, x, 0.29, -0.16, { r: 0.008 });
  k.box('wood', tone(w, 0.75), 0.98, 0.31, 0.02, 0, 0.29, -0.34, { r: 0.004 });
  k.front('wood', tone(w, 1.1), 0.39, 0.29, 0.275, 0.29, 0.018, { len: 0.08, vertical: true, dx: -0.15 });
  k.box('plastic', BLACK, 0.3, 0.06, 0.24, -0.22, 0.17, -0.14);
  for (const [x, h, col] of [[-0.42, 0.18, 0xb9574a], [-0.39, 0.2, 0x4f7f92], [-0.36, 0.17, 0xd9b45c], [-0.33, 0.19, 0x7a9a6b]]) {
    k.box('paper', col, 0.026, h, 0.15, x, 0.14 + h / 2, -0.16, { r: 0.003 });
  }
  // The set itself.
  k.box('plastic', BLACK, 0.34, 0.015, 0.18, 0, 0.485, -0.14, { r: 0.006 });
  k.box('plastic', BLACK, 0.06, 0.07, 0.03, 0, 0.52, -0.16);
  k.box('plastic', c, 0.98, 0.58, 0.045, 0, 0.84, -0.14, { r: 0.012 });
  k.screen(0.94, 0.53, 0, 0.845, -0.1155, 0x1d3f63);
  k.ball('plastic', 0x66ffaa, 0.006, 0.44, 0.565, -0.116, { seg: 6 });
  return k.done();
}

/** Deterministic spines: view code must not consume the simulation's random stream. */
function books(k, x0, x1, y, z, seed, maxH) {
  const cols = [0xb9574a, 0x5f8f6b, 0x4f7f9f, 0xd3a24d, 0x8a6a9a, 0x3f7a78, 0xe4d9c3, 0x5b4a3e];
  let x = x0, i = seed;
  while (x < x1) {
    const h1 = Math.abs(Math.sin(i * 12.9)) , h2 = Math.abs(Math.sin(i * 78.2));
    const w = 0.026 + h1 * 0.026, h = maxH * (0.72 + h2 * 0.28);
    if (x + w > x1) break;
    if (h1 > 0.93) { x += 0.05; i++; continue; }           // a gap where one is missing
    k.box('paper', cols[(i * 5) % cols.length], w, h, 0.18, x + w / 2, y + h / 2, z, { r: 0.004, rz: h2 > 0.94 ? 0.12 : 0 });
    x += w + 0.003; i++;
  }
}

function bookshelf(accent) {
  const k = new Kit(), c = accent ?? 0x8d6e63;
  k.box('wood', tone(c, 0.8), 0.94, 1.72, 0.025, 0, 0.88, -0.45, { r: 0.004 });
  for (const x of [-0.465, 0.465]) k.box('wood', c, 0.035, 1.76, 0.32, x, 0.88, -0.31, { r: 0.008, grain: 1 });
  for (const y of [0.05, 0.4, 0.74, 1.08, 1.41, 1.75]) k.box('wood', c, 0.93, 0.03, 0.31, 0, y, -0.31, { r: 0.006 });
  [0.415, 0.755, 1.095, 1.425].forEach((y, i) => books(k, i % 2 ? -0.2 : -0.44, i % 2 ? 0.44 : 0.24, y, -0.3, 3 + i * 17, 0.27));
  k.cyl('ceramic', 0x6d9a9a, 0.05, 0.07, 0.15, 0.34, 0.49, -0.3);
  k.ball('ceramic', 0xd9b45c, 0.07, -0.33, 0.83, -0.3);
  for (const x of [-0.235, 0.235]) k.front('wood', tone(c, 1.08), 0.45, 0.3, x, 0.225, -0.15, { len: 0.08, vertical: true, dx: x < 0 ? 0.17 : -0.17 });
  return k.done();
}

function desk(accent) {
  const k = new Kit(), c = accent ?? 0xa1887f, z = -0.28;
  k.box('wood', c, 1.0, 0.04, 0.44, 0, 0.72, z, { r: 0.014 });
  k.box('wood', tone(c, 0.92), 0.27, 0.6, 0.38, 0.34, 0.4, z, { r: 0.01 });
  for (const y of [0.2, 0.4, 0.6]) k.front('wood', tone(c, 1.08), 0.23, 0.18, 0.34, y, z + 0.195, { len: 0.1 });
  for (const e of [-0.17, 0.17]) k.cyl('metal', 0x3a3d42, 0.018, 0.018, 0.7, -0.45, 0.35, z + e);
  k.box('metal', 0x3a3d42, 0.025, 0.025, 0.34, -0.45, 0.03, z, { r: 0.005 });
  k.cyl('metal', STEEL, 0.1, 0.11, 0.014, -0.06, 0.748, -0.38, { seg: 22 });
  k.box('metal', STEEL, 0.035, 0.16, 0.02, -0.06, 0.83, -0.4, { r: 0.006 });
  k.box('plastic', BLACK, 0.5, 0.31, 0.028, -0.06, 1.0, -0.38, { r: 0.01 });
  k.screen(0.47, 0.275, -0.06, 1.005, -0.3645, 0x24507a);
  k.box('plastic', 0xdcdedf, 0.34, 0.016, 0.11, -0.06, 0.749, -0.16, { r: 0.006 });
  for (let r = 0; r < 3; r++) k.box('plastic', 0xf6f6f6, 0.31, 0.008, 0.024, -0.06, 0.76, -0.19 + r * 0.031, { r: 0.002 });
  k.cushion('plastic', 0xdcdedf, 0.05, 0.03, 0.08, 0.17, 0.753, -0.15);
  k.cyl('ceramic', 0xc65b4a, 0.035, 0.03, 0.08, 0.32, 0.78, -0.4);
  k.box('paper', 0xf8f4e8, 0.17, 0.01, 0.23, 0.37, 0.745, -0.24, { r: 0.002, ry: 0.2 });
  chair(k, 0x7b5a44);
  return k.done({ turned: true });
}

function piano(accent) {
  const k = new Kit(), c = accent ?? 0x212121;
  // An upright: the shape the footprint allows.
  k.box('lacquer', c, 1.0, 1.02, 0.25, 0, 0.53, -0.37, { r: 0.02 });
  k.box('lacquer', tone(c, 1.3), 1.02, 0.04, 0.3, 0, 1.06, -0.37, { r: 0.014 });
  k.box('lacquer', tone(c, 1.6), 0.8, 0.3, 0.012, 0, 0.85, -0.24, { r: 0.006 });
  k.box('lacquer', tone(c, 1.6), 0.8, 0.36, 0.012, 0, 0.3, -0.24, { r: 0.006 });
  k.box('lacquer', c, 1.0, 0.08, 0.21, 0, 0.6, -0.15, { r: 0.014 });
  for (const x of [-0.47, 0.47]) {
    k.box('lacquer', c, 0.06, 0.1, 0.2, x, 0.67, -0.15, { r: 0.016 });
    k.cyl('lacquer', c, 0.03, 0.022, 0.56, x, 0.28, -0.09, { seg: 14 });
  }
  for (let i = 0; i < 21; i++) k.box('ceramic', 0xfaf6ea, 0.0395, 0.022, 0.13, -0.42 + i * 0.042, 0.65, -0.115, { r: 0.003 });
  for (let i = 0; i < 20; i++) if (![2, 6].includes(i % 7)) k.box('lacquer', 0x111214, 0.022, 0.022, 0.08, -0.399 + i * 0.042, 0.667, -0.143, { r: 0.004 });
  k.box('paper', 0xf8f4e8, 0.34, 0.22, 0.008, 0, 0.83, -0.225, { r: 0.002, rx: -0.1 });
  for (const x of [-0.05, 0.05]) k.box('metal', 0xc9a659, 0.03, 0.015, 0.09, x, 0.05, -0.2, { r: 0.006 });
  k.cushion('fabric', 0x5b2f2c, 0.5, 0.07, 0.27, 0, 0.41, SEAT_Z, { square: 0.25 });
  for (const x of [-0.2, 0.2]) for (const e of [-0.09, 0.09]) k.cyl('lacquer', c, 0.018, 0.013, 0.38, x, 0.19, SEAT_Z + e, { seg: 8 });
  return k.done({ turned: true });
}

function chess(accent) {
  const k = new Kit(), c = accent ?? 0x8d6e63, z0 = -0.26, y = 0.66;
  k.cyl('wood', DARK_WOOD, 0.16, 0.19, 0.04, 0, 0.02, z0, { seg: 24 });
  k.cyl('wood', DARK_WOOD, 0.03, 0.06, 0.58, 0, 0.33, z0, { seg: 16 });
  k.ball('wood', DARK_WOOD, 0.06, 0, 0.34, z0);
  k.box('wood', c, 0.56, 0.045, 0.46, 0, y, z0, { r: 0.016 });
  const u = 0.05;
  for (let i = 0; i < 64; i++) {
    const x = i % 8, z = (i / 8) | 0;
    k.box('wood', (x + z) % 2 ? 0x5b3f2c : 0xe9d9b6, u - 0.001, 0.008, u - 0.001, (x - 3.5) * u, y + 0.026, z0 + (z - 3.5) * u, { r: 0.001 });
  }
  const piece = (x, z, h, col) => {
    const px = (x - 3.5) * u, pz = z0 + (z - 3.5) * u;
    k.cyl('lacquer', col, 0.01, 0.02, h, px, y + 0.03 + h / 2, pz, { seg: 10 });
    k.ball('lacquer', col, 0.013, px, y + 0.03 + h, pz, { seg: 8 });
  };
  for (let i = 0; i < 8; i++) {
    piece(i, 0, 0.06 + (i % 3) * 0.01, 0x2b2320); piece(i, i === 3 ? 3 : 1, 0.038, 0x2b2320);
    piece(i, 7, 0.06 + (i % 3) * 0.01, 0xf0e6cf); piece(i, i === 4 ? 4 : 6, 0.038, 0xf0e6cf);
  }
  chair(k, tone(c, 0.9));
  return k.done({ turned: true });
}

function floorLamp(accent) {
  const k = new Kit();
  k.cyl('metal', 0x5a554e, 0.17, 0.19, 0.03, 0, 0.015, 0, { seg: 28 });
  k.cyl('metal', 0xb4a98f, 0.014, 0.014, 1.5, 0, 0.76, 0, { seg: 10 });
  k.shade(new THREE.CylinderGeometry(0.18, 0.25, 0.32, 24, 1, true), accent ?? 0xf2e4c0, 0, 1.52, 0);
  k.shade(new THREE.SphereGeometry(0.06, 12, 8), 0xfff6d8, 0, 1.48, 0);
  // The disc closing the drum glows too: unlit it reads as a black lid from the
  // isometric view, which is the angle the player always sees.
  k.shade(new THREE.CylinderGeometry(0.175, 0.175, 0.012, 24), 0xf2ead2, 0, 1.66, 0);
  return k.done();
}

function ceilingLamp(accent) {
  const k = new Kit();
  // A slim pendant: small enough from above not to hide what it lights.
  k.cyl('metal', 0x8d877c, 0.007, 0.007, 0.3, 0, 2.08, 0, { seg: 6 });
  k.cyl('metal', 0xa39d93, 0.05, 0.05, 0.02, 0, 2.23, 0, { seg: 16 });
  k.shade(new THREE.SphereGeometry(0.2, 22, 10, 0, TAU, 0, Math.PI * 0.5).scale(1, 0.7, 1), accent ?? 0xf6efdc, 0, 1.8, 0);
  k.shade(new THREE.SphereGeometry(0.075, 12, 8), 0xfff6d8, 0, 1.79, 0);
  return k.done();
}

function wallSconce(accent) {
  const k = new Kit();
  k.box('metal', 0xb4a98f, 0.1, 0.24, 0.025, 0, 1.5, -0.485, { r: 0.01 });
  k.cyl('metal', 0xb4a98f, 0.012, 0.012, 0.12, 0, 1.5, -0.43, { seg: 8, rx: Math.PI / 2 });
  k.shade(new THREE.CylinderGeometry(0.12, 0.08, 0.2, 20, 1, true), accent ?? 0xf0e6cf, 0, 1.58, -0.36);
  k.shade(new THREE.SphereGeometry(0.045, 10, 8), 0xfff6d8, 0, 1.56, -0.36);
  return k.done();
}

function phone(accent) {
  const k = new Kit();
  k.legs('wood', 0x7a583e, 0.15, 0.12, 0.6, 0.016, { splay: 0.05 });
  k.box('wood', 0x8f6a4c, 0.42, 0.035, 0.34, 0, 0.62, 0, { r: 0.012 });
  k.box('wood', 0x7f5c41, 0.36, 0.09, 0.28, 0, 0.56, 0, { r: 0.008 });
  k.box('plastic', accent ?? 0x263238, 0.16, 0.03, 0.12, -0.05, 0.653, 0, { r: 0.012 });
  k.box('plastic', accent ?? 0x263238, 0.075, 0.17, 0.018, -0.05, 0.75, -0.01, { r: 0.008, rx: -0.2 });
  k.screen(0.062, 0.12, -0.05, 0.757, 0.0, 0x2f7fb0);
  k.group.children.at(-1).rotation.x = -0.2;
  k.group.children.at(-1).position.z = 0.0025;
  k.cyl('ceramic', 0xd99a6c, 0.035, 0.028, 0.07, 0.12, 0.675, -0.03);
  k.ball('leaf', 0x6b9a4f, 0.045, 0.12, 0.74, -0.03, { seg: 8 });
  return k.done();
}

// ─── Hobby ────────────────────────────────────────────────────────────────────

function treadmill(accent) {
  const k = new Kit(), c = accent ?? 0xb0bec5, dark = 0x3a444a;
  k.box('plastic', dark, 0.72, 0.1, 0.98, 0, 0.08, 0, { r: 0.025 });
  k.box('rubber', 0x1e2022, 0.52, 0.014, 0.94, 0, 0.134, 0, { r: 0.004 });
  for (let i = 0; i < 7; i++) k.box('rubber', 0x2c2f32, 0.5, 0.003, 0.02, 0, 0.142, -0.4 + i * 0.13, { r: 0.001 });
  for (const x of [-0.31, 0.31]) {
    k.box('plastic', c, 0.08, 0.02, 0.94, x, 0.14, 0, { r: 0.006 });
    k.box('metal', c, 0.05, 1.05, 0.06, x, 0.64, 0.42, { r: 0.014, rx: 0.08 });
    k.cyl('rubber', dark, 0.02, 0.02, 0.44, x, 0.98, 0.24, { rx: Math.PI / 2, seg: 10 });
  }
  k.box('plastic', c, 0.7, 0.26, 0.07, 0, 1.2, 0.46, { r: 0.03, rx: 0.4 });
  k.box('plastic', dark, 0.62, 0.05, 0.06, 0, 1.02, 0.44, { r: 0.012 });
  k.box('darkglass', 0x1a2a38, 0.4, 0.17, 0.01, 0, 1.215, 0.418, { r: 0.003, rx: 0.4 });
  k.box('plastic', 0xd9533f, 0.05, 0.03, 0.012, 0.26, 1.18, 0.41, { r: 0.004, rx: 0.4 });
  return k.done();
}

function workbench(accent) {
  const k = new Kit(), c = accent ?? 0x90a4ae, dark = 0x4a5a62;
  for (const x of [-0.42, 0.42]) {
    for (const z of [-0.36, 0.08]) k.box('metal', dark, 0.06, 0.74, 0.06, x, 0.37, z, { r: 0.01 });
    k.box('metal', dark, 0.05, 0.05, 0.42, x, 0.16, -0.14, { r: 0.008 });
  }
  k.box('wood', 0xb58a5c, 1.0, 0.06, 0.6, 0, 0.77, -0.17, { r: 0.012 });
  k.box('wood', 0xa07a50, 0.92, 0.025, 0.46, 0, 0.18, -0.15, { r: 0.006 });
  k.box('enamel', c, 0.36, 0.2, 0.44, 0.24, 0.62, -0.15, { r: 0.01 });
  for (const y of [0.575, 0.67]) k.front('enamel', tone(c, 1.1), 0.33, 0.085, 0.24, y, 0.072, { len: 0.14 });
  k.box('enamel', 0xb5402f, 0.34, 0.19, 0.22, -0.2, 0.29, -0.14, { r: 0.02 });
  k.handle(-0.2, 0.4, -0.17, 0.18);
  k.box('wood', 0xc7a478, 1.0, 0.62, 0.025, 0, 1.12, -0.45, { r: 0.006 });
  for (let i = 0; i < 27; i++) k.box('plastic', 0x7a6146, 0.01, 0.01, 0.004, -0.44 + (i % 9) * 0.11, 0.92 + ((i / 9) | 0) * 0.2, -0.436, { r: 0.001 });
  // Tools hang from the board.
  k.cyl('wood', 0xa5713f, 0.014, 0.017, 0.26, -0.34, 1.12, -0.42);
  k.box('metal', STEEL, 0.13, 0.045, 0.04, -0.34, 1.26, -0.42, { r: 0.01 });
  k.box('metal', STEEL, 0.035, 0.28, 0.014, -0.14, 1.14, -0.425, { r: 0.006, grain: 1 });
  k.add('metal', new THREE.TorusGeometry(0.033, 0.013, 6, 14, 4.4), STEEL, { x: -0.14, y: 1.3, z: -0.425, rz: 2.0 });
  k.box('metal', 0xc8ced2, 0.36, 0.09, 0.006, 0.18, 1.22, -0.43, { r: 0.002, rz: -0.06 });
  k.box('wood', 0xa5713f, 0.09, 0.12, 0.024, 0.39, 1.21, -0.425, { r: 0.012 });
  k.cyl('plastic', 0xd9a13f, 0.015, 0.015, 0.1, 0.06, 1.04, -0.42);
  k.cyl('metal', STEEL, 0.005, 0.005, 0.1, 0.06, 0.95, -0.42, { seg: 6 });
  k.box('metal', dark, 0.12, 0.1, 0.16, -0.36, 0.85, 0.02, { r: 0.012 });
  k.box('metal', STEEL, 0.13, 0.05, 0.03, -0.36, 0.9, 0.08, { r: 0.006 });
  return k.done();
}

function firePit(accent) {
  const k = new Kit(), c = accent ?? 0x8b857c, FZ = 0.26;
  // A log to sit on, and the fire at a sensible distance in front of it.
  k.cyl('wood', 0x6b4d36, 0.17, 0.18, 0.9, 0, 0.22, -0.16, { rz: Math.PI / 2, seg: 16 });
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * TAU, s = 0.95 + Math.abs(Math.sin(i * 7)) * 0.15;
    k.box('stone', tone(c, 0.85 + Math.abs(Math.sin(i * 3.7)) * 0.3), 0.14 * s, 0.15 * s, 0.1, Math.cos(a) * 0.25, 0.08, FZ + Math.sin(a) * 0.2, { r: 0.04, ry: Math.PI / 2 - a });
  }
  k.cyl('soil', 0x2b2623, 0.22, 0.22, 0.03, 0, 0.015, FZ, { seg: 20 });
  for (let i = 0; i < 4; i++) k.cyl('wood', 0x5e4330, 0.03, 0.034, 0.32, 0, 0.12, FZ, { ry: i * 0.8, rz: Math.PI / 2 - 0.25, seg: 9 });
  if (!_screenMats.has('flame')) {
    const m = surface('plastic', { color: 0xff9a3f, unique: true });
    m.emissive.setHex(0xff6a1a); m.emissiveIntensity = 1.4;
    _screenMats.set('flame', m);
  }
  for (const [x, z, h] of [[0, 0, 0.4], [0.08, 0.05, 0.26], [-0.07, 0.06, 0.3], [0.02, -0.09, 0.24]]) {
    const f = new THREE.Mesh(new THREE.ConeGeometry(0.065, h, 9), _screenMats.get('flame'));
    f.position.set(x, 0.14 + h / 2, z + FZ);
    f.userData.noShadow = true;
    f.userData.glow = 'flame';
    k.group.add(f);
  }
  return k.done();
}

// ─── Crafted objects (keyed by needTarget; one silhouette per craft type) ─────

function gadget(accent) {
  const k = new Kit(), c = accent ?? 0x8d6e63;
  k.box('wood', c, 0.46, 0.34, 0.36, 0, 0.19, 0, { r: 0.03 });
  k.box('metal', 0xc9a659, 0.4, 0.2, 0.02, 0, 0.21, 0.18, { r: 0.012 });
  k.screen(0.2, 0.11, -0.06, 0.24, 0.192, 0x2f7fb0);
  for (const y of [0.17, 0.25]) k.cyl('metal', CHROME, 0.022, 0.022, 0.03, 0.12, y, 0.195, { rx: Math.PI / 2 });
  k.add('metal', new THREE.TorusGeometry(0.09, 0.018, 8, 18), 0xc9a659, { x: 0.25, y: 0.2, ry: Math.PI / 2 });
  k.cyl('metal', CHROME, 0.006, 0.006, 0.34, -0.14, 0.52, -0.08, { seg: 6, rz: 0.15 });
  k.ball('plastic', 0xe25543, 0.026, -0.165, 0.69, -0.08, { seg: 10 });
  return k.done();
}

function stool(accent) {
  const k = new Kit(), c = accent ?? 0x8d6e63;
  k.legs('wood', DARK_WOOD, 0.15, 0.15, 0.4, 0.022, { splay: 0.1 });
  k.cyl('wood', DARK_WOOD, 0.2, 0.2, 0.03, 0, 0.4, 0, { seg: 24 });
  k.cushion('fabric', c, 0.44, 0.11, 0.44, 0, 0.45, 0, { square: 0.7 });
  for (const ry of [0, Math.PI / 2]) k.cyl('wood', DARK_WOOD, 0.01, 0.01, 0.32, 0, 0.17, 0, { rz: Math.PI / 2, ry, seg: 8 });
  return k.done();
}

function sculpture(accent) {
  const k = new Kit(), c = accent ?? 0x8d6e63;
  k.box('stone', 0xd9d4c8, 0.36, 0.62, 0.36, 0, 0.34, 0, { r: 0.012 });
  k.box('stone', 0xe6e1d6, 0.42, 0.05, 0.42, 0, 0.03, 0, { r: 0.012 });
  k.box('stone', 0xe6e1d6, 0.42, 0.04, 0.42, 0, 0.66, 0, { r: 0.012 });
  k.add('metal', new THREE.TorusKnotGeometry(0.13, 0.042, 90, 10, 2, 3), c, { y: 0.92 });
  return k.done();
}

function recliner(accent) {
  const k = new Kit(), c = accent ?? 0x8d6e63, c2 = tone(c, 0.88);
  k.legs('wood', DARK_WOOD, 0.3, 0.24, 0.09, 0.022);
  k.box('fabric', c2, 0.74, 0.18, 0.62, 0, 0.18, -0.06, { r: 0.04 });
  for (const x of [-0.36, 0.36]) k.box('fabric', c2, 0.14, 0.42, 0.66, x, 0.3, -0.06, { r: 0.05 });
  k.cushion('fabric', c, 0.58, 0.18, 0.58, 0, 0.33, 0.0, { sag: 0.3, square: 0.3 });
  k.cushion('fabric', c, 0.6, 0.74, 0.2, 0, 0.66, -0.36, { square: 0.35, rx: -0.32 });
  k.cushion('fabric', tone(c, 1.08), 0.4, 0.16, 0.12, 0, 0.92, -0.36, { square: 0.4, rx: -0.32 });
  k.cushion('fabric', c, 0.52, 0.13, 0.26, 0, 0.27, 0.4, { square: 0.3, rx: 0.18 });
  k.box('metal', 0x6c7277, 0.3, 0.02, 0.2, 0, 0.18, 0.3, { r: 0.004 });
  return k.done();
}

// ─── Social indicator ring ────────────────────────────────────────────────────

let _ringGeo = null, _ringMat = null;
export function addSocialRing(group) {
  _ringGeo ??= new THREE.RingGeometry(0.4, 0.43, 32).rotateX(-Math.PI / 2);
  _ringMat ??= new THREE.MeshBasicMaterial({
    color: 0xffd54f, side: THREE.DoubleSide, transparent: true, opacity: 0.38, depthWrite: false,
  });
  const ring = new THREE.Mesh(_ringGeo, _ringMat);
  ring.position.y = 0.024;
  ring.userData.noShadow = true;
  group.add(ring);
}

// ─── Public API ───────────────────────────────────────────────────────────────
const BUILDERS = {
  bed, fridge, toilet, couch, tv, shower, bookshelf, desk, piano, treadmill, workbench,
  counter, stove, sink, bar, chess, lamp, phone,
  dining_table: diningTable, floor_lamp: floorLamp, ceiling_lamp: ceilingLamp,
  wall_sconce: wallSconce, fire_pit: firePit, hot_tub: hotTub,
};

// Crafted objects share a single id space (`custom_object_*`), so they pick a
// silhouette by the need they serve — one shape per craft type (CRAFT_NOUNS).
const CRAFT_BUILDERS = { fun: gadget, comfort: stool, room: sculpture, energy: recliner };

export class FurnitureMeshFactory {
  /**
   * @param {string} id         — furniture type id (e.g. 'bed', 'fridge')
   * @param {number} color      — accent color hex (optional — builder picks a default)
   * @param {string} [needTarget] — for crafted objects, selects the craft shape
   * @returns {THREE.Group}
   */
  static build(id, color, needTarget) {
    // Crafted objects (and any other id without its own builder) get a shape from
    // the need they serve, so they're never a featureless cube.
    const builder = BUILDERS[id] ?? CRAFT_BUILDERS[needTarget];
    if (builder) return builder(color);
    return new Kit().box('plastic', color ?? 0xaaaaaa, 0.8, 0.6, 0.8, 0, 0.3, 0, { r: 0.03 }).done();
  }
}
