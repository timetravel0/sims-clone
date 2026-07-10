const UPDATE_RATE = 20;
const TICK_MS = 1000 / UPDATE_RATE;
// Cap the catch-up per frame. When the tab is backgrounded (screen locked) rAF
// pauses, so on resume `now - lastTime` is the whole gap — replaying it would run
// thousands of fixed steps in one frame and hang the browser (spiral of death).
// We can't simulate a paused tab anyway, so skip the gap and resume.
const MAX_FRAME_MS = 250;
// A slow simulation update must not monopolise every following animation
// frame. Processing the whole capped backlog can create a feedback loop where
// input events never get a turn. Two fixed updates retain smooth 20 Hz play on
// healthy frames and bound catch-up work under load.
const MAX_UPDATES_PER_FRAME = 2;

export class GameLoop {
  constructor({ onUpdate, onRender }) {
    this._onUpdate = onUpdate;
    this._onRender = onRender;
    this._running = false;
    this._paused = false;
    this._speed = 1;
    this._accumulator = 0;
    this._lastTime = 0;
    this._rafId = null;
  }

  start() {
    this._running = true;
    this._lastTime = performance.now();
    this._rafId = requestAnimationFrame(this._tick.bind(this));
  }

  stop() {
    this._running = false;
    if (this._rafId) cancelAnimationFrame(this._rafId);
  }

  togglePause() {
    this._paused = !this._paused;
    if (!this._paused) this._lastTime = performance.now();
    return this._paused;
  }

  get paused() { return this._paused; }
  setSpeed(s) { this._speed = Math.max(0.1, s); }

  _tick(now) {
    if (!this._running) return;
    this._rafId = requestAnimationFrame(this._tick.bind(this));
    const wall = Math.min(now - this._lastTime, MAX_FRAME_MS);
    this._lastTime = now;
    if (!this._paused) {
      this._accumulator += wall * this._speed;
      let updates = 0;
      while (this._accumulator >= TICK_MS && updates < MAX_UPDATES_PER_FRAME) {
        this._onUpdate(TICK_MS / 1000);
        this._accumulator -= TICK_MS;
        updates += 1;
      }
      if (updates === MAX_UPDATES_PER_FRAME && this._accumulator >= TICK_MS) {
        this._accumulator %= TICK_MS;
      }
    }
    this._onRender();
  }
}
