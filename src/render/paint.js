// The painted look (Ghibli-style), as one pass on the scene before tone mapping:
//   - soft coloured ink lines from the depth buffer (silhouettes and creases, never on the far sea or sky)
//   - painterly brushwork on the distance (a Kuwahara filter flattens texture into paint patches)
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
  },
  vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: /* glsl */`
    uniform sampler2D tDiffuse, tDepth;
    uniform vec2 uRes, uSun; uniform float uSunVis, uNear, uFar, uLine, uPaint, uRays, uGrain, uTime;
    varying vec2 vUv;
    float depthAt(vec2 uv) { float z = textureLod(tDepth, uv, 0.0).x * 2.0 - 1.0; return 2.0 * uNear * uFar / (uFar + uNear - z * (uFar - uNear)); }
    float lum(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
    float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
    float noise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
      return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + 1.0), f.x), f.y); }
    void main() {
      vec2 uv = vUv;
      float k = uRes.y / 1080.0;               // effects keep their size at any resolution
      vec2 px = 1.0 / uRes;
      float d = depthAt(uv);
      bool sky = d > 300.0;
      vec3 c = textureLod(tDiffuse, uv, 0.0).rgb;

      // Gouache brushwork on everything: Kuwahara flattens texture into paint patches (fine on the plushies so
      // faces stay readable, broad in the distance and the sky), then a smudge along a slowly curving stroke
      // field gives the patches brush direction and soft, bleeding edges.
      float far = smoothstep(10.0, 34.0, d);
      if (uPaint > 0.0) {
        vec3 m0 = vec3(0), m1 = vec3(0), m2 = vec3(0), m3 = vec3(0), s0 = vec3(0), s1 = vec3(0), s2 = vec3(0), s3 = vec3(0);
        float r = mix(1.3, 2.2, far) * k * (sky ? 1.5 : 1.0);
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
        float ang = noise(uv * uRes / (230.0 * k)) * 9.42;
        vec2 sd = vec2(cos(ang), sin(ang)) * px * k * 2.3;
        vec3 sm = best;
        for (int i = 1; i <= 3; i++) sm += textureLod(tDiffuse, uv + sd * float(i), 0.0).rgb + textureLod(tDiffuse, uv - sd * float(i), 0.0).rgb;
        sm /= 7.0;
        c = mix(c, mix(best, sm, 0.42), mix(0.78, 0.92, far) * uPaint);
      }

      // Ink: depth silhouettes and creases, drawn as a deeper shade of whatever they outline.
      if (uLine > 0.0 && d < 90.0) {
        vec2 o = 1.7 * k * px;
        float l = depthAt(uv - vec2(o.x, 0.0)), rr = depthAt(uv + vec2(o.x, 0.0)), t = depthAt(uv + vec2(0.0, o.y)), b = depthAt(uv - vec2(0.0, o.y));
        float jump = max(max(d - l, d - rr), max(d - t, d - b));          // we are the far side of an edge
        float sil = smoothstep(0.035, 0.1, jump / d);
        float crease = smoothstep(0.02, 0.06, abs(l + rr + t + b - 4.0 * d) / d) * 0.55;
        float e = max(sil, crease) * (1.0 - smoothstep(45.0, 90.0, d)) * uLine;
        // Ink colour: the nearer neighbour's colour, darkened and warmed (never flat black).
        vec2 dir = vec2(0.0);
        float nd = d;
        if (l < nd) { nd = l; dir = vec2(-o.x, 0.0); }
        if (rr < nd) { nd = rr; dir = vec2(o.x, 0.0); }
        if (t < nd) { nd = t; dir = vec2(0.0, o.y); }
        if (b < nd) { nd = b; dir = vec2(0.0, -o.y); }
        vec2 nearUv = uv + dir;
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
    if (this.sunDir) {
      const s = this._v.copy(this.sunDir).normalize().multiplyScalar(300).add(cam.position).project(cam);
      u.uSun.value.set(s.x * 0.5 + 0.5, s.y * 0.5 + 0.5);
      u.uSunVis.value = s.z < 1 && Math.abs(s.x) < 1.5 && Math.abs(s.y) < 1.5 ? 1 - Math.max(0, Math.hypot(s.x, s.y) - 1) * 0.6 : 0;
    }
    super.render(renderer, writeBuffer, readBuffer, deltaTime, maskActive);
  }
}
