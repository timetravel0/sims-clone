/**
 * SimPose — how a Sim's body occupies an object while using it.
 *
 * View layer only (ADR-0001): a pose never touches gx/gz, needs, reservations
 * or pathfinding. It slides the *mesh* onto the object, re-poses the limbs and
 * optionally animates them; the Sim's logical position stays exactly where the
 * planner put it, which is also what keeps it selectable and testable.
 *
 * Which pose an object asks for is data (`pose:` in objectCatalog.js); the
 * geometry of each pose lives here.
 *
 * Angles are radians, distances are tiles. The Sim's hip pivot sits at y=0.62
 * and its shoulders at y=1.14, so `y` offsets are relative to a standing body
 * whose feet are on the floor.
 */

import { RIG } from './SimBody.js';

/** @typedef {'stand'|'sit'|'lie'|'work'|'phone'|'run'} PoseName */

/** Seat height of the furniture a Sim sits on (couch/toilet/chair tops). */
const SEAT_Y = 0.42;
/**
 * Thigh angle that puts the hips on the seat and the feet on the floor. The
 * shins hang vertical from the knee, so the thigh has to absorb the whole
 * remaining drop: cos(a) = (SEAT_Y - shinDrop) / kneeDrop.
 */
const SIT_THIGH = -Math.acos(
  Math.min(1, Math.max(-1, (SEAT_Y - RIG.shinDrop) / RIG.kneeDrop)));

/**
 * Every furniture builder puts the usable front of an object toward +z (couch
 * back and bed headboard at -z, piano keys, toilet bowl and treadmill console at
 * +z). So a Sim that gets *onto* an object always ends up facing +z, i.e. yaw 0,
 * regardless of which side it walked in from — `snap` poses use that instead of
 * the approach direction, which is what makes sitting and lying line up with
 * the furniture instead of straddling its edge.
 *
 * - `snap`   put the body on the object's own tile (not merely near it)
 * - `yaw`    absolute facing for snapped poses
 * - `y`/`z`  body offset: height on the object, and shift along z
 * - `recline`rotation about world X — laying the body down
 * - `leg`/`arm`/`armL`/`armR`  limb angles at rest in this pose
 * - `motion` optional per-frame animation (see Sim._updatePoseAnimation)
 */
/** Seconds to blend between two poses. */
export const POSE_BLEND = 0.4;

/** Every value a pose drives, at rest. Poses override what they care about. */
export const NEUTRAL_POSE = {
  y: 0, z: 0, recline: 0, leg: 0, knee: 0, armL: 0, armR: 0,
};

/** Flattens a pose entry into the full animated value set. */
export function poseValues(geo) {
  const arm = geo.arm ?? 0;
  return {
    y: geo.y ?? 0,
    z: geo.z ?? 0,
    recline: geo.recline ?? 0,
    leg: geo.leg ?? 0,
    knee: geo.knee ?? 0,
    armL: geo.armL ?? arm,
    armR: geo.armR ?? arm,
  };
}

export const POSES = {
  /** Feet on the floor, nothing to do — the neutral pose. */
  stand: { slide: 0, y: 0 },

  /**
   * Seated on the object: hips dropped to seat height, thighs rotated forward to
   * near-horizontal and the knees bent back the same amount, which leaves the
   * shins vertical and the feet planted on the floor.
   */
  sit: {
    snap: true, yaw: 0, z: -0.1, arm: 0.28,
    y: SEAT_Y - RIG.hipY,          // drop the hips onto the seat
    leg: SIT_THIGH, knee: -SIT_THIGH,
  },

  /**
   * Flat on one's back, head toward the headboard (-z). `recline: -π/2` tips the
   * body toward -z and leaves the face up; `z` then slides it forward so the
   * body is centred on the mattress instead of hanging off the foot of the bed.
   */
  lie: {
    snap: true, yaw: 0, y: 0.34, recline: -Math.PI / 2, leg: 0.06, knee: 0.1, arm: 0.12,
    z: RIG.total / 2 - 0.05,       // centre the body on the mattress
  },

  /** Standing at a work surface, both arms forward and busy. */
  work: { slide: 0.12, y: 0, arm: -0.85, motion: 'scrub' },

  /** One arm up to the ear. */
  phone: { slide: 0.1, y: 0, armR: -2.5, arm: 0.1 },

  /** Running on the spot, up on the deck — the walk cycle without translation. */
  run: { snap: true, yaw: 0, y: 0.18, motion: 'run' },
};

/** Pose used by an object that asks for an animation without naming one. */
export const DEFAULT_POSE = 'work';

/**
 * Resolves a pose name to its geometry, falling back to `stand` so an unknown
 * name can never leave a Sim in a broken half-pose.
 * @param {PoseName|string|null} name
 * @returns {{slide:number, y:number}}
 */
export function poseGeometry(name) {
  return POSES[name] ?? POSES.stand;
}
