/**
 * SimBody — the Sim figure's proportions and its per-life-stage variations.
 *
 * Two problems this file exists to fix:
 *
 * 1. **Proportions.** The old figure was ~4 heads tall (head Ø 0.41 on a 1.64
 *    body), which is toy proportions, not human ones. The rig below is ~6 heads,
 *    the stylised-but-human ratio The Sims uses: legs ≈ 48% of height, hip to
 *    shoulder ≈ 28%, head + neck ≈ 24%.
 *
 * 2. **Life stages.** They used to differ only by a uniform scale — teen 0.88 vs
 *    young adult 1.00 vs adult 1.04 — so at game zoom the three were the same
 *    person at 4% different sizes. Age reads through *shape*: a teen is slim with
 *    a proportionally larger head, an adult is broader in the shoulders and
 *    heavier of limb, an elder is stooped and grey.
 *
 * `height` stays a uniform scale on purpose: interaction poses (SimPose.js) are
 * expressed in these same rig units, so scaling the figure uniformly keeps every
 * pose landing correctly on furniture at any age. The other knobs only change
 * widths, head size and posture, which no pose depends on.
 */

/** Rig landmarks in figure-local units, feet on the floor at y=0. */
export const RIG = {
  total: 1.68,       // crown height
  hipY: 0.81,        // hip pivot — legs are 48% of total height
  kneeDrop: 0.39,    // hip → knee
  shinDrop: 0.36,    // knee → ankle
  shoulderY: 1.28,   // hip → shoulder ≈ 28% of total
  neckY: 1.35,
  headY: 1.48,
  headR: 0.145,      // Ø 0.29 → ~5.8 heads tall
  chestR: 0.20,      // half-width at the shoulders
  waistR: 0.145,
  hipR: 0.17,
  armR: 0.052,
  legR: 0.078,
};

/** Label/plumbob height per stage is derived from the crown, not hand-tuned. */
export const LABEL_CLEARANCE = 0.26;

/**
 * @typedef {object} StageSpec
 * @property {number} height      uniform figure scale
 * @property {number} headScale   head + hair scale (larger = younger)
 * @property {number} build       shoulder/chest width multiplier
 * @property {number} limb        limb thickness multiplier
 * @property {number} stoop       forward lean of the upper body, radians
 * @property {boolean} [grey]     override hair colour toward grey
 */

/** @type {Record<string, StageSpec>} */
export const STAGES = {
  baby:       { height: 0.40, headScale: 1.60, build: 0.72, limb: 1.25, stoop: 0.05 },
  child:      { height: 0.62, headScale: 1.34, build: 0.80, limb: 1.08, stoop: 0.02 },
  // Teen: nearly adult height but visibly slighter, and still a big head.
  teen:       { height: 0.90, headScale: 1.12, build: 0.84, limb: 0.84, stoop: 0.01 },
  youngAdult: { height: 1.00, headScale: 1.00, build: 1.00, limb: 1.00, stoop: 0 },
  // Adult: same height as a young adult, but broader and heavier — the pair has
  // to be told apart at a glance, and a 2% height difference never will be.
  adult:      { height: 1.01, headScale: 0.97, build: 1.16, limb: 1.14, stoop: 0.015 },
  elder:      { height: 0.95, headScale: 1.02, build: 1.02, limb: 0.90, stoop: 0.10, grey: true },
};

export const STAGE_LABEL = {
  baby: 'BABY', child: 'CHILD', teen: 'TEEN', youngAdult: 'YOUNG ADULT',
  adult: 'ADULT', elder: 'ELDER',
};

/** Grey hair for elders, mixed rather than replaced so identity survives. */
export const ELDER_HAIR = 0xb9b3ab;

/**
 * @param {string} stage
 * @returns {StageSpec} the requested stage, or youngAdult for unknown names
 */
export function stageSpec(stage) {
  return STAGES[stage] ?? STAGES.youngAdult;
}

/** World-space height of the name label for a stage. */
export function labelHeight(stage) {
  return RIG.total * stageSpec(stage).height + LABEL_CLEARANCE;
}
