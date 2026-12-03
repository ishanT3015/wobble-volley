// Plush body builder. The original models had arms and legs as separate beans stuck onto the torso; here the
// torso, arms and legs become ONE seamless soft surface: a signed-distance field (the original torso shape,
// chunky tapered arms ending in mitten paws, cozy plush feet) smooth-unioned and meshed with surface nets.
// Limbs bend through skin weights in the soft-body shader, so shoulders and hips stretch like fabric.
// Belly/bib patches are baked into the vertex colours instead of being separate stickers.
import * as THREE from 'three';
import { LOOKS, baseName } from './looks.js';

const LIMB_MESH = /^(Arm|Leg|Flipper)\d*$/;
const PATCH_MESH = /^(Belly|Bib|FaceWhite)\d*$/;
const LIMB_NODES = ['Arm_L', 'Arm_R', 'Leg_L', 'Leg_R'];

// Arms are meshed raised out to the side (an A-pose) so they never touch the belly while the surface is
// built; the shader rotates them back down by the same amount.
const BIND_SPREAD = 0.65;

const _v = new THREE.Vector3();

// ───────────── distance functions ─────────────
const smin = (a, b, k) => { const h = Math.max(k - Math.abs(a - b), 0) / k; return Math.min(a, b) - h * h * k * 0.25; };

function roundCone(p, a, b, ra, rb) {
  const bx = b.x - a.x, by = b.y - a.y, bz = b.z - a.z;
  const px = p.x - a.x, py = p.y - a.y, pz = p.z - a.z;
  const t = Math.max(0, Math.min(1, (px * bx + py * by + pz * bz) / (bx * bx + by * by + bz * bz)));
  const dx = px - bx * t, dy = py - by * t, dz = pz - bz * t;
  return Math.sqrt(dx * dx + dy * dy + dz * dz) - (ra + (rb - ra) * t);
}

// Ellipsoid (approximate distance) in its own frame: inv maps rig space into unit-axis local space.
function ellipsoid(p, inv, r) {
  _v.copy(p).applyMatrix4(inv);
  const ax = _v.x / r.x, ay = _v.y / r.y, az = _v.z / r.z;
  const bx = ax / r.x, by = ay / r.y, bz = az / r.z;
  const k0 = Math.sqrt(ax * ax + ay * ay + az * az), k1 = Math.sqrt(bx * bx + by * by + bz * bz);
  return k1 > 1e-6 ? (k0 * (k0 - 1)) / k1 : -Math.min(r.x, r.y, r.z);
}

// A flat, tapered paddle (penguin flipper): a rounded cone through shoulder → mid → tip, squashed along the
// flipper's own thin axis so its cross-section is a flat oval instead of a round sausage.
function flatFin(S, M, T, rS, rM, rT, flat, side) {
  const a = T.clone().sub(S).normalize();
  const n = new THREE.Vector3(side, 0, 0).addScaledVector(a, -side * a.x).normalize();
  const w = new THREE.Vector3().crossVectors(a, n);
  const local = (p, out) => { _f.subVectors(p, S); return out.set(_f.dot(n) / flat, _f.dot(a), _f.dot(w)); };
  const m = local(M, new THREE.Vector3()), t = local(T, new THREE.Vector3()), o = new THREE.Vector3();
  const box = new THREE.Box3().setFromPoints([S, M, T]).expandByScalar(rS);
  const q = new THREE.Vector3();
  const d = p => {
    local(p, q);
    return smin(roundCone(q, o, m, rS, rM), roundCone(q, m, t, rM, rT), 0.08) * flat;
  };
  return { d, box };
}
const _f = new THREE.Vector3();

