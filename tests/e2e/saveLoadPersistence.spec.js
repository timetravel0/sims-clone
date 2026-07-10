import { test, expect } from '@playwright/test';
import { bootNewGame } from './helpers.js';

// Real-browser-only coverage: headless Node tests (tests/*.test.js,
// HeadlessRuntime) never touch actual browser storage (OPFS/localStorage) or
// the page-reload-based load flow SaveLoad.js uses (sessionStorage handshake
// + location.reload()). This is the only place that round trip is exercised
// end to end.
test.describe('save/load persistence (real browser storage + reload)', () => {
  test('a saved household survives a page reload and loads back correctly', async ({ page }) => {
    const householdName = `E2E Persist ${Date.now()}`;
    await bootNewGame(page, { householdName });

    await page.locator('#btn-save').click();
    await page.locator('#save-slot-panel .ss-card').first().waitFor({ state: 'visible', timeout: 10000 });
    // Save to the first available slot card (its .ss-save button never needs
    // confirmation — only Load/Delete do).
    await page.locator('#save-slot-panel .ss-save').first().click();
    // SaveLoad.save() is async; give the panel a moment to re-render post-save.
    await page.waitForTimeout(1000);
    await page.locator('#ss-close').click();

    await page.reload();

    // A non-empty save slot now exists -> Game._boot() shows the Start Menu
    // instead of the SimCreator (src/core/Game.js:123-125).
    await page.locator('#sm-new').waitFor({ state: 'visible', timeout: 10000 });

    page.once('dialog', dialog => dialog.accept());
    await page.locator('.sm-load').first().click();

    // SaveLoad.load() does sessionStorage handshake + location.reload().
    await page.waitForLoadState('load', { timeout: 15000 });
    await page.waitForFunction(() => window._game?._initialized === true, null, { timeout: 15000 });

    const restoredName = await page.evaluate(() => window._game.householdName);
    expect(restoredName).toBe(householdName);
  });
});
