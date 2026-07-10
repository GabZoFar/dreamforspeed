// Arcade car controller in spline space (the Trackmania/SSX approach).
// While grounded the car lives in road coordinates (s along, l across the
// profile); gravity's tangential component, curvature centrifugal force and
// the halfpipe profile give wall-riding for free. Airborne it's a ballistic
// body in world space that re-projects onto the nearest road to land.

import {
  frameAt, surfaceAt, projectToRoad, maxL, courseProgress, vec3 as V, THETA_MAX,
} from '../../shared/trackMath.js';

const G = 20;                 // arcade gravity — tuned so the main gorge jump clears at cruise speed and shortcut B needs boost
export const TUNE = {
  accel: 36,
  brake: 42,
  reverseMax: 12,
  maxSpeed: 56,               // m/s (~200 km/h)
  boostMaxSpeed: 78,          // ~280 km/h
  boostAccel: 42,
  drag: 0.006,                // quadratic
  gripRoad: 11,               // lateral velocity damping (1/s)
  gripDrift: 2.8,
  maxLatAccel: 42,            // tire force cap (m/s²) — sets high-speed turn radius
  maxLatDrift: 18,
  selfAlign: 4.0,             // slip angle relaxation (1/s) while gripping
  selfAlignDrift: 1.2,
  steerRate: 2.6,             // rad/s at low speed
  steerDriftBonus: 1.5,
  airSteer: 1.2,
  driftChargeRate: 0.6,       // boost meter per second while drift-turning
  driftBurst: 9,              // m/s on a charged drift release
  padBurst: 12,
  padMeter: 0.3,
  airMeterRate: 0.22,         // meter per second of airtime (paid on clean landing)
  stickAssist: 16,            // artificial downforce baseline
  wallSpeedMin: 14,           // below this on a steep wall you slide off
};

export class CarPhysics {
  constructor(track, startSlot = 0, totalSlots = 1) {
    this.track = track;
    this.reset(startSlot, totalSlots);
  }

  reset(slot = 0, total = 1) {
    const t = this.track;
    this.roadId = 'main';
    this.s = t.startS + Math.floor(slot / 3) * 7;
    const lane = (slot % 3) - 1;
    this.l = lane * 5;
    this.vs = 0; this.vl = 0;
    this.heading = 0;
    this.airborne = false;
    this.wp = [0, 0, 0]; this.wv = [0, 0, 0];
    this.airFacing = [0, 0, -1];
    this.airUp = [0, 1, 0];
    this.airTime = 0;
    this.fellAt = 0;
    this.boostMeter = 0.3;
    this.boosting = false;
    this.drifting = false;
    this.driftCharge = 0;
    this.stunnedUntil = 0;
    this.spinT = 0;
    this.slowUntil = 0;
    this.slowFactor = 1;
    this.checkpointIndex = 0;
    this.progress = 0;
    this.finished = false;
    this.lastIdx = -1;
    this.justLanded = 0;
    this.justPad = 0;
    this.events = [];
    this._syncWorld();
  }

  get road() { return this.track.roads[this.roadId]; }
  get speed() {
    return this.airborne ? V.len(this.wv) : Math.hypot(this.vs, this.vl);
  }
  get stunned() { return performance.now() / 1000 < this.stunnedUntil; }

  applyEffect(effect, fromPos) {
    const now = performance.now() / 1000;
    if (effect.type === 'knock') {
      this.stunnedUntil = Math.max(this.stunnedUntil, now + effect.stun);
      this.spinT = 0;
      // impulse away from the source
      const dir = V.norm(V.sub(this.worldPos, fromPos));
      if (this.airborne) {
        this.wv = V.add(this.wv, V.scale(dir, effect.power * 0.6));
      } else {
        const surf = surfaceAt(this.road, this.s, this.l);
        this.vs += V.dot(dir, surf.eS) * effect.power * 0.5;
        this.vl += V.dot(dir, surf.eL) * effect.power * 0.5;
      }
      // knocks also bleed speed
      this.vs *= 0.55;
    } else if (effect.type === 'slow') {
      this.slowUntil = Math.max(this.slowUntil, now + effect.duration);
      this.slowFactor = effect.factor;
    }
  }

