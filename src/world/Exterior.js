import * as THREE from 'three';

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

export class Exterior {
  constructor(scene, world) {
    this._scene = scene;
    this._cars = [];
    this._group = new THREE.Group();
    this._group.name = 'exterior';

    const door = world?.getEntryPointByType?.('front_door');
    const doorX = door?.doorGx ?? 5;

    this._buildGround();
    this._buildStreet();
    this._buildPath(doorX);
    this._buildFence(doorX);
    this._buildVegetation(doorX);
    this._buildFacade(doorX);
    this._buildCars();

    scene.add(this._group);
  }

  _buildGround() {
    const grass = new THREE.Mesh(new THREE.PlaneGeometry(140, 140), lambert(GRASS));
    grass.rotation.x = -Math.PI / 2;
    grass.position.set(8, -0.06, 8);
    grass.receiveShadow = true;
    this._group.add(grass);
  }

  _buildStreet() {
    // Road bed along the front of the lot.
    const road = new THREE.Mesh(new THREE.BoxGeometry(140, 0.06, 3.6), lambert(ASPHALT));
    road.position.set(8, -0.03, -4.2);
    road.receiveShadow = true;
    this._group.add(road);

    // Dashed center line.
    const dashGeo = new THREE.BoxGeometry(0.9, 0.02, 0.12);
    const dashMat = lambert(0xd8d8d0);
    for (let x = -58; x <= 74; x += 3) {
      const dash = new THREE.Mesh(dashGeo, dashMat);
      dash.position.set(x, 0.015, -4.2);
      this._group.add(dash);
    }

    // Sidewalk between road and yard.
    const walk = new THREE.Mesh(new THREE.BoxGeometry(140, 0.08, 1.2), lambert(SIDEWALK));
    walk.position.set(8, -0.02, -1.6);
    walk.receiveShadow = true;
    this._group.add(walk);
  }

  _buildPath(doorX) {
    const stoneGeo = new THREE.BoxGeometry(0.85, 0.06, 0.6);
    const stoneMat = lambert(PATH_STONE);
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
    // Yard rectangle: front z=-0.9 (with a gate gap at the path), sides at
    // x=-4.5 / 20.5, back at z=20.5.
    for (let x = -4.5; x <= 20.5; x += 1.25) {
      if (Math.abs(x - doorX) > 1.1) posts.push([x, -0.9]);
      posts.push([x, 20.5]);
    }
    for (let z = 0.35; z < 20.5; z += 1.25) {
      posts.push([-4.5, z], [20.5, z]);
    }
    for (const [x, z] of posts) {
      const p = new THREE.Mesh(postGeo, mat);
      p.position.set(x, 0.27, z);
      p.castShadow = true;
      this._group.add(p);
    }
    // Rails (one long thin bar per fence run; the gate gap splits the front run).
    const rail = (len, x, z, alongX) => {
      const r = new THREE.Mesh(new THREE.BoxGeometry(alongX ? len : 0.07, 0.07, alongX ? 0.07 : len), mat);
      r.position.set(x, 0.42, z);
      this._group.add(r);
    };
    rail(doorX - 1.1 - -4.5, (-4.5 + doorX - 1.1) / 2, -0.9, true);
    rail(20.5 - (doorX + 1.1), (doorX + 1.1 + 20.5) / 2, -0.9, true);
    rail(25, 8, 20.5, true);
    rail(21.4, -4.5, 9.8, false);
    rail(21.4, 20.5, 9.8, false);
  }

  _tree(x, z, scale = 1) {
    const g = new THREE.Group();
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.11 * scale, 0.16 * scale, 1.0 * scale, 6), lambert(TRUNK));
    trunk.position.y = 0.5 * scale;
    trunk.castShadow = true;
    const leafMat = lambert(FOLIAGE[Math.floor(Math.random() * FOLIAGE.length)]);
    const lo = new THREE.Mesh(new THREE.SphereGeometry(0.75 * scale, 8, 6), leafMat);
    lo.position.y = 1.35 * scale;
    lo.castShadow = true;
    const hi = new THREE.Mesh(new THREE.SphereGeometry(0.5 * scale, 8, 6), leafMat);
    hi.position.y = 1.95 * scale;
    hi.castShadow = true;
    g.add(trunk, lo, hi);
    g.position.set(x, 0, z);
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

    // Bushes along the front fence and house wall.
    const bushMat = lambert(0x467a38);
    for (const x of [-3.4, -1.8, 0.4, 2.2, 8.2, 10.4, 12.6, 14.8, 17.2, 19.2]) {
      const b = new THREE.Mesh(new THREE.SphereGeometry(0.38, 8, 6), bushMat);
      b.position.set(x, 0.26, -0.35);
      b.castShadow = true;
      this._group.add(b);
    }

    // Flower clusters flanking the path.
    const stemMat = lambert(0x3f7a37);
    let i = 0;
    for (const [x, z] of [
      [doorX - 0.9, -0.7], [doorX + 0.9, -0.7], [doorX - 1.1, -1.4], [doorX + 1.1, -1.4],
      [doorX - 0.7, -1.9], [doorX + 0.7, -1.9],
    ]) {
      const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.24, 4), stemMat);
      stem.position.set(x, 0.12, z);
      const bloomColors = [0xe57373, 0xffb74d, 0xba68c8, 0xfff176];
      const bloom = new THREE.Mesh(new THREE.SphereGeometry(0.09, 6, 5), lambert(bloomColors[i++ % bloomColors.length]));
      bloom.position.set(x, 0.28, z);
      this._group.add(stem, bloom);
    }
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

    // Windows on the front wall (wall boxes are centered on z=0, so their
    // outer face is at z=-0.5; frames protrude just past it).
    const frameMat = lambert(0xf0ece2);
    const glassMat = lambert(0x9fc9dc, { emissive: 0x223a44 });
    for (const x of [2, 9, 12]) {
      const frame = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.75, 0.08), frameMat);
      frame.position.set(x, 0.95, -0.52);
      const glass = new THREE.Mesh(new THREE.BoxGeometry(0.72, 0.52, 0.09), glassMat);
      glass.position.set(x, 0.95, -0.525);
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

  /** Advance car animation. `dt` = real (unscaled) seconds. */
  update(dt) {
    for (const car of this._cars) {
      car.mesh.position.x += car.dir * car.speed * dt;
      if (car.mesh.position.x > 60) car.mesh.position.x = -44;
      if (car.mesh.position.x < -44) car.mesh.position.x = 60;
    }
  }
}
