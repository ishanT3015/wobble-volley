// A character = a physical core (Rapier capsule + head) that can tumble as a ragdoll,
// a state machine (run / jump / dive / tumble / carried / launched), a move system, and the soft visual rig.
import * as THREE from 'three';
import { RAPIER } from '../core/physics.js';
import { CHAR, GROUP, groups, TEAM_INFO, MATCH } from '../core/config.js';
import { clamp, lerp, dampAngle, wrapAngle, rand, chance } from '../core/math.js';
import { Rig } from './rig.js';
import { MOVES, chooseMove, tauntPose } from './moves.js';
import { specialFor, spinAngle } from './specials.js';
import { ISLAND, ROAM_R, islandR, islandGround, waterSurface } from '../world/shore.js';

const CHAR_GROUPS = groups(GROUP.CHAR, GROUP.STATIC | GROUP.CHAR | GROUP.WALL | GROUP.NET | GROUP.PROP);
const HELD_GROUPS = groups(GROUP.HELD, 0);
const GROUND_RAY = groups(GROUP.CHAR, GROUP.STATIC | GROUP.CHAR);
const _v = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);

function basePose() {
  return {
    pitch: 0, roll: 0, twist: 0, lift: 0, squash: 1,
    arms: [{ x: 0, z: -0.08 }, { x: 0, z: 0.08 }], legs: [{ x: 0, z: 0 }, { x: 0, z: 0 }],
    headPitch: 0, headRoll: 0, headTwist: 0, limp: 0, flail: 0, eyes: 1, tongue: 0, mouth: 0,
    earDroop: 0, tailLift: 0, wag: 0.08, wagSpeed: 5,
  };
}

export class Character {
  constructor(game, def, team, slot, opts = {}) {
    this.game = game;
    this.def = def;
    this.team = team;
    this.slot = slot;
    this.human = !!opts.human;
    this.padIndex = opts.padIndex ?? -1;
    this.name = def.name;
    this.side = TEAM_INFO[team].side;
    this.stats = { speed: def.speed, jump: def.jump, reach: def.reach, slide: def.slide, mass: def.mass, smash: def.smash };
    this.color = opts.color || TEAM_INFO[team].color;

    this.rig = new Rig(def, this.color);
    game.scene.add(this.rig.root);

    const world = game.physics.world;
    const rb = this.rb = world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic().setTranslation(0, CHAR.centerHeight, 0).lockRotations()
        .setCcdEnabled(true).setCanSleep(false).setAngularDamping(1.4));
    this.capsule = world.createCollider(
      RAPIER.ColliderDesc.capsule(CHAR.capsuleHalf, CHAR.capsuleRadius).setMass(1.6 * def.mass)
        .setFriction(0).setFrictionCombineRule(RAPIER.CoefficientCombineRule.Min)   // our movement code owns grip, not the sand's friction
        .setRestitution(0.05).setCollisionGroups(CHAR_GROUPS), rb);
    this.headCol = world.createCollider(
      RAPIER.ColliderDesc.ball(CHAR.headRadius).setTranslation(0, CHAR.headOffset, 0).setMass(0.35 * def.mass)
        .setFriction(0).setFrictionCombineRule(RAPIER.CoefficientCombineRule.Min)
        .setRestitution(0.1).setCollisionGroups(CHAR_GROUPS), rb);

    this.center = new THREE.Vector3(0, CHAR.centerHeight, 0);
    this.prevCenter = this.center.clone();
    this.vel = new THREE.Vector3();
    this.prevVel = new THREE.Vector3();
    this.accelLocal = new THREE.Vector3();
    this.bodyQuat = new THREE.Quaternion();
    this.facing = this.side < 0 ? Math.PI / 2 : -Math.PI / 2;
    this.facingTarget = this.facing;
    this.turnRate = 0;
    this.pose = basePose();
    this.parts = {};
    this.partsReady = false;
    this.phase = Math.random() * 6;

