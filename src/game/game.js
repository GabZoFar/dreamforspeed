// Game orchestrator: scene, loop, local physics, remote players, weapons,
// pickups, and all net message handling during a race.
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { MSG, PHASE } from '../../shared/protocol.js';
import { MELEE, WEAPONS } from '../../shared/weapons.js';
import { characterById } from '../../shared/characters.js';
import { surfaceAt, vec3 as V } from '../../shared/trackMath.js';
import { buildTrack } from '../../shared/trackData.js';
import { CarPhysics } from './carPhysics.js';
import { buildTrackScene, animateTrack } from './trackScene.js';
import { buildCarVisual, buildNameSprite } from './carVisual.js';
import { Effects, COLORS } from './effects.js';
import { ChaseCamera } from './camera.js';
import { Hud, toast } from './hud.js';
import { GameAudio } from './audio.js';

const FIXED_DT = 1 / 120;

export class Game {
  constructor(canvas, net, input) {
    this.net = net;
    this.input = input;
    this.track = buildTrack();
    this.phase = PHASE.LOBBY;
    this.hud = new Hud();
    this.audio = new GameAudio();
    this.myName = 'Racer';
    this.myChar = 'blaze';

    // renderer / scene
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x1a1430);
    this.scene.fog = new THREE.Fog(0x2b1e40, 260, 1050);
    this.camera = new THREE.PerspectiveCamera(62, 1, 0.1, 2600);
    this.chase = new ChaseCamera(this.camera);

    // low warm sun with car-following shadow box
    this.sunDir = new THREE.Vector3(0.55, 0.62, 0.35).normalize();
    const sun = new THREE.DirectionalLight(0xffd9b0, 2.6);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.camera.left = -90; sun.shadow.camera.right = 90;
    sun.shadow.camera.top = 90; sun.shadow.camera.bottom = -90;
    sun.shadow.camera.near = 10; sun.shadow.camera.far = 600;
    sun.shadow.bias = -0.0005;
    this.sun = sun;
    this.scene.add(sun);
    this.scene.add(sun.target);
    this.scene.add(new THREE.HemisphereLight(0x9db8ff, 0x3a2450, 0.85));
    this.scene.add(buildSky());

