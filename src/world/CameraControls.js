/**
 * CameraControls — every way of moving the camera with a pointer.
 *
 *   mouse   left-drag pans · middle-drag or Alt+left-drag orbits · wheel zooms
 *   touch   one finger pans · two fingers pinch, twist and pan together
 *           a long press is the right click a phone does not have
 *
 * A press that never travels stays a click and reaches the game untouched. Once
 * it has travelled, the click the browser sends afterwards is swallowed in the
 * capture phase, so ending a drag over the floor does not send a Sim there.
 */
const MOUSE_SLOP = 5, TOUCH_SLOP = 9, LONG_PRESS_MS = 520;

export class CameraControls {
  /**
   * @param {HTMLElement} canvas
   * @param {import('./IsometricCamera.js').IsometricCamera} camera
   */
  constructor(canvas, camera) {
    this._canvas = canvas;
    this._camera = camera;
    this._pointers = new Map();
    this._mode = null;           // 'press' | 'pan' | 'orbit' | 'pinch'
    this._suppressClick = false;
    canvas.style.touchAction = 'none';

    canvas.addEventListener('wheel', e => {
      e.preventDefault();
      camera.zoomBy(Math.exp(Math.max(-1, Math.min(1, e.deltaY / 240)) * 0.35));
    }, { passive: false });
    canvas.addEventListener('pointerdown', e => this._down(e));
    canvas.addEventListener('pointermove', e => this._move(e));
    for (const type of ['pointerup', 'pointercancel']) canvas.addEventListener(type, e => this._up(e));
    canvas.addEventListener('auxclick', e => { if (e.button === 1) e.preventDefault(); });
    canvas.addEventListener('click', e => {
      if (!this._suppressClick) return;
      this._suppressClick = false;
      e.preventDefault();
      e.stopImmediatePropagation();
    }, true);
    // Safari's own page zoom must not compete with the pinch.
    for (const type of ['gesturestart', 'gesturechange']) canvas.addEventListener(type, e => e.preventDefault());
  }

  _down(e) {
    if (e.button === 2) return;
    const orbit = e.button === 1 || (e.button === 0 && e.altKey);
    if (orbit) e.preventDefault();
    this._pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this._pointers.size === 1) {
      this._suppressClick = false;
      this._start = { x: e.clientX, y: e.clientY };
      this._mode = orbit ? 'orbit' : 'press';
      if (orbit) this._grab(e);
      if (e.pointerType === 'touch') this._armLongPress(e);
    } else {
      this._disarm();
      this._mode = 'pinch';
      this._suppressClick = true;
      this._pinch = this._measure();
    }
  }

  _grab(e) {
    this._canvas.setPointerCapture?.(e.pointerId);
    this._canvas.classList.add('camera-rotating');
  }

  _move(e) {
    const p = this._pointers.get(e.pointerId);
    if (!p) return;
    const dx = e.clientX - p.x, dy = e.clientY - p.y;
    if (this._mode === 'press') {
      const slop = e.pointerType === 'touch' ? TOUCH_SLOP : MOUSE_SLOP;
      if (Math.hypot(e.clientX - this._start.x, e.clientY - this._start.y) < slop) return;
      this._disarm();
      this._mode = 'pan';
      this._suppressClick = true;
      this._grab(e);
    }
    p.x = e.clientX; p.y = e.clientY;
    if (this._mode === 'orbit') {
      if (dx) this._suppressClick = true;
      this._camera.rotateBy(dx * 0.012);
    } else if (this._mode === 'pan') {
      this._camera.panBy(dx, dy, this._canvas.clientHeight);
    } else if (this._mode === 'pinch' && this._pointers.size >= 2) {
      const now = this._measure(), was = this._pinch;
      if (now.dist > 10 && was.dist > 10) this._camera.zoomBy(was.dist / now.dist);
      const turn = Math.atan2(Math.sin(now.angle - was.angle), Math.cos(now.angle - was.angle));
      this._camera.rotateBy(-turn);
      this._camera.panBy(now.x - was.x, now.y - was.y, this._canvas.clientHeight);
      this._pinch = now;
    }
  }

  _up(e) {
    this._disarm();
    if (!this._pointers.delete(e.pointerId)) return;
    if (this._canvas.hasPointerCapture?.(e.pointerId)) this._canvas.releasePointerCapture(e.pointerId);
    if (this._pointers.size === 0) {
      this._mode = null;
      this._canvas.classList.remove('camera-rotating');
      // Not every drag is followed by a click; never let the flag outlive this one.
      if (this._suppressClick) setTimeout(() => { this._suppressClick = false; }, 60);
    } else if (this._pointers.size === 1) {
      this._mode = 'pan';        // the finger left on the screen keeps panning
    }
  }

  _measure() {
    const [a, b] = [...this._pointers.values()];
    return {
      x: (a.x + b.x) / 2, y: (a.y + b.y) / 2,
      dist: Math.hypot(b.x - a.x, b.y - a.y), angle: Math.atan2(b.y - a.y, b.x - a.x),
    };
  }

  _armLongPress(e) {
    this._disarm();
    const { clientX, clientY } = e;
    this._longPress = setTimeout(() => {
      this._longPress = null;
      this._suppressClick = true;
      this._canvas.dispatchEvent(new MouseEvent('contextmenu', { clientX, clientY, bubbles: true, cancelable: true }));
    }, LONG_PRESS_MS);
  }

  _disarm() { clearTimeout(this._longPress); this._longPress = null; }
}
