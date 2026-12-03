// Ball ↔ body contact. The ball tests every visible body part (head, belly, butt, hands, feet).
// A touch during a move's active window becomes an intentional, assisted shot; anything else is a physical bonk.
import * as THREE from 'three';
import { COURT, BALL } from '../core/config.js';
import { clamp, lerp, rand, chance, pick } from '../core/math.js';
import { solveShot, attackTarget, setterSpot, spikerSpot } from './shots.js';

const _n = new THREE.Vector3();
const _rel = new THREE.Vector3();
const _seg = new THREE.Vector3();
const _cp = new THREE.Vector3();

function closestOnSegment(a, b, p, out) {
  _seg.subVectors(b, a);
  const l2 = _seg.lengthSq();
  const t = l2 > 1e-8 ? clamp(_cp.subVectors(p, a).dot(_seg) / l2, 0, 1) : 0;
  return out.copy(a).addScaledVector(_seg, t);
}

const PART_LABEL = { head: 'HEADER!', body: 'BELLY BOUNCE!', butt: 'BUTT BUMP!', handL: 'BUMP!', handR: 'BUMP!', footL: 'KICK!', footR: 'KICK!' };

export class Hitting {
  constructor(game) {
    this.game = game;
    this.lastActive = null; // for double bumps
  }

  resolve(ball) {
    const g = this.game;
    if (ball.held || !ball.alive) return;
    const ballCenter = new THREE.Vector3();
    for (const ch of g.characters) {
      if (!ch.partsReady || ball.cool.has(ch)) continue;
      if (Math.abs(ch.center.x - ball.pos.x) > 4 || Math.abs(ch.center.z - ball.pos.z) > 4) continue;
      const active = ch.activeParts();
      let best = null;
      for (const name in ch.parts) {
        const part = ch.parts[name];
        const isActive = !!active && active.parts.includes(name);
        const reach = isActive ? (0.2 + (ch.human ? 0.14 : 0.08)) * ch.stats.reach + (active.shot === 'serve' ? 0.9 : 0) + (active.reach || 0) : 0;
        const R = ball.radius + part.r + reach;
        closestOnSegment(ball.prevPos, ball.pos, part.pos, ballCenter);
        const d = ballCenter.distanceTo(part.pos);
        if (d >= R) continue;
        const score = (isActive ? 10 : 0) + (R - d);
        if (!best || score > best.score) best = { name, part, isActive, d, R, score, at: ballCenter.clone() };
      }
      if (best) this.contact(ball, ch, best, active);
      if (!ball.alive || ball.held) return;
    }
  }