  respawn() {
    const t = this.track;
    const cps = t.checkpoints;
    const s = this.checkpointIndex > 0 ? cps[this.checkpointIndex - 1] : t.startS;
    this.roadId = 'main';
    this.s = s; this.l = 0;
    this.vs = 12; this.vl = 0;
    this.heading = 0;
    this.airborne = false;
    this.lastIdx = -1;
    this.progress = courseProgress(this.track, this.roadId, this.s);
    this.events.push({ type: 'respawn' });
    this._syncWorld();
  }

  update(dt, input, racing) {
    this.events.length = 0;
    const now = performance.now() / 1000;
    if (now > this.slowUntil) this.slowFactor = 1;
    const stunned = this.stunned;
    if (stunned) this.spinT += dt;

    const th = racing && !stunned && !this.finished ? input.throttle : 0;
    const steer = racing && !stunned ? input.steer : 0;
    const wantDrift = racing && !stunned && input.drift;
    const wantBoost = racing && !stunned && input.boost;

    if (racing && input.consumeRespawn && input.consumeRespawn()) this.respawn();

    if (this.airborne) this._updateAir(dt, steer, now);
    else this._updateGround(dt, th, steer, wantDrift, wantBoost, now);

    // progress & checkpoints
    {
      if (!this.airborne) this.progress = courseProgress(this.track, this.roadId, this.s);
      const cps = this.track.checkpoints;
      while (this.checkpointIndex < cps.length && this.progress >= cps[this.checkpointIndex]) {
        this.checkpointIndex++;
        this.events.push({ type: 'checkpoint', index: this.checkpointIndex - 1 });
      }
      if (!this.finished && this.checkpointIndex >= cps.length && this.progress >= this.track.finishS) {
        this.finished = true;
        this.events.push({ type: 'finish' });
      }
    }

    this._syncWorld();
  }

