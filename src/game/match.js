// Volleyball rules and rally flow: serve → rally → point → (chaos?) → next serve … → results.
import * as THREE from 'three';
import { COURT, MATCH, TEAM_INFO, CHAR } from '../core/config.js';
import { clamp, rand, pick, chance } from '../core/math.js';
import { inCourt } from './shots.js';

const FORMATION = {
  2: [[4.0, -2.2], [4.4, 2.2]],
  3: [[2.8, -3.2], [2.8, 3.2], [6.6, 0]],   // 3v3 plays on the bigger 18×12 court
};

export class Match {
  constructor(game) {
    this.game = game;
    this.state = 'idle';
    this.scores = [0, 0];
    this.combo = [0, 0];
    this.touches = [0, 0];
    this.servingTeam = 0;
    this.server = null;
    this.tossed = false;
    this.timer = 0;
    this.rallyHits = 0;
    this.round = 0;
    this.lastTouchTeam = -1;
    this.lastToucher = null;
    this.mode = '2';
  }

  begin(mode) {
    this.mode = mode;
    this.scores = [0, 0];
    this.combo = [0, 0];
    this.round = 0;
    this.servingTeam = mode === 'practice' ? 1 : 0;
    this.newRally();
  }

  get practice() { return this.mode === 'practice'; }
  get comboReady() { return this.combo.map(c => c >= 100); }

  formationFor(ch) {
    const team = this.game.teamOf(ch.team);
    const n = team.length;
    const idx = team.indexOf(ch);
    const [x, z] = FORMATION[n >= 3 ? 3 : 2][idx % (n >= 3 ? 3 : 2)];
    return new THREE.Vector3(ch.side * x, 0, z);
  }

  newRally() {
    const g = this.game;
    this.state = 'serve';
    this.touches = [0, 0];
    this.rallyHits = 0;
    this.lastTouchTeam = -1;
    this.lastToucher = null;
    this.tossed = false;
    this.serveTimer = 0;
    this.retossTimer = 0;
    g.hitting.lastActive = null;
    g.clearBalls();
    g.coop.reset();

    // Server: the human on their team serves; AI teams rotate.
    const team = g.teamOf(this.servingTeam);
    const humans = team.filter(c => c.human);
    this.serverRotation = (this.serverRotation || 0) + 1;
    this.server = humans[0] || team[this.serverRotation % team.length];
    for (const ch of g.characters) {
      const f = this.formationFor(ch);
      if (ch === this.server) f.set(ch.side * (COURT.halfLength + 0.9), 0, ch.human ? 0 : rand(-2.5, 2.5));
      ch.reset(f.x, f.z);
      ch.mood = null;
    }
    // The non-serving human (co-op on the receiving side) keeps a sensible spot.
    const ball = g.spawnBall(this.server.center.x, 3, this.server.center.z);
    this.holdServeBall(ball);
    g.chaos.onRally(this.round);
    g.venue.setScore(this.scores, g.chaos.active ? g.chaos.active : this.practice ? 'PRACTICE' : 'FIRST TO ' + MATCH.pointsToWin);
    g.ui.setTouches(this.touches);
    g.ui.rally(0);
    if (!g.chaos.active) g.ui.banner(this.servingTeam === 0 ? (this.practice ? 'RECEIVE PRACTICE' : 'YOUR SERVE') : 'THEIR SERVE', 'small');
    const human = this.server.human;
    g.ui.hint(human ? 'Press J (or click) to serve! Tap J again on NOW! to time it yourself.' : 'Get ready to receive! Watch the ring on the sand.');
  }

  holdServeBall(ball) {
    const s = this.server;
    const f = s.forward(new THREE.Vector3());
    ball.hold({ x: s.center.x + f.x * 0.45 - Math.cos(s.facing) * 0.3, y: s.center.y + 1.25, z: s.center.z + f.z * 0.45 });
    s.serveHold = ball;
    this.tossed = false;
    this.nowShown = false;
  }

  serveAction(ch) {
    if (this.state !== 'serve' || ch !== this.server) return false;
    const g = this.game;
    const ball = g.balls[0];
    if (!ball) return false;
    if (!this.tossed) {
      this.tossed = true;
      ch.serveHold = null;
      ball.release();
      const f = ch.forward(new THREE.Vector3());
      ball.setVelocity(new THREE.Vector3(f.x * 0.5, 6.2, f.z * 0.5));
      this.tossTime = g.clock;
      ch.rig.impulse('swing', 0.6);
      g.audio.whoosh(0.5);
      if (ch.human) g.ui.hint('');
      return true;
    }
    // Ball is in the air: swing.
    ch.startMove('serve', 1, ball.pos.clone(), ch.lastIntent);
    return true;
  }

