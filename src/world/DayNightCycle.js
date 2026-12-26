import * as THREE from 'three';
import { bus } from '../core/EventBus.js';
import cfg from '../config/gameConfig.js';

// Real seconds per in-game day at 1× speed. Default 86400 ⇒ 1× is literal
// real-time (a game-day takes 24 real hours); faster presets (cfg.time.speeds)
// make it playable. Read live from cfg so the God/Admin page can retune it
// mid-game. (Was a hardcoded 1440 = a day in 24 real minutes.)
const dayDuration = () => cfg.time?.dayDurationSec ?? 1440;

/**
 * DayNightCycle — the clock, and the **one** light model of the game.
 *
 * Two lights answer two different questions, and nothing else does:
 *   key   where light comes from — the sun by day, the moon by night. One
 *         directional light, the only shadow caster. It changes from one to the
 *         other while its intensity is zero, so the switch is never seen.
 *   sky   what the rest of the world bounces back — a hemisphere light.
 * The environment map (materials.buildEnvironment) only gives glossy surfaces
 * something to mirror; its strength is in the same table. Lamps are separate
 * objects in the world: see InteriorLighting and LightField.
 *
 * Weather does not add a light, it reshapes these two (`setWeather`).
 *
 * Intensities are in three.js physical units, where a white surface facing a
 * directional light of π is displayed white.
 */
const K = (t, sky, key, keyI, up, upI, down, env) => ({
  t, keyI, upI, env,
  sky: new THREE.Color(sky), key: new THREE.Color(key), up: new THREE.Color(up), down: new THREE.Color(down),
});
const KEYFRAMES = [
  //  time   sky       key light  I     sky bounce  I    ground   reflections
  K(0.000, 0x141c38, 0xb6c6f0, 1.05, 0x66739e, 1.25, 0x2c2c3a, 0.10), // midnight
  K(0.215, 0x1f2850, 0xb6c6f0, 0.80, 0x707ba4, 1.25, 0x302f3c, 0.12),
  K(0.245, 0x554c78, 0xff9a62, 0.00, 0x9088ac, 1.30, 0x463c40, 0.18), // moon → sun
  K(0.290, 0xf5bd92, 0xffb27c, 2.10, 0xddc4c4, 1.55, 0x78614f, 0.35), // sunrise
  K(0.360, 0xb9d9ee, 0xffe2ba, 3.10, 0xc8daf2, 1.50, 0x7d6a52, 0.50), // morning
  K(0.500, 0x9fd0f0, 0xfff3e0, 3.55, 0xd0e2f8, 1.60, 0x86745c, 0.55), // noon
  K(0.660, 0xa9cfe6, 0xffe4bc, 3.20, 0xccdaee, 1.50, 0x80694f, 0.50),
  K(0.735, 0xf5b083, 0xffb070, 2.70, 0xdcbfc2, 1.55, 0x7d5f4e, 0.40), // sunset
  K(0.785, 0x6a5788, 0xff8a58, 0.00, 0x958cb2, 1.35, 0x463c42, 0.20), // sun → moon
  K(0.830, 0x232c5a, 0xb6c6f0, 0.80, 0x727ea8, 1.25, 0x302f3c, 0.12),
  K(1.000, 0x141c38, 0xb6c6f0, 1.05, 0x66739e, 1.25, 0x2c2c3a, 0.10),
];
const SUNRISE = 0.245, SUNSET = 0.785;

/** What each weather does to the model: direct light, bounce, greyness, fog distance. */
const WEATHER = {
  sunny:  { key: 1.00, sky: 1.00, grey: 0.00, fog: 1.0,  tint: 0xffffff },
  cloudy: { key: 0.42, sky: 1.10, grey: 0.55, fog: 0.95, tint: 0xc4ccd6 },
  rainy:  { key: 0.24, sky: 0.92, grey: 0.75, fog: 0.80, tint: 0x8b99a8 },
  stormy: { key: 0.10, sky: 0.68, grey: 0.85, fog: 0.72, tint: 0x59606c },
  foggy:  { key: 0.32, sky: 1.05, grey: 0.80, fog: 0.52, tint: 0xd0d5da },
};

/** Direction toward the key light at a time of day. Exported for the tests. */
export function keyDirection(time, out = new THREE.Vector3()) {
  if (time > SUNRISE && time < SUNSET) {
    // East to west, always a little from the street side: that is the side the
    // game is seen from, so the walls the player looks at are the lit ones.
    const a = Math.PI * (time - SUNRISE) / (SUNSET - SUNRISE);
    return out.set(Math.cos(a), 0.34 + Math.sin(a) * 0.95, -0.5).normalize();
  }
  return out.set(-0.55, 0.9, -0.42).normalize();
}

