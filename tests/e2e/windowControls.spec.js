import { test, expect } from '@playwright/test';
import { bootNewGame } from './helpers.js';

test.describe('draggable and minimizable UI windows', () => {
  test.setTimeout(120000);

  test('static and dynamically rendered panels can minimize, restore, and drag', async ({ page }) => {
    await bootNewGame(page);
    await page.locator('#btn-pause').click();

    for (const id of ['btn-rel', 'btn-graph', 'btn-skills', 'btn-build']) {
      await page.locator(`#${id}`).click();
    }

    const panels = ['needs-panel', 'story-panel', 'rel-panel', 'graph-panel', 'skill-panel', 'build-panel'];
    for (const id of panels) {
      await expect(page.locator(`#${id} > .ui-window-bar`)).toBeVisible();
      await expect(page.locator(`#${id} > .ui-window-bar .ui-window-minimize`)).toBeVisible();
    }

    const needs = page.locator('#needs-panel');
    await needs.locator('.ui-window-minimize').click();
    await expect(needs).toHaveClass(/ui-window-minimized/);
    await expect(page.locator('#needs-bars')).toBeHidden();
    await needs.locator('.ui-window-minimize').click();
    await expect(needs).not.toHaveClass(/ui-window-minimized/);
    await expect(page.locator('#needs-bars')).toBeVisible();

    const story = page.locator('#story-panel');
    const before = await story.boundingBox();
    const handle = story.locator(':scope > .ui-window-bar');
    const box = await handle.boundingBox();
    await page.mouse.move(box.x + 40, box.y + 10);
    await page.mouse.down();
    await page.mouse.move(box.x + 150, box.y + 70, { steps: 5 });
    await page.mouse.up();
    const after = await story.boundingBox();
    expect(after.x).toBeGreaterThan(before.x + 50);
    expect(after.y).toBeGreaterThan(before.y + 20);
  });

  test('save modal window receives the same controls', async ({ page }) => {
    await bootNewGame(page);
    await page.locator('#btn-save').click();
    const modal = page.locator('#save-slot-panel .ss-modal');
    await expect(modal.locator(':scope > .ui-window-bar')).toBeVisible();
    await modal.locator('.ui-window-minimize').click();
    await expect(modal).toHaveClass(/ui-window-minimized/);
    await modal.locator('.ui-window-minimize').click();
    await expect(modal.locator('.ss-body')).toBeVisible();
  });
});
