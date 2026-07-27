import * as THREE from 'three';
import { grassTexture, speckleTexture } from './procTextures.js';
import { DEFAULT_HOUSE_WINDOWS } from '../config/defaultScenario.js';

/**
 * Exterior — purely decorative surroundings for the home lot (ADR-0001: view
 * layer only; nothing here touches the tilemap, pathfinding or sim state).
 *
 * Adds, around the 16x16 lot (which spans x/z 0..15, front wall at z=0):
 *  - a grass apron under and around the house
 *  - a street along the front (z < 0) with moving low-poly cars
 *  - a sidewalk + stone path from the street to the front door
 *  - a white picket fence around the yard with a gate gap at the path
 *  - trees, bushes and flowers
 *  - front-facade dressing: windows, awning, porch slab, mailbox
 *
 * `update(dt)` animates the cars with REAL elapsed seconds (not game-scaled
 * time) so street life looks natural at any simulation speed and even while
 * the game is paused. Instantiated only by the browser Game — HeadlessRuntime
 * never constructs it.
 */

const GRASS      = 0x4e7a3a;
const ASPHALT    = 0x3a3a40;
const SIDEWALK   = 0xb9b3a8;
const PATH_STONE = 0xc4bcae;
const FENCE      = 0xe8e4da;
const TRUNK      = 0x6d4c33;
const FOLIAGE    = [0x4c8a3f, 0x3f7a37, 0x5c9a4a];
const CAR_COLORS = [0xc0392b, 0x2980b9, 0xe8c547, 0x8e9aa4, 0x27ae60];

const lambert = (color, opts = {}) => new THREE.MeshLambertMaterial({ color, ...opts });

/**
 * Fills an InstancedMesh from [x,y,z] positions (identity rotation/scale).
 * `colors` (optional, one hex per position) gives per-instance tinting so a
 * whole colour-varied cluster still costs a single draw call.
 */
function instanced(geo, mat, positions, group, colors = null) {
  const mesh = new THREE.InstancedMesh(geo, mat, positions.length);
  const m = new THREE.Matrix4();
  positions.forEach(([x, y, z], i) => mesh.setMatrixAt(i, m.makeTranslation(x, y, z)));
  mesh.instanceMatrix.needsUpdate = true;
  if (colors) {
    const c = new THREE.Color();
    colors.forEach((hex, i) => mesh.setColorAt(i, c.set(hex)));
    mesh.instanceColor.needsUpdate = true;
  }
  group.add(mesh);
  return mesh;
}

/** Deterministic 0..1 hash from a position — same yard every boot. */
function hash01(x, z) {
  const n = Math.sin(x * 127.1 + z * 311.7) * 43758.5453;
  return n - Math.floor(n);
}

export class Exterior {
  constructor(scene, world) {
    this._scene = scene;
    this._cars = [];
    this._nightMats = [];   // { mat, dayEmissive, nightEmissive } for setNight()
    this._group = new THREE.Group();
    this._group.name = 'exterior';

    const door = world?.getEntryPointByType?.('front_door');
    const doorX = door?.doorGx ?? 5;
    this._lotW = world?.tilemap?.width ?? 16;
    this._lotH = world?.tilemap?.height ?? 16;
    this._driveX = doorX + 5;   // clear of the path, mailbox and both lamps

    this._buildGround();
    this._buildStreet();
    this._buildPath(doorX);
    this._buildFence(doorX);
    this._buildVegetation(doorX);
    this._buildFacade(doorX);
    this._buildLamps(doorX);
    this._buildCars();
    this._buildDriveway(this._driveX);   // needs _headlightMat from _buildCars

    scene.add(this._group);
  }

  _buildGround() {
    const tex = grassTexture();
    const grass = new THREE.Mesh(
      new THREE.PlaneGeometry(140, 140),
      tex ? lambert(0xffffff, { map: tex }) : lambert(GRASS),
    );
    grass.rotation.x = -Math.PI / 2;
    grass.position.set(8, -0.06, 8);
    grass.receiveShadow = true;
    this._group.add(grass);
  }

