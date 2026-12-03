// AI teammates and opponents: predict the ball, agree who takes it, play bump → set → spike,
// block at the net, dive for lost causes, launch each other — and occasionally embarrass themselves.
import * as THREE from 'three';
import { COURT, CHAR, MATCH } from '../core/config.js';
import { clampToIsland, ROAM_R } from '../world/shore.js';
import { clamp, rand, chance, pick, flatDist } from '../core/math.js';
import { predict, timeToHeight, spikerSpot, setterSpot } from './shots.js';

const _p = new THREE.Vector3();

function emptyIntent() {
  return { mx: 0, mz: 0, jump: false, jumpHeld: false, hit: false, hitHeld: false, dive: false, grab: false, taunt: false, special: false, aimX: 0, aimZ: 0, attack: false };
}

export class AI {
  constructor(game) {
    this.game = game;
    this.skill = 0.75;
    this.responders = new Map(); // team -> character chasing the ball
    this.lastTouchCount = -1;
  }

  setDifficulty(d) { this.skill = { easy: 0.55, normal: 0.75, hard: 0.92 }[d] ?? 0.75; }

  brain(ch) {
    if (!ch.ai) ch.ai = { react: 0, seenHits: -1, jitter: new THREE.Vector3(), late: 0, jumpPlanned: false, tripCooldown: 4, taunted: false, mine: false, assist: null, assistTimer: 0, launchPlan: null };
    return ch.ai;
  }

  // Team-level decision: who goes for each incoming ball.
  coordinate() {
    const g = this.game, m = g.match;
    this.responders.clear();
    if (m.state !== 'rally') return;
    for (const team of [0, 1]) {
      const mates = g.teamOf(team).filter(c => c.state !== 'held' && c.state !== 'ragdoll');
      if (!mates.length) continue;
      const ball = this.threatBall(team);
      if (!ball) continue;
      // A planned pass/set names its recipient.
      if (ball.intent?.recipient && ball.intent.recipient.team === team && ball.intent.recipient.state !== 'ragdoll') {
        this.responders.set(team, { ch: ball.intent.recipient, ball });
        continue;
      }
      const contact = this.contactPoint(ball, 1.25);
      if (!contact || Math.sign(contact.pos.x - g.netX()) !== (team === 0 ? -1 : 1)) continue;
      let best = null, bestScore = Infinity;
      for (const c of mates) {
        const d = flatDist(c.center, contact.pos);
        let score = d / (CHAR.runSpeed * c.stats.speed) - contact.t;
        if (c.human) score -= 0.35; // the player gets first dibs when it's close
        if (m.lastToucher === c && m.touches[team] > 0) score += 2; // let someone else take the next touch
        if (score < bestScore) { bestScore = score; best = c; }
      }
      // If the human is "best", AI teammates only step in when the player clearly can't make it.
      if (best?.human) {
        const others = mates.filter(c => !c.human);
        const helper = others.sort((a, b) => flatDist(a.center, contact.pos) - flatDist(b.center, contact.pos))[0];
        const humanEta = flatDist(best.center, contact.pos) / (CHAR.runSpeed * best.stats.speed);
        if (helper && humanEta > contact.t + 0.45 && flatDist(helper.center, contact.pos) / (CHAR.runSpeed * helper.stats.speed) < contact.t + 0.2) best = helper;
      }
      if (best) this.responders.set(team, { ch: best, ball, contact });
    }
  }

  // The ball most relevant to a team: the one heading to (or on) their side soonest.
  threatBall(team) {
    const g = this.game, s = team === 0 ? -1 : 1;
    let best = null, bestT = Infinity;
    for (const b of g.balls) {
      if (b.held || !b.alive) continue;
      const onSide = (b.pos.x - g.netX()) * s > 0;
      const coming = b.vel.x * s > 0;
      if (!onSide && !coming && !(b.intent?.recipient?.team === team)) continue;
      const t = timeToHeight(b.pos, b.vel, g.ballAccel().y, 1.2) ?? 0;
      if (t < bestT) { bestT = t; best = b; }
    }
    return best;
  }

  // Where (and when) the ball will pass a given height on its way down.
  contactPoint(ball, h) {
    const g = this.game, acc = g.ballAccel();
    const t = timeToHeight(ball.pos, ball.vel, acc.y, h);
    if (t === null) return null;
    return { t, pos: predict(ball.pos, ball.vel, acc, t, new THREE.Vector3()) };
  }

