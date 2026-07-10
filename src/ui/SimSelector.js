/**
 * Horizontal Sim portrait strip at top-left.
 * Click a portrait to select that Sim. Tooltips show live location/activity
 * (WP6 / M10) so the household roster answers "where is everyone?" at a glance.
 *
 * The strip rebuilds whenever the household roster changes (a child grows up,
 * a partner moves in, or someone dies) so every controllable Sim has an icon —
 * not just the founders present at construction (2026-06-24 report).
 */
import { locationSummary } from '../systems/LocationService.js';
import { bus } from '../core/EventBus.js';

export class SimSelector {
  constructor(sims) {
    this._sims = sims;
    this._buttons = [];
    this._frame = 0;
    this._el = document.getElementById('sim-selector');
    if (!this._el) return;
    this._rebuild();
    // Roster changes → refresh the icons.
    bus.on('sim:spawned',   () => this._rebuild());
    bus.on('sim:despawned', () => this._rebuild());
    bus.on('sim:died',      () => this._rebuild());
    bus.on('population:activated', () => this._rebuild());
    bus.on('lifecycle:stageChanged', () => this._rebuild());
    bus.on('career:atWork', () => this._rebuild());
    bus.on('career:shiftEnd', () => this._rebuild());
  }

  /** (Re)build one portrait per currently controllable household Sim. */
  _rebuild() {
    if (!this._el) return;
    const sims = (window._game?.sims ?? this._sims).filter(s => !s._isVisitor);
    this._el.innerHTML = '';
    this._buttons = [];
    this._roster = sims;
    sims.forEach((sim) => {
      const btn = document.createElement('button');
      btn.className = 'sim-portrait';
      btn.dataset.atWork = String(!!sim._atWork);
      btn.style.background = `#${sim.color.toString(16).padStart(6, '0')}33`;
      btn.style.borderColor = `#${sim.color.toString(16).padStart(6, '0')}`;
      const gender = String(sim.gender ?? '').toLowerCase();
      const symbol = gender.includes('female') || gender.includes('♀') ? '♀'
        : gender.includes('male') || gender.includes('♂') ? '♂' : '⚧';
      const stage = window._game?.ageSystem?.getStage?.(sim) ?? sim.lifeStage ?? 'youngAdult';
      const stageShort = { baby: 'BABY', child: 'CHILD', teen: 'TEEN', youngAdult: 'Y.ADULT', adult: 'ADULT', elder: 'ELDER' }[stage] ?? stage;
      const initials = sim.name.slice(0, 2).toUpperCase();
      const idLine = document.createElement('span');
      idLine.className = 'sim-portrait-id';
      const metaLine = document.createElement('span');
      metaLine.className = 'sim-portrait-meta';
      if (sim._atWork) {
        btn.classList.add('sim-portrait--work');
        btn.disabled = true;
        btn.setAttribute('aria-disabled', 'true');
        btn.setAttribute('aria-label', `${sim.name} is at work and cannot be selected`);
        idLine.textContent = '💼';
        metaLine.textContent = 'WORK';
      } else {
        idLine.textContent = initials;
        metaLine.textContent = `${symbol} ${stageShort}`;
      }
      btn.append(idLine, metaLine);
      btn.title = sim._atWork ? `${sim.name} — at work` : sim.name;
      btn.addEventListener('click', () => this._selectById(sim.id));
      this._el.appendChild(btn);
      this._buttons.push(btn);
    });
  }

  _selectById(id) {
    const sims = window._game?.sims ?? [];
    const idx = sims.findIndex(s => s.id === id);
    if (idx < 0 || sims[idx]._atWork) return false;
    if (idx >= 0) window._game?.selectSimByIndex?.(idx);
    return true;
  }

  /** Refresh tooltips with live location (throttled — titles only, no layout). */
  update() {
    if (!this._el) return;
    if (this._frame++ % 30 !== 0) return; // ~twice a second at 60fps
    const game = window._game;
    const ctx = { roomDetector: game?.roomDetector, world: game?.world };
    (this._roster ?? []).forEach((sim, i) => {
      const btn = this._buttons[i];
      if (!btn) return;
      // Career events rebuild immediately; this fallback also catches restored
      // or externally-mutated work state without leaving a selectable card.
      if (String(btn.dataset.atWork) !== String(!!sim._atWork)) {
        this._rebuild();
        return;
      }
      btn.title = sim._atWork ? `${sim.name} — at work` : `${sim.name} — ${locationSummary(sim, ctx)}`;
    });
  }
}
