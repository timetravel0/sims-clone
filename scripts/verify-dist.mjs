#!/usr/bin/env node
/**
 * Plays the production build the way a visitor gets it, and reports what left
 * the page.
 *
 *   npm run build && npx wrangler dev --port 8788      # in another terminal
 *   node scripts/verify-dist.mjs [--base http://127.0.0.1:8788] [--shots <dir>]
 *
 * The local server is reached under a made-up host name, because on localhost
 * the game also looks for its development companion. Checks: no request to any
 * other origin, no console or CSP error, version badge equal to version.json,
 * and a household that survives save → reload → load. Exits 1 on any failure.
 */
import { chromium } from '@playwright/test';
import { mkdirSync } from 'node:fs';

const arg = (n, d) => { const i = process.argv.indexOf(`--${n}`); return i < 0 ? d : process.argv[i + 1]; };
const port = new URL(arg('base', 'http://127.0.0.1:8788')).port;
const shots = arg('shots', null);
const origin = `http://sims.test:${port}`;
if (shots) mkdirSync(shots, { recursive: true });

const browser = await chromium.launch({
  ...(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {}),
  args: ['--host-resolver-rules=MAP sims.test 127.0.0.1', `--unsafely-treat-insecure-origin-as-secure=${origin}`,
    '--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
const failures = [];
const check = (ok, text) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${text}`); if (!ok) failures.push(text); };

for (const [name, options] of [
  ['desktop', { viewport: { width: 1280, height: 800 } }],
  ['phone', { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 3 }],
]) {
  const context = await browser.newContext(options);
  const page = await context.newPage();
  const foreign = [], errors = [];
  let bytes = 0;
  page.on('request', r => { if (!r.url().startsWith(origin) && !/^(data|blob|about):/.test(r.url())) foreign.push(r.url()); });
  page.on('requestfinished', async r => { bytes += (await r.sizes().catch(() => null))?.responseBodySize ?? 0; });
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', e => errors.push(String(e)));

  const t0 = Date.now();
  await page.goto(origin);
  await page.locator('#sc-household').waitFor();
  console.log(`\n[${name}] cold load to first screen: ${Date.now() - t0} ms on this machine`);
  await page.locator('#sc-household').fill('Verify');
  for (let i = 0; i < 6 && !(await page.locator('#sc-start').isVisible()); i++) await page.locator('#sc-next').click();
  await page.locator('#sc-start').click();
  await page.waitForFunction(() => window._game?._initialized);
  await page.locator('#btn-1x').click();
  await page.waitForTimeout(2500);
  if (shots) await page.screenshot({ path: `${shots}/${name}.jpg`, type: 'jpeg', quality: 85 });

  const version = await (await page.request.get(`http://127.0.0.1:${port}/version.json`)).json();
  check((await page.locator('#version-badge').textContent()) === `v${version.version} · ${version.build}`, 'badge equals version.json');
  console.log('     storage:', (await page.evaluate(() => window._simsPersistenceInfo())).backend);

  // A visible change, so that loading can be told from starting over.
  await page.locator('#btn-pause').click();
  await page.evaluate(() => {
    const g = window._game;
    g.budgetSystem.credit(12345 - Math.round(g.budgetSystem.funds), 'verify');
    g.world.placeFurniture({ ...g.objectRegistry.get('chess'), gx: 12, gz: 8, rot: 2 });
    g.wallManager.placeWall(11, 12, 12, 12);
  });
  await page.locator('#btn-save').click();
  const slot = await page.locator('.ss-save').last().getAttribute('data-slot');   // not the auto-save
  await page.locator(`.ss-save[data-slot="${slot}"]`).click();
  await page.waitForTimeout(1500);
  await page.reload();
  await page.locator(`.sm-load[data-slot="${slot}"]`).click();
  await page.waitForFunction(() => window._game?._initialized);
  await page.waitForTimeout(1200);
  const state = await page.evaluate(() => {
    const g = window._game;
    return { name: g.householdName, funds: Math.round(g.budgetSystem.funds), wall: g.wallManager.hasWall(11, 12, 12, 12),
      chess: g.world.furniture.some(f => f.id === 'chess' && f.gx === 12 && f.gz === 8) };
  });
  check(state.name === 'Verify' && state.wall && state.chess && Math.abs(state.funds - 12345) < 400,
    `save → reload → load keeps the household ${JSON.stringify(state)}`);
  await page.locator('#btn-lab').click({ force: true });
  await page.waitForTimeout(800);
  check(context.pages().length === 1, 'the lab opens inside the page, not as a missing file');
  check(foreign.length === 0, `no request to any other origin ${foreign.slice(0, 3).join(' ')}`);
  check(errors.length === 0, `no console, page or CSP error ${errors.slice(0, 3).join(' | ')}`);
  console.log(`     transferred: ${(bytes / 1e6).toFixed(2)} MB over both loads`);
  await context.close();
}
await browser.close();
process.exit(failures.length ? 1 : 0);