  think(ch, dt) {
    const g = this.game, m = g.match, ai = this.brain(ch), intent = emptyIntent();
    const home = m.formationFor(ch);
    const toward = (p, speed = 1) => {
      const dx = p.x - ch.center.x, dz = p.z - ch.center.z, d = Math.hypot(dx, dz);
      if (d < 0.12) return d;
      const k = Math.min(1, d / 0.9) * speed;
      intent.mx = (dx / d) * k; intent.mz = (dz / d) * k;
      return d;
    };
    const faceNet = () => { intent.lookX = -ch.side; intent.lookZ = 0; };

    if (ch.state === 'held') {
      // Carried AI on a human's shoulders just keeps its arms up; launch is up to the human.
      return intent;
    }
    if (ch.state === 'launched') { this.airborneStrike(ch, intent); return intent; }
    if (!ch.controllable) return intent;

    // Buddy duty: the player asked for a launch (or a team move).
    if (ai.assist) {
      ai.assistTimer -= dt;
      const target = ai.assist;
      if (ai.assistTimer <= 0 || target.state !== 'normal') ai.assist = null;
      else {
        const d = toward(target.center, 1.15);
        if (d < 1.35) { g.coop.pickUp(ch, target, true); ai.assist = null; }
        return intent;
      }
    }
    if (ch.carrying) { this.carrierThink(ch, intent); return intent; }

    if (m.state === 'serve') {
      if (m.server === ch) this.serveThink(ch, intent, dt);
      else { toward(home, 0.6); faceNet(); }
      return intent;
    }
    if (m.state === 'point' || m.state === 'over') {
      if (ch.mood === 'celebrate' && chance(0.01)) intent.taunt = true;
      return intent;
    }

    // Rally.
    const job = this.responders.get(ch.team);
    const ball = job?.ball;
    // React late to new touches (more for low skill).
    if (m.rallyHits !== ai.seenHits) {
      ai.seenHits = m.rallyHits;
      ai.react = rand(0.06, 0.32) * (1.25 - this.skill);
      ai.jitter.set(rand(-1, 1), 0, rand(-1, 1)).multiplyScalar((1 - this.skill) * 1.1);
      ai.late = chance(0.07 * (1.15 - this.skill)) ? rand(0.12, 0.3) : 0;
      ai.jumpPlanned = false;
      ai.mine = false;
    }
    if (ai.react > 0) { ai.react -= dt; return intent; }

    // Occasional faceplant when sprinting.
    ai.tripCooldown -= dt;
    const speed = Math.hypot(ch.vel.x, ch.vel.z);
    if (speed > 5.5 && ai.tripCooldown <= 0 && chance(0.004 * (1.2 - this.skill))) {
      ai.tripCooldown = 8;
      const f = ch.forward(new THREE.Vector3()).multiplyScalar(4);
      ch.knock(new THREE.Vector3(f.x, 2.5, f.z), 8, 0.55);
      g.ui.callout(pick(['OOPS!', 'TRIPPED!', 'SAND IN MY SHOES!']), ch.center, 'bad');
      return intent;
    }

    if (job && job.ch === ch) {
      this.chase(ch, ball, intent, ai, dt);
      return intent;
    }

    // Sometimes two AI teammates both decide it's theirs. Heads will meet.
    if (job && !job.ch.human && job.ch.team === ch.team && !ai.mine && chance(0.0025 * (1.2 - this.skill)) && m.touches[ch.team] === 0) ai.mine = true;
    if (ai.mine && job && job.ch !== ch) {
      toward(job.contact?.pos || job.ball.pos, 1);
      if (flatDist(ch.center, job.ch.center) < 1.1) {
        g.coop.headBonk(ch, job.ch);
        ai.mine = false;
      }
      return intent;
    }

    this.support(ch, intent, job, home, toward, faceNet);
    return intent;
  }

  serveThink(ch, intent, dt) {
    const g = this.game, m = g.match, ball = g.balls[0];
    intent.lookX = -ch.side; intent.lookZ = 0;
    if (!m.tossed) {
      if (m.serveTimer > (m.practice ? 1.0 : 1.3)) { intent.hit = true; ch.ai.jumpServe = chance(0.3 * this.skill); }
      return;
    }
    if (!ball) return;
    // Jump serve: leap at the top of the toss.
    if (ch.ai.jumpServe && ball.vel.y < 1.5 && ball.vel.y > -1 && ch.grounded) intent.jump = intent.jumpHeld = true;
    if (!ch.grounded) intent.jumpHeld = true;
    const sweet = ch.center.y + 1.9;
    if (ball.vel.y < 0 && ball.pos.y < sweet + 0.5 && !ch.move) intent.hit = true;
  }

