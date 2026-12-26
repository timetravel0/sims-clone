/**
 * materials — the one library every surface in the game goes through.
 *
 * A *surface class* (wood, fabric, ceramic…) owns roughness, metalness, the
 * procedural detail texture and its size in world units. Colour is not part of
 * the class: it travels in the geometry's vertex colours and multiplies the
 * near-greyscale textures, the mechanism ADR-0010 established. That is also
 * what lets geometry.js merge a whole object into one mesh per class.
 *
 * Materials are cached and shared; nobody may dispose one. Tiers change what a
 * class contains (detail maps, environment, clearcoat glass), never which
 * classes exist, so nothing outside this file asks what tier it is on.
 *
 * Two shader additions, both driven by the shared uniforms in VIEW:
 *
 *  - `indoor`: reads the room light field (LightField.js) — lamp light that
 *    stops at walls, plus occlusion near walls and under furniture — for one
 *    texture fetch, however many lamps the house has.
 *  - `cut`: the wall cutaway. Vertices carry the index of the wall they belong
 *    to and are clamped to that wall's current height.
 */
import * as THREE from 'three';
import { surfaceTextures } from './procTextures.js';

/** Uniforms shared by every patched material. Values are written once a frame. */
export const VIEW = {
  uField:     { value: null },
  uFieldXf:   { value: new THREE.Vector4(1 / 16, 1 / 16, 0, 0) },
  /** Strength of the lamp light stored in the field, 0 by day. */
  uLamp:      { value: 0 },
  /** Share of direct sun that reaches the interior (it has windows, not a glass roof). */
  uIndoorSun: { value: 0.72 },
  /** Current height of each wall group — see HouseShell.CUT. */
  uCut:       { value: new Float32Array([9, 9, 9, 9, 9, 9, 99]) },
  /** World offset of contact shadows, away from the key light. */
  uBlobShift: { value: new THREE.Vector2() },
};

/**
 * rough/metal: PBR values. tex: procedural texture kind. size: world units one
 * texture repeat covers, identical everywhere — a plank is a plank in any room.
 */
export const SURFACES = {
  paint:    { rough: 0.94, tex: 'plaster', size: 1.6, bump: 0.35 },
  trim:     { rough: 0.55 },
  siding:   { rough: 0.8,  tex: 'siding',  size: 1.0, bump: 0.9 },
  roof:     { rough: 0.9,  tex: 'shingle', size: 1.2, bump: 1.0 },
  parquet:  { rough: 0.46, tex: 'parquet', size: 2.4, bump: 0.5, roughMap: true },
  tile:     { rough: 0.24, tex: 'tile',    size: 1.0, bump: 0.7, roughMap: true },
  carpet:   { rough: 1.0,  tex: 'carpet',  size: 1.0, bump: 0.8 },
  wood:     { rough: 0.55, tex: 'wood',    size: 0.9, bump: 0.35 },
  lacquer:  { rough: 0.16, clearcoat: 0.6 },
  fabric:   { rough: 0.96, tex: 'fabric',  size: 0.2, bump: 0.45 },
  linen:    { rough: 0.98, tex: 'linen',   size: 0.8, bump: 0.6 },
  ceramic:  { rough: 0.16 },
  enamel:   { rough: 0.32, metal: 0.05 },
  metal:    { rough: 0.34, metal: 0.8 },
  plastic:  { rough: 0.5 },
  paper:    { rough: 0.9 },
  stone:    { rough: 0.62, tex: 'speckle', size: 0.9 },
  concrete: { rough: 0.95, tex: 'speckle', size: 1.6, bump: 0.5 },
  asphalt:  { rough: 0.97, tex: 'asphalt', size: 2.4, bump: 0.6 },
  grass:    { rough: 1.0,  tex: 'grass',   size: 5.0 },
  leaf:     { rough: 0.88, tex: 'leaf',    size: 0.7, bump: 0.9 },
  soil:     { rough: 1.0,  tex: 'speckle', size: 0.5 },
  skin:     { rough: 0.62 },
  cloth:    { rough: 0.92, tex: 'fabric',  size: 0.1, bump: 0.3 },
  hair:     { rough: 0.5 },
  carpaint: { rough: 0.28, metal: 0.25, clearcoat: 1 },
  rubber:   { rough: 0.9 },
  darkglass:{ rough: 0.08, metal: 0.1 },
};

/**
 * Above this roughness, with no detail maps and no environment, the standard
 * material's highlight all but disappears and it shades like a Lambert surface —
 * at two to three times the cost per pixel on a software renderer. The low tier
 * therefore draws its matt classes (lawn, paint, cloth, foliage…) as Lambert;
 * floors, ceramics, metal and glass stay standard materials on every tier.
 */
const MATT = 0.5;

let _quality = { detailMaps: true, environment: true, physicalGlass: false, mattAsLambert: false };
const _cache = new Map();

/** Set once at boot, before anything is built. */
export function configureMaterials(quality) {
  _quality = quality;
  _cache.clear();
  if (quality.shadowFilter === 'bilinear') cheapenShadows();
}