  _buildStreet() {
    // Road bed along the front of the lot. The speckle map is what stops 500m²
    // of asphalt reading as a flat grey ribbon; repeat is per-surface because
    // the road and the sidewalk have very different aspect ratios.
    const asphaltTex = speckleTexture(60, 3);
    const road = new THREE.Mesh(
      new THREE.BoxGeometry(140, 0.06, 3.6),
      asphaltTex ? lambert(ASPHALT, { map: asphaltTex }) : lambert(ASPHALT),
    );
    road.position.set(8, -0.03, -4.2);
    road.receiveShadow = true;
    this._group.add(road);

    // Dashed center line — one InstancedMesh instead of ~45 meshes.
    const dashes = [];
    for (let x = -58; x <= 74; x += 3) dashes.push([x, 0.015, -4.2]);
    instanced(new THREE.BoxGeometry(0.9, 0.02, 0.12), lambert(0xd8d8d0), dashes, this._group);

    // Sidewalk between road and yard, plus expansion joints every ~2.5m so it
    // reads as poured slabs rather than one endless kerb.
    const walkTex = speckleTexture(90, 1);
    const walk = new THREE.Mesh(
      new THREE.BoxGeometry(140, 0.08, 1.2),
      walkTex ? lambert(SIDEWALK, { map: walkTex }) : lambert(SIDEWALK),
    );
    walk.position.set(8, -0.02, -1.6);
    walk.receiveShadow = true;
    this._group.add(walk);

    const joints = [];
    for (let x = -58; x <= 74; x += 2.5) joints.push([x, 0.021, -1.6]);
    instanced(new THREE.BoxGeometry(0.04, 0.02, 1.2), lambert(0x9a948a), joints, this._group);
  }

