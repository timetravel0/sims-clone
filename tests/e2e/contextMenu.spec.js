import { test, expect } from '@playwright/test';
import { bootNewGame, collectErrors, sweepVisibleText, clearCanvasOverlays } from './helpers.js';

// The right-click context menu is pure canvas raycasting (src/ui/ContextMenu.js)
// — no DOM trigger exists, so this is only testable by projecting a sim's
// world position through the game's own camera and right-clicking that pixel.
// The game is paused first so the target can't walk out from under the cursor
// between projection and click.
test.describe('canvas context menu (real raycast)', () => {
  test.setTimeout(90000);

  test('right-clicking another sim opens social actions; Escape closes', async ({ page }) => {
    const { pageErrors } = collectErrors(page);
    // Two sims: the actor (selected) and a second household member to
    // right-click — a single-sim household has no social target on the lot.
    await bootNewGame(page, { sims: 2, everyoneHome: true });
    await clearCanvasOverlays(page);
    await page.locator('#btn-pause').click();

    // Actor = selected sim (boot selects sims[0]); target = another sim.
    await page.locator('#sim-selector button.sim-portrait').first().click();
    const target = await page.evaluate(() => {
      const g = window._game;
      const other = g.sims.find(s => s.id !== g.selectedSim.id && s.mesh?.visible);
      if (!other) return null;
      // Aim at mid-body height so the ray hits the capsule, not the floor.
      const v = new window._THREE.Vector3(other.worldX, 0.5, other.worldZ).project(g._camera.camera);
      const rect = g._renderer.domElement.getBoundingClientRect();
      return {
        name: other.name,
        px: rect.left + ((v.x + 1) / 2) * rect.width,
        py: rect.top + ((1 - v.y) / 2) * rect.height,
      };
    });
    expect(target, 'no second visible sim on the lot to right-click').not.toBeNull();

    await page.mouse.click(target.px, target.py, { button: 'right' });
    await expect(page.locator('#ctx-menu')).toBeVisible({ timeout: 5000 });
    await expect(page.locator('#ctx-menu button', { hasText: `Chat with ${target.name}` })).toBeVisible();

    const violations = await sweepVisibleText(page, { label: 'ctx-menu ' });
    expect(violations, violations.join('\n')).toEqual([]);

    await page.keyboard.press('Escape');
    await expect(page.locator('#ctx-menu')).toBeHidden();
    expect(pageErrors, pageErrors.join('\n')).toEqual([]);
  });
});
