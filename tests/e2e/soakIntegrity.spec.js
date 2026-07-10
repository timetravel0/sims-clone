import { test, expect } from '@playwright/test';
import { bootNewGame, setMaxSpeed, collectErrors, sweepVisibleText } from './helpers.js';

// The systematic bug detector: instead of asserting one feature, this spec
// plays the game for real (max speed, all inline panels open, cycling through
// sims) while continuously watching for the three failure signals that have
// preceded every UI bug found on this project so far:
//   1. uncaught page errors,
//   2. unexpected console.error output,
//   3. corrupted visible text anywhere in the DOM ("undefined", "NaN",
//      raw internal ids like p_<uuid>/sim_<n> where a name belongs).
// A regression in ANY panel that renders during the soak window fails here,
// including panels no dedicated spec exists for yet.
test.describe('soak: whole-page integrity under fast-forward play', () => {
  // Boot (~15s) + 10 samples x 3s of observed play + sweeps: needs more than
  // the 60s default.
  test.setTimeout(120000);

  test('no page errors, console errors, or corrupted visible text during a fast playthrough', async ({ page }) => {
    const { pageErrors, consoleErrors } = collectErrors(page);

    await bootNewGame(page);
    await setMaxSpeed(page);

    // Open every inline toolbar panel so their render paths are live and the
    // text sweep can see them. (Story panel is already visible by default;
    // popup-based pages — Life, God/Admin, Lab — have their own specs.)
    for (const id of ['btn-rel', 'btn-graph', 'btn-skills']) {
      await page.locator(`#${id}`).click();
    }

    const violations = [];
    const SAMPLES = 10;
    const INTERVAL_MS = 3000;
    const simCount = await page.locator('#sim-selector button.sim-portrait').count();

    for (let i = 0; i < SAMPLES; i++) {
      await page.waitForTimeout(INTERVAL_MS);
      // Cycle sim selection so per-sim panels (needs, skills, relations)
      // re-render for every household member during the soak.
      if (simCount > 0) {
        await page.locator('#sim-selector button.sim-portrait').nth(i % simCount).click();
      }
      const bad = await sweepVisibleText(page, { label: `t+${(i + 1) * INTERVAL_MS / 1000}s ` });
      violations.push(...bad);
    }

    // Prove the soak actually exercised the game — a paused/dead game would
    // trivially pass every integrity check.
    const tick = await page.evaluate(() => window._game.tick);
    expect(tick, 'game did not advance during the soak window').toBeGreaterThan(100);
    const storyEntries = await page.locator('#story-log .log-entry').count();
    expect(storyEntries, 'no story entries were produced during the soak').toBeGreaterThan(0);

    expect(violations, `corrupted visible text found:\n${violations.join('\n')}`).toEqual([]);
    expect(pageErrors, `uncaught page errors:\n${pageErrors.join('\n')}`).toEqual([]);
    expect(consoleErrors, `console.error output:\n${consoleErrors.join('\n')}`).toEqual([]);
  });
});
