import * as THREE from 'three';

/**
 * procTextures — shared procedural CanvasTextures for the view layer.
 *
 * All surface textures are (near-)greyscale on purpose: they are used as `map`
 * on materials that keep their own `color`, so the texture multiplies the tint
 * instead of replacing it. That way every existing furniture/wall colour still
 * drives the hue and only the surface detail is added.
 *
 * Every factory is cached per key at module level (one canvas + one GPU upload
 * per texture, however many meshes use it) and returns `null` when there is no
 * DOM — the headless Vitest runtime builds World/Furniture without a document,
 * so callers must fall back to an untextured material.
 */

const _cache = new Map();

const hasDOM = () => typeof globalThis.document?.createElement === 'function';

/** Deterministic LCG — procedural detail must look identical every boot. */
function lcg(seed) {
  let s = seed >>> 0;
  return () => (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296;
}

function canvasTex(key, size, paint, { repeat = null, srgb = true } = {}) {
  if (_cache.has(key)) return _cache.get(key);
  let tex = null;
  if (hasDOM()) {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      paint(ctx, size, lcg);
      tex = new THREE.CanvasTexture(canvas);
      if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
      tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
      if (repeat) tex.repeat.set(repeat[0], repeat[1]);
    }
  }
  _cache.set(key, tex);
  return tex;
}

/** Soft round contact shadow: black with a radial alpha falloff. */
export function shadowBlobTexture() {
  return canvasTex('blob', 64, (ctx, s) => {
    // Wide, flat plateau then a quick fade: a tight gradient puts the whole
    // dark core under the object that casts it, leaving nothing visible.
    const g = ctx.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
    g.addColorStop(0.00, 'rgba(0,0,0,0.78)');
    g.addColorStop(0.50, 'rgba(0,0,0,0.66)');
    g.addColorStop(0.82, 'rgba(0,0,0,0.26)');
    g.addColorStop(1.00, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, s, s);
  }, { srgb: false });
}

/** Wood grain — soft curved streaks. */
export function woodTexture() {
  return canvasTex('wood', 128, (ctx, s, rng) => {
    const rnd = rng(7);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, s, s);
    for (let i = 0; i < 64; i++) {
      const y = rnd() * s;
      const g = Math.round(196 + rnd() * 52);
      ctx.strokeStyle = `rgb(${g},${Math.round(g * 0.96)},${Math.round(g * 0.9)})`;
      ctx.lineWidth = 0.6 + rnd() * 2.2;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.bezierCurveTo(s * 0.3, y + (rnd() - 0.5) * 7, s * 0.7, y + (rnd() - 0.5) * 7, s, y + (rnd() - 0.5) * 5);
      ctx.stroke();
    }
  });
}

/** Woven fabric — fine cross-hatch, reads as upholstery at game zoom. */
export function fabricTexture() {
  return canvasTex('fabric', 64, (ctx, s) => {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, s, s);
    ctx.lineWidth = 1;
    for (let i = 0; i < s; i += 3) {
      ctx.strokeStyle = 'rgba(0,0,0,0.09)';
      ctx.beginPath(); ctx.moveTo(i + 0.5, 0); ctx.lineTo(i + 0.5, s); ctx.stroke();
      ctx.strokeStyle = 'rgba(0,0,0,0.05)';
      ctx.beginPath(); ctx.moveTo(0, i + 2); ctx.lineTo(s, i + 2); ctx.stroke();
    }
  });
}

/** Plaster / wallpaper — very low-amplitude speckle so flat walls aren't dead. */
export function plasterTexture() {
  return canvasTex('plaster', 128, (ctx, s, rng) => {
    const rnd = rng(11);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, s, s);
    for (let i = 0; i < 1400; i++) {
      const a = 0.02 + rnd() * 0.05;
      ctx.fillStyle = rnd() > 0.5 ? `rgba(0,0,0,${a})` : `rgba(255,255,255,${a})`;
      ctx.fillRect(rnd() * s, rnd() * s, 1 + rnd() * 2, 1 + rnd() * 2);
    }
  });
}