  chase(ch, ball, intent, ai, dt) {
    const g = this.game, m = g.match, acc = g.ballAccel();
    const intentKind = ball.intent?.recipient === ch ? ball.intent.kind : null;
    const touches = m.touches[ch.team];
    const spiking = intentKind === 'set' || (touches >= 2 && ball.pos.y > 4 && Math.abs(ball.pos.x - g.netX()) < 3.5);

    // Pick the contact height: high for spikes, mid for passes.
    const h = spiking ? 3.4 : 1.3;
    let cp = this.contactPoint(ball, h) || this.contactPoint(ball, 1.0);
    if (!cp) { intent.mx = 0; intent.mz = 0; return; }
    const target = cp.pos.clone().add(ai.jitter);
    // Stand slightly behind the ball (toward our baseline) so it arrives in front of us.
    const back = spiking ? 0.75 : 0.55;
    target.x += ch.side * back;
    // Open roam: chase it anywhere on the island, right into the surf (but not out to sea).
    target.x = ch.side < 0 ? Math.min(target.x, g.netX() - 0.65) : Math.max(target.x, g.netX() + 0.65);
    clampToIsland(target, ROAM_R - 0.03);
    const dx = target.x - ch.center.x, dz = target.z - ch.center.z, d = Math.hypot(dx, dz);
    const runSpeed = CHAR.runSpeed * ch.stats.speed;
    const eta = d / runSpeed;
    const id = ch.def.id, ready = MATCH.specials && ch.specialCooldown <= 0 && !ch.special;
    // Is it a lost cause on foot? Dash, toboggan — or dive!
    if (!spiking && d > 1.4 && d < 5.5 && cp.t < 0.55 && eta > cp.t + 0.1 && ch.grounded) {
      ch.facingTarget = Math.atan2(dx, dz); ch.facing = ch.facingTarget;
      intent.mx = dx / d; intent.mz = dz / d;
      if (ready && (id === 'miso' || id === 'nori') && chance(0.6)) intent.special = true;
      else if (d < 4.2 && cp.t < 0.42) intent.dive = true;
      return;
    }
    if (d > 0.1) { const k = Math.min(1, d / 0.7); intent.mx = (dx / d) * k; intent.mz = (dz / d) * k; }
    intent.lookX = ball.pos.x - ch.center.x; intent.lookZ = ball.pos.z - ch.center.z;

    // Ball out? Smart players leave it (skilled ones more often).
    const land = this.contactPoint(ball, ball.radius);
    if (land && touches === 0 && ball.lastTeam !== ch.team && !this.insideCourt(land.pos, 0.4) && chance(this.skill * 0.9) && ball.pos.y > 2) {
      intent.mx = intent.mz = 0; intent.lookX = -ch.side; intent.lookZ = 0; return;
    }

    // Spikers time a jump so the hand meets the ball near the top of the jump.
    if (spiking) {
      const reachTime = timeToHeight(ball.pos, ball.vel, acc.y, 3.6);
      // Frog leaps go up early and high.
      if (id === 'skip' && ready && ch.grounded && reachTime !== null && reachTime < 0.72 && reachTime > 0.5 && d < 1.8 && chance(0.5 * this.skill)) { intent.special = true; return; }
      if (reachTime !== null && ch.grounded && reachTime < 0.5 + rand(-0.04, 0.04) && reachTime > 0.25 && d < 1.6) { intent.jump = intent.jumpHeld = true; ai.jumpPlanned = true; }
      if (!ch.grounded) {
        intent.jumpHeld = true;
        // Torpedoes and bubbles happen in the air, right before the ball arrives.
        const near = ball.pos.distanceTo(ch.center) < 3.2;
        if (near && ready && (id === 'reef' || id === 'sprig') && chance(0.08 * this.skill)) { intent.special = true; return; }
        this.airborneStrike(ch, intent);
      }
      return;
    }
    // Ground hit timing.
    const p = g.predictBall(ball, 0.14, _p);
    const local = ch.toLocal(p);
    const inReach = Math.hypot(local.x, local.z) < 1.25 * ch.stats.reach && local.y < 2.9 && local.y > -0.3;
    if (inReach && !ch.move && !ch.special) {
      if (ai.late > 0) { ai.late -= dt; return; }
      // Tornado tails and belly trampolines are just more fun than a bump.
      if (ready && (id === 'pip' || id === 'mochi') && local.y > 0.4 && local.y < 2.2 && chance(0.25)) { intent.special = true; return; }
      intent.hit = true;
      intent.attack = m.touches[ch.team] >= 2;
    }
  }

