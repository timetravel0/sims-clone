const WINDOWS = [
  ['#needs-panel', null, 'Sim details'],
  ['#story-panel', null, 'Story feed'],
  ['#rel-panel', null, 'Relationships'],
  ['#god-panel', null, 'God mode'],
  ['#graph-panel', null, 'Social graph'],
  ['#skill-panel', null, 'Skills'],
  ['#build-panel', null, 'Build catalogue'],
  ['#experiment-panel', null, 'Experiment lab'],
  ['#lifecycle-panel', null, 'Life cycle'],
  ['#phone-panel', null, 'Phone'],
  ['#memory-inspector-panel', null, 'Memories'],
  ['#career-panel', null, 'Career'],
  ['#settings-panel', null, 'Settings'],
  ['#catalogue-panel', null, 'Catalogue'],
  ['#expand-menu', null, 'Expand lot'],
  ['#save-slot-panel', '.ss-modal', 'Save / Load'],
  ['#sim-creator', '.sc-modal', 'Create household'],
  ['#start-menu', '.sm-modal', 'Sims Clone'],
];
const DISCOVERY_SELECTOR = WINDOWS
  .flatMap(([root, surface]) => surface ? [root, surface] : [root])
  .join(',');

/** Adds desktop-window behavior to static and dynamically rendered panels. */
export class WindowManager {
  constructor(doc = document) {
    this._doc = doc;
    this._states = new Map();
    this._z = 160;
    this._scheduled = false;
    this._enhanceAll();
    this._observer = new MutationObserver(records => {
      const relevant = records.some(record => {
        // A live renderer may replace the whole panel body, taking our bar
        // with it. It may also create a modal/dynamic panel for the first time.
        const removedBar = [...record.removedNodes].some(node =>
          node.nodeType === 1 && (node.matches?.('.ui-window-bar') || node.querySelector?.('.ui-window-bar')));
        if (removedBar) return true;
        return [...record.addedNodes].some(node =>
          node.nodeType === 1 && (node.matches?.(DISCOVERY_SELECTOR) || node.querySelector?.(DISCOVERY_SELECTOR)));
      });
      if (relevant) this._scheduleEnhance();
    });
    this._observer.observe(doc.body, { childList: true, subtree: true });
    window.addEventListener('resize', () => this._keepAllInBounds());
  }

  destroy() { this._observer?.disconnect(); }

  _scheduleEnhance() {
    if (this._scheduled) return;
    this._scheduled = true;
    requestAnimationFrame(() => {
      this._scheduled = false;
      this._enhanceAll();
    });
  }

  _enhanceAll() {
    for (const [rootSelector, surfaceSelector, title] of WINDOWS) {
      const root = this._doc.querySelector(rootSelector);
      const surface = surfaceSelector ? root?.querySelector(surfaceSelector) : root;
      if (surface) this._enhance(surface, rootSelector, title);
    }
  }

  _enhance(surface, key, title) {
    surface.dataset.uiWindow = key;
    const state = this._states.get(key) ?? { minimized: false, left: null, top: null, inlineWidth: '' };
    this._states.set(key, state);

    let bar = surface.querySelector(':scope > .ui-window-bar');
    if (!bar) {
      bar = this._doc.createElement('div');
      bar.className = 'ui-window-bar';
      bar.dataset.uiWindowHandle = 'true';

      const label = this._doc.createElement('span');
      label.className = 'ui-window-title';
      label.textContent = title;

      const minimize = this._doc.createElement('button');
      minimize.type = 'button';
      minimize.className = 'ui-window-minimize';
      minimize.addEventListener('pointerdown', event => event.stopPropagation());
      minimize.addEventListener('click', event => {
        event.stopPropagation();
        this._toggleMinimize(surface, key);
      });
      bar.append(label, minimize);
      surface.prepend(bar);
      this._bindDrag(surface, bar, key);
    }

    surface.classList.toggle('ui-window-minimized', state.minimized);
    const minimize = bar.querySelector('.ui-window-minimize');
    if (minimize) {
      const glyph = state.minimized ? '□' : '−';
      const hint = state.minimized ? 'Restore window' : 'Minimize window';
      // MutationObserver watches panel renderers. Writing identical text still
      // replaces the text node and would schedule enhancement forever.
      if (minimize.textContent !== glyph) minimize.textContent = glyph;
      if (minimize.title !== hint) minimize.title = hint;
      if (minimize.getAttribute('aria-label') !== hint) minimize.setAttribute('aria-label', hint);
    }
    if (state.minimized) surface.style.width = '240px';
    if (state.left != null && state.top != null) this._position(surface, state.left, state.top);
  }