    // post: bloom makes edge strips, pads, crystals and flames glow
    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.38, 0.5, 0.8);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());

    const { group, dynamic } = buildTrackScene(this.track);
    this.scene.add(group);
    this.trackDyn = dynamic;

    this.effects = new Effects(this.scene);

    // local car
    this.car = new CarPhysics(this.track);
    this.carVis = null;
    this.remotes = new Map(); // id → { vis, sprite, buf:[snap], data }
    this.boltTargets = new Map(); // boltId → { owner, targetId }
    this.mines = new Map(); // mineId → { pos, placedAt, owner }

    this.raceStartTime = 0;
    this.lastSent = 0;
    this.accum = 0;
    this.lastT = performance.now();
    this.finishedLocally = false;
    this.weapon = null;
    this.ammo = 0;
    this.lastFire = 0;
    this.meleeAnim = 0;
    this.roster = [];
    this.snapshots = {};
    this.time = 0;

    this._bindNet();
    window.addEventListener('resize', () => this._resize());
    this._resize();
    requestAnimationFrame((t) => this._frame(t));
  }

  setIdentity(name, charId) {
    this.myName = name;
    this.myChar = charId;
    if (this.carVis) {
      this.scene.remove(this.carVis.group);
      this.carVis = null;
    }
  }

  get racing() { return this.phase === PHASE.RACING; }

  _ensureCarVis() {
    if (this.carVis) return;
    this.carVis = buildCarVisual(this.myChar);
    this.scene.add(this.carVis.group);
  }

  // ── Networking ────────────────────────────────────────────
  _bindNet() {
    const net = this.net;
    net.on(MSG.PHASE, (m) => {
      this.phase = m.phase;
      if (m.phase === PHASE.COUNTDOWN) {
        this.onCountdown && this.onCountdown(m.countdown);
        this.audio.init();
        this.audio.countdown(m.countdown);
        this._prepareRace(m.players || this.roster);
      }
      if (m.phase === PHASE.RACING && m.raceStartTime) {
        this.raceStartTime = m.raceStartTime;
        this.finishedLocally = false;
        if (m.players) this.roster = m.players;
        this._prepareRace(this.roster);
        this.onCountdown && this.onCountdown(0);
        this.audio.countdown(0);
        this.hud.show(true);
        this.hud.message('GO!', 1200);
      }
      if (m.phase === PHASE.RESULTS) {
        this.hud.show(false);
        this.onResults && this.onResults(m.results);
      }
      if (m.phase === PHASE.LOBBY) {
        this.onLobby && this.onLobby();
      }
    });
    net.on(MSG.PLAYERS, (m) => {
      this.roster = m.players;
      this.onRoster && this.onRoster(m.players);
    });
    net.on(MSG.WELCOME, (m) => {
      this.phase = m.phase;
      this.roster = m.players;
      this.onRoster && this.onRoster(m.players);
      for (const b of m.boxes || []) {
        const dyn = this.trackDyn.boxes.get(b.id);
        if (dyn) dyn.mesh.visible = b.available;
      }
    });
    net.on(MSG.SNAPSHOT, (m) => {
      this.snapshots = m.p;
      const now = performance.now();
      for (const [idStr, s] of Object.entries(m.p)) {
        const id = Number(idStr);
        if (id === this.net.id) continue;
        let r = this.remotes.get(id);
        if (!r) r = this._addRemote(id);
        if (!r) continue;
        r.buf.push({ t: now, ...s });
        if (r.buf.length > 10) r.buf.shift();
        r.data = s;
      }
      // drop remotes that vanished
      for (const [id, r] of this.remotes) {
        if (!(id in m.p) && this.racing) {
          // keep for a moment in case of jitter; simple: remove if stale 3s
          if (now - (r.buf[r.buf.length - 1]?.t || 0) > 3000) {
            this.scene.remove(r.vis.group);
            this.remotes.delete(id);
          }
        }
      }
    });
    net.on(MSG.PICKUP_TAKEN, (m) => {
      const dyn = this.trackDyn.boxes.get(m.boxId);
      if (dyn) {
        dyn.mesh.visible = false;
        this.effects.burst(dyn.mesh.position.toArray(), COLORS.pickup, 18, 7, 0.7);
      }
      if (m.playerId === this.net.id) {
        this.weapon = m.weapon;
        this.ammo = m.ammo;
        this.hud.setWeapon(this.weapon, this.ammo);
        this.hud.message(`${WEAPONS[m.weapon].name.toUpperCase()} — PRESS E!`, 2400);
        this.audio.pickup();
        this.chase.addShake(0.15);
      }
    });
    net.on(MSG.PICKUP_RESPAWN, (m) => {
      const dyn = this.trackDyn.boxes.get(m.boxId);
      if (dyn) dyn.mesh.visible = true;
    });
    net.on(MSG.HIT, (m) => {
      const sourceName = this._nameOf(m.source);
      const at = m.at || [0, 0, 0];
      if (m.weapon === 'shock') this.effects.shockwave(at, 0xffb347, WEAPONS.shock.radius);
      if (m.weapon === 'melee') this.effects.burst(at, COLORS.hit, 10, 6, 0.4);
      if (m.weapon === 'stasis') this.effects.shockwave(at, 0x4db8ff, WEAPONS.stasis.lockRange * 0.35);
      for (const t of m.targets) {
        if (t.id === this.net.id) {
          this.car.applyEffect(t.effect, at);
          this.chase.addShake(0.8);
          this.audio.gotHit();
          this.hud.message(`HIT BY ${sourceName.toUpperCase()}!`, 1800);
        } else {
          const r = this.remotes.get(t.id);
          if (r) this.effects.burst(r.vis.group.position.toArray(), COLORS.hit, 14, 8, 0.6);
          if (m.source === this.net.id) {
            this.hud.message(`You hit ${this._nameOf(t.id)}!`, 1500);
            this.audio.hit();
          }
        }
        if (t.id === this.net.id && t.effect.type === 'slow') {
          this.hud.message('SLOWED!', 1800);
        }
      }
    });
    net.on(MSG.BOLT_FIRED, (m) => {
      this.effects.addBolt(m.boltId, m.from);
      this.boltTargets.set(m.boltId, { owner: m.owner, targetId: m.targetId });
      if (m.owner === this.net.id) this.audio.fire();
    });
    net.on(MSG.BOLT_GONE, (m) => {
      this.effects.removeBolt(m.boltId, true);
      this.boltTargets.delete(m.boltId);
    });
    net.on(MSG.MINE_PLACED, (m) => {
      this.effects.addMine(m.mineId, m.pos);
      this.mines.set(m.mineId, { pos: m.pos, placedAt: performance.now(), owner: m.owner });
      if (m.owner === this.net.id) this.audio.fire();
    });
    net.on(MSG.MINE_GONE, (m) => {
      this.effects.removeMine(m.mineId, m.exploded);
      this.mines.delete(m.mineId);
    });
    net.on(MSG.FINISHED, (m) => {
      const name = this._nameOf(m.playerId);
      if (m.playerId === this.net.id) {
        this.hud.message(`FINISHED — P${m.rank}!`, 5000);
        this.audio.finish();
      } else {
        toast(`${name} finished (P${m.rank})`);
      }
    });
  }

  _nameOf(id) {
    const p = this.roster.find((p) => p.id === id);
    return p ? p.name : 'someone';
  }
  _charOf(id) {
    const p = this.roster.find((p) => p.id === id);
    return p ? p.character : 'blaze';
  }

  _addRemote(id) {
    const p = this.roster.find((p) => p.id === id);
    if (!p) return null;
    const vis = buildCarVisual(p.character);
    const ch = characterById(p.character);
    const sprite = buildNameSprite(p.name, `#${ch.accent.toString(16).padStart(6, '0')}`);
    sprite.position.copy(vis.anchor.position);
    vis.group.add(sprite);
    this.scene.add(vis.group);
    const r = { vis, sprite, buf: [], data: null };
    this.remotes.set(id, r);
    return r;
  }

  _prepareRace(rosterAtStart) {
    // reset local car to grid slot
    const racers = (rosterAtStart || []).filter(Boolean);
    const idx = Math.max(0, racers.findIndex((p) => p.id === this.net.id));
    this.car.reset(idx, Math.max(1, racers.length));
    this.finishedLocally = false;
    this.weapon = null;
    this.ammo = 0;
    this.hud.setWeapon(null, 0);
    // clear remote visuals from previous race
    for (const [id, r] of this.remotes) {
      this.scene.remove(r.vis.group);
    }
    this.remotes.clear();
    for (const [id] of this.effects.mines) this.effects.removeMine(id, false);
    for (const [id] of this.effects.bolts) this.effects.removeBolt(id, false);
    this.mines.clear();
    this.boltTargets.clear();
    this._ensureCarVis();
    this.chase.init = false;
  }

  // ── Firing ────────────────────────────────────────────────
  _fire() {
    const now = performance.now() / 1000;
    const def = this.weapon ? WEAPONS[this.weapon] : MELEE;
    if (now - this.lastFire < def.cooldown) return;
    this.lastFire = now;
    const msg = { t: MSG.FIRE, weapon: this.weapon || 'melee' };
    if (this.weapon === 'mine') {
      // drop behind the car
      const back = V.sub(this.car.worldPos, V.scale(this.car.worldForward, 4));
      msg.at = back;
    }
    this.net.send(msg);
    if (!this.weapon) {
      // melee swipe feedback
      this.meleeAnim = 0.35;
      this.audio.fire();
      this.effects.burst(
        V.add(this.car.worldPos, V.scale(this.car.worldForward, 3)),
        COLORS.hit, 8, 5, 0.3
      );
    } else {
      if (this.weapon === 'shock') {
        this.chase.addShake(0.5);
        this.audio.fire();
      }
      this.ammo--;
      if (this.ammo <= 0) this.weapon = null;
      this.hud.setWeapon(this.weapon, this.ammo);
    }
  }

  // ── Main loop ─────────────────────────────────────────────
  _frame(t) {
    requestAnimationFrame((t2) => this._frame(t2));
    let dt = Math.min(0.1, (t - this.lastT) / 1000);
    this.lastT = t;
    this.time += dt;

    const racing = this.racing && !this.finishedLocally;

    // physics (fixed step)
    if (this.phase === PHASE.RACING || this.phase === PHASE.COUNTDOWN) {
      this.accum += dt;
      const canDrive = this.phase === PHASE.RACING;
      while (this.accum >= FIXED_DT) {
        this.car.update(FIXED_DT, this.input, canDrive);
        this.accum -= FIXED_DT;
        for (const ev of this.car.events) this._carEvent(ev);
      }

      if (canDrive) {
        if (this.input.consumeFire()) this._fire();
        this._checkPickups();
        this._checkMines();
      }
      this._updateCarVisual(dt);
      this._sendState(t);
      this.chase.update(dt, this.car);
      this._updateHud();
    } else {
      // menu / lobby / results: orbit the start line
      const fr = surfaceAt(this.track.roads.main, this.track.startS + 30, 0);
      this.chase.orbit(dt, fr.pos, this.time);
    }

    this._updateRemotes(dt, t);
    this._updateBolts(dt);
    animateTrack(this.trackDyn, dt);
    this.effects.update(dt, this.time);
    this.audio.setEngine(this.car.speed, this.car.boosting, racing);

    // shadow box follows the action
    const focus = this.car.worldPos;
    this.sun.target.position.set(focus[0], focus[1], focus[2]);
    this.sun.position.set(
      focus[0] + this.sunDir.x * 300,
      focus[1] + this.sunDir.y * 300,
      focus[2] + this.sunDir.z * 300
    );

    this.composer.render();
  }

  _carEvent(ev) {
    switch (ev.type) {
      case 'checkpoint':
        this.net.send({ t: MSG.CHECKPOINT, index: ev.index });
        this.hud.message('CHECKPOINT', 1000);
        this.audio.checkpoint();
        break;
      case 'finish':
        this.finishedLocally = true;
        this.net.send({ t: MSG.FINISH });
        break;
      case 'pad':
        this.audio.pad();
        this.chase.addShake(0.25);
        break;
      case 'driftBurst':
        this.audio.driftBurst();
        break;
      case 'landed':
        this.audio.land();
        if (ev.airTime > 1.1) this.hud.message('BIG AIR! +boost', 1200);
        break;
      case 'respawn':
        this.chase.init = false;
        break;
      case 'roadSwitch':
        if (ev.roadId !== 'main') this.hud.message('SHORTCUT!', 1500);
        break;
    }
  }

  _checkPickups() {
    const p = this.car.worldPos;
    for (const b of this.track.itemBoxes) {
      const dyn = this.trackDyn.boxes.get(b.id);
      if (!dyn || !dyn.mesh.visible) continue;
      const bp = dyn.mesh.position;
      const dx = bp.x - p[0], dy = bp.y - p[1], dz = bp.z - p[2];
      if (dx * dx + dy * dy + dz * dz < 4.2 * 4.2) {
        if (this.weapon) {
          // already holding — leave the box, but say why nothing happened
          if (this.time - (this.slotFullMsgAt || 0) > 3) {
            this.slotFullMsgAt = this.time;
            this.hud.message('SLOT FULL — PRESS E TO USE IT', 1600);
          }
          continue;
        }
        dyn.mesh.visible = false;  // optimistic; server confirms
        this.net.send({ t: MSG.PICKUP, boxId: b.id });
      }
    }
  }

  _checkMines() {
    const p = this.car.worldPos;
    const now = performance.now();
    for (const [id, m] of this.mines) {
      if (m.owner === this.net.id) continue;
      if (now - m.placedAt < WEAPONS.mine.armTime * 1000) continue;
      const dx = m.pos[0] - p[0], dy = m.pos[1] - p[1], dz = m.pos[2] - p[2];
      if (dx * dx + dy * dy + dz * dz < WEAPONS.mine.triggerRadius ** 2) {
        this.net.send({ t: MSG.MINE_TRIGGER, mineId: id });
        this.mines.delete(id); // debounce; server broadcasts the explosion
      }
    }
  }

  _updateCarVisual(dt) {
    this._ensureCarVis();
    const v = this.carVis;
    const car = this.car;
    v.group.position.fromArray(car.worldPos);
    // orientation from forward/up
    const f = new THREE.Vector3().fromArray(car.worldForward);
    const up = new THREE.Vector3().fromArray(car.worldUp);
    const right = new THREE.Vector3().crossVectors(up, f).normalize();
    const up2 = new THREE.Vector3().crossVectors(f, right).normalize();
    const m = new THREE.Matrix4().makeBasis(right.negate(), up2, f.clone().negate());
    v.group.quaternion.slerp(new THREE.Quaternion().setFromRotationMatrix(m), 1 - Math.exp(-18 * dt));

    // lean/spin
    const steer = this.input.steer;
    let targetRoll = -steer * 0.22 - (car.drifting ? steer * 0.25 : 0);
    v.lean.rotation.z += (targetRoll - v.lean.rotation.z) * Math.min(1, 10 * dt);
    if (car.stunned) {
      v.lean.rotation.y = car.spinT * 14;
    } else {
      v.lean.rotation.y *= Math.exp(-8 * dt);
    }
    // melee swipe: quick yaw wiggle
    if (this.meleeAnim > 0) {
      this.meleeAnim -= dt;
      v.lean.rotation.y = Math.sin(this.meleeAnim * 28) * 0.5;
    }
    v.flame.visible = car.boosting;
    v.tint.material.opacity = car.slowFactor < 1 ? 0.35 + Math.sin(this.time * 10) * 0.1 : 0;

    // exhaust / drift particles
    if (car.boosting) {
      const back = V.sub(car.worldPos, V.scale(car.worldForward, 2.4));
      this.effects.spawn(back, V.scale(car.worldForward, -8), COLORS.boost, 0.4, 0.5);
    }
    if (car.drifting && !car.airborne) {
      const back = V.sub(car.worldPos, V.scale(car.worldForward, 1.8));
      this.effects.spawn(back, [0, 2, 0], COLORS.drift, 0.35, 1.2);
    }
  }

  _updateRemotes(dt, now) {
    const DELAY = 130; // interpolation delay ms
    for (const r of this.remotes.values()) {
      const buf = r.buf;
      if (buf.length === 0) continue;
      const target = now - DELAY;
      let a = buf[0], b = buf[buf.length - 1];
      for (let i = 0; i < buf.length - 1; i++) {
        if (buf[i].t <= target && buf[i + 1].t >= target) { a = buf[i]; b = buf[i + 1]; break; }
      }
      const span = Math.max(1, b.t - a.t);
      const k = Math.max(0, Math.min(1, (target - a.t) / span));
      if (a.pos && b.pos) {
        r.vis.group.position.set(
          a.pos[0] + (b.pos[0] - a.pos[0]) * k,
          a.pos[1] + (b.pos[1] - a.pos[1]) * k,
          a.pos[2] + (b.pos[2] - a.pos[2]) * k
        );
      }
      if (a.q && b.q) {
        const qa = new THREE.Quaternion(...a.q), qb = new THREE.Quaternion(...b.q);
        r.vis.group.quaternion.copy(qa.slerp(qb, k));
      }
      r.vis.flame.visible = !!(r.data && r.data.boost);
      if (r.data && r.data.drift) {
        const p = r.vis.group.position;
        this.effects.spawn([p.x, p.y, p.z], [0, 2, 0], COLORS.drift, 0.3, 1.0);
      }
      r.sprite.quaternion.copy(this.camera.quaternion);
    }
  }

  _updateBolts(dt) {
    for (const [boltId, info] of this.boltTargets) {
      let targetPos = null;
      if (info.targetId === this.net.id) {
        targetPos = this.car.worldPos;
      } else {
        const r = this.remotes.get(info.targetId);
        if (r) targetPos = r.vis.group.position.toArray();
      }
      if (!targetPos) {
        // no target: fly straight-ish forward from owner — just fizzle via server timeout
        continue;
      }
      const remaining = this.effects.moveBoltToward(boltId, targetPos, dt);
      // owner's client adjudicates the hit
      if (remaining !== null && remaining < 2.2 && info.owner === this.net.id) {
        this.net.send({ t: MSG.BOLT_HIT, boltId, targetId: info.targetId });
        this.boltTargets.delete(boltId);
      }
    }
  }

  _sendState(t) {
    if (t - this.lastSent < 50) return; // 20 Hz
    this.lastSent = t;
    if (this.phase !== PHASE.RACING) return;
    const car = this.car;
    this._ensureCarVis();
    const q = this.carVis.group.quaternion;
    this.net.send({
      t: MSG.STATE,
      pos: [round2(car.worldPos[0]), round2(car.worldPos[1]), round2(car.worldPos[2])],
      q: [round3(q.x), round3(q.y), round3(q.z), round3(q.w)],
      roadId: car.roadId,
      s: round2(car.s), l: round2(car.l),
      speed: round2(car.speed),
      progress: round2(car.progress),
      air: car.airborne, drift: car.drifting, boost: car.boosting,
    });
  }

  _updateHud() {
    // live standing: me vs snapshot progresses
    let ahead = 0, total = 1;
    const meProg = this.car.progress;
    const meFinished = this.finishedLocally;
    for (const [idStr, s] of Object.entries(this.snapshots)) {
      if (Number(idStr) === this.net.id) continue;
      total++;
      if (s.finished && !meFinished) ahead++;
      else if (!s.finished && !meFinished && (s.progress || 0) > meProg) ahead++;
      else if (s.finished && meFinished && s.rank < (this.myRank || 99)) ahead++;
    }
    const others = Object.entries(this.snapshots).map(([idStr, s]) => ({
      id: Number(idStr),
      me: Number(idStr) === this.net.id,
      character: this._charOf(Number(idStr)),
      progress01: (s.progress || 0) / this.track.length,
    }));
    if (!others.some((o) => o.me)) {
      others.push({ id: this.net.id, me: true, character: this.myChar, progress01: meProg / this.track.length });
    }
    this.hud.update({
      rank: ahead + 1,
      total,
      timeMs: this.raceStartTime ? Date.now() - this.raceStartTime : 0,
      speedKmh: this.car.speed * 3.6,
      boost: this.car.boostMeter,
      progress01: meProg / this.track.length,
      others,
    });
  }

  _resize() {
    const w = window.innerWidth, h = window.innerHeight;
    this.renderer.setSize(w, h);
    this.composer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }
}