  _updateGround(dt, th, steer, wantDrift, wantBoost, now) {
    const road = this.road;
    const surf = surfaceAt(road, this.s, this.l);
    const fr = surf.frame;
    const g = [0, -G, 0];

    // drift state
    const speed = Math.hypot(this.vs, this.vl);
    if (wantDrift && speed > 10 && !this.drifting) this.drifting = true;
    if (this.drifting && (!wantDrift || speed < 6)) {
      // release: charged mini-turbo
      if (this.driftCharge > 0.45) {
        const f = this._facing2();
        this.vs += f[0] * TUNE.driftBurst;
        this.vl += f[1] * TUNE.driftBurst;
        this.events.push({ type: 'driftBurst' });
      }
      this.drifting = false;
      this.driftCharge = 0;
    }

    // steering sets the slip angle; tires constantly relax it back to zero, so
    // holding steer reaches an equilibrium slip instead of spiraling out
    const speedFactor = 1 / (1 + speed * 0.014);
    const rate = TUNE.steerRate * (this.drifting ? TUNE.steerDriftBonus : 1) * speedFactor;
    this.heading += steer * rate * dt;
    const align = this.drifting ? TUNE.selfAlignDrift : TUNE.selfAlign;
    this.heading -= this.heading * Math.min(1, align * dt);
    this.heading = Math.max(-1.9, Math.min(1.9, this.heading));

    if (this.drifting && Math.abs(steer) > 0) {
      this.driftCharge = Math.min(1.6, this.driftCharge + dt);
      this.boostMeter = Math.min(1, this.boostMeter + TUNE.driftChargeRate * dt);
    }

    // forces in surface coords
    const f = this._facing2(); // unit facing (s, l)
    let as = 0, al = 0;

    // engine / brake
    const fwdSpeed = this.vs * f[0] + this.vl * f[1];
    if (th > 0) {
      as += f[0] * TUNE.accel * th;
      al += f[1] * TUNE.accel * th;
    } else if (th < 0) {
      if (fwdSpeed > 1) { as -= f[0] * TUNE.brake; al -= f[1] * TUNE.brake; }
      else if (fwdSpeed > -TUNE.reverseMax) { as += f[0] * th * TUNE.accel * 0.5; al += f[1] * th * TUNE.accel * 0.5; }
    }

    // boost
    this.boosting = false;
    if (wantBoost && this.boostMeter > 0.02) {
      this.boosting = true;
      this.boostMeter = Math.max(0, this.boostMeter - dt * 0.34);
      as += f[0] * TUNE.boostAccel;
      al += f[1] * TUNE.boostAccel;
    }

    // gravity tangential (this is what pulls you down walls & powers descents)
    as += V.dot(g, surf.eS);
    al += V.dot(g, surf.eL);

    // curvature centrifugal (lets you carve up halfpipe walls in bends)
    al -= fr.kB * this.vs * this.vs * 0.9;

    this.vs += as * dt;
    this.vl += al * dt;

    // tire grip: pull the velocity toward the facing direction, capped by
    // available tire force (the cap is what sets high-speed handling)
    const grip = this.drifting ? TUNE.gripDrift : TUNE.gripRoad;
    const maxLat = this.drifting ? TUNE.maxLatDrift : TUNE.maxLatAccel;
    const perp = [-f[1], f[0]];
    let vPerp = this.vs * perp[0] + this.vl * perp[1];
    const vPar = this.vs * f[0] + this.vl * f[1];
    const vParDamped = vPar * Math.exp(-0.12 * dt); // rolling resistance
    const latForce = Math.min(Math.abs(vPerp) * grip, maxLat);
    vPerp -= Math.sign(vPerp) * Math.min(Math.abs(vPerp), latForce * dt);
    this.vs = f[0] * vParDamped + perp[0] * vPerp;
    this.vl = f[1] * vParDamped + perp[1] * vPerp;

    // drag & top speed
    const sp = Math.hypot(this.vs, this.vl);
    const maxSp = (this.boosting ? TUNE.boostMaxSpeed : TUNE.maxSpeed) * this.slowFactor;
    let dragK = TUNE.drag * sp * sp;
    if (sp > maxSp) dragK += (sp - maxSp) * 3;
    if (sp > 0.01) {
      const k = Math.max(0, 1 - (dragK * dt) / sp);
      this.vs *= k; this.vl *= k;
    }

    // boost pads
    if (fr.boost && now - this.justPad > 1.2) {
      this.justPad = now;
      const ff = this._facing2();
      this.vs += ff[0] * TUNE.padBurst;
      this.vl += ff[1] * TUNE.padBurst;
      this.boostMeter = Math.min(1, this.boostMeter + TUNE.padMeter);
      this.events.push({ type: 'pad' });
    }

    // integrate position
    this.s += this.vs * dt;
    this.l += this.vl * dt;

    // road ends
    if (this.s >= road.length - 0.5 && road.kind === 'branch') {
      this._transferTo('main', surf);
      return;
    }
    this.s = Math.max(0, Math.min(road.length - 0.01, this.s));

    // lateral bounds
    const fr2 = frameAt(road, this.s);
    const side = this.l >= 0 ? 1 : -1;
    const lim = maxL(fr2, side);
    const hasWall = (side > 0 ? fr2.rR : fr2.rL) > 0.01;
    if (Math.abs(this.l) > lim) {
      if (hasWall) {
        // wall lip: clamp and kill outward velocity
        this.l = side * lim;
        if (this.vl * side > 0) this.vl = 0;
      } else {
        // off the edge — you're flying
        this._goAirborne(surf, 0);
        return;
      }
    }

    // gap segments launch you
    if (fr2.gap) {
      this._goAirborne(surf, 0);
      return;
    }

    // stick check: does the surface still hold us?
    const surf2 = surfaceAt(road, this.s, this.l);
    const nHold =
      -V.dot(g, surf2.n) +
      surf2.prof.curv * this.vl * this.vl +
      fr2.kN * this.vs * this.vs +
      TUNE.stickAssist;
    const steepness = 1 - Math.max(0, V.dot(surf2.n, [0, 1, 0])); // 0 flat → 1 vertical+
    if (nHold < 0) {
      this._goAirborne(surf2, Math.max(0, -nHold * 0.02));
      return;
    }
    // sliding off a steep wall when too slow
    if (steepness > 0.45 && Math.hypot(this.vs, this.vl) < TUNE.wallSpeedMin) {
      // let gravity win: extra pull toward deck
      this.vl -= side * 20 * dt * steepness;
    }

    // try switching roads (branch entries/exits)
    this._maybeSwitchRoad(surf2);
  }

