import * as THREE from 'three';

const ZOOM_STEP  = 1.18;          // one press of a zoom control
const ZOOM_MIN   = 2.6;           // half the visible height, in tiles
const ANGLE_STEP = Math.PI / 2;   // 90° snapped rotation
/** Camera elevation above the horizon. */
const ELEVATION  = Math.atan(1 / Math.sqrt(2)) * 1.5;

/**
 * Half-height that fills the view with the house. In landscape the house fits
 * top to bottom; on a phone held upright it fits across, letting the two empty
 * outer corners of the diamond run off the sides so furniture stays readable.
 */
export function framingZoom(aspect, lot = 16) {
  const k = lot / 16;
  return Math.max(9.9, 9.2 / Math.max(0.3, aspect)) * k;
}

export class IsometricCamera {
  constructor(aspect) {
    this._zoom   = framingZoom(aspect);
    this._angle  = -Math.PI / 4;   // initial 45° from the street side, so the
                                   // house facade (front door, z<0) faces the player
    this._target = new THREE.Vector3(8, 0, 8);
    this._bounds = { x0: -6, x1: 22, z0: -7, z1: 22 };
    this.camera  = new THREE.OrthographicCamera(0, 0, 0, 0, 0.1, 200);
    this._applyAspect(aspect);
    this._reposition();
  }

  // ── Camera state ────────────────────────────────────────────────────────────

  _applyAspect(aspect) {
    this._aspect = aspect;
    const h = this._zoom, w = h * aspect;
    // The bottom of the screen belongs to the HUD: the target sits in the middle
    // of what is left, which on an upright phone is well above the centre.
    const lift = h * (aspect < 0.8 ? 0.2 : 0.06);
    this.camera.left = -w; this.camera.right = w;
    this.camera.top  =  h - lift; this.camera.bottom = -h - lift;
    this.camera.updateProjectionMatrix();
  }

  _reposition() {
    const dist = 30;
    this.camera.position.set(
      this._target.x + dist * Math.cos(this._angle),
      dist * Math.tan(ELEVATION),
      this._target.z + dist * Math.sin(this._angle),
    );
    this.camera.lookAt(this._target);
    this.camera.updateProjectionMatrix();
  }

  /** Azimuth from the target to the camera, radians. */
  get angle() { return this._angle; }

  // ── Public API ───────────────────────────────────────────────────────────────

  setAspect(aspect) { this._applyAspect(aspect); }
  onResize(aspect)  {
    // Turning the phone changes which side is the tight one: frame again.
    const flipped = (aspect < 1) !== (this._aspect < 1);
    if (flipped) this._zoom = framingZoom(aspect);
    this._applyAspect(aspect);
  }

  /** How far the view may be moved, from the size of the lot. */
  setLot(w, h) { this._bounds = { x0: -6, x1: w + 6, z0: -7, z1: h + 6 }; }

  /** Back to the opening view. */
  resetView() {
    this._zoom = framingZoom(this._aspect);
    this._angle = -Math.PI / 4;
    this._target.set(8, 0, 8);
    this._applyAspect(this._aspect);
    this._reposition();
  }

  focusOn(x, z) {
    this._target.set(x, 0, z);
    this._reposition();
  }

  follow(worldPos) {
    this._target.lerp(worldPos, 0.05);
    this._reposition();
  }

  zoomIn()  { this.zoomBy(1 / ZOOM_STEP); }
  zoomOut() { this.zoomBy(ZOOM_STEP); }

  /** Multiplies the visible size: <1 moves closer, >1 further away. */
  zoomBy(factor) {
    if (Number.isFinite(factor) && factor > 0) this._setZoom(this._zoom * factor);
  }

  /** Drags the ground under the pointer by a distance in CSS pixels. */
  panBy(dx, dy, viewportHeight) {
    const perPixel = (2 * this._zoom) / Math.max(1, viewportHeight);
    const fx = -Math.cos(this._angle), fz = -Math.sin(this._angle);   // away from the camera
    const across = -dx * perPixel, along = (dy * perPixel) / Math.sin(ELEVATION);
    const { x0, x1, z0, z1 } = this._bounds;
    this._target.x = Math.min(x1, Math.max(x0, this._target.x - fz * across + fx * along));
    this._target.z = Math.min(z1, Math.max(z0, this._target.z + fx * across + fz * along));
    this._reposition();
  }

  rotateLeft()  { this._angle -= ANGLE_STEP; this._reposition(); }
  rotateRight() { this._angle += ANGLE_STEP; this._reposition(); }

  /** Continuous orbit used by pointer dragging (radians). */
  rotateBy(delta) {
    if (!Number.isFinite(delta) || delta === 0) return;
    this._angle = (this._angle + delta) % (Math.PI * 2);
    this._reposition();
  }

  onWheel(delta) { delta > 0 ? this.zoomOut() : this.zoomIn(); }

  // ── Internal ─────────────────────────────────────────────────────────────────

  _setZoom(z) {
    // Far enough to see the garden and the street, on any shape of screen.
    const max = framingZoom(this._aspect) * 1.7;
    this._zoom = Math.max(ZOOM_MIN, Math.min(max, z));
    this._applyAspect(this._aspect);
  }

  update(_dt) {}
}
