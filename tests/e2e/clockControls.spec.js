import { test, expect } from '@playwright/test';
import { bootNewGame } from './helpers.js';

// Real-browser behavioral check (not cosmetic): Game._update(dt) early-returns
// when clock.paused (src/core/Game.js:399), and each speed button's displayed
// multiplier is data-driven from cfg.time.speeds rather than literally
// 1x/3x/5x (src/core/Game.js:574-592) — both are only observable by actually
// running the render/update loop in a real browser tick, not headless.
test.describe('pause and speed controls (real render loop)', () => {
  test('pause actually halts simulation time; resume restarts it', async ({ page }) => {
    await bootNewGame(page);

    const tickAfter = async ms => {
      const before = await page.evaluate(() => window._game.tick);
      await page.waitForTimeout(ms);
      const after = await page.evaluate(() => window._game.tick);
      return after - before;
    };

    // Sanity: unpaused, tick advances.
    expect(await tickAfter(1000)).toBeGreaterThan(0);

    await page.locator('#btn-pause').click();
    await expect(page.locator('#btn-pause')).toHaveText(/Resume/);
    expect(await page.evaluate(() => window._game.clock.paused)).toBe(true);
    expect(await tickAfter(1000)).toBe(0);

    await page.locator('#btn-pause').click();
    await expect(page.locator('#btn-pause')).toHaveText(/Pause/);
    expect(await page.evaluate(() => window._game.clock.paused)).toBe(false);
    expect(await tickAfter(1000)).toBeGreaterThan(0);
  });

  test('each speed button sets clock.speed to its configured multiplier and updates the label', async ({ page }) => {
    await bootNewGame(page);

    for (const id of ['btn-1x', 'btn-3x', 'btn-5x']) {
      await page.locator(`#${id}`).click();
      const mult = await page.locator(`#${id}`).textContent(); // e.g. "60×"
      const expected = mult.replace('×', '').trim();

      await expect(page.locator(`#${id}`)).toHaveClass(/active/);
      await expect(page.locator('#speed-label')).toHaveText(`Speed: ${expected}×`);
      expect(await page.evaluate(() => String(window._game.clock.speed))).toBe(expected);
    }
  });
});