function buildSky() {
  const g = new THREE.Group();
  const geo = new THREE.SphereGeometry(2100, 24, 16);
  const colTop = new THREE.Color(0x1d1546);
  const colMid = new THREE.Color(0xb0447c);
  const colBot = new THREE.Color(0xff9e5e);
  const pos = geo.attributes.position;
  const cols = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const y = Math.max(0, Math.min(1, pos.getY(i) / 2100 * 0.9 + 0.42));
    const c = y < 0.5
      ? colBot.clone().lerp(colMid, y * 2)
      : colMid.clone().lerp(colTop, (y - 0.5) * 2);
    cols[i * 3] = c.r; cols[i * 3 + 1] = c.g; cols[i * 3 + 2] = c.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  g.add(new THREE.Mesh(geo, new THREE.MeshBasicMaterial({
    vertexColors: true, side: THREE.BackSide, fog: false, depthWrite: false,
  })));
  // low sun disc on the horizon — bloom turns it into a glow
  const sun = new THREE.Mesh(
    new THREE.CircleGeometry(150, 32),
    new THREE.MeshBasicMaterial({ color: 0xffe0b0, fog: false, depthWrite: false })
  );
  sun.position.set(1050, 240, 700).normalize().multiplyScalar(1950);
  sun.lookAt(0, 0, 0);
  g.add(sun);
  return g;
}

const round2 = (x) => Math.round(x * 100) / 100;
const round3 = (x) => Math.round(x * 1000) / 1000;
