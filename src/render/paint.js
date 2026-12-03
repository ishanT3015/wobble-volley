// The painted look (Ghibli-style), as one pass on the scene before tone mapping:
//   - soft coloured ink lines from the depth buffer (silhouettes and creases, never on the far sea or sky)
//   - painterly brushwork on the distance (a Kuwahara filter flattens texture into paint patches)
//   - broad gouache strokes laid on the world itself (anchored to world position, so they stay put on the sand
//     and walls as the camera moves), each one flat colour read at its centre, only where they don't wipe out
//     real detail; moving figures (plushies, ball) are flagged in the scene's alpha and keep clean
//   - gentle sun shafts through the sky, canvas grain, cool shadows and warm highlights
// Depth comes free from the multisampled scene target (resolved into a depth texture), so the look costs
// one full-screen pass — and the fur it replaces was far more expensive.
import * as THREE from 'three';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';

const PaintShader = {
  uniforms: {
    tDiffuse: { value: null }, tDepth: { value: null },
    uRes: { value: new THREE.Vector2(1, 1) }, uSun: { value: new THREE.Vector2(0.5, 0.5) }, uSunVis: { value: 0 },
    uNear: { value: 0.1 }, uFar: { value: 400 },
    uLine: { value: 1 }, uPaint: { value: 1 }, uRays: { value: 1 }, uGrain: { value: 1 }, uTime: { value: 0 },
    uStroke: { value: 1 }, uPxScale: { value: 0.001 },
    uInvProj: { value: new THREE.Matrix4() }, uCamWorld: { value: new THREE.Matrix4() }, uViewProj: { value: new THREE.Matrix4() },
  },
  vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: /* glsl */`
    uniform sampler2D tDiffuse, tDepth;
    uniform vec2 uRes, uSun; uniform float uSunVis, uNear, uFar, uLine, uPaint, uRays, uGrain, uTime, uStroke, uPxScale;
    uniform mat4 uInvProj, uCamWorld, uViewProj;
    varying vec2 vUv;
    float depthAt(vec2 uv) { float z = textureLod(tDepth, uv, 0.0).x * 2.0 - 1.0; return 2.0 * uNear * uFar / (uFar + uNear - z * (uFar - uNear)); }
    float lum(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
    float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
    float noise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
      return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + 1.0), f.x), f.y); }
    vec3 worldAt(vec2 uv) {
      float raw = textureLod(tDepth, uv, 0.0).x;
      vec4 v = uInvProj * vec4(uv * 2.0 - 1.0, raw * 2.0 - 1.0, 1.0);
      return (uCamWorld * vec4(v.xyz / v.w, 1.0)).xyz;
    }
    // Figures (plushies, ball) write alpha 0.5 into the scene; the world writes 1.
    float figAt(vec2 uv) { return clamp((1.0 - textureLod(tDiffuse, uv, 0.0).a) * 2.0, 0.0, 1.0); }

    // One size of strokes on a surface. Strokes sit on a staggered lattice in the plane the surface faces
    // (ground: pulled along the court; walls: pulled downward), each with its own offset, slant and length,
    // a ragged side and a tail that breaks into dry bristles. Strokes are sized so they never reach past the
    // neighbouring cell, so only the 2×2 cells nearest the pixel need testing. Returns the top stroke.
    float h21(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
    vec4 strokes(vec3 wp, int axis, float S, vec3 own) {
      vec2 q = axis == 0 ? vec2(wp.z, wp.x) : axis == 1 ? vec2(wp.z, wp.y) : vec2(wp.x, wp.y);
      float SA = S, SL = S * 2.2;
      float fy = q.y / SL, iyA = floor(fy);
      float iyB = iyA + (fract(fy) < 0.5 ? -1.0 : 1.0);
      float best = -1.0, bcov = 0.0, bseed = 0.0; vec2 bc = vec2(0.0), bp = vec2(0.0);
      for (int j = 0; j < 2; j++) {
        float iy = j == 0 ? iyA : iyB;
        float shift = mod(iy, 2.0) * 0.5;
        float fx = q.x / SA - shift, ixA = floor(fx);
        float ixB = ixA + (fract(fx) < 0.5 ? -1.0 : 1.0);
        for (int i = 0; i < 2; i++) {
          float ix = i == 0 ? ixA : ixB;
          vec2 cell = vec2(ix, iy) + float(axis) * 17.0 + S * 3.1;
          float h1 = h21(cell), h2 = h21(cell + 5.3), h3 = h21(cell + 9.1), h4 = h21(cell + 13.7);
          vec2 ctr = vec2((ix + shift + 0.5 + (h1 - 0.5) * 0.3) * SA, (iy + 0.5 + (h2 - 0.5) * 0.4) * SL);
          vec2 p = q - ctr;
          p.x += p.y * (h3 - 0.5) * 0.24;                     // a slight slant
          float hw = SA * (0.5 + 0.12 * h4), hl = SL * (0.6 + 0.2 * h1);
          float a = abs(p.x) / hw, b = p.y / hl;
          if (a > 1.0 || abs(b) > 1.0 || h2 <= best) continue;
          float side = 1.0 - smoothstep(0.7 + 0.15 * sin(b * 5.0 + h2 * 6.0), 1.0, a);
          float ends = (1.0 - smoothstep(0.82, 1.0, b)) * smoothstep(-1.0, -0.78 + 0.1 * a * a, b);
          float bristle = h21(vec2(floor(p.x / hw * 8.0), h3 * 31.0));
          float dry = 1.0 - step(bristle, smoothstep(0.35, 1.0, b) * 0.9);
          float cov = side * ends * dry;
          if (cov > 0.3) { best = h2; bc = ctr; bcov = cov; bseed = h4; bp = p / vec2(hw, hl); }
        }
      }
      if (best < 0.0) return vec4(own, 0.0);
      // A stroke is one colour: the scene's colour at the stroke's centre, if that centre is really on this
      // surface (not hidden behind something, not on a figure, not off the edge of the object).
      vec3 P = axis == 0 ? vec3(bc.y, wp.y, bc.x) : axis == 1 ? vec3(wp.x, bc.y, bc.x) : vec3(bc.x, bc.y, wp.z);
      vec4 clip = uViewProj * vec4(P, 1.0);
      if (clip.w <= 0.0) return vec4(own, 0.0);
      vec2 cuv = clip.xy / clip.w * 0.5 + 0.5;
      if (cuv.x < 0.0 || cuv.y < 0.0 || cuv.x > 1.0 || cuv.y > 1.0) return vec4(own, 0.0);
      vec4 sc = textureLod(tDiffuse, cuv, 0.0);
      if (sc.a < 0.75) return vec4(own, 0.0);
      if (distance(worldAt(cuv), P) > 0.3 * S + 0.03) return vec4(own, 0.0);
      // Earned: a stroke never wipes out real detail (court lines, shadow edges, footprints, the net).
      float keep = 1.0 - smoothstep(0.1, 0.28, length(sc.rgb - own) / (lum(own) + 0.06));
      // Each stroke is its own mix of paint: a shade lighter or darker, a touch warmer or cooler, with
      // bristle grooves along it and paint gathered at its edges.
      float jv = bseed - 0.5, jh = h21(vec2(bseed, 7.7)) - 0.5;
      vec3 col = sc.rgb * (1.0 + jv * 0.16) * vec3(1.0 + jh * 0.07, 1.0, 1.0 - jh * 0.07);
      col *= 1.0 - 0.1 * (h21(vec2(floor(bp.x * 9.0), bseed * 17.0)) - 0.5);
      col *= 1.0 - 0.07 * smoothstep(0.55, 0.95, abs(bp.x));
      return vec4(col, bcov * keep);
    }

    void main() {
      vec2 uv = vUv;
      float k = uRes.y / 1080.0;               // effects keep their size at any resolution
      vec2 px = 1.0 / uRes;
      float d = depthAt(uv);
      bool sky = d > 300.0;
      vec4 c4 = textureLod(tDiffuse, uv, 0.0);
      vec3 c = c4.rgb;
      float fig = clamp((1.0 - c4.a) * 2.0, 0.0, 1.0);
      // World position and facing of this pixel (derivatives taken here, in uniform control flow).
      vec3 wp = worldAt(uv);
      vec3 wn = normalize(cross(dFdx(wp), dFdy(wp)));

      // Gouache brushwork on everything: Kuwahara flattens texture into paint patches (fine on the plushies so
      // faces stay readable, broad in the distance and the sky), then a smudge along a slowly curving stroke
      // field gives the patches brush direction and soft, bleeding edges.
      float far = smoothstep(10.0, 34.0, d);
      if (uPaint > 0.0) {
        vec3 m0 = vec3(0), m1 = vec3(0), m2 = vec3(0), m3 = vec3(0), s0 = vec3(0), s1 = vec3(0), s2 = vec3(0), s3 = vec3(0);
        float r = mix(mix(1.7, 2.4, far), 1.3, fig) * k * (sky ? 1.5 : 1.0);
        for (int j = 0; j <= 2; j++) for (int i = 0; i <= 2; i++) {
          vec2 o = vec2(float(i), float(j)) * r * px;
          vec3 a = textureLod(tDiffuse, uv - o, 0.0).rgb, b = textureLod(tDiffuse, uv + vec2(o.x, -o.y), 0.0).rgb;
          vec3 e = textureLod(tDiffuse, uv + vec2(-o.x, o.y), 0.0).rgb, f = textureLod(tDiffuse, uv + o, 0.0).rgb;
          m0 += a; s0 += a * a; m1 += b; s1 += b * b; m2 += e; s2 += e * e; m3 += f; s3 += f * f;
        }
        vec3 best = m0 / 9.0, mu, v; float bv = 1e9, sv;
        mu = m0 / 9.0; v = abs(s0 / 9.0 - mu * mu); sv = v.r + v.g + v.b; if (sv < bv) { bv = sv; best = mu; }
        mu = m1 / 9.0; v = abs(s1 / 9.0 - mu * mu); sv = v.r + v.g + v.b; if (sv < bv) { bv = sv; best = mu; }
        mu = m2 / 9.0; v = abs(s2 / 9.0 - mu * mu); sv = v.r + v.g + v.b; if (sv < bv) { bv = sv; best = mu; }
        mu = m3 / 9.0; v = abs(s3 / 9.0 - mu * mu); sv = v.r + v.g + v.b; if (sv < bv) { bv = sv; best = mu; }
        vec2 aq = abs(wn.y) > 0.55 ? wp.xz : vec2(wp.x + wp.z, wp.y);
        float ang = (sky ? noise(uv * uRes / (230.0 * k)) : noise(aq * 0.45)) * 9.42;
        vec2 sd = vec2(cos(ang), sin(ang)) * px * k * 2.3;
        vec3 sm = best;
        for (int i = 1; i <= 3; i++) sm += textureLod(tDiffuse, uv + sd * float(i), 0.0).rgb + textureLod(tDiffuse, uv - sd * float(i), 0.0).rgb;
        sm /= 7.0;
        c = mix(c, mix(best, sm, 0.42), mix(0.78, 0.92, far) * uPaint);
      }

      // Broad strokes on the world, two sizes blended by distance so they keep about the same size on screen.
      if (uStroke > 0.0 && !sky && d < 55.0 && fig < 0.99) {
        vec3 an = abs(wn);
        int axis = an.y > 0.55 ? 0 : (an.x > an.z ? 1 : 2);
        float want = 30.0 * k * d * uPxScale;                 // ~30 px wide at 1080p
        float lv = log2(max(want, 0.06) / 0.25);
        float l0 = floor(lv), f = lv - l0;
        float S0 = 0.25 * exp2(l0);
        // Both sizes only where they cross over; elsewhere just the one that shows.
        vec4 sA = f < 0.9 ? strokes(wp, axis, S0, c) : vec4(c, 0.0);
        vec4 sB = f > 0.1 ? strokes(wp, axis, S0 * 2.0, c) : vec4(c, 0.0);
        float wB = clamp((f - 0.1) / 0.8, 0.0, 1.0);
        vec3 sc = mix(sA.rgb, sB.rgb, wB);
        float cov = mix(sA.a, sB.a, wB);
        float w = cov * (1.0 - fig) * (1.0 - smoothstep(38.0, 55.0, d)) * uStroke;
        c = mix(c, sc, w * 0.9);
      }

      // Ink: depth silhouettes and creases, drawn as a deeper shade of whatever they outline.
      if (uLine > 0.0 && d < 90.0) {
        vec2 o = 1.7 * k * px;
        float l = depthAt(uv - vec2(o.x, 0.0)), rr = depthAt(uv + vec2(o.x, 0.0)), t = depthAt(uv + vec2(0.0, o.y)), b = depthAt(uv - vec2(0.0, o.y));
        float jump = max(max(d - l, d - rr), max(d - t, d - b));          // we are the far side of an edge
        float sil = smoothstep(0.035, 0.1, jump / d);
        float crease = smoothstep(0.02, 0.06, abs(l + rr + t + b - 4.0 * d) / d) * mix(0.4, 0.6, fig);
        float e = max(sil, crease) * (1.0 - smoothstep(45.0, 90.0, d)) * uLine;
        // Ink colour: the nearer neighbour's colour, darkened and warmed (never flat black).
        vec2 dir = vec2(0.0);
        float nd = d;
        if (l < nd) { nd = l; dir = vec2(-o.x, 0.0); }
        if (rr < nd) { nd = rr; dir = vec2(o.x, 0.0); }
        if (t < nd) { nd = t; dir = vec2(0.0, o.y); }
        if (b < nd) { nd = b; dir = vec2(0.0, -o.y); }
        vec2 nearUv = uv + dir;
        // The line gathers on figures: heavier where the nearer side of the edge is a plush or the ball.
        e *= mix(0.85, 1.3, max(fig, figAt(nearUv)));
        // Thin things (net strings, ropes, grass) stay delicate: if the far side shows again just past the
        // near object, it's only a few pixels wide, so its ink is mostly skipped.
        if (dot(dir, dir) > 0.0 && abs(depthAt(uv + dir * 3.0) - d) / d < 0.05) e *= 0.2;
        vec3 inkSrc = sil > crease ? textureLod(tDiffuse, nearUv, 0.0).rgb : c;
        vec3 ink = inkSrc * vec3(0.4, 0.33, 0.38) + vec3(0.006, 0.003, 0.003);
        c = mix(c, ink, e * 0.75);
      }

      // Sun shafts through the sky (only bright sky pixels cast them).
      // (Only around the sun: shafts fade out with distance, so the rest of the screen skips the work.)
      float sunDist = length((uSun - uv) * vec2(uRes.x / uRes.y, 1.0));
      if (uRays > 0.0 && uSunVis > 0.0 && sunDist < 0.7) {
        vec2 dir = (uSun - uv) / 14.0;
        vec2 p = uv + dir * hash(uv * uRes);
        vec3 acc = vec3(0.0); float w = 1.0;
        for (int i = 0; i < 14; i++) {
          p += dir;
          vec3 s = textureLod(tDiffuse, p, 0.0).rgb;
          acc += s * smoothstep(0.9, 1.6, lum(s)) * step(300.0, depthAt(p)) * w;
          w *= 0.9;
        }
        c += acc / 14.0 * vec3(1.0, 0.86, 0.62) * 0.7 * uRays * uSunVis * (1.0 - sunDist / 0.7);
      }

      // Light and shade, the painted way: cool blue-violet shadows, warm sunlit highlights.
      float L = lum(c);
      c *= mix(vec3(0.86, 0.92, 1.08), vec3(1.0), smoothstep(0.02, 0.22, L));
      c *= mix(vec3(1.0), vec3(1.02, 1.0, 0.97), smoothstep(0.35, 0.9, L));

      // A little more depth: contrast around mid-grey (scene-referred, before tone mapping).
      c = 0.18 * pow(max(c / 0.18, vec3(1e-4)), vec3(1.07));

      // Pastel on toothy paper: grain at three scales, and little flecks where the paper shows through.
      if (uGrain > 0.0) {
        vec2 q = uv * uRes / k;
        float g = noise(q / 1.6) * 0.45 + noise(q / 4.0) * 0.35 + noise(q / 14.0) * 0.2;
        c *= 1.0 + (g - 0.5) * 0.17 * uGrain;
        float fleck = step(0.9, noise(q / 1.3) * 0.55 + hash(floor(q / 2.0)) * 0.45);
        c = mix(c, c * 1.16 + vec3(0.04), fleck * 0.32 * uGrain);

        // Twinkling four-point sparkles, mostly in the sky and the air.
        vec2 sq = uv * uRes, cs = vec2(52.0 * k);
        vec2 cell = floor(sq / cs);
        float h = hash(cell);
        if (h > 0.88) {
          vec2 ctr = (cell + 0.2 + 0.6 * vec2(hash(cell + 3.1), hash(cell + 7.7))) * cs;
          vec2 f = (sq - ctr) / (9.0 * k);
          float tw = 0.5 + 0.5 * sin(uTime * 2.2 + h * 50.0);
          float star = max(0.0, 1.0 - abs(f.x) * 6.0 - abs(f.y) * 0.85) + max(0.0, 1.0 - abs(f.y) * 6.0 - abs(f.x) * 0.85) + exp(-dot(f, f) * 9.0) * 0.5;
          c += vec3(1.0, 0.97, 0.9) * min(star, 1.4) * tw * (sky ? 1.2 : 0.3) * uGrain;
        }
      }
      gl_FragColor = vec4(max(c, 0.0), 1.0);
    }`,
};

