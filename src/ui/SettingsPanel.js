/**
 * SettingsPanel — the version badge, and what opens behind it: picture quality
 * and the numbers that explain how the game is running on this device.
 *
 * The badge is the proof of a deploy: `version.json` served beside the game
 * carries the same two values (see vite.config.js).
 */
import { savedQuality, saveQuality, TIERS } from '../world/Quality.js';

/* global __APP_VERSION__, __BUILD_ID__ */
const VERSION = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'dev';
const BUILD = typeof __BUILD_ID__ === 'string' ? __BUILD_ID__ : 'local';

const SOURCE = { measured: 'chosen from a speed test', player: 'your choice', address: 'from the address' };

export function mountVersionBadge() {
  const badge = document.getElementById('version-badge');
  if (badge) badge.textContent = `v${VERSION} · ${BUILD}`;
  return badge;
}

export class SettingsPanel {
  constructor(game) {
    this._game = game;
    this._el = document.getElementById('settings-panel');
    this._button = document.getElementById('btn-settings');
    if (!this._el || !this._button) return;
    this._button.addEventListener('click', () => this.toggle());
    this._render();
  }

  toggle() {
    const open = this._el.style.display !== 'block';
    this._el.style.display = open ? 'block' : 'none';
    this._button.classList.toggle('active', open);
    clearInterval(this._timer);
    if (open) { this._refresh(); this._timer = setInterval(() => this._refresh(), 1000); }
  }

  _render() {
    const saved = savedQuality();
    const options = [['auto', 'Automatic'], ...Object.entries(TIERS).map(([id, t]) => [id, t.label])]
      .map(([id, label]) => `<option value="${id}" ${id === saved ? 'selected' : ''}>${label}</option>`).join('');
    this._el.innerHTML = `
      <h3>Settings</h3>
      <label for="set-quality">Picture quality</label>
      <select id="set-quality">${options}</select>
      <p id="set-note"></p>
      <dl id="set-diagnostics"></dl>`;
    this._el.querySelector('#set-quality').addEventListener('change', (e) => {
      saveQuality(e.target.value);
      this._el.querySelector('#set-note').textContent = 'Saved. It applies the next time the game loads.';
    });
  }

  /** Rows of the diagnostics list; also what the tests read. */
  diagnostics() {
    const { quality, _renderer: r, _frameGovernor: gov } = this._game;
    const ms = gov?.averageMs ?? 0;
    return [
      ['Quality in use', `${quality.label} (${SOURCE[quality.source] ?? quality.source})`],
      ['Speed test', quality.estimateMs ? `${quality.estimateMs.toFixed(1)} ms per frame estimated` : 'not run'],
      ['Frame time', ms ? `${ms.toFixed(1)} ms (${Math.round(1000 / ms)} fps)` : 'measuring…'],
      ['Pixel ratio', `${gov?.ratio ?? 1} of ${window.devicePixelRatio || 1}`],
      ['Draw calls', String(r.info.render.calls)],
      ['Triangles', r.info.render.triangles.toLocaleString('en-US')],
      ['Version', `${VERSION} · ${BUILD}`],
    ];
  }

  _refresh() {
    this._el.querySelector('#set-diagnostics').innerHTML = this.diagnostics()
      .map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('');
  }
}
