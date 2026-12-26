import { test, expect } from '@playwright/test';
import { bootNewGame, collectErrors, sweepVisibleText } from './helpers.js';

// iPhone-portrait geometry in Chromium. It proves layout and gesture logic, not
// Safari: speed, real fingers and iOS quirks stay for the device itself.
test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });

const view = (page) => page.evaluate(() => {
  const c = window._game._camera;
  return { x: c._target.x, z: c._target.z, zoom: c._zoom, angle: c._angle };
});

async function gesture(page, frames) {
  const cdp = await page.context().newCDPSession(page);
  const send = (type, touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
  await send('touchStart', frames[0]);
  for (const f of frames.slice(1)) await send('touchMove', f);
  await send('touchEnd', []);
}

test('one finger pans, two fingers pinch and twist, and neither sends a Sim walking', async ({ page }) => {
  await bootNewGame(page);
  await page.locator('#btn-pause').click();
  const queue = () => page.evaluate(() => window._game.selectedSim?.currentAction ?? null);
  const action = await queue();

  const a = await view(page);
  await gesture(page, Array.from({ length: 8 }, (_, i) => [{ x: 160 + i * 12, y: 330 + i * 8, id: 1 }]));
  const b = await view(page);
  expect(Math.hypot(b.x - a.x, b.z - a.z)).toBeGreaterThan(1);
  expect(b.zoom).toBeCloseTo(a.zoom, 5);

  await gesture(page, Array.from({ length: 8 }, (_, i) => [
    { x: 180 - i * 8, y: 330, id: 1 }, { x: 220 + i * 8, y: 330 + i * 6, id: 2 },
  ]));
  const c = await view(page);
  expect(c.zoom, 'spreading two fingers moves closer').toBeLessThan(b.zoom * 0.8);
  expect(Math.abs(c.angle - b.angle), 'twisting turns the view').toBeGreaterThan(0.05);
  expect(await queue()).toBe(action);
});

test('panels open inside the screen, leave the house visible, and the badge is readable', async ({ page }) => {
  const { pageErrors } = collectErrors(page);
  await bootNewGame(page, { sims: 3 });
  await page.locator('#btn-pause').click();

  await expect(page.locator('#version-badge')).toHaveText(/^v\d+\.\d+\.\d+ · \w+/);
  const box = await page.locator('#version-badge').boundingBox();
  expect(box.x + box.width).toBeLessThanOrEqual(390);

  // With nothing opened, the HUD leaves at least half of the screen to the house.
  const needs = await page.locator('#needs-panel').boundingBox();
  expect(needs.y).toBeGreaterThan(844 * 0.5);

  for (const [button, panel] of [['btn-story', 'story-panel'], ['btn-rel', 'rel-panel'], ['btn-skills', 'skill-panel'], ['btn-build', 'build-panel'], ['btn-settings', 'settings-panel']]) {
    await page.locator(`#${button}`).click();
    await expect(page.locator(`#${panel}`)).toBeVisible();
    const r = await page.locator(`#${panel}`).boundingBox();
    expect(r.x, panel).toBeGreaterThanOrEqual(0);
    expect(r.x + r.width, panel).toBeLessThanOrEqual(391);
    expect(r.y, panel).toBeGreaterThanOrEqual(0);
    expect(r.height, `${panel} must not cover the house`).toBeLessThan(844 * 0.55);
    expect(await sweepVisibleText(page, { label: `${panel} ` })).toEqual([]);
    await page.locator(`#${button}`).click();
  }
  expect(pageErrors).toEqual([]);
});

test('holding a finger on an object opens its actions', async ({ page }) => {
  await bootNewGame(page);
  await page.locator('#btn-pause').click();
  const at = await page.evaluate(() => {
    const g = window._game, f = g.world.furniture.find(o => o.id === 'desk');
    g._camera.focusOn(f.gx, f.gz);
    g._camera.camera.updateMatrixWorld();
    const p = f.mesh.position.clone(); p.y = 0.6; p.project(g._camera.camera);
    return { x: (p.x * 0.5 + 0.5) * innerWidth, y: (-p.y * 0.5 + 0.5) * innerHeight };
  });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: at.x, y: at.y, id: 1 }] });
  await page.waitForTimeout(900);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await expect(page.locator('#ctx-menu')).toBeVisible();
  await expect(page.locator('#ctx-menu')).toContainText('desk');
});
