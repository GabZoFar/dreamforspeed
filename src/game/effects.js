// Particles + one-shot effect meshes (boost flames, drift sparks, shockwaves,
// bolts, mines, pickup bursts). One pooled Points cloud handles all particles.
import * as THREE from 'three';

const MAX = 900;

export class Effects {
  constructor(scene) {
    this.scene = scene;
    this.parts = [];
    const geo = new THREE.BufferGeometry();
    this.positions = new Float32Array(MAX * 3);
    this.colors = new Float32Array(MAX * 3);
    this.sizesA = new Float32Array(MAX);
    geo.setAttribute('position', new THREE.BufferAttribute(this.positions, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(this.colors, 3));
    this.points = new THREE.Points(geo, new THREE.PointsMaterial({
      size: 0.55, vertexColors: true, transparent: true, opacity: 0.95,
      depthWrite: false, blending: THREE.AdditiveBlending, sizeAttenuation: true,
    }));
    this.points.frustumCulled = false;
    scene.add(this.points);
    this.rings = [];
    this.bolts = new Map();
    this.mines = new Map();
    this._tmp = new THREE.Vector3();
  }

  spawn(pos, vel, color, life = 0.6, spread = 0.6) {
    if (this.parts.length >= MAX) this.parts.shift();
    this.parts.push({
      p: [pos[0] + (Math.random() - 0.5) * spread, pos[1] + (Math.random() - 0.5) * spread, pos[2] + (Math.random() - 0.5) * spread],
      v: [vel[0] + (Math.random() - 0.5) * 3, vel[1] + (Math.random() - 0.5) * 3, vel[2] + (Math.random() - 0.5) * 3],
      c: color, life, t: 0,
    });
  }

  burst(pos, color, count = 24, power = 9, life = 0.8) {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2, b = Math.random() * Math.PI - Math.PI / 2;
      this.spawn(pos, [
        Math.cos(a) * Math.cos(b) * power * Math.random(),
        Math.sin(b) * power * Math.random() + 2,
        Math.sin(a) * Math.cos(b) * power * Math.random(),
      ], color, life * (0.6 + Math.random() * 0.6), 0.4);
    }
  }

  shockwave(pos, color = 0xffb347, maxR = 20) {
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(1, 0.35, 8, 40),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.9 })
    );
    ring.position.fromArray(pos);
    ring.rotation.x = Math.PI / 2;
    this.scene.add(ring);
    this.rings.push({ mesh: ring, t: 0, maxR });
    this.burst(pos, new THREE.Color(color), 30, 14, 0.9);
  }

  addBolt(id, from, color = 0xff5e62) {
    const m = new THREE.Mesh(
      new THREE.SphereGeometry(0.45, 8, 8),
      new THREE.MeshBasicMaterial({ color })
    );
    m.position.fromArray(from);
    this.scene.add(m);
    this.bolts.set(id, { mesh: m, pos: from.slice(), speed: 75 });
  }
  moveBoltToward(id, target, dt) {
    const b = this.bolts.get(id);
    if (!b) return null;
    const d = [target[0] - b.pos[0], target[1] + 0.8 - b.pos[1], target[2] - b.pos[2]];
    const len = Math.hypot(d[0], d[1], d[2]) || 1;
    const step = Math.min(len, b.speed * dt);
    for (let i = 0; i < 3; i++) b.pos[i] += (d[i] / len) * step;
    b.mesh.position.fromArray(b.pos);
    this.spawn(b.pos, [0, 0, 0], new THREE.Color(0xff5e62), 0.35, 0.2);
    return len - step;
  }
  removeBolt(id, explode = false) {
    const b = this.bolts.get(id);
    if (!b) return;
    if (explode) this.burst(b.pos, new THREE.Color(0xff5e62), 20, 10, 0.7);
    this.scene.remove(b.mesh);
    this.bolts.delete(id);
  }

  addMine(id, pos) {
    const g = new THREE.Group();
    const body = new THREE.Mesh(
      new THREE.SphereGeometry(0.55, 8, 6),
      new THREE.MeshStandardMaterial({ color: 0x30354a, roughness: 0.5 })
    );
    g.add(body);
    const light = new THREE.Mesh(
      new THREE.SphereGeometry(0.16, 6, 6),
      new THREE.MeshBasicMaterial({ color: 0xff2a2a })
    );
    light.position.y = 0.5;
    g.add(light);
    for (let i = 0; i < 6; i++) {
      const spike = new THREE.Mesh(new THREE.ConeGeometry(0.08, 0.35, 4),
        new THREE.MeshStandardMaterial({ color: 0x556, roughness: 0.6 }));
      const a = (i / 6) * Math.PI * 2;
      spike.position.set(Math.cos(a) * 0.5, 0, Math.sin(a) * 0.5);
      spike.rotation.z = -Math.PI / 2;
      spike.rotation.y = -a;
      g.add(spike);
    }
    g.position.fromArray(pos);
    this.scene.add(g);
    this.mines.set(id, { mesh: g, light, pos });
  }
  removeMine(id, exploded) {
    const m = this.mines.get(id);
    if (!m) return;
    if (exploded) this.shockwave(m.pos, 0xff5e62, 7);
    this.scene.remove(m.mesh);
    this.mines.delete(id);
  }

  update(dt, time) {
    // particles
    let n = 0;
    for (let i = this.parts.length - 1; i >= 0; i--) {
      const p = this.parts[i];
      p.t += dt;
      if (p.t >= p.life) { this.parts.splice(i, 1); continue; }
      p.v[1] -= 6 * dt;
      p.p[0] += p.v[0] * dt; p.p[1] += p.v[1] * dt; p.p[2] += p.v[2] * dt;
    }
    for (const p of this.parts) {
      const fade = 1 - p.t / p.life;
      this.positions[n * 3] = p.p[0];
      this.positions[n * 3 + 1] = p.p[1];
      this.positions[n * 3 + 2] = p.p[2];
      this.colors[n * 3] = p.c.r * fade;
      this.colors[n * 3 + 1] = p.c.g * fade;
      this.colors[n * 3 + 2] = p.c.b * fade;
      n++;
    }
    // hide the rest far away
    for (let i = n; i < MAX; i++) {
      this.positions[i * 3 + 1] = -9999;
    }
    this.points.geometry.attributes.position.needsUpdate = true;
    this.points.geometry.attributes.color.needsUpdate = true;

    // rings
    for (let i = this.rings.length - 1; i >= 0; i--) {
      const r = this.rings[i];
      r.t += dt;
      const k = r.t / 0.6;
      if (k >= 1) {
        this.scene.remove(r.mesh);
        this.rings.splice(i, 1);
        continue;
      }
      const rad = 1 + k * r.maxR;
      r.mesh.scale.set(rad, rad, rad);
      r.mesh.material.opacity = 0.9 * (1 - k);
    }
    // mine blink
    for (const m of this.mines.values()) {
      m.light.material.color.setHex(Math.floor(time * 4) % 2 ? 0xff2a2a : 0x551111);
    }
  }
}

export const COLORS = {
  drift: new THREE.Color(0xffd166),
  boost: new THREE.Color(0x27e2ff),
  pad: new THREE.Color(0x27e2ff),
  pickup: new THREE.Color(0x9b5cff),
  hit: new THREE.Color(0xff5e62),
  land: new THREE.Color(0xffffff),
};
