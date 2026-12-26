import { NEED_KEYS } from '../entities/SimNeeds.js';

const COLORS = {
  hunger:'#ef9a9a', energy:'#fff59d', bladder:'#80deea',
  hygiene:'#a5d6a7', social:'#ce93d8', fun:'#ffcc80',
  comfort:'#f48fb1', room:'#90caf9', autonomy:'#f0c890',
  status:'#b39ddb',
};

export class NeedsPanel {
  constructor(simName) {
    document.getElementById('sim-name').textContent = simName;
    const container = document.getElementById('needs-bars');
    this._bars = {};
    for (const key of NEED_KEYS) {
      const row = document.createElement('div');
      row.className = 'need-row';
      row.innerHTML = `
        <span class="need-label">${key}</span>
        <div class="need-bar-bg"><div class="need-bar-fill" id="bar-${key}" style="width:80%;background:${COLORS[key]}"></div></div>`;
      container.appendChild(row);
      this._bars[key] = document.getElementById(`bar-${key}`);
    }
  }
  setSimName(name) { document.getElementById('sim-name').textContent = name; }
  setUnavailable(message = 'No resident available') {
    this.setSimName(message);
    const identity = document.getElementById('sim-identity');
    if (identity) identity.textContent = '💼 At work';
    this.setTraits('Select a resident when they return home.');
  }
  setIdentity(gender, stage) {
    const el = document.getElementById('sim-identity');
    if (!el) return;
    const text = String(gender ?? '').toLowerCase();
    const symbol = text.includes('female') || text.includes('♀') ? '♀'
      : text.includes('male') || text.includes('♂') ? '♂' : '⚧';
    const labels = { youngAdult: 'Young Adult', baby: 'Baby', child: 'Child', teen: 'Teen', adult: 'Adult', elder: 'Elder' };
    el.textContent = `${symbol} ${labels[stage] ?? stage ?? 'Young Adult'}`;
  }
  setTraits(text) {
    const el = document.getElementById('sim-traits');
    if (el) el.textContent = text || '';
  }
  update(values) {
    for (const key of NEED_KEYS) {
      const bar = this._bars[key]; if (!bar) continue;
      const pct = Math.max(0, Math.min(100, values[key]));
      bar.style.width = `${pct}%`;
      bar.style.background = pct < 25 ? '#ef5350' : pct < 50 ? '#ffa726' : COLORS[key];
    }
  }
}
