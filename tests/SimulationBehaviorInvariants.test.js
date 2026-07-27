import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { HeadlessRuntime } from '../src/headless/HeadlessRuntime.js';

// mulberry32 — same generator scripts/headless.mjs uses for its --seed flag.
function seededRandom(seed) {
  let a = seed >>> 0;
  return () => {
    a += 0x6D2B79F5;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// NOTE on determinism: importing 'three' (transitively, via HeadlessRuntime)
// runs module-level code that calls Math.random() during evaluation, before
// any per-test seeding takes effect — so a single pinned seed does not
// reproduce byte-identical runs here (see PopulationSystem.js's nextPersonId
// for one now-fixed contributor: person ids used to bypass the seeded RNG
// entirely via crypto.randomUUID()). Rather than assert on one seed's exact
// output — which would make this suite flaky — every check below aggregates
// across several seeds and asserts a bound with margin over the observed
// run-to-run noise, mirroring how scripts/analyze_headless.py already
// aggregates across multiple runs instead of trusting a single one.
// 5 seeds (not 3): the food-poisoning-rate check sits close enough to its
// tuned bound that 3 samples occasionally landed over it by chance alone —
// more samples narrows the aggregate mean without loosening the bound itself.
const SEEDS = [11, 42, 137, 7, 2024];
// ~85 game-hours. Not arbitrary: a promotion needs performance 50 → 100 at +8
// per shift, i.e. about seven shifts. At the previous 3000 ticks the window held
// barely two, so 'promotions happen across seeds' was passing on luck — measured
// 0/1/1 promotions across three runs of the same five seeds. At 5000 it yields 7,
// which is the margin the rest of this file's bounds already assume.
const TICKS = 5000;

let runs; // one { summary, events } per seed
const originalRandom = Math.random;

beforeAll(() => {
  runs = SEEDS.map(seed => {
    Math.random = seededRandom(seed);
    // Fine-grained regime on purpose. These are *logic* invariants — do the
    // conflict, career and illness algorithms fire at all — and they need the AI
    // to get enough decisions per game-day to produce behaviour. The harness now
    // defaults to the live config, where `dayDurationSec / (0.05 * speed)` is 67
    // decisions per game-day and a 5000-tick run yields no social interactions
    // and no promotions at all. That collapse is real and worth its own test
    // (see HarnessParity), but measuring it here would only mean these
    // algorithms never get to run.
    const rt = new HeadlessRuntime({ seed, legacyCadence: true });
    const summary = rt.run({ ticks: TICKS });
    const events = rt.events;
    rt.dispose();
    return { summary, events };
  });
  Math.random = originalRandom;
}, 180000); // 5 seeds x 5000 ticks measured at ~67s; margin for CPU contention

afterAll(() => {
  Math.random = originalRandom;
});

function actionVerb(label) {
  if (!label) return 'idle';
  if (label.includes('(')) return label.split('(')[0].trim().toLowerCase();
  return label.toLowerCase();
}

function allEvents(type) {
  return runs.flatMap(r => r.events.filter(e => e.type === type));
}

// Mirrors scripts/analyze_headless.py section 15 ("Algorithmic Quality
// Summary") so the same thresholds a human reads in a report become a gate
// that fails CI automatically.
describe('simulation behavior invariants (aggregated over pinned seeds)', () => {
  it('action diversity is not collapsed into a single repeated loop', () => {
    const acts = runs.flatMap(r => r.events.filter(e => e.type === 'sim:action'));
    const verbs = {};
    for (const a of acts) {
      const v = actionVerb(a.label);
      verbs[v] = (verbs[v] ?? 0) + 1;
    }
    const OVERHEAD = new Set(['idle', 'walkto']);
    const decisions = Object.entries(verbs).filter(([k]) => !OVERHEAD.has(k));
    const total = decisions.reduce((a, [, c]) => a + c, 0);
    const entropy = -decisions.reduce((a, [, c]) => {
      const p = c / total;
      return a + (p > 0 ? p * Math.log2(p) : 0);
    }, 0);
    const maxEntropy = Math.log2(decisions.length || 1);
    const normEntropy = maxEntropy > 0 ? entropy / maxEntropy : 0;

    // < 0.5 previously caught the AI-stuck-in-a-cookmeal-loop regression.
    expect(normEntropy).toBeGreaterThanOrEqual(0.5);
  });

  it('career progression is not broken (promotions happen across seeds)', () => {
    const totalPromotions = runs.reduce((a, r) => a + r.summary.promotions, 0);
    expect(totalPromotions).toBeGreaterThan(0);
  });

  it('the conflict algorithm actually fires (not always 0)', () => {
    const totalSocial = runs.reduce((a, r) => a + r.summary.socialInteractions, 0);
    const totalConflictRate = runs.reduce((a, r) => a + r.summary.conflictRate, 0) / runs.length;
    expect(totalSocial).toBeGreaterThan(0);
    expect(totalConflictRate).toBeGreaterThan(0);
  });

  it('social acceptance rate is neither near-total nor near-zero', () => {
    const social = allEvents('social:interaction');
    const accepted = social.filter(e => e.accepted).length;
    const rate = social.length ? accepted / social.length : 0;
    expect(social.length).toBeGreaterThan(0);
    expect(rate).toBeGreaterThan(0.25);
    expect(rate).toBeLessThan(0.97);
  });

  it('illness recovery is not a one-way trap', () => {
    const ill = allEvents('health:ill');
    const recover = allEvents('health:recover');
    expect(ill.length).toBeGreaterThan(0);
    expect(recover.length / ill.length).toBeGreaterThanOrEqual(0.4);
  });

  it('story feed never surfaces "undefined" or a raw internal id as a name', () => {
    const story = allEvents('story:entry');
    expect(story.length).toBeGreaterThan(0);
    const bad = story.filter(e => {
      const text = String(e.text ?? '');
      return /undefined/i.test(text) || /\b(p_|sim_)[0-9a-f-]+\b/i.test(text);
    });
    expect(bad).toEqual([]);
  });

  it('meals get cooked across every seed', () => {
    for (const { summary } of runs) {
      expect(summary.mealsCooked).toBeGreaterThan(0);
    }
  });

  // This one is intentionally strict, not loosened to fit observed noise:
  // analyze_headless.py already flags >15% as "very high" (cooking-skill
  // ramp or hygiene may be too punishing). Kept as a real regression gate.
  it('food poisoning rate stays within the tuned bound (<=15% of servings)', () => {
    const totalServings = runs.reduce((a, r) => a + r.summary.mealServings, 0);
    const totalPoisonings = runs.reduce((a, r) => a + r.summary.foodPoisonings, 0);
    const rate = totalServings ? totalPoisonings / totalServings : 0;
    expect(rate).toBeLessThanOrEqual(0.15);
  });
});
