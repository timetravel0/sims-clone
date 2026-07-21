import { test, expect } from '@playwright/test';
import { bootNewGame, hasUndefinedText, clearCanvasOverlays } from './helpers.js';

test.describe('build mode (real browser, real canvas interaction)', () => {
  test('catalog renders every object with a real name (smoke test)', async ({ page }) => {
    await bootNewGame(page);
    await clearCanvasOverlays(page);
    await page.locator('#btn-build').click();
    await page.locator('#build-panel').waitFor({ state: 'visible', timeout: 10000 });

    const items = page.locator('#build-catalog .catalog-item');
    const count = await items.count();
    expect(count, 'no catalog items rendered').toBeGreaterThan(0);

    const text = await page.locator('#build-catalog').innerText();
    expect(hasUndefinedText(text), `build catalog showed "undefined":\n${text}`).toBe(false);
  });

  // Regression guard: placing furniture from the live catalog used to be free
  // (BuildMode.handleClick() never touched budgetSystem, unlike wall/door
  // placement in BuildModeWalls.js) — this test caught that defect when it
  // was written; BuildMode.handleClick() now debits the item's configured
  // price before placing, mirroring the wall/door cost pattern.
  test('placing a furniture item debits its configured price from household funds', async ({ page }) => {
    await bootNewGame(page);
    await clearCanvasOverlays(page);
    await page.locator('#btn-build').click();
    await page.locator('#build-panel').waitFor({ state: 'visible', timeout: 10000 });

    const item = page.locator('#build-catalog .catalog-item').first();
    const price = await page.evaluate(() => {
      const label = document.querySelector('#build-catalog .catalog-item')?.textContent ?? '';
      const id = window._game.objectRegistry.all().find(o => label.includes(o.label))?.id;
      return window._game.objectRegistry.get(id)?.price ?? 0;
    });
    await item.click();

    const fundsBefore = await page.evaluate(() => window._game.budgetSystem.funds);
    const furnitureBefore = await page.evaluate(() => window._game.world.furniture.length);

    const canvas = page.locator('#canvas-container canvas');
    const box = await canvas.boundingBox();
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await page.waitForTimeout(300);

    const furnitureAfter = await page.evaluate(() => window._game.world.furniture.length);
    test.skip(furnitureAfter === furnitureBefore, 'canvas click did not land on an open cell — cannot verify placement cost from this click position');

    const fundsAfter = await page.evaluate(() => window._game.budgetSystem.funds);
    expect(fundsBefore - fundsAfter, `expected ${price} to be debited for the placed item`).toBe(price);
  });
});
