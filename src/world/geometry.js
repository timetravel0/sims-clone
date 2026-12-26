/**
 * geometry — soft-edged primitives, and the batch that merges them.
 *
 * Real objects have no perfectly sharp edges, and the thin highlight along a
 * bevel is most of what makes a box read as furniture instead of a box. Every
 * hard shape in the game therefore comes from `softBox`.
 *
 * `Batch` collects any number of parts and emits **one mesh per surface class**,
 * with the part colours baked into vertex colours and UVs projected in world
 * units. A twelve-part oven is three draw calls instead of twelve, which is what
 * pays for the extra detail.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { SURFACES, surface, cutDepthMaterial } from './materials.js';

/**
 * A box with bevelled edges: 24 vertices, 44 triangles. The bevel reuses the
 * face vertices and their flat normals, so the shading rolls across the edge as
 * if it were round.
 */
export function softBox(w, h, d, r = null) {
  const min = Math.min(w, h, d);
  const b = Math.min(r ?? Math.min(0.022, min * 0.25), min * 0.49);
  // A bevel thinner than this is below one pixel at the closest zoom.
  if (b < 0.0065) {
    const g = new THREE.BoxGeometry(w, h, d);
    g.clearGroups();
    return g;
  }
  const hx = w / 2, hy = h / 2, hz = d / 2;
  const pos = [], nor = [], idx = [];
  // vert[axis][sign][su][sv] → index; u and v are the other two axes in order.
  const id = {};
  const half = [hx, hy, hz];
  for (let a = 0; a < 3; a++) {
    const u = (a + 1) % 3, v = (a + 2) % 3;
    for (const s of [1, -1]) {
      for (const su of [1, -1]) for (const sv of [1, -1]) {
        const p = [0, 0, 0], n = [0, 0, 0];
        p[a] = s * half[a]; p[u] = su * (half[u] - b); p[v] = sv * (half[v] - b);
        n[a] = s;
        id[`${a}${s}${su}${sv}`] = pos.length / 3;
        pos.push(...p); nor.push(...n);
      }
      const q = (su, sv) => id[`${a}${s}${su}${sv}`];
      if (s > 0) idx.push(q(-1, -1), q(1, -1), q(1, 1), q(-1, -1), q(1, 1), q(-1, 1));
      else idx.push(q(-1, -1), q(1, 1), q(1, -1), q(-1, -1), q(-1, 1), q(1, 1));
    }
  }
  // Corner lookup: the vertex of face `a` nearest the corner with signs [x,y,z].
  const at = (a, sg) => id[`${a}${sg[a]}${sg[(a + 1) % 3]}${sg[(a + 2) % 3]}`];
  const tri = (i, j, k, out) => {
    // Orient by comparing with the outward direction rather than by case analysis.
    const P = (n) => new THREE.Vector3(pos[n * 3], pos[n * 3 + 1], pos[n * 3 + 2]);
    const A = P(i), n = P(j).sub(A).cross(P(k).sub(A));
    if (n.dot(out) >= 0) idx.push(i, j, k); else idx.push(i, k, j);
  };
  for (let c = 0; c < 3; c++) {                       // edges running along axis c
    const a = (c + 1) % 3, e = (c + 2) % 3;
    for (const sa of [1, -1]) for (const se of [1, -1]) {
      const lo = [0, 0, 0], hi = [0, 0, 0], out = new THREE.Vector3();
      lo[a] = hi[a] = sa; lo[e] = hi[e] = se; lo[c] = -1; hi[c] = 1;
      out.setComponent(a, sa); out.setComponent(e, se);
      tri(at(a, lo), at(a, hi), at(e, hi), out);
      tri(at(a, lo), at(e, hi), at(e, lo), out);
    }
  }
  for (const sx of [1, -1]) for (const sy of [1, -1]) for (const sz of [1, -1]) {
    const sg = [sx, sy, sz];
    tri(at(0, sg), at(1, sg), at(2, sg), new THREE.Vector3(sx, sy, sz));
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setIndex(idx);
  return g;
}

/**
 * A stuffed cushion: a sphere pushed out toward its box, so the faces bulge and
 * the corners stay soft. `sag` presses the middle of the top down, as if someone
 * has been sitting on it.
 */
export function cushion(w, h, d, { sag = 0, square = 0.45 } = {}) {
  const g = new THREE.SphereGeometry(1, 16, 10);
  const p = g.attributes.position;
  const f = (v) => Math.sign(v) * Math.pow(Math.abs(v), square);
  for (let i = 0; i < p.count; i++) {
    const x = f(p.getX(i)), z = f(p.getZ(i));
    let y = Math.sign(p.getY(i)) * Math.pow(Math.abs(p.getY(i)), 0.7);
    if (y > 0) y -= sag * Math.max(0, 1 - x * x) * Math.max(0, 1 - z * z);
    p.setXYZ(i, x * w / 2, y * h / 2, z * d / 2);
  }
  g.computeVertexNormals();
  return g;
}

/** An irregular leafy blob: an icosphere with deterministic bumps. */
export function leafBlob(r, seed = 1, detail = 2) {
  const g = new THREE.IcosahedronGeometry(r, detail);
  const p = g.attributes.position, v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const n = Math.sin(v.x * 9 / r + seed * 1.7) * Math.sin(v.y * 8 / r + seed * 2.3) * Math.sin(v.z * 10 / r + seed);
    v.multiplyScalar(1 + n * 0.16);
    p.setXYZ(i, v.x, v.y, v.z);
  }
  g.computeVertexNormals();
  // Smooth across the unindexed triangles by leaning normals toward the radius.
  const nrm = g.attributes.normal, n = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i).normalize();
    n.fromBufferAttribute(nrm, i).multiplyScalar(0.45).add(v).normalize();
    nrm.setXYZ(i, n.x, n.y, n.z);
  }
  return g;
}