    this.reset(0, 0);
  }

  reset(x, z) {
    this.state = 'normal';
    this.move = null;
    this.moveCooldown = 0;
    this.grounded = true;
    this.coyote = 0;
    this.jumpBuffer = 0;
    this.jumpCut = false;
    this.ragdoll = false;
    this.ragTime = 0;
    this.stagger = 0; this.bumpCool = 0; this.slipCool = 0;
    this.getup = 0;
    this.getupTime = 0.5;
    this.diveTime = 0;
    this.pounding = false;
    this.taunt = 0;
    this.mood = null;
    this.moodTime = 0;
    this.carrying = null;
    this.carriedBy = null;
    this.ladder = false;
    this.launched = 0;
    this.launchedBy = null;
    this.supernova = false;
    this.powerDash = null;
    this.powerReadyAt = 0;
    this.stun = 0;
    this.heldGrace = 0;
    this.airTime = 0;
    this.lastLandSpeed = 0;
    this.serveHold = null;
    this.doubleJumped = false;
    this.spinFx = null;
    this.extraRot = this.extraRot || new THREE.Vector3();
    this.extraRot.set(0, 0, 0);
    this.charging = false;
    this.charge = 0;
    this.chargePower = 1;
    if (this.special) this.endSpecial();
    this.special = null;
    this.specialCooldown = 0;
    this.leapBoost = false;
    this.slamming = false;
    this.capsule.setCollisionGroups(CHAR_GROUPS);
    this.headCol.setCollisionGroups(CHAR_GROUPS);
    this.capsule.setFriction(0);
    if (this.rb.bodyType() !== RAPIER.RigidBodyType.Dynamic) this.rb.setBodyType(RAPIER.RigidBodyType.Dynamic, true);
    this.rb.lockRotations(true, true);
    this.rb.setRotation({ x: 0, y: 0, z: 0, w: 1 }, true);
    this.rb.setAngvel({ x: 0, y: 0, z: 0 }, true);
    this.rb.setTranslation({ x, y: CHAR.centerHeight, z }, true);
    this.rb.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.rb.setGravityScale(1, true);
    this.center.set(x, CHAR.centerHeight, z);
    this.prevCenter.copy(this.center);
    this.vel.set(0, 0, 0);
    this.prevVel.set(0, 0, 0);
    this.bodyQuat.identity();
    this.facing = this.facingTarget = this.side < 0 ? Math.PI / 2 : -Math.PI / 2;
    this.partsReady = false;
  }

  get controllable() { return this.state === 'normal' && !this.carriedBy && this.stun <= 0; }
  get airborne() { return !this.grounded; }
  get feetY() { return this.center.y - CHAR.centerHeight; }
  forward(out = _v) { return out.set(Math.sin(this.facing), 0, Math.cos(this.facing)); }

  toLocal(world, out = new THREE.Vector3()) {
    const dx = world.x - this.center.x, dy = world.y - this.feetY, dz = world.z - this.center.z;
    const s = Math.sin(this.facing), c = Math.cos(this.facing);
    return out.set(dx * c - dz * s, dy, dx * s + dz * c);
  }

  // ───────────────────────── control ─────────────────────────
  preStep(dt, intent) {
    this.lastIntent = intent;
    this.prevCenter.copy(this.center);
    this.moveCooldown = Math.max(0, this.moveCooldown - dt);
    this.taunt = Math.max(0, this.taunt - dt);
    this.stun = Math.max(0, this.stun - dt);
    this.stagger = Math.max(0, (this.stagger || 0) - dt);
    this.bumpCool = Math.max(0, (this.bumpCool || 0) - dt);
    this.slipCool = Math.max(0, (this.slipCool || 0) - dt);
    this.heldGrace = Math.max(0, this.heldGrace - dt);
    this.launched = Math.max(0, this.launched - dt);
    if (this.moodTime > 0) { this.moodTime -= dt; if (this.moodTime <= 0) this.mood = null; }
    if (this.heldGrace <= 0 && !this.carriedBy && this.capsule.collisionGroups() !== CHAR_GROUPS) {
      this.capsule.setCollisionGroups(CHAR_GROUPS); this.headCol.setCollisionGroups(CHAR_GROUPS);
    }

    if (this.move) {
      this.move.t += dt;
      if (this.move.t >= this.move.def.dur) this.move = null;
    }
    this.specialCooldown = Math.max(0, this.specialCooldown - dt);
    if (this.special) {
      const s = this.special;
      s.t += dt;
      if (this.state !== 'normal' && this.state !== 'launched') this.endSpecial();
      else if (s.t >= s.def.dur) this.endSpecial();
      else s.def.step(this, s, dt, intent);
    }
    if (this.spinFx) {
      this.spinFx.t += dt;
      if (this.spinFx.t >= this.spinFx.dur) this.spinFx = null;
    }

    switch (this.state) {
      case 'normal': this.stepNormal(dt, intent); break;
      case 'dive': this.stepDive(dt, intent); break;
      case 'ragdoll': this.stepRagdoll(dt); break;
      case 'getup': this.getup -= dt; if (this.getup <= 0) this.state = 'normal'; this.brake(dt, 20); break;
      case 'held': break;
      case 'launched': this.stepLaunched(dt, intent); break;
    }
    this.wading(dt);
    this.animate(dt, intent);
  }

  // Open roam: the surf. Water slows you down and splashes as you run through it; past about knee-deep
  // the sea pushes you back toward the beach, so nobody gets lost at sea.
  wading(dt) {
    const x = this.center.x, z = this.center.z;
    const r = islandR(x, z);
    this.splashT = Math.max(0, (this.splashT || 0) - dt);
    this.islandR = r;
    if (r < 0.86 || this.state === 'held') { this.depth = 0; this.wet = false; return; }
    const g = this.game;
    const ground = islandGround(x, z), surf = waterSurface(x, z);
    this.depth = Math.max(0, surf - ground);
    const wet = this.depth > 0.06;
    const hs = Math.hypot(this.vel.x, this.vel.z);
    const at = _v.set(x, surf + 0.05, z);
    if (wet && !this.wet && (hs > 2.5 || this.vel.y < -3)) { g.fx.wade(at, 8, 1.3); this.splashT = 0.15; }
    else if (wet && hs > 2 && this.feetY < surf + 0.15 && this.splashT <= 0) {
      this.splashT = 0.13;
      g.fx.wade(at, this.state === 'dive' || this.ragdoll ? 5 : 2, clamp(hs / 6, 0.6, 1.4));
    }
    this.wet = wet;
    const over = r - ROAM_R;
    if (over > 0) {
      // Outward normal of the island ellipse; bleed off outward speed and drift back to shore.
      let nx = x / (ISLAND.rx * ISLAND.rx), nz = z / (ISLAND.rz * ISLAND.rz);
      const l = Math.hypot(nx, nz); nx /= l; nz /= l;
      const v = this.rb.linvel();
      const out = v.x * nx + v.z * nz;
      const want = -Math.min(5, over * 60);
      if (out > want) {
        const d = (out - want) * Math.min(1, over * 12);
        this.rb.setLinvel({ x: v.x - nx * d, y: v.y, z: v.z - nz * d }, true);
      }
    }
  }

  stepNormal(dt, intent) {
    const g = this.game;
    const slippery = g.chaos?.active === 'SLIPPERY SAND';
    const speedBoost = this.carrying ? 0.72 : 1;
    const moveFactor = (this.move ? this.move.def.moveFactor : 1) * (this.special ? this.special.def.moveFactor ?? 1 : 1);
    const wade = 1 - 0.4 * clamp((this.depth || 0) / 0.6, 0, 1);   // the surf drags at your legs
    const icy = slippery && this.grounded;
    const speed = CHAR.runSpeed * this.stats.speed * speedBoost * moveFactor * wade * (icy ? 1.3 : 1) * (this.taunt > 0 ? 0.4 : 1);
    if (intent.special && !this.carrying) this.useSpecial(intent);
    const blocked = this.special?.def.blocksMove;
    const v = this.rb.linvel();
    const tx = intent.mx * speed, tz = intent.mz * speed;
    let accel = this.grounded ? (Math.hypot(tx, tz) > 0.1 ? CHAR.groundAccel : CHAR.groundDecel) : CHAR.airAccel;
    // Momentum: at full tilt, reversing skids and stopping slides a little (walking pace stays tight).
    const hs = Math.hypot(v.x, v.z), want = Math.hypot(tx, tz);
    let skid = false;
    if (icy) {
      // Soap on the sand: pushing off is quick (and you go faster than usual), but turning carves wide,
      // reversing barely bites and letting go just glides on and on.
      const reversing = want > 0.1 && hs > 1 && (v.x * tx + v.z * tz) / (hs * want) < 0.2;
      accel = want <= 0.1 ? 0.8 : reversing ? 4.5 : 18;
      skid = hs > 3 && (want <= 0.1 || reversing);
    } else if (this.grounded && hs > 4.2 && !this.move) {
      if (want > 0.1 && (v.x * tx + v.z * tz) / (hs * want) < -0.2) { accel = Math.min(accel, 28); skid = true; }
      else if (want <= 0.1) { accel = Math.min(accel, 24); skid = true; }
    }
    // Wet sand by the water is slick, and the surf itself is properly slippery.
    if (this.grounded && !slippery) accel *= this.depth > 0.03 ? 0.4 : (this.islandR || 0) > 0.9 ? 0.65 : 1;
    // Knocked off balance by a bump: legs barely respond for a moment.
    if (this.stagger > 0) accel *= 0.25;
    if (skid) this.skidFx(dt, hs);
    let dx = tx - v.x, dz = tz - v.z;
    const dl = Math.hypot(dx, dz), maxd = accel * dt;
    if (dl > maxd) { dx *= maxd / dl; dz *= maxd / dl; }
    if (blocked) dx = dz = 0;
    let vy = v.y;

    // Jump with coyote time, buffering and variable height — plus a flippy double jump.
    this.coyote = this.grounded ? CHAR.coyoteTime : Math.max(0, this.coyote - dt);
    this.jumpBuffer = intent.jump ? CHAR.jumpBuffer : Math.max(0, this.jumpBuffer - dt);
    const bouncy = g.chaos?.active === 'BOUNCY SAND' ? 1.25 : 1;
    if (blocked) this.jumpBuffer = 0;
    if (this.jumpBuffer > 0 && this.coyote > 0 && !this.carrying) {
      vy = CHAR.jumpSpeed * this.stats.jump * (g.chaos?.active === 'LOW GRAVITY' ? 0.85 : 1) * bouncy;
      this.jumpBuffer = 0; this.coyote = 0; this.grounded = false; this.jumpCut = false;
      this.rig.impulse('jump', this.stats.jump);
      g.fx.puff(this.feetPos(), 6, 0.6);
      g.audio.jump(this.def.mass);
    } else if (this.jumpBuffer > 0 && !this.grounded && !this.doubleJumped && !this.carrying && this.airTime > 0.06) {
      vy = Math.max(vy, CHAR.jumpSpeed * 0.82 * this.stats.jump * bouncy);
      this.jumpBuffer = 0; this.doubleJumped = true; this.jumpCut = true;
      if (!this.spinFx) this.spinFx = { axis: 'x', total: Math.PI * 2, t: 0, dur: 0.5 };
      this.rig.impulse('jump', 1.2);
      g.fx.sparkRing(this.feetPos(), '#fff3c4');
      g.audio.jump(this.def.mass * 0.7);
    }
    if (!intent.jumpHeld && vy > 2 && !this.jumpCut && !this.launched && !this.special) { vy *= 0.6; this.jumpCut = true; }
    this.rb.setLinvel({ x: v.x + dx, y: vy, z: v.z + dz }, true);

    // Facing: toward input, or toward the ball while hitting / standing around.
    const ilen = Math.hypot(intent.mx, intent.mz);
    if (this.move && this.move.focus) this.facingTarget = Math.atan2(this.move.focus.x - this.center.x, this.move.focus.z - this.center.z);
    else if (ilen > 0.2) this.facingTarget = Math.atan2(intent.mx, intent.mz);
    else if (intent.lookX !== undefined) this.facingTarget = Math.atan2(intent.lookX, intent.lookZ);
    if (!blocked) this.turn(dt, this.move ? 22 : CHAR.turnRate);

    if (intent.dive && !this.carrying && !blocked) this.dive(intent);
    this.updateCharge(dt, intent);
    if (intent.hit && !this.carrying && !this.charging) this.pressHit(intent);
    if (intent.taunt && this.grounded) { this.taunt = 1.8; g.audio.squeak(1.2); }
  }

  // Sand (or spray) kicking up from a skid; in the surf a hard skid can end in a faceplant.
  skidFx(dt, hs) {
    const g = this.game;
    this.skidT = (this.skidT || 0) - dt;
    if (this.skidT > 0) return;
    this.skidT = 0.07;
    if (this.wet) g.fx.wade(_v.set(this.center.x, this.feetY + 0.1, this.center.z), 3, 1.1);
    else g.fx.puff(this.feetPos(), 2, 0.35);
    this.rig.impulse('land', 0.25);
    if (this.wet && hs > 5 && this.slipCool <= 0 && chance(0.3)) {
      this.slipCool = 4;
      const f = new THREE.Vector3(this.vel.x, 0, this.vel.z).normalize().multiplyScalar(4);
      this.knock(f.setY(2.5), 9, 0.6);
      g.fx.splash(this.feetPos());
      g.ui.callout(['SPLOOSH!', 'WIPEOUT!', 'SLIPPY!'][Math.floor(Math.random() * 3)], this.center, 'bad');
    }
  }

  // A running bump knocked us off balance: a shove, a wobble, and the legs go soft for a moment.
  bumped(push, t = 0.4) {
    const v = this.rb.linvel();
    this.rb.setLinvel({ x: v.x + push.x, y: v.y + (push.y || 0), z: v.z + push.z }, true);
    this.stagger = Math.max(this.stagger, t);
    this.bumpCool = 0.7;
    this.rig.impulse('bonk', 0.9);
  }

  // In the air, J either strikes right away (ball in reach) or starts winding up a power spike.
  pressHit(intent) {
    const g = this.game;
    if (this.grounded || this.launched > 0 || this.move || this.moveCooldown > 0 || g.match.state === 'serve' || !this.human) return this.tryHit(intent);
    const ball = g.nearestBall(this.center);
    if (ball && g.predictBall(ball, 0.12).distanceTo(this.center) < 2.3) return this.tryHit(intent);
    this.charging = true;
    this.charge = 0;
  }

  updateCharge(dt, intent) {
    if (!this.charging) return;
    const g = this.game;
    if (this.grounded || this.state !== 'normal') { this.charging = false; return; }
    this.charge = Math.min(0.8, this.charge + dt);
    const ball = g.nearestBall(this.center);
    const inReach = ball && g.predictBall(ball, 0.1).distanceTo(this.center) < 2.0;
    // Fires on release, or automatically when the ball arrives while you're still winding up.
    if (!intent.hitHeld || inReach) {
      this.charging = false;
      this.chargePower = 1 + clamp((this.charge - 0.12) / 0.5, 0, 1) * 0.6;
      if (this.chargePower > 1.2 && inReach) g.ui.callout('POWER!', this.center, 'big');
      this.tryHit(intent);
    } else if (Math.random() < 0.5) g.fx.sparkleTrail(this.parts.handR?.pos?.clone() || this.center.clone(), '#ffcf6a');
  }

  useSpecial(intent) {
    if (!MATCH.specials) return false;
    const g = this.game;
    if (this.special || this.specialCooldown > 0 || (this.state !== 'normal' && this.state !== 'launched') || g.match.state === 'serve' && g.match.server === this) return false;
    const def = specialFor(this.def.id);
    this.move = null;
    this.charging = false;
    this.special = { def, t: 0, touched: new Set() };
    this.specialCooldown = def.cooldown;
    def.start(this, intent);
    g.ui.callout(def.name + '!', this.center.clone().setY(this.center.y + 0.6), 'big');
    g.stats.bump(this, 'specials');
    g.match.addCombo?.(this.team, 4);
    return true;
  }

  endSpecial() {
    const s = this.special;
    if (!s) return;
    this.special = null;
    s.def.end?.(this);
  }

  turn(dt, rate) {
    const before = this.facing;
    this.facing = dampAngle(this.facing, this.facingTarget, rate, dt);
    this.turnRate = wrapAngle(this.facing - before) / Math.max(dt, 1e-4);
  }

  brake(dt, decel) {
    const v = this.rb.linvel();
    const h = Math.hypot(v.x, v.z);
    if (h < 1e-3) return;
    const k = Math.max(0, h - decel * dt) / h;
    this.rb.setLinvel({ x: v.x * k, y: v.y, z: v.z * k }, true);
  }

  tryHit(intent) {
    if (this.moveCooldown > 0 || this.move) return false;
    const g = this.game;
    if (g.match.state === 'serve' && g.match.server === this) return g.match.serveAction(this);
    if (g.match.state === 'serve') return false;
    const ball = g.nearestBall(this.center);
    let choice = { name: 'swing', side: 1 };
    let focus = null;
    if (ball) {
      const lead = this.grounded ? 0.16 : 0.1;
      const p = g.predictBall(ball, lead);
      if (p.distanceTo(this.center) < 4.2) {
        const local = this.toLocal(p);
        choice = chooseMove(local, !this.grounded, this.launched > 0);
        focus = p;
      }
    }
    if (!this.grounded && choice.name !== 'spike' && choice.name !== 'bicycle') choice.name = 'spike';
    if (!this.grounded && Math.abs(this.center.x) < 2.2 && ball && this.toLocal(ball.pos).z > -0.5 && g.ballComingOver(ball, this.team) && choice.name === 'spike' && !this.launched) choice.name = 'block';
    this.startMove(choice.name, choice.side, focus, intent);
    return true;
  }

  startMove(name, side = 1, focus = null, intent = null) {
    const def = MOVES[name];
    this.move = { name, def, t: 0, side, focus, aim: intent ? { x: intent.aimX || 0, z: intent.aimZ || 0, attack: !!intent.attack } : null, touched: new Set() };
    this.moveCooldown = def.dur * 0.9;
    this.taunt = 0;
    this.rig.impulse('swing', 1);
    this.game.audio.whoosh(name === 'spike' || name === 'bicycle' ? 1.3 : 0.8);
    // Hit assist: a short lunge that carries the active part toward where the ball will be.
    if (focus && def.lunge > 0) {
      const dx = focus.x - this.center.x, dz = focus.z - this.center.z, d = Math.hypot(dx, dz);
      const want = name === 'butt' ? -0.3 : 0.55;
      if (d > want + 0.15) {
        const v = this.rb.linvel(), push = Math.min(def.lunge * this.stats.reach, (d - want) * 7);
        this.rb.setLinvel({ x: v.x * 0.4 + (dx / d) * push, y: v.y, z: v.z * 0.4 + (dz / d) * push }, true);
      }
    }
    if (name === 'bicycle') {
      if (this.grounded) this.rb.setLinvel({ ...this.rb.linvel(), y: 7.5 }, true);
      this.spinFx = { axis: 'x', total: Math.PI * 2, dir: -1, t: 0, dur: 0.62 };
    }
  }

  activeParts() {
    const sp = this.special?.def.parts?.(this);
    if (sp) return sp;
    if (this.state === 'dive') return { parts: ['body', 'handL', 'handR', 'head'], shot: this.airDive ? 'attack-soft' : 'dig', power: 1.05, label: this.airDive ? 'SUPERMAN HEADER!' : 'DIVE SAVE!' };
    if (this.state === 'held' && this.ladder) return { parts: ['handL', 'handR', 'head'], shot: 'block', power: 1, label: 'TOWER BLOCK!', timing: 0.8 };
    if (this.powerDash) return { parts: ['head', 'body', 'handL', 'handR', 'footL', 'footR'], shot: 'attack', power: 1.35, label: 'POWER DASH!', timing: 1, quality: 0.95 };
    if (this.state === 'launched' && !this.move) return { parts: ['head', 'body', 'handL', 'handR', 'footL', 'footR'], shot: 'attack', power: 1.15, label: 'HUMAN CANNONBALL!' };
    const m = this.move;
    if (!m) return null;
    const t = m.t / m.def.dur;
    if (t < m.def.active[0] || t > m.def.active[1]) return null;
    // Perfect timing = contact right in the middle of the active window.
    const mid = (m.def.active[0] + m.def.active[1]) / 2, half = (m.def.active[1] - m.def.active[0]) / 2;
    return { parts: m.def.parts, shot: m.def.shot, power: m.def.power, label: m.def.label, timing: 1 - Math.abs(t - mid) / half, name: m.name };
  }

  dive(intent = null) {
    if (this.state !== 'normal') return;
    const g = this.game;
    this.move = null;
    this.charging = false;
    const steer = intent ? Math.hypot(intent.mx, intent.mz) : 0;
    this.airDive = false;
    if (!this.grounded && steer > 0.3) {
      // Superman: a flying horizontal dive in the steered direction.
      const dx = intent.mx / steer, dz = intent.mz / steer;
      this.facing = this.facingTarget = Math.atan2(dx, dz);
      this.state = 'dive';
      this.airDive = true;
      this.diveTime = 0.85 * this.stats.slide;
      const v = this.rb.linvel();
      this.rb.setLinvel({ x: dx * 10.5, y: Math.max(v.y * 0.4, 2.5), z: dz * 10.5 }, true);
      this.rig.impulse('launch', 0.9);
      g.ui.callout('SUPERMAN!', this.center, 'good');
      g.audio.whoosh(1.6);
      g.stats.bump(this, 'flops');
      return;
    }
    if (!this.grounded && this.center.y > CHAR.centerHeight + 1.0) {
      // Ground pound from the air.
      this.pounding = true;
      const v = this.rb.linvel();
      this.rb.setLinvel({ x: v.x * 0.3, y: CHAR.poundSpeed, z: v.z * 0.3 }, true);
      this.rig.impulse('launch', 0.6);
      g.audio.whoosh(1.4);
      return;
    }
    this.state = 'dive';
    this.diveTime = 0.78 * this.stats.slide;
    const f = this.forward();
    const sp = CHAR.diveSpeed * (0.85 + 0.15 * this.stats.slide);
    this.rb.setLinvel({ x: f.x * sp, y: CHAR.diveLift, z: f.z * sp }, true);
    this.rig.impulse('launch', 0.5);
    g.audio.whoosh(1);
    g.audio.squeak(0.8);
    g.stats.bump(this, 'flops');
  }

  stepDive(dt, intent) {
    this.diveTime -= dt;
    // A little steering while sliding on the belly.
    const v = this.rb.linvel();
    const slide = this.game.chaos?.active === 'SLIPPERY SAND' ? 1.5 : this.stats.slide;
    if (this.grounded) {
      const h = Math.hypot(v.x, v.z);
      const k = Math.max(0, h - (9 / slide) * dt) / Math.max(h, 1e-4);
      this.rb.setLinvel({ x: v.x * k + intent.mx * 0.1, y: v.y, z: v.z * k + intent.mz * 0.1 }, true);
    }
    if (this.diveTime <= 0) { this.state = 'getup'; this.getup = this.getupTime = 0.32; this.tiltFrom.identity?.(); }
  }

  get tiltFrom() { return this.rig.tiltFrom; }

  knock(impulse, spin = 6, time = 0.9) {
    if (this.state === 'held') return;
    this.powerDash = null;
    if (this.carrying) this.game.coop.drop(this);
    this.endSpecial();
    this.spinFx = null;
    this.charging = false;
    this.rb.setGravityScale(1, true);
    this.move = null;
    this.serveHold = null;
    this.state = 'ragdoll';
    this.ragdoll = true;
    this.ragTime = time;
    this.pounding = false;
    this.rb.lockRotations(false, true);
    this.capsule.setFriction(this.game.chaos?.active === 'SLIPPERY SAND' ? 0.05 : 0.8);   // on soap, wipeouts slide
    this.capsule.setRestitution(0.3);
    const v = this.rb.linvel();
    this.rb.setLinvel({ x: v.x + impulse.x, y: v.y + impulse.y, z: v.z + impulse.z }, true);
    // Spin around an axis perpendicular to the push so they tumble "away" from it.
    const axis = new THREE.Vector3(impulse.z, 0, -impulse.x);
    if (axis.lengthSq() < 1e-4) axis.set(rand(-1, 1), 0, rand(-1, 1));
    axis.normalize().multiplyScalar(spin);
    axis.y += rand(-2, 2);
    this.rb.setAngvel(axis, true);
    this.rig.impulse('bonk', 1.2);
    this.game.audio.squeak(0.6 + Math.random() * 0.4);
    this.game.venue?.gasp();
  }

  stepRagdoll(dt) {
    this.ragTime -= dt;
    const v = this.rb.linvel(), w = this.rb.angvel();
    const settled = Math.hypot(v.x, v.y, v.z) < 1.5 && Math.hypot(w.x, w.y, w.z) < 3;
    if (this.ragTime <= 0 && (settled || this.ragTime < -2.5) && this.center.y < CHAR.centerHeight + 0.3) this.standUp();
  }

  standUp() {
    this.ragdoll = false;
    this.state = 'getup';
    this.getup = this.getupTime = 0.5;
    this.rig.tiltFrom.copy(this.bodyQuat);
    this.rb.setRotation({ x: 0, y: 0, z: 0, w: 1 }, true);
    this.rb.setAngvel({ x: 0, y: 0, z: 0 }, true);
    this.rb.lockRotations(true, true);
    this.capsule.setFriction(0);
    this.capsule.setRestitution(0.05);
    const t = this.rb.translation();
    this.rb.setTranslation({ x: t.x, y: Math.max(t.y, CHAR.centerHeight + 0.05), z: t.z }, true);
    this.rb.setLinvel({ x: 0, y: 2.5, z: 0 }, true);
    this.rig.impulse('jump', 0.6);
    this.game.audio.squeak(1.3);
  }

  launch(vel, by = null) {
    this.carriedBy = null;
    this.ladder = false;
    this.state = 'launched';
    this.launched = 2.2;
    this.launchedBy = by;
    if (this.rb.bodyType() !== RAPIER.RigidBodyType.Dynamic) this.rb.setBodyType(RAPIER.RigidBodyType.Dynamic, true);
    this.rb.setGravityScale(1, true);
    this.rb.setLinvel(vel, true);
    this.heldGrace = 0.3;
    this.grounded = false;
    this.rig.impulse('launch', 1.2);
    this.facingTarget = Math.atan2(vel.x, vel.z) || this.facing;
  }

  stepLaunched(dt, intent) {
    // Air steering while flying; any body part can connect.
    const v = this.rb.linvel();
    this.rb.setLinvel({ x: v.x + intent.mx * 6 * dt, y: v.y, z: v.z + intent.mz * 6 * dt }, true);
    if (Math.hypot(v.x, v.z) > 1) this.facingTarget = Math.atan2(v.x, v.z);
    const ball = this.game.nearestBall(this.center);
    if (ball && ball.pos.distanceTo(this.center) < 3) this.facingTarget = Math.atan2(ball.pos.x - this.center.x, ball.pos.z - this.center.z);
    this.turn(dt, 10);
    if (intent.hit) this.tryHit(intent);
    if (intent.special) this.useSpecial(intent);
    if (intent.dive && this.center.y > CHAR.centerHeight + 1) { this.state = 'normal'; this.dive(intent); }
    if (this.grounded && v.y <= 0.5 && this.launched < 2.0 && !this.powerDash) { this.state = 'normal'; this.launched = 0; this.supernova = false; }
  }

  feetPos(out = new THREE.Vector3()) { return out.set(this.center.x, Math.max(0.05, this.feetY + 0.05), this.center.z); }

  // ───────────────────────── after physics ─────────────────────────
  postStep(dt) {
    const t = this.rb.translation();
    this.center.set(t.x, t.y, t.z);
    const r = this.rb.rotation();
    this.bodyQuat.set(r.x, r.y, r.z, r.w);
    const v = this.rb.linvel();
    this.prevVel.copy(this.vel);
    this.vel.set(v.x, v.y, v.z);

    // Acceleration in the local frame (smoothed) feeds the soft layers.
    const ax = (this.vel.x - this.prevVel.x) / dt, ay = (this.vel.y - this.prevVel.y) / dt, az = (this.vel.z - this.prevVel.z) / dt;
    const s = Math.sin(this.facing), c = Math.cos(this.facing);
    const lx = clamp(ax * c - az * s, -70, 70), lz = clamp(ax * s + az * c, -70, 70), ly = clamp(ay, -90, 90);
    this.accelLocal.x = lerp(this.accelLocal.x, lx, 0.5);
    this.accelLocal.y = lerp(this.accelLocal.y, ly, 0.5);
    this.accelLocal.z = lerp(this.accelLocal.z, lz, 0.5);

    // Ground probe (you can stand on sand — or on someone's head).
    const was = this.grounded;
    if (this.state === 'held') this.grounded = false;
    else {
      const hit = this.game.physics.raycast({ x: t.x, y: t.y, z: t.z }, { x: 0, y: -1, z: 0 }, CHAR.centerHeight + (this.ragdoll ? 0.5 : 0.1), GROUND_RAY, this.rb);
      this.grounded = !!hit && v.y < 3.5;
    }
    if (!this.grounded) this.airTime += dt; else this.airTime = 0;
    if (this.grounded && !was && this.state !== 'held') this.land(-this.prevVel.y);
  }

  land(speed) {
    const g = this.game;
    this.lastLandSpeed = speed;
    this.doubleJumped = false;
    this.leapBoost = false;
    this.airDive = this.state === 'dive' ? this.airDive : false;
    const s = clamp(speed / 10, 0.25, 1.6);
    this.rig.impulse('land', s);
    // Bouncy sand: every landing turns into a trampoline.
    if (g.chaos?.active === 'BOUNCY SAND' && speed > 3 && (this.state === 'normal' || this.state === 'launched')) {
      const v = this.rb.linvel();
      this.rb.setLinvel({ x: v.x, y: Math.min(16, speed * 0.85), z: v.z }, true);
      this.grounded = false;
      this.rig.impulse('launch', 0.8);
      g.audio.boing();
      return;
    }
    // Hard landings while moving turn into a tumble-roll instead of a faceplant.
    const hspeed = Math.hypot(this.vel.x, this.vel.z);
    if (speed > 11 && hspeed > 3 && this.state === 'normal' && !this.pounding && !this.spinFx) {
      this.spinFx = { axis: 'x', total: Math.PI * 2, t: 0, dur: 0.45 };
      g.ui.callout('ROLL!', this.center, 'soft');
    }
    const inWater = this.depth > 0.06;
    if (inWater && speed > 3) g.fx.splash(this.feetPos());
    if (speed > 4) { if (!inWater) g.fx.puff(this.feetPos(), Math.round(4 + s * 8), 0.5 + s * 0.6); g.audio.thud(s); }
    if (this.pounding) {
      this.pounding = false;
      g.coop.groundPound(this);
    }
    if (this.state === 'dive' && speed > 1) { if (inWater) g.fx.splash(this.feetPos()); else g.fx.puff(this.feetPos(), 10, 0.9); g.audio.thud(0.8); }
    if (this.state === 'launched' && this.launched < 2.0 && !this.powerDash) { this.state = 'normal'; this.launched = 0; this.supernova = false; if (speed > 9 && chance(0.35)) this.knock(new THREE.Vector3(this.vel.x * 0.3, 2, this.vel.z * 0.3), 7, 0.7); }
  }

  // ───────────────────────── pose targets (fixed step) ─────────────────────────
  animate(dt, intent) {
    const p = this.pose;
    const b = basePose();
    Object.assign(p, b);
    p.arms = b.arms; p.legs = b.legs;
    const v = this.vel;
    const speed = Math.hypot(v.x, v.z);
    const feel = this.def.feel;
    const t = this.game.clock;
    // Full-body flips and spins are applied directly (springs would unwind them).
    this.extraRot.set(0, 0, 0);
    if (this.spinFx && this.state !== 'ragdoll') this.extraRot[this.spinFx.axis] = spinAngle(this.spinFx) * (this.spinFx.dir || 1);

    if (this.state === 'ragdoll') {
      p.limp = 1; p.eyes = 0.15; p.tongue = 0.9; p.mouth = 0.6; p.flail = 0.15;
      return;
    }
    if (this.state === 'held') {
      if (this.ladder) {
        p.arms[0].x = p.arms[1].x = -2.9; p.arms[0].z = 0.15; p.arms[1].z = -0.15; p.squash = 1.08; p.mouth = 0.5;
      } else {
        p.pitch = 1.35; p.flail = 0.45; p.arms[0].x = p.arms[1].x = -2.6; p.legs[0].x = 0.4; p.legs[1].x = -0.3; p.mouth = 0.8; p.eyes = 0.8;
      }
      return;
    }
    if (this.state === 'dive' || this.state === 'getup' && this.getupTime < 0.4) {
      const k = this.state === 'dive' ? 1 : clamp(this.getup / this.getupTime, 0, 1);
      p.pitch = 1.32 * k; p.lift = -0.42 * k; p.squash = 1 + 0.06 * k;
      p.arms[0].x = p.arms[1].x = -2.75 * k; p.arms[0].z = 0.1; p.arms[1].z = -0.1;
      p.legs[0].x = 0.45 * k; p.legs[1].x = 0.3 * k;
      p.eyes = 1 - 0.5 * k; p.tongue = 0.5 * k; p.mouth = 0.7 * k; p.flail = this.grounded ? 0.12 * k : 0;
      p.headPitch = -0.5 * k;
      if (this.airDive && this.state === 'dive' && !this.grounded) { p.lift = -0.1; p.arms[0].x = p.arms[1].x = -3.05; p.flail = 0; p.mouth = 1; p.eyes = 0.8; p.tailLift = -0.4; }
      return;
    }

    // Locomotion: waddle, bounce, lean and arm swing.
    const run = clamp(speed / (CHAR.runSpeed * this.stats.speed), 0, 1.25);
    this.phase += dt * (speed * 1.5 + (run > 0.05 ? 1.5 : 0));
    const s = Math.sin(this.phase), c = Math.cos(this.phase);
    if (this.grounded) {
      p.roll = s * 0.11 * run * feel.waddle;
      p.twist = s * 0.07 * run;
      p.pitch = 0.14 * run + clamp(this.accelLocal.z * 0.004, -0.12, 0.15);
      p.lift = Math.abs(c) * 0.085 * run * feel.bounce;
      p.squash = 1 + (Math.abs(c) - 0.6) * 0.07 * run;
      p.legs[0].x = s * 0.75 * run; p.legs[1].x = -s * 0.75 * run;
      p.arms[0].x = -s * 0.7 * run; p.arms[1].x = s * 0.7 * run;
      p.arms[0].z = -0.1 - (0.12 + Math.abs(s) * 0.1) * run; p.arms[1].z = 0.1 + (0.12 + Math.abs(s) * 0.1) * run;
      p.headPitch = -0.06 * run + Math.abs(c) * 0.05 * run;
      if (feel.flipper) { p.arms[0].z -= 0.3 * run; p.arms[1].z += 0.3 * run; }
      if (run < 0.08) {
        // Idle: breathing, a little look-around.
        p.squash = 1 + Math.sin(t * 2.3 + this.slot) * 0.018;
        p.headTwist = Math.sin(t * 0.45 + this.slot * 2) * 0.18;
        p.arms[0].z = -0.1 - Math.sin(t * 2.3) * 0.03; p.arms[1].z = 0.1 + Math.sin(t * 2.3) * 0.03;
      }
    } else {
      // Airborne: arms out, legs tucked, stretch with vertical speed, flail when falling fast.
      const vy = v.y;
      p.squash = 1 + clamp(Math.abs(vy) * 0.013, 0, 0.16);
      p.arms[0].x = -0.9; p.arms[1].x = -0.9; p.arms[0].z = -0.9; p.arms[1].z = 0.9;
      p.legs[0].x = -0.35; p.legs[1].x = 0.25;
      p.headPitch = vy > 0 ? -0.2 : 0.15;
      p.flail = vy < -6 ? clamp((-vy - 6) * 0.06, 0, 0.5) : 0;
      if (this.launched > 0) { p.flail = Math.max(p.flail, 0.35); p.mouth = 1; p.pitch = 0.4; p.arms[0].x = p.arms[1].x = -2.5; }
      if (this.pounding) { p.squash = 1.25; p.arms[0].x = p.arms[1].x = -3; p.legs[0].x = p.legs[1].x = 0; p.mouth = 1; }
    }

    if (this.carrying) {
      p.arms[0].x = p.arms[1].x = -2.85; p.arms[0].z = 0.25; p.arms[1].z = -0.25;
      p.squash = Math.min(p.squash, 0.93); p.mouth = 0.6; p.headPitch = -0.25;
    }
    if (this.serveHold) {
      p.arms[0].x = -2.3; p.arms[0].z = 0.2; p.headPitch = -0.3;
    }
    if (this.taunt > 0) tauntPose(p, t, feel.taunt);
    if (this.mood === 'celebrate') {
      p.lift = Math.abs(Math.sin(t * 8 + this.slot)) * 0.35; p.arms[0].x = p.arms[1].x = -2.8 + Math.sin(t * 16) * 0.2;
      p.arms[0].z = -0.3; p.arms[1].z = 0.3; p.mouth = 1; p.wag = 0.7; p.wagSpeed = 16; p.eyes = 0.4;
    } else if (this.mood === 'sad') {
      p.pitch = 0.35; p.squash = 0.9; p.arms[0].x = p.arms[1].x = 0.2; p.earDroop = 0.7; p.eyes = 0.45; p.headPitch = 0.35; p.wag = 0;
    }
    if (this.move) {
      const m = this.move;
      m.def.pose(p, clamp(m.t / m.def.dur, 0, 1), this, m.side);
    }
    if (this.special) this.special.def.pose(p, this.special.t, this);
    if (this.charging) {
      // Wind-up: arched back, hitting arm cocked way behind, glowing with intent.
      const k = clamp(this.charge / 0.5, 0, 1);
      p.pitch = -0.45 * k; p.arms[1].x = -3.6; p.arms[1].z = 0.4; p.arms[0].x = -1.8; p.arms[0].z = -0.6;
      p.legs[0].x = 0.6 * k; p.legs[1].x = 0.4 * k; p.squash = 1 + 0.12 * k; p.mouth = 0.6 + 0.4 * k; p.eyes = 1 - 0.5 * k;
    }
    if (this.stun > 0) { p.eyes = 0.3; p.headRoll = Math.sin(t * 6) * 0.3; p.tongue = 0.5; }
  }

  updateVisual(dt, alpha) {
    this.rig.setFurDistance(this.game.renderer.camera.position.distanceTo(this.rig.root.position));
    this.rig.update(dt, this, alpha);
    // Track contact parts and their velocities from what was actually drawn.
    const parts = this.rig.readParts(this.parts);
    for (const k in parts) {
      const part = parts[k];
      if (this.partsReady && dt > 0) part.vel.subVectors(part.pos, part.prev).divideScalar(Math.max(dt, 1 / 240));
      else part.vel.set(0, 0, 0);
      part.prev.copy(part.pos);
    }
    this.partsReady = true;
  }

  dispose() {
    this.game.scene.remove(this.rig.root);
    this.game.physics.world.removeRigidBody(this.rb);
  }
}

export { UP };
