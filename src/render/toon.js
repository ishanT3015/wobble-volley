import * as THREE from 'three';

// Soft 4-step ramp with linear filtering: banded like a toon, but the band edges are feathered (plush, not cel).
function makeRamp(stops) {
  const data = new Uint8Array(stops.length * 4);
  stops.forEach((v, i) => { data[i * 4] = data[i * 4 + 1] = data[i * 4 + 2] = v; data[i * 4 + 3] = 255; });
  const tex = new THREE.DataTexture(data, stops.length, 1, THREE.RGBAFormat);
  tex.minFilter = tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

export const RAMP_SOFT = makeRamp([120, 168, 214, 240, 255]);
export const RAMP_WORLD = makeRamp([140, 190, 228, 255]);
// Painted characters: a two-tone anime terminator, feathered over a few percent (crisp, never jaggy).
export const RAMP_CEL = makeRamp([...Array(32)].map((_, i) => { const x = i / 31; return Math.round(138 + 117 * Math.min(1, Math.max(0, (x - 0.44) / 0.1))); }));

// Shared lighting uniforms so the sunset rim colour can be animated globally.
export const rimUniforms = {
  uRimColor: { value: new THREE.Color('#ffc58f') },
  uRimStrength: { value: 0.55 },
  uRimPower: { value: 2.6 },
  uSunDir: { value: new THREE.Vector3(0.6, 0.35, -0.7).normalize() },
};

// Adds a back-lit rim to a toon material. Works alongside other onBeforeCompile hooks.
export function addRim(material, strength = 1) {
  const prior = material.onBeforeCompile;
  material.userData.rimScale = strength;
  material.onBeforeCompile = function (shader, renderer) {
    if (prior) prior.call(this, shader, renderer);
    Object.assign(shader.uniforms, rimUniforms, { uRimScale: { value: strength } });
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform vec3 uRimColor; uniform float uRimStrength; uniform float uRimPower; uniform float uRimScale; uniform vec3 uSunDir;`)
      .replace('#include <opaque_fragment>', `
        {
          vec3 viewDir = normalize(vViewPosition);
          float fres = pow(max(1.0 - saturate(dot(normal, viewDir)), 1e-4), uRimPower);
          vec3 sunView = normalize((viewMatrix * vec4(uSunDir, 0.0)).xyz);
          float facing = 0.55 + 0.45 * saturate(dot(normal, sunView) + 0.35);
          outgoingLight += uRimColor * fres * uRimStrength * uRimScale * facing * (0.6 + 0.4 * diffuseColor.rgb);
        }
        #include <opaque_fragment>`);
  };
  const priorKey = material.customProgramCacheKey?.bind(material);
  material.customProgramCacheKey = () => (priorKey ? priorKey() : '') + '|rim';
  return material;
}

export function toon(color, opts = {}) {
  const m = new THREE.MeshToonMaterial({ color, gradientMap: opts.ramp || RAMP_WORLD, ...opts.params });
  if (opts.rim) addRim(m, opts.rim);
  return m;
}

// Converts a GLTF standard material into a soft toon material with identical colours (designs untouched).
export function toonFromStandard(src, ramp = RAMP_SOFT) {
  const m = new THREE.MeshToonMaterial({
    name: src.name,
    color: src.color.clone(),
    map: src.map || null,
    vertexColors: src.vertexColors,
    side: src.side,
    transparent: src.transparent,
    opacity: src.opacity,
    gradientMap: ramp,
    emissive: src.emissive ? src.emissive.clone() : new THREE.Color(0),
  });
  return m;
}

// Material cache for environment props.
const cache = new Map();
export function worldMat(color, rim = 0) {
  const key = color + '|' + rim;
  if (!cache.has(key)) cache.set(key, toon(color, { rim: rim || undefined }));
  return cache.get(key);
}
