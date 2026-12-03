// The shoreline as one shared model. Water surface and sand both evaluate the same functions, from the same
// island height field, so depth, shoaling waves, breaking, swash, foam and wet sand always agree.
//   - depth comes from the island's own height formula (no depth textures, no extra passes)
//   - waves travel shoreward with shallow-water speed sqrt(g·d): they slow down, shorten and line up with
//     the depth contours (refraction) as they come in, grow taller (Green's law) and break once H > 0.78·d
//   - after breaking, a bore runs up the beach as a thin sheet (swash) and drains back (backwash)
//   - the sand knows how long ago the water last covered it, so it stays wet for a while and dries
export const SEA_LEVEL = -0.32;
// The island is an ellipse with these radii (metres); the still waterline sits at about 0.928 of them.
export const ISLAND = { rx: 26, rz: 19 };
// Open roam: plushies may run anywhere on the island and wade into the surf. Past this (in island radii,
// about knee-deep) the sea gently pushes them back so nobody gets lost at sea.
export const ROAM_R = 1.0;
export function islandR(x, z) { return Math.hypot(x / ISLAND.rx, z / ISLAND.rz); }
export function clampToIsland(v, r = ROAM_R) {
  const k = islandR(v.x, v.z);
  if (k > r) { v.x *= r / k; v.z *= r / k; }
  return v;
}

export const shoreUniforms = {
  uShoreTime: { value: 0 },
  uSwell: { value: 1 },   // overall wave energy (chaos events can raise it)
};

export const SHORE_GLSL = /* glsl */`
uniform float uShoreTime;
uniform float uSwell;
#define SEA_LEVEL ${SEA_LEVEL.toFixed(3)}
#define WAVE_OMEGA 0.95

float shoreHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float shoreNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(shoreHash(i), shoreHash(i + vec2(1.0, 0.0)), f.x), mix(shoreHash(i + vec2(0.0, 1.0)), shoreHash(i + 1.0), f.x), f.y);
}

// Same formula as groundHeight() in environment.js.
float islandHeight(vec2 p) {
  float r = length(p / vec2(${ISLAND.rx.toFixed(1)}, ${ISLAND.rz.toFixed(1)}));
  float dune = max(0.0, sin(p.x * 0.21) * cos(p.y * 0.27) * 0.5 + sin(p.x * 0.07 + p.y * 0.11) * 0.6);
  float playable = max(abs(p.x) / 13.0, abs(p.y) / 10.0);
  float slope = pow(max(clamp(r - 0.82, 0.0, 1.0), 1e-6), 1.5) * 9.0;
  return dune * clamp((playable - 1.0) * 1.4, 0.0, 1.0) * 1.2 - slope;
}

// Wave state at a point: x = surface offset above sea level, y = breaking (0..1), z = phase, w = water depth at rest.
vec4 shoreWave(vec2 p, float t) {
  float rN = length(p / vec2(${ISLAND.rx.toFixed(1)}, ${ISLAND.rz.toFixed(1)}));
  float ang = atan(p.y / ${ISLAND.rz.toFixed(1)}, p.x / ${ISLAND.rx.toFixed(1)});
  float d = SEA_LEVEL - islandHeight(p);                 // depth at rest (negative on the beach)
  float s = (rN - 0.928) * ${((ISLAND.rx + ISLAND.rz) / 2).toFixed(1)};                        // metres offshore from the still waterline
  // Travel time to the shore at shallow-water speed (slows and shortens waves as they come in); on the
  // beach the bore keeps running up at a steady pace.
  // (A smooth function of distance offshore only, for a gently sloping bed: c = sqrt(g·slope·(s + s0)),
  // so the dune bumps along the waterline never make crests jump.)
  float T = s > 0.0 ? (2.0 / sqrt(9.8 * 0.12)) * (sqrt(s + 1.0) - 1.0) : s / 1.1;
  // Crests don't hit the whole coastline at once.
  float phase = WAVE_OMEGA * (t + T) + 0.9 * sin(ang * 3.0 + 1.3) + 0.45 * sin(ang * 7.0 + 0.4);
  // Wave sets: every few waves comes a bigger one.
  float set = 0.75 + 0.25 * sin(t * 0.21 + ang * 2.0) + 0.12 * sin(t * 0.53 + ang * 5.0);
  float H0 = 0.24 * set * uSwell;
  float dd = max(d, 0.02);
  float H = H0 * pow(4.0 / max(dd, 0.6), 0.25);          // shoaling (Green's law)
  float Hb = 0.78 * dd;                                  // depth-limited breaking
  float breaking = smoothstep(0.75, 1.15, H / Hb);
  H = min(H, mix(H, Hb, breaking));
  // Crests sharpen and lean shoreward as the water shallows.
  float shoal = 1.0 - smoothstep(0.4, 4.0, d);
  float skewed = phase + shoal * 0.35 * sin(phase);
  float crest = pow(max(0.5 + 0.5 * cos(skewed), 1e-4), mix(1.2, 2.0, shoal));
  float eta = H * (crest - 0.3) * (1.0 - smoothstep(1.35, 1.8, rN));
  // Swash: near and above the waterline the broken wave becomes a sheet running up the sand.
  // The run-up only reaches a few metres up the beach; further inland the water is always below the sand.
  float runup = 0.52 * set * uSwell * smoothstep(-4.5, -1.5, s);
  float swash = runup * pow(max(0.5 + 0.5 * cos(phase), 1e-4), 2.2) - 0.06;
  eta = mix(swash, eta, smoothstep(0.05, 0.6, d));
  return vec4(eta, breaking, phase, d);
}

// How long ago (seconds) the water last covered a beach point at height y, from the swash cycle.
float sinceWet(vec2 p, float y, float t) {
  float rN = length(p / vec2(${ISLAND.rx.toFixed(1)}, ${ISLAND.rz.toFixed(1)}));
  float ang = atan(p.y / ${ISLAND.rz.toFixed(1)}, p.x / ${ISLAND.rx.toFixed(1)});
  float s = (rN - 0.928) * ${((ISLAND.rx + ISLAND.rz) / 2).toFixed(1)};
  float T = s / 1.1;
  float phase = WAVE_OMEGA * (t + T) + 0.9 * sin(ang * 3.0 + 1.3) + 0.45 * sin(ang * 7.0 + 0.4);
  float set = 0.75 + 0.25 * sin(t * 0.21 + ang * 2.0) + 0.12 * sin(t * 0.53 + ang * 5.0);
  float runup = 0.52 * set * uSwell * smoothstep(-4.5, -1.5, s);
  // Covered while runup·shape(phase) - 0.06 > height above sea.
  float need = (y - SEA_LEVEL + 0.06) / max(runup, 1e-3);
  if (need <= 0.0) return 0.0;
  if (need >= 1.0) return 1e3;
  float c = 2.0 * pow(need, 1.0 / 2.2) - 1.0;            // cos(phase) must exceed this
  float w = acos(clamp(c, -1.0, 1.0));
  float ph = mod(phase + 3.14159265, 6.2831853) - 3.14159265;
  if (abs(ph) <= w) return 0.0;
  float gap = ph > w ? ph - w : ph + 6.2831853 - w;
  return gap / WAVE_OMEGA;
}
`;

