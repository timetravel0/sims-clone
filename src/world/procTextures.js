import * as THREE from 'three';
import { VIEW } from './materials.js';

/**
 * procTextures — every texture in the game, drawn in code.
 *
 * All surface textures are (near-)greyscale on purpose: they multiply the
 * object's own colour, so palettes stay with the objects and only the surface
 * detail is added here. From the same drawing come, on tiers that can afford
 * them, a normal map (dark = low, so a seam or a grout line is a groove) and a
 * roughness map (grooves are matt, faces keep the material's sheen).
 *
 * Every texture is cached at module level and generated from a fixed seed, so
 * the same house is drawn on every boot. Factories return `null` maps when there
 * is no DOM: the headless Vitest runtime builds furniture without a document.
 */

const _cache = new Map();
let _anisotropy = 1;
let _smoothMips = true;

const hasDOM = () => typeof globalThis.document?.createElement === 'function';

/** Called once at boot. `smoothMips: false` reads one mip level instead of two. */
export function configureTextures({ anisotropy = 1, smoothMips = true } = {}) {
  _anisotropy = Math.max(1, Math.min(8, anisotropy || 1));
  _smoothMips = smoothMips;
}

/** Deterministic LCG — procedural detail must look identical every boot. */
function lcg(seed) {
  let s = seed >>> 0;
  return () => (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296;
}

function makeCanvas(size) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  return { canvas, ctx: canvas.getContext('2d', { willReadFrequently: true }) };
}

function toTexture(canvas, srgb) {
  const tex = new THREE.CanvasTexture(canvas);
  if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = _anisotropy;
  if (!_smoothMips) tex.minFilter = THREE.LinearMipmapNearestFilter;
  return tex;
}

const grey = (g, a = 1) => `rgba(${g | 0},${g | 0},${g | 0},${a})`;

/** Repeats a shape across the edges so the texture tiles without a seam. */
function wrapped(s, x, y, reach, draw) {
  for (const dx of [-s, 0, s]) for (const dy of [-s, 0, s]) {
    if (x + dx > -reach && x + dx < s + reach && y + dy > -reach && y + dy < s + reach) draw(x + dx, y + dy);
  }
}

function speckle(ctx, s, rnd, n, lo, hi, max, alpha) {
  for (let i = 0; i < n; i++) {
    ctx.fillStyle = grey(lo + rnd() * (hi - lo), alpha);
    ctx.fillRect(rnd() * s, rnd() * s, 1 + rnd() * max, 1 + rnd() * max);
  }
}

