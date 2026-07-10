import * as THREE       from 'three';
import { SimNeeds }     from './SimNeeds.js';
import { SimBrain }     from './SimBrain.js';
import { SimEmotions }  from './SimEmotions.js';
import { Pathfinder }   from '../ai/Pathfinder.js';
import { Mood }         from './Mood.js';
import { Personality }  from './Personality.js';
import { bus }          from '../core/EventBus.js';
import { GameContext }  from '../core/GameContext.js';

let _idCounter = 0;
const SPEED = 3.5;

const STAGE_SCALE = {
  baby:       { x: 0.58, y: 0.46, z: 0.58, labelY: 0.98 },
  child:      { x: 0.76, y: 0.70, z: 0.76, labelY: 1.38 },
  teen:       { x: 0.88, y: 0.88, z: 0.88, labelY: 1.68 },
  youngAdult: { x: 1.00, y: 1.00, z: 1.00, labelY: 1.90 },
  adult:      { x: 1.04, y: 1.00, z: 1.04, labelY: 1.90 },
  elder:      { x: 0.98, y: 0.94, z: 0.98, labelY: 1.80 },
};
const STAGE_LABEL = {
  baby: 'BABY', child: 'CHILD', teen: 'TEEN', youngAdult: 'YOUNG ADULT',
  adult: 'ADULT', elder: 'ELDER',
};

function genderKind(value) {
  const text = String(value ?? '').toLowerCase();
  if (text.includes('female') || text.includes('♀')) return 'female';
  if (text.includes('male') || text.includes('♂')) return 'male';
  return 'other';
}

function genderSymbol(kind) {
  return kind === 'female' ? '♀' : kind === 'male' ? '♂' : '⚧';
}

function syncCounterFromId(id) {
  const m = /^sim_(\d+)$/.exec(String(id ?? ''));
  if (m) _idCounter = Math.max(_idCounter, Number(m[1]));
}

export class Sim {
  constructor(scene, world, _bus, name = 'Sim', color = 0x4fc3f7, traits = {}, id = null, gender = null, appearance = {}) {
    this._id       = null;
    this.id        = id ?? `sim_${++_idCounter}`;
    this.name      = name;
    this.color     = color;
    this.gender    = gender;
    this.appearance = {
      skinTone: appearance.skinTone ?? 0xf1c27d,
      hairColor: appearance.hairColor ?? (genderKind(gender) === 'male' ? 0x3a2418 : 0x4a2b20),
    };
    this.lifeStage = appearance.lifeStage ?? 'youngAdult';
    this._scene    = scene;
    this._world    = world;
    this.gx        = 1;
    this.gz        = 1;
    this.worldX    = 1;
    this.worldZ    = 1;
    this.isMoving  = false;
    this._path     = [];
    this._pathTarget = null;
    this._pathBlockedTime = 0;
    this._selected = false;

    this.personality = new Personality(traits);
    this.needs       = new SimNeeds(this.personality);
    this.needs._emit = (vals) => bus.emit('simNeeds:update', { simId: this.id, values: vals });
    this.mood        = new Mood(this);
    this.emotions    = new SimEmotions(this);   // ← Sprint 1
    this.brain       = new SimBrain(this);

    this._buildMesh(color);
    this._bubble      = null;
    this._bubbleTimer = 0;

    scene.add(this.mesh);
  }

  get id() { return this._id; }

  /** Label of the action currently executing (or null when idle). */
  get currentAction() { return this.brain?._queue?._current?.label ?? null; }

  /**
   * Persistent identity is used by memory, learning, goals and relationship maps.
   * If an id is adopted after construction (load/visitor activation), rebuild the
   * brain so all per-Sim subsystems bind to the stable id instead of the temporary
   * auto-generated one.
   */
  set id(next) {
    const prev = this._id;
    this._id = next;
    syncCounterFromId(next);
    if (prev && next !== prev && this.brain) {
      this.brain.destroy?.();
      this.brain = new SimBrain(this);
    }
    if (this.needs) {
      this.needs._emit = (vals) => bus.emit('simNeeds:update', { simId: this.id, values: vals });
    }
  }

