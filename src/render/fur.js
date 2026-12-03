// Shell fur. Every furry mesh is drawn again as a stack of instanced shells pushed out along its
// (soft-warped) normal. A 3D strand field decides which pixels of each shell are hair: strands taper,
// vary in length and brightness, sag with gravity and swing with the body. The shells run through the
// same soft-body warp as the base mesh, so fur bends with the belly jiggle and head bobble.
import * as THREE from 'three';

// Fur detail: each character draws every Nth shell layer (N = its distance LOD × the quality setting).
let qualityStep = 1;
export const furQualityStep = () => qualityStep;

const VERT_HEAD = /* glsl */`
attribute float furMask;
uniform float uFurLen;
uniform float uFurShells;
uniform float uFurStep;
uniform vec3 uFurForce;
uniform mat4 uFurRest;
varying float vFurH;
varying float vFurMask;
varying vec3 vFurP;
varying vec3 vFurN;
#ifdef FUR_VTIP
attribute vec3 furTip;
varying vec3 vFurTip;
#endif
`;

const VERT_BODY = /* glsl */`
{
#ifdef FUR_VTIP
  vFurTip = furTip;
#endif
  float fh = min((float(gl_InstanceID) * uFurStep + 1.0) / uFurShells, 1.0);
  vFurH = fh;
  vFurMask = furMask;
  vFurP = (uFurRest * vec4(position, 1.0)).xyz;
  vFurN = normalize(mat3(uFurRest) * normal);
  vec3 nR = normalize((uToRig * vec4(objectNormal, 0.0)).xyz);
  vec3 offR = (nR * fh + uFurForce * fh * fh) * (uFurLen * furMask);
  transformed += (uFromRig * vec4(offR, 0.0)).xyz;
}
`;

const FRAG_HEAD = /* glsl */`
uniform float uFurDensity;
uniform float uFurThick;
uniform float uFurUnder;
uniform float uFurRoot;
uniform float uFurTipAmt;
uniform float uFurCurl;
uniform float uFurGlow;
uniform vec3 uFurTip;
varying float vFurH;
varying float vFurMask;
varying vec3 vFurP;
varying vec3 vFurN;
#ifdef FUR_VTIP
varying vec3 vFurTip;
#endif

vec3 furHash(vec3 p) {
  p = fract(p * vec3(0.1031, 0.1030, 0.0973));
  p += dot(p, p.yxz + 33.33);
  return fract((p.xxy + p.yxx) * p.zyx);
}

// Nearest strand root around p (in cell units), measured across the skin so each strand reads as round.
vec4 furStrand(vec3 p, vec3 n) {
  vec3 b = floor(p - 0.5);
  float best = 1e9;
  vec3 bh = vec3(0.0);
  for (int i = 0; i < 8; i++) {
    vec3 c = b + vec3(float(i & 1), float((i >> 1) & 1), float((i >> 2) & 1));
    vec3 h = furHash(c);
    vec3 d = p - (c + 0.15 + 0.7 * h);
    d -= n * dot(d, n);
    float dd = dot(d, d);
    if (dd < best) { best = dd; bh = h; }
  }
  return vec4(sqrt(best), bh);
}

// Smooth value noise in [-1, 1]^3: bends neighbouring strands together into soft locks.
vec3 furNoise(vec3 p) {
  vec3 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  vec3 r = mix(
    mix(mix(furHash(i), furHash(i + vec3(1, 0, 0)), f.x), mix(furHash(i + vec3(0, 1, 0)), furHash(i + vec3(1, 1, 0)), f.x), f.y),
    mix(mix(furHash(i + vec3(0, 0, 1)), furHash(i + vec3(1, 0, 1)), f.x), mix(furHash(i + vec3(0, 1, 1)), furHash(i + vec3(1, 1, 1)), f.x), f.y),
    f.z);
  return r * 2.0 - 1.0;
}

// Coverage of one strand field at height h (0 root .. 1 tip): fine hairs of random length with soft tips.
float furLayer(vec3 p, vec3 n, float h, float thick, out float shade) {
  vec4 s = furStrand(p, n);
  float w = max(fwidth(s.x), 0.04);
  float t = h / mix(0.45, 1.0, s.z);
  float rad = thick * (1.0 - 0.55 * t);
  shade = s.w;
  float a = 1.0 - smoothstep(rad - w, rad + w, s.x);
  return t >= 1.0 ? 0.0 : a * (1.0 - t * t);
}
`;

const FRAG_BODY = /* glsl */`
{
  if (vFurMask < 0.02) discard;
  float h = vFurH;
  vec3 fn = normalize(vFurN);
  vec3 p = vFurP * uFurDensity;
  p += furNoise(p * 0.11) * (h * h * uFurCurl);
  float sh1, sh2;
  float a1 = furLayer(p, fn, h, uFurThick, sh1);
  float a2 = furLayer(p * 1.87 + 17.0, fn, h * 1.25, uFurThick * 0.8, sh2);
  float under = 1.0 - smoothstep(uFurUnder * 0.5, uFurUnder, h);
  float a = max(max(a1, a2), under);
  if (a < 0.06) discard;
  float sh = a1 >= a2 ? sh1 : sh2;
  diffuseColor.rgb *= mix(uFurRoot, 1.0, smoothstep(0.0, 0.75, h)) * (0.88 + 0.22 * sh);
#ifdef FUR_VTIP
  diffuseColor.rgb = mix(diffuseColor.rgb, vFurTip, uFurTipAmt * h * h);
#else
  diffuseColor.rgb = mix(diffuseColor.rgb, uFurTip, uFurTipAmt * h * h);
#endif
  diffuseColor.a = a;
}
`;

