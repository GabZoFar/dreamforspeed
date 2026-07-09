// Chase camera: sits behind the car along its facing, aligned to the surface
// normal so wall rides feel natural; FOV kicks with speed and boost.
import * as THREE from 'three';

export class ChaseCamera {
  constructor(camera) {
    this.camera = camera;
    this.pos = new THREE.Vector3();
    this.up = new THREE.Vector3(0, 1, 0);
    this.look = new THREE.Vector3();
    this.init = false;
    this.shake = 0;
  }

  addShake(amount) { this.shake = Math.min(1, this.shake + amount); }

  update(dt, car) {
    const p = new THREE.Vector3().fromArray(car.worldPos);
    const f = new THREE.Vector3().fromArray(car.worldForward);
    const n = new THREE.Vector3().fromArray(car.worldUp);

    const speed = car.speed;
    const dist = 9.5 + speed * 0.05;
    const height = 3.4;

    const desired = p.clone().addScaledVector(f, -dist).addScaledVector(n, height);
    const desiredUp = n.clone().lerp(new THREE.Vector3(0, 1, 0), 0.25).normalize();
    const lookAt = p.clone().addScaledVector(f, 7).addScaledVector(n, 1.2);

    if (!this.init) {
      this.pos.copy(desired);
      this.up.copy(desiredUp);
      this.look.copy(lookAt);
      this.init = true;
    }
    const k = 1 - Math.exp(-8 * dt);
    const ku = 1 - Math.exp(-4 * dt);
    this.pos.lerp(desired, k);
    this.up.lerp(desiredUp, ku).normalize();
    this.look.lerp(lookAt, 1 - Math.exp(-14 * dt));

    // shake
    this.shake = Math.max(0, this.shake - dt * 2.5);
    const sh = this.shake * this.shake;
    const jitter = new THREE.Vector3(
      (Math.random() - 0.5) * sh, (Math.random() - 0.5) * sh, (Math.random() - 0.5) * sh
    );

    this.camera.position.copy(this.pos).add(jitter);
    this.camera.up.copy(this.up);
    this.camera.lookAt(this.look);

    const targetFov = 62 + Math.min(26, speed * 0.32) + (car.boosting ? 8 : 0);
    this.camera.fov += (targetFov - this.camera.fov) * Math.min(1, 6 * dt);
    this.camera.updateProjectionMatrix();
  }

  // menu orbit view around a point
  orbit(dt, center, time) {
    const r = 40;
    const target = new THREE.Vector3(
      center[0] + Math.cos(time * 0.15) * r,
      center[1] + 16,
      center[2] + Math.sin(time * 0.15) * r
    );
    if (!this.init) { this.camera.position.copy(target); this.init = true; }
    this.camera.position.lerp(target, 1 - Math.exp(-2 * dt));
    this.camera.up.set(0, 1, 0);
    this.camera.lookAt(center[0], center[1], center[2]);
    if (this.camera.fov !== 62) { this.camera.fov = 62; this.camera.updateProjectionMatrix(); }
  }
}