export function updateShore(t) { shoreUniforms.uShoreTime.value = t; }

// ───────────── the same model on the CPU (for floating things) ─────────────
const clamp01 = v => Math.min(1, Math.max(0, v));
const smooth = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const SHORE_SCALE = (ISLAND.rx + ISLAND.rz) / 2;

// Island sand height at (x, z): flat around the court, soft dunes further out, sloping into the sea.
export function islandGround(x, z) {
  const r = Math.hypot(x / ISLAND.rx, z / ISLAND.rz);
  const dune = Math.max(0, Math.sin(x * 0.21) * Math.cos(z * 0.27) * 0.5 + Math.sin(x * 0.07 + z * 0.11) * 0.6);
  const playable = Math.max(Math.abs(x) / 13, Math.abs(z) / 10);
  return dune * clamp01((playable - 1) * 1.4) * 1.2 - Math.pow(clamp01(r - 0.82), 1.5) * 9;
}

// Height of the water surface at (x, z) at time t — exactly what the sea shader draws.
export function waterSurface(x, z, t = shoreUniforms.uShoreTime.value, swell = shoreUniforms.uSwell.value) {
  const rN = Math.hypot(x / ISLAND.rx, z / ISLAND.rz);
  const ang = Math.atan2(z / ISLAND.rz, x / ISLAND.rx);
  const d = SEA_LEVEL - islandGround(x, z);
  const s = (rN - 0.928) * SHORE_SCALE;
  const T = s > 0 ? (2 / Math.sqrt(9.8 * 0.12)) * (Math.sqrt(s + 1) - 1) : s / 1.1;
  const phase = 0.95 * (t + T) + 0.9 * Math.sin(ang * 3 + 1.3) + 0.45 * Math.sin(ang * 7 + 0.4);
  const set = 0.75 + 0.25 * Math.sin(t * 0.21 + ang * 2) + 0.12 * Math.sin(t * 0.53 + ang * 5);
  const dd = Math.max(d, 0.02);
  let H = 0.24 * set * swell * Math.pow(4 / Math.max(dd, 0.6), 0.25);
  const Hb = 0.78 * dd, breaking = smooth(0.75, 1.15, H / Hb);
  H = Math.min(H, H + (Hb - H) * breaking);
  const shoal = 1 - smooth(0.4, 4, d);
  const skewed = phase + shoal * 0.35 * Math.sin(phase);
  const crest = Math.pow(Math.max(0.5 + 0.5 * Math.cos(skewed), 1e-4), 1.2 + 0.8 * shoal);
  let eta = H * (crest - 0.3) * (1 - smooth(1.35, 1.8, rN));
  const runup = 0.52 * set * swell * smooth(-4.5, -1.5, s);
  const swash = runup * Math.pow(Math.max(0.5 + 0.5 * Math.cos(phase), 1e-4), 2.2) - 0.06;
  eta = swash + (eta - swash) * smooth(0.05, 0.6, d);
  return SEA_LEVEL + eta;
}
