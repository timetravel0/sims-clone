import { test, expect } from '@playwright/test';
import { bootNewGame, hasUndefinedText } from './helpers.js';

// Regression guard for a historically-documented crash: the Lab's
// Relationship tab renders SocialDynamicsSystem.explainRelation() output via
// dimBars(ex.dims) — an earlier project plan noted explainRelation() used to
// return a plain string while the dashboard expected an object with `.dims`,
// crashing the tab. Verified in code today that explainRelation() already
// returns { ..., dims } (src/systems/SocialDynamicsSystem.js) and the render
// path is wrapped in try/catch (src/ui/dashboard-page.js:258), but only a
// real browser click through the actual tab proves the UI doesn't regress.
test.describe('Lab: Relationship tab (real browser, dashboard.html popup)', () => {
  test('renders a relationship pair with no render error, undefined, or NaN', async ({ page, context }) => {
    await bootNewGame(page);

    // Measured on this machine: the dashboard popup takes 4.1-7.3s to be reported
    // as a new page (once over 8s), because opening it competes with the main
    // page's render loop. The old 4000ms was under the floor of that range, so
    // the spec failed before its assertions ever ran — and the wait was the only
    // thing at fault: every check below is unchanged.
    const popupPromise = context.waitForEvent('page', { timeout: 20000 }).catch(() => null);
    await page.locator('#btn-lab').click();
    const popup = await popupPromise;
    expect(popup, 'Lab popup did not open (dashboard.html)').not.toBeNull();

    await popup.waitForLoadState('domcontentloaded');
    await popup.locator('.tab[data-tab="rel"]').click();
    await popup.locator('table.mtx').waitFor({ state: 'visible', timeout: 10000 });

    // dashboard-page.js re-renders on a setInterval poll, which keeps
    // replacing this cell mid-click and defeats Playwright's actionability
    // ("stable") check — dispatch the click via JS instead, which fires
    // synchronously against whatever element exists at that instant.
    await popup.evaluate(() => {
      document.querySelector('table.mtx .cell[data-from]:not(.diag)')?.click();
    });
    await popup.waitForTimeout(300);

    const content = popup.locator('#content');
    await expect(content.locator('.empty', { hasText: 'Render error' })).toHaveCount(0);

    const text = await content.innerText();
    expect(hasUndefinedText(text), `Relationship tab showed "undefined":\n${text}`).toBe(false);
    expect(/\bNaN\b/.test(text), `Relationship tab showed "NaN":\n${text}`).toBe(false);

    await popup.close();
  });
});