/** kind → { size, paint, rough:[face, groove] } */
const KINDS = {
  /** Roller-painted wall: soft low-amplitude mottling. */
  plaster: { size: 256, paint(ctx, s) {
    const rnd = lcg(11);
    ctx.fillStyle = grey(247); ctx.fillRect(0, 0, s, s);
    for (let i = 0; i < 1500; i++) {
      const x = rnd() * s, y = rnd() * s, r = 1.5 + rnd() * 4;
      ctx.fillStyle = rnd() > 0.5 ? grey(255, 0.16) : grey(222, 0.16);
      wrapped(s, x, y, r, (a, b) => { ctx.beginPath(); ctx.arc(a, b, r, 0, 7); ctx.fill(); });
    }
  } },
  /** Horizontal boards with a shadow line under each lap. */
  siding: { size: 256, paint(ctx, s) {
    const rnd = lcg(31), rows = 5, h = s / rows;
    for (let r = 0; r < rows; r++) {
      const g = ctx.createLinearGradient(0, r * h, 0, (r + 1) * h);
      const k = 236 + rnd() * 14;
      g.addColorStop(0, grey(k - 26)); g.addColorStop(0.12, grey(k));
      g.addColorStop(0.9, grey(k + 4)); g.addColorStop(0.93, grey(120)); g.addColorStop(1, grey(150));
      ctx.fillStyle = g; ctx.fillRect(0, r * h, s, h + 1);
      for (let i = 0; i < 16; i++) {
        ctx.fillStyle = grey(200, 0.12);
        ctx.fillRect(rnd() * s, r * h + h * 0.14 + rnd() * h * 0.7, 20 + rnd() * 70, 1);
      }
    }
  } },
  /** Staggered roof tiles. */
  shingle: { size: 256, paint(ctx, s) {
    const rnd = lcg(37), rows = 6, cols = 8, h = s / rows, w = s / cols;
    for (let r = 0; r < rows; r++) for (let c = -1; c <= cols; c++) {
      const x = c * w + (r % 2) * w / 2, k = 196 + ((r * 7 + ((c + cols) % cols) * 13) % 9) * 6;
      const g = ctx.createLinearGradient(0, r * h, 0, (r + 1) * h);
      g.addColorStop(0, grey(k - 90)); g.addColorStop(0.18, grey(k)); g.addColorStop(1, grey(k + 8));
      ctx.fillStyle = g; ctx.fillRect(x, r * h, w, h + 1);
      ctx.fillStyle = grey(90); ctx.fillRect(x, r * h, 1.5, h);
    }
    speckle(ctx, s, rnd, 1600, 120, 240, 1.4, 0.18);
  } },
  /** Oak boards: 0.2 units wide, staggered ends, each board its own tone and grain. */
  parquet: { size: 512, rough: [0.4, 0.95], paint(ctx, s) {
    const rnd = lcg(5), rows = 12, h = s / rows;
    for (let r = 0; r < rows; r++) {
      let x = -rnd() * 160;
      const first = x, end = s + first;
      while (x < end) {
        const w = Math.min(150 + rnd() * 110, end - x), len = end - x - w < 60 ? end - x : w;
        const k = 198 + rnd() * 50;
        for (const dx of [0, s]) {
          ctx.save();
          ctx.beginPath(); ctx.rect(x + dx, r * h, len, h); ctx.clip();
          ctx.fillStyle = `rgb(${k | 0},${(k * 0.975) | 0},${(k * 0.94) | 0})`;
          ctx.fillRect(x + dx, r * h, len, h);
          const g = lcg((r * 991 + Math.round((x - first) * 7)) | 0);
          for (let i = 0; i < 9; i++) {
            const y = r * h + g() * h;
            ctx.strokeStyle = grey(k - 30 - g() * 34, 0.34);
            ctx.lineWidth = 0.6 + g() * 1.3;
            ctx.beginPath(); ctx.moveTo(x + dx, y);
            ctx.bezierCurveTo(x + dx + len * 0.3, y + (g() - 0.5) * 9, x + dx + len * 0.7, y + (g() - 0.5) * 9, x + dx + len, y + (g() - 0.5) * 6);
            ctx.stroke();
          }
          ctx.fillStyle = grey(86); ctx.fillRect(x + dx, r * h, 1.6, h);
          ctx.restore();
        }
        x += len;
      }
      ctx.fillStyle = grey(86); ctx.fillRect(0, r * h, s, 1.6);
    }
  } },
  /** Half-unit ceramic tiles with recessed grout. */
  tile: { size: 256, rough: [0.2, 0.95], paint(ctx, s) {
    const rnd = lcg(3), n = 2, w = s / n;
    ctx.fillStyle = grey(150); ctx.fillRect(0, 0, s, s);
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
      ctx.fillStyle = grey(238 + rnd() * 14);
      ctx.beginPath(); ctx.roundRect(c * w + 2.5, r * w + 2.5, w - 5, w - 5, 4); ctx.fill();
      ctx.fillStyle = grey(255, 0.25); ctx.fillRect(c * w + 6, r * w + 5, w - 12, 2);
    }
    speckle(ctx, s, rnd, 500, 215, 255, 2, 0.2);
  } },
  /** Short pile. */
  carpet: { size: 256, paint(ctx, s) {
    const rnd = lcg(17);
    ctx.fillStyle = grey(228); ctx.fillRect(0, 0, s, s);
    for (let i = 0; i < 9000; i++) {
      ctx.fillStyle = grey(178 + rnd() * 77, 0.5);
      ctx.fillRect(rnd() * s, rnd() * s, 1 + rnd() * 1.4, 2 + rnd() * 2);
    }
  } },
  /** Wood grain along u. */
  wood: { size: 256, paint(ctx, s) {
    const rnd = lcg(7);
    ctx.fillStyle = grey(244); ctx.fillRect(0, 0, s, s);
    for (let i = 0; i < 90; i++) {
      const y = rnd() * s, g = 180 + rnd() * 62;
      ctx.strokeStyle = `rgba(${g | 0},${(g * 0.97) | 0},${(g * 0.93) | 0},0.7)`;
      ctx.lineWidth = 0.5 + rnd() * 2.4;
      const b = (rnd() - 0.5) * 16;
      for (const dy of [-s, 0, s]) {
        ctx.beginPath(); ctx.moveTo(0, y + dy);
        ctx.bezierCurveTo(s * 0.3, y + dy + b, s * 0.7, y + dy - b, s, y + dy); ctx.stroke();
      }
    }
  } },
  /** Woven upholstery. */
  fabric: { size: 64, paint(ctx, s) {
    ctx.fillStyle = grey(250); ctx.fillRect(0, 0, s, s);
    for (let y = 0; y < s; y += 4) for (let x = 0; x < s; x += 4) {
      const over = ((x + y) / 4) % 2 === 0;
      ctx.fillStyle = grey(over ? 255 : 230); ctx.fillRect(x, y, 4, 4);
      ctx.fillStyle = grey(200, 0.35);
      if (over) ctx.fillRect(x, y + 3, 4, 1); else ctx.fillRect(x + 3, y, 1, 4);
    }
  } },
  /** Bed linen: soft folds rather than weave. */
  linen: { size: 256, paint(ctx, s) {
    const rnd = lcg(29);
    ctx.fillStyle = grey(246); ctx.fillRect(0, 0, s, s);
    for (let i = 0; i < 26; i++) {
      const x = rnd() * s, w = 10 + rnd() * 30;
      const g = ctx.createLinearGradient(x, 0, x + w, 0);
      g.addColorStop(0, grey(205, 0)); g.addColorStop(0.5, grey(205, 0.3)); g.addColorStop(1, grey(205, 0));
      ctx.fillStyle = g; ctx.fillRect(x, 0, w, s);
    }
  } },
  speckle: { size: 256, paint(ctx, s) {
    ctx.fillStyle = grey(236); ctx.fillRect(0, 0, s, s);
    speckle(ctx, s, lcg(23), 5200, 176, 255, 2.2, 0.42);
  } },
  asphalt: { size: 256, paint(ctx, s) {
    const rnd = lcg(41);
    ctx.fillStyle = grey(214); ctx.fillRect(0, 0, s, s);
    speckle(ctx, s, rnd, 9000, 130, 255, 1.8, 0.5);
  } },
  /** Lawn: thousands of short blades; the large-scale variation is in vertex colours. */
  grass: { size: 512, paint(ctx, s) {
    const rnd = lcg(42);
    ctx.fillStyle = grey(206); ctx.fillRect(0, 0, s, s);
    ctx.lineCap = 'round';
    for (let i = 0; i < 9000; i++) {
      const x = rnd() * s, y = rnd() * s, l = 4 + rnd() * 7, a = -Math.PI / 2 + (rnd() - 0.5) * 1.5;
      ctx.strokeStyle = grey(158 + rnd() * 97, 0.55);
      ctx.lineWidth = 0.9 + rnd() * 1.1;
      wrapped(s, x, y, 12, (px, py) => {
        ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(px + Math.cos(a) * l, py + Math.sin(a) * l); ctx.stroke();
      });
    }
  } },
  /** Overlapping leaves. */
  leaf: { size: 256, paint(ctx, s) {
    const rnd = lcg(53);
    ctx.fillStyle = grey(150); ctx.fillRect(0, 0, s, s);
    for (let i = 0; i < 900; i++) {
      const x = rnd() * s, y = rnd() * s, a = rnd() * 7, r = 5 + rnd() * 6;
      ctx.fillStyle = grey(170 + rnd() * 85, 0.85);
      wrapped(s, x, y, 12, (px, py) => {
        ctx.beginPath(); ctx.ellipse(px, py, r, r * 0.45, a, 0, 7); ctx.fill();
      });
    }
  } },
};

