import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { Sim } from '../src/entities/Sim.js';
import { WallManager } from '../src/world/WallManager.js';
import { TileMap } from '../src/world/TileMap.js';
import { RIG, STAGES, ELDER_HAIR } from '../src/entities/SimBody.js';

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

    expect(sim._figure.scale.y).toBeCloseTo(STAGES.teen.height, 4);
    sim.setLifeStage('elder');
    expect(sim._figure.scale.y).toBeCloseTo(STAGES.elder.height, 4);
    expect(sim._upper.rotation.x, 'elders stoop').toBeGreaterThan(0);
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
    // The body casts a real shadow; markers floating around it never do.
    sim._figure.traverse(node => { if (node.isMesh) expect(node.castShadow).toBe(true); });
    plumbob.traverse(node => { if (node.isMesh) expect(node.castShadow).toBe(false); });

    const saved = sim.serialise();
    expect(saved.gender).toBe('♀ Female');
    expect(saved.appearance).toEqual({ skinTone: 0xc68642, hairColor: 0x22150d, lifeStage: 'elder' });
    sim.brain.destroy();
  });
});

/**
 * The three adult-ish stages used to differ only by a uniform scale (teen 0.88,
 * young adult 1.00, adult 1.04), which at game zoom is the same person at
 * slightly different sizes. Age has to read through shape, so these assertions
 * measure the actual figure rather than the numbers that produce it.
 */
describe('life stages are visually distinguishable', () => {
  const measure = (stage) => {
    const sim = new Sim(
      new THREE.Scene(), makeWorld(), null, 'Age', 0x336699, {}, `sim_${stage}`,
      '♂ Male', { lifeStage: stage },
    );
    sim.setLifeStage(stage);
    sim.mesh.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(sim._figure);
    const out = {
      height: box.max.y - box.min.y,
      width: box.max.x - box.min.x,
      hair: sim._hairMat.color.getHex(),
      stoop: sim._upper.rotation.x,
    };
    sim.brain.destroy();
    return out;
  };

  it('is roughly six heads tall, not four', () => {
    expect(RIG.total / (RIG.headR * 2)).toBeGreaterThan(5);
  });

  it('makes a teen shorter and slighter than a young adult', () => {
    const teen = measure('teen');
    const ya = measure('youngAdult');
    expect(teen.height).toBeLessThan(ya.height * 0.96);
    expect(teen.width).toBeLessThan(ya.width * 0.95);
  });

  it('tells an adult from a young adult by build, since their heights match', () => {
    const ya = measure('youngAdult');
    const adult = measure('adult');
    // Same stature within 3%…
    expect(Math.abs(adult.height - ya.height) / ya.height).toBeLessThan(0.03);
    // …so the shoulders have to carry the difference.
    expect(adult.width).toBeGreaterThan(ya.width * 1.08);
  });

  it('gives every stage from child to elder a distinct silhouette', () => {
    const stages = ['child', 'teen', 'youngAdult', 'adult', 'elder'];
    const shapes = stages.map(measure);
    for (let i = 0; i < shapes.length; i++) {
      for (let j = i + 1; j < shapes.length; j++) {
        const differs = Math.abs(shapes[i].height - shapes[j].height) > 0.04
          || Math.abs(shapes[i].width - shapes[j].width) > 0.04;
        expect(differs, `${stages[i]} and ${stages[j]} look the same`).toBe(true);
      }
    }
  });

  it('greys an elder\'s hair and restores it if they somehow un-age', () => {
    const sim = new Sim(
      new THREE.Scene(), makeWorld(), null, 'Nonna', 0x336699, {}, 'sim_grey',
      '♀ Female', { hairColor: 0x22150d, lifeStage: 'adult' },
    );
    expect(sim._hairMat.color.getHex()).toBe(0x22150d);
    sim.setLifeStage('elder');
    expect(sim._hairMat.color.getHex()).toBe(ELDER_HAIR);
    sim.setLifeStage('adult');
    expect(sim._hairMat.color.getHex()).toBe(0x22150d);
    sim.brain.destroy();
  });
});

describe('interior wall presentation', () => {
  it('hands the drawing to HouseShell without changing collision', () => {
    const wm = new WallManager(new THREE.Scene(), new TileMap(6, 6));
    expect(wm.placeWall(2, 2, 3, 2)).toBe(true);
    const [{ mesh }] = wm._edges.values();
    // Opaque: the cutaway replaced see-through walls, so nothing needs sorting.
    expect(mesh.material.transparent).toBe(false);
    wm.hideSlabs();
    expect(mesh.visible).toBe(false);
    expect(wm.isPassable(2, 2, 3, 2)).toBe(false);
  });
});
