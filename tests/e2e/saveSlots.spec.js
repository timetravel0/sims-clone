import { test, expect } from '@playwright/test';
import { bootNewGame, collectErrors, hasUndefinedText } from './helpers.js';

// Save-slot lifecycle beyond the basic save+load already covered by
// saveLoadPersistence.spec.js: slot metadata integrity (SaveSlotPanel renders
// `${s.householdName}` / `${s.simCount}` with NO fallback — a slot record
// missing either would literally display "undefined"), overwrite, and delete
// (which goes through a native confirm()).
test.describe('save slot panel: metadata, overwrite, delete', () => {
  test.setTimeout(90000);

  test('slot metadata renders clean, overwrite works, delete empties the slot', async ({ page }) => {
    const { pageErrors } = collectErrors(page);
    const householdName = 'E2E Slots';
    await bootNewGame(page, { householdName });

    // ── Save to the first manual slot ──
    await page.locator('#btn-save').click();
    await page.locator('#save-slot-panel .ss-card').first().waitFor({ state: 'visible' });
    const card = page.locator('#save-slot-panel .ss-card:not([data-slot="0"])').first();
    await card.locator('.ss-save').click();
    await expect(card.locator('.ss-save')).toContainText('Overwrite', { timeout: 10000 });

    // ── Metadata integrity: householdName + sim count, no undefined/NaN ──
    const info = await card.locator('.ss-info').innerText();
    expect(hasUndefinedText(info), `slot info shows "undefined": ${info}`).toBe(false);
    expect(/\bNaN\b/.test(info), `slot info shows "NaN": ${info}`).toBe(false);
    expect(info).toContain(householdName);
    expect(info).toMatch(/\d+ Resident/);

    // ── Overwrite: same button again (no confirm dialog for saves) ──
    await card.locator('.ss-save').click();
    await expect(card.locator('.ss-save')).toContainText('Overwrite');

    // ── Delete: native confirm() must be accepted ──
    page.once('dialog', dialog => dialog.accept());
    await card.locator('.ss-delete').click();
    // An emptied slot loses its Load/Delete buttons and reverts to plain Save.
    await expect(card.locator('.ss-load')).toHaveCount(0, { timeout: 10000 });
    await expect(card.locator('.ss-save')).not.toContainText('Overwrite');

    expect(pageErrors, pageErrors.join('\n')).toEqual([]);
  });
});
