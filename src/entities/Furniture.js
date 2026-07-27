import * as THREE                from 'three';
import { ObjectRegistry }       from '../systems/ObjectRegistry.js';
import { FurnitureMeshFactory, addSocialRing } from './FurnitureMeshFactory.js';
import { makeShadowBlob }       from '../world/procTextures.js';
import { bus }                  from '../core/EventBus.js';

// Reused across every Furniture construction (no per-object Box3 allocation).
const _bounds = new THREE.Box3();
let _instanceSequence = 0;

const WEAR_BY_ID = {
  fridge: 1.8,
  stove: 1.8,
  oven: 1.8,
  toilet: 1.4,
  shower: 1.4,
  sink: 1.4,
  tv: 1.25,
  treadmill: 1.25,
  workbench: 1.25,
  bed: 0.7,
};

function nextInstanceId(savedId = null) {
  const match = /^furniture:(\d+)$/.exec(String(savedId ?? ''));
  if (match) _instanceSequence = Math.max(_instanceSequence, Number(match[1]));
  return savedId || `furniture:${++_instanceSequence}`;
}

export class Furniture {
  constructor({
    id, gx, gz, rot, color, needTarget, restoreRate, social, affordances,
    functionTags, category, roomTags, label, instanceId, condition = 100,
    broken = false, uses = 0,
  }) {
    this.id          = id;
    this.instanceId  = nextInstanceId(instanceId);
    this.gx          = gx;
    this.gz          = gz;
    // Quarter turns clockwise about Y. Meshes are modelled facing +z, so `rot`
    // is what lets an object stand against a wall and still face into the room.
    this.rot         = ((Math.round(rot ?? 0) % 4) + 4) % 4;
    this.color       = color;
    this.needTarget  = needTarget;
    this.restoreRate = restoreRate;
    this.inUse       = false;
    this.social      = social ?? false;

    const def = ObjectRegistry.get(id);
    this.label        = label        ?? def?.label        ?? id;
    this.functionTags = functionTags ?? def?.functionTags ?? [];
    this.category     = category     ?? def?.category     ?? null;
    this.roomTags     = roomTags     ?? def?.roomTags     ?? [];
    this.condition    = Math.max(0, Math.min(100, Number(condition) || 0));
    this.broken       = !!broken || this.condition <= 0;
    this.uses         = Math.max(0, Number(uses) || 0);
    this.wearPerUse   = Math.max(0.05, Number(def?.wearPerUse) || WEAR_BY_ID[id] || 0.55);
    this.repairCost   = Math.max(25, Math.min(250, Math.round((def?.price ?? def?.cost ?? 300) * 0.12)));
    this._onUse       = def?.onUse || null;
    // Ceiling/wall-mounted fixtures do not occupy their floor tile — see World._addFurniture.
    this.overhead     = !!def?.overhead;
    // Body pose a Sim adopts while using this object (see SimPose.js).
    this.pose         = def?.pose ?? null;
    this._affordances = affordances || def?.affordances || null;

    // Build procedural mesh (needTarget gives crafted objects a shape by type)
    this.mesh = FurnitureMeshFactory.build(id, color, this.needTarget);

    // Furniture is indoors. Disabling shadow participation avoids dark pools
    // inside rooms and removes a large amount of unnecessary shadow-map work.
    this.mesh.traverse?.(part => {
      if (!part.isMesh) return;
      part.castShadow = false;
      part.receiveShadow = false;
    });

    // …which is exactly why each object needs a fake contact shadow: sized from
    // its own footprint so a lamp gets a small blob and a bed a large one.
    // …except for overhead fixtures: a dark pool on the floor under a lamp is
    // exactly backwards, and there is no contact to shade.
    if (!this.overhead) this._addContactShadow();

    // Social gold ring
    if (this.social) addSocialRing(this.mesh);

    this.mesh.position.set(gx, 0, gz);
    this.mesh.rotation.y = this.frontYaw;
    this.mesh.userData.furnitureInstanceId = this.instanceId;
    this.mesh.userData.broken = this.broken;
  }

