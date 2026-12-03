// Two small seamless textures, generated once at load, that give the sea its detail cheaply:
//  - a ripple normal map (sum of many small waves whose wavenumbers fit the tile exactly, so it tiles),
//    sampled twice at different scales/drifts for dense, non-repeating ripples and a sparkly sun path
//  - a foam pattern (bubbly cell edges + fine speckle) that whitewater and swash reveal by thresholding
import * as THREE from 'three';

function seeded(seed) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}

export function rippleNormalTexture(size = 256) {
  const rnd = seeded(7);
  const waves = [];
  for (let i = 0; i < 28; i++) {
    let kx = 0, ky = 0;
    while (kx === 0 && ky === 0) { kx = Math.round((rnd() * 2 - 1) * 14); ky = Math.round((rnd() * 2 - 1) * 14); }
    const k = Math.hypot(kx, ky);
    waves.push({ kx, ky, amp: 1 / Math.pow(k, 1.15), ph: rnd() * Math.PI * 2 });
  }
  const data = new Uint8Array(size * size * 4);
  const tau = Math.PI * 2;
  let maxSlope = 0;
  const gx = new Float32Array(size * size), gy = new Float32Array(size * size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    let dx = 0, dy = 0;
    for (const w of waves) {
      const c = Math.cos(tau * (w.kx * x + w.ky * y) / size + w.ph) * w.amp * tau;
      dx += c * w.kx; dy += c * w.ky;
    }
    const i = y * size + x;
    gx[i] = dx; gy[i] = dy;
    maxSlope = Math.max(maxSlope, Math.abs(dx), Math.abs(dy));
  }
  for (let i = 0; i < size * size; i++) {
    data[i * 4] = Math.round((gx[i] / maxSlope * 0.5 + 0.5) * 255);
    data[i * 4 + 1] = Math.round((gy[i] / maxSlope * 0.5 + 0.5) * 255);
    data[i * 4 + 2] = 255; data[i * 4 + 3] = 255;
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter; tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true; tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

export function foamTexture(size = 256) {
  const rnd = seeded(11);
  const pts = [];
  for (let i = 0; i < 70; i++) pts.push([rnd() * size, rnd() * size, 0.6 + rnd() * 0.8]);
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    // Distances to the two nearest bubble centres (wrapping, so it tiles).
    let f1 = 1e9, f2 = 1e9;
    for (const [px, py, s] of pts) {
      let dx = Math.abs(x - px), dy = Math.abs(y - py);
      if (dx > size / 2) dx = size - dx;
      if (dy > size / 2) dy = size - dy;
      const d = Math.sqrt(dx * dx + dy * dy) * s;
      if (d < f1) { f2 = f1; f1 = d; } else if (d < f2) f2 = d;
    }
    // Bright lacy rims between bubbles, a little fill inside, plus fine speckle.
    const edge = Math.max(0, 1 - (f2 - f1) / 9);
    const v = Math.min(1, edge * 0.85 + 0.25 * Math.max(0, 1 - f1 / 22) + (rnd() - 0.5) * 0.12);
    const i = (y * size + x) * 4;
    data[i] = data[i + 1] = data[i + 2] = Math.round(Math.max(0, v) * 255); data[i + 3] = 255;
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter; tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true; tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

// Sand detail, seamless: R,G = slope of soft wind ripples (wavy, slightly broken up), B = fine grain,
// A = broad patches (lighter/darker sand, and drifting cloud shadows when sampled very large).
export function sandDetailTexture(size = 256) {
  const rnd = seeded(23);
  // Tileable value noise on a wrapping lattice.
  const lattice = (n) => { const v = new Float32Array(n * n); for (let i = 0; i < v.length; i++) v[i] = rnd(); return v; };
  const L1 = lattice(8), L2 = lattice(16), L3 = lattice(32);
  const vnoise = (L, n, x, y) => {
    const fx = x / size * n, fy = y / size * n, ix = Math.floor(fx), iy = Math.floor(fy);
    const tx = fx - ix, ty = fy - iy, sx = tx * tx * (3 - 2 * tx), sy = ty * ty * (3 - 2 * ty);
    const at = (a, b) => L[((b % n + n) % n) * n + ((a % n + n) % n)];
    const a = at(ix, iy) + (at(ix + 1, iy) - at(ix, iy)) * sx, b = at(ix, iy + 1) + (at(ix + 1, iy + 1) - at(ix, iy + 1)) * sx;
    return a + (b - a) * sy;
  };
  const h = new Float32Array(size * size), patch = new Float32Array(size * size);
  const tau = Math.PI * 2;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const warp = vnoise(L1, 8, x, y) * 0.9 + vnoise(L2, 16, x, y) * 0.2;
    // Ripples run across the tile (integer count so it tiles), wavering and fading in and out.
    const fade = vnoise(L1, 8, x + 37, y + 11);
    const ripple = Math.sin(tau * (x * 9 / size + warp)) * fade * fade;
    h[y * size + x] = ripple + vnoise(L3, 32, x, y) * 0.15;
    patch[y * size + x] = vnoise(L1, 8, x + 91, y + 53) * 0.65 + vnoise(L2, 16, x + 7, y + 140) * 0.35;
  }
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const i = y * size + x;
    const dx = h[y * size + ((x + 1) % size)] - h[y * size + ((x - 1 + size) % size)];
    const dy = h[((y + 1) % size) * size + x] - h[((y - 1 + size) % size) * size + x];
    data[i * 4] = Math.round(Math.max(0, Math.min(1, dx * 0.6 + 0.5)) * 255);
    data[i * 4 + 1] = Math.round(Math.max(0, Math.min(1, dy * 0.6 + 0.5)) * 255);
    data[i * 4 + 2] = Math.round(rnd() * 255);
    data[i * 4 + 3] = Math.round(patch[i] * 255);
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter; tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true; tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}