// The original torso as a radial height field around its centre: exact shape, cheap distance.
function radialField(mesh, toRig, center) {
  const NT = 96, NP = 192;
  const R = new Float32Array(NT * NP);
  const pos = mesh.geometry.attributes.position;
  const pts = [];
  for (let i = 0; i < pos.count; i++) pts.push(_v.fromBufferAttribute(pos, i).applyMatrix4(toRig).sub(center).clone());
  const index = mesh.geometry.index;
  const tri = i => (index ? index.getX(i) : i);
  const triCount = (index ? index.count : pos.count) / 3;
  const dir = new THREE.Vector3(), e1 = new THREE.Vector3(), e2 = new THREE.Vector3(), pv = new THREE.Vector3(), qv = new THREE.Vector3();
  const sph = v => [Math.acos(Math.max(-1, Math.min(1, v.y / v.length()))), Math.atan2(v.z, v.x)];
  for (let t = 0; t < triCount; t++) {
    const a = pts[tri(t * 3)], b = pts[tri(t * 3 + 1)], c = pts[tri(t * 3 + 2)];
    const sa = sph(a), sb = sph(b), sc = sph(c);
    const tMin = Math.min(sa[0], sb[0], sc[0]), tMax = Math.max(sa[0], sb[0], sc[0]);
    let ps = [sa[1], sb[1], sc[1]];
    if (Math.max(...ps) - Math.min(...ps) > Math.PI) ps = ps.map(p => (p < 0 ? p + Math.PI * 2 : p));
    let pMin = Math.min(...ps), pMax = Math.max(...ps);
    const nearPole = Math.min(Math.sin(sa[0]), Math.sin(sb[0]), Math.sin(sc[0])) < 0.08;
    if (nearPole || pMax - pMin > Math.PI) { pMin = -Math.PI; pMax = Math.PI; }
    const i0 = Math.max(0, Math.floor(tMin / Math.PI * NT - 0.5)), i1 = Math.min(NT - 1, Math.ceil(tMax / Math.PI * NT - 0.5));
    const j0 = Math.floor((pMin + Math.PI) / (Math.PI * 2) * NP - 0.5), j1 = Math.ceil((pMax + Math.PI) / (Math.PI * 2) * NP - 0.5);
    e1.subVectors(b, a); e2.subVectors(c, a);
    for (let i = i0; i <= i1; i++) {
      const th = (i + 0.5) / NT * Math.PI, st = Math.sin(th), ct = Math.cos(th);
      for (let jj = j0; jj <= j1; jj++) {
        const j = ((jj % NP) + NP) % NP;
        const ph = (j + 0.5) / NP * Math.PI * 2 - Math.PI;
        dir.set(st * Math.cos(ph), ct, st * Math.sin(ph));
        // Möller–Trumbore from the centre.
        pv.crossVectors(dir, e2);
        const det = e1.dot(pv);
        if (Math.abs(det) < 1e-9) continue;
        qv.copy(a).negate();
        const u = qv.dot(pv) / det;
        if (u < -1e-4 || u > 1.0001) continue;
        qv.cross(e1);
        const w = dir.dot(qv) / det;
        if (w < -1e-4 || u + w > 1.0001) continue;
        const dist = e2.dot(qv) / det;
        if (dist > R[i * NP + j]) R[i * NP + j] = dist;
      }
    }
  }
  // Fill any direction the rasteriser missed from its neighbours.
  for (let pass = 0; pass < 4; pass++) {
    for (let i = 0; i < NT; i++) for (let j = 0; j < NP; j++) {
      if (R[i * NP + j] > 0) continue;
      let s = 0, n = 0;
      for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const ii = i + di; if (ii < 0 || ii >= NT) continue;
        const v = R[ii * NP + ((j + dj + NP) % NP)]; if (v > 0) { s += v; n++; }
      }
      if (n) R[i * NP + j] = s / n;
    }
  }
  return p => {
    const x = p.x - center.x, y = p.y - center.y, z = p.z - center.z;
    const L = Math.sqrt(x * x + y * y + z * z);
    if (L < 1e-5) return -R[0];
    const ft = Math.acos(Math.max(-1, Math.min(1, y / L))) / Math.PI * NT - 0.5;
    const fp = (Math.atan2(z, x) + Math.PI) / (Math.PI * 2) * NP - 0.5;
    const i = Math.max(0, Math.min(NT - 2, Math.floor(ft))), ti = Math.max(0, Math.min(1, ft - i));
    const jf = Math.floor(fp), tj = fp - jf, j0 = ((jf % NP) + NP) % NP, j1 = (j0 + 1) % NP;
    const r0 = R[i * NP + j0] * (1 - tj) + R[i * NP + j1] * tj;
    const r1 = R[(i + 1) * NP + j0] * (1 - tj) + R[(i + 1) * NP + j1] * tj;
    return (L - (r0 * (1 - ti) + r1 * ti)) * 0.92;
  };
}

