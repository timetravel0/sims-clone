export class ClockDisplay {
  constructor() {
    this._el = document.getElementById('clock');
  }
  /**
   * @param {number} hour whole game hour
   * @param {number} [time] fraction of the day, for the minutes
   */
  update(hour, time = hour / 24) {
    if (!this._el) return;
    // Ten-minute steps: at fast speeds single minutes are only flicker.
    const minutes = Math.floor((((time * 24) % 1) * 60 + 1e-6) / 10) * 10;
    const h = hour % 24;
    const suffix = h < 12 ? 'AM' : 'PM';
    const display = ((h % 12) || 12);
    this._el.textContent = `${display}:${String(minutes).padStart(2, '0')} ${suffix}`;
    // Color the clock label by time of day
    const isNight = h < 6 || h > 20;
    this._el.style.color = isNight ? '#8888cc' : '#ffd580';
  }
}
