import { bus } from '../core/EventBus.js';
import { actionText } from './text.js';

/**
 * ActionQueueHUD — what the selected resident is doing, in words, and what comes
 * next as small icons after it. Pure display; reads the brain's queue, never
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
    if (!items.length) { this._el.innerHTML = ''; return; }
    const esc = t => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
    const [now, ...next] = items.map(a => {
      const label = String(a.label ?? '');
      return { icon: iconFor(label), text: esc(actionText(label)) };
    });
    this._el.innerHTML = `<div class="aq-now"><i>${now.icon}</i><span>${now.text}</span></div>`
      + (next.length ? `<div class="aq-next">then ${next.map(n => `<i title="${n.text}">${n.icon}</i>`).join('')}</div>` : '');
  }

  dispose() { clearInterval(this._timer); }
}