  /**
   * Concrete driveway from the kerb to the lot edge, with a parked car on it.
   * The picket fence gets a matching gap (see `_buildFence`) so the drive is
   * not blocked by posts.
   */
  _buildDriveway(x) {
    const tex = speckleTexture(3, 4);
    const slab = new THREE.Mesh(
      new THREE.BoxGeometry(2.4, 0.07, 3.1),
      tex ? lambert(0xbdb7ab, { map: tex }) : lambert(0xbdb7ab),
    );
    slab.position.set(x, -0.015, -1.05);
    slab.receiveShadow = true;
    this._group.add(slab);
    // Centre seam.
    const seam = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.02, 3.1), lambert(0x9a948a));
    seam.position.set(x, 0.026, -1.05);
    this._group.add(seam);

    const parked = this._car(0x7f8c8d);
    parked.position.set(x, 0, -1.0);
    parked.rotation.y = -Math.PI / 2;   // nose to the street
    this._group.add(parked);
  }

  _buildPath(doorX) {
    const stoneGeo = new THREE.BoxGeometry(0.85, 0.06, 0.6);
    const tex = speckleTexture(2, 2);
    const stoneMat = tex ? lambert(PATH_STONE, { map: tex }) : lambert(PATH_STONE);
    for (const z of [-0.45, -1.05, -1.65]) {
      const stone = new THREE.Mesh(stoneGeo, stoneMat);
      stone.position.set(doorX, 0.0, z);
      stone.receiveShadow = true;
      this._group.add(stone);
    }
  }

  _buildFence(doorX) {
    const postGeo = new THREE.BoxGeometry(0.12, 0.55, 0.12);
    const mat = lambert(FENCE);
    const posts = [];
    // Front-run openings: the garden gate at the path and the driveway.
    const gaps = [[doorX - 1.1, doorX + 1.1], [this._driveX - 1.3, this._driveX + 1.3]]
      .sort((a, b) => a[0] - b[0]);
    const inGap = (x) => gaps.some(([a, b]) => x > a && x < b);
    // Yard rectangle: front z=-0.9 (with the openings above), sides at
    // x=-4.5 / 20.5, back at z=20.5.
    for (let x = -4.5; x <= 20.5; x += 1.25) {
      if (!inGap(x)) posts.push([x, -0.9]);
      posts.push([x, 20.5]);
    }
    for (let z = 0.35; z < 20.5; z += 1.25) {
      posts.push([-4.5, z], [20.5, z]);
    }
    const postMesh = instanced(postGeo, mat, posts.map(([x, z]) => [x, 0.27, z]), this._group);
    postMesh.castShadow = true;
    // Rails (one long thin bar per fence run; the gate gap splits the front run).
    const rail = (len, x, z, alongX) => {
      const r = new THREE.Mesh(new THREE.BoxGeometry(alongX ? len : 0.07, 0.07, alongX ? 0.07 : len), mat);
      r.position.set(x, 0.42, z);
      this._group.add(r);
    };
    // Front rails = the spans between the openings.
    let cursor = -4.5;
    for (const [a, b] of gaps) {
      if (a - cursor > 0.3) rail(a - cursor, (cursor + a) / 2, -0.9, true);
      cursor = b;
    }
    if (20.5 - cursor > 0.3) rail(20.5 - cursor, (cursor + 20.5) / 2, -0.9, true);
    rail(25, 8, 20.5, true);
    rail(21.4, -4.5, 9.8, false);
    rail(21.4, 20.5, 9.8, false);
  }

  _tree(x, z, scale = 1) {
    const g = new THREE.Group();
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.11 * scale, 0.16 * scale, 1.0 * scale, 6), lambert(TRUNK));
    trunk.position.y = 0.5 * scale;
    trunk.castShadow = true;
    // Three offset crowns in two related tones give the canopy an irregular,
    // less "lollipop" silhouette. The tone is picked from the tree's position
    // (not Math.random) so the same yard renders identically every boot.
    const h = hash01(x, z);
    const base = FOLIAGE[Math.floor(h * FOLIAGE.length) % FOLIAGE.length];
    const leafMat = lambert(base);
    const leafMatLight = lambert(new THREE.Color(base).multiplyScalar(1.18));
    const lo = new THREE.Mesh(new THREE.SphereGeometry(0.75 * scale, 8, 6), leafMat);
    lo.position.y = 1.35 * scale;
    lo.castShadow = true;
    const mid = new THREE.Mesh(new THREE.SphereGeometry(0.55 * scale, 8, 6), leafMatLight);
    mid.position.set(0.4 * scale, 1.6 * scale, 0.25 * scale);
    mid.castShadow = true;
    const hi = new THREE.Mesh(new THREE.SphereGeometry(0.5 * scale, 8, 6), leafMat);
    hi.position.set(-0.15 * scale, 1.95 * scale, -0.1 * scale);
    hi.castShadow = true;
    g.add(trunk, lo, mid, hi);
    g.position.set(x, 0, z);
    // Per-tree yaw and a slight non-uniform stretch: identical clones in a row
    // are what make procedural planting look stamped.
    g.rotation.y = h * Math.PI * 2;
    g.scale.set(0.92 + h * 0.2, 0.9 + hash01(z, x) * 0.28, 0.92 + h * 0.2);
    return g;
  }

  _buildVegetation(doorX) {
    // Trees in the yard and across the street for depth.
    const spots = [
      [-2.6, 3, 1.1], [-2.8, 12.5, 0.9], [18.4, 4.5, 1.0], [18.2, 13, 1.2],
      [2, 18.2, 1.1], [12.5, 18.5, 0.95],
      [-1, -7.4, 1.2], [9, -7.8, 1.0], [17, -7.2, 1.3], [-8, -2, 1.0], [26, -1.5, 1.1],
    ];
    for (const [x, z, s] of spots) this._group.add(this._tree(x, z, s));

    // Bushes along the front fence and house wall — one InstancedMesh. Any bush
    // that would stand in the driveway is dropped.
    const bushXs = [-3.4, -1.8, 0.4, 2.2, 8.2, 10.4, 12.6, 14.8, 17.2, 19.2]
      .filter(x => Math.abs(x - this._driveX) > 1.4);
    const bushes = instanced(
      new THREE.SphereGeometry(0.38, 8, 6), lambert(0x467a38),
      bushXs.map(x => [x, 0.26, -0.35]), this._group,
    );
    bushes.castShadow = true;

    // Flower clusters flanking the path: two InstancedMeshes (stems, blooms)
    // instead of 12 meshes — per-instance colour keeps the mixed bed.
    const spotsF = [
      [doorX - 0.9, -0.7], [doorX + 0.9, -0.7], [doorX - 1.1, -1.4], [doorX + 1.1, -1.4],
      [doorX - 0.7, -1.9], [doorX + 0.7, -1.9],
    ];
    const bloomColors = [0xe57373, 0xffb74d, 0xba68c8, 0xfff176];
    instanced(
      new THREE.CylinderGeometry(0.02, 0.02, 0.24, 4), lambert(0x3f7a37),
      spotsF.map(([x, z]) => [x, 0.12, z]), this._group,
    );
    instanced(
      new THREE.SphereGeometry(0.09, 6, 5), lambert(0xffffff),
      spotsF.map(([x, z]) => [x, 0.28, z]), this._group,
      spotsF.map((_, i) => bloomColors[i % bloomColors.length]),
    );
  }

  _buildFacade(doorX) {
    // Porch slab + step in front of the door.
    const porch = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.1, 0.8), lambert(PATH_STONE));
    porch.position.set(doorX, 0.02, -0.45);
    porch.receiveShadow = true;
    this._group.add(porch);

    // Visible front door on the wall's street face (the wall tile itself is a
    // solid box; DoorManager only handles passability, not visuals).
    const doorFrame = new THREE.Mesh(new THREE.BoxGeometry(0.95, 1.35, 0.08), lambert(0xf0ece2));
    doorFrame.position.set(doorX, 0.68, -0.52);
    const doorPanel = new THREE.Mesh(new THREE.BoxGeometry(0.72, 1.2, 0.09), lambert(0x7a4a2b));
    doorPanel.position.set(doorX, 0.6, -0.525);
    const knob = new THREE.Mesh(new THREE.SphereGeometry(0.045, 6, 5), lambert(0xd9b23a));
    knob.position.set(doorX + 0.24, 0.62, -0.58);
    this._group.add(doorFrame, doorPanel, knob);

    // Awning over the door.
    const awning = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.08, 0.7), lambert(0x8b3a3a));
    awning.position.set(doorX, 1.72, -0.55);
    awning.rotation.x = 0.18;
    awning.castShadow = true;
    this._group.add(awning);

    // Windows on every elevation the scenario asks for, not just the front. Wall
    // boxes are centred on their tile, so the outer face is half a tile out and
    // the frame protrudes just past it; east/west walls need the 90° turn.
    const frameMat = lambert(0xf0ece2);
    const glassMat = lambert(0x9fc9dc, { emissive: 0x223a44 });
    this._nightMats.push({ mat: glassMat, day: 0x223a44, night: 0xffc26b });
    const frameGeo = new THREE.BoxGeometry(0.95, 0.75, 0.08);
    const glassGeo = new THREE.BoxGeometry(0.72, 0.52, 0.09);
    for (const w of DEFAULT_HOUSE_WINDOWS) {
      const { pos, rotY } = this._windowPlacement(w);
      if (!pos) continue;
      const frame = new THREE.Mesh(frameGeo, frameMat);
      frame.position.set(pos.fx, 0.95, pos.fz);
      frame.rotation.y = rotY;
      const glass = new THREE.Mesh(glassGeo, glassMat);
      glass.position.set(pos.gx, 0.95, pos.gz);
      glass.rotation.y = rotY;
      this._group.add(frame, glass);
    }

    // Mailbox by the gate.
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.7, 0.08), lambert(0x5a4632));
    post.position.set(doorX + 1.6, 0.35, -1.75);
    const box = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.24, 0.24), lambert(0xb03a2e));
    box.position.set(doorX + 1.6, 0.78, -1.75);
    box.castShadow = true;
    this._group.add(post, box);
  }

  /**
   * Where a scenario window sits on the lot shell.
   * @param {{side:string, at:number}} w
   * @returns {{pos: {fx,fz,gx,gz}|null, rotY: number}} frame and glass centres
   *          (the glass sits a hair further out so the two never z-fight)
   */
  _windowPlacement(w) {
    const W = (this._lotW ?? 16) - 1, H = (this._lotH ?? 16) - 1;   // wall tile indices
    const out = 0.52, glass = 0.525;
    switch (w.side) {
      case 'north': return { pos: { fx: w.at, fz: -out, gx: w.at, gz: -glass }, rotY: 0 };
      case 'south': return { pos: { fx: w.at, fz: H + out, gx: w.at, gz: H + glass }, rotY: 0 };
      case 'west':  return { pos: { fx: -out, fz: w.at, gx: -glass, gz: w.at }, rotY: Math.PI / 2 };
      case 'east':  return { pos: { fx: W + out, fz: w.at, gx: W + glass, gz: w.at }, rotY: Math.PI / 2 };
      default:      return { pos: null, rotY: 0 };
    }
  }

  /** Streetlamps flanking the gate on the sidewalk. Their heads glow via
   * emissive; one shared low-cost PointLight carries the actual night light. */
  _buildLamps(doorX) {
    const poleMat = lambert(0x3c4048);
    const headMat = lambert(0xfff3c8, { emissive: 0x1a1608 });
    this._nightMats.push({ mat: headMat, day: 0x1a1608, night: 0xffd97a });
    for (const x of [doorX - 6, doorX + 8]) {
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.07, 1.9, 6), poleMat);
      pole.position.set(x, 0.95, -1.15);
      pole.castShadow = true;
      const arm = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.05, 0.05), poleMat);
      arm.position.set(x - 0.2, 1.9, -1.15);
      const head = new THREE.Mesh(new THREE.SphereGeometry(0.12, 8, 6), headMat);
      head.position.set(x - 0.42, 1.85, -1.15);
      this._group.add(pole, arm, head);
    }
    // ponytail: one shared PointLight between the lamps (SwiftShader budget) —
    // per-lamp lights if the street ever needs to read individually lit.
    this._streetLight = new THREE.PointLight(0xffd27a, 0, 16, 1.6);
    this._streetLight.position.set(doorX + 1, 2.4, -2.2);
    this._group.add(this._streetLight);
  }

  _car(color) {
    const g = new THREE.Group();
    const body = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.34, 0.82), lambert(color));
    body.position.y = 0.38;
    body.castShadow = true;
    const cabin = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.3, 0.74), lambert(color));
    cabin.position.set(-0.1, 0.68, 0);
    cabin.castShadow = true;
    const glass = new THREE.Mesh(new THREE.BoxGeometry(0.97, 0.16, 0.65), lambert(0x8fb6c9));
    glass.position.set(-0.1, 0.7, 0);
    // Headlights (front = +x; the whole car is yawed for westbound traffic).
    const lightGeo = new THREE.BoxGeometry(0.06, 0.1, 0.14);
    for (const wz of [0.26, -0.26]) {
      const hl = new THREE.Mesh(lightGeo, this._headlightMat);
      hl.position.set(0.86, 0.38, wz);
      g.add(hl);
    }
    const wheelGeo = new THREE.CylinderGeometry(0.16, 0.16, 0.12, 10);
    const wheelMat = lambert(0x22222a);
    for (const [wx, wz] of [[-0.55, 0.42], [-0.55, -0.42], [0.55, 0.42], [0.55, -0.42]]) {
      const w = new THREE.Mesh(wheelGeo, wheelMat);
      w.rotation.x = Math.PI / 2;
      w.position.set(wx, 0.16, wz);
      g.add(w);
    }
    g.add(body, cabin, glass);
    return g;
  }

  _buildCars() {
    this._headlightMat = lambert(0xfff6d8, { emissive: 0x2a2410 });
    this._nightMats.push({ mat: this._headlightMat, day: 0x2a2410, night: 0xfff0b0 });
    // Two lanes: eastbound (z=-3.3) and westbound (z=-5.1). Cars in the same
    // lane share one speed so they never overtake through each other.
    const fleet = [
      { z: -3.3, dir: 1,  x: -28, speed: 5.5 },
      { z: -3.3, dir: 1,  x: 2,   speed: 5.5 },
      { z: -3.3, dir: 1,  x: 30,  speed: 5.5 },
      { z: -5.1, dir: -1, x: -12, speed: 6.5 },
      { z: -5.1, dir: -1, x: 22,  speed: 6.5 },
    ];
    fleet.forEach((lane, i) => {
      const mesh = this._car(CAR_COLORS[i % CAR_COLORS.length]);
      mesh.position.set(lane.x, 0, lane.z);
      if (lane.dir < 0) mesh.rotation.y = Math.PI;
      this._cars.push({ mesh, dir: lane.dir, speed: lane.speed });
      this._group.add(mesh);
    });
  }

  /**
   * Night factor 0 (full day) → 1 (deep night): fades window/lamp/headlight
   * emissives up and turns on the shared street light.
   */
  setNight(f) {
    const t = Math.min(1, Math.max(0, f));
    if (t === this._nightT) return;
    this._nightT = t;
    this._scratchA ??= new THREE.Color();
    this._scratchB ??= new THREE.Color();
    for (const { mat, day, night } of this._nightMats) {
      mat.emissive.copy(this._scratchA.set(day).lerp(this._scratchB.set(night), t));
    }
    if (this._streetLight) this._streetLight.intensity = t * 1.1;
  }

  /** Advance car animation. `dt` = real (unscaled) seconds. */
  update(dt) {
    for (const car of this._cars) {
      car.mesh.position.x += car.dir * car.speed * dt;
      if (car.mesh.position.x > 60) car.mesh.position.x = -44;
      if (car.mesh.position.x < -44) car.mesh.position.x = 60;
    }
  }
}
