// Draw-call diet: merges every static mesh under a root into one mesh per material.
// Anything flagged userData.dynamic (or living under such a parent) is left alone so it can still animate.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export function mergeStatic(root, scene) {
  root.updateMatrixWorld(true);
  const buckets = new Map();
  const victims = [];
  const visit = (o, dynamic) => {
    const dyn = dynamic || o.userData.dynamic;
    if (o.isMesh && !dyn && !o.isInstancedMesh && !o.isSkinnedMesh && !Array.isArray(o.material) && !o.material.isShaderMaterial && !o.material.transparent && o.visible) {
      const geo = o.geometry;
      const attrs = Object.keys(geo.attributes).sort().join(',');
      const key = `${o.material.uuid}|${attrs}|${geo.index ? 'i' : 'n'}|${o.castShadow ? 's' : ''}`;
      if (!buckets.has(key)) buckets.set(key, { material: o.material, cast: o.castShadow, geos: [] });
      const g = geo.clone().applyMatrix4(o.matrixWorld);
      // Mirrored transforms flip winding; keep them separate rather than rendering inside-out.
      if (o.matrixWorld.determinant() < 0) { g.dispose(); }
      else { buckets.get(key).geos.push(g); victims.push(o); }
    }
    for (const c of o.children) visit(c, dyn);
  };
  visit(root, false);
  let merged = 0;
  for (const b of buckets.values()) {
    if (b.geos.length < 2) { b.geos.forEach(g => g.dispose()); continue; }
    const geo = mergeGeometries(b.geos, false);
    b.geos.forEach(g => g.dispose());
    if (!geo) continue;
    const m = new THREE.Mesh(geo, b.material);
    m.castShadow = b.cast;
    m.receiveShadow = true;
    m.userData.merged = true;
    scene.add(m);
    merged++;
    b.done = true;
  }
  // Remove the originals that made it into a merged mesh.
  const mergedKeys = new Set([...buckets.entries()].filter(([, b]) => b.done).map(([k]) => k));
  for (const o of victims) {
    const geo = o.geometry;
    const attrs = Object.keys(geo.attributes).sort().join(',');
    const key = `${o.material.uuid}|${attrs}|${geo.index ? 'i' : 'n'}|${o.castShadow ? 's' : ''}`;
    if (mergedKeys.has(key)) o.parent?.remove(o);
  }
  return merged;
}