  _goAirborne(surf, pop = 0) {
    this.airborne = true;
    this.airTime = 0;
    this.wp = V.add(surf.pos, V.scale(surf.n, 0.4));
    this.wv = V.add(
      V.add(V.scale(surf.eS, this.vs), V.scale(surf.eL, this.vl)),
      V.scale(surf.n, pop)
    );
    const f = this._facing2();
    this.airFacing = V.norm(V.add(V.scale(surf.eS, f[0]), V.scale(surf.eL, f[1])));
    this.airUp = surf.n.slice();
    this.drifting = false;
    this.events.push({ type: 'airborne' });
  }

  _updateAir(dt, steer, now) {
    this.airTime += dt;
    this.wv[1] -= G * dt;
    this.wp = V.add(this.wp, V.scale(this.wv, dt));
    // air control: yaw the facing a bit
    if (steer !== 0) {
      const ang = -steer * TUNE.airSteer * dt;
      this.airFacing = rotateAround(this.airFacing, this.airUp, ang);
    }
    // ease airUp toward world up for a natural landing pose
    this.airUp = V.norm(V.add(this.airUp, V.scale([0, 1, 0], 2.2 * dt)));

    // landing: check roads (always full-scan — a long jump can travel far
    // beyond any cached search window)
    let best = null;
    for (const id of Object.keys(this.track.roads)) {
      const road = this.track.roads[id];
      const pr = projectToRoad(road, this.wp, -1);
      const fr = frameAt(road, pr.s);
      const side = pr.l >= 0 ? 1 : -1;
      if (Math.abs(pr.l) > maxL(fr, side) + 1) continue;
      if (fr.gap) continue;
      // no free distance: sections of the course stack vertically, so falling
      // off an early section must not land you on a late one
      if (courseProgress(this.track, id, pr.s) > this.progress + 250) continue;
      if (!best || Math.abs(pr.h) < Math.abs(best.pr.h)) best = { id, road, pr };
    }
    if (best) {
      this.lastIdx = best.pr.idx;
      const surf = surfaceAt(best.road, best.pr.s, Math.max(-maxL(frameAt(best.road, best.pr.s), -1), Math.min(maxL(frameAt(best.road, best.pr.s), 1), best.pr.l)));
      const closing = V.dot(this.wv, surf.n);
      // must be moving INTO the surface — a car that just launched off a crest
      // has closing ≈ 0 and must be left flying
      if (best.pr.h <= 0.45 && closing <= -0.3) {
        // touch down
        this.roadId = best.id;
        this.s = best.pr.s;
        this.l = best.pr.l;
        const vS = V.dot(this.wv, surf.eS);
        const vL = V.dot(this.wv, surf.eL);
        this.vs = vS; this.vl = vL;
        const fS = V.dot(this.airFacing, surf.eS);
        const fL = V.dot(this.airFacing, surf.eL);
        this.heading = Math.atan2(fL, fS) - Math.atan2(vL, vS);
        this.heading = clampAngle(this.heading);
        this.airborne = false;
        // clean landing rewards boost meter by airtime
        if (this.airTime > 0.45) {
          this.boostMeter = Math.min(1, this.boostMeter + this.airTime * TUNE.airMeterRate);
          this.events.push({ type: 'landed', airTime: this.airTime });
        }
        this.justLanded = now;
        return;
      }
    }
    // fell into the void
    const minY = bestSurfaceYBelow(this) - 45;
    if (this.wp[1] < minY || this.airTime > 6) this.respawn();
  }