/**
 * three's PCF reads the shadow map 17 times per pixel. The low tier reads it
 * four times and blends by distance, which keeps a soft edge at a quarter of the
 * price. It stands in for the single hard-edged read of BasicShadowMap.
 */
function cheapenShadows() {
  const single = 'shadow = texture2DCompare( shadowMap, shadowCoord.xy, shadowCoord.z );';
  const chunk = THREE.ShaderChunk.shadowmap_pars_fragment;
  if (!chunk.includes(single)) return;      // another three version: stay with the hard edge
  THREE.ShaderChunk.shadowmap_pars_fragment = chunk.replace(single, `
    vec2 texel = 1.0 / shadowMapSize, st = shadowCoord.xy * shadowMapSize - 0.5;
    vec2 cell = ( floor( st ) + 0.5 ) * texel, part = fract( st );
    shadow = mix(
      mix( texture2DCompare( shadowMap, cell, shadowCoord.z ),
           texture2DCompare( shadowMap, cell + vec2( texel.x, 0.0 ), shadowCoord.z ), part.x ),
      mix( texture2DCompare( shadowMap, cell + vec2( 0.0, texel.y ), shadowCoord.z ),
           texture2DCompare( shadowMap, cell + texel, shadowCoord.z ), part.x ), part.y );`);
}

const VERT_DECL = {
  indoor: 'varying vec3 vField;\n',
  cut: 'uniform float uCut[7];\nattribute vec2 aCut;\n',
};

/** Clamps wall vertices to the cutaway height, and sinks what hung above it. */
const CUT_VERTEX = `
  float cutY = uCut[int(aCut.x + 0.5)];
  if (aCut.y > 0.5) { if (position.y > cutY - 0.02) transformed.y = -4.0; }
  else transformed.y = min(position.y, cutY);
`;
const cutUv = (size) => `
  if (abs(normal.y) < 0.5) {
    float lowered = (position.y - max(transformed.y, 0.0)) / ${size.toFixed(3)};
    #ifdef USE_MAP
      vMapUv.y -= lowered;
    #endif
    #ifdef USE_NORMALMAP
      vNormalMapUv.y -= lowered;
    #endif
    #ifdef USE_ROUGHNESSMAP
      vRoughnessMapUv.y -= lowered;
    #endif
  }
`;

/** World position for the field, nudged off the surface so a wall reads its own room. */
const FIELD_VERTEX = `
  vec4 fieldPos = vec4(transformed, 1.0);
  vec3 fieldNormal = objectNormal;
  #ifdef USE_INSTANCING
    fieldPos = instanceMatrix * fieldPos;
    fieldNormal = mat3(instanceMatrix) * fieldNormal;
  #endif
  vField = (modelMatrix * fieldPos).xyz;
  vField.xz += normalize(mat3(modelMatrix) * fieldNormal).xz * 0.16;
`;

const FIELD_FRAGMENT = `
  vec4 field = texture2D(uField, vField.xz * uFieldXf.xy + uFieldXf.zw);
  float lift = smoothstep(0.0, 1.0, vField.y);
  float occ = mix(field.a, 1.0, lift);
  float up = dot(normal, (viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz) * 0.5 + 0.5;
  reflectedLight.indirectDiffuse *= occ;
  reflectedLight.indirectSpecular *= occ;
  reflectedLight.directDiffuse *= uIndoorSun * mix(1.0, occ, 0.45);
  totalEmissiveRadiance += diffuseColor.rgb * field.rgb * (uLamp * mix(0.5, 1.0, up) * mix(1.0, occ, 0.6));
`;

/** Adds the indoor/cut shader code to a built-in material. */
export function patchMaterial(mat, { indoor = false, cut = false, size = 1 } = {}) {
  if (!indoor && !cut) return mat;
  mat.onBeforeCompile = (shader) => {
    if (cut) shader.uniforms.uCut = VIEW.uCut;
    if (indoor) for (const k of ['uField', 'uFieldXf', 'uLamp', 'uIndoorSun']) shader.uniforms[k] = VIEW[k];
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\n${cut ? VERT_DECL.cut : ''}${indoor ? VERT_DECL.indoor : ''}`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n${cut ? CUT_VERTEX + (mat.isMeshDepthMaterial ? '' : cutUv(size)) : ''}`)
      .replace('#include <project_vertex>', `#include <project_vertex>\n${indoor ? FIELD_VERTEX : ''}`);
    if (!indoor) return;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vField;
        uniform sampler2D uField; uniform vec4 uFieldXf; uniform float uLamp; uniform float uIndoorSun;`)
      .replace('#include <aomap_fragment>', `#include <aomap_fragment>\n${FIELD_FRAGMENT}`);
  };
  mat.customProgramCacheKey = () => `${mat.type[4]}${indoor ? 'i' : ''}${cut ? `c${size}` : ''}`;
  return mat;
}