  // Called by Hitting for every legal-or-not touch. Returns false if the touch ended the rally.
  touch(ch, ball, isBlock) {
    const g = this.game;
    if (this.state === 'serve') {
      if (ch !== this.server) return false;
      this.state = 'rally';
      g.ui.hint('');
      g.chaos.onServe();
    }
    if (this.state !== 'rally') return true;
    if (!isBlock) {
      if (this.lastTouchTeam !== ch.team) this.touches[1 - ch.team] = 0;
      this.touches[ch.team]++;
    }
    this.lastTouchTeam = ch.team;
    this.lastToucher = ch;
    ball.lastTeam = ch.team;
    ball.lastToucher = ch;
    ball.intent = null;
    this.rallyHits++;
    if (this.rallyHits === 8 || this.rallyHits === 16) { g.venue.wave(); g.ui.callout('WHAT A RALLY!', ch.center.clone().setY(3), 'good'); }
    g.ui.setTouches(this.touches);
    g.ui.rally(this.rallyHits);
    if (this.touches[ch.team] > MATCH.maxTouches) {
      this.point(1 - ch.team, 'TOO MANY TOUCHES!', `Max ${MATCH.maxTouches} touches per side — send it over sooner!`);
      return false;
    }
    return true;
  }

  setIntended(ball, recipient, target, T, kind) {
    ball.intent = { recipient, target: target.clone(), eta: this.game.clock + T, kind, from: ball.pos.clone() };
    if (recipient && recipient.human && kind === 'set') {
      this.game.ui.hint('SET FOR YOU! Run to the ring, JUMP, then hit (J) at the top!');
    }
  }

  addCombo(team, amount) {
    if (this.combo[team] >= 100) return;
    this.combo[team] = clamp(this.combo[team] + amount, 0, 100);
    if (this.combo[team] >= 100) {
      this.game.audio.ready();
      if (team === 0) {
        this.game.ui.banner('TEAM MOVE READY!', 'combo');
        this.game.ui.hint('Team meter full! Your next Power Dash (E) is a SUPERNOVA!');
      }
    }
    this.game.ui.setCombo(this.combo);
  }

  update(dt) {
    const g = this.game;
    if (this.state === 'serve') this.updateServe(dt);
    if (this.state === 'serve' || this.state === 'rally') {
      for (const ball of g.balls) {
        if (ball.held || !ball.alive) continue;
        // Crossing the net resets both touch counters.
        const side = Math.sign(ball.pos.x - g.netX());
        if (side !== 0 && side !== ball.lastSide && Math.abs(ball.pos.x - g.netX()) > 0.2) {
          ball.lastSide = side;
          if (this.state === 'rally') { this.touches = [0, 0]; g.ui.setTouches(this.touches); }
        }
        const groundY = ball.radius + 0.05;
        if (ball.pos.y <= groundY && this.state === 'rally') { this.landed(ball); break; }
        if (Math.abs(ball.pos.x) > 28 || Math.abs(ball.pos.z) > 24 || ball.pos.y < -2) { this.landed(ball, true); break; }
      }
    }
    if (this.state === 'point') {
      this.timer -= dt;
      if (this.timer <= 0) {
        const target = MATCH.pointsToWin;
        if (!this.practice && Math.max(...this.scores) >= target) this.finish();
        else this.newRally();
      }
    }
  }

  updateServe(dt) {
    const g = this.game, s = this.server, ball = g.balls[0];
    if (!ball || !s) return;
    this.serveTimer += dt;
    // Server stays behind the baseline.
    const limit = COURT.halfLength + 0.35;
    if (s.center.x * s.side < limit) {
      const t = s.rb.translation();
      s.rb.setTranslation({ x: s.side * limit, y: t.y, z: t.z }, true);
      const v = s.rb.linvel(); s.rb.setLinvel({ x: 0, y: v.y, z: v.z }, true);
    }
    if (!this.tossed) {
      this.holdServeBall(ball);
      s.facingTarget = s.side < 0 ? Math.PI / 2 : -Math.PI / 2;
      for (const b of g.balls.slice(1)) b.hold({ x: -s.side * 4, y: 9, z: 0 });
    } else if (s.human && !this.nowShown && ball.vel.y < 0 && ball.pos.y < s.center.y + 2.5) {
      // Rhythm cue: the ball just dropped into the sweet spot.
      this.nowShown = true;
      g.ui.callout('NOW!', ball.pos.clone().setY(ball.pos.y - 0.6), 'perfect');
      g.audio.cue();
    } else if (s.human && !s.move && ball.vel.y < 0 && ball.pos.y < s.center.y + 2.2 && ball.pos.y > s.center.y + 0.6) {
      // Didn't swing yourself? It serves for you right in the sweet spot.
      s.startMove('serve', 1, ball.pos.clone(), s.lastIntent);
    } else if (ball.pos.y < 0.9) {
      // Missed the toss: no fault on the beach, just try again.
      this.retossTimer += dt;
      if (this.retossTimer > 0.4) { this.retossTimer = 0; this.serveTimer = 0.4; this.holdServeBall(ball); if (s.human) g.ui.hint('Whoops! Toss (J) and hit (J) as it falls.'); }
    }
  }

