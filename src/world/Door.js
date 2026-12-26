import * as THREE from 'three';
import { bus } from '../core/EventBus.js';
import { Batch } from './geometry.js';

/**
 * Door — occupies one tile, toggles between open/closed.
 * When closed: tile is WALL (blocks pathfinding).
 * When open:   tile is FLOOR (walkable).
 * Sims auto-open doors via DoorManager when a path crosses a door tile.
 */
export const DOOR_STATE = { CLOSED: 'closed', OPEN: 'open', OPENING: 'opening', CLOSING: 'closing' };

const ANIM_DURATION = 0.35; // seconds

export class Door {
  /**
   * @param {{gx:number, gz:number, axis?:'x'|'z', inset?:number}} opts
   *   axis: 'z' = the door is in a wall facing north/south (the leaf runs along
   *   x), 'x' = in a wall facing east/west. inset: from the tile's centre to the
   *   middle of the wall it hangs in — walls are drawn thinner than their tile.
   */
  constructor({ gx, gz, axis = 'z', inset = 0 }) {
    this.gx   = gx;
    this.gz   = gz;
    this.axis = axis;
    this.state = DOOR_STATE.CLOSED;
    this._anim = 0;

    // Only the leaf is here; the surround belongs to the wall (HouseShell).
    const leaf = new Batch({ indoor: true });
    const W = 0.92, H = 1.94, green = 0x3f6b5c;
    leaf.box('trim', green, W, H, 0.05, W / 2, H / 2, 0);
    for (const y of [0.52, 1.36]) for (const x of [0.27, 0.65]) {
      leaf.box('trim', 0x4c7c6b, 0.28, y > 1 ? 0.78 : 0.66, 0.07, x, y, 0);
    }
    leaf.ball('metal', 0xd9b765, 0.035, 0.84, 0.98, 0.06, { seg: 10 });
    leaf.ball('metal', 0xd9b765, 0.035, 0.84, 0.98, -0.06, { seg: 10 });
    const pivot = leaf.build(new THREE.Group());
    pivot.position.x = -0.46;
    this._pivot = pivot;
    this.mesh = new THREE.Group();
    this.mesh.add(pivot);
    if (axis === 'x') this.mesh.rotation.y = Math.PI / 2;
    this.mesh.position.set(gx + (axis === 'x' ? inset : 0), 0, gz + (axis === 'z' ? inset : 0));
  }

  /** Open or close the door */
  toggle() {
    if (this.state === DOOR_STATE.OPEN || this.state === DOOR_STATE.OPENING) {
      this.state = DOOR_STATE.CLOSING;
    } else {
      this.state = DOOR_STATE.OPENING;
      bus.emit('door:opening', { gx: this.gx, gz: this.gz });
    }
    this._anim = 0;
  }

  open()  { if (this.state !== DOOR_STATE.OPEN)   this.toggle(); }
  close() { if (this.state !== DOOR_STATE.CLOSED) this.toggle(); }

  get isOpen()   { return this.state === DOOR_STATE.OPEN; }
  get isWalkable() { return this.state === DOOR_STATE.OPEN || this.state === DOOR_STATE.OPENING; }

  update(dt) {
    if (this.state === DOOR_STATE.OPEN || this.state === DOOR_STATE.CLOSED) return;
    this._anim = Math.min(1, this._anim + dt / ANIM_DURATION);
    const eased = 1 - Math.pow(1 - this._anim, 3);
    const targetAngle = (this.state === DOOR_STATE.OPENING ? -Math.PI / 2 : 0);
    const startAngle  = (this.state === DOOR_STATE.OPENING ? 0 : -Math.PI / 2);
    this._pivot.rotation.y = startAngle + (targetAngle - startAngle) * eased;
    if (this._anim >= 1) {
      this.state = this.state === DOOR_STATE.OPENING ? DOOR_STATE.OPEN : DOOR_STATE.CLOSED;
      if (this.state === DOOR_STATE.CLOSED) bus.emit('door:closed', { gx: this.gx, gz: this.gz });
    }
  }
}
