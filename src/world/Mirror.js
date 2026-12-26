/**
 * Mirror — the one surface in the house that truly reflects: the bathroom mirror.
 *
 * A second camera, reflected through the glass, renders the real room into a small
 * target. With an orthographic camera that view can be cropped to exactly the
 * mirror's rectangle, so frustum culling drops nearly the whole scene and the
 * pass stays cheap. It is redrawn at the rate the tier allows, and not at all
 * while the wall it hangs on is lowered or the mirror is off screen.
 */
import * as THREE from 'three';

export class Mirror {
  /** @param {{mirrorSize:number, mirrorEvery:number}} quality */
  constructor(quality) {
    this._every = quality.mirrorEvery;
    this._frame = 0;
    this._target = new THREE.WebGLRenderTarget(quality.mirrorSize, quality.mirrorSize, { type: THREE.HalfFloatType });
    this._camera = new THREE.OrthographicCamera();
    this._matrix = new THREE.Matrix4();
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.ShaderMaterial({
      uniforms: { map: { value: this._target.texture }, toTexture: { value: this._matrix } },
      vertexShader: `uniform mat4 toTexture; varying vec2 vAt; varying vec2 vUv;
        void main() { vUv = uv; vec4 w = modelMatrix * vec4(position, 1.0); vAt = (toTexture * w).xy;
          gl_Position = projectionMatrix * viewMatrix * w; }`,
      // Silvered glass: slightly cool and dark, with a bevelled rim.
      fragmentShader: `uniform sampler2D map; varying vec2 vAt; varying vec2 vUv;
        void main() { vec2 e = min(vUv, 1.0 - vUv); float rim = 1.0 - smoothstep(0.0, 0.035, min(e.x, e.y));
          gl_FragColor = vec4(texture2D(map, vAt).rgb * vec3(0.90, 0.94, 0.95) + rim * 0.12, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    }));
    this.mesh.raycast = () => {};
    this.mesh.visible = false;
    this.side = null;
  }

  /** @param {{x:number,y:number,z:number,yaw:number,w:number,h:number,side:number}|null} spot */
  place(spot) {
    this._spot = spot;
    if (!spot) { this.mesh.visible = false; return; }
    this.mesh.position.set(spot.x, spot.y, spot.z);
    this.mesh.rotation.y = spot.yaw;
    this.mesh.scale.set(spot.w, spot.h, 1);
    this.mesh.updateMatrixWorld();
    this._stale = true;
  }

  /**
   * @param {boolean} wallUp the wall it hangs on stands at full height
   * @param {boolean} changed something visible moved since the last call
   */
  update(renderer, scene, viewCamera, wallUp, changed) {
    const s = this._spot;
    const n = s && new THREE.Vector3(Math.sin(s.yaw), 0, Math.cos(s.yaw));
    const view = viewCamera.getWorldDirection(new THREE.Vector3());
    this.mesh.visible = !!s && wallUp && view.dot(n) < -0.05;
    if (!this.mesh.visible) return false;
    this._stale ||= changed;
    if (this._frame++ % this._every !== 0 || !this._stale) return false;
    this._stale = false;

    // Reflect the viewing direction; stand behind the glass, looking out of it.
    const dir = view.clone().reflect(n), up = new THREE.Vector3(0, 1, 0);
    const cam = this._camera, at = this.mesh.position;
    cam.position.copy(at).addScaledVector(dir, -20);
    cam.up.copy(up);
    cam.lookAt(at);
    cam.updateMatrixWorld();
    // Crop to the glass.
    const box = new THREE.Box3(), v = new THREE.Vector3();
    for (const x of [-0.5, 0.5]) for (const y of [-0.5, 0.5]) box.expandByPoint(v.set(x, y, 0).applyMatrix4(this.mesh.matrixWorld).applyMatrix4(cam.matrixWorldInverse));
    cam.left = box.min.x; cam.right = box.max.x; cam.bottom = box.min.y; cam.top = box.max.y;
    cam.near = 0.1; cam.far = 45;
    cam.updateProjectionMatrix();
    this._matrix.makeTranslation(0.5, 0.5, 0).multiply(new THREE.Matrix4().makeScale(0.5, 0.5, 1))
      .multiply(cam.projectionMatrix).multiply(cam.matrixWorldInverse);
    // Near plane = the glass itself, so the wall behind it is not in the picture.
    const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(n, at.clone().addScaledVector(n, 0.03)).applyMatrix4(cam.matrixWorldInverse);
    const c = new THREE.Vector4(plane.normal.x, plane.normal.y, plane.normal.z, plane.constant);
    const q = new THREE.Vector4(Math.sign(c.x), Math.sign(c.y), 1, 1).applyMatrix4(cam.projectionMatrixInverse);
    c.multiplyScalar(2 / c.dot(q));
    const e = cam.projectionMatrix.elements;
    e[2] = c.x; e[6] = c.y; e[10] = c.z; e[14] = c.w - 1;
    cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();

    this.mesh.visible = false;
    const shadows = renderer.shadowMap.needsUpdate, tone = renderer.toneMapping;
    renderer.shadowMap.needsUpdate = false;
    renderer.setRenderTarget(this._target);
    renderer.render(scene, cam);
    renderer.setRenderTarget(null);
    renderer.toneMapping = tone;
    renderer.shadowMap.needsUpdate = shadows;
    this.mesh.visible = true;
    return true;
  }
}