export class PaintPass extends ShaderPass {
  constructor(renderer3) {
    super(PaintShader, 'tUnusedInput'); // our input is the scene target, not the read buffer
    this.owner = renderer3;     // our Renderer: knows the camera and which target holds the scene
    this.sunDir = null;         // set by the game (sky sun direction)
    this._v = new THREE.Vector3();
    this.time = 0;              // set by the game each frame (sparkles twinkle in game time)
  }

  setLevel(level) {
    // level: 2 = everything, 1 = no brushwork, 0 = plain (it still resolves the scene into the post chain)
    const u = this.uniforms;
    u.uPaint.value = level >= 2 ? 1 : 0;
    u.uStroke.value = level >= 2 ? 1 : 0;
    u.uRays.value = level >= 2 ? 1 : level >= 1 ? 0.6 : 0;
    u.uLine.value = level >= 1 ? 1 : 0;
    u.uGrain.value = level >= 1 ? 1 : 0;
  }

  render(renderer, writeBuffer, readBuffer, deltaTime, maskActive) {
    const o = this.owner, u = this.uniforms, cam = o.camera;
    const scene = o.scenePass.target;
    u.tDiffuse.value = scene.texture;
    u.tDepth.value = scene.depthTexture;
    u.uRes.value.set(scene.width, scene.height);
    u.uNear.value = cam.near; u.uFar.value = cam.far;
    u.uTime.value = this.time;
    u.uInvProj.value.copy(cam.projectionMatrixInverse);
    u.uCamWorld.value.copy(cam.matrixWorld);
    u.uViewProj.value.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    u.uPxScale.value = 2 * Math.tan(THREE.MathUtils.degToRad(cam.fov) / 2) / scene.height;
    if (this.sunDir) {
      const s = this._v.copy(this.sunDir).normalize().multiplyScalar(300).add(cam.position).project(cam);
      u.uSun.value.set(s.x * 0.5 + 0.5, s.y * 0.5 + 0.5);
      u.uSunVis.value = s.z < 1 && Math.abs(s.x) < 1.5 && Math.abs(s.y) < 1.5 ? 1 - Math.max(0, Math.hypot(s.x, s.y) - 1) * 0.6 : 0;
    }
    super.render(renderer, writeBuffer, readBuffer, deltaTime, maskActive);
  }
}

// Marks a moving thing (plush, ball) as a figure for the painted look: it writes alpha 0.5 into the scene, so
// the world's strokes stay off it (they would slide over it as it moves) and its outline is drawn heavier.
export function markFigure(material) {
  const prior = material.onBeforeCompile;
  material.onBeforeCompile = function (shader, renderer) {
    prior?.call(this, shader, renderer);
    shader.fragmentShader = shader.fragmentShader.replace('#include <dithering_fragment>', '#include <dithering_fragment>\n  gl_FragColor.a = 0.5;');
  };
  const priorKey = material.customProgramCacheKey?.bind(material);
  material.customProgramCacheKey = () => (priorKey ? priorKey() : '') + '|figure';
  material.needsUpdate = true;
  return material;
}
