/**
 * Glow — bloom for the things that emit light, and for nothing else.
 *
 * Not a threshold on the finished picture: a white wall at noon would pass it.
 * The inventory below lists every source with its intensity; what exceeds
 * THRESHOLD is drawn alone into a quarter-size target, blurred, and added to the
 * frame. By day every factor is zero and the pass does not run.
 *
 * Low tier: one additive halo per source instead, in a single draw call.
 */
import * as THREE from 'three';
import { radialTexture } from './procTextures.js';

/** Radiance of a surface at which bloom starts. */
export const THRESHOLD = 1;
/** Emissive inventory: intensity at full night, colour, halo size in tiles. */
export const EMITTERS = {
  lamp:      { intensity: 2.4, color: 0xffd49a, halo: 1.5 },
  street:    { intensity: 3.2, color: 0xffd08a, halo: 2.4 },
  headlight: { intensity: 2.2, color: 0xfff0c8, halo: 0.9 },
  screen:    { intensity: 1.7, color: 0x5aa0e0, halo: 1.1 },
  flame:     { intensity: 2.8, color: 0xff8a3a, halo: 1.6 },
};

/** Light left over for bloom at a night factor of `t`. Exported for the tests. */
export function bloomAmount(kind, t) { return Math.max(0, EMITTERS[kind].intensity * t - THRESHOLD); }

const quadScene = (material) => {
  const scene = new THREE.Scene();
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
  mesh.frustumCulled = false;
  scene.add(mesh);
  return scene;
};
const FULL = 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';

export class Glow {
  constructor(scene, quality) {
    this._real = quality.bloom;
    this._sources = [];          // { mesh, kind, proxy }
    this._materials = Object.fromEntries(Object.entries(EMITTERS).map(([k, e]) =>
      [k, new THREE.MeshBasicMaterial({ color: e.color, toneMapped: false, fog: false })]));
    this._scene = new THREE.Scene();
    if (this._real) {
      const target = () => new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, depthBuffer: false });
      this._a = target(); this._b = target();
      this._blur = new THREE.ShaderMaterial({
        depthTest: false, depthWrite: false,
        uniforms: { map: { value: null }, step: { value: new THREE.Vector2() } },
        vertexShader: FULL,
        fragmentShader: `uniform sampler2D map; uniform vec2 step; varying vec2 vUv;
          void main() { vec3 c = texture2D(map, vUv).rgb * 0.2042;
            c += (texture2D(map, vUv + step * 1.407).rgb + texture2D(map, vUv - step * 1.407).rgb) * 0.3040;
            c += (texture2D(map, vUv + step * 3.294).rgb + texture2D(map, vUv - step * 3.294).rgb) * 0.0939;
            gl_FragColor = vec4(c, 1.0); }`,
      });
      this._add = new THREE.ShaderMaterial({
        depthTest: false, depthWrite: false, transparent: true, blending: THREE.AdditiveBlending,
        uniforms: { map: { value: this._a.texture } }, vertexShader: FULL,
        fragmentShader: 'uniform sampler2D map; varying vec2 vUv; void main() { gl_FragColor = vec4(texture2D(map, vUv).rgb * 0.95, 1.0); }',
      });
      this._blurScene = quadScene(this._blur);
      this._addScene = quadScene(this._add);
      this._flat = new THREE.Camera();
    } else {
      this._halo = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({
        map: radialTexture(), blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, toneMapped: false, fog: false,
      }), 64);
      this._halo.count = 0;
      this._halo.frustumCulled = false;
      this._halo.raycast = () => {};
      this._halo.renderOrder = 20;
      scene.add(this._halo);
    }
  }

  /** Re-collects every mesh marked `userData.glow` under the given roots. */
  collect(roots) {
    this._scene.clear();
    this._sources = [];
    for (const root of roots) root?.traverse?.(o => {
      const kind = o.isMesh && o.userData.glow;
      if (!kind) return;
      const proxy = new THREE.Mesh(o.geometry, this._materials[kind]);
      proxy.matrixAutoUpdate = false;
      this._scene.add(proxy);
      this._sources.push({ mesh: o, kind, proxy });
    });
  }

  /** Number of sources by kind, for the diagnostics and the tests. */
  inventory() {
    const n = {};
    for (const s of this._sources) n[s.kind] = (n[s.kind] ?? 0) + 1;
    return n;
  }

  /** Low tier: positions the halos before the frame is drawn. */
  before(camera, night) {
    if (!this._halo) return;
    this._halo.visible = night > 0;
    if (!night) return;
    const m = new THREE.Matrix4(), p = new THREE.Vector3(), s = new THREE.Vector3(), c = new THREE.Color();
    let i = 0;
    for (const { mesh, kind } of this._sources) {
      const amount = bloomAmount(kind, night);
      if (!amount || i >= 64) continue;
      mesh.geometry.boundingSphere ?? mesh.geometry.computeBoundingSphere();
      p.copy(mesh.geometry.boundingSphere.center).applyMatrix4(mesh.matrixWorld);
      s.setScalar(EMITTERS[kind].halo);
      this._halo.setMatrixAt(i, m.compose(p, camera.quaternion, s));
      this._halo.setColorAt(i++, c.set(EMITTERS[kind].color).multiplyScalar(amount * 0.1));
    }
    this._halo.count = i;
    this._halo.instanceMatrix.needsUpdate = true;
    if (this._halo.instanceColor) this._halo.instanceColor.needsUpdate = true;
  }

  /** Medium and High: adds the blurred emitters on top of the finished frame. */
  after(renderer, camera, night) {
    if (!this._real || night <= 0) return;
    let any = false;
    for (const [kind, mat] of Object.entries(this._materials)) {
      const amount = bloomAmount(kind, night);
      mat.color.set(EMITTERS[kind].color).multiplyScalar(amount);
      any ||= amount > 0;
    }
    if (!any) return;
    // The glow scene sits at the origin, so a proxy's local matrix is its world matrix.
    for (const s of this._sources) { s.proxy.matrix.copy(s.mesh.matrixWorld); s.proxy.matrixWorldNeedsUpdate = true; }
    const size = renderer.getDrawingBufferSize(new THREE.Vector2());
    const w = Math.max(1, size.x >> 2), h = Math.max(1, size.y >> 2);
    this._a.setSize(w, h); this._b.setSize(w, h);
    const clear = renderer.autoClear, info = renderer.info.autoReset;
    renderer.info.autoReset = false;            // diagnostics keep counting the main pass
    renderer.setRenderTarget(this._a);
    renderer.setClearColor(0x000000, 1);
    renderer.clear();
    renderer.render(this._scene, camera);
    for (const r of [1, 2.4]) {                 // a tight core, then a wide skirt
      for (const [from, to, dx, dy] of [[this._a, this._b, r / w, 0], [this._b, this._a, 0, r / h]]) {
        this._blur.uniforms.map.value = from.texture;
        this._blur.uniforms.step.value.set(dx, dy);
        renderer.setRenderTarget(to);
        renderer.render(this._blurScene, this._flat);
      }
    }
    renderer.setRenderTarget(null);
    renderer.autoClear = false;
    renderer.render(this._addScene, this._flat);
    renderer.autoClear = clear;
    renderer.info.autoReset = info;
  }
}
