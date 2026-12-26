/**
 * Shared helpers for Playwright E2E specs.
 *
 * A fresh Playwright BrowserContext has no OPFS/localStorage data, so
 * Game._boot() always lands on the SimCreator directly (no save slots ->
 * no Start Menu). See src/core/Game.js:_boot().
 */

/** Drives the SimCreator to completion with default values and waits for the live game to boot.
 * `sims` > 1 clicks "+ Add Sim" on the creator's sims step to grow the household. */
export async function bootNewGame(page, { householdName = 'E2E Household', sims = 1, everyoneHome = false } = {}) {
  await page.goto('/');

  // Fresh context -> straight to the creator. Guard against the Start Menu
  // appearing anyway (e.g. a reused profile) by clicking "New Game" first.
  const newGameBtn = page.locator('#sm-new');
  if (await newGameBtn.isVisible({ timeout: 2000 }).catch(() => false)) {
    await newGameBtn.click();
  }

  await page.locator('#sc-household').waitFor({ state: 'visible', timeout: 10000 });
  await page.locator('#sc-household').fill(householdName);

  // Click through every SimCreator step (household -> sims -> [relations] ->
  // confirm) without assuming how many steps exist for the requested roster.
  for (let i = 0; i < 8; i++) {
    const addSim = page.locator('#sc-addsim');
    while (await addSim.isVisible().catch(() => false)
        && await page.locator('.sc-simtab').count() < sims) {
      await addSim.click();
    }
    const startBtn = page.locator('#sc-start');
    if (await startBtn.isVisible().catch(() => false)) break;
    const nextBtn = page.locator('#sc-next');
    if (!(await nextBtn.isVisible().catch(() => false))) break;
    await nextBtn.click();
  }

  // Pin the sim-time calibration for the test run. cfg is a LIVE singleton
  // (the God/Admin page retunes it the same way), and config/gameConfig.json
  // is user-tunable — e.g. a short dayDurationSec makes game-days pass in
  // seconds, needs decay ~7x faster, and sims churn on/off the lot so hard
  // that portraits/panels rebuild mid-click. Tests assert behavior, not the
  // user's current tuning, so they always run against the standard day.
  // Before the start click: at the shipped tuning a founder can leave for work
  // in the moments between the start and a pin applied afterwards.
  await page.evaluate(async () => {
    const { default: cfg } = await import('/src/config/gameConfig.js');
    cfg.time = { ...(cfg.time ?? {}), dayDurationSec: 86400 };
  });

  // A founder can be handed a job whose shift is already running at the start
  // hour, or go on a random outing. Specs that need company opt out of both.
  if (everyoneHome) await page.evaluate(async () => {
    const { CareerSystem } = await import('/src/systems/CareerSystem.js');
    const { OffLotSimulationSystem } = await import('/src/systems/OffLotSimulationSystem.js');
    CareerSystem.prototype._isInShift = () => false;
    OffLotSimulationSystem.prototype._canStartOuting = () => false;
  });

  await page.locator('#sc-start').click();

  // Game._init() sets _initialized synchronously as its first action.
  await page.waitForFunction(() => window._game?._initialized === true, null, { timeout: 15000 });
  await page.locator('#canvas-container canvas').waitFor({ state: 'attached', timeout: 10000 });
}

/** Sets simulation speed to the fastest configured preset (last of the btn-1x/3x/5x triplet). */
export async function setMaxSpeed(page) {
  await page.locator('#btn-5x').click();
}

/**
 * Hides the floating overlay panels (story feed, life-events log) that sit
 * over the canvas. Canvas-interaction tests project world tiles to viewport
 * pixels — a DOM panel over that pixel would swallow the click before it
 * reaches the canvas.
 */
export async function clearCanvasOverlays(page) {
  const story = page.locator('#story-panel');
  if (await story.isVisible().catch(() => false)) {
    await page.locator('#btn-story-close').click();
  }
  await page.evaluate(() => {
    const ml = document.getElementById('memory-log');
    if (ml) ml.style.display = 'none';
  });
}