/**
 * Coarse aggregate speckle for asphalt and concrete. `repeat` differs per
 * surface (a 140×3.6 road vs a 1.2-wide sidewalk), so it is part of the key.
 */
export function speckleTexture(rx = 1, ry = 1) {
  return canvasTex(`speckle_${rx}_${ry}`, 128, (ctx, s, rng) => {
    const rnd = rng(23);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, s, s);
    for (let i = 0; i < 2600; i++) {
      const g = Math.round(150 + rnd() * 130);
      ctx.fillStyle = `rgba(${g},${g},${g},0.5)`;
      ctx.fillRect(rnd() * s, rnd() * s, 1 + rnd() * 2.2, 1 + rnd() * 2.2);
    }
  }, { repeat: [rx, ry] });
}

/**
 * Parquet planks: staggered rows with per-plank tone so a floor does not read as
 * one tiled swatch. Consumed by World for the merged floor plane, which sets its
 * own `repeat` to keep planks one tile wide at any lot size.
 */
export function parquetTexture() {
  return canvasTex('parquet', 128, (ctx, s) => {
    const rows = 4, seam = 2, rowH = s / rows;
    for (let r = 0; r < rows; r++) {
      let x = (r % 2) * -30;                       // stagger plank ends per row
      while (x < s) {
        const w = 40 + ((r * 53 + x * 17) % 30);
        const shade = 0.88 + (((r * 31 + x * 7) % 10) / 10) * 0.24;
        ctx.fillStyle = `rgb(${Math.round(138 * shade)},${Math.round(107 * shade)},${Math.round(79 * shade)})`;
        ctx.fillRect(x, r * rowH, w - seam, rowH - seam);
        x += w;
      }
    }
  });
}

/** Mottled lawn: deterministic blotches of lighter and darker green. */
export function grassTexture() {
  return canvasTex('grass', 256, (ctx, s, rng) => {
    const rnd = rng(42);
    ctx.fillStyle = '#4e7a3a';
    ctx.fillRect(0, 0, s, s);
    for (let i = 0; i < 320; i++) {
      const shade = 0.9 + rnd() * 0.22;
      ctx.fillStyle = `rgb(${Math.round(78 * shade)},${Math.round(122 * shade)},${Math.round(58 * shade)})`;
      ctx.beginPath();
      ctx.ellipse(rnd() * s, rnd() * s, 4 + rnd() * 14, 3 + rnd() * 9, rnd() * Math.PI, 0, Math.PI * 2);
      ctx.fill();
    }
  }, { repeat: [10, 10] });
}

// ─── Contact shadows ──────────────────────────────────────────────────────────

let _blobGeo = null;
let _blobMat = null;

/**
 * A soft fake contact shadow to sit under an object at floor level.
 * Interior lighting is deliberately shadow-free (see World._buildFloor), so
 * this blob is what keeps furniture and Sims from reading as floating.
 *
 * Geometry and material are shared across every call; the returned mesh is
 * excluded from raycasts so it can never swallow a selection or ground click.
 *
 * @param {number} w  blob width in tiles
 * @param {number} d  blob depth in tiles
 * @returns {THREE.Mesh|null} null in DOM-less (headless) runtimes
 */
export function makeShadowBlob(w = 1, d = 1) {
  const tex = shadowBlobTexture();
  if (!tex) return null;
  if (!_blobGeo) {
    _blobGeo = new THREE.PlaneGeometry(1, 1);
    _blobGeo.rotateX(-Math.PI / 2);
    _blobMat = new THREE.MeshBasicMaterial({
      map: tex, transparent: true, depthWrite: false,
    });
  }
  const mesh = new THREE.Mesh(_blobGeo, _blobMat);
  mesh.scale.set(w, 1, d);
  mesh.position.y = 0.012;
  mesh.renderOrder = -1;      // under everything else that is transparent
  mesh.raycast = () => {};    // never selectable / never blocks a ground click
  return mesh;
}
