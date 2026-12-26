import { test, expect } from '@playwright/test';
import { bootNewGame } from './helpers.js';

// Before 0.3.0 the database in the browser had another file name. A family saved
// then must still be on the start screen, and load.
test('a household saved under the old file name still opens', async ({ page }) => {
  test.setTimeout(90000);
  await bootNewGame(page, { householdName: 'Before The Rename' });
  await page.locator('#btn-save').click();
  await page.locator('.ss-save').last().click();
  await page.waitForTimeout(1500);
  await page.goto('/package.json');          // same origin, without the game holding the file
  await page.evaluate(async () => {
    const dir = await navigator.storage.getDirectory();
    const bytes = await (await (await dir.getFileHandle('mulis.sqlite')).getFile()).arrayBuffer();
    const old = await (await dir.getFileHandle('sims-clone.sqlite', { create: true })).createWritable();
    await old.write(bytes);
    await old.close();
    await dir.removeEntry('mulis.sqlite');
  });
  await page.goto('/');
  await page.locator('.sm-load', { hasText: 'Before The Rename' }).last().click();
  await page.waitForFunction(() => window._game?._initialized === true);
  expect(await page.evaluate(() => window._game.householdName)).toBe('Before The Rename');
});
