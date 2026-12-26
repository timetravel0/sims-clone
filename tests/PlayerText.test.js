import { describe, it, expect } from 'vitest';
import { actionText, clockText, money, signed, tidy, objectName } from '../src/ui/text.js';
import { framingZoom, IsometricCamera } from '../src/world/IsometricCamera.js';
import { isLocalPage } from '../src/utils/localPage.js';

describe('text the player reads', () => {
  it('translates internal action labels', () => {
    expect(actionText('WalkTo(8,13)')).toBe('Walking');
    expect(actionText('Social(Ada->Bo)')).toBe('Talking with Bo');
    expect(actionText('UseObject(tv)')).toBe('Using the TV');
    expect(actionText('WaitForResource(hunger:fridge)')).toBe('Waiting for the fridge');
    expect(actionText('CookMeal')).toBe('Cooking');
    expect(actionText('Use Toilet(toilet)')).toBe('Use Toilet');
    expect(actionText('Relax(couch)')).toBe('Relax · couch');
    expect(actionText('Chat with Ada')).toBe('Chat with Ada');
    expect(actionText('HouseholdTask(some_new_task)')).toBe('Housework: some new task');
    expect(actionText(null)).toBe('');
  });

  it('never lets brackets, arrows or coordinates through', () => {
    for (const l of ['WalkTo(1,2)', 'UseObject(custom_object_4)', 'WaitForResource(fun:missing)', 'HouseholdTask(repair)', 'WalkToDoor', 'Depart']) {
      expect(actionText(l)).not.toMatch(/[()>_]|\d/);
    }
  });

  it('formats clock, money and changes', () => {
    expect(clockText(14.520000000000005)).toBe('14:31');
    expect(clockText(23.9999999)).toBe('23:59');
    expect(clockText(0)).toBe('00:00');
    expect(clockText(undefined)).toBe('00:00');
    expect(money(19285.4)).toBe('§19,285');
    expect(signed(3.6)).toBe('+4');
    expect(signed(-2.2)).toBe('−2');
  });

  it('tidies text assembled by the simulation and leaves good text alone', () => {
    expect(tidy('used toilet (moodΔ42.19926128034211)')).toBe('used toilet (mood +42)');
    expect(tidy('Sim cooked Sandwich (poor) for 2.')).toBe('Sim cooked Sandwich (poor) for 2.');
    expect(tidy('going WalkTo(3,4) now')).toBe('going Walking now');
    expect(tidy('felt need_crisis')).toBe('felt need crisis');
    expect(objectName('couch')).toBe('couch');
  });
});

describe('camera framing', () => {
  it('fits the house by height in landscape and by width on an upright phone', () => {
    expect(framingZoom(1.6)).toBeCloseTo(9.9);
    const phone = 390 / 844;
    expect(framingZoom(phone) * phone).toBeGreaterThan(8.5);    // half the house's width is visible
  });

  it('pans the ground with the finger and stays near the lot', () => {
    const cam = new IsometricCamera(1.6);
    const before = cam._target.clone();
    cam.panBy(0, 100, 900);
    expect(cam._target.distanceTo(before)).toBeGreaterThan(1);
    for (let i = 0; i < 200; i++) cam.panBy(-500, 500, 900);
    expect(Math.abs(cam._target.x)).toBeLessThan(30);
    expect(Math.abs(cam._target.z)).toBeLessThan(30);
  });

  it('keeps zoom inside a useful range on every shape of screen', () => {
    for (const aspect of [0.46, 1, 2.1]) {
      const cam = new IsometricCamera(aspect);
      for (let i = 0; i < 60; i++) cam.zoomOut();
      expect(cam._zoom).toBeLessThan(40);
      for (let i = 0; i < 60; i++) cam.zoomIn();
      expect(cam._zoom).toBeGreaterThan(2);
    }
  });
});

describe('published pages', () => {
  it('only talk to the local companion when they are local', () => {
    expect(isLocalPage('127.0.0.1')).toBe(true);
    expect(isLocalPage('sims.example.dev')).toBe(false);
  });
});
