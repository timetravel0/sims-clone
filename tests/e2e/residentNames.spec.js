import { test, expect } from '@playwright/test';

test('founders get different names, and a typed name is kept', async ({ page }) => {
  await page.goto('/');
  await page.locator('#sc-next').click();
  const name = page.locator('#sc-simname');
  const first = await name.inputValue();
  await page.locator('#sc-addsim').click();
  expect(await name.inputValue()).not.toBe(first);

  // Changing gender changes a suggestion…
  const before = await name.inputValue();
  await page.locator('[data-gender*="Female"]').click();
  expect(await name.inputValue()).not.toBe(before);
  // …but not a name the player typed.
  await name.fill('Zelda Q');
  await page.locator('[data-gender*="Other"]').click();
  await expect(name).toHaveValue('Zelda Q');
  // Cleared: a name still stands on the tab.
  await name.fill('');
  await expect(page.locator('.sc-simtab').nth(1)).not.toHaveText(/^(Resident|Zelda Q|)$/);

  const names = await page.locator('.sc-simtab').allTextContents();
  while (!(await page.locator('#sc-start').isVisible())) await page.locator('#sc-next').click();
  await page.locator('#sc-start').click();
  await page.waitForFunction(() => window._game?._initialized === true);
  expect(await page.evaluate(() => window._game.sims.slice(0, 2).map(s => s.name))).toEqual(names);
});
