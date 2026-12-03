// Teamwork and roughhousing: grab, carry, launch, human ladder, slingshot, buddy calls,
// ground pounds, dive body-slams, head bonks and the full-meter team move.
import * as THREE from 'three';
import { RAPIER } from '../core/physics.js';
import { CHAR, GROUP, groups, COURT, MATCH } from '../core/config.js';
import { islandR, ROAM_R } from '../world/shore.js';
import { clamp, rand, pick, flatDist, chance } from '../core/math.js';
import { predict } from './shots.js';

const HELD_GROUPS = groups(GROUP.HELD, 0);

export class Coop {
  constructor(game) {
    this.game = game;
  }

  reset() {
    for (const ch of this.game.characters) { ch.carrying = null; ch.carriedBy = null; ch.ladder = false; ch.carryTime = 0; }
  }

  // Right-click / K / Y: the team move. Pal nearby: grab them (they get launched at the ball by themselves
  // when it's in reach; right-click again launches right away). Far away: call a buddy.
  grab(ch) {
    const g = this.game;
    if (ch.carriedBy) return;
    if (ch.carrying) { this.launchCarried(ch); return; }
    if (!ch.controllable) return;
    const mates = g.teamOf(ch.team).filter(m => m !== ch && m.state === 'normal' && !m.carriedBy && !m.carrying);
    const mate = mates.sort((a, b) => flatDist(a.center, ch.center) - flatDist(b.center, ch.center))[0];
    if (mate && flatDist(mate.center, ch.center) < 2.2) { this.pickUp(ch, mate, ch.human); return; }
    const foe = g.teamOf(1 - ch.team).find(o => flatDist(o.center, ch.center) < 1.6 && o.state !== 'ragdoll');
    if (foe) {
      // Over-the-net shove ("accidentally").
      const push = new THREE.Vector3(foe.center.x - ch.center.x, 0, foe.center.z - ch.center.z).normalize().multiplyScalar(6);
      push.y = 3.5;
      foe.knock(push, 8, 0.8);
      ch.rig.impulse('swing', 1.2);
      g.ui.callout(pick(['EXCUSE ME!', 'SHOVE!', 'OOPSIE!']), foe.center, 'bad');
      g.audio.bonk(1.1, 'body');
      return;
    }
    if (ch.human) {
      // Call the nearest AI buddy over for a launch.
      const buddy = g.teamOf(ch.team).filter(m => !m.human && m.state === 'normal' && !m.carrying)
        .sort((a, b) => flatDist(a.center, ch.center) - flatDist(b.center, ch.center))[0];
      if (buddy) {
        g.ai.brain(buddy).assist = ch;
        buddy.ai.assistTimer = 3;
        g.ui.callout('OVER HERE!', ch.center, 'good');
        g.ui.hint('Buddy incoming! They\'ll grab you and launch you at the ball.');
        g.audio.call();
      }
    }
  }

  pickUp(holder, carried, autoLaunch) {
    const g = this.game;
    if (holder.carrying || carried.carriedBy || carried.state === 'ragdoll') return;
    carried.move = null;
    carried.state = 'held';
    carried.carriedBy = holder;
    carried.ladder = false;
    holder.carrying = carried;
    holder.carryTime = 0;
    holder.autoLaunch = autoLaunch;
    carried.capsule.setCollisionGroups(HELD_GROUPS);
    carried.headCol.setCollisionGroups(HELD_GROUPS);
    carried.rb.setBodyType(RAPIER.RigidBodyType.KinematicPositionBased, true);
    carried.rig.impulse('launch', 0.6);
    holder.rig.impulse('land', 0.8);
    g.ui.callout('GOTCHA!', holder.center, 'good');
    g.audio.squeak(1.1);
    if (holder.human) g.ui.hint('Your pal launches at the ball by themselves — or right-click to throw now.');
    else if (carried.human) g.ui.hint('Hold tight! You get launched at the ball — right-click to go now.');
  }

  drop(holder) {
    const c = holder.carrying;
    if (!c) return;
    holder.carrying = null;
    c.carriedBy = null;
    c.ladder = false;
    c.rb.setBodyType(RAPIER.RigidBodyType.Dynamic, true);
    c.rb.setLinvel({ x: 0, y: 2, z: 0 }, true);
    c.state = 'normal';
    c.heldGrace = 0.3;
  }