// ───────────── surface nets ─────────────
function surfaceNets(f, min, h, nx, ny, nz) {
  // Coarse pass every other sample; full-res samples are only evaluated near the surface (elsewhere the
  // coarse value is interpolated, which keeps the sign right).
  const field = new Float32Array(nx * ny * nz);
  const p = new THREE.Vector3();
  const mx = (nx + 1) >> 1, my = (ny + 1) >> 1, mz = (nz + 1) >> 1;
  const coarse = new Float32Array(mx * my * mz);
  for (let k = 0; k < mz; k++) for (let j = 0; j < my; j++) for (let i = 0; i < mx; i++) {
    coarse[i + mx * (j + my * k)] = f(p.set(min.x + i * 2 * h, min.y + j * 2 * h, min.z + k * 2 * h));
  }
  const safe = h * 2 * 1.8;
  const val8 = new Float32Array(8);
  for (let ck = 0; ck < mz; ck++) for (let cj = 0; cj < my; cj++) for (let ci = 0; ci < mx; ci++) {
    // The 8 coarse corners of this coarse cell (clamped at the far edges).
    const i1 = Math.min(ci + 1, mx - 1), j1 = Math.min(cj + 1, my - 1), k1 = Math.min(ck + 1, mz - 1);
    val8[0] = coarse[ci + mx * (cj + my * ck)]; val8[1] = coarse[i1 + mx * (cj + my * ck)];
    val8[2] = coarse[ci + mx * (j1 + my * ck)]; val8[3] = coarse[i1 + mx * (j1 + my * ck)];
    val8[4] = coarse[ci + mx * (cj + my * k1)]; val8[5] = coarse[i1 + mx * (cj + my * k1)];
    val8[6] = coarse[ci + mx * (j1 + my * k1)]; val8[7] = coarse[i1 + mx * (j1 + my * k1)];
    let lo = val8[0], hi = val8[0];
    for (let c = 1; c < 8; c++) { if (val8[c] < lo) lo = val8[c]; if (val8[c] > hi) hi = val8[c]; }
    const far = lo > safe || hi < -safe;
    for (let dk = 0; dk < 2; dk++) for (let dj = 0; dj < 2; dj++) for (let di = 0; di < 2; di++) {
      const i = ci * 2 + di, j = cj * 2 + dj, k = ck * 2 + dk;
      if (i >= nx || j >= ny || k >= nz) continue;
      const idx = i + nx * (j + ny * k);
      if (far) {
        const tx = di * 0.5, ty = dj * 0.5, tz = dk * 0.5;
        const a = val8[0] + (val8[1] - val8[0]) * tx, b = val8[2] + (val8[3] - val8[2]) * tx;
        const c = val8[4] + (val8[5] - val8[4]) * tx, d = val8[6] + (val8[7] - val8[6]) * tx;
        const e = a + (b - a) * ty, g = c + (d - c) * ty;
        field[idx] = e + (g - e) * tz;
      } else field[idx] = f(p.set(min.x + i * h, min.y + j * h, min.z + k * h));
    }
  }
  // One vertex per cell the surface passes through, at the mean of its edge crossings.
  const nxy = nx * ny;
  const cx = nx - 1, cy = ny - 1, cz = nz - 1, cxy = cx * cy;
  const cellV = new Int32Array(cx * cy * cz).fill(-1);
  const verts = [];
  const off = [0, 1, nx, nx + 1, nxy, nxy + 1, nxy + nx, nxy + nx + 1];
  const CX = [0, 1, 0, 1, 0, 1, 0, 1], CY = [0, 0, 1, 1, 0, 0, 1, 1], CZ = [0, 0, 0, 0, 1, 1, 1, 1];
  const EA = [0, 2, 4, 6, 0, 1, 4, 5, 0, 1, 2, 3], EB = [1, 3, 5, 7, 2, 3, 6, 7, 4, 5, 6, 7];
  const val = new Float32Array(8);
  for (let k = 0; k < cz; k++) for (let j = 0; j < cy; j++) {
    let base = nx * (j + ny * k);
    for (let i = 0; i < cx; i++, base++) {
      const neg = field[base] < 0;
      let mixed = false;
      for (let c = 1; c < 8; c++) if ((field[base + off[c]] < 0) !== neg) { mixed = true; break; }
      if (!mixed) continue;
      for (let c = 0; c < 8; c++) val[c] = field[base + off[c]];
      let sx = 0, sy = 0, sz = 0, n = 0;
      for (let e = 0; e < 12; e++) {
        const a = EA[e], b = EB[e];
        if ((val[a] < 0) === (val[b] < 0)) continue;
        const t = val[a] / (val[a] - val[b]);
        sx += CX[a] + (CX[b] - CX[a]) * t;
        sy += CY[a] + (CY[b] - CY[a]) * t;
        sz += CZ[a] + (CZ[b] - CZ[a]) * t;
        n++;
      }
      cellV[i + cx * j + cxy * k] = verts.length / 3;
      verts.push(min.x + (i + sx / n) * h, min.y + (j + sy / n) * h, min.z + (k + sz / n) * h);
    }
  }
  // One quad per grid edge the surface crosses, joining the four cells around that edge.
  const quads = [];
  const quad = (a, b, c, d, flip) => { if (a < 0 || b < 0 || c < 0 || d < 0) return; quads.push(flip ? [a, d, c, b] : [a, b, c, d]); };
  const C = (i, j, k) => cellV[i + cx * j + cxy * k];
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) {
    let base = nx * (j + ny * k);
    for (let i = 0; i < nx; i++, base++) {
      const a = field[base] < 0;
      if (i < cx && j > 0 && j < cy && k > 0 && k < cz && (field[base + 1] < 0) !== a) quad(C(i, j - 1, k - 1), C(i, j, k - 1), C(i, j, k), C(i, j - 1, k), !a);
      if (j < cy && i > 0 && i < cx && k > 0 && k < cz && (field[base + nx] < 0) !== a) quad(C(i - 1, j, k - 1), C(i - 1, j, k), C(i, j, k), C(i, j, k - 1), !a);
      if (k < cz && i > 0 && i < cx && j > 0 && j < cy && (field[base + nxy] < 0) !== a) quad(C(i - 1, j - 1, k), C(i, j - 1, k), C(i, j, k), C(i - 1, j, k), !a);
    }
  }
  return { verts, quads };
}

