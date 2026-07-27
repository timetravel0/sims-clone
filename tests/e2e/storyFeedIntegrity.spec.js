import { test, expect } from '@playwright/test';
import { bootNewGame, setMaxSpeed, RAW_ID_PATTERN, hasUndefinedText } from './helpers.js';

// Regression coverage for the exact bug class found by manually playing this
// session: the Story feed and other player-facing panels showed literal
// "undefined" text and raw internal ids (p_<uuid> / sim_<n>) instead of a
// resolved Sim name. Headless invariant tests (tests/SimulationBehaviorInvariants.test.js)
// check this against the event stream directly; this spec checks the actual
// rendered DOM in a real browser, which is the only way to catch a bug in the
// *rendering* layer (nameOf/story-entry filtering) rather than the simulation.
test.describe('story feed & UI text integrity (real browser, real playthrough)', () => {
  // The observation window below is 10 fixed 2s samples, so this spec needs
  // 20s of wall clock *after* a full SimCreator boot — which costs 25-40s when
  // Vite is serving ~130 unbundled modules on a loaded machine. That leaves no
  // headroom inside the default 60s, and the spec timed out mid-sampling with
  // every assertion still unevaluated. 90s matches contextMenu/panelsSmoke/
  // buildTools, which already opt into the longer budget for the same reason.
  test.setTimeout(90000);

  test('never renders "undefined" or a raw internal id as a player-facing name', async ({ page }) => {
    const pageErrors = [];
    page.on('pageerror', err => pageErrors.push(String(err)));

    await bootNewGame(page);
    // The Story panel is visible by default (no `.hidden` class in the
    // initial markup) — #btn-story *toggles* it, so don't click it here.
    await expect(page.locator('#story-panel')).not.toHaveClass(/hidden/);
    await setMaxSpeed(page);

    const badSightings = [];
    const SAMPLES = 10;
    const INTERVAL_MS = 2000;
    for (let i = 0; i < SAMPLES; i++) {
      await page.waitForTimeout(INTERVAL_MS);
      const bodyText = await page.locator('body').innerText();
      if (hasUndefinedText(bodyText)) badSightings.push(`sample ${i}: contains "undefined"`);
      const idMatch = bodyText.match(RAW_ID_PATTERN);
      if (idMatch) badSightings.push(`sample ${i}: raw id "${idMatch[0]}" shown instead of a name`);
    }

    // Sanity check the mechanism was actually exercised — a suite that never
    // produced any story entries would trivially "pass" without proving anything.
    const storyEntryCount = await page.locator('#story-log .log-entry').count();
    expect(storyEntryCount, 'no story entries appeared during the observation window').toBeGreaterThan(0);

    expect(badSightings, badSightings.join('\n')).toEqual([]);
    expect(pageErrors, `uncaught page errors during play:\n${pageErrors.join('\n')}`).toEqual([]);
  });
});
