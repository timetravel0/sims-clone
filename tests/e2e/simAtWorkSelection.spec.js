import { test, expect } from '@playwright/test';
import { bootNewGame } from './helpers.js';

test('a Sim at work gets a work card and cannot be selected', async ({ page }) => {
  await bootNewGame(page, { sims: 2 });
  await page.locator('#btn-pause').click();

  const result = await page.evaluate(async () => {
    const game = window._game;
    const leaving = game.sims[0];
    game.selectSimByIndex(0);
    leaving._atWork = true;
    const { bus } = await import('/src/core/EventBus.js');
    bus.emit('career:atWork', { sim: leaving, simId: leaving.id, careerId: 'test' });
    return { leavingId: leaving.id, replacementId: game.selectedSim?.id };
  });

  const cards = page.locator('#sim-selector .sim-portrait');
  const workCard = cards.first();
  await expect(workCard).toBeDisabled();
  await expect(workCard).toHaveClass(/sim-portrait--work/);
  await expect(workCard).toContainText('💼');
  await expect(workCard).toContainText('WORK');
  expect(result.replacementId).not.toBe(result.leavingId);

  const rejected = await page.evaluate(() => {
    const before = window._game.selectedSim?.id;
    const accepted = window._game.selectSimByIndex(0);
    return { accepted, before, after: window._game.selectedSim?.id };
  });
  expect(rejected.accepted).toBe(false);
  expect(rejected.after).toBe(rejected.before);

  await page.evaluate(async () => {
    const sim = window._game.sims[0];
    sim._atWork = false;
    const { bus } = await import('/src/core/EventBus.js');
    bus.emit('career:shiftEnd', { sim, simId: sim.id });
  });
  await expect(cards.first()).toBeEnabled();
  await expect(cards.first()).not.toHaveClass(/sim-portrait--work/);
});
