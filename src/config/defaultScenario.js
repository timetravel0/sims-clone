/**
 * defaultScenario.js — the starting scenario: household, off-lot people, starter
 * careers and the lot's initial furniture layout (Stream B extraction). This is
 * the single object a future scenario loader / SQLite `scenario_defs` row maps to.
 */
import { SIM_DEFS, DEFAULT_EXTERNALS, STARTER_CAREERS } from './defaultPopulation.js';

/**
 * Starter floor plan for the 16×16 lot (interior tiles 1..14).
 *
 * Laid out around a **hallway**, not as four equal quadrants meeting at a
 * point: the front door at x=5 opens straight into a two-tile corridor that
 * runs the depth of the house to the back door, and every room hangs off it
 * through its own doorway. That is what makes a plan read as a home — a
 * symmetric cross gives four identical boxes and forces you to walk through
 * the bedroom to reach the kitchen.
 *
 *   x:  1  2  3  4 | 5  6 | 7  8  9 10 11 12 13 14
 *   z=1  ┌ kitchen ┐  H H  ┌──────── living ───────┐
 *   z=6  └─────────┘  H H  │                       │
 *   z=7  ┌─────────┐  H H  │                       │
 *   z=9  │ bedroom │  H H  └───────────────────────┘
 *   z=10 │         │  H H  ┌─────── bathroom ──────┐
 *   z=14 └─────────┘  H H  └───────────────────────┘
 *
 * Rooms are deliberately different sizes. Walls live on edges between tiles.
 */
export const DEFAULT_HOUSE_ROOMS = [
  { id: 'hall',     label: 'Ingresso',        x0: 5, x1: 6,  z0: 1,  z1: 14 },
  { id: 'kitchen',  label: 'Cucina',          x0: 1, x1: 4,  z0: 1,  z1: 6 },
  { id: 'bedroom',  label: 'Camera da letto', x0: 1, x1: 4,  z0: 7,  z1: 14 },
  { id: 'living',   label: 'Salotto',         x0: 7, x1: 14, z0: 1,  z1: 9 },
  { id: 'bathroom', label: 'Bagno',           x0: 7, x1: 14, z0: 10, z1: 14 },
];

// One doorway per room, each opening onto the hallway.
const WEST_DOORS = new Set([2, 11]);   // kitchen (z=2), bedroom (z=11)
const EAST_DOORS = new Set([4, 12]);   // living (z=4), bathroom (z=12)
export const DEFAULT_HOUSE_WALLS = {
  edges: [
    // Hallway walls, full depth of the house.
    ...Array.from({ length: 14 }, (_, i) => {
      const z = i + 1;
      return { type: WEST_DOORS.has(z) ? 'door' : 'wall', x1: 4, z1: z, x2: 5, z2: z };
    }),
    ...Array.from({ length: 14 }, (_, i) => {
      const z = i + 1;
      return { type: EAST_DOORS.has(z) ? 'door' : 'wall', x1: 6, z1: z, x2: 7, z2: z };
    }),
    // Kitchen / bedroom split on the west side (both open onto the hall).
    ...Array.from({ length: 4 }, (_, i) => (
      { type: 'wall', x1: i + 1, z1: 6, x2: i + 1, z2: 7 }
    )),
    // Living / bathroom split on the east side.
    ...Array.from({ length: 8 }, (_, i) => (
      { type: 'wall', x1: i + 7, z1: 9, x2: i + 7, z2: 10 }
    )),
  ],
};

/**
 * Exterior windows, as scenario data rather than a literal repeated per consumer.
 *
 * `side` names the lot wall, `at` is the coordinate along it (x for north/south,
 * z for west/east). The list used to be a bare `[2, 9, 12]` written twice — once
 * in Exterior for the glass and once in InteriorDecor for the curtains — with
 * nothing keeping the two in step, and it predated the hallway floor plan: all
 * three windows sat on the north wall, so the bedroom and the bathroom (both on
 * the south side) had none at all. See the window invariant in
 * tests/StarterHouseLayout.test.js.
 */
export const DEFAULT_HOUSE_WINDOWS = [
  { side: 'north', at: 2 },    // kitchen
  { side: 'north', at: 9 },    // living
  { side: 'north', at: 12 },   // living
  { side: 'east',  at: 5 },    // living, side elevation
  { side: 'west',  at: 10 },   // bedroom
  { side: 'south', at: 11 },   // bathroom
];

