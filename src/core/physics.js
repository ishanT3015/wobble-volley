import RAPIER from '@dimforge/rapier3d-compat';
import { COURT, GRAVITY, GROUP, groups } from './config.js';
import { islandGround, ISLAND } from '../world/shore.js';

export { RAPIER };

export class Physics {
  static async create() {
    await RAPIER.init();
    return new Physics();
  }

  constructor() {
    this.world = new RAPIER.World({ x: 0, y: GRAVITY, z: 0 });
    this.world.timestep = 1 / 60;
    this.gravityScale = 1;
    this.buildStatic();
  }

  setGravityScale(s) {
    this.gravityScale = s;
    this.world.gravity = { x: 0, y: GRAVITY * s, z: 0 };
  }

  get g() { return -GRAVITY * this.gravityScale; }

  fixedBox(x, y, z, hx, hy, hz, member, filter, opts = {}) {
    const body = this.world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(x, y, z));
    const desc = RAPIER.ColliderDesc.cuboid(hx, hy, hz)
      .setCollisionGroups(groups(member, filter))
      .setFriction(opts.friction ?? 0.6)
      .setRestitution(opts.restitution ?? 0.3);
    const collider = this.world.createCollider(desc, body);
    return { body, collider };
  }

  buildStatic() {
    // Sand: a heightfield shaped exactly like the visible island, so the beach slopes down into the sea
    // (no invisible floor over the water; things that roll out there float instead).
    const n = 96, size = 96;
    const heights = new Float32Array((n + 1) * (n + 1));
    for (let col = 0; col <= n; col++) for (let row = 0; row <= n; row++) {
      heights[col * (n + 1) + row] = islandGround(-size / 2 + (col / n) * size, -size / 2 + (row / n) * size);
    }
    const groundBody = this.world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
    this.ground = this.world.createCollider(
      RAPIER.ColliderDesc.heightfield(n, n, heights, { x: size, y: 1, z: size })
        .setCollisionGroups(groups(GROUP.STATIC, 0xffff)).setFriction(0.8).setRestitution(0.35),
      groundBody);
    // The net: the ball can't pass through or under it. Kinematic so the "swaying net" event can move it.
    const netBody = this.world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(0, COURT.netTop / 2, 0));
    this.netCollider = this.world.createCollider(
      RAPIER.ColliderDesc.cuboid(0.06, COURT.netTop / 2, COURT.netHalfWidth)
        .setCollisionGroups(groups(GROUP.NET, GROUP.BALL | GROUP.CHAR))
        .setRestitution(0.2).setFriction(0.9),
      netBody);
    this.net = netBody;
    // Posts are solid for everyone.
    this.posts = [-1, 1].map(s => this.fixedBox(0, 2, s * (COURT.netHalfWidth + 0.15), 0.14, 2, 0.14, GROUP.STATIC, 0xffff, { restitution: 0.5 }).body);
    // Invisible wall keeps characters on their own side of the net (but lets the ball fly).
    const wallBody = this.world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(0, 10, 0));
    this.charWall = this.world.createCollider(
      RAPIER.ColliderDesc.cuboid(0.12, 10, 30).setCollisionGroups(groups(GROUP.WALL, GROUP.CHAR)).setFriction(0),
      wallBody);
    this.wallBody = wallBody;
    // Open roam: no walls round the court. Characters are kept out of deep water by the sea itself
    // (see Character.wading); this far-out box, well past the surf, only stops props drifting off forever.
    const bx = ISLAND.rx * 1.2, bz = ISLAND.rz * 1.2;
    for (const [x, z, hx, hz] of [[0, bz + 0.5, bx + 1, 0.5], [0, -bz - 0.5, bx + 1, 0.5], [bx + 0.5, 0, 0.5, bz + 1], [-bx - 0.5, 0, 0.5, bz + 1]]) {
      this.fixedBox(x, 5, z, hx, 5, hz, GROUP.WALL, GROUP.CHAR | GROUP.PROP, { friction: 0, restitution: 0 });
    }
  }

  // Resize the net and move its posts to match COURT (3v3 plays on a bigger court).
  setCourt() {
    const pos = this.net.translation();
    this.world.removeCollider(this.netCollider, false);
    this.netCollider = this.world.createCollider(
      RAPIER.ColliderDesc.cuboid(0.06, COURT.netTop / 2, COURT.netHalfWidth)
        .setCollisionGroups(groups(GROUP.NET, GROUP.BALL | GROUP.CHAR))
        .setRestitution(0.2).setFriction(0.9),
      this.net);
    this.net.setTranslation(pos, true);
    this.posts.forEach((b, i) => b.setTranslation({ x: 0, y: 2, z: (i ? 1 : -1) * (COURT.netHalfWidth + 0.15) }, true));
  }

  setNetPose(x, y) {
    this.net.setNextKinematicTranslation({ x, y: COURT.netTop / 2 + y, z: 0 });
    this.wallBody.setNextKinematicTranslation({ x, y: 10, z: 0 });
  }

  step() { this.world.step(); }

  raycast(origin, dir, maxToi, filterGroups, excludeBody) {
    const ray = new RAPIER.Ray(origin, dir);
    return this.world.castRayAndGetNormal(ray, maxToi, true, undefined, filterGroups, undefined, excludeBody);
  }
}
