// Vertex-shader soft body. Every mesh part of a character shares one continuous deformation field
// (expressed in the BodyRig frame), so eyes, clothes and accessories stay glued to the surface while the
// belly jiggles, the cheeks wobble, the head bobbles on its neck and the upper body bends behind the core.
import * as THREE from 'three';

const WARP_GLSL = /* glsl */`
uniform mat4 uToRig;
uniform mat4 uFromRig;
uniform vec4 uHead;      // pitch, roll, twist, neck height
uniform vec3 uBend;      // upper-body lag (x, z) + y: vertical bounce of the top
uniform vec3 uBelly;
uniform vec3 uCheeks;
uniform vec4 uBellyC;    // belly centre (xyz), w: overall softness
uniform float uSoftOn;
#ifdef SOFT_SKIN
// Plush bodies: one seamless mesh whose arms and legs bend through skin weights (rig space).
attribute vec4 limbW;
uniform mat4 uLimb[4];
#endif

vec3 softWarp(vec3 lp) {
  vec3 p = (uToRig * vec4(lp, 1.0)).xyz;
#ifdef SOFT_SKIN
  vec4 hp = vec4(p, 1.0);
  p = p * (1.0 - limbW.x - limbW.y - limbW.z - limbW.w)
    + limbW.x * (uLimb[0] * hp).xyz + limbW.y * (uLimb[1] * hp).xyz
    + limbW.z * (uLimb[2] * hp).xyz + limbW.w * (uLimb[3] * hp).xyz;
  if (uSoftOn < 0.5) return (uFromRig * vec4(p, 1.0)).xyz;
#else
  if (uSoftOn < 0.5) return lp;
#endif
  vec3 d = vec3(0.0);
  float pin = smoothstep(0.18, 0.62, p.y);
  float h = smoothstep(0.25, 2.25, p.y);
  d.xz += uBend.xz * h * h;
  d.y += uBend.y * h * h;
  float neck = uHead.w;
  float wh = smoothstep(neck - 0.3, neck + 0.24, p.y);
  vec3 q = p - vec3(0.0, neck, 0.0);
  d += cross(vec3(uHead.x, uHead.z, uHead.y) * wh, q);
  vec3 b = (p - uBellyC.xyz) / vec3(0.58, 0.46, 0.5);
  d += uBelly * exp(-dot(b, b) * 1.5) * pin * uBellyC.w;
  vec3 c = vec3((abs(p.x) - 0.34) / 0.32, (p.y - neck - 0.2) / 0.3, (p.z - 0.22) / 0.42);
  d += uCheeks * exp(-dot(c, c)) * pin * uBellyC.w;
#ifdef SOFT_SKIN
  return (uFromRig * vec4(p + d, 1.0)).xyz;
#else
  return lp + (uFromRig * vec4(d, 0.0)).xyz;
#endif
}
`;

export function createSoftState() {
  return {
    uHead: { value: new THREE.Vector4(0, 0, 0, 1.25) },
    uBend: { value: new THREE.Vector3() },
    uBelly: { value: new THREE.Vector3() },
    uCheeks: { value: new THREE.Vector3() },
    uBellyC: { value: new THREE.Vector4(0, 0.85, 0.25, 1) },
    uSoftOn: { value: 1 },
    uLimb: { value: [new THREE.Matrix4(), new THREE.Matrix4(), new THREE.Matrix4(), new THREE.Matrix4()] },
  };
}

// perMesh.skin marks a plush body (skin-weighted limbs).
// withNormals: true = exact normals through the soft warp (3 extra warps per vertex),
//              'cheap' = normals only follow the limb skinning (fur shells: dozens of layers, lighting is soft anyway),
//              false = no normals (shadow depth).
export function bindSoft(material, shared, perMesh, withNormals) {
  if (perMesh.skin) material.defines = { ...material.defines, SOFT_SKIN: '' };
  const prior = material.onBeforeCompile;
  material.onBeforeCompile = function (shader, renderer) {
    if (prior) prior.call(this, shader, renderer);
    Object.assign(shader.uniforms, shared, perMesh);
    shader.vertexShader = WARP_GLSL + shader.vertexShader.replace(
      '#include <begin_vertex>',
      '#include <begin_vertex>\n transformed = softWarp(transformed);');
    if (withNormals === 'cheap') {
      shader.vertexShader = shader.vertexShader.replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>
        #ifdef SOFT_SKIN
        {
          vec3 nr = mat3(uToRig) * objectNormal;
          float wb = 1.0 - limbW.x - limbW.y - limbW.z - limbW.w;
          nr = nr * wb + mat3(uLimb[0]) * nr * limbW.x + mat3(uLimb[1]) * nr * limbW.y
             + mat3(uLimb[2]) * nr * limbW.z + mat3(uLimb[3]) * nr * limbW.w;
          objectNormal = normalize(mat3(uFromRig) * nr);
        }
        #endif`);
    } else if (withNormals) {
      shader.vertexShader = shader.vertexShader.replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>
        if (uSoftOn > 0.5) {
          vec3 sn = normalize(objectNormal);
          vec3 st = normalize(cross(abs(sn.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0), sn));
          vec3 sb = cross(sn, st);
          vec3 sp = softWarp(position);
          vec3 wn = cross(softWarp(position + st * 0.003) - sp, softWarp(position + sb * 0.003) - sp);
          if (dot(wn, wn) > 1e-12) objectNormal = normalize(wn);
        }`);
    }
  };
  const priorKey = material.customProgramCacheKey?.bind(material);
  const mode = withNormals === 'cheap' ? '|soft-cheap' : withNormals ? '|soft-lit' : '|soft-depth';
  material.customProgramCacheKey = () => (priorKey ? priorKey() : '') + mode + (perMesh.skin ? '|skin' : '');
  material.needsUpdate = true;
}

export function softDepthMaterials(shared, perMesh) {
  const depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  bindSoft(depth, shared, perMesh, false);
  const distance = new THREE.MeshDistanceMaterial();
  bindSoft(distance, shared, perMesh, false);
  return { depth, distance };
}