  _maybeSwitchRoad(surfCur) {
    const p = surfCur ? V.add(surfCur.pos, V.scale(surfCur.n, 0.01)) : this.worldPos;
    const cur = projectToRoad(this.road, p, this.lastIdx);
    this.lastIdx = cur.idx;
    for (const id of Object.keys(this.track.roads)) {
      if (id === this.roadId) continue;
      const road = this.track.roads[id];
      // quick reject: branches only near their span, main is always a candidate
      if (road.kind === 'branch') {
        const prog = this.progress;
        if (prog < road.entryS - 60 || prog > road.exitS + 60) continue;
      }
      const pr = projectToRoad(road, p);
      const fr = frameAt(road, pr.s);
      const side = pr.l >= 0 ? 1 : -1;
      if (Math.abs(pr.l) > maxL(fr, side) - 0.2) continue;
      if (fr.gap) continue;
      // entry capture: near a branch's start its deck coincides with the main
      // road, so "strictly closer" never triggers — if we're inside the narrow
      // branch lane just past the split, that's intent: take the shortcut.
      const entryCapture =
        road.kind === 'branch' &&
        pr.s > 6 && pr.s < 45 &&
        Math.abs(pr.l) < fr.width / 2 - 0.4 &&
        Math.abs(pr.h) < 1.0;
      if (entryCapture || (Math.abs(pr.h) < Math.abs(cur.h) - 0.35 && Math.abs(pr.h) < 2.5)) {
        // convert velocity through world space
        const oldSurf = surfaceAt(this.road, this.s, this.l);
        const wv = V.add(V.scale(oldSurf.eS, this.vs), V.scale(oldSurf.eL, this.vl));
        const f = this._facing2();
        const wf = V.add(V.scale(oldSurf.eS, f[0]), V.scale(oldSurf.eL, f[1]));
        this.roadId = id;
        this.s = pr.s; this.l = pr.l;
        this.lastIdx = pr.idx;
        const surf = surfaceAt(road, this.s, this.l);
        this.vs = V.dot(wv, surf.eS);
        this.vl = V.dot(wv, surf.eL);
        const vAng = Math.atan2(this.vl, this.vs);
        this.heading = clampAngle(Math.atan2(V.dot(wf, surf.eL), V.dot(wf, surf.eS)) - vAng);
        this.events.push({ type: 'roadSwitch', roadId: id });
        return;
      }
    }
  }

  _transferTo(roadId, oldSurf) {
    const road = this.track.roads[roadId];
    const pr = projectToRoad(road, oldSurf.pos);
    const wv = V.add(V.scale(oldSurf.eS, this.vs), V.scale(oldSurf.eL, this.vl));
    this.roadId = roadId;
    this.s = pr.s; this.l = Math.max(-6, Math.min(6, pr.l));
    this.lastIdx = pr.idx;
    const surf = surfaceAt(road, this.s, this.l);
    this.vs = V.dot(wv, surf.eS);
    this.vl = V.dot(wv, surf.eL);
    this.heading = 0;
  }

  // facing unit vector in (s, l): velocity-relative heading model —
  // heading is the angle of the car's nose relative to its velocity direction
  // when moving, or relative to the road when slow.
  _facing2() {
    const sp = Math.hypot(this.vs, this.vl);
    let base = 0;
    if (sp > 2) base = Math.atan2(this.vl, this.vs);
    const a = base + this.heading;
    return [Math.cos(a), Math.sin(a)];
  }

  _syncWorld() {
    if (this.airborne) {
      this.worldPos = this.wp.slice();
      this.worldForward = this.airFacing.slice();
      this.worldUp = this.airUp.slice();
      return;
    }
    const surf = surfaceAt(this.road, this.s, this.l);
    this.worldPos = V.add(surf.pos, V.scale(surf.n, 0.35));
    const f = this._facing2();
    this.worldForward = V.norm(V.add(V.scale(surf.eS, f[0]), V.scale(surf.eL, f[1])));
    this.worldUp = surf.n.slice();
    this.surf = surf;
  }
}

function clampAngle(a) {
  while (a > Math.PI) a -= 2 * Math.PI;
  while (a < -Math.PI) a += 2 * Math.PI;
  return a;
}

function rotateAround(v, axis, ang) {
  // Rodrigues
  const c = Math.cos(ang), s = Math.sin(ang);
  const k = V.norm(axis);
  const cross = V.cross(k, v);
  const dot = V.dot(k, v);
  return [
    v[0] * c + cross[0] * s + k[0] * dot * (1 - c),
    v[1] * c + cross[1] * s + k[1] * dot * (1 - c),
    v[2] * c + cross[2] * s + k[2] * dot * (1 - c),
  ];
}

function bestSurfaceYBelow(car) {
  let y = Infinity;
  for (const id of Object.keys(car.track.roads)) {
    const pr = projectToRoad(car.track.roads[id], car.wp);
    const fr = frameAt(car.track.roads[id], pr.s);
    y = Math.min(y, fr.pos[1]);
  }
  return y === Infinity ? car.wp[1] : y;
}
