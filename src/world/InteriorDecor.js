import * as THREE from 'three';
import { fabricTexture, woodTexture } from './procTextures.js';
import { DEFAULT_HOUSE_WINDOWS } from '../config/defaultScenario.js';

/**
 * InteriorDecor — non-interactive dressing for the inside of the house
 * (ADR-0001: view layer only). Nothing here touches the tilemap, pathfinding,
 * furniture list or build-mode placement: it is a single decorative Group that
 * World rebuilds whenever the lot changes.
 *
 * Rugs sit at y=0.008, i.e. above the floor but below the contact shadows at
 * y=0.012, so a Sim standing on a rug still casts its blob onto the rug.
 * Nothing is raycastable, so decor can never swallow a click.
 */

const ART_COLORS = [0x7b9e8f, 0xa8794f, 0x6d7fa3, 0xa36d7f];
const RUG_FIELD  = 0xa4503f;
const RUG_BORDER = 0xd9c9a3;
const POT_COLOR  = 0xa9603f;
const LEAF_COLOR = 0x4e8a46;

const lambert = (color, map) => new THREE.MeshLambertMaterial({ color, ...(map ? { map } : {}) });

/** Flat quad lying on the floor, pre-rotated and non-raycastable. */
function floorQuad(w, d, mat, y) {
  const geo = new THREE.PlaneGeometry(w, d);
  geo.rotateX(-Math.PI / 2);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.y = y;
  mesh.receiveShadow = false;
  mesh.raycast = () => {};
  return mesh;
}

/**
 * Bordered area rug, clipped to the room floor. Rugs are laid relative to a
 * piece of furniture, and furniture can now be rotated and stood against a
 * wall — without the clamp the living-room rug ran 1.5 tiles straight through
 * the east wall and out of the house.
 */
function rug(group, cx, cz, w, d, fabric, bounds) {
  // Clamp the requested rectangle into the interior, then re-derive the centre.
  const x0 = Math.max(bounds.x0, cx - w / 2), x1 = Math.min(bounds.x1, cx + w / 2);
  const z0 = Math.max(bounds.z0, cz - d / 2), z1 = Math.min(bounds.z1, cz + d / 2);
  const cw = x1 - x0, cd = z1 - z0;
  if (cw < 0.8 || cd < 0.8) return;          // nothing sensible left to lay
  const x = (x0 + x1) / 2, z = (z0 + z1) / 2;
  const border = floorQuad(cw, cd, lambert(RUG_BORDER, fabric), 0.008);
  border.position.set(x, 0.008, z);
  const field = floorQuad(cw - 0.34, cd - 0.34, lambert(RUG_FIELD, fabric), 0.009);
  field.position.set(x, 0.009, z);
  group.add(border, field);
}

/** Framed picture hung flat against a wall's inner face. */
function art(group, x, z, rotY, color, wood) {
  const frame = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.42, 0.04), lambert(0x4a3527, wood));
  const canvas = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.3, 0.05), lambert(color));
  for (const m of [frame, canvas]) {
    m.position.set(x, 1.04, z);
    m.rotation.y = rotY;
    m.raycast = () => {};
    group.add(m);
  }
}

/** Potted plant: terracotta pot + three leaf clusters. */
function plant(group, x, z) {
  const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.11, 0.24, 8), lambert(POT_COLOR));
  pot.position.set(x, 0.12, z);
  const soil = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.13, 0.03, 8), lambert(0x3b2a1e));
  soil.position.set(x, 0.245, z);
  pot.raycast = () => {};
  soil.raycast = () => {};
  group.add(pot, soil);
  const leafGeo = new THREE.SphereGeometry(0.17, 7, 5);
  for (const [dx, dy, dz, s] of [[0, 0.42, 0, 1], [0.11, 0.32, 0.06, 0.75], [-0.09, 0.34, -0.07, 0.7]]) {
    const leaf = new THREE.Mesh(leafGeo, lambert(dx === 0 ? LEAF_COLOR : 0x59a04f));
    leaf.position.set(x + dx, dy, z + dz);
    leaf.scale.set(s, s * 1.25, s);
    leaf.raycast = () => {};
    group.add(leaf);
  }
}