/** Projects UVs from world-unit positions along each vertex's dominant axis. */
function projectUv(g, size, grain) {
  const p = g.attributes.position, n = g.attributes.normal;
  const uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) {
    const c = [p.getX(i), p.getY(i), p.getZ(i)];
    const a = [Math.abs(n.getX(i)), Math.abs(n.getY(i)), Math.abs(n.getZ(i))];
    const axis = a[1] >= a[0] && a[1] >= a[2] ? 1 : a[0] >= a[2] ? 0 : 2;
    let u = axis === 0 ? 2 : 0, v = axis === 1 ? 2 : 1;
    if (grain === v) [u, v] = [v, u];                  // run the grain lengthwise
    uv[i * 2] = c[u] / size;
    uv[i * 2 + 1] = c[v] / size;
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
}

const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler();
const _c = new THREE.Color(), _one = new THREE.Vector3(1, 1, 1);

export class Batch {
  /** @param {{indoor?:boolean, cut?:boolean, grime?:number}} [opts] grime darkens parts near y=0 */
  constructor({ indoor = false, cut = false, grime = 0 } = {}) {
    this.indoor = indoor;
    this.cut = cut;
    this.grime = grime;
    this._parts = new Map();
  }

  /**
   * @param {string} cls surface class
   * @param {THREE.BufferGeometry} geo consumed by the batch
   * @param {number|((x:number,y:number,z:number,nx:number,ny:number,nz:number)=>number)} color
   *        hex, or a function of world position and normal
   * @param {{x?:number,y?:number,z?:number,rx?:number,ry?:number,rz?:number,
   *          side?:number, deco?:boolean, grain?:number, uv?:boolean}} [at]
   */
  add(cls, geo, color, { x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, side = 6, deco = false, grain = null, scale = null } = {}) {
    const g = geo.index ? geo : indexed(geo);
    _m.compose(new THREE.Vector3(x, y, z), _q.setFromEuler(_e.set(rx, ry, rz)), scale ?? _one);
    g.applyMatrix4(_m);
    for (const name of Object.keys(g.attributes)) if (name !== 'position' && name !== 'normal') g.deleteAttribute(name);
    let axis = grain;
    if (axis == null) {
      g.computeBoundingBox();
      const s = g.boundingBox.getSize(new THREE.Vector3());
      axis = s.y > s.x && s.y > s.z ? 1 : s.z > s.x ? 2 : 0;
    }
    projectUv(g, SURFACES[cls]?.size ?? 1, axis);
    const n = g.attributes.position.count;
    const col = new Float32Array(n * 3);
    const p = g.attributes.position, nn = g.attributes.normal;
    if (typeof color !== 'function') _c.set(color ?? 0xffffff);
    for (let i = 0; i < n; i++) {
      if (typeof color === 'function') {
        _c.set(color(p.getX(i), p.getY(i), p.getZ(i), nn.getX(i), nn.getY(i), nn.getZ(i)));
      }
      let k = 1;
      if (this.grime) {
        const h = Math.min(1, Math.max(0, p.getY(i) / 0.45));
        k = 1 - this.grime * (1 - h) * (1 - h);
        if (nn.getY(i) < -0.5) k *= 0.6;
      }
      col[i * 3] = _c.r * k; col[i * 3 + 1] = _c.g * k; col[i * 3 + 2] = _c.b * k;
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    if (this.cut) {
      const cut = new Float32Array(n * 2);
      for (let i = 0; i < n; i++) { cut[i * 2] = side; cut[i * 2 + 1] = deco ? 1 : 0; }
      g.setAttribute('aCut', new THREE.BufferAttribute(cut, 2));
    }
    if (!this._parts.has(cls)) this._parts.set(cls, []);
    this._parts.get(cls).push(g);
    return this;
  }

  box(cls, color, w, h, d, x, y, z, { r = null, ...at } = {}) {
    const s = [w, h, d], long = s.indexOf(Math.max(...s));
    const turned = Math.abs(Math.sin(at.ry ?? 0)) > 0.7 && long !== 1;
    return this.add(cls, softBox(w, h, d, r), color, { grain: turned ? 2 - long : long, ...at, x, y, z });
  }

  cyl(cls, color, rt, rb, h, x, y, z, { seg = 14, open = false, ...at } = {}) {
    return this.add(cls, new THREE.CylinderGeometry(rt, rb, h, seg, 1, open), color, { ...at, x, y, z });
  }

  ball(cls, color, r, x, y, z, { seg = 14, ...at } = {}) {
    return this.add(cls, new THREE.SphereGeometry(r, seg, Math.round(seg * 0.7)), color, { ...at, x, y, z });
  }

  cushion(cls, color, w, h, d, x, y, z, { sag, square, ...at } = {}) {
    return this.add(cls, cushion(w, h, d, { sag, square }), color, { ...at, x, y, z });
  }

  /** Emits one mesh per surface class into `group`. */
  build(group = new THREE.Group(), { castShadow = true, receiveShadow = true, raycast = true } = {}) {
    for (const [cls, list] of this._parts) {
      const geo = list.length === 1 ? list[0] : mergeGeometries(list, false);
      const mesh = new THREE.Mesh(geo, surface(cls, { indoor: this.indoor, cut: this.cut }));
      mesh.name = cls;
      mesh.castShadow = castShadow;
      mesh.receiveShadow = receiveShadow;
      if (this.cut) mesh.customDepthMaterial = cutDepthMaterial();
      if (!raycast) mesh.raycast = () => {};
      group.add(mesh);
    }
    this._parts.clear();
    return group;
  }
}

function indexed(g) {
  const n = g.attributes.position.count;
  g.setIndex(Array.from({ length: n }, (_, i) => i));
  return g;
}

/** Removes a view group and frees its geometry (materials are shared, never freed). */
export function disposeGroup(group, parent = null) {
  parent?.remove(group);
  group?.traverse?.(o => { if (o.isInstancedMesh) o.dispose(); o.geometry?.dispose?.(); });
}