  airborneStrike(ch, intent) {
    const g = this.game;
    const ball = g.nearestBall(ch.center);
    if (!ball || ch.move) return;
    const p = g.predictBall(ball, 0.1, _p);
    if (p.distanceTo(ch.center) < 2.1 * ch.stats.reach) {
      if (chance(0.05 * (1.1 - this.skill))) return; // whiff
      intent.hit = true;
    }
  }

  carrierThink(ch, intent) {
    const g = this.game;
    const carried = ch.carrying;
    const ball = this.threatBall(ch.team);
    if (!carried.human) {
      // AI pair launch: wait for the right moment, then fling.
      if (ball && ball.pos.y > 3 && g.coop.canLaunchInto(ch, ball)) intent.grab = true;
      else if (!ball || ch.carryTime > 2.5) intent.grab = true;
    } else if (ch.carryTime > 4) {
      intent.grab = true;
    }
  }

  support(ch, intent, job, home, toward, faceNet) {
    const g = this.game, m = g.match;
    const s = ch.side;
    const mates = g.teamOf(ch.team);
    const ballOurs = job && job.ch.team === ch.team;
    let spot = home.clone();
    if (ballOurs) {
      const touches = m.touches[ch.team];
      // After the first touch someone should be near the net to set; after the set, the spiker gets ready.
      if (touches === 0) spot = setterSpot(ch.team, job.contact ? job.contact.pos.z * 0.4 : 0).setY(0);
      else if (touches === 1) spot = spikerSpot(ch.team, ch.center.z).setY(0).add(new THREE.Vector3(s * 1.4, 0, 0));
      // Launch combo: an AI pair turns a set into a flying spike.
      const spiker = job.ch;
      if (touches === 1 && !spiker.human && ball_isSetFor(job.ball, spiker) && chance(0.012 + 0.02 * this.skill) && flatDist(ch.center, spiker.center) < 4 && !ch.ai.launchPlan) {
        ch.ai.launchPlan = spiker;
      }
      if (ch.ai.launchPlan) {
        const sp = ch.ai.launchPlan;
        if (sp.state !== 'normal' || m.touches[ch.team] !== 1) ch.ai.launchPlan = null;
        else {
          const d = toward(sp.center, 1.15);
          if (d < 1.2) { g.coop.pickUp(ch, sp, false); ch.ai.launchPlan = null; }
          return;
        }
      }
    } else if (job && job.ball && Math.sign(job.ball.pos.x - g.netX()) !== s) {
      // Ball on their side. Front player shadows their spiker at the net for a block.
      const front = mates.filter(c => !c.human).sort((a, b) => Math.abs(a.center.x) - Math.abs(b.center.x))[0];
      const set = job.ball.intent?.kind === 'set';
      if (front === ch && set && this.skill > 0.5) {
        const tgt = job.ball.intent.target;
        spot.set(s * 0.95, 0, tgt.z);
        const t = job.ball.intent.eta - g.clock;
        if (Math.abs(ch.center.x) < 1.5 && t < 0.62 && t > 0.35 && ch.grounded && chance(this.skill)) intent.jump = intent.jumpHeld = true;
        if (!ch.grounded) { intent.jumpHeld = true; if (job.ball.pos.distanceTo(ch.center) < 2.4) intent.hit = true; }
      } else {
        // Defensive shift toward the ball's side.
        spot.z = clamp(home.z + job.ball.pos.z * 0.3, -COURT.halfWidth + 0.5, COURT.halfWidth - 0.5);
      }
    }
    toward(spot, 0.8);
    faceNet();
    if (job && job.ball) { intent.lookX = job.ball.pos.x - ch.center.x; intent.lookZ = job.ball.pos.z - ch.center.z; }
    // After sending it over, some AIs celebrate a bit too early.
    if (m.lastToucher === ch && m.touches[ch.team] === 0 && !ch.ai.taunted && chance(0.004)) { ch.ai.taunted = true; intent.taunt = true; }
    if (m.lastToucher !== ch) ch.ai.taunted = false;
  }

  insideCourt(p, margin) { return Math.abs(p.x) <= COURT.halfLength + margin && Math.abs(p.z) <= COURT.halfWidth + margin; }
}

function ball_isSetFor(ball, ch) { return ball?.intent?.kind === 'set' && ball.intent.recipient === ch; }
