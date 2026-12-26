#!/usr/bin/env node
/**
 * Fixed-camera visual + performance capture.
 *
 *   npm run dev                                   # in another terminal
 *   node scripts/visual-capture.mjs --out <dir> [--quick] [--query "?quality=low"]
 *
 * Boots the default household, parks the Sims on fixed tiles, freezes the
 * simulation and photographs the same cameras at the same times of day, so two
 * revisions can be compared pair by pair. Alongside each picture it records
 * draw calls, triangles and the median cost of a `_render()` call including the
 * GPU flush. On a machine without a GPU that number is SwiftShader's: good for
 * before/after on the same machine, never evidence about an iPhone.
 *
 * Output goes outside the repo on purpose — no binary assets are committed.
 */
import { chromium } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i < 0 ? fallback : (process.argv[i + 1] ?? true);
};
const OUT = resolve(arg('out', '/tmp/sims-capture'));
const BASE = arg('base', 'http://127.0.0.1:1420/');
const QUERY = arg('query', '');
const QUICK = process.argv.includes('--quick');
const only = arg('only', '');
const WIDTH = Number(arg('width', 1440)), HEIGHT = Number(arg('height', 900));

const TIMES = { early: 0.305, dusk: 0.775, morning: 0.35, noon: 0.5, sunset: 0.74, night: 0.95 };
const CAMERAS = {
  default: { x: 8, z: 8, zoom: 12, angle: -Math.PI / 4 },
  living:  { x: 11, z: 4.5, zoom: 4.6, angle: -Math.PI / 4 },
  kitchen: { x: 3, z: 3.5, zoom: 4.2, angle: Math.PI / 4 },
  shaft:   { x: 10.5, z: 3, zoom: 4.2, angle: (3 * Math.PI) / 4, times: ['early'] },
  dusk:    { x: 4, z: 9, zoom: 5, angle: -Math.PI / 4, times: ['dusk'] },
  mirror:  { x: 9, z: 13.6, zoom: 1.7, angle: -Math.PI / 4, times: ['noon', 'night'] },
  back:    { x: 8, z: 8, zoom: 10, angle: (3 * Math.PI) / 4 },
};
// Enough to cover every room; the first four are the default household.
const SIM_CELLS = [[2, 3], [12, 4], [5, 7], [3, 11], [9, 12], [6, 4]];

mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch({
  ...(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {}),
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
const page = await browser.newPage({ viewport: { width: WIDTH, height: HEIGHT } });
page.on('pageerror', e => console.error('PAGE ERROR', String(e)));
await page.goto(BASE + QUERY);
await page.locator('#sc-household').waitFor({ state: 'visible', timeout: 30000 });
await page.evaluate(async (cells) => {
  const { bus } = await import('/src/core/EventBus.js');
  document.getElementById('sim-creator').style.display = 'none';
  bus.emit('simcreator:done', { householdName: 'Capture', simDefs: [], relationships: [] });
  const g = window._game;
  g._loop.stop();
  g.clock.paused = true;
  g.sims.forEach((s, i) => {
    const [x, z] = cells[i % cells.length];
    s.setPosition(x, z);
  });
  for (const el of document.body.children) {
    if (el.id !== 'canvas-container' && el.tagName !== 'SCRIPT') el.style.visibility = 'hidden';
  }
}, SIM_CELLS);

const gpu = await page.evaluate(() => {
  const gl = window._game._renderer.getContext();
  return gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info')?.UNMASKED_RENDERER_WEBGL ?? gl.RENDERER);
});
console.log('renderer:', gpu);
const rows = [];
for (const [cam, c] of Object.entries(CAMERAS)) {
  if (only && !only.split(',').includes(cam)) continue;
  if (QUICK && cam === 'back') continue;
  for (const [time, t] of Object.entries(TIMES)) {
    if (c.times ? !c.times.includes(time) : time === 'early' || time === 'dusk') continue;
    if (QUICK && (time === 'morning' || time === 'sunset')) continue;
    const m = await page.evaluate(({ c, t }) => {
      const g = window._game, r = g._renderer, ic = g._camera;
      ic._angle = c.angle;
      ic._zoom = c.zoom;
      ic._target.set(c.x, 0, c.z);
      ic._applyAspect(window.innerWidth / window.innerHeight);
      ic._reposition();
      g.dayNight.time = t;
      g.dayNight._apply();
      g._exterior._cars.forEach((car, i) => { car.mesh.position.x = [-6, 4, 16, 1, 12][i]; });
      const gl = r.getContext(), px = new Uint8Array(4);
      const frame = () => {
        const t0 = performance.now();
        g._render();
        gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
        return performance.now() - t0;
      };
      r.shadowMap.needsUpdate = true;
      for (let i = 0; i < 10; i++) frame();
      const runs = Array.from({ length: 32 }, frame);
      // The counters of the last frame: whether a shadow refresh fell on it is
      // read separately so the two are never mixed up.
      const mean = runs.reduce((a, b) => a + b, 0) / runs.length;
      r.shadowMap.needsUpdate = false;
      const calls = r.info.render.calls, tris = r.info.render.triangles;
      runs.sort((a, b) => a - b);
      return { median: +runs[16].toFixed(1), mean: +mean.toFixed(1), calls, tris,
        programs: r.info.programs.length, quality: g.quality?.tier ?? null };
    }, { c, t });
    await page.evaluate(() => { window._game._render(); });
    const url = await page.evaluate(() => {
      window._game._render();
      return window._game._renderer.domElement.toDataURL('image/jpeg', 0.92);
    });
    writeFileSync(join(OUT, `${cam}-${time}.jpg`), Buffer.from(url.split(',')[1], 'base64'));
    rows.push({ cam, time, ...m });
    console.log(`${cam.padEnd(8)} ${time.padEnd(8)} median ${m.median} ms  mean ${m.mean} ms  calls ${m.calls}  tris ${m.tris}  programs ${m.programs}`);
  }
}
writeFileSync(join(OUT, 'metrics.json'), JSON.stringify({ gpu, viewport: [WIDTH, HEIGHT], rows }, null, 1));
await browser.close();