  landed(ball, lost = false) {
    const g = this.game;
    const x = ball.pos.x, z = ball.pos.z;
    const inside = !lost && inCourt(x, z, ball.radius * 0.6);
    const sideTeam = x < g.netX() ? 0 : 1;
    g.fx.landing(ball.pos, inside);
    if (ball.fire > 0) g.coop.supernovaImpact(ball);
    if (inside) {
      const winner = 1 - sideTeam;
      const ace = this.rallyHits <= 1 && this.lastTouchTeam === winner;
      const reason = ace ? 'ACE!' : pick(winner === 0 ? ['POINT!', 'KILL!', 'BOOM!', 'IN!'] : ['POINT!', 'IN!', 'OUCH!']);
      this.point(winner, reason, ace ? 'Untouchable serve.' : 'Ball down in court.');
      if (ace && this.server?.human) g.stats.bump(this.server, 'aces');
    } else {
      const winner = this.lastTouchTeam >= 0 ? 1 - this.lastTouchTeam : 1 - this.servingTeam;
      this.point(winner, 'OUT!', 'That one was headed for the ocean.');
    }
  }

  point(winner, title, sub) {
    const g = this.game;
    if (this.state === 'point' || this.state === 'over') return;
    this.state = 'point';
    this.timer = MATCH.pointPause;
    g.clash?.reset();
    g.marks?.wipe(1.1, Math.max(0.4, MATCH.pointPause - 1.4));
    if (!this.practice) this.scores[winner]++;
    this.round++;
    this.servingTeam = this.practice ? 1 : winner;
    for (const b of g.balls) b.intent = null;
    for (const ch of g.characters) {
      if (ch.human) continue;
      ch.mood = ch.team === winner ? 'celebrate' : (chance(0.5) ? 'sad' : null);
      ch.moodTime = MATCH.pointPause;
    }
    const human = g.characters.find(c => c.human);
    if (human && human.team === winner) g.stats.bump(human, 'points');
    g.ui.setScore(this.scores);
    g.venue.setScore(this.scores, title);
    g.venue.cheer(winner, 1);
    if (g.theme === 'night' || this.rallyHits >= 8) g.fireworks(2, 0.4);
    g.ui.banner(title, winner === 0 ? 'win' : 'lose', sub);
    g.ui.flashScore(winner);
    g.audio.whistle();
    g.audio.cheer(winner === 0 ? 1 : 0.5);
    g.fx.confetti(new THREE.Vector3(TEAM_INFO[winner].side * 4, 3, 0), winner === 0 ? 70 : 40);
    g.juice.shake(0.2);
    g.chaos.end();
    // Matchpoint drama.
    const target = MATCH.pointsToWin;
    if (!this.practice && Math.max(...this.scores) === target - 1 && Math.max(...this.scores) > Math.min(...this.scores)) {
      setTimeout(() => this.state === 'point' && g.ui.banner('MATCH POINT', 'small'), 1300);
    }
  }

  finish() {
    const g = this.game;
    this.state = 'over';
    for (const ch of g.characters) { ch.mood = ch.team === (this.scores[0] > this.scores[1] ? 0 : 1) ? 'celebrate' : 'sad'; ch.moodTime = 999; }
    g.audio.cheer(1.2);
    g.fx.confetti(new THREE.Vector3(-4, 4, 0), 120);
    g.fireworks(12, 0.35);
    g.venue.cheer(this.scores[0] > this.scores[1] ? 0 : 1, 3);
    g.venue.setScore(this.scores, 'FULL TIME!');
    g.showResults();
  }
}
