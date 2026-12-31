import { afterEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { HouseShell, cutHeight, CUT, WALL_H } from '../src/world/HouseShell.js';
import { hasLineOfSight, LightField } from '../src/world/LightField.js';
import { softBox, cushion, Batch } from '../src/world/geometry.js';
import { SURFACES, VIEW } from '../src/world/materials.js';
import { DayNightCycle, keyDirection } from '../src/world/DayNightCycle.js';
import { tierForFrameMs, pixelRatioFor, createFrameGovernor, TIERS, lowerCeiling, qualityCeiling, saveQuality, tooSlow } from '../src/world/Quality.js';
import { FurnitureMeshFactory } from '../src/entities/FurnitureMeshFactory.js';
import { bloomAmount, EMITTERS, Glow } from '../src/world/Glow.js';
import { Mirror } from '../src/world/Mirror.js';
import { shaftStrength } from '../src/world/LightShafts.js';
import { World } from '../src/world/World.js';
import { WallManager } from '../src/world/WallManager.js';
import { RoomDetector } from '../src/world/RoomDetector.js';
import { DEFAULT_HOUSE_ROOMS, DEFAULT_HOUSE_WALLS } from '../src/config/defaultScenario.js';
import { OBJECT_DEFS } from '../src/config/objectCatalog.js';

const starter = () => {
  const world = new World(new THREE.Scene());
  world.wallManager = new WallManager(world.scene, world.tilemap);
  world.wallManager.restore(DEFAULT_HOUSE_WALLS);
  const rooms = new RoomDetector(world.tilemap, world.wallManager, DEFAULT_HOUSE_ROOMS);
  rooms.analyse();
  return { world, rooms };
};

describe('wall cutaway', () => {
  const SIDES = [CUT.north, CUT.south, CUT.west, CUT.east];

  it('lowers the two near sides and keeps the two far ones, in all four rotations', () => {
    for (let q = 0; q < 4; q++) {
      const angle = -Math.PI / 4 + q * Math.PI / 2;
      const up = SIDES.filter(s => cutHeight(s, angle) >= WALL_H);
      const down = SIDES.filter(s => cutHeight(s, angle) < 1);
      expect(up).toHaveLength(2);
      expect(down).toHaveLength(2);
    }
  });

  it('never leaves a wall standing between the camera and the rooms, at any angle', () => {
    const normals = { [CUT.north]: [0, -1], [CUT.south]: [0, 1], [CUT.west]: [-1, 0], [CUT.east]: [1, 0] };
    for (let a = 0; a < Math.PI * 2; a += 0.05) {
      for (const side of SIDES) {
        const facing = normals[side][0] * Math.cos(a) + normals[side][1] * Math.sin(a);
        if (facing > 0.31) expect(cutHeight(side, a)).toBeLessThan(1);
        if (facing < 0) expect(cutHeight(side, a)).toBeGreaterThanOrEqual(WALL_H);
      }
    }
  });

  it('moves continuously while orbiting, so walls slide instead of popping', () => {
    for (const side of [...SIDES, CUT.alongX, CUT.alongZ]) {
      for (let a = 0; a < Math.PI * 2; a += 0.01) {
        const step = Math.abs(Math.min(WALL_H, cutHeight(side, a)) - Math.min(WALL_H, cutHeight(side, a + 0.01)));
        expect(step).toBeLessThan(0.12);
      }
    }
  });

  it('raises everything on request', () => {
    for (const side of SIDES) expect(cutHeight(side, 0.3, { wallsUp: true })).toBeGreaterThanOrEqual(WALL_H);
  });
});

describe('house shell', () => {
  it('floors each room by its identity, including the tiles under furniture', () => {
    const { world, rooms } = starter();
    const finish = new HouseShell(new THREE.Scene(), world)._finishes(rooms);
    expect(finish(2, 3).floor).toBe('tile');       // kitchen
    expect(finish(1, 1).floor).toBe('tile');       // …under the fridge
    expect(finish(9, 12).floor).toBe('tile');      // bathroom
    expect(finish(2, 10).floor).toBe('carpet');    // bedroom
    expect(finish(12, 4).floor).toBe('parquet');   // living
    expect(finish(5, 7).floor).toBe('parquet');    // hall
  });

  it('builds a handful of opaque meshes and none of them can take a click', () => {
    const { world, rooms } = starter();
    const scene = new THREE.Scene();
    const shell = new HouseShell(scene, world);
    shell.update(0.1, -Math.PI / 4, rooms);
    let solid = 0;
    shell._group.traverse(o => {
      if (!o.isMesh) return;
      const hits = [];
      o.raycast(new THREE.Raycaster(new THREE.Vector3(8, 20, 8), new THREE.Vector3(0, -1, 0)), hits);
      expect(hits).toHaveLength(0);
      if (!o.material.transparent) solid++;
    });
    expect(solid).toBeLessThan(40);
  });

  it('rebuilds when a wall changes and not when rooms are merely re-detected', () => {
    const { world, rooms } = starter();
    const shell = new HouseShell(new THREE.Scene(), world);
    shell.update(0.1, 0, rooms);
    expect(shell.version).toBe(1);
    shell.invalidate(); shell.update(0.1, 0, rooms);
    expect(shell.version).toBe(1);
    world.wallManager.placeWall(10, 3, 11, 3);
    shell.invalidate(); shell.update(0.1, 0, rooms);
    expect(shell.version).toBe(2);
  });
});

describe('light field', () => {
  it('stops at walls and passes doorways', () => {
    const { world } = starter();
    const open = (a, b, c, d) => world.wallManager.isPassable(a, b, c, d);
    expect(hasLineOfSight(8, 4, 12, 4, open)).toBe(true);     // across the living room
    expect(hasLineOfSight(5, 7, 9, 7, open)).toBe(false);     // hall → living, through the wall
    expect(hasLineOfSight(6, 4, 9, 4, open)).toBe(true);      // hall → living, through the door at z=4
  });

  it('lights the room a lamp is in and shades the foot of its walls', () => {
    const { world } = starter();
    const field = new LightField(world);
    field.rebuild();
    const { data, width } = VIEW.uField.value.image;
    const at = (x, z) => {
      const i = (Math.floor((z + 0.5) * 8) * width + Math.floor((x + 0.5) * 8)) * 4;
      return { light: data[i], occ: data[i + 3] };
    };
    expect(at(11, 5).light).toBeGreaterThan(at(8, 8).light);    // under the lamp vs far corner
    expect(at(12, 3).occ).toBeGreaterThan(at(12, 0.56).occ);    // open floor vs wall base
  });
});

describe('geometry', () => {
  it('softBox is closed, faces outward and keeps its size', () => {
    const g = softBox(1, 0.6, 0.4, 0.05);
    g.computeBoundingBox();
    const s = g.boundingBox.getSize(new THREE.Vector3());
    expect([s.x, s.y, s.z].map(v => +v.toFixed(5))).toEqual([1, 0.6, 0.4]);
    const p = g.attributes.position, idx = g.index, a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
    const edges = new Map();
    for (let i = 0; i < idx.count; i += 3) {
      a.fromBufferAttribute(p, idx.getX(i)); b.fromBufferAttribute(p, idx.getX(i + 1)); c.fromBufferAttribute(p, idx.getX(i + 2));
      const n = b.clone().sub(a).cross(c.clone().sub(a));
      expect(n.dot(a.clone().add(b).add(c))).toBeGreaterThan(0);
      const k = [a, b, c].map(v => v.toArray().map(x => x.toFixed(4)).join());
      for (const [u, v] of [[0, 1], [1, 2], [2, 0]]) {
        const e = [k[u], k[v]].sort().join('|');
        edges.set(e, (edges.get(e) ?? 0) + 1);
      }
    }
    expect([...edges.values()].every(n => n === 2)).toBe(true);
  });

  it('a sagging cushion is lower in the middle', () => {
    const top = (g) => {
      const p = g.attributes.position;
      let y = -9;
      for (let i = 0; i < p.count; i++) if (Math.hypot(p.getX(i), p.getZ(i)) < 0.12) y = Math.max(y, p.getY(i));
      return y;
    };
    expect(top(cushion(1, 0.4, 1, { sag: 0.4 }))).toBeLessThan(top(cushion(1, 0.4, 1)));
  });

  it('a batch gives one mesh per surface class and world-sized UVs', () => {
    const g = new Batch().box('wood', 0xffffff, 1, 1, 1, 0, 0, 0).box('wood', 0xff0000, 1, 1, 1, 5, 0, 0).box('metal', 0, 1, 1, 1, 0, 2, 0).build();
    expect(g.children.map(m => m.name).sort()).toEqual(['metal', 'wood']);
    const uv = g.children.find(m => m.name === 'wood').geometry.attributes.uv;
    let max = -Infinity;
    for (let i = 0; i < uv.count; i++) max = Math.max(max, uv.getX(i));
    expect(max).toBeCloseTo(5.5 / SURFACES.wood.size, 1);
  });

  it('every object stays within its tile sideways and uses only known surfaces', () => {
    for (const def of OBJECT_DEFS) {
      const mesh = FurnitureMeshFactory.build(def.id, def.color);
      const box = new THREE.Box3().setFromObject(mesh);
      expect(box.max.x, def.id).toBeLessThan(0.56);
      expect(box.min.x, def.id).toBeGreaterThan(-0.56);
      // A bed also has a long version, shown only where the tile behind is free.
      expect(box.min.z, def.id).toBeGreaterThan(def.id === 'bed' ? -1.1 : -0.56);
      expect(box.max.z, def.id).toBeLessThan(0.75);
      expect(box.min.y, def.id).toBeGreaterThan(-0.05);
      mesh.traverse(o => { if (o.isMesh && o.name) expect(Object.keys(SURFACES)).toContain(o.name); });
    }
  });
});

describe('one light model', () => {
  it('adds exactly two lights to the scene', () => {
    const scene = new THREE.Scene();
    new DayNightCycle(scene);
    expect(scene.children.filter(o => o.isLight).map(o => o.type).sort()).toEqual(['DirectionalLight', 'HemisphereLight']);
  });

  it('swaps sun and moon only while the light is out', () => {
    const cycle = new DayNightCycle(new THREE.Scene());
    let prev = keyDirection(0);
    for (let t = 0; t < 1; t += 0.001) {
      const dir = keyDirection(t);
      if (dir.angleTo(prev) > 0.2) {
        cycle.time = t; cycle._apply();
        expect(cycle._sun.intensity).toBeLessThan(0.08);
      }
      prev = dir.clone();
    }
  });

  it('overcast weather dims the sun without adding a light', () => {
    const scene = new THREE.Scene();
    const cycle = new DayNightCycle(scene);
    cycle.time = 0.5; cycle._apply();
    const clear = cycle._sun.intensity;
    cycle.setWeather('stormy', 1);
    expect(cycle._sun.intensity).toBeLessThan(clear * 0.3);
    expect(scene.children.filter(o => o.isLight)).toHaveLength(2);
  });
});

describe('quality tiers', () => {
  it('maps measured time to a tier and survives a failed measurement', () => {
    expect(tierForFrameMs(4)).toBe('high');
    expect(tierForFrameMs(15)).toBe('medium');
    expect(tierForFrameMs(80)).toBe('low');
    expect(tierForFrameMs(NaN)).toBe('medium');
  });

  it('caps the pixel ratio on a 3× phone', () => {
    expect(pixelRatioFor(TIERS.high, 3)).toBe(2);
    expect(pixelRatioFor(TIERS.medium, 3)).toBe(1.75);
    expect(pixelRatioFor(TIERS.medium, 1)).toBe(1);
  });

  it('only ever steps the pixel ratio down, and stops at 1', () => {
    const seen = [];
    const gov = createFrameGovernor({ ratio: 1.75, onChange: r => seen.push(r), windowFrames: 5 });
    for (let i = 0; i < 100; i++) gov.sample(90);
    for (let i = 0; i < 100; i++) gov.sample(8);
    expect(seen).toEqual([1.5, 1.25, 1]);
  });
});

describe('emitters, light shafts and the mirror', () => {
  it('blooms nothing by day and everything in the inventory at night', () => {
    for (const kind of Object.keys(EMITTERS)) {
      expect(bloomAmount(kind, 0)).toBe(0);
      expect(bloomAmount(kind, 1)).toBeGreaterThan(0);
    }
  });

  it('places every emitter where its mesh stands, after three.js updates the scene', () => {
    const glow = new Glow(new THREE.Scene(), { bloom: true });
    const lamp = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial());
    lamp.userData.glow = 'lamp';
    const room = new THREE.Group().add(lamp, new THREE.Mesh());
    room.position.set(5, 1, 7);
    room.updateMatrixWorld(true);
    glow.collect([room]);
    expect(glow.inventory()).toEqual({ lamp: 1 });
    const renderer = {
      info: {}, getDrawingBufferSize: v => v.set(400, 200), setRenderTarget() {}, setClearColor() {}, clear() {},
      render: scene => scene.updateMatrixWorld(),
    };
    glow.after(renderer, new THREE.Camera(), 1);
    expect(new THREE.Vector3().setFromMatrixPosition(glow._sources[0].proxy.matrixWorld).toArray()).toEqual([5, 1, 7]);
  });

  it('has shafts at a low sun and none at noon or at night', () => {
    const low = keyDirection(0.305).y;
    expect(shaftStrength(low, 1)).toBeGreaterThan(0.5);
    expect(shaftStrength(keyDirection(0.5).y, 1)).toBe(0);
    expect(shaftStrength(low, 0)).toBe(0);
  });

  it('draws the mirror only while its wall stands, cropped to the glass', () => {
    const mirror = new Mirror(TIERS.high);
    mirror.place({ x: 9, y: 1.5, z: 14.5, yaw: Math.PI, w: 1, h: 1, side: CUT.south });
    const camera = new THREE.OrthographicCamera(-8, 8, 8, -8, 0.1, 100);
    camera.position.set(9, 10, 0); camera.lookAt(9, 0, 14); camera.updateMatrixWorld();
    const calls = [];
    const renderer = { shadowMap: {}, setRenderTarget() {}, render: (_s, c) => calls.push(c) };
    expect(mirror.update(renderer, new THREE.Scene(), camera, false, true)).toBe(false);
    expect(mirror.update(renderer, new THREE.Scene(), camera, true, true)).toBe(true);
    // A Sim's height in front of the glass lands inside the picture the mirror draws.
    const seen = new THREE.Vector3(9, 1.5, 14.4).project(calls[0]);
    expect(Math.abs(seen.x)).toBeLessThan(1);
    expect(Math.abs(seen.y)).toBeLessThan(1);
  });
});