/** Sobel normal map (and optional roughness map) from a drawing's luminance. */
function deriveDetail(ctx, s, rough) {
  const src = ctx.getImageData(0, 0, s, s).data;
  const lum = new Float32Array(s * s);
  for (let i = 0; i < lum.length; i++) lum[i] = src[i * 4 + 1] / 255;
  const n = makeCanvas(s), nd = n.ctx.createImageData(s, s);
  const r = rough ? makeCanvas(s) : null, rd = r?.ctx.createImageData(s, s);
  const strength = 2.2;
  for (let y = 0; y < s; y++) {
    const yu = ((y + s - 1) % s) * s, yd = ((y + 1) % s) * s, y0 = y * s;
    for (let x = 0; x < s; x++) {
      const xl = (x + s - 1) % s, xr = (x + 1) % s, o = (y0 + x) * 4;
      const dx = (lum[y0 + xl] - lum[y0 + xr]) * strength;
      const dy = (lum[yd + x] - lum[yu + x]) * strength;
      const k = 1 / Math.sqrt(dx * dx + dy * dy + 1);
      nd.data[o] = (dx * k * 0.5 + 0.5) * 255;
      nd.data[o + 1] = (dy * k * 0.5 + 0.5) * 255;
      nd.data[o + 2] = (k * 0.5 + 0.5) * 255;
      nd.data[o + 3] = 255;
      if (rd) {
        const g = Math.min(1, Math.max(0, (0.8 - lum[y0 + x]) / 0.4));
        const v = (rough[0] + (rough[1] - rough[0]) * g) * 255;
        rd.data[o] = rd.data[o + 1] = rd.data[o + 2] = v; rd.data[o + 3] = 255;
      }
    }
  }
  n.ctx.putImageData(nd, 0, 0);
  if (r) r.ctx.putImageData(rd, 0, 0);
  return { normalMap: toTexture(n.canvas, false), roughnessMap: r ? toTexture(r.canvas, false) : null };
}

