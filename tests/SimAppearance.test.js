import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { Sim } from '../src/entities/Sim.js';
import { WallManager } from '../src/world/WallManager.js';
import { TileMap } from '../src/world/TileMap.js';

function makeWorld() {
  return {
    reserveCell: () => true,
    isCellOccupied: () => false,
    isCellReserved: () => false,
  };
}

describe('Sim visual identity', () => {
  it('persists appearance and visibly rescales for life stages', () => {
    const sim = new Sim(
      new THREE.Scene(), makeWorld(), null, 'Mina', 0x336699, {}, 'sim_visual',
      '♀ Female', { skinTone: 0xc68642, hairColor: 0x22150d, lifeStage: 'teen' },
    );

    expect(sim._figure.scale.y).toBeCloseTo(0.88);
    sim.setLifeStage('elder');
    expect(sim._figure.scale.y).toBeCloseTo(0.94);
    expect(sim._figure.rotation.z).not.toBe(0);
    expect(sim.mesh.getObjectByName('sim-figure')).toBe(sim._figure);
    const plumbob = sim.mesh.getObjectByName('sim-selection-plumbob');
    expect(plumbob.visible).toBe(false);
    sim.setSelected(true);
    expect(plumbob.visible).toBe(true);
    const markerY = plumbob.position.y;
    sim._updateSelectionMarker(0.05);
    expect(plumbob.position.y).not.toBe(markerY);
    sim.setSelected(false);
    expect(plumbob.visible).toBe(false);
    sim.mesh.traverse(node => {
      if (node.isMesh) expect(node.castShadow).toBe(false);
    });

    const saved = sim.serialise();
    expect(saved.gender).toBe('♀ Female');
    expect(saved.appearance).toEqual({ skinTone: 0xc68642, hairColor: 0x22150d, lifeStage: 'elder' });
    sim.brain.destroy();
  });
});

describe('interior wall presentation', () => {
  it('uses translucent, shadow-free walls without changing collision', () => {
    const wm = new WallManager(new THREE.Scene(), new TileMap(6, 6));
    expect(wm.placeWall(2, 2, 3, 2)).toBe(true);
    const [{ mesh }] = wm._edges.values();
    expect(mesh.material.transparent).toBe(true);
    expect(mesh.material.opacity).toBeLessThan(0.5);
    expect(mesh.material.depthWrite).toBe(false);
    expect(mesh.castShadow).toBe(false);
    expect(mesh.receiveShadow).toBe(false);
    expect(wm.isPassable(2, 2, 3, 2)).toBe(false);
  });
});
