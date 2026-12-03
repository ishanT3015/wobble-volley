// Third-person camera behind and above the player's character, with the net and opponents ahead.
import * as THREE from 'three';
import { clamp, damp, lerp } from '../core/math.js';
import { COURT } from '../core/config.js';

export class CameraRig {
  constructor(camera) {
    this.camera = camera;
    this.pos = new THREE.Vector3(-20, 8, 10);
    this.look = new THREE.Vector3(0, 1.5, 0);
    this.fov = 50;
    this.mode = 'menu';
    this.menuT = 0;
  }

  snap() { this.snapNext = true; }

  update(dt, game, juice) {
    const cam = this.camera;
    let wantPos, wantLook, wantFov = 50, rate = 3.4;
    if (this.mode === 'menu') {
      // Slow drift around a fixed composition: court on the right, title on the left.
      this.menuT += dt * 0.12;
      wantPos = new THREE.Vector3(-12.5 + Math.sin(this.menuT) * 1.2, 5.4 + Math.sin(this.menuT * 1.3) * 0.4, -7.6 + Math.cos(this.menuT * 0.8) * 0.8);
      wantLook = new THREE.Vector3(-2.5, 1.4, 2.4);
      wantFov = 48;
      rate = 1.5;
    } else {
      const humans = game.characters.filter(c => c.human);
      const focus = new THREE.Vector3();
      if (humans.length) {
        for (const h of humans) focus.add(h.center);
        focus.multiplyScalar(1 / humans.length);
      }
      const spread = humans.length > 1 ? humans[0].center.distanceTo(humans[1].center) : 0;
      const ball = game.balls.find(b => b.alive);
      const s = humans[0]?.side ?? -1;
      // Stay behind our team's half; ease toward the action.
      // Open roam: follow the player out across the sand and into the surf.
      const fx = clamp(focus.x, s < 0 ? -17 : 0, s < 0 ? 0 : 17);
      const fz = clamp(focus.z, -11, 11);
      const back = 10.2 + spread * 0.35;
      wantPos = new THREE.Vector3(fx + s * back, 6.6 + spread * 0.15, fz * 0.55);
      wantLook = new THREE.Vector3(fx - s * 6, 1.5, fz * 0.45);
      if (ball) {
        const by = ball.pos.y;
        wantLook.x = lerp(wantLook.x, clamp(ball.pos.x, -COURT.halfLength - 1, COURT.halfLength + 1), 0.18);
        wantLook.z = lerp(wantLook.z, ball.pos.z, 0.25);
        wantLook.y += clamp((by - 4) * 0.22, 0, 2.2);
        wantPos.y += clamp((by - 6) * 0.18, 0, 1.6);
        wantFov = 50 + clamp((by - 6) * 1.2, 0, 9);
      }
      if (game.match.state === 'point') { wantPos.y += 0.8; wantPos.x += s * 1.2; rate = 2; }
      const human = humans[0];
      if (human && human.supernova && human.state === 'launched') {
        // Dramatic low angle while flying for the team move.
        wantPos = human.center.clone().add(new THREE.Vector3(s * 6.5, -1.2, 3.2));
        wantLook = human.center.clone().add(new THREE.Vector3(-s * 3, 0.6, 0));
        wantFov = 58; rate = 6;
      }
    }
    if (this.snapNext) { this.pos.copy(wantPos); this.look.copy(wantLook); this.fov = wantFov; this.snapNext = false; }
    const k = 1 - Math.exp(-rate * dt);
    this.pos.lerp(wantPos, k);
    this.look.lerp(wantLook, 1 - Math.exp(-rate * 1.4 * dt));
    this.fov = damp(this.fov, wantFov - juice.fovKick * 6, 4, dt);

    const o = juice.offset();
    cam.position.copy(this.pos);
    cam.position.x += o.x * 0.4; cam.position.y += o.y; cam.position.z += o.x;
    cam.lookAt(this.look);
    cam.rotateZ(o.roll);
    const fov = this.fov - juice.punchV * 7;
    if (Math.abs(cam.fov - fov) > 0.01) { cam.fov = fov; cam.updateProjectionMatrix(); }
  }
}
