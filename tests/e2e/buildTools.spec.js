import { test, expect } from '@playwright/test';
import { bootNewGame, collectErrors, clearCanvasOverlays } from './helpers.js';

/**
 * Finds a pair of horizontally adjacent walkable, furniture-free tiles whose
 * projected screen pixels actually hit the canvas — floating HUD panels (build
 * catalogue, needs panel, ...) cover parts of the lot and would swallow the
 * click (document.elementFromPoint is the same hit-test the browser uses to
 * dispatch mouse events). Returns the pair plus its ready-to-click pixels.
 */
async function findClickableAdjacentPair(page) {
  return page.evaluate(() => {
    const g = window._game;
    const canvas = g._renderer.domElement;
    const rect = canvas.getBoundingClientRect();
    const proj = (tx, tz) => {
      const v = new window._THREE.Vector3(tx, 0, tz).project(g._camera.camera);
      return {
        px: rect.left + ((v.x + 1) / 2) * rect.width,
        py: rect.top + ((1 - v.y) / 2) * rect.height,
      };
    };
    const occupied = new Set(g.world.furniture.map(f => `${f.gx},${f.gz}`));
    for (let z = 2; z < 14; z++) {
      for (let x = 2; x < 13; x++) {
        if (!g.world.tilemap.isWalkable(x, z) || !g.world.tilemap.isWalkable(x + 1, z)) continue;
        if (occupied.has(`${x},${z}`) || occupied.has(`${x + 1},${z}`)) continue;
        if (g.wallManager.hasWall(x, z, x + 1, z) || g.wallManager.hasDoor(x, z, x + 1, z)) continue;
        const a = proj(x, z), b = proj(x + 1, z);
        if (document.elementFromPoint(a.px, a.py) !== canvas) continue;
        if (document.elementFromPoint(b.px, b.py) !== canvas) continue;
        return { x1: x, z1: z, x2: x + 1, z2: z, a, b };
      }
    }
    return null;
  });
}

// Wall/door placement is a two-click flow (anchor tile, then adjacent tile —
// src/world/BuildModeWalls.js handleClick), the eraser is single-click; all
// three debit/refund budgetSystem. The game is paused throughout so salary
// events at 60x speed can't mutate funds mid-assertion.
test.describe('build tools: walls, doors, eraser (real canvas raycasts)', () => {
  test.setTimeout(90000);

  test('wall place/erase and door place move funds and wall state correctly', async ({ page }) => {
    const { pageErrors } = collectErrors(page);
    await bootNewGame(page);
    await clearCanvasOverlays(page);
    await page.locator('#btn-pause').click(); // freeze economy + sims

    await page.locator('#btn-build').click();
    await page.locator('#build-panel').waitFor({ state: 'visible' });

    const pair = await findClickableAdjacentPair(page);
    expect(pair, 'no unobstructed free adjacent tile pair found on the lot').not.toBeNull();
    const { a, b } = pair;

    // ── Wall: two clicks, ◉250 ──
    await page.locator('.bt-tool[data-tool="wall"]').click();
    const funds0 = await page.evaluate(() => window._game.budgetSystem.funds);
    await page.mouse.click(a.px, a.py);
    await page.mouse.click(b.px, b.py);

    const hasWall = await page.evaluate(p => window._game.wallManager.hasWall(p.x1, p.z1, p.x2, p.z2), pair);
    expect(hasWall, 'wall was not placed between the two clicked tiles').toBe(true);
    const funds1 = await page.evaluate(() => window._game.budgetSystem.funds);
    expect(funds0 - funds1, 'wall cost was not debited').toBe(250);

    // ── Eraser: single click near the wall removes it and refunds ──
    await page.locator('.bt-tool[data-tool="eraser"]').click();
    await page.mouse.click(a.px, a.py);
    const wallGone = await page.evaluate(p => !window._game.wallManager.hasWall(p.x1, p.z1, p.x2, p.z2), pair);
    expect(wallGone, 'eraser did not remove the wall').toBe(true);
    const funds2 = await page.evaluate(() => window._game.budgetSystem.funds);
    expect(funds2, 'erasing the wall refunded nothing').toBeGreaterThan(funds1);

    // ── Door: two clicks, ◉500 ──
    await page.locator('.bt-tool[data-tool="door"]').click();
    await page.mouse.click(a.px, a.py);
    await page.mouse.click(b.px, b.py);
    const hasDoor = await page.evaluate(p => window._game.wallManager.hasDoor(p.x1, p.z1, p.x2, p.z2), pair);
    expect(hasDoor, 'door was not placed between the two clicked tiles').toBe(true);
    const funds3 = await page.evaluate(() => window._game.budgetSystem.funds);
    expect(funds2 - funds3, 'door cost was not debited').toBe(500);

    expect(pageErrors, pageErrors.join('\n')).toEqual([]);
  });

  test('rooms overlay toggles and expand-lot menu opens and cancels', async ({ page }) => {
    const { pageErrors } = collectErrors(page);
    await bootNewGame(page);
    await clearCanvasOverlays(page);
    await page.locator('#btn-build').click();
    await page.locator('#build-panel').waitFor({ state: 'visible' });

    await page.locator('#bt-rooms').click();
    await expect(page.locator('#bt-rooms')).toHaveClass(/active/);
    await page.locator('#bt-rooms').click();
    await expect(page.locator('#bt-rooms')).not.toHaveClass(/active/);

    await page.locator('#btn-expand-lot').click();
    await page.locator('#expand-menu').waitFor({ state: 'visible' });
    await page.locator('#expand-cancel').click();
    await expect(page.locator('#expand-menu')).toBeHidden();

    expect(pageErrors, pageErrors.join('\n')).toEqual([]);
  });
});
