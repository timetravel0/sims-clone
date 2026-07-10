import { test, expect } from '@playwright/test';
import { bootNewGame, RAW_ID_PATTERN, hasUndefinedText } from './helpers.js';

// Regression coverage for the "Mara: 'undefined'" / raw-id-instead-of-name bug
// class found by manually playing this session, specifically in the Life
// page — the exact surface those bugs were reported on. `LifePage.open()`
// tries `window.open(...)`; if the popup is blocked it falls back to the
// inline `#lifecycle-panel` (src/core/Game.js:604-613). Playwright does not
// block popups by default, but we handle both outcomes so the test is
// resilient to the browser/environment actually blocking it.
test.describe('life panel integrity (real browser)', () => {
  test('never renders "undefined" or a raw internal id as a family member name', async ({ page, context }) => {
    const pageErrors = [];
    page.on('pageerror', err => pageErrors.push(String(err)));

    await bootNewGame(page);

    const popupPromise = context.waitForEvent('page', { timeout: 4000 }).catch(() => null);
    await page.locator('#btn-lifecycle').click();
    const popup = await popupPromise;

    let text;
    if (popup) {
      await popup.waitForLoadState('domcontentloaded');
      await popup.locator('#life-root').waitFor({ state: 'attached', timeout: 10000 });
      // The Life page re-renders on a timer; give it a moment to populate names.
      await popup.waitForTimeout(1500);
      text = await popup.locator('#life-root').innerText();
      await popup.close();
    } else {
      await page.locator('#lifecycle-panel').waitFor({ state: 'visible', timeout: 10000 });
      await page.waitForTimeout(1500);
      text = await page.locator('#lifecycle-panel').innerText();
    }

    expect(text.length, 'life panel rendered no content at all').toBeGreaterThan(0);
    expect(hasUndefinedText(text), `life panel text contained "undefined":\n${text}`).toBe(false);
    const idMatch = text.match(RAW_ID_PATTERN);
    expect(idMatch, `life panel showed a raw id instead of a name: "${idMatch?.[0]}"\n${text}`).toBeNull();
    expect(pageErrors, `uncaught page errors:\n${pageErrors.join('\n')}`).toEqual([]);
  });
});