/** Regex for the exact bug class found via manual play this session: raw internal
 * ids (`p_<uuid>` / `sim_<n>`) leaking into player-facing text instead of a name. */
export const RAW_ID_PATTERN = /\b(p_[0-9a-f-]{8,}|sim_\d+)\b/i;

/** True if `text` contains the literal string "undefined" as a displayed value. */
export function hasUndefinedText(text) {
  return /\bundefined\b/i.test(text);
}

/**
 * Attaches page-error and console-error collectors to `page`.
 * Call BEFORE any navigation. Returns the two (live) arrays.
 *
 * `ignore` — regexes for expected noise (e.g. the benign 1421 persistence
 * probe, which Chrome logs as a network console error the app can't suppress).
 */
export function collectErrors(page, { ignore = [/ERR_CONNECTION_REFUSED/] } = {}) {
  const pageErrors = [];
  const consoleErrors = [];
  page.on('pageerror', err => pageErrors.push(String(err)));
  page.on('console', msg => {
    if (msg.type() !== 'error') return;
    const text = msg.text();
    if (ignore.some(re => re.test(text))) return;
    consoleErrors.push(text);
  });
  return { pageErrors, consoleErrors };
}

/**
 * Sweeps every *visible* element's text on the page (popup pages included if
 * you call it on them) for the systematic bug classes: literal "undefined",
 * literal "NaN", and raw internal ids shown where a name belongs.
 * Returns an array of human-readable violation strings (empty = clean).
 *
 * Runs in-page in one evaluate() so it's cheap enough to call in a loop.
 */
export async function sweepVisibleText(page, { label = '' } = {}) {
  return page.evaluate(({ rawIdSrc, label: lbl }) => {
    const rawId = new RegExp(rawIdSrc, 'i');
    const bad = [];
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode;
      const text = node.textContent;
      if (!text || !text.trim()) continue;
      const el = node.parentElement;
      if (!el) continue;
      // Skip invisible containers — hidden panels legitimately hold stale
      // text. checkVisibility() is native and far cheaper than a
      // getComputedStyle() per node on a large story-log DOM.
      if (!el.checkVisibility({ checkVisibilityCSS: true })) continue;
      const where = `${lbl}<${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''}${el.className && typeof el.className === 'string' ? '.' + el.className.split(' ')[0] : ''}>`;
      if (/\bundefined\b/i.test(text)) bad.push(`${where} shows "undefined": ${text.trim().slice(0, 120)}`);
      if (/\bNaN\b/.test(text)) bad.push(`${where} shows "NaN": ${text.trim().slice(0, 120)}`);
      // Values that leaked out of the simulation instead of being formatted.
      if (/\d\.\d{3,}/.test(text)) bad.push(`${where} shows an unrounded number: ${text.trim().slice(0, 120)}`);
      if (/\b[A-Za-z]+\(-?\d+,\s*-?\d+\)|\b(UseObject|WaitForResource|HouseholdTask|Social)\(|->/.test(text)) bad.push(`${where} shows a raw action: ${text.trim().slice(0, 120)}`);
      // Words and signs that belong to another game's brand.
      if (/\bSims?\b|§|simoleon/i.test(text)) bad.push(`${where} shows another game's name or sign: ${text.trim().slice(0, 120)}`);
      if (/\$\s?\d/.test(text)) bad.push(`${where} shows dollars instead of ◉: ${text.trim().slice(0, 120)}`);
      if (/\b\d{1,2}\.\d+:\d{2}\b/.test(text)) bad.push(`${where} shows a fractional hour: ${text.trim().slice(0, 120)}`);
      if (rawId.test(text)) bad.push(`${where} shows raw id: ${text.trim().slice(0, 120)}`);
    }
    return bad;
  }, { rawIdSrc: RAW_ID_PATTERN.source, label });
}