function addFurShader(material, uniforms) {
  material.userData.fur = uniforms;
  const prior = material.onBeforeCompile;
  material.onBeforeCompile = function (shader, renderer) {
    if (prior) prior.call(this, shader, renderer);
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = VERT_HEAD + shader.vertexShader.replace('#include <project_vertex>', VERT_BODY + '#include <project_vertex>');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\n' + FRAG_HEAD)
      .replace('#include <color_fragment>', '#include <color_fragment>\n' + FRAG_BODY)
      // Light scatters through hair: the fur keeps its colour even on the shadow side.
      .replace('#include <opaque_fragment>', 'outgoingLight += diffuseColor.rgb * uFurGlow * (0.35 + 0.65 * vFurH);\n#include <opaque_fragment>');
  };
  const priorKey = material.customProgramCacheKey?.bind(material);
  material.customProgramCacheKey = () => (priorKey ? priorKey() : '') + '|fur';
  material.needsUpdate = true;
}

// Fur thins out near faces, eyes and clothes so it never swallows them: per vertex, the distance to the
// nearest "feature" vertex (anything that isn't fur) sets how long the hair may grow there.
// A plush body brings its rest-pose positions (geometry.userData.restPos, rig space) and a per-vertex
// fur amount (userData.furLen: 0 = bald, like a penguin's feet).
export function computeFurMasks(furMeshes, featureMeshes, toRest, len) {
  const R = 0.025 + len * 1.3;
  const cell = R;
  const grid = new Map();
  const key = (x, y, z) => ((x + 512) * 1024 + (y + 512)) * 1024 + (z + 512);
  const v = new THREE.Vector3();
  for (const o of featureMeshes) {
    const pos = o.geometry.attributes.position, m = toRest(o);
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(m);
      const k = key(Math.floor(v.x / cell), Math.floor(v.y / cell), Math.floor(v.z / cell));
      let list = grid.get(k);
      if (!list) grid.set(k, list = []);
      list.push(v.x, v.y, v.z);
    }
  }
  const masks = new Map();
  for (const o of furMeshes) {
    const pos = o.geometry.attributes.position, m = toRest(o);
    const { restPos, furLen } = o.geometry.userData;
    const out = new Float32Array(pos.count);
    for (let i = 0; i < pos.count; i++) {
      if (restPos) v.fromArray(restPos, i * 3);
      else v.fromBufferAttribute(pos, i).applyMatrix4(m);
      const cx = Math.floor(v.x / cell), cy = Math.floor(v.y / cell), cz = Math.floor(v.z / cell);
      let best = R * R;
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) {
        const list = grid.get(key(cx + dx, cy + dy, cz + dz));
        if (!list) continue;
        for (let j = 0; j < list.length; j += 3) {
          const ex = list[j] - v.x, ey = list[j + 1] - v.y, ez = list[j + 2] - v.z;
          const d = ex * ex + ey * ey + ez * ez;
          if (d < best) best = d;
        }
      }
      const t = Math.min(1, Math.max(0, (Math.sqrt(best) - 0.012) / (R - 0.012)));
      // Never fully bald: a short velvet nap stays right up to the eyes.
      out[i] = (0.18 + 0.82 * t * t * (3 - 2 * t)) * (furLen ? furLen[i] : 1);
    }
    masks.set(o.geometry, new THREE.BufferAttribute(out, 1));
  }
  return masks;
}

// One instanced shell geometry per source geometry (shared by every copy of that character).
const shellCache = new WeakMap();
function shellGeometry(src, mask, shells, len) {
  let g = shellCache.get(src);
  if (g) return g;
  g = new THREE.InstancedBufferGeometry();
  g.index = src.index;
  for (const name in src.attributes) g.setAttribute(name, src.attributes[name]);
  g.setAttribute('furMask', mask);
  g.userData.shells = shells;
  g.instanceCount = shells;
  if (!src.boundingSphere) src.computeBoundingSphere();
  g.boundingSphere = src.boundingSphere.clone();
  g.boundingSphere.radius += len * 3 + 0.05;
  shellCache.set(src, g);
  return g;
}

// Grows fur on a mesh whose material is already soft-bound. `material` is a fresh soft toon material
// (same soft binding as the base) that becomes the shell material. `lod` is the character's shared
// { uFurStep } uniform; the shell geometry is shared between copies of a character, so the number of
// layers drawn is set right before each draw.
export function growFur(mesh, material, style, rest, force, tip, mask, lod) {
  material.side = THREE.FrontSide;
  material.alphaToCoverage = true;
  addFurShader(material, {
    uFurLen: { value: style.len },
    uFurShells: { value: style.shells },
    uFurForce: force,
    uFurRest: { value: rest },
    uFurDensity: { value: style.density },
    uFurThick: { value: style.thick },
    uFurUnder: { value: style.under },
    uFurRoot: { value: style.root },
    uFurTipAmt: { value: style.tipAmt ?? 0.75 },
    uFurCurl: { value: style.curl ?? 3 },
    uFurGlow: { value: style.glow ?? 0.2 },
    uFurTip: { value: tip },
    uFurStep: lod.uFurStep,
  });
  const shell = new THREE.Mesh(shellGeometry(mesh.geometry, mask, style.shells, style.len), material);
  shell.name = mesh.name + '_Fur';
  shell.castShadow = false;
  shell.receiveShadow = true;
  shell.onBeforeRender = () => { shell.geometry.instanceCount = Math.ceil(style.shells / lod.uFurStep.value); };
  mesh.add(shell);
  return shell;
}

export function setFurQuality(q) {
  qualityStep = q === 'low' ? 2 : 1;
}