  // Can we fling our passenger into this ball? (used by the AI and the auto-launch)
  canLaunchInto(holder, ball) { return !!this.launchSolution(holder, ball); }

  launchSolution(holder, ball) {
    const g = this.game, acc = g.ballAccel(), gy = -g.physics.world.gravity.y;
    const c = holder.carrying;
    if (!c || !ball) return null;
    const start = c.center;
    let best = null;
    for (let T = 0.4; T <= 1.2; T += 0.05) {
      const p = predict(ball.pos, ball.vel, acc, T, new THREE.Vector3());
      if (p.y < 1.8) break;
      if (Math.sign(p.x - g.netX()) !== holder.side) continue;
      // Aim the passenger's chest just behind the ball.
      const aimC = new THREE.Vector3(p.x + holder.side * 0.5, p.y - 0.6, p.z);
      const v = new THREE.Vector3((aimC.x - start.x) / T, (aimC.y - start.y) / T + 0.5 * gy * T, (aimC.z - start.z) / T);
      if (v.y > 20 || Math.hypot(v.x, v.z) > 13 || v.y < 3) continue;
      const cost = v.length() + T * 2;
      if (!best || cost < best.cost) best = { v, T, cost };
    }
    return best;
  }

  launchCarried(holder, mode = 'launch') {
    const g = this.game;
    const c = holder.carrying;
    if (!c) return;
    const ball = g.ai.threatBall(holder.team) || g.nearestBall(holder.center);
    const sol = mode === 'launch' && ball ? this.launchSolution(holder, ball) : null;
    holder.carrying = null;
    c.carriedBy = null;
    const wasLadder = c.ladder;
    c.ladder = false;
    let v;
    const f = holder.forward(new THREE.Vector3());
    if (mode === 'slingshot') {
      v = new THREE.Vector3(f.x * 13, 5.5, f.z * 13);
      g.ui.callout('SLINGSHOT!', holder.center, 'big');
    } else if (mode === 'leap') {
      v = new THREE.Vector3(f.x * 2.5, 14, f.z * 2.5);
      g.ui.callout('LADDER LEAP!', c.center, 'big');
    } else {
      v = sol ? sol.v : new THREE.Vector3(-holder.side * 3 + f.x * 2, 13.5, f.z * 2);
      g.ui.callout(wasLadder ? 'TOWER LAUNCH!' : 'PAL LAUNCH!', holder.center, 'big');
    }
    c.launch(v, holder);
    holder.rig.impulse('swing', 1.4);
    holder.rig.impulse('jump', 0.8);
    g.fx.puff(holder.feetPos(), 10, 1);
    g.audio.launch();
    g.juice.shake(0.15);
    g.match.addCombo(holder.team, 15);
    if (holder.human || c.human) g.stats.bump(holder.human ? holder : c, 'launches');
    if (c.human) g.ui.hint('FLYING! Press J near the ball — any body part works!');
  }

  update(dt, intents) {
    const g = this.game;
    for (const holder of g.characters) {
      const c = holder.carrying;
      if (!c) continue;
      holder.carryTime += dt;
      if (holder.state !== 'normal') { this.drop(holder); continue; }
      const intent = intents.get(holder);
      const cIntent = intents.get(c);
      // Holder controls.
      if (intent) {
        if (intent.hit) { this.launchCarried(holder, 'launch'); continue; }
      }
      // Passenger controls.
      if (cIntent && c.human) {
        if (cIntent.grab || cIntent.hit) { this.launchCarried(holder, 'launch'); continue; }
        if (cIntent.jump) { this.launchCarried(holder, 'leap'); continue; }
      }
      if (holder.autoLaunch || c.human) {
        const ball = g.ai.threatBall(holder.team);
        if (ball && this.canLaunchInto(holder, ball) && holder.carryTime > 0.25) { this.launchCarried(holder, 'launch'); continue; }
        // Nothing to launch at for a while: put them down again.
        if (holder.carryTime > 4) { this.drop(holder); continue; }
      }
      const h = c.ladder ? 2.15 : 1.95;
      c.rb.setNextKinematicTranslation({ x: holder.center.x, y: holder.center.y + h, z: holder.center.z });
      c.facing = c.facingTarget = holder.facing;
    }
    this.updateDashes();
    this.bodySlams();
  }