  _toggleMinimize(surface, key) {
    const state = this._states.get(key);
    if (!state) return;
    state.minimized = !state.minimized;
    if (state.minimized) {
      state.inlineWidth = surface.style.width;
      surface.style.width = '240px';
    } else {
      surface.style.width = state.inlineWidth;
    }
    surface.classList.toggle('ui-window-minimized', state.minimized);
    const button = surface.querySelector(':scope > .ui-window-bar .ui-window-minimize');
    if (button) {
      button.textContent = state.minimized ? '□' : '−';
      button.title = state.minimized ? 'Restore window' : 'Minimize window';
      button.setAttribute('aria-label', button.title);
    }
    this._bringToFront(surface);
    this._clamp(surface, key);
  }

  _bindDrag(surface, bar, key) {
    const drag = { active: false, dx: 0, dy: 0 };
    bar.addEventListener('pointerdown', event => {
      if (event.button !== 0 || event.target.closest('button, input, select, a')) return;
      event.preventDefault();
      const rect = surface.getBoundingClientRect();
      drag.active = true;
      drag.dx = event.clientX - rect.left;
      drag.dy = event.clientY - rect.top;
      bar.setPointerCapture?.(event.pointerId);
      surface.classList.add('ui-window-dragging');
      this._position(surface, rect.left, rect.top);
      this._bringToFront(surface);
    });
    bar.addEventListener('pointermove', event => {
      if (!drag.active) return;
      const rect = surface.getBoundingClientRect();
      const left = Math.max(0, Math.min(window.innerWidth - rect.width, event.clientX - drag.dx));
      const top = Math.max(0, Math.min(window.innerHeight - rect.height, event.clientY - drag.dy));
      this._position(surface, left, top);
      Object.assign(this._states.get(key), { left, top });
    });
    const end = event => {
      if (!drag.active) return;
      drag.active = false;
      bar.releasePointerCapture?.(event.pointerId);
      surface.classList.remove('ui-window-dragging');
      this._clamp(surface, key);
    };
    bar.addEventListener('pointerup', end);
    bar.addEventListener('pointercancel', end);
    surface.addEventListener('pointerdown', () => this._bringToFront(surface));
  }

  _position(surface, left, top) {
    Object.assign(surface.style, {
      position: 'fixed', left: `${Math.round(left)}px`, top: `${Math.round(top)}px`,
      right: 'auto', bottom: 'auto', transform: 'none', margin: '0',
    });
  }

  _bringToFront(surface) {
    this._z = this._z >= 189 ? 160 : this._z + 1;
    surface.style.zIndex = String(this._z);
  }

  _clamp(surface, key) {
    const rect = surface.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const left = Math.max(0, Math.min(window.innerWidth - Math.min(rect.width, window.innerWidth), rect.left));
    const top = Math.max(0, Math.min(window.innerHeight - Math.min(rect.height, window.innerHeight), rect.top));
    this._position(surface, left, top);
    Object.assign(this._states.get(key), { left, top });
  }

  _keepAllInBounds() {
    for (const [key, state] of this._states) {
      if (state.left == null) continue;
      const surface = this._doc.querySelector(`[data-ui-window="${key}"]`);
      if (surface) this._clamp(surface, key);
    }
  }
}
