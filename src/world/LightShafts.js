/**
 * LightShafts — the visible air between a window and the patch of sun it throws.
 *
 * Layered sheets inside the real volume (window opening → its projection on the
 * floor), drawn additively and depth-tested, so furniture, walls and Sims cut
 * through them correctly. Only when the sun is low: the strength falls to
 * nothing by late morning and at noon there are none.
 */
import * as THREE from 'three';

/** 0…1 from the height of the sun. Exported for the tests. */
export function shaftStrength(sunHeight, sunlight) {
  return THREE.MathUtils.clamp((0.72 - sunHeight) / 0.24, 0, 1) * Math.min(1, sunlight * 1.6);
}

export class LightShafts {
  constructor(quality) {
    this._sheets = quality.shaftSheets;
    this._dust = quality.dust;
    this.group = new THREE.Group();
    this._mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
      uniforms: { color: { value: new THREE.Color() }, time: { value: 0 } },
      vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: `uniform vec3 color; uniform float time; varying vec2 vUv;
        void main() { float along = 1.0 - vUv.y; float edge = smoothstep(0.0, 0.16, vUv.x) * smoothstep(0.0, 0.16, 1.0 - vUv.x);
          float streak = 0.8 + 0.2 * sin(vUv.x * 23.0 + sin(vUv.y * 5.0 + time * 0.25));
          gl_FragColor = vec4(color * edge * streak * along * (0.35 + 0.65 * along), 1.0);
          #include <colorspace_fragment>
        }`,
    });
    this._dustMat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      uniforms: { color: { value: new THREE.Color() }, time: { value: 0 }, size: { value: 2 } },
      vertexShader: `attribute float seed; uniform float time; uniform float size; varying float vA;
        void main() { vec3 p = position + 0.09 * vec3(sin(time * 0.31 + seed * 40.0), sin(time * 0.23 + seed * 71.0), cos(time * 0.27 + seed * 57.0));
          vA = 0.35 + 0.65 * abs(sin(time * 0.5 + seed * 90.0));
          gl_PointSize = size * (0.6 + seed); gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0); }`,
      fragmentShader: 'uniform vec3 color; varying float vA; void main() { float d = length(gl_PointCoord - 0.5); gl_FragColor = vec4(color * vA * smoothstep(0.5, 0.1, d), 1.0); }',
    });
  }

  /**
   * @param {{lit:boolean, side:number, top:number[][], floor:number[][]}[]} beams
   *        corners of each window (left/right × bottom/top) and where they land
   */
  rebuild(beams, wallUp) {
    for (const o of [...this.group.children]) { this.group.remove(o); o.geometry.dispose(); }
    const lit = beams.filter(b => b.lit && wallUp(b.side));
    if (!lit.length) return;
    const pos = [], uv = [], idx = [], dust = [], seeds = [];
    const mix = (a, b, k) => a.map((v, i) => v + (b[i] - v) * k);
    for (const { top, floor } of lit) {
      // corners: 0 left-low, 1 right-low, 2 right-high, 3 left-high
      const n = this._sheets;
      for (let s = 0; s < n; s++) {
        const k = n === 1 ? 0.5 : s / (n - 1), o = pos.length / 3;
        const a = mix(top[0], top[3], k), b = mix(top[1], top[2], k), c = mix(floor[1], floor[2], k), d = mix(floor[0], floor[3], k);
        pos.push(...a, ...b, ...c, ...d); uv.push(0, 0, 1, 0, 1, 1, 0, 1);
        idx.push(o, o + 1, o + 2, o, o + 2, o + 3);
      }
      for (let i = 0; i < this._dust; i++) {
        const h = (q) => { const x = Math.sin(i * q + top[0][0] * 7) * 43758.5453; return x - Math.floor(x); };
        const across = h(12.9), up = h(78.2), down = Math.pow(h(37.7), 0.8);
        dust.push(...mix(mix(mix(top[0], top[1], across), mix(top[3], top[2], across), up),
          mix(mix(floor[0], floor[1], across), mix(floor[3], floor[2], across), up), down));
        seeds.push(h(91.3));
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    const add = (o) => { o.frustumCulled = false; o.raycast = () => {}; o.renderOrder = 15; this.group.add(o); };
    add(new THREE.Mesh(g, this._mat));
    if (dust.length) {
      const d = new THREE.BufferGeometry();
      d.setAttribute('position', new THREE.Float32BufferAttribute(dust, 3));
      d.setAttribute('seed', new THREE.Float32BufferAttribute(seeds, 1));
      add(new THREE.Points(d, this._dustMat));
    }
  }

  update(dt, strength, color, pixelsPerTile) {
    this.group.visible = strength > 0.01;
    if (!this.group.visible) return;
    this._mat.uniforms.color.value.copy(color).multiplyScalar(strength * 0.27 / this._sheets);
    this._dustMat.uniforms.color.value.copy(color).multiplyScalar(strength * 0.8);
    this._mat.uniforms.time.value += dt;
    this._dustMat.uniforms.time.value += dt;
    this._dustMat.uniforms.size.value = Math.max(1.2, Math.min(5, pixelsPerTile * 0.022));
  }
}