// Default house furniture — a complete, lived-in starter home: every need and every
// skill covered out of the box, with the pieces a room needs to read as itself (a
// sofa rather than a seat, a run of worktop, two beds, a washbasin), organised by
// functional zone. Consumed by World._placeFurniture.
//
//   need coverage:  energy, hunger, bladder, hygiene, comfort, fun, room (+ social
//                   via social:true objects); food lifecycle (storage→prep→cook→
//                   wash→eat) fully equipped.
//   skill coverage: cooking(fridge) logic(desk) creativity(piano) fitness(treadmill)
//                   handiness(workbench) charisma(couch/tv/dining_table).
// `rot` is quarter turns clockwise; a mesh is modelled facing +z, so rot picks
// which way an object faces once it is stood against a wall. Every object is
// placed with its front onto open floor — see the frontal-access invariants in
// tests/StarterHome.test.js, which fail if any of these get buried.
export const DEFAULT_HOUSE_FURNITURE = [
  // ── Kitchen: appliance run along the north wall, facing into the room ──
  { id: 'fridge', gx: 1,  gz: 1,  rot: 0, color: 0xd0ece7, needTarget: 'hunger',  restoreRate: 40 },
  { id: 'counter',gx: 2,  gz: 1,  rot: 0, color: 0xbcaaa4 },
  { id: 'stove',  gx: 3,  gz: 1,  rot: 0, color: 0x9e9e9e },
  { id: 'sink',   gx: 4,  gz: 1,  rot: 0, color: 0xcfd8dc },
  // Worktop continues along the hallway wall; two tables pushed together seat the family.
  { id: 'counter',gx: 4,  gz: 4,  rot: 3, color: 0xbcaaa4 },
  { id: 'counter',gx: 4,  gz: 5,  rot: 3, color: 0xbcaaa4 },
  { id: 'dining_table', gx: 2, gz: 4, rot: 0, color: 0x795548, needTarget: 'hunger', restoreRate: 25 },
  { id: 'dining_table', gx: 1, gz: 4, rot: 0, color: 0x795548, needTarget: 'hunger', restoreRate: 25 },
  { id: 'ceiling_lamp', gx: 2, gz: 3, rot: 0, color: 0xf6efdc, needTarget: 'room', restoreRate: 14 },
  // ── Living: couch against the east wall facing the TV across the room ──
  { id: 'couch',  gx: 14, gz: 4,  rot: 3, color: 0xc9a96e, needTarget: 'comfort', restoreRate: 20 },
  { id: 'couch',  gx: 14, gz: 5,  rot: 3, color: 0xc9a96e, needTarget: 'comfort', restoreRate: 20 },
  { id: 'tv',     gx: 10, gz: 4,  rot: 1, color: 0x1a1a2e, needTarget: 'fun',     restoreRate: 20 },
  { id: 'piano',  gx: 8,  gz: 1,  rot: 0, color: 0x212121, needTarget: 'fun',     restoreRate: 25 },
  { id: 'phone',  gx: 12, gz: 1,  rot: 0, color: 0x455a64, needTarget: 'social',  restoreRate: 0 },
  { id: 'desk',   gx: 8,  gz: 8,  rot: 0, color: 0xa1887f, needTarget: 'fun',     restoreRate: 10 },
  { id: 'workbench', gx: 10, gz: 8, rot: 0, color: 0x90a4ae, needTarget: 'fun',   restoreRate: 10 },
  { id: 'bookshelf', gx: 10, gz: 1, rot: 0, color: 0x8d6e63, needTarget: 'fun',   restoreRate: 12 },
  { id: 'floor_lamp',   gx: 14, gz: 2, rot: 3, color: 0xf2e4c0, needTarget: 'room', restoreRate: 12 },
  { id: 'floor_lamp',   gx: 13, gz: 7, rot: 0, color: 0xf2e4c0, needTarget: 'room', restoreRate: 12 },
  { id: 'ceiling_lamp', gx: 11, gz: 5, rot: 0, color: 0xf6efdc, needTarget: 'room', restoreRate: 14 },
  // ── Bedroom: headboards to the west wall; one tile stands free behind each bed
  //    because a lying Sim is longer than a tile ──
  { id: 'bed',    gx: 2,  gz: 9,  rot: 1, color: 0x6b9ac4, needTarget: 'energy',  restoreRate: 30 },
  { id: 'lamp',   gx: 1,  gz: 11, rot: 1, color: 0xffdd88, needTarget: 'room',    restoreRate: 10 },
  { id: 'bed',    gx: 2,  gz: 13, rot: 1, color: 0xb98a94, needTarget: 'energy',  restoreRate: 30 },
  { id: 'bookshelf', gx: 4, gz: 8, rot: 3, color: 0x8d6e63, needTarget: 'fun',    restoreRate: 12 },
  { id: 'ceiling_lamp', gx: 3, gz: 10, rot: 0, color: 0xf6efdc, needTarget: 'room', restoreRate: 14 },
  { id: 'treadmill', gx: 4, gz: 13, rot: 2, color: 0xb0bec5, needTarget: 'comfort', restoreRate: 8 },
  // ── Bathroom: fixtures against the south wall ──
  { id: 'toilet', gx: 8,  gz: 14, rot: 2, color: 0xf0f0e8, needTarget: 'bladder', restoreRate: 60 },
  { id: 'shower', gx: 11, gz: 14, rot: 2, color: 0xa8d8ea, needTarget: 'hygiene', restoreRate: 35 },
  { id: 'sink',   gx: 9,  gz: 14, rot: 2, color: 0xcfd8dc },
  { id: 'ceiling_lamp', gx: 9, gz: 12, rot: 0, color: 0xf6efdc, needTarget: 'room', restoreRate: 14 },
  { id: 'ceiling_lamp', gx: 13, gz: 12, rot: 0, color: 0xf6efdc, needTarget: 'room', restoreRate: 14 },
  // ── Hallway light ──
  { id: 'ceiling_lamp', gx: 6, gz: 7, rot: 0, color: 0xf6efdc, needTarget: 'room', restoreRate: 14 },
];

export const DEFAULT_SCENARIO = {
  householdName: 'The Household',
  sims: SIM_DEFS,
  externals: DEFAULT_EXTERNALS,
  starterCareers: STARTER_CAREERS,
  houseFurniture: DEFAULT_HOUSE_FURNITURE,
};