/**
 * The shared material of a surface class.
 *
 * @param {keyof typeof SURFACES} cls
 * @param {{indoor?:boolean, cut?:boolean, color?:number, unique?:boolean}} [opts]
 *        `color` switches from vertex colours to one flat colour; `unique`
 *        returns a private copy (for a material whose colour changes at runtime).
 */
export function surface(cls, { indoor = false, cut = false, color = null, unique = false } = {}) {
  const key = `${cls}|${indoor}|${cut}|${color}`;
  if (!unique && _cache.has(key)) return _cache.get(key);
  const spec = SURFACES[cls] ?? SURFACES.plastic;
  const tex = spec.tex ? surfaceTextures(spec.tex, _quality.detailMaps) : null;
  const params = {
    color: color ?? 0xffffff,
    vertexColors: color == null,
    roughness: spec.rough,
    // Without an environment to mirror, a metal is just a black object.
    metalness: _quality.environment ? (spec.metal ?? 0) : Math.min(0.15, spec.metal ?? 0),
  };
  if (tex?.map) params.map = tex.map;
  if (tex?.normalMap && spec.bump) {
    params.normalMap = tex.normalMap;
    params.normalScale = new THREE.Vector2(spec.bump, spec.bump);
  }
  if (tex?.roughnessMap && spec.roughMap) {
    params.roughnessMap = tex.roughnessMap;
    params.roughness = 1;
  }
  const physical = _quality.physicalGlass && spec.clearcoat;
  const matt = _quality.mattAsLambert && spec.rough >= MATT;
  if (matt) { delete params.roughness; delete params.metalness; }
  const mat = matt ? new THREE.MeshLambertMaterial(params) : physical
    ? new THREE.MeshPhysicalMaterial({ ...params, clearcoat: spec.clearcoat, clearcoatRoughness: 0.12 })
    : new THREE.MeshStandardMaterial(params);
  mat.name = cls;
  patchMaterial(mat, { indoor, cut, size: spec.size ?? 1 });
  if (!unique) _cache.set(key, mat);
  return mat;
}

/** Depth material whose shadow follows the cutaway. */
let _cutDepth = null;
export function cutDepthMaterial() {
  return _cutDepth ??= patchMaterial(
    new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking }), { cut: true });
}

/** Window panes: physical where the tier allows it, otherwise plain smooth glass. */
export function glassMaterial({ color = 0xbfdbe6, opacity = 0.5, emissive = 0x000000, cut = false } = {}) {
  const params = { color, transparent: true, opacity, roughness: 0.05, metalness: 0, emissive, depthWrite: false };
  const mat = _quality.physicalGlass
    ? new THREE.MeshPhysicalMaterial({ ...params, clearcoat: 1, clearcoatRoughness: 0.03, reflectivity: 0.8 })
    : new THREE.MeshStandardMaterial(params);
  return patchMaterial(mat, { cut });
}

/**
 * Light painted onto what is already there — pools of light that cost no light.
 * By default result = surface × (1 + light): the floor's own colour and planks
 * stay visible, right for a sun patch on a lit floor. At night the surface is too
 * dark and blue to multiply (warm light on a lawn came out green), so street lamps
 * and window spill use `glow`, which adds.
 */
export function lightPoolMaterial(map, { glow = false } = {}) {
  return new THREE.MeshBasicMaterial({
    map, color: 0x000000, transparent: true, depthWrite: false, fog: false, toneMapped: false,
    blending: THREE.CustomBlending, blendEquation: THREE.AddEquation,
    blendSrc: glow ? THREE.OneFactor : THREE.DstColorFactor, blendDst: THREE.OneFactor,
  });
}

/**
 * A small procedural sky for reflections: bright above, warm ground below, one
 * soft window-like panel. No HDR file is downloaded.
 */
export function buildEnvironment(renderer) {
  if (!_quality.environment) return null;
  const scene = new THREE.Scene();
  const geo = new THREE.SphereGeometry(10, 24, 16);
  const pos = geo.attributes.position, colors = [];
  const top = new THREE.Color(0xdfeaf6), mid = new THREE.Color(0xf4efe6), low = new THREE.Color(0x8a7760);
  const c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const h = pos.getY(i) / 10;
    if (h >= 0) c.lerpColors(mid, top, Math.sqrt(h)); else c.lerpColors(mid, low, Math.min(1, -h * 2.5));
    colors.push(c.r, c.g, c.b);
  }
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  scene.add(new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide })));
  const panel = new THREE.Mesh(new THREE.PlaneGeometry(5, 4),
    new THREE.MeshBasicMaterial({ color: new THREE.Color(4, 3.8, 3.4), side: THREE.DoubleSide }));
  panel.position.set(4, 6, -5);
  panel.lookAt(0, 0, 0);
  scene.add(panel);
  const pmrem = new THREE.PMREMGenerator(renderer);
  const texture = pmrem.fromScene(scene, 0.03).texture;
  pmrem.dispose();
  geo.dispose();
  return texture;
}
