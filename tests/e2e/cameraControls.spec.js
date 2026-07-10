import { test, expect } from '@playwright/test';
import { bootNewGame } from './helpers.js';

test('camera rotates from visible controls and pointer dragging', async ({ page }) => {
  await bootNewGame(page);
  await page.locator('#btn-pause').click();

  const angle = () => page.evaluate(() => window._game.camera._angle);
  const initial = await angle();
  await page.locator('#btn-camera-right').click();
  expect(await angle()).toBeGreaterThan(initial);

  const canvas = page.locator('#canvas-container canvas');
  const box = await canvas.boundingBox();
  expect(box).not.toBeNull();
  const beforeDrag = await angle();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down({ button: 'middle' });
  await page.mouse.move(box.x + box.width / 2 + 80, box.y + box.height / 2, { steps: 5 });
  await page.mouse.up({ button: 'middle' });
  expect(await angle()).toBeGreaterThan(beforeDrag);
});
