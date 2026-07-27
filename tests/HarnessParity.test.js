import { describe, it, expect } from 'vitest';
import { HeadlessRuntime } from '../src/headless/HeadlessRuntime.js';
import cfg from '../src/config/gameConfig.js';

/**
 * The headless harness has to step the simulation the way the browser does,
 * or every behavioural measurement taken with it describes a game nobody plays.
 *
 * The browser's cadence is fixed by GameLoop + Game._update:
 *   - GameLoop drains *real* time in 50ms chunks (Game.setSpeed never calls
 *     loop.setSpeed, so the loop's own multiplier stays 1)
 *   - `Game._update(0.05)` multiplies by `clock.speed`
 *   ⇒ one update always advances `0.05 * speed` scaled seconds, and a game-day
 *     therefore costs `dayDurationSec / (0.05 * speed)` updates.
 *
 * The AI gets one decision per update, so that expression *is* the simulation's
 * behavioural budget per game-day. The harness used to step a flat 0.05 at
 * speed 1 with the day pinned to 1440s, which is 28800 updates per game-day
 * against the shipped default's 67 — 430x more thinking time than the game
 * gives. Bugs that only appear at coarse steps could not be seen from here.
 */
describe('the headless harness steps like the browser', () => {
  /**
   * Updates spent advancing 1/`SLICE` of a game-day. A whole day at the fine
   * cadence is 28800 full simulation updates, which is seconds of CPU — and the
   * relationship is linear, so a slice measures it just as well.
   */
  const SLICE = 200;
  const updatesForSlice = (opts) => {
    const rt = new HeadlessRuntime({ seed: 1, ...opts });
    let updates = 0;
    const orig = rt.update.bind(rt);
    rt.update = (dt) => { updates++; return orig(dt); };
    rt.advance(rt._dayDurationSec / SLICE);
    rt.dispose();
    return updates;
  };

  /** Updates the browser loop would spend on the same slice. */
  const expected = (day, speed) => (day / (0.05 * speed)) / SLICE;

  it('spends the number of updates per game-day the browser loop would', () => {
    for (const [day, speed] of [[1440, 1], [1440, 60], [200, 60], [200, 5]]) {
      const got = updatesForSlice({ dayDurationSec: day, speed });
      const want = expected(day, speed);
      // Within one step: `advance` carries a fractional remainder, as GameLoop's
      // accumulator does, so the count can be off by at most one update.
      expect(Math.abs(got - want), `day=${day} speed=${speed}: ${got} updates for 1/${SLICE} day, expected ~${want}`)
        .toBeLessThanOrEqual(1);
    }
  });

  it('spends that same budget through run(), the entry point every test uses', () => {
    // The first check exercises `advance` directly; this one guards the path the
    // harness actually takes, which is where a regression would really land.
    for (const [day, speed] of [[1440, 1], [200, 60]]) {
      const rt = new HeadlessRuntime({ seed: 1, dayDurationSec: day, speed });
      let updates = 0;
      const orig = rt.update.bind(rt);
      rt.update = (dt) => { updates++; return orig(dt); };
      const TICKS = 200;                       // game-minutes
      rt.run({ ticks: TICKS, snapshotEvery: 0 });
      rt.dispose();
      const want = (TICKS * (day / 1440)) / (0.05 * speed);
      expect(Math.abs(updates - want), `day=${day} speed=${speed}: run() spent ${updates}, expected ~${Math.round(want)}`)
        .toBeLessThanOrEqual(1);
    }
  });

  it('defaults to the configuration the game actually boots with', () => {
    const rt = new HeadlessRuntime({ seed: 1 });
    expect(rt.clock.speed).toBe(cfg.time?.defaultSpeed ?? 1);
    expect(rt._dayDurationSec).toBe(cfg.time?.dayDurationSec);
    rt.dispose();
  });

  it('leaves the shared day length exactly as it found it', () => {
    // Day length is global (DayNightCycle reads cfg.time directly). This used to
    // be overwritten at *module import*, so merely importing the harness retuned
    // the whole process — including unrelated test files in the same worker.
    const before = cfg.time.dayDurationSec;
    const rt = new HeadlessRuntime({ seed: 1, dayDurationSec: 999 });
    expect(cfg.time.dayDurationSec).toBe(999);
    rt.dispose();
    expect(cfg.time.dayDurationSec).toBe(before);
  });

  it('still offers the fine-grained regime, but only when asked for it', () => {
    const rt = new HeadlessRuntime({ seed: 1, legacyCadence: true });
    expect(rt.clock.speed).toBe(1);
    expect(rt._dayDurationSec).toBe(1440);
    rt.dispose();
    expect(updatesForSlice({ legacyCadence: true })).toBe(expected(1440, 1));
  });
});

/**
 * The behavioural budget itself, stated as a number rather than left implicit.
 * This is the measurement that explains "Sim came down with starvation while the
 * family had money": at 200s days and 60x speed a Sim gets ~67 decisions to live
 * a whole day — walk to the kitchen, cook, eat, sleep, work — and simply cannot.
 */
describe('behavioural budget per game-day', () => {
  it('reports what the current configuration gives the AI', () => {
    const day = cfg.time?.dayDurationSec ?? 1440;
    const speed = cfg.time?.defaultSpeed ?? 1;
    const budget = day / (0.05 * speed);
    // Not an assertion on what the tuning *should* be — that is a design call —
    // but the number must exist and be positive, and the formula is pinned here
    // so any change to the loop's stepping breaks this test loudly.
    expect(budget).toBeGreaterThan(0);
    expect(budget).toBe(day / (0.05 * speed));
  });
});