/**
 * The texture set of a surface kind.
 * @param {string} kind key of KINDS
 * @param {boolean} detail also derive normal/roughness maps
 * @returns {{map:THREE.Texture|null, normalMap?:THREE.Texture, roughnessMap?:THREE.Texture|null}}
 */
export function surfaceTextures(kind, detail = false) {
  const key = `${kind}|${detail}`;
  if (_cache.has(key)) return _cache.get(key);
  let set = { map: null };
  const def = KINDS[kind];
  if (def && hasDOM()) {
    const { canvas, ctx } = makeCanvas(def.size);
    if (ctx) {
      def.paint(ctx, def.size);
      set = { map: toTexture(canvas, true), ...(detail ? deriveDetail(ctx, def.size, def.rough) : {}) };
    }
  }
  _cache.set(key, set);
  return set;
}

/** Soft radial falloff, white on black: contact shadows and pools of light. */
export function radialTexture(kind = 'soft') {
  const key = `radial_${kind}`;
  if (_cache.has(key)) return _cache.get(key);
  let tex = null;
  if (hasDOM()) {
    const { canvas, ctx } = makeCanvas(128);
    if (ctx) {
      const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
      if (kind === 'blob') {
        g.addColorStop(0, 'rgba(0,0,0,0.9)'); g.addColorStop(0.45, 'rgba(0,0,0,0.62)');
        g.addColorStop(0.8, 'rgba(0,0,0,0.16)'); g.addColorStop(1, 'rgba(0,0,0,0)');
      } else {
        ctx.fillStyle = '#000'; ctx.fillRect(0, 0, 128, 128);
        g.addColorStop(0, '#fff'); g.addColorStop(0.2, '#c4c4c4'); g.addColorStop(0.4, '#6c6c6c');
        g.addColorStop(0.6, '#2c2c2c'); g.addColorStop(0.8, '#0b0b0b'); g.addColorStop(1, '#000');
      }
      ctx.fillStyle = g; ctx.fillRect(0, 0, 128, 128);
      tex = toTexture(canvas, kind === 'blob');
      tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
    }
  }
  _cache.set(key, tex);
  return tex;
}

// ─── Contact shadows ──────────────────────────────────────────────────────────

let _blobGeo = null;
let _blobMat = null;

/** Real shadows do most of the work by day, so the blob steps back (0…1). */
export function setBlobStrength(k) { if (_blobMat) _blobMat.opacity = k; }

/**
 * An elliptical contact shadow at floor level, shifted away from the key light
 * through a shared uniform so every blob in the house leans the same way.
 *
 * Geometry and material are shared across every call; the returned mesh is
 * excluded from raycasts so it can never swallow a selection or ground click.
 *
 * @param {number} w  blob width in tiles
 * @param {number} d  blob depth in tiles
 * @returns {THREE.Mesh|null} null in DOM-less (headless) runtimes
 */
export function makeShadowBlob(w = 1, d = 1) {
  const tex = radialTexture('blob');
  if (!tex) return null;
  if (!_blobGeo) {
    _blobGeo = new THREE.PlaneGeometry(1, 1);
    _blobGeo.rotateX(-Math.PI / 2);
    _blobMat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, opacity: 0.4 });
    _blobMat.onBeforeCompile = (shader) => {
      shader.uniforms.uBlobShift = VIEW.uBlobShift;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nuniform vec2 uBlobShift;')
        .replace('#include <project_vertex>', `vec4 blobWorld = modelMatrix * vec4(transformed, 1.0);
          blobWorld.xz += uBlobShift;
          vec4 mvPosition = viewMatrix * blobWorld;
          gl_Position = projectionMatrix * mvPosition;`);
    };
  }
  const mesh = new THREE.Mesh(_blobGeo, _blobMat);
  mesh.scale.set(w, 1, d);
  mesh.position.y = 0.022;
  mesh.renderOrder = -1;      // under everything else that is transparent
  mesh.raycast = () => {};    // never selectable / never blocks a ground click
  return mesh;
}
