import * as THREE       from 'three';
import { SimNeeds }     from './SimNeeds.js';
import { SimBrain }     from './SimBrain.js';
import { SimEmotions }  from './SimEmotions.js';
import { Pathfinder }   from '../ai/Pathfinder.js';
import { Mood }         from './Mood.js';
import { Personality }  from './Personality.js';
import { bus }          from '../core/EventBus.js';
import { GameContext }  from '../core/GameContext.js';
import { makeShadowBlob } from '../world/procTextures.js';
import { poseGeometry, poseValues, DEFAULT_POSE, NEUTRAL_POSE, POSE_BLEND } from './SimPose.js';
import { RIG, STAGES, STAGE_LABEL, ELDER_HAIR, stageSpec, labelHeight } from './SimBody.js';

const POSE_KEYS = ['y', 'z', 'recline', 'leg', 'knee', 'armL', 'armR'];

let _idCounter = 0;
const SPEED = 3.5;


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
    // YXZ so a pose's recline tips the body along its *own* facing and the yaw
    // then turns it. With the default XYZ the tip is about the world X axis, so
    // a Sim on a rotated bed would lie across it instead of along it.
    this._figure.rotation.order = 'YXZ';
    this.mesh.add(this._figure);

    const kind = genderKind(this.gender);
    const skinMat = new THREE.MeshLambertMaterial({ color: this.appearance.skinTone });
    const hairMat = new THREE.MeshLambertMaterial({ color: this.appearance.hairColor });
    const outfitMat = new THREE.MeshLambertMaterial({ color });
    const lowerMat = new THREE.MeshLambertMaterial({ color: new THREE.Color(color).multiplyScalar(0.58) });
    const shoeMat = new THREE.MeshLambertMaterial({ color: 0x292624 });
    const add = (geometry, material, x, y, z = 0, rotationZ = 0, parent = this._figure) => {
      const part = new THREE.Mesh(geometry, material);
      part.position.set(x, y, z);
      part.rotation.z = rotationZ;
      part.castShadow = false;
      part.receiveShadow = false;
      parent.add(part);
      return part;
    };
    // Limbs live in pivot groups (hip/shoulder joints) so the walk cycle can
    // swing leg+shoe / arm as one unit around the joint.
    const pivot = (x, y, rotationZ = 0, parent = this._figure) => {
      const joint = new THREE.Group();
      joint.position.set(x, y, 0);
      joint.rotation.z = rotationZ;
      parent.add(joint);
      return joint;
    };

    // ── Rig ────────────────────────────────────────────────────────────────
    // Human-ish proportions from SimBody.RIG (~6 heads tall), not the 4-head
    // toy proportions the figure used to have. Each leg is hip → thigh → knee →
    // shin so it can actually sit; the upper body hangs off one group so age can
    // stoop it without fighting the pose recline on `_figure`.
    const R = RIG;
    const build = kind === 'male' ? 1.06 : kind === 'female' ? 0.94 : 1.0;
    const chest = R.chestR * build;
    const hipHalf = R.hipR * (kind === 'female' ? 1.06 : 1.0);

    // Legs
    const thighGeo = new THREE.CapsuleGeometry(R.legR, R.kneeDrop - R.legR * 2, 4, 10);
    const shinGeo  = new THREE.CapsuleGeometry(R.legR * 0.86, R.shinDrop - R.legR * 1.9, 4, 10);
    const shoeGeo  = new THREE.BoxGeometry(0.17, 0.09, 0.30);
    const legL = pivot(-hipHalf * 0.55, R.hipY);
    const legR = pivot( hipHalf * 0.55, R.hipY);
    const kneeL = pivot(0, -R.kneeDrop, 0, legL);
    const kneeR = pivot(0, -R.kneeDrop, 0, legR);
    this._legMeshes = [
      add(thighGeo, lowerMat, 0, -R.kneeDrop / 2, 0, 0, legL),
      add(thighGeo, lowerMat, 0, -R.kneeDrop / 2, 0, 0, legR),
      add(shinGeo, lowerMat, 0, -R.shinDrop / 2, 0, 0, kneeL),
      add(shinGeo, lowerMat, 0, -R.shinDrop / 2, 0, 0, kneeR),
    ];
    add(shoeGeo, shoeMat, 0, -R.shinDrop - 0.02, 0.055, 0, kneeL);
    add(shoeGeo, shoeMat, 0, -R.shinDrop - 0.02, 0.055, 0, kneeR);

    // Upper body group: pivots at the hip so `stoop` leans the whole trunk.
    const upper = new THREE.Group();
    upper.position.y = R.hipY;
    upper.rotation.order = 'YXZ';
    this._figure.add(upper);
    this._upper = upper;
    const up = (y) => y - R.hipY;   // absolute rig height → upper-group local

    // Pelvis, waist and chest as three stacked tapers: one cone from shoulders
    // to hips reads as a lampshade, a waist is what makes it read as a body.
    const torso = new THREE.Group();
    upper.add(torso);
    this._torso = torso;
    add(new THREE.CylinderGeometry(R.waistR, hipHalf, 0.20, 16), lowerMat, 0, up(R.hipY + 0.08), 0, 0, torso);
    add(new THREE.CylinderGeometry(chest * 0.94, R.waistR, 0.30, 18), outfitMat, 0, up(1.06), 0, 0, torso);
    add(new THREE.CylinderGeometry(chest * 0.86, chest * 0.99, 0.20, 18), outfitMat, 0, up(1.24), 0, 0, torso);
    // Rounded shoulders: without these the trunk ends in a hard rim.
    for (const sx of [-1, 1]) {
      add(new THREE.SphereGeometry(chest * 0.42, 10, 8), outfitMat, sx * chest * 0.82, up(R.shoulderY), 0, 0, torso)
        .scale.set(1, 0.9, 1);
    }

    // Arms: sleeve + bare forearm + hand. A single skin-coloured capsule read as
    // a pale stripe stuck to the torso; the sleeve is what makes the figure look
    // dressed instead of like a mannequin.
    const sleeveGeo = new THREE.CapsuleGeometry(R.armR * 1.12, 0.13, 4, 10);
    const armGeo    = new THREE.CapsuleGeometry(R.armR, 0.19, 4, 10);
    const handGeo   = new THREE.SphereGeometry(R.armR * 1.45, 8, 6);
    const armL = pivot(-chest * 0.95, up(R.shoulderY), -0.06, torso);
    const armR = pivot( chest * 0.95, up(R.shoulderY),  0.06, torso);
    this._armMeshes = [];
    for (const arm of [armL, armR]) {
      this._armMeshes.push(add(sleeveGeo, outfitMat, 0, -0.11, 0, 0, arm));
      this._armMeshes.push(add(armGeo, skinMat, 0, -0.33, 0, 0, arm));
      add(handGeo, skinMat, 0, -0.47, 0, 0, arm).scale.set(0.9, 1.1, 0.8);
    }

    this._limbs = { legL, legR, kneeL, kneeR, armL, armR };
    this._walkPhase = Math.random() * Math.PI * 2;
    this._walkAmp = 0;
    this._heading = 0;

    // Head group, scaled separately: a proportionally larger head is the single
    // clearest read of youth, and the clearest way to tell a teen from an adult.
    const head = new THREE.Group();
    head.position.y = up(R.neckY);
    upper.add(head);
    this._head = head;
    add(new THREE.CylinderGeometry(0.055, 0.065, 0.09, 10), skinMat, 0, 0, 0, 0, head);
    add(new THREE.SphereGeometry(R.headR, 18, 14), skinMat, 0, R.headY - R.neckY, 0, 0, head)
      .scale.set(0.94, 1.14, 1.0);       // taller than wide, like a skull
    // Brow/jaw shading break so the face isn't one smooth ball at any zoom.
    add(new THREE.SphereGeometry(R.headR * 0.92, 14, 10), skinMat, 0, R.headY - R.neckY - 0.05, 0.02, 0, head)
      .scale.set(0.9, 0.7, 0.92);

    // Hair silhouettes deliberately differ so gender presentation stays legible
    // without relying only on colour or the marker above the Sim.
    const hairY = R.headY - R.neckY + 0.03;
    const crown = add(
      new THREE.SphereGeometry(R.headR * 1.06, 18, 12, 0, Math.PI * 2, 0, Math.PI * 0.58),
      hairMat, 0, hairY, 0, 0, head);
    crown.scale.set(1.0, 1.05, 1.02);
    this._hairMeshes = [crown];
    if (kind === 'female') {
      const bun = add(new THREE.SphereGeometry(R.headR * 0.8, 12, 10), hairMat, 0, hairY - 0.11, -0.08, 0, head);
      bun.scale.set(1.1, 1.35, 0.7);
      this._hairMeshes.push(bun);
      this._hairMeshes.push(
        add(new THREE.CapsuleGeometry(0.036, 0.16, 3, 8), hairMat, -R.headR * 0.95, hairY - 0.12, 0, -0.06, head),
        add(new THREE.CapsuleGeometry(0.036, 0.16, 3, 8), hairMat,  R.headR * 0.95, hairY - 0.12, 0,  0.06, head));
    } else if (kind === 'other') {
      const tuft = add(new THREE.ConeGeometry(0.09, 0.17, 8), hairMat, 0.03, hairY + 0.11, 0, 0, head);
      tuft.rotation.z = -0.18;
      this._hairMeshes.push(tuft);
    }
    this._hairMat = hairMat;

    // Contact shadow under the feet — the single biggest cue that the figure is
    // standing on the floor rather than hovering over it.
    const blob = makeShadowBlob(1.05, 1.05);
    if (blob) this.mesh.add(blob);

    // Click target pinned to the Sim's *logical* tile. An interaction pose can
    // slide the visible body a whole tile onto an object (onto the bed, into the
    // couch); this keeps "the Sim is selectable where the Sim is" true for the
    // game's own picking and for anything else projecting worldX/worldZ.
    // `material.visible = false` skips rendering but stays raycastable, unlike
    // `object.visible = false` which would drop it from picking too.
    this._hitProxy = new THREE.Mesh(
      new THREE.BoxGeometry(0.46, RIG.total, 0.46),
      new THREE.MeshBasicMaterial({ visible: false }),
    );
    this._hitProxy.position.y = RIG.total / 2;
    this.mesh.add(this._hitProxy);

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

  /**
   * Applies a life stage's *shape*, not merely its size. Height is a uniform
   * figure scale (so interaction poses keep landing on furniture), while build,
   * limb thickness, head size and posture are what actually let a teen, a young
   * adult and an adult be told apart on screen.
   */
  setLifeStage(stage = 'youngAdult') {
    this.lifeStage = STAGES[stage] ? stage : 'youngAdult';
    const spec = stageSpec(this.lifeStage);

    this._figure?.scale.setScalar(spec.height);
    if (this._figure) this._figure.rotation.z = 0;      // the old sideways lean
    if (this._upper) this._upper.rotation.x = spec.stoop;
    if (this._torso) this._torso.scale.set(spec.build, 1, spec.build);
    if (this._head) this._head.scale.setScalar(spec.headScale);
    for (const mesh of [...(this._legMeshes ?? []), ...(this._armMeshes ?? [])]) {
      mesh.scale.set(spec.limb, 1, spec.limb);
    }
    // Elders go grey; everyone else keeps the colour they were created with.
    if (this._hairMat) {
      this._hairMat.color.set(spec.grey ? ELDER_HAIR : this.appearance.hairColor);
    }

    const labelY = labelHeight(this.lifeStage);
    if (this._identityMarker) this._identityMarker.position.set(0, labelY, 0);
    this._selectionMarkerBaseY = labelY + 0.42;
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
    this._applyMeshPosition();
    this._world.reserveCell(gx, gz, this);
  }

  /**
   * Writes the logical position to the mesh, plus the pose slide that puts the
   * body on the object it is using. The slide is visual only — `worldX/worldZ`
   * stay put, so pathfinding, reservations and Sim selection are unaffected.
   */
  _applyMeshPosition() {
    const sx = this._poseSlideX ?? 0, sz = this._poseSlideZ ?? 0;
    this.mesh.position.set(this.worldX + sx, 0, this.worldZ + sz);
    // Cancel the slide so the click target stays on the logical tile.
    if (this._hitProxy) this._hitProxy.position.set(-sx, RIG.total / 2, -sz);
  }

  /**
   * Adopts (or clears) an interaction pose.
   *
   * @param {import('./SimPose.js').PoseName|null} pose  null/'stand' → neutral
   * @param {{furniture?: {gx:number, gz:number}}} [opts] object being used, so
   *        the body can turn to it and slide onto it
   */
  setPose(pose, { furniture = null } = {}) {
    const name = pose === true ? DEFAULT_POSE : pose;
    this._pose = name && name !== 'stand' ? name : null;
    const geo = poseGeometry(this._pose);
    this._poseTime = 0;
    // Blend from wherever the body currently is, so sitting down and getting up
    // are movements rather than a one-frame snap between two rigid shapes.
    this._poseFrom = this._poseState ? { ...this._poseState } : { ...NEUTRAL_POSE };
    this._poseMix = 0;
    this._poseSlideFromX = this._poseSlideX ?? 0;
    this._poseSlideFromZ = this._poseSlideZ ?? 0;
    this._poseSlideToX = 0;
    this._poseSlideToZ = 0;

    if (this._pose && furniture) {
      const dx = furniture.gx - this.worldX;
      const dz = furniture.gz - this.worldZ;
      if (geo.snap) {
        // Sit/lie/run get *onto* the object: land on its tile and face the same
        // way it does, whichever side the Sim happened to arrive from.
        this._poseSlideToX = dx;
        this._poseSlideToZ = dz;
        this._heading = (furniture.frontYaw ?? 0) + (geo.yaw ?? 0);
      } else {
        // Standing poses just lean in and turn to face the object.
        const len = Math.hypot(dx, dz);
        if (len > 1e-4) {
          this._heading = Math.atan2(dx, dz);
          this._poseSlideToX = (dx / len) * (geo.slide ?? 0);
          this._poseSlideToZ = (dz / len) * (geo.slide ?? 0);
        }
      }
    }
    this._poseTo = poseValues(geo);
    if (!this._poseState) this._poseState = { ...this._poseFrom };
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
    // Walking away from an object ends whatever pose it put us in — a Sim must
    // not slide across the room still sitting.
    if (this._pose) this.setPose(null);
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
    this._updateWalkAnimation(dt);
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

  /**
   * One animation pass per frame. Poses, the walk cycle and the idle breath all
   * write through the same blended state, so nothing fights anything else:
   *
   *   1. turn the body toward its heading (shortest arc)
   *   2. advance the pose blend and lerp every driven value toward the target
   *   3. add the moving part on top — pose motion, walk swing, or breathing
   *
   * Purely visual; dt is clamped so 60×/300× game speed cannot spin it.
   */
  _updateWalkAnimation(dt) {
    if (!this._limbs) return;
    const adt = Math.min(dt, 0.05);

    // Face travel direction (figure yaw only — the plumbob/label/ring on
    // this.mesh must not rotate).
    let delta = this._heading - this._figure.rotation.y;
    delta = Math.atan2(Math.sin(delta), Math.cos(delta));
    this._figure.rotation.y += delta * Math.min(1, adt * 8);

    // ── 1. blend toward the current pose ──────────────────────────────────
    this._poseState ??= { ...NEUTRAL_POSE };
    this._poseTo ??= { ...NEUTRAL_POSE };
    this._poseFrom ??= { ...NEUTRAL_POSE };
    if (this._poseMix === undefined) this._poseMix = 1;
    if (this._poseMix < 1) {
      this._poseMix = Math.min(1, this._poseMix + adt / POSE_BLEND);
      // Ease in/out: a linear ramp makes a Sim look winched into the chair.
      const k = this._poseMix * this._poseMix * (3 - 2 * this._poseMix);
      for (const key of POSE_KEYS) {
        this._poseState[key] = this._poseFrom[key] + (this._poseTo[key] - this._poseFrom[key]) * k;
      }
      this._poseSlideX = this._poseSlideFromX + (this._poseSlideToX - this._poseSlideFromX) * k;
      this._poseSlideZ = this._poseSlideFromZ + (this._poseSlideToZ - this._poseSlideFromZ) * k;
      this._applyMeshPosition();
    } else {
      for (const key of POSE_KEYS) this._poseState[key] = this._poseTo[key];
    }

    const st = this._poseState;
    const geo = this._pose ? poseGeometry(this._pose) : null;

    // ── 2. moving part ────────────────────────────────────────────────────
    let legL = st.leg, legR = st.leg, kneeL = st.knee, kneeR = st.knee;
    let armL = st.armL, armR = st.armR, bob = 0;

    if (geo?.motion === 'scrub') {
      this._poseTime += adt;
      const sw = Math.sin(this._poseTime * 3.4);
      armL += sw * 0.16;
      armR -= sw * 0.11;          // hands out of phase, not a rigid double swing
      bob = Math.abs(sw) * 0.008;
    } else if (geo?.motion === 'run') {
      this._poseTime += adt;
      const sw = Math.sin(this._poseTime * 13);
      legL += sw * 0.7; legR -= sw * 0.7;
      kneeL += Math.max(0, -sw) * 1.0;
      kneeR += Math.max(0, sw) * 1.0;
      armL -= sw * 0.5; armR += sw * 0.5;
      bob = Math.abs(sw) * 0.05;
    } else if (!this._pose) {
      const targetAmp = this.isMoving ? 0.5 : 0;
      this._walkAmp += (targetAmp - this._walkAmp) * Math.min(1, adt * 8);
      if (this._walkAmp > 0.01) {
        this._walkPhase += adt * 9;
        const sw = Math.sin(this._walkPhase) * this._walkAmp;
        legL += sw; legR -= sw;
        // The trailing leg bends at the knee — a straight-legged stride is the
        // single most toy-soldier thing a walk cycle can do.
        kneeL += Math.max(0, -sw) * 0.9;
        kneeR += Math.max(0, sw) * 0.9;
        armL -= sw * 0.7; armR += sw * 0.7;
        bob = Math.abs(Math.sin(this._walkPhase)) * 0.03 * (this._walkAmp / 0.5);
      } else {
        this._walkAmp = 0;
      }
    }

    // Breathing: tiny, always on when the body is otherwise still. Without it a
    // Sim standing or sitting is a completely rigid prop.
    if (!this.isMoving && geo?.motion !== 'run') {
      this._breathTime = (this._breathTime ?? this._walkPhase) + adt;
      bob += Math.sin(this._breathTime * 1.5) * 0.006;
    }

    // ── 3. write once ─────────────────────────────────────────────────────
    const fwd = st.z;
    this._figure.position.set(
      Math.sin(this._heading) * fwd, st.y + bob, Math.cos(this._heading) * fwd);
    this._figure.rotation.x = st.recline;
    this._limbs.legL.rotation.x = legL;
    this._limbs.legR.rotation.x = legR;
    this._limbs.kneeL.rotation.x = kneeL;
    this._limbs.kneeR.rotation.x = kneeR;
    this._limbs.armL.rotation.x = armL;
    this._limbs.armR.rotation.x = armR;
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
    if (dist > 1e-4) this._heading = Math.atan2(dx, dz);
    this._applyMeshPosition();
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