describe('a tier the device cannot sustain', () => {
  afterEach(() => vi.unstubAllGlobals());
  const storage = () => { const d = {}; return { getItem: k => d[k] ?? null, setItem: (k, v) => { d[k] = v; }, removeItem: k => { delete d[k]; } }; };
  const renderer = { getContext: () => ({ readPixels() {} }) };

  it('is found out on the real scene, but one slow frame is forgiven', () => {
    let clock = 0, i = 0;
    vi.stubGlobal('performance', { now: () => clock });
    const run = costs => { i = 0; return tooSlow(renderer, () => { clock += costs[i++]; }); };
    expect(run([900, 300, 280, 310])).toBe(true);
    expect(run([900, 300, 12, 12])).toBe(false);
  });

  it('is remembered one step down, for a week, until the player chooses', () => {
    vi.stubGlobal('localStorage', storage());
    expect(lowerCeiling('low')).toBe(false);
    expect(lowerCeiling('high', 1000)).toBe(true);
    expect(qualityCeiling(1000)).toBe('medium');
    expect(qualityCeiling(1000 + 8 * 86400e3)).toBeNull();
    saveQuality('auto');
    expect(qualityCeiling(1000)).toBeNull();
  });

  it('does not restart the page when nothing can be stored', () => {
    vi.stubGlobal('localStorage', { getItem: () => null, setItem() { throw new Error('private'); } });
    expect(lowerCeiling('high')).toBe(false);
  });
});
