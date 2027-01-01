/**
 * Quality — one place that decides how much picture this device gets.
 *
 * The tier is picked **once, at boot, from measured time**: a tiny offscreen
 * scene using the same material class as the game is rendered and flushed, and
 * the cost per megapixel is compared with the size of the real canvas. It has
 * to happen before the scene is built because the number of lights is compiled
 * into every shader (ADR-0010): the pool cannot grow or shrink later without a
 * visible hitch. The only thing that adapts afterwards is the pixel ratio,
 * which costs nothing to change (see `createFrameGovernor`).
 *
 * The probe is an estimate and a device can sit right on a threshold, so a tier
 * above Low is then checked against the finished scene, before the first screen
 * can be used (`tooSlow`, Game._startBackdrop). If it fails, the ceiling is stored
 * and the page starts again one tier lower.
 *
 * Order of authority: `?quality=` in the address → the player's saved choice →
 * the measurement.
 */
import * as THREE from 'three';

export const TIERS = {
  low: {
    // Multisampling is half of a software-rendered frame, so this tier has none
    // and draws a quarter more pixels each way instead (never below 1.25).
    label: 'Low', antialias: false, pixelRatio: 1.25, minPixelRatio: 1.25, shadowSize: 1024, shadowFilter: 'bilinear', lights: 0,
    detailMaps: false, environment: false, physicalGlass: false, ao: 'field',
    grass: 0, picketGap: 0.3, roofTiles: false, bloom: false, mirrorSize: 128, mirrorEvery: 6, shaftSheets: 3, dust: 0, simShadowEvery: 4, leafDetail: 1, anisotropy: 1, mattAsLambert: true,
  },
  medium: {
    label: 'Medium', antialias: true, pixelRatio: 1.75, shadowSize: 1536, shadowFilter: 'soft', lights: 1,
    detailMaps: true, environment: true, physicalGlass: false, ao: 'field',
    grass: 420, picketGap: 0.19, roofTiles: true, bloom: true, mirrorSize: 256, mirrorEvery: 2, shaftSheets: 5, dust: 60, simShadowEvery: 2, leafDetail: 1, anisotropy: 2, mattAsLambert: false,
  },
  high: {
    label: 'High', antialias: true, pixelRatio: 2, shadowSize: 2048, shadowFilter: 'soft', lights: 3,
    detailMaps: true, environment: true, physicalGlass: true, ao: 'field',
    grass: 1100, picketGap: 0.19, roofTiles: true, bloom: true, mirrorSize: 512, mirrorEvery: 1, shaftSheets: 7, dust: 110, simShadowEvery: 1, leafDetail: 2, anisotropy: 4, mattAsLambert: false,
  },
};

const STORAGE_KEY = 'mulis_quality';
const VALID = new Set(Object.keys(TIERS));

const CEILING_KEY = 'mulis_quality_ceiling';
const CEILING_DAYS = 7;
const ORDER = ['low', 'medium', 'high'];
/** A finished frame of the real scene may take this long (20 per second). */
const MAX_SCENE_MS = 50;

/** The best tier this device has been seen to sustain, or null. Forgotten after a week. */
export function qualityCeiling(now = Date.now()) {
  try {
    const { tier, at } = JSON.parse(globalThis.localStorage?.getItem(CEILING_KEY) ?? '{}');
    return VALID.has(tier) && now - at < CEILING_DAYS * 86400e3 ? tier : null;
  } catch { return null; }
}

/** Remembers that `tier` was too much. @returns {boolean} false if it cannot be stored */
export function lowerCeiling(tier, now = Date.now()) {
  const next = ORDER[ORDER.indexOf(tier) - 1];
  if (!next) return false;
  try { globalThis.localStorage?.setItem(CEILING_KEY, JSON.stringify({ tier: next, at: now })); } catch { return false; }
  return qualityCeiling(now) === next;
}

/** Best of a few complete frames: one hiccup while loading is not a slow device. */
export function tooSlow(renderer, draw, frames = 3) {
  const gl = renderer.getContext(), px = new Uint8Array(4);
  const finish = () => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);   // waits for the GPU
  draw(); finish();                                            // compiles shaders, not timed
  for (let i = 0; i < frames; i++) {
    const t0 = performance.now();
    draw(); finish();
    if (performance.now() - t0 <= MAX_SCENE_MS) return false;
  }
  return true;
}

/** Milliseconds per frame the estimate may reach before the next tier down. */
const HIGH_BUDGET_MS = 9;
const MEDIUM_BUDGET_MS = 24;

/** The player's saved choice: a tier name, or 'auto'. */
export function savedQuality() {
  try {
    const v = globalThis.localStorage?.getItem(STORAGE_KEY);
    return VALID.has(v) ? v : 'auto';
  } catch { return 'auto'; }
}

/** Stores the choice; it applies from the next boot (the light count is baked). */
export function saveQuality(value) {
  try {
    globalThis.localStorage?.removeItem(CEILING_KEY);       // a new choice, a new measurement
    if (VALID.has(value)) globalThis.localStorage?.setItem(STORAGE_KEY, value);
    else globalThis.localStorage?.removeItem(STORAGE_KEY);
  } catch { /* private mode: the choice simply does not stick */ }
}