  contact(ball, ch, hit, active) {
    const g = this.game, match = g.match;
    const part = hit.part;
    _n.subVectors(hit.at, part.pos);
    if (_n.lengthSq() < 1e-6) _n.set(0, 1, 0);
    _n.normalize();

    // Physical response first: plush bodies are bouncy.
    const partVel = part.vel.clone().clampLength(0, 16);
    _rel.subVectors(ball.vel, partVel);
    const vn = _rel.dot(_n);
    const vPhys = ball.vel.clone();
    if (vn < 0) vPhys.addScaledVector(_n, -(1 + BALL.passiveBounce) * vn);
    vPhys.addScaledVector(partVel, 0.35);
    const contactPos = part.pos.clone().addScaledVector(_n, Math.max(hit.d, part.r + ball.radius * 0.9));

    const intentional = hit.isActive && active;
    if (intentional && (ch.move?.touched.has(ball) || ch.special?.touched.has(ball))) return;
    // While serving, only the actual serve swing counts (the toss leaves from the hand).
    if (match.state === 'serve' && (!intentional || active.shot !== 'serve')) return;
    const relSpeed = _rel.length();
    if (!intentional && relSpeed < 1.2) return; // grazing, ignore

    const incoming = ball.vel.length();
    const fromOpponent = ball.lastTeam !== -1 && ball.lastTeam !== ch.team;
    // A team-move fireball can't be received: it blasts straight through.
    if (fromOpponent && ball.fire > 0) {
      const push = ball.vel.clone().setY(0).normalize().multiplyScalar(10);
      push.y = 6;
      ch.knock(push, 11, 1.3);
      g.fx.stars(contactPos, 1.6);
      g.ui.callout(pick(['BLASTED!', 'KABOOM!', 'NOPE!']), contactPos, 'bad');
      g.audio.bonk(2, 'body');
      g.juice.shake(0.5);
      ball.cool.set(ch, g.clock + 1);
      return;
    }

    ball.cool.set(ch, g.clock + (intentional ? 0.32 : 0.22));
    ball.rb.setTranslation(contactPos, true);
    ball.pos.copy(contactPos);
    // A blazing spike to the face is a knockdown, whatever you were doing.
    if (!intentional && fromOpponent && (incoming > 17 || ball.fire > 0) && ch.state !== 'ragdoll' && ch.state !== 'held') {
      const push = ball.vel.clone().setY(0).normalize().multiplyScalar(ball.fire > 0 ? 9 : 5.5);
      push.y = 4;
      ch.knock(push, 9, 1.1);
      g.fx.stars(contactPos, 1.4);
      g.ui.callout(pick(['BONK!', 'OOF!', 'RIGHT IN THE FACE!', 'SPLAT!']), contactPos, 'bad');
      g.audio.bonk(1.6);
      g.juice.shake(0.45); g.juice.hitstop(0.06);
      if (!match.touch(ch, ball, false)) return;
      // Usually a face-save pops up for your team; sometimes it goes wherever it wants.
      const v = chance(0.7) ? this.ownPop(ch, ball, 7.5) : vPhys.multiplyScalar(0.5).setY(Math.max(vPhys.y * 0.5, 5));
      if (v.y > 6) g.ui.callout('SAVED IT WITH MY FACE!', contactPos.clone().setY(contactPos.y + 0.6), 'good');
      ball.setVelocity(v);
      ball.impact(_n, incoming);
      return;
    }

    if (!match.touch(ch, ball, intentional && active.shot === 'block')) return;

    if (!intentional) {
      // Passive bonk: physics, nudged so rallies stay alive (but chaotic). Fast incoming balls mostly become accidental digs.
      const label = ch.state === 'ragdoll' ? 'FLOP SAVE!' : PART_LABEL[hit.name];
      const blend = fromOpponent && incoming > 9 ? 0.8 : 0.55;
      const v = vPhys.lerp(this.ownPop(ch, ball, 6.8), blend);
      ball.setVelocity(v);
      ball.impact(_n, relSpeed);
      ch.rig.impulse(hit.name === 'head' ? 'bonk' : 'hit', 0.8);
      g.fx.hitBurst(contactPos, 0.6, false);
      g.ui.callout(label, contactPos, 'soft');
      g.audio.bonk(0.8, hit.name);
      g.juice.shake(0.12);
      if (ch.human) g.stats.bump(ch, 'hits');
      this.lastActive = null;
      return;
    }

    // Intentional hit.
    ch.move?.touched.add(ball);
    ch.special?.touched.add(ball);
    const plan = this.plan(ch, ball, active, hit.name);
    // Power Dash shots fly exactly as planned (the dasher's own 25 m/s would bend them otherwise).
    const v = ch.powerDash ? plan.v.clone() : vPhys.lerp(plan.v, 0.94);

    // Double bump: two teammates connecting on the same ball at once.
    const now = g.clock;
    if (this.lastActive && this.lastActive.ch !== ch && this.lastActive.ch.team === ch.team && now - this.lastActive.time < 0.28 && this.lastActive.ball === ball) {
      v.set(v.x * 0.5, Math.max(v.y, 0) + 7, v.z * 0.5);
      plan.label = 'DOUBLE BUMP!!';
      plan.big = true;
      match.addCombo(ch.team, 30);
      g.stats.bump(ch, 'assists');
    }
    this.lastActive = { ch, time: now, ball };

    ball.setVelocity(v);
    ball.impact(_n, Math.max(relSpeed, plan.power * 10));
    ch.rig.impulse(hit.name === 'head' ? 'bonk' : 'hit', plan.perfect ? 1.2 : 0.8);

    // Juice scales with how good it was.
    const big = plan.big || plan.perfect || plan.kind === 'attack' && plan.power > 1.25;
    g.fx.hitBurst(contactPos, plan.power, big);
    if (plan.perfect) g.fx.stars(contactPos, 1);
    g.ui.callout(plan.label, contactPos, plan.perfect ? 'perfect' : big ? 'big' : 'good');
    g.audio.bonk(plan.power * (plan.perfect ? 1.3 : 1), hit.name);
    if (plan.kind === 'attack') g.audio.whoosh(plan.power);
    g.juice.shake(plan.kind === 'attack' ? 0.22 * plan.power : 0.1);
    if (plan.kind === 'attack') { ball.spiked(plan.power); g.juice.punch(0.3 * plan.power); }
    if (big) g.juice.hitstop(plan.supernova ? 0.14 : 0.07);
    if (plan.supernova) { g.juice.slowmo(0.55, 0.3); g.juice.flash(0.55); g.audio.boom(); g.fireworks(4, 0.25); g.venue.cheer(-1, 2); g.clash.offer(ball, ch.team); }
    else if (big) g.venue.ooh(0.45);
    else if (plan.slowmo) g.juice.slowmo(0.35, 0.45);
    if (ch.human) g.stats.bump(ch, 'hits');
    if (plan.perfect && ch.human) g.stats.bump(ch, 'perfects');
    match.addCombo(ch.team, plan.combo);
  }