  _buildMesh(color) {
    this.mesh = new THREE.Group();
    this.mesh.userData.sim = this;
    this._figure = new THREE.Group();
    this._figure.name = 'sim-figure';
    this.mesh.add(this._figure);

    const kind = genderKind(this.gender);
    const skinMat = new THREE.MeshLambertMaterial({ color: this.appearance.skinTone });
    const hairMat = new THREE.MeshLambertMaterial({ color: this.appearance.hairColor });
    const outfitMat = new THREE.MeshLambertMaterial({ color });
    const lowerMat = new THREE.MeshLambertMaterial({ color: new THREE.Color(color).multiplyScalar(0.58) });
    const shoeMat = new THREE.MeshLambertMaterial({ color: 0x292624 });
    const add = (geometry, material, x, y, z = 0, rotationZ = 0) => {
      const part = new THREE.Mesh(geometry, material);
      part.position.set(x, y, z);
      part.rotation.z = rotationZ;
      part.castShadow = false;
      part.receiveShadow = false;
      this._figure.add(part);
      return part;
    };

    // Separated legs, shoes, torso, neck, arms and head make the silhouette
    // read as a person even at the game's normal isometric zoom.
    add(new THREE.CapsuleGeometry(0.075, 0.42, 3, 7), lowerMat, -0.10, 0.38);
    add(new THREE.CapsuleGeometry(0.075, 0.42, 3, 7), lowerMat,  0.10, 0.38);
    add(new THREE.BoxGeometry(0.16, 0.10, 0.28), shoeMat, -0.10, 0.10, 0.055);
    add(new THREE.BoxGeometry(0.16, 0.10, 0.28), shoeMat,  0.10, 0.10, 0.055);

    const shoulders = kind === 'male' ? 0.29 : kind === 'female' ? 0.25 : 0.27;
    const hips      = kind === 'female' ? 0.25 : 0.21;
    add(new THREE.CylinderGeometry(shoulders, hips, 0.58, 10), outfitMat, 0, 0.91);
    add(new THREE.CylinderGeometry(hips, hips * 0.94, 0.18, 10), lowerMat, 0, 0.57);
    add(new THREE.CylinderGeometry(0.048, 0.055, 0.48, 7), skinMat, -shoulders - 0.055, 0.90, 0, -0.08);
    add(new THREE.CylinderGeometry(0.048, 0.055, 0.48, 7), skinMat,  shoulders + 0.055, 0.90, 0,  0.08);
    add(new THREE.CylinderGeometry(0.075, 0.085, 0.10, 8), skinMat, 0, 1.245);
    add(new THREE.SphereGeometry(0.205, 12, 9), skinMat, 0, 1.43);

    // Hair silhouettes deliberately differ so gender presentation remains
    // legible without relying only on colour or the marker above the Sim.
    const crown = add(new THREE.SphereGeometry(0.215, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.56), hairMat, 0, 1.50);
    crown.scale.set(1.02, 0.86, 1.04);
    if (kind === 'female') {
      add(new THREE.SphereGeometry(0.17, 10, 8), hairMat, 0, 1.35, -0.10).scale.set(1.15, 1.45, 0.70);
      add(new THREE.CapsuleGeometry(0.045, 0.18, 3, 6), hairMat, -0.19, 1.34, 0, -0.06);
      add(new THREE.CapsuleGeometry(0.045, 0.18, 3, 6), hairMat,  0.19, 1.34, 0,  0.06);
    } else if (kind === 'other') {
      const tuft = add(new THREE.ConeGeometry(0.12, 0.22, 7), hairMat, 0.04, 1.68);
      tuft.rotation.z = -0.18;
    }

    const ringGeo = new THREE.RingGeometry(0.28, 0.35, 24);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xffffff, side: THREE.DoubleSide, transparent: true, opacity: 0
    });
    this._ring = new THREE.Mesh(ringGeo, ringMat);
    this._ring.rotation.x = -Math.PI / 2;
    this._ring.position.y = 0.05;
    this.mesh.add(this._ring);
    this._selectionMarker = this._buildSelectionMarker();
    this.mesh.add(this._selectionMarker);
    this._selectionMarkerTime = Math.random() * Math.PI * 2;
    this._identityMarker = this._buildIdentityMarker();
    if (this._identityMarker) this.mesh.add(this._identityMarker);
    this.setLifeStage(this.lifeStage);
    this.mesh.position.set(this.gx, 0, this.gz);
  }

  _buildSelectionMarker() {
    const marker = new THREE.Group();
    marker.name = 'sim-selection-plumbob';
    marker.visible = false;

    const diamond = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.18, 0),
      new THREE.MeshBasicMaterial({ color: 0x39ff71, depthTest: false }),
    );
    diamond.scale.y = 1.55;
    diamond.renderOrder = 102;

    const glow = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.235, 0),
      new THREE.MeshBasicMaterial({
        color: 0xa7ffbd, transparent: true, opacity: 0.22,
        wireframe: true, depthTest: false,
      }),
    );
    glow.scale.y = 1.55;
    glow.renderOrder = 101;
    marker.add(diamond, glow);
    return marker;
  }

  _buildIdentityMarker() {
    if (typeof globalThis.document?.createElement !== 'function') return null;
    const canvas = document.createElement('canvas');
    canvas.width = 512; canvas.height = 96;
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, transparent: true, depthTest: false }));
    sprite.renderOrder = 100;
    sprite.scale.set(1.35, 0.255, 1);
    sprite.userData.canvas = canvas;
    return sprite;
  }

  _renderIdentityMarker() {
    const marker = this._identityMarker;
    if (!marker) return;
    const canvas = marker.userData.canvas;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const kind = genderKind(this.gender);
    const label = `${genderSymbol(kind)}  ${STAGE_LABEL[this.lifeStage] ?? String(this.lifeStage).toUpperCase()}`;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = 'rgba(15, 20, 30, 0.82)';
    ctx.beginPath(); ctx.roundRect(4, 8, 504, 80, 22); ctx.fill();
    ctx.strokeStyle = kind === 'female' ? '#ff9ec4' : kind === 'male' ? '#83c9ff' : '#c5a3ff';
    ctx.lineWidth = 5; ctx.stroke();
    ctx.fillStyle = '#ffffff';
    ctx.font = '700 34px system-ui, sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(label, 256, 49);
    marker.material.map.needsUpdate = true;
  }

  setLifeStage(stage = 'youngAdult') {
    this.lifeStage = STAGE_SCALE[stage] ? stage : 'youngAdult';
    const p = STAGE_SCALE[this.lifeStage];
    this._figure?.scale.set(p.x, p.y, p.z);
    if (this._figure) this._figure.rotation.z = this.lifeStage === 'elder' ? 0.035 : 0;
    if (this._identityMarker) this._identityMarker.position.set(0, p.labelY, 0);
    this._selectionMarkerBaseY = p.labelY + 0.42;
    if (this._selectionMarker) this._selectionMarker.position.set(0, this._selectionMarkerBaseY, 0);
    this._renderIdentityMarker();
  }

  setSelected(on) {
    this._selected = on;
    this._ring.material.opacity = on ? 0.85 : 0;
    if (this._selectionMarker) this._selectionMarker.visible = !!on;
  }

  setPosition(gx, gz) {
    this.gx = gx; this.gz = gz;
    this.worldX = gx; this.worldZ = gz;
    this.mesh.position.set(gx, 0, gz);
    this._world.reserveCell(gx, gz, this);
  }

  walkTo(gx, gz) {
    const target = this._world.findNearestAvailableCell(gx, gz, this);
    if (!target) return;
    const pf = new Pathfinder(this._world.tilemap, (x, z) =>
      this._world.isCellOccupied(x, z, this.id) ||
      this._world.isCellReserved(x, z, this.id),
      (x1, z1, x2, z2) => this._world.wallManager?.isPassable(x1, z1, x2, z2) ?? true
    );
    const path = pf.find(this.gx, this.gz, target.x, target.z);
    if (path && path.length > 0) {
      if (!this._world.reserveCell(target.x, target.z, this)) return;
      this._world.doorManager?.resolvePath(path);
      this.startPath(path, { target });
    }
  }

  startPath(path, meta = {}) {
    this._path = path;
    this.isMoving = path.length > 0;
    this._pathTarget = meta.target ?? null;
    this._pathBlockedTime = 0;
  }

  showBubble(text, duration = 1.5) {
    const el = globalThis.document?.getElementById?.(`bubble-${this.id}`);
    if (!el) return;
    el.textContent = text; el.style.opacity = '1';
    this._bubbleTimer = duration;
  }

  update(dt) {
    this._moveAlongPath(dt);
    const needDt = this._isVisitor ? dt * 0.35 : dt;
    this.needs.update(needDt);
    this.emotions.update(dt);                               // ← Sprint 1
    this.mood.recalculate(this.needs.getAll(), this.personality, this.emotions.moodBonus); // ← bonus
    this.brain.update(dt);
    this._updateBubble(dt);
    this._updateSelectionMarker(dt);
    // Ring colour reflects dominant emotion > mood tier
    const dom = this.emotions.dominant;
    const ringColor = dom ? dom.def.color : (this.mood.info?.color || '#fff');
    this._ring.material.color.set(ringColor);
  }

  _updateSelectionMarker(dt) {
    if (!this._selectionMarker?.visible) return;
    this._selectionMarkerTime += Math.min(dt, 0.1);
    this._selectionMarker.rotation.y += Math.min(dt, 0.1) * 1.8;
    this._selectionMarker.position.y = this._selectionMarkerBaseY
      + Math.sin(this._selectionMarkerTime * 2.4) * 0.055;
  }

  _moveAlongPath(dt) {
    if (this._path.length === 0) {
      this.isMoving = false;
      this._pathTarget = null;
      this._pathBlockedTime = 0;
      return;
    }
    const target = this._path[0];
    if (
      this._world.isCellOccupied(target.x, target.z, this.id) ||
      this._world.isCellReserved(target.x, target.z, this.id)
    ) {
      this._pathBlockedTime += dt;

      // Deadlock breaker: if another Sim's *body* is blocking the next cell and
      // we've waited briefly, step into it anyway (a moment of overlap) instead
      // of freezing. Two head-on Sims both do this and simply swap cells, which
      // resolves the loop without any priority/topology assumptions. Pure
      // reservation blocks (no Sim present) still wait/reroute below.
      const blocker = this._blockerAt(target.x, target.z);
      if (!(blocker && this._pathBlockedTime >= 0.6)) {

      if (this._pathTarget && this._pathBlockedTime >= 0.9) {
        const detour = this._world.findNearestAvailableCell(this._pathTarget.x, this._pathTarget.z, this, 4);
        if (detour) {
          const pf = new Pathfinder(this._world.tilemap, (x, z) =>
            this._world.isCellOccupied(x, z, this.id) ||
            this._world.isCellReserved(x, z, this.id),
            (x1, z1, x2, z2) => this._world.wallManager?.isPassable(x1, z1, x2, z2) ?? true
          );
          const rerouted = pf.find(this.gx, this.gz, detour.x, detour.z);
          if (rerouted && rerouted.length > 0) {
            this._world.doorManager?.resolvePath(rerouted);
            this._path = rerouted;
            this._pathBlockedTime = 0;
            this._pathTarget = detour;
          }
        }
      }
      if (this._pathBlockedTime >= 2.5) {
        this._path = [];
        this.isMoving = false;
        this._pathTarget = null;
        this._pathBlockedTime = 0;
      } else {
        this.isMoving = true;
      }
      return;
      }
      // else: another Sim's body is blocking — phase through it (fall to movement).
    }
    const dx = target.x - this.worldX, dz = target.z - this.worldZ;
    const dist = Math.sqrt(dx*dx + dz*dz);
    const step = SPEED * dt;
    if (dist <= step) {
      this.worldX = target.x; this.worldZ = target.z;
      this.gx = target.x; this.gz = target.z;
      this._path.shift();
      this._pathBlockedTime = 0;
      bus.emit('sim:arrived', { simId: this.id, gx: this.gx, gz: this.gz });
    } else {
      this.worldX += (dx/dist)*step;
      this.worldZ += (dz/dist)*step;
    }
    this.mesh.position.set(this.worldX, 0, this.worldZ);
    this.isMoving = this._path.length > 0;
  }

  /** The Sim physically standing on (or essentially on) a cell, if any. */
  _blockerAt(x, z) {
    const sims = GameContext.sims(this.id);
    return sims.find(s =>
      !s._atWork && !s._outing &&
      Math.hypot(s.worldX - x, s.worldZ - z) < 0.55
    ) || null;
  }

  _updateBubble(dt) {
    if (this._bubbleTimer <= 0) return;
    this._bubbleTimer -= dt;
    if (this._bubbleTimer <= 0) {
      const el = globalThis.document?.getElementById?.(`bubble-${this.id}`);
      if (el) el.style.opacity = '0';
    }
  }

  serialise() {
    return {
      id: this.id, name: this.name, color: this.color, gender: this.gender,
      appearance: { ...this.appearance, lifeStage: this.lifeStage },
      gx: this.gx, gz: this.gz,
      needs:       this.needs.serialise(),
      mood:        this.mood.serialise(),
      emotions:    this.emotions.serialise(),
      personality: this.personality.serialise(),
      brain:       this.brain?.serialise?.() ?? null,
    };
  }

  restore(data) {
    if (data.id && data.id !== this.id) this.id = data.id;
    this.gender = data.gender ?? this.gender ?? null;
    if (data.appearance) this.appearance = { ...this.appearance, ...data.appearance };
    this.setLifeStage(data.appearance?.lifeStage ?? this.lifeStage);
    this.gx = data.gx; this.gz = data.gz;
    this.worldX = data.gx; this.worldZ = data.gz;
    this._path = [];
    this.isMoving = false;
    this.mesh.position.set(data.gx, 0, data.gz);
    this._world.reserveCell(data.gx, data.gz, this);
    this._pathTarget = null;
    this._pathBlockedTime = 0;
    if (data.personality) Object.assign(this.personality, data.personality);
    this.needs.restore_state(data.needs);
    this.mood.restore(data.mood);
    this.emotions.restore(data.emotions || {});
    if (data.brain) this.brain?.restore?.(data.brain);
  }
}