  /**
   * Unit tile offset from this object to the tile it is used from — the
   * direction its front faces once `rot` is applied (+z at rot 0).
   * @returns {{dx: number, dz: number}}
   */
  facing() {
    switch (this.rot) {
      case 1:  return { dx: 1,  dz: 0 };
      case 2:  return { dx: 0,  dz: -1 };
      case 3:  return { dx: -1, dz: 0 };
      default: return { dx: 0,  dz: 1 };
    }
  }

  /** Yaw a Sim takes to face the same way this object does. */
  get frontYaw() { return this.rot * Math.PI / 2; }

  /** Soft fake shadow sized from the object's own footprint. */
  _addContactShadow() {
    _bounds.setFromObject(this.mesh);
    // 1.7× the footprint so the blob reads *around* the object, not only under it.
    const w = Math.min(1.8, Math.max(0.6, (_bounds.max.x - _bounds.min.x) * 1.7));
    const d = Math.min(1.8, Math.max(0.6, (_bounds.max.z - _bounds.min.z) * 1.7));
    const blob = makeShadowBlob(w, d);
    if (blob) {
      blob.position.x = (_bounds.max.x + _bounds.min.x) / 2;
      blob.position.z = (_bounds.max.z + _bounds.min.z) / 2;
      this.mesh.add(blob);
    }
  }

  onUseTick(sim, dt) {
    if (this._onUse) this._onUse(sim, this, dt);
  }

  applyWear(amount = this.wearPerUse, { simId = null, source = 'use' } = {}) {
    if (this.broken) return false;
    const before = this.condition;
    this.uses += 1;
    this.condition = Math.max(0, this.condition - Math.max(0, Number(amount) || 0));
    bus.emit('household:objectWorn', {
      instanceId: this.instanceId,
      objectId: this.id,
      label: this.label,
      simId,
      source,
      conditionBefore: before,
      conditionAfter: this.condition,
      uses: this.uses,
    });
    if (this.condition > 0) return false;
    this.broken = true;
    this.inUse = false;
    this.reservedBy = null;
    this.mesh.userData.broken = true;
    bus.emit('household:objectBroken', {
      instanceId: this.instanceId,
      objectId: this.id,
      label: this.label,
      simId,
      source,
      gx: this.gx,
      gz: this.gz,
      conditionBefore: before,
      conditionAfter: this.condition,
      uses: this.uses,
      repairCost: this.repairCost,
    });
    return true;
  }

  repair({ simId = null, taskId = null, cost = this.repairCost } = {}) {
    if (!this.broken) return false;
    const before = this.condition;
    this.condition = 100;
    this.broken = false;
    this.mesh.userData.broken = false;
    bus.emit('household:objectRepaired', {
      instanceId: this.instanceId,
      objectId: this.id,
      label: this.label,
      simId,
      taskId,
      cost,
      conditionBefore: before,
      conditionAfter: this.condition,
      uses: this.uses,
    });
    return true;
  }

  getAffordancesFor(_sim, { ignoreAvailability = false } = {}) {
    if (this.broken || (!ignoreAvailability && (this.inUse || this.reservedBy))) return [];
    if (this._affordances?.length) {
      return this._affordances.map(a => ({
        targetType : 'furniture',
        target     : this,
        verb       : a.verb || `use_${this.id}`,
        label      : a.label || this.id,
        utility    : { ...(a.utility || {}) },
        duration   : a.duration ?? 5,
        requirements: a.requirements || {},
        skillGain  : a.skillGain ?? false,
      }));
    }
    return [{
      targetType  : 'furniture',
      target      : this,
      verb        : `use_${this.id}`,
      label       : this.id,
      utility     : { [this.needTarget]: this.restoreRate },
      duration    : 6,
      requirements: {},
    }];
  }
}