  // Diving or flying into someone sends them sprawling.
  bodySlams() {
    const g = this.game, list = g.characters;
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i], b = list[j];
        if (a.carriedBy || b.carriedBy || a.carrying === b || b.carrying === a) continue;
        if (a.launchedBy === b || b.launchedBy === a) continue; // don't flatten the friend who threw you
        if (a.powerDash || b.powerDash) continue;
        if (a.center.distanceTo(b.center) > 1.25) continue;
        const rel = Math.hypot(a.vel.x - b.vel.x, a.vel.z - b.vel.z);
        const aSlam = (a.state === 'dive' || a.state === 'launched' || a.slamming) && rel > 5 && b.state !== 'ragdoll';
        const bSlam = (b.state === 'dive' || b.state === 'launched' || b.slamming) && rel > 5 && a.state !== 'ragdoll';
        if (!aSlam && !bSlam) { this.runBump(a, b); continue; }
        const [slammer, target] = aSlam ? [a, b] : [b, a];
        const push = slammer.vel.clone().setY(0).multiplyScalar(0.7);
        push.y = 4;
        target.knock(push, 9, 0.8);
        g.fx.stars(target.center.clone().setY(target.center.y + 0.8), 0.9);
        g.ui.callout(target.team === slammer.team ? 'FRIENDLY FIRE!' : pick(['BOOP!', 'BODY SLAM!', 'TIMBER!']), target.center, 'bad');
        g.audio.bonk(1.2, 'body');
        g.juice.shake(0.2);
      }
    }
  }

  // Two plushies running into each other on the same side. A light knock makes both stumble; a hard one
  // (head-on at speed) bowls the lighter one over while the heavier one barges through with a wobble.
  runBump(a, b) {
    const g = this.game;
    if (a.side !== b.side || a.state !== 'normal' || b.state !== 'normal') return;
    if (a.move || b.move || a.bumpCool > 0 || b.bumpCool > 0 || a.serveHold || b.serveHold) return;
    const n = new THREE.Vector3(b.center.x - a.center.x, 0, b.center.z - a.center.z);
    const d = n.length();
    if (d > 1.2 || d < 1e-3) return;
    n.divideScalar(d);
    const closing = (a.vel.x - b.vel.x) * n.x + (a.vel.z - b.vel.z) * n.z;
    if (closing < 4) return;
    const ma = a.def.mass, mb = b.def.mass;
    const mid = a.center.clone().lerp(b.center, 0.5).setY(1.6);
    if (closing > 7.5) {
      // Wipeout: the lighter one goes flying, the heavier one staggers.
      const [heavy, light, dir] = ma >= mb ? [a, b, 1] : [b, a, -1];
      const ratio = clamp(heavy.def.mass / light.def.mass, 1, 2);
      light.knock(n.clone().multiplyScalar(dir * 3.5 * ratio).setY(3.5), 8, 0.7);
      heavy.bumped(n.clone().multiplyScalar(-dir * 1.5), 0.45);
      light.bumpCool = 1.2;
      g.fx.stars(mid, 1);
      g.ui.callout(light.team === heavy.team && ma !== mb ? pick(['BARGED!', 'OUTTA MY WAY!', 'STEAMROLLED!']) : pick(['BONK!', 'OOF!', 'CRASH!']), mid, 'bad');
      g.audio.bonk(0.9, 'body');
      g.juice.shake(0.15);
    } else {
      // Stumble: both bounce off, the lighter one further.
      const k = closing * 0.45;
      a.bumped(n.clone().multiplyScalar(-k * mb / (ma + mb) * 2), 0.35);
      b.bumped(n.clone().multiplyScalar(k * ma / (ma + mb) * 2), 0.35);
      g.fx.puff(mid.clone().setY(0.3), 5, 0.6);
      if (chance(0.5)) g.ui.callout(pick(['BOOP!', 'SCUSE ME!', 'OOPS!']), mid, 'soft');
    }
  }

  headBonk(a, b) {
    const g = this.game;
    const dir = new THREE.Vector3(b.center.x - a.center.x, 0, b.center.z - a.center.z).normalize();
    a.knock(dir.clone().multiplyScalar(-3.5).setY(3), 7, 0.9);
    b.knock(dir.clone().multiplyScalar(3.5).setY(3), 7, 0.9);
    const mid = a.center.clone().lerp(b.center, 0.5).setY(2);
    g.fx.stars(mid, 1.2);
    g.ui.callout('MINE! — NO, MINE!', mid, 'bad');
    g.audio.bonk(1.4, 'head');
  }

  groundPound(ch) {
    const g = this.game;
    const pos = ch.feetPos();
    g.fx.shockwave(pos, 3);
    g.fx.puff(pos, 22, 1.6);
    g.juice.shake(0.4);
    g.audio.thud(1.6);
    g.ui.callout('WHUMP!', ch.center, 'big');
    g.playground.blast(pos, 4, 9);
    for (const o of g.characters) {
      if (o === ch || o.carriedBy) continue;
      const d = flatDist(o.center, ch.center);
      if (d < 2.8 && o.state !== 'ragdoll') {
        const push = new THREE.Vector3(o.center.x - ch.center.x, 0, o.center.z - ch.center.z).normalize().multiplyScalar(5 * (1 - d / 3));
        push.y = 5;
        o.knock(push, 7, 0.7);
      }
    }
    for (const b of g.balls) {
      if (b.held) continue;
      if (flatDist(b.pos, ch.center) < 3.2 && b.pos.y < 3) {
        b.setVelocity(new THREE.Vector3(-ch.side * 2.5, 10, (b.pos.z - ch.center.z) * 0.5));
        if (g.match.state === 'rally' && !g.match.touch(ch, b, false)) return;
        g.ui.callout('POUND POP!', b.pos, 'good');
      }
    }
  }

  // E / RB: POWER DASH. Rocket straight to where you can meet the ball on your side and smash it over —
  // the hit fires by itself when you arrive. With a full Team Spirit meter it's a SUPERNOVA fireball.
  power(ch) {
    const g = this.game, m = g.match;
    if (!ch.human) return;
    const nope = text => {
      if (g.clock - (this.powerHintAt || -9) < 1.2) return;
      this.powerHintAt = g.clock;
      g.ui.hint(text);
    };
    if (m.state !== 'rally') return;
    if (g.clock < (ch.powerReadyAt || 0)) return nope('Power Dash is recharging…');
    if (!['normal', 'launched', 'held', 'getup'].includes(ch.state)) return;
    const ball = g.ai.threatBall(ch.team) || g.nearestBall(ch.center);
    if (!ball || ball.held) return;
    // Earliest point where the ball is on our side, in reach of a very fast dash.
    const netX = g.netX(), side = ch.side, p = new THREE.Vector3(), target = new THREE.Vector3();
    let plan = null;
    for (let T = 0.12; T <= 1.2 && !plan; T += 0.02) {
      g.predictBall(ball, T, p);
      if ((p.x - netX) * side < 0.9 || p.y < 0.55) continue;
      if (islandR(p.x, p.z) > ROAM_R - 0.02) continue;
      target.set(p.x + side * 0.4, Math.max(CHAR.centerHeight, p.y - 0.45), p.z);
      if (target.distanceTo(ch.center) / T <= 36) plan = { T, ballAt: p.clone(), target: target.clone() };
    }
    if (!plan) return nope((ball.pos.x - netX) * side < 0 ? 'Wait for the ball to come over!' : 'Too far — get a little closer!');

    if (ch.carriedBy) this.drop(ch.carriedBy);
    if (ch.carrying) this.drop(ch);
    const supernova = m.combo[ch.team] >= 100;
    if (supernova) {
      m.combo[ch.team] = 0;
      g.ui.setCombo(m.combo);
      ch.supernova = true;
      g.ui.banner(ch.team === 0 ? 'SUPERNOVA!' : 'TIDAL SLAM!', 'combo', '');
      g.juice.flash(0.3);
      g.audio.supernova();
    }
    ch.move = null;
    ch.charging = false;
    const gy = -g.physics.world.gravity.y, T = plan.T;
    const v = plan.target.clone().sub(ch.center).divideScalar(T);
    v.y += 0.5 * gy * T;
    ch.launch(v, null);
    ch.powerDash = { ball, until: g.clock + T + 0.35, hitAt: g.clock + T };
    ch.powerReadyAt = g.clock + MATCH.powerCooldown;
    g.stats.bump(ch, 'dashes');
    g.fx.puff(ch.feetPos(), 14, 1.3);
    g.audio.whoosh(1.8);
    g.audio.launch();
    g.juice.shake(0.12);
  }

  // While dashing: leave a streak, and the moment we reach the ball, smash it.
  updateDashes() {
    const g = this.game;
    for (const ch of g.characters) {
      const d = ch.powerDash;
      if (!d) continue;
      g.fx.sparkleTrail(ch.center.clone(), ch.supernova ? '#ff8a3a' : '#fff1c4');
      const ball = d.ball;
      const done = (hit = false) => {
        ch.powerDash = null;
        // No accidental second bump while still flying past it.
        if (hit) ball.cool.set(ch, g.clock + 1);
        const v = ch.rb.linvel();
        ch.rb.setLinvel({ x: v.x * 0.25, y: Math.min(v.y, 2) * 0.5, z: v.z * 0.25 }, true);
      };
      if (!ball.alive || ball.held || g.match.state !== 'rally' || g.clock > d.until) { done(); continue; }
      const dist = ball.pos.distanceTo(ch.center);
      if (dist > 1.9 && !(g.clock >= d.hitAt - 1 / 60 && dist < 4.5)) continue;
      if (ball.cool.has(ch)) { done(true); continue; }
      const part = ch.parts.handR || ch.parts.body;
      if (part) {
        const hit = { name: 'handR', part, isActive: true, d: ball.pos.distanceTo(part.pos), R: 9, at: ball.pos.clone() };
        const active = { parts: ['handR'], shot: 'attack', power: 1.35, label: 'POWER DASH!', timing: 1, quality: 0.95 };
        g.hitting.contact(ball, ch, hit, active);
      }
      done(true);
    }
  }

  // The AI team uses its meter on a set to their spiker.
  aiTeamMove(team) {
    const g = this.game;
    if (g.match.combo[team] < 100) return;
    const ball = g.ai.threatBall(team);
    if (!ball || ball.intent?.kind !== 'set' || !ball.intent.recipient || ball.intent.recipient.human) return;
    const spiker = ball.intent.recipient;
    const buddy = g.teamOf(team).find(m => m !== spiker && m.state === 'normal' && !m.human);
    if (!buddy || spiker.state !== 'normal') return;
    if (ball.intent.eta - g.clock > 0.9) return;
    g.match.combo[team] = 0;
    g.ui.setCombo(g.match.combo);
    spiker.supernova = true;
    const v = new THREE.Vector3((ball.intent.target.x - spiker.center.x) / 0.8, 13, (ball.intent.target.z - spiker.center.z) / 0.8);
    spiker.launch(v, buddy);
    g.ui.banner('TIDAL SLAM!', 'lose', 'Brace yourselves…');
    g.juice.slowmo(0.45, 0.6);
    g.audio.supernova();
  }

  supernovaImpact(ball) {
    const g = this.game;
    const pos = ball.pos.clone().setY(0.1);
    g.fx.shockwave(pos, 6);
    g.fx.puff(pos, 40, 2.4);
    g.fx.stars(pos.clone().setY(1), 2);
    g.juice.shake(0.9);
    g.juice.flash(0.6);
    g.audio.boom();
    g.playground.blast(pos, 9, 14);
    for (const o of g.characters) {
      const d = flatDist(o.center, pos);
      if (d < 5 && !o.carriedBy) {
        const push = new THREE.Vector3(o.center.x - pos.x, 0, o.center.z - pos.z).normalize().multiplyScalar(9 * (1 - d / 6));
        push.y = 7;
        o.knock(push, 10, 1.2);
      }
    }
    ball.fire = 0;
  }
}