export class DayNightCycle {
  constructor(scene) {
    this._scene = scene;
    this.time = 0.35; // start at morning
    this.totalDays = 0;
    this._weather = { ...WEATHER.sunny, tint: new THREE.Color(0xffffff) };

    this._sun = new THREE.DirectionalLight(0xffffff, 3);
    this._sun.castShadow = true;
    this._sun.shadow.camera.near = 1;
    this._sun.shadow.camera.far = 90;
    this._sun.shadow.bias = -0.0005;
    this._sun.shadow.normalBias = 0.025;
    this._sky = new THREE.HemisphereLight(0xffffff, 0x444444, 1.4);
    scene.add(this._sun, this._sun.target, this._sky);

    this.keyDir = new THREE.Vector3(0, 1, 0);
    this._state = { sky: new THREE.Color(), key: new THREE.Color(), up: new THREE.Color(), down: new THREE.Color() };
    this.setLot(16, 16);
  }

  /**
   * Fits the shadow camera to the lot. The old ±30 box spent three quarters of
   * its texels on the neighbours' lawn.
   */
  setLot(w, h, margin = 3.2) {
    this._centre = new THREE.Vector3((w - 1) / 2, 0, (h - 1) / 2);
    const r = Math.hypot(w, h) / 2 + margin;
    const cam = this._sun.shadow.camera;
    cam.left = -r; cam.right = r; cam.top = r; cam.bottom = -r;
    cam.updateProjectionMatrix();
    this._sun.target.position.copy(this._centre);
    this._apply();
  }

  /** @param {{shadowSize:number}} quality */
  setQuality(quality) {
    this._sun.shadow.mapSize.set(quality.shadowSize, quality.shadowSize);
    this._sun.shadow.radius = 2.2;
  }

  /** Weather bends the same two lights instead of adding a third. */
  setWeather(state, intensity = 1) {
    const to = WEATHER[state] ?? WEATHER.sunny;
    const k = Math.min(1, Math.max(0, intensity));
    const mix = (a, b) => a + (b - a) * k;
    this._weather.key = mix(1, to.key);
    this._weather.sky = mix(1, to.sky);
    this._weather.grey = mix(0, to.grey);
    this._weather.fog = mix(1, to.fog);
    this._weather.tint.set(to.tint);
    this._apply();
  }

  _sample(t) {
    let i = 0;
    while (i < KEYFRAMES.length - 2 && t >= KEYFRAMES[i + 1].t) i++;
    const a = KEYFRAMES[i], b = KEYFRAMES[i + 1];
    const k = (t - a.t) / (b.t - a.t);
    for (const c of ['sky', 'key', 'up', 'down']) this._state[c].lerpColors(a[c], b[c], k);
    this._state.keyI = a.keyI + (b.keyI - a.keyI) * k;
    this._state.upI = a.upI + (b.upI - a.upI) * k;
    this._state.env = a.env + (b.env - a.env) * k;
    return this._state;
  }

  _apply() {
    const s = this._sample(this.time), w = this._weather;
    // Overcast skies lose colour but keep their brightness for the hour.
    const overcast = (c) => {
      const l = (c.r + c.g + c.b) / 3;
      c.r += (w.tint.r * l * 1.05 - c.r) * w.grey;
      c.g += (w.tint.g * l * 1.05 - c.g) * w.grey;
      c.b += (w.tint.b * l * 1.05 - c.b) * w.grey;
    };
    if (w.grey > 0) { overcast(s.sky); overcast(s.up); }

    this._scene.background = s.sky;
    if (this._scene.fog) {
      this._scene.fog.color = s.sky;
      this._scene.fog.near = 62 * w.fog;
      this._scene.fog.far = 125 * w.fog;
    }
    keyDirection(this.time, this.keyDir);
    this._sun.position.copy(this._centre).addScaledVector(this.keyDir, 42);
    this._sun.color.copy(s.key);
    this._sun.intensity = s.keyI * w.key;
    this._sky.color.copy(s.up);
    this._sky.groundColor.copy(s.down);
    this._sky.intensity = s.upI * w.sky;
    this._scene.environmentIntensity = s.env * w.sky;

    // 0 in daylight, ramping to 1 around sunrise and sunset. Drives every lamp,
    // window and headlight in the game.
    this.nightFactor = this.time < 0.30 ? Math.min(1, (0.30 - this.time) * 14)
      : this.time > 0.725 ? Math.min(1, (this.time - 0.725) * 14)
      : 0;
  }

  /** Direct sunlight right now, 0…1: what window patches and shadows go by. */
  get sunlight() {
    const day = this.time > SUNRISE && this.time < SUNSET;
    return day ? Math.min(1, this._sun.intensity / 3.6) : 0;
  }

  update(dt) {
    const prevTime = this.time;
    this.time = (this.time + dt / dayDuration()) % 1;
    if (this.time < prevTime) this.totalDays += 1;
    this._apply();
    bus.emit('daynight:update', { time: this.time, hour: Math.floor(this.time * 24) });
  }

  /** 0–23 */
  get hour() { return Math.floor(this.time * 24); }
}
