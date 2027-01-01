import { test, expect } from '@playwright/test';

const estimate = (page, ms) => page.route('**/src/world/Quality.js*', async (route) => {
  const response = await route.fetch();
  const body = (await response.text()).replace('msPerMegapixel * megapixels * 1.6', String(ms));
  await route.fulfill({ response, body });
});

test('a tier that is too heavy is replaced before any menu is shown', async ({ page }) => {
  test.setTimeout(90000);
  await estimate(page, 10);               // the probe says Medium; this machine only sustains Low
  await page.addInitScript(() => {
    // Counts the page loads on which a menu was ever on screen.
    new MutationObserver(() => {
      if (document.querySelector('#sc-next') && !window.__seen) {
        window.__seen = true;
        sessionStorage.setItem('menus', String(+(sessionStorage.getItem('menus') ?? 0) + 1));
      }
    }).observe(document, { childList: true, subtree: true });
  });
  await page.goto('/');
  await expect(page.locator('#boot-splash')).toBeVisible();
  await page.locator('#sc-next').click({ timeout: 60000 });
  expect(await page.evaluate(() => [window._game.quality.tier, sessionStorage.getItem('menus')])).toEqual(['low', '1']);
  await expect(page.locator('#boot-splash')).toHaveCount(0);
});

test('without WebGL the player reads why, instead of a dark page', async ({ page }) => {
  await page.addInitScript(() => {
    const real = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (type, ...rest) { return /webgl/.test(type) ? null : real.call(this, type, ...rest); };
  });
  await page.goto('/');
  await expect(page.locator('#boot-step')).toContainText('WebGL');
  await expect(page.locator('#sc-next')).toHaveCount(0);
});

test('storage that never answers does not keep the game shut', async ({ page }) => {
  await page.addInitScript(() => { navigator.storage.getDirectory = () => new Promise(() => {}); });
  await page.goto('/');
  await expect(page.locator('#sc-next')).toBeVisible({ timeout: 30000 });
});