function gradient(f, p, out, e = 0.003) {
  const x = p.x, y = p.y, z = p.z, q = _q;
  out.set(
    f(q.set(x + e, y, z)) - f(q.set(x - e, y, z)),
    f(q.set(x, y + e, z)) - f(q.set(x, y - e, z)),
    f(q.set(x, y, z + e)) - f(q.set(x, y, z - e)));
  return out.multiplyScalar(1 / (2 * e));
}
const _q = new THREE.Vector3();

// Mesh a small distance field into a standalone geometry (positions in rig space, outward normals).
function meshField(d, box, h) {
  const min = box.min, size = box.getSize(new THREE.Vector3());
  const nx = Math.ceil(size.x / h) + 1, ny = Math.ceil(size.y / h) + 1, nz = Math.ceil(size.z / h) + 1;
  const { verts, quads } = surfaceNets(d, min, h, nx, ny, nz);
  const n = verts.length / 3, position = new Float32Array(n * 3), normal = new Float32Array(n * 3);
  const p = new THREE.Vector3(), g = new THREE.Vector3();
  for (let i = 0; i < n; i++) {
    p.fromArray(verts, i * 3);
    const v = d(p);
    gradient(d, p, g);
    const gl = g.lengthSq();
    if (gl > 1e-8) p.addScaledVector(g, -v / gl);
    p.toArray(position, i * 3);
    g.normalize().toArray(normal, i * 3);
  }
  const index = [];
  for (const [a, b, c, e] of quads) index.push(a, b, c, a, c, e);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(position, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
  geo.setIndex(index);
  return geo;
}

// ───────────── redesigned bodies ─────────────
// look.shape.parts: ellipsoids { c, r, rot?, k? } smooth-unioned into a new torso.
function shapeField(spec) {
  const parts = spec.parts.map(s => ({
    inv: new THREE.Matrix4().compose(new THREE.Vector3(...s.c), new THREE.Quaternion().setFromEuler(new THREE.Euler(...(s.rot || [0, 0, 0]))), new THREE.Vector3(1, 1, 1)).invert(),
    r: new THREE.Vector3(...s.r),
    k: s.k ?? spec.k,
  }));
  const box = new THREE.Box3();
  for (const s of spec.parts) {
    const m = Math.max(...s.r);
    box.expandByPoint(new THREE.Vector3(s.c[0] - m, s.c[1] - m, s.c[2] - m)).expandByPoint(new THREE.Vector3(s.c[0] + m, s.c[1] + m, s.c[2] + m));
  }
  const d = p => {
    let v = ellipsoid(p, parts[0].inv, parts[0].r);
    for (let i = 1; i < parts.length; i++) v = smin(v, ellipsoid(p, parts[i].inv, parts[i].r), parts[i].k);
    return v;
  };
  return { d, box };
}

// Dress the new body: drop parts that no longer fit, slide every face bit and accessory that sat on the old
// torso onto the new surface (keeping its old depth), and fit a ring accessory snugly around the neck.
function redressBody(scene, bodyRig, spec, dOld, dNew, toRigM) {
  for (const o of [...bodyRig.children]) if (o.isMesh && spec.drop?.test(o.name)) o.removeFromParent();
  const g = new THREE.Vector3(), c = new THREE.Vector3(), box = new THREE.Box3();
  // Eye shines ride on their eye and tongues/teeth in their mouth; everything else is seated on its own,
  // no further out than flush with the new surface.
  const FOLLOWER = /^(EyeShine|Tongue|Tooth)/;
  const centre = o => box.setFromObject(o).getCenter(new THREE.Vector3()).applyMatrix4(toRigM);
  const anchors = [];
  for (const o of [...bodyRig.children]) {
    if (!o.isMesh || o.name === 'Torso' || o.name === spec.scarf || PATCH_MESH.test(o.name) || FOLLOWER.test(o.name)) continue;
    c.copy(centre(o));
    const d0 = dOld(c);
    if (Math.abs(d0) > 0.2) continue;
    const target = Math.min(d0, 0.015);
    const start = c.clone();
    for (let it = 0; it < 6; it++) {
      gradient(dNew, c, g);
      const gl = g.lengthSq();
      if (gl < 1e-8) break;
      c.addScaledVector(g, (target - dNew(c)) / gl);
    }
    const shift = c.clone().sub(start);
    o.position.add(shift);
    anchors.push({ at: start, shift });
  }
  for (const o of [...bodyRig.children]) {
    if (!o.isMesh || !FOLLOWER.test(o.name) || !anchors.length) continue;
    const at = centre(o);
    const near = anchors.reduce((a, b) => (a.at.distanceTo(at) < b.at.distanceTo(at) ? a : b));
    o.position.add(near.shift);
  }
  // Patches (bib, face mask) are baked from their footprint, so they just need to face the new surface.
  if (spec.scarf) {
    const ring = scene.getObjectByName(spec.scarf);
    const y = spec.scarfY;
    const reach = (dx, dz) => { let t = 0; while (t < 1.5 && dNew(c.set(dx * t, y, dz * t)) < 0) t += 0.005; return t; };
    const rx = reach(1, 0), front = reach(0, 1), back = reach(0, -1);
    ring.updateMatrixWorld();
    box.setFromObject(ring);
    const size = box.getSize(new THREE.Vector3());
    // Sit on top of the fur, not buried in it.
    const pad = spec.scarfPad ?? 0.065;
    ring.scale.x *= (rx + pad) * 2 / size.x;
    ring.scale.z *= ((front + back) / 2 + pad) * 2 / size.z;
    ring.scale.y *= spec.scarfThick ?? 1;
    ring.position.set(0, y, (front - back) / 2);
  }
  bodyRig.updateMatrixWorld(true);
}

// A tapered tail connecting the body to a tail fin that would otherwise float (Reef). It hangs off the
// tail rig so it wags with the fin, and grows the same fur as the body.
function buildTailStalk(scene, spec, toRig) {
  const node = scene.getObjectByName('TailRig');
  const fin = node.children.find(c => c.isMesh);
  const a = new THREE.Vector3(...spec.from), b = new THREE.Vector3(...spec.to);
  const d = p => roundCone(p, a, b, spec.r[0], spec.r[1]);
  const box = new THREE.Box3().setFromPoints([a, b]).expandByScalar(spec.r[0] + 0.06);
  const geo = meshField(d, box, 0.022);
  const inv = toRig(node).invert();
  geo.applyMatrix4(inv);
  geo.computeBoundingSphere();
  const mesh = new THREE.Mesh(geo, fin.material.clone());
  mesh.material.name = fin.material.name;
  mesh.name = 'TailStalk';
  node.add(mesh);
}

// ───────────── the builder ─────────────
export function buildPlush(scene, id) {
  const look = LOOKS[id];
  const shape = { arm: 1, paw: 1, leg: 1, foot: 1, ...look.body };
  const custom = look.shape;
  const bodyRig = scene.getObjectByName('BodyRig');
  // A redesigned body can move the shoulders and tail out to suit its new silhouette.
  if (custom?.armX) for (const n of ['Arm_L', 'Arm_R']) { const o = scene.getObjectByName(n); o.position.x = Math.sign(o.position.x) * custom.armX; }
  if (custom?.tailZ) scene.getObjectByName('TailRig').position.z = custom.tailZ;
  scene.updateMatrixWorld(true);
  const toRigM = bodyRig.matrixWorld.clone().invert();
  const toRig = o => new THREE.Matrix4().multiplyMatrices(toRigM, o.matrixWorld);
  const torso = scene.getObjectByName('Torso');
  // Bands that belong on a limb (Reef's fin bands) ride along with it, wrapped snugly around the flipper:
  // same tilt as the flipper, sized to its cross-section at that height plus the fur.
  if (look.limbBands) {
    for (const o of [...bodyRig.children]) {
      if (!o.isMesh || !look.limbBands.test(o.name)) continue;
      const arm = scene.getObjectByName(toRig(o).elements[12] < 0 ? 'Arm_L' : 'Arm_R');
      arm.attach(o);
      const limb = arm.children.find(c => c.isMesh && LIMB_MESH.test(c.name));
      if (!limb) continue;
      o.geometry.computeBoundingBox();
      const g = o.geometry.boundingBox.getSize(new THREE.Vector3()).multiplyScalar(0.5);
      const t = (o.position.y - limb.position.y) / limb.scale.y;
      const across = Math.sqrt(Math.max(0.2, 1 - t * t));
      const fur = 0.03;
      o.rotation.copy(limb.rotation);
      o.position.copy(limb.position).add(new THREE.Vector3(0, t * limb.scale.y, 0).applyEuler(limb.rotation));
      o.scale.set((limb.scale.x * shape.arm * across + fur) / g.x, o.scale.y * 1.3, (limb.scale.z * shape.arm * across + fur) / g.z);
    }
    scene.updateMatrixWorld(true);
  }
  const colorOf = mat => new THREE.Color(look.colors[baseName(mat.name)] ?? mat.color);
  const tipOf = mat => {
    const t = look.tips?.[baseName(mat.name)];
    return t ? new THREE.Color(t) : colorOf(mat).lerp(new THREE.Color('#ffffff'), 0.4);
  };
  const furOf = mat => (['SKIN', 'CREAM', 'DARK'].includes(baseName(mat.name)) ? 1 : 0);

  // Torso.
  torso.geometry.computeBoundingBox();
  const tBox = torso.geometry.boundingBox.clone().applyMatrix4(toRig(torso));
  const tCenter = tBox.getCenter(new THREE.Vector3());
  const dModel = radialField(torso, toRig(torso), tCenter);
  let dTorso = dModel;
  if (custom) {
    const f = shapeField(custom);
    dTorso = f.d;
    tBox.union(f.box);
    redressBody(scene, bodyRig, custom, dModel, dTorso, toRigM);
  }
  const parts = [{ d: dTorso, color: colorOf(torso.material), tip: tipOf(torso.material), fur: furOf(torso.material) }];

  // Limbs, each with a bind transform (rig space) and its own distance function.
  const limbs = [];
  for (const name of LIMB_NODES) {
    const node = scene.getObjectByName(name);
    const mesh = node.children.find(c => c.isMesh && LIMB_MESH.test(c.name));
    const isArm = name.startsWith('Arm');
    const side = Math.sign(node.position.x) || 1;
    const P = new THREE.Vector3().setFromMatrixPosition(toRig(node));
    const bind = new THREE.Matrix4();
    if (isArm) {
      bind.makeTranslation(P.x, P.y, P.z)
        .multiply(new THREE.Matrix4().makeRotationZ(side * BIND_SPREAD))
        .multiply(new THREE.Matrix4().makeTranslation(-P.x, -P.y, -P.z));
    }
    const bindInv = bind.clone().invert();
    mesh.geometry.computeBoundingBox();
    const box = mesh.geometry.boundingBox.clone().applyMatrix4(toRig(mesh));
    let d, restBox = null;
    if (/^Flipper/.test(mesh.name) && look.flipper) {
      // Proper flat flippers: wide at the shoulder, thin, tapering down and slightly back to a soft tip.
      const f = look.flipper;
      const at = v => new THREE.Vector3(P.x + side * v[0], P.y + v[1], P.z + v[2]);
      const fin = flatFin(at(f.shoulder), at(f.mid), at(f.tip), f.r[0], f.r[1], f.r[2], f.flat, side);
      restBox = fin.box;
      d = p => fin.d(_q2.copy(p).applyMatrix4(bindInv));
    } else if (/^Flipper/.test(mesh.name)) {
      // Flippers keep their flat paddle shape, just fused to the body.
      const m = toRig(mesh);
      const s = new THREE.Vector3(), q = new THREE.Quaternion(), t = new THREE.Vector3();
      m.decompose(t, q, s);
      const unit = new THREE.Matrix4().compose(t, q, new THREE.Vector3(1, 1, 1)).invert();
      const r = s.clone().multiplyScalar(shape.arm);
      d = p => ellipsoid(_q2.copy(p).applyMatrix4(bindInv), unit, r);
    } else if (isArm) {
      // Chunky arm tapering to the wrist, ending in a round mitten paw where the old hand was.
      const hand = new THREE.Vector3((box.min.x + box.max.x) / 2, box.min.y + 0.17, (box.min.z + box.max.z) / 2 + 0.03);
      const dir = hand.clone().sub(P).normalize();
      const start = P.clone().addScaledVector(dir, -0.12);
      const wrist = P.clone().lerp(hand, 0.7);
      const rS = 0.165 * shape.arm, rW = 0.125 * shape.arm, rP = 0.17 * shape.paw;
      const pawInv = new THREE.Matrix4().makeTranslation(hand.x, hand.y - 0.01, hand.z + 0.02).invert();
      const pawR = new THREE.Vector3(rP * 0.98, rP * 0.9, rP * 1.06);
      d = p => {
        const r = _q2.copy(p).applyMatrix4(bindInv);
        return smin(roundCone(r, start, wrist, rS, rW), ellipsoid(r, pawInv, pawR), 0.09);
      };
    } else {
      // Stubby leg into a soft, chunky plush foot.
      const s = shape.leg, fs = shape.foot;
      const hip = P.clone().add(new THREE.Vector3(0, 0.02, 0));
      const ankle = new THREE.Vector3(P.x * 1.04, 0.2, 0.02);
      const footInv = new THREE.Matrix4().makeTranslation(P.x * 1.06, 0.12 * fs, 0.1).invert();
      const footR = new THREE.Vector3(0.185 * fs, 0.125 * fs, 0.27 * fs);
      d = p => smin(roundCone(p, hip, ankle, 0.2 * s, 0.155 * s), ellipsoid(p, footInv, footR), 0.1);
    }
    limbs.push({ name, node, mesh, isArm, bind, bindInv, d, restBox });
    parts.push({ d, color: colorOf(mesh.material), tip: tipOf(mesh.material), fur: furOf(mesh.material) });
  }

  // Grid bounds: torso plus every limb in bind pose. Each limb also gets a bounding sphere so the field
  // only evaluates limbs that can actually change the blend.
  const bounds = tBox.clone();
  for (const l of limbs) {
    const b = (l.restBox ? l.restBox.clone() : l.mesh.geometry.boundingBox.clone().applyMatrix4(toRig(l.mesh))).applyMatrix4(l.bind);
    b.expandByScalar(0.08);
    bounds.union(b);
    const s = b.getBoundingSphere(new THREE.Sphere());
    l.c = s.center; l.r = s.radius; l.k = l.isArm ? 0.13 : 0.12;
  }
  const sdf = p => {
    let v = dTorso(p);
    for (const l of limbs) {
      const dx = p.x - l.c.x, dy = p.y - l.c.y, dz = p.z - l.c.z;
      if (Math.sqrt(dx * dx + dy * dy + dz * dz) - l.r > v + l.k) continue;
      v = smin(v, l.d(p), l.k);
    }
    return v;
  };
  bounds.min.y = Math.min(bounds.min.y, -0.05);
  bounds.expandByScalar(0.12);
  const h = 0.03;
  const size = bounds.getSize(new THREE.Vector3());
  const nx = Math.ceil(size.x / h) + 1, ny = Math.ceil(size.y / h) + 1, nz = Math.ceil(size.z / h) + 1;
  const { verts, quads } = surfaceNets(sdf, bounds.min, h, nx, ny, nz);

  // Pull every vertex onto the true surface, then read normals, skin weights, colours.
  const n = verts.length / 3;
  const position = new Float32Array(n * 3), normal = new Float32Array(n * 3), color = new Float32Array(n * 3);
  const tip = new Float32Array(n * 3), limbW = new Float32Array(n * 4), furLen = new Float32Array(n), rest = new Float32Array(n * 3);
  const p = new THREE.Vector3(), g = new THREE.Vector3(), c = new THREE.Color(), tc = new THREE.Color(), r = new THREE.Vector3();
  const patches = [];
  bodyRig.traverse(o => {
    if (!o.isMesh || !PATCH_MESH.test(o.name)) return;
    const grow = look.patchScale?.[o.name.replace(/\d+$/, '')];
    if (grow) { o.scale.x *= grow[0]; o.scale.y *= grow[1]; o.updateMatrixWorld(); }
    patches.push({ o, inv: toRig(o).invert(), color: colorOf(o.material), tip: tipOf(o.material) });
  });
  const dists = new Float32Array(parts.length);
  for (let i = 0; i < n; i++) {
    // One Newton step onto the surface; the gradient doubles as the normal.
    p.fromArray(verts, i * 3);
    const v0 = sdf(p);
    gradient(sdf, p, g);
    const gl = g.lengthSq();
    if (gl > 1e-8) p.addScaledVector(g, -v0 / gl);
    g.normalize();
    p.toArray(position, i * 3);
    g.toArray(normal, i * 3);

    // Skin weights: a soft nearest-part choice. Only the closest limb ever shares with the torso.
    for (let k = 0; k < parts.length; k++) dists[k] = parts[k].d(p);
    let best = 1, bestD = Infinity;
    for (let k = 1; k < parts.length; k++) if (dists[k] < bestD) { bestD = dists[k]; best = k; }
    const tau = 0.045;
    const wT = Math.exp(-dists[0] / tau), wL = Math.exp(-bestD / tau);
    const wl = wL / (wT + wL);
    limbW[i * 4 + best - 1] = wl;

    // Colour: sharper blend of the same two parts, then the baked patches on top.
    const cw = 1 / (1 + Math.exp((bestD - dists[0]) / 0.018));
    c.copy(parts[0].color).lerp(parts[best].color, cw);
    tc.copy(parts[0].tip).lerp(parts[best].tip, cw);
    let fur = parts[0].fur + (parts[best].fur - parts[0].fur) * cw;
    if (cw < 0.5) {
      for (const pt of patches) {
        r.copy(p).applyMatrix4(pt.inv);
        const footprint = r.x * r.x + r.y * r.y;
        if (Math.abs(r.z) > 3) continue;
        const m = 1 - Math.min(1, Math.max(0, (footprint - 0.86) / 0.18));
        if (m > 0) { c.lerp(pt.color, m); tc.lerp(pt.tip, m); }
      }
    }
    c.toArray(color, i * 3);
    tc.toArray(tip, i * 3);
    furLen[i] = fur;

    // Rest pose position (arms back down), used to grow fur clear of fingers and toes.
    r.copy(p).applyMatrix4(limbs[best - 1].bindInv).sub(p).multiplyScalar(wl).add(p);
    r.toArray(rest, i * 3);
  }

  const index = [];
  const len = (a, b) => Math.hypot(verts[a * 3] - verts[b * 3], verts[a * 3 + 1] - verts[b * 3 + 1], verts[a * 3 + 2] - verts[b * 3 + 2]);
  for (const [a, b, cc, d] of quads) {
    if (len(a, cc) < len(b, d)) index.push(a, b, cc, a, cc, d);
    else index.push(b, cc, d, b, d, a);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(position, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(color, 3));
  geo.setAttribute('furTip', new THREE.BufferAttribute(tip, 3));
  geo.setAttribute('limbW', new THREE.BufferAttribute(limbW, 4));
  geo.setIndex(index);
  geo.userData.furLen = furLen;
  geo.userData.restPos = rest;
  geo.computeBoundingSphere();
  geo.boundingSphere.radius += 0.6;

  const body = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ name: 'PLUSH', vertexColors: true, color: '#ffffff' }));
  body.name = 'PlushBody';
  bodyRig.add(body);
  // Retire the parts the plush body replaces.
  const retire = [torso, ...limbs.map(l => l.mesh), ...patches.map(pt => pt.o)];
  for (const o of retire) o.removeFromParent();
  if (look.tailStalk) buildTailStalk(scene, look.tailStalk, toRig);

  // Per limb: rest matrix (rig space) and bind; the rig builds the skin matrix each frame as
  //   current · rest⁻¹ · bind⁻¹   (bind⁻¹ swings the meshed A-pose arm back to the model's rest pose).
  return {
    limbs: limbs.map(l => ({ node: l.name, restBindInv: toRig(l.node).invert().multiply(l.bindInv) })),
    stats: { verts: n, tris: index.length / 3, grid: [nx, ny, nz] },
  };
}

const _q2 = new THREE.Vector3();
