/**
 * BootSplash — what is on screen until the first menu is ready.
 *
 * The markup is static (index.html), so it is painted before any script runs.
 * It names the step in progress: if a device gets stuck, the screen says where.
 */
const STEP_MS = 1500;
const byId = (id) => globalThis.document?.getElementById?.(id) ?? null;

export const bootSplash = {
  step(text) {
    const el = byId('boot-step');
    if (el) el.textContent = text;
  },

  /** Lets the browser paint the step before the main thread gets busy with it. */
  async paint(text) {
    this.step(text);
    if (typeof requestAnimationFrame !== 'function') return;
    await new Promise((done) => {
      requestAnimationFrame(() => setTimeout(done, 0));
      setTimeout(done, STEP_MS);          // a hidden tab gets no animation frames
    });
  },

  done() { byId('boot-splash')?.remove(); },

  /** Something the player can read, and send. */
  fail(message, err) {
    const el = byId('boot-splash');
    if (!el) return;
    el.classList.add('failed');
    this.step(message);
    const detail = byId('boot-detail');
    if (detail) detail.textContent = err ? String(err.message ?? err).slice(0, 200) : '';
  },
};
