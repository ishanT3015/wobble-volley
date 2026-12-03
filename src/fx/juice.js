// Game feel: trauma-based screen shake, hit-pause, slow motion and screen flashes.
import { noise1, clamp } from '../core/math.js';

export class Juice {
  constructor() {
    this.trauma = 0;
    this.stop = 0;
    this.slowT = 0;
    this.slowDur = 0;
    this.slowScale = 1;
    this.flashV = 0;
    this.time = 0;
    this.fovKick = 0;
    this.punchV = 0;
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  shake(amount) { this.trauma = clamp(this.trauma + amount * (this.reduced ? 0.3 : 1), 0, 1); }
  hitstop(t) { this.stop = Math.max(this.stop, t); }
  slowmo(scale, duration) { this.slowScale = scale; this.slowT = this.slowDur = duration; this.fovKick = Math.max(this.fovKick, 1 - scale); }
  // A quick punch-in of the camera on a big hit (snaps in, eases back in about a quarter second).
  punch(a) { this.punchV = Math.max(this.punchV, a * (this.reduced ? 0.3 : 1)); }
  flash(a) { this.flashV = Math.max(this.flashV, a * (this.reduced ? 0.4 : 1)); }

  // Returns the time scale for this frame.
  update(realDt) {
    this.time += realDt;
    this.trauma = Math.max(0, this.trauma - realDt * 1.6);
    this.flashV = Math.max(0, this.flashV - realDt * 3.2);
    this.fovKick = Math.max(0, this.fovKick - realDt * 1.2);
    this.punchV = Math.max(0, this.punchV - realDt * 4);
    if (this.stop > 0) { this.stop -= realDt; return 0; }
    if (this.slowT > 0) {
      this.slowT -= realDt;
      const t = 1 - this.slowT / this.slowDur;
      // Ease back to full speed over the last third.
      return t < 0.66 ? this.slowScale : this.slowScale + (1 - this.slowScale) * ((t - 0.66) / 0.34);
    }
    return 1;
  }

  offset() {
    const s = this.trauma * this.trauma;
    const t = this.time * 28;
    return { x: noise1(t) * 0.55 * s, y: noise1(t + 100) * 0.45 * s, roll: noise1(t + 200) * 0.05 * s };
  }
}
