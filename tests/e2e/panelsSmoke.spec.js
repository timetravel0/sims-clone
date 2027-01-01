import { test, expect } from '@playwright/test';
import { bootNewGame, collectErrors, sweepVisibleText } from './helpers.js';

// Integrity smoke over every live inline panel not covered by a dedicated
// spec: Relations (#rel-panel), Social Graph (#graph-panel), Skills
// (#skill-panel), the always-visible Needs panel, the M-key memory
// inspector, and the Party toolbar action. One boot, sequential checks —
// each panel is opened for real and its visible text swept for
// undefined/NaN/raw-id corruption.
// (PhonePanel is intentionally not covered: it only opens when a
// player-overridden sim uses the phone object — no reachable UI trigger.)
test.describe('inline panels smoke (real browser)', () => {
  test.setTimeout(90000);

  test('every inline panel opens and renders uncorrupted content', async ({ page }) => {
    const { pageErrors, consoleErrors } = collectErrors(page);
    await bootNewGame(page);

    // A selected sim is required by rel/skill panels; boot selects one, but
    // make it explicit so the precondition is visible in the test.
    await page.locator('#sim-selector button.sim-portrait').first().click();

    // ── Relations ──
    await page.locator('#btn-rel').click();
    await expect(page.locator('#rel-panel')).toBeVisible();
    await expect(page.locator('#rel-panel h3')).toContainText('Relations');

    // ── Social graph ──
    await page.locator('#btn-graph').click();
    await expect(page.locator('#graph-panel')).toBeVisible();
    await expect(page.locator('#graph-panel svg.graph-svg')).toBeAttached();

    // ── Skills ──
    await page.locator('#btn-skills').click();
    await expect(page.locator('#skill-panel')).toBeVisible();
    // Six skills, one row each (cooking/logic/charisma/fitness/creativity/handiness).
    await expect(page.locator('#skill-panel .skill-row')).toHaveCount(6);

    // ── Needs panel (always visible) — name tracks the selected sim ──
    const portraits = page.locator('#sim-selector button.sim-portrait');
    const n = await portraits.count();
    for (let i = 0; i < n; i++) {
      const name = await portraits.nth(i).getAttribute('title');
      await portraits.nth(i).click();
      await expect(page.locator('#sim-name')).toHaveText(name);
    }
    await expect(page.locator('#needs-bars .need-row')).toHaveCount(10);

    // ── Memory inspector (M key; anonymous container — assert via its header text) ──
    await page.keyboard.press('m');
    await expect(page.getByText(/🧠 Memorie/)).toBeVisible();
    await page.keyboard.press('m');

    // Sweep everything that is now visible in one pass.
    const violations = await sweepVisibleText(page, { label: 'panels ' });
    expect(violations, `corrupted panel text:\n${violations.join('\n')}`).toEqual([]);
    expect(pageErrors, `uncaught page errors:\n${pageErrors.join('\n')}`).toEqual([]);
    expect(consoleErrors, `console.error output:\n${consoleErrors.join('\n')}`).toEqual([]);
  });

  test('party button starts a party (active state) without errors', async ({ page }) => {
    const { pageErrors } = collectErrors(page);
    await bootNewGame(page, { everyoneHome: true });   // a resident at work cannot be selected
    await page.locator('#sim-selector button.sim-portrait').first().click();

    await page.locator('#btn-party').click();
    // partySystem.start() emits party:started which toggles .active on the button.
    await expect(page.locator('#btn-party')).toHaveClass(/active/, { timeout: 5000 });
    expect(pageErrors, pageErrors.join('\n')).toEqual([]);
  });
});
