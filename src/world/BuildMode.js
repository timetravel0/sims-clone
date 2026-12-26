import * as THREE from 'three';
import { ObjectRegistry } from '../systems/ObjectRegistry.js';
import { bus } from '../core/EventBus.js';
import { Logger } from '../utils/Logger.js';
import { budgetSystem } from '../systems/BudgetSystem.js';

// Re-export catalog derived from registry for UI
export const FURNITURE_CATALOG = () => ObjectRegistry.all();

export class BuildMode {
  constructor(world, scene, renderer, camera) {
    this._world    = world;
    this._scene    = scene;
    this._renderer = renderer;
    this._camera   = camera;
    this.active    = false;
    this._selected = null;
    this._ghost    = null;
    this._raycaster = new THREE.Raycaster();
    this._mouse     = new THREE.Vector2();
    /** Quarter turns applied to the next object placed (R cycles it). */
    this._rot       = 0;
    renderer.domElement.addEventListener('mousemove', this._onMouseMove.bind(this));
    // Furniture has a front (Furniture.facing) and the starter home uses it, so
    // the player needs the same control or everything they buy faces +z and ends
    // up staring into a wall.
    globalThis.addEventListener?.('keydown', (e) => {
      if (!this.active || !this._selected) return;
      if (e.target?.tagName === 'INPUT' || e.target?.tagName === 'TEXTAREA') return;
      if (e.key !== 'r' && e.key !== 'R') return;
      this.rotateSelection();
    });
  }

  /** Cycles the pending placement rotation and updates the preview. */
  rotateSelection() {
    this._rot = (this._rot + 1) % 4;
    if (this._ghost) this._ghost.rotation.y = this._rot * Math.PI / 2;
    bus.emit('buildMode:rotated', { rot: this._rot });
    return this._rot;
  }

  setActive(on) {
    this.active = on;
    if (!on && this._ghost) { this._scene.remove(this._ghost); this._ghost = null; }
    bus.emit('buildMode:changed', { active: on });
  }

  selectCatalogItem(item) {
    this._selected = item;
    if (this._ghost) this._scene.remove(this._ghost);
    // The ghost carries a nose on its +z face so the placement rotation is
    // visible before committing — a plain box gives no clue which way it faces.
    const ghost = new THREE.Group();
    const mat = new THREE.MeshStandardMaterial({ color: item.color, transparent: true, opacity: 0.55 });
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.6, 0.8), mat);
    const nose = new THREE.Mesh(
      new THREE.BoxGeometry(0.26, 0.1, 0.18),
      new THREE.MeshStandardMaterial({ color: 0xffffff, transparent: true, opacity: 0.75 }),
    );
    nose.position.set(0, -0.22, 0.44);
    ghost.add(body, nose);
    ghost.rotation.y = this._rot * Math.PI / 2;
    this._ghost = ghost;
    this._scene.add(this._ghost);
  }

  _onMouseMove(e) {
    if (!this.active || !this._ghost) return;
    const rect = this._renderer.domElement.getBoundingClientRect();
    this._mouse.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    this._mouse.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    this._raycaster.setFromCamera(this._mouse, this._camera.camera);
    const hits = this._raycaster.intersectObjects(this._world.groundMeshes);
    if (hits.length > 0) {
      const p = hits[0].point;
      const gx = Math.round(p.x), gz = Math.round(p.z);
      this._ghost.position.set(gx, 0.3, gz);
      const ok = this._world.canPlaceAt(gx, gz, this._selected.id);
      const tint = ok ? this._selected.color : 0xff4444;
      this._ghost.children[0]?.material.color.set(tint);
    }
  }

  handleClick(e) {
    if (!this._selected) return;
    const rect = this._renderer.domElement.getBoundingClientRect();
    this._mouse.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    this._mouse.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    this._raycaster.setFromCamera(this._mouse, this._camera.camera);
    const hits = this._raycaster.intersectObjects(this._world.groundMeshes);
    if (hits.length > 0) {
      const p = hits[0].point;
      const gx = Math.round(p.x), gz = Math.round(p.z);
      if (!this._world.canPlaceAt(gx, gz, this._selected.id)) { Logger.warn(`[Build] Cannot place at (${gx},${gz})`); return; }
      const price = this._selected.price ?? 0;
      // Mirrors BuildModeWalls: debit before placing, matching wall/door cost
      // handling. World.placeFurniture() itself stays free of budget concerns
      // since it's also used to lay out the starter home's default furniture.
      if (price > 0 && !budgetSystem.debit(price, 'furniture', { id: this._selected.id })) {
        Logger.warn(`[Build] Cannot afford ${this._selected.id} (§${price})`);
        return;
      }
      const ok = this._world.placeFurniture({ ...this._selected, gx, gz, rot: this._rot });
      if (ok) Logger.info(`[Build] Placed ${this._selected.id} at (${gx},${gz})`);
      else {
        Logger.warn(`[Build] Cannot place at (${gx},${gz})`);
        if (price > 0) budgetSystem.sellRefund(price);
      }
    }
  }
}