/**
 * Builds the decor group for a lot.
 *
 * @param {import('./World.js').World} world  live world (tilemap + furniture)
 * @returns {THREE.Group} decorative group, ready to add to the scene
 */
export function buildInteriorDecor(world) {
  const group = new THREE.Group();
  group.name = 'interior-decor';
  const W = world.tilemap.width, H = world.tilemap.height;
  const fabric = fabricTexture();
  const wood = woodTexture();
  const at = (id) => world.furniture.find(f => f.id === id);

  // Interior floor extent: wall tiles ring the lot at 0 and W-1 / H-1.
  const bounds = { x0: 0.5, x1: W - 1.5, z0: 0.5, z1: H - 1.5 };

  // Rugs anchor the two social zones — the biggest win against a bare floor.
  // Laid *in front of* their anchor, following its facing, so a couch rotated
  // against a wall gets its rug in the room rather than inside the masonry.
  const couch = at('couch'), table = at('dining_table');
  if (couch) {
    const f = couch.facing?.() ?? { dx: 0, dz: 1 };
    rug(group, couch.gx + f.dx * 1.3, couch.gz + f.dz * 1.3, 3.0, 2.6, fabric, bounds);
  }
  if (table) rug(group, table.gx, table.gz, 2.4, 2.2, fabric, bounds);

  // Two framed pictures per wall, hung just inside the wall's inner face
  // (wall boxes span ±0.5 around their tile, so anything below 0.5 ends up
  // buried in the wall and shows through the translucent slab as if outdoors).
  // Offsets avoid the door tiles (north x=5, south x=10).
  const inset = 0.53;
  ART_COLORS.forEach((c, i) => {
    art(group, 6 + i * 5, inset, 0, c, wood);                        // north wall
    art(group, 4 + i * 5, H - 1 - inset, Math.PI, c, wood);          // south wall
  });
  ART_COLORS.slice(0, 2).forEach((c, i) => {
    art(group, inset, 5 + i * 6, Math.PI / 2, c, wood);              // west wall
    art(group, W - 1 - inset, 4 + i * 6, -Math.PI / 2, c, wood);     // east wall
  });

  // Plants in the corners: the least-trafficked tiles, and free in every layout
  // (a Sim may still walk through one — decor is not a pathfinding obstacle).
  const taken = new Set(world.furniture.map(f => `${f.gx},${f.gz}`));
  for (const [x, z] of [[1, 1], [1, H - 2], [W - 2, 1], [W - 2, H - 2]]) {
    if (!taken.has(`${x},${z}`)) plant(group, x, z);
  }

  // Curtain panels flanking each window, read from the same scenario list the
  // exterior glass is built from — the two used to be separate hardcoded arrays
  // that silently drifted apart when the floor plan changed.
  const curtainMat = lambert(0xe4d7bf, fabric);
  const panelGeo = new THREE.BoxGeometry(0.2, 0.86, 0.06);
  for (const w of DEFAULT_HOUSE_WINDOWS) {
    for (const off of [-0.34, 0.34]) {
      const panel = new THREE.Mesh(panelGeo, curtainMat);
      switch (w.side) {
        case 'north': panel.position.set(w.at + off, 0.98, inset); break;
        case 'south': panel.position.set(w.at + off, 0.98, H - 1 - inset); break;
        case 'west':  panel.position.set(inset, 0.98, w.at + off); panel.rotation.y = Math.PI / 2; break;
        case 'east':  panel.position.set(W - 1 - inset, 0.98, w.at + off); panel.rotation.y = Math.PI / 2; break;
        default: continue;
      }
      panel.raycast = () => {};
      group.add(panel);
    }
  }

  return group;
}
