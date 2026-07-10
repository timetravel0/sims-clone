import { test, expect } from '@playwright/test';
import { bootNewGame } from './helpers.js';

// Cross-window behavioral check: God/Admin actions can run inside a separate
// popup (ControlPage) or, if popups are blocked/not preloaded, the inline
// GodPanel fallback (#god-panel) — same pattern as LifePage/LifeCyclePanel.
// _loadControlPage() is only preloaded on hover/focus (src/core/Game.js:617),
// so a plain click (no prior hover, as in this test) hits the fallback path.
// Either way, the effect must reach the live game shared by the opener page —
// verified here via the main page's Story feed.
test.describe('God/Admin panel (real browser, cross-window action)', () => {
  test('a life-event macro shows up in the main page Story feed', async ({ page, context }) => {
    await bootNewGame(page);

    // GodPanel's fallback acts on game.selectedSim — make sure one is picked.
    await page.locator('#sim-selector button.sim-portrait').first().click();
    const simName = await page.locator('#sim-selector button.sim-portrait').first().getAttribute('title');

    const popupPromise = context.waitForEvent('page', { timeout: 4000 }).catch(() => null);
    await page.locator('#btn-god').click();
    const popup = await popupPromise;

    if (popup) {
      await popup.waitForLoadState('domcontentloaded');
      await popup.locator('#ctl-sim').waitFor({ state: 'visible', timeout: 10000 });
      await popup.locator('.ctl-life[data-ev="windfall"]').click();
      await popup.close();
    } else {
      await page.locator('#god-panel').waitFor({ state: 'visible', timeout: 10000 });
      await page.locator('#god-event').selectOption('windfall');
      await page.locator('#god-life').click();
    }

    // Exact expected text from GodMode.lifeEvent's 'windfall' template
    // (src/systems/GodMode.js: `${sim.name} received a windfall`) — matched
    // as one string so a short/generic sim name can't pass by coincidentally
    // matching an unrelated log entry that merely contains the same word.
    await expect(page.locator('#story-log .log-entry .log-text', { hasText: `${simName} received a windfall` }))
      .toBeVisible({ timeout: 10000 });
  });
});