/** Maps an estimated frame cost to a tier. Exported for the tests. */
export function tierForFrameMs(ms) {
  if (!Number.isFinite(ms)) return 'medium';
  if (ms <= HIGH_BUDGET_MS) return 'high';
  return ms <= MEDIUM_BUDGET_MS ? 'medium' : 'low';
}

/**
 * Renders a few lit standard-material layers and returns ms per megapixel shaded.
 * @param {THREE.WebGLRenderer} renderer
 */
export function probeRenderer(renderer) {
  const size = 512, layers = 4, rounds = 3;
  const target = new THREE.WebGLRenderTarget(size, size);
  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 10);
  const sun = new THREE.DirectionalLight(0xffffff, 2);
  sun.position.set(1, 1, 2);
  const lamp = new THREE.PointLight(0xffffff, 2, 10);
  lamp.position.set(0, 0, 2);
  scene.add(sun, lamp, new THREE.HemisphereLight(0xffffff, 0x444444, 1));
  const geo = new THREE.PlaneGeometry(2, 2);
  const mat = new THREE.MeshStandardMaterial({ color: 0x888888, transparent: true, opacity: 0.5, depthWrite: false });
  for (let i = 0; i < layers; i++) {
    const quad = new THREE.Mesh(geo, mat);
    quad.position.z = -2 - i;
    scene.add(quad);
  }
  const px = new Uint8Array(4);
  const draw = () => {
    renderer.setRenderTarget(target);
    renderer.render(scene, camera);
    renderer.readRenderTargetPixels(target, 0, 0, 1, 1, px);   // waits for the GPU
  };
  let best = Infinity;
  try {
    draw();                                                    // compile, not timed
    for (let i = 0; i < rounds; i++) {
      const t0 = performance.now();
      draw();
      best = Math.min(best, performance.now() - t0);
    }
  } finally {
    renderer.setRenderTarget(null);
    target.dispose(); geo.dispose(); mat.dispose();
  }
  return best / ((size * size * layers) / 1e6);
}

/** The probe runs in a context of its own: multisampling is fixed when a context is made. */
function probeDevice() {
  const renderer = new THREE.WebGLRenderer({ antialias: false, canvas: document.createElement('canvas') });
  try { return probeRenderer(renderer); } finally { renderer.dispose(); renderer.forceContextLoss(); }
}

/** Pixel ratio a tier renders at on a screen of the given density. */
export function pixelRatioFor(quality, dpr) {
  return Math.max(quality.minPixelRatio ?? 1, Math.min(dpr || 1, quality.pixelRatio));
}

/**
 * Picks the tier for this session. Call before creating the game's renderer.
 * @returns {{tier:string, source:string, msPerMegapixel:number|null, estimateMs:number|null}}
 */
export function chooseQuality({ width, height, dpr, search = '', handheld = false } = {}) {
  const asked = new URLSearchParams(search).get('quality');
  if (VALID.has(asked)) return { ...TIERS[asked], tier: asked, source: 'address', msPerMegapixel: null, estimateMs: null };
  const saved = savedQuality();
  if (saved !== 'auto') return { ...TIERS[saved], tier: saved, source: 'player', msPerMegapixel: null, estimateMs: null };

  let msPerMegapixel = NaN;
  try { msPerMegapixel = probeDevice(); } catch { /* keep medium */ }
  const ratio = Math.min(dpr || 1, TIERS.high.pixelRatio);
  const megapixels = (width * height * ratio * ratio) / 1e6;
  // ~1.6 shaded layers per pixel on the default view (lawn, floor, furniture).
  const estimateMs = msPerMegapixel * megapixels * 1.6;
  // High compiles real glass and three shadowless lamps into every shader: seconds of
  // black screen and a warm phone, for detail a small screen hides. Still selectable.
  const fits = tierForFrameMs(estimateMs), measured = handheld && fits === 'high' ? 'medium' : fits, ceiling = qualityCeiling();
  const tier = ceiling && ORDER.indexOf(ceiling) < ORDER.indexOf(measured) ? ceiling : measured;
  return { ...TIERS[tier], tier, source: 'measured', msPerMegapixel, estimateMs };
}

/**
 * Watches real frame intervals and lowers the pixel ratio when the device cannot
 * keep up (a phone that is hot, a window on a 4K screen). It only ever steps
 * down, in quarter steps and never below the tier's floor, so it cannot oscillate.
 */
export function createFrameGovernor({ ratio, onChange, floor = 1, slowMs = 40, windowFrames = 90 }) {
  let current = ratio, total = 0, n = 0;
  return {
    get ratio() { return current; },
    get averageMs() { return n ? total / n : 0; },
    /** @param {number} ms real time since the previous frame */
    sample(ms) {
      if (!(ms > 0) || ms > 500) return;       // tab was in the background
      total += ms; n += 1;
      if (n < windowFrames) return;
      const mean = total / n;
      total = 0; n = 0;
      if (mean > slowMs && current > floor) {
        current = Math.max(floor, current - 0.25);
        onChange(current);
      }
    },
  };
}
