import { test, expect } from '@playwright/test';
import { bootNewGame } from './helpers.js';

// SqlJsAdapter probes an optional companion persistence server on
// 127.0.0.1:1421 (only present under `scripts/launch.mjs`, not plain
// `npm run dev`) and falls back to OPFS/localStorage cleanly — but Chrome
// itself logs the refused connection as a console error regardless of the
// app handling it (the message text doesn't carry the URL, only the network
// error code). No other network call happens during boot, so this specific
// code is unambiguously the benign probe, not a real failure.
const EXPECTED_CONSOLE_NOISE = [/ERR_CONNECTION_REFUSED/];

test.describe('game boot (real browser, real Vite dev server)', () => {
  test('creates a household through SimCreator and reaches a running game with no console/page errors', async ({ page }) => {
    const consoleErrors = [];
    const pageErrors = [];
    page.on('console', msg => {
      if (msg.type() !== 'error') return;
      const text = msg.text();
      if (EXPECTED_CONSOLE_NOISE.some(re => re.test(text))) return;
      consoleErrors.push(text);
    });
    page.on('pageerror', err => pageErrors.push(String(err)));

    await bootNewGame(page);

    // The renderer is up and the toolbar is wired (Game._bindToolbar runs at
    // the end of _init()) — clicking a speed button should visibly react.
    await expect(page.locator('#toolbar')).toBeVisible();
    await page.locator('#btn-3x').click();
    await expect(page.locator('#btn-3x')).toHaveClass(/active/);

    expect(pageErrors, `uncaught page errors during boot:\n${pageErrors.join('\n')}`).toEqual([]);
    expect(consoleErrors, `console.error during boot:\n${consoleErrors.join('\n')}`).toEqual([]);
  });
});
