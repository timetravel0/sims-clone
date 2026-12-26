import { bus } from '../core/EventBus.js';
import { actionText } from './text.js';

/**
 * ActionQueueHUD — The Sims-style action queue for the selected Sim: a row of
 * icon chips in the top-left showing the action being executed (large chip)
 * followed by the queued ones. Pure display; reads the brain's queue, never
 * mutates it. Anchored to the static `#action-queue` div in index.html.
 */

const ICONS = [
  [/depart/i, '🚪'], [/walkto/i, '🚶'], [/sleep/i, '😴'], [/cookmeal|cook/i, '🍳'],
  [/toilet/i, '🚽'], [/shower/i, '🚿'], [/piano/i, '🎹'], [/watch tv|tv\b/i, '📺'],
  [/treadmill/i, '🏃'], [/tinker|workbench/i, '🔧'], [/study|desk|book/i, '📖'],
  [/chiama|phone/i, '📱'], [/eat|dine/i, '🍽️'], [/relax|couch/i, '🛋️'],
  [/argue|insult|confront/i, '💢'], [/hug|flirt|comfort/i, '❤️'],
  [/chat|social\b|social\(|joke|compliment|gossip|greet/i, '💬'],
  [/idle/i, '🧍'], [/use/i, '✋'],
];
const iconFor = label => (ICONS.find(([re]) => re.test(label)) ?? [null, '⭐'])[1];

export class ActionQueueHUD {
  constructor() {
    this._el = document.getElementById('action-queue');
    if (!this._el) return;
    bus.on('sim:action', () => this._render());
    bus.on('sim:selected', () => this._render());
    // Low-frequency safety refresh: queue contents can change without a
    // sim:action event (e.g. override/clear).
    this._timer = setInterval(() => this._render(), 1000);
  }

  _render() {
    if (!this._el) return;
    const sim = window._game?.selectedSim;
    const q = sim?.brain?._queue;
    if (!sim || !q || !sim.mesh?.visible) { this._el.innerHTML = ''; return; }
    const items = [q._current, ...(q._queue ?? [])].filter(Boolean).slice(0, 6);
    this._el.innerHTML = items.map((a, i) => {
      const label = String(a.label ?? '');
      return `<div class="aq-chip${i === 0 ? ' aq-now' : ''}" title="${actionText(label).replace(/"/g, '&quot;')}">${iconFor(label)}</div>`;
    }).join('');
  }

  dispose() { clearInterval(this._timer); }
}