  // A soft pop back up into the middle of the toucher's own court.
  ownPop(ch, ball, vy) {
    const T = 1.3;
    const tx = ch.side * 4, tz = ball.pos.z * 0.4;
    return new THREE.Vector3(clamp((tx - ball.pos.x) / T, -4, 4), vy, clamp((tz - ball.pos.z) / T, -3, 3));
  }

  // Decide where an intentional hit sends the ball.
  plan(ch, ball, active, partName) {
    const g = this.game, match = g.match;
    const team = ch.team;
    const from = ball.pos.clone();
    const accel = g.ballAccel();
    const gy = -accel.y;
    const touchesBefore = match.touches[team] - 1; // touch() already counted this one
    // Serves are judged on where the ball was when you swung (sweet spot just above your head).
    const timing = active.shot === 'serve' ? clamp(1 - Math.abs(from.y - (ch.center.y + 1.9)) / 1.1, 0, 1) : (active.timing ?? 0.7);
    const skill = ch.human ? 1 : g.ai.skill;
    const perfect = (ch.human && timing > 0.62) || (!ch.human && chance(0.18 * skill));
    let quality = ch.human ? 0.55 + 0.45 * timing : 0.55 + 0.4 * skill * rand(0.75, 1);
    if (perfect) quality = 1;
    if (active.quality) quality = Math.max(quality, active.quality);
    let kind = active.shot;
    // Superman headers near the net (or late in the possession) go over; otherwise they dig.
    if (kind === 'attack-soft') kind = touchesBefore >= 1 || Math.abs(from.x - g.netX()) < 3.5 ? 'lob' : 'dig';
    let power = active.power * (0.85 + 0.3 * quality) * (kind === 'attack' ? ch.stats.smash : 1);
    // Wound-up power spikes and frog-leap height add punch.
    if (kind === 'attack' && !ch.grounded) power *= ch.chargePower * (ch.leapBoost ? 1.2 : 1);
    const powered = ch.chargePower > 1.25;
    ch.chargePower = 1;
    let label = active.label || PART_LABEL[partName];
    const aim = ch.move?.aim;
    const result = { kind, power, perfect, combo: 6, label, slowmo: false };

    // A hit with your feet that isn't a scripted kick is still a kick; same for the rest.
    if (active.name === 'swing') label = PART_LABEL[partName];
    if (ch.state === 'launched' && !ch.move && !ch.powerDash) label = partName === 'head' ? 'FLYING HEADER!' : partName === 'butt' ? 'AERIAL BUTT BUMP!' : 'HUMAN CANNONBALL!';

    // Volleyball flow: 1st touch passes to the setter, 2nd touch sets the spiker, 3rd goes over.
    if (kind === 'pass' || kind === 'set' || kind === 'dig') kind = touchesBefore === 1 ? 'set' : touchesBefore === 0 ? (kind === 'set' ? 'pass' : kind) : kind;
    // Late touches or a player steering at the net turn passes into shots over.
    if ((kind === 'pass' || kind === 'set' || kind === 'dig') && (touchesBefore >= 2 || aim?.attack)) kind = 'lob';
    // Passing from the far side of the net (e.g. a block that stayed up) just goes over.
    if (Math.sign(from.x) !== ch.side && kind !== 'attack' && kind !== 'block') kind = 'lob';

    if (kind === 'block') {
      const s = -ch.side;
      const v = new THREE.Vector3(s * rand(4, 7), -rand(1, 4), rand(-2.5, 2.5));
      if (from.y < COURT.netTop + 0.3) v.y = 2.5;
      Object.assign(result, { v, label: perfect ? 'MONSTER BLOCK!' : 'BLOCK!', combo: 12, big: true });
      return result;
    }

    if (kind === 'pass' || kind === 'set' || kind === 'dig') {
      const mates = g.teamOf(team).filter(m => m !== ch && m.state !== 'held');
      let recipient = null, to;
      if (kind === 'set') {
        // Setters feed the human whenever they can — that's the fun part.
        const humans = mates.filter(m => m.human);
        recipient = humans[0] || mates.sort((a, b) => Math.abs(a.center.x) - Math.abs(b.center.x))[0] || ch;
        to = spikerSpot(team, recipient.center.z);
      } else {
        recipient = mates.filter(m => !m.human).sort((a, b) => a.center.distanceTo(setterSpot(team, 0)) - b.center.distanceTo(setterSpot(team, 0)))[0] || mates[0] || ch;
        to = setterSpot(team, recipient.center.z);
      }
      const err = (1 - quality) * 2.6;
      to.x += rand(-err, err) * 0.6; to.z += rand(-err, err);
      to.x = ch.side < 0 ? clamp(to.x, -COURT.halfLength + 1, -0.9) : clamp(to.x, 0.9, COURT.halfLength - 1);
      const apex = Math.max(from.y + 1.2, active.apex || (kind === 'set' ? 6.2 : kind === 'dig' ? 5.6 : 5.2) + rand(-0.3, 0.3));
      const vy = Math.sqrt(2 * gy * (apex - from.y));
      const T = (vy + Math.sqrt(Math.max(0, vy * vy - 2 * gy * (to.y - from.y)))) / gy;
      const v = new THREE.Vector3((to.x - from.x) / T - 0.5 * accel.x * T, vy, (to.z - from.z) / T - 0.5 * accel.z * T);
      match.setIntended(ball, recipient, to, T, kind);
      result.kind = kind;
      result.v = v;
      result.combo = kind === 'set' ? 12 : 8;
      if (perfect) result.label = 'PERFECT ' + (kind === 'set' ? 'SET!' : label.replace('!', '') + '!');
      return result;
    }

    // Attacks: serves, spikes, kicks over, lobs.
    const opponents = g.teamOf(1 - team);
    const err = (1 - quality) * (kind === 'lob' ? 1.6 : 2.4);
    let target = attackTarget(team, opponents, aim, power, err);
    let T;
    if (ch.supernova) {
      ball.fire = 3;
      T = 0.42;
      result.supernova = true;
      result.label = team === 0 ? 'SUPERNOVA SPIKE!!' : 'TIDAL SLAM!!';
      result.combo = 0;
      ch.supernova = false;
      power = 2;
    } else if (kind === 'serve') {
      T = lerp(1.45, 1.0, quality) / Math.sqrt(ch.stats.smash);
      result.label = perfect ? 'ACE SERVE!' : 'SERVE!';
      if (!ch.grounded) { T *= 0.85; result.label = perfect ? 'JUMP SERVE ACE!' : 'JUMP SERVE!'; }
    } else if (kind === 'lob') {
      T = rand(1.1, 1.45);
      result.label = label === 'BUMP!' ? 'OVER!' : label;
    } else {
      const high = from.y > (ch.powerDash ? 1.5 : 3.0);
      const dist = Math.abs(target.x - from.x);
      T = high ? clamp(0.42 + dist * 0.025, 0.42, 0.7) / Math.sqrt(power) : clamp(0.8 + dist * 0.04, 0.8, 1.3) / Math.sqrt(power);
      if (perfect) result.label = 'PERFECT ' + label;
      if (active.name === 'bicycle' || ch.state === 'launched') { result.slowmo = true; result.combo = 15; }
      if (powered) { result.label = perfect ? 'PERFECT POWER SPIKE!' : 'POWER SPIKE!'; result.big = true; result.combo = 14; ball.hot = 2.5; }
      if (ch.leapBoost && !ch.grounded) result.label = 'FROG SPLASH SPIKE!';
      // A great airborne spike earns a celebratory front flip on the way down.
      if ((perfect || powered) && !ch.grounded && !ch.spinFx) ch.spinFx = { axis: 'x', total: Math.PI * 2, t: 0, dur: 0.55 };
    }
    if (active.hot) { ball.hot = 2.5; result.big = true; result.slowmo = true; }
    // AI attacks give the player a fair chance to react (more so on easier settings).
    if (!ch.human && !result.supernova) T *= 1.42 - 0.42 * g.ai.skill;
    // Aim off the edge? Bad quality might send it out — that's the risk of a sloppy hit.
    const solved = solveShot(from, target, T, accel, g.netX(), ball.radius);
    result.kind = kind === 'lob' ? 'lob' : 'attack';
    result.v = solved.v;
    result.power = power;
    match.setIntended(ball, null, target, solved.T, 'attack');
    if (!result.combo || result.combo < 8) result.combo = perfect ? 14 : 8;
    return result;
  }
}
