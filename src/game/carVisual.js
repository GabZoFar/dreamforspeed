// Low-poly hover-speeder + rider, built from primitives (no assets).
import * as THREE from 'three';
import { characterById } from '../../shared/characters.js';

export function buildCarVisual(characterId) {
  const ch = characterById(characterId);
  const group = new THREE.Group();       // world transform
  const lean = new THREE.Group();        // banking/spin animations
  group.add(lean);

  const carMat = new THREE.MeshPhysicalMaterial({
    color: ch.car, roughness: 0.28, metalness: 0.55,
    clearcoat: 0.9, clearcoatRoughness: 0.25, flatShading: true,
  });
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x1a2030, roughness: 0.6, metalness: 0.3, flatShading: true });
  const accentMat = new THREE.MeshStandardMaterial({ color: ch.accent, emissive: ch.accent, emissiveIntensity: 1.1, flatShading: true });

  // hull
  const hull = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.55, 4.2), carMat);
  hull.position.y = 0.45;
  lean.add(hull);
  const nose = new THREE.Mesh(new THREE.ConeGeometry(0.95, 1.6, 4), carMat);
  nose.rotation.x = -Math.PI / 2;
  nose.rotation.y = Math.PI / 4;
  nose.scale.set(1.15, 1, 0.55);
  nose.position.set(0, 0.45, -2.8);
  lean.add(nose);
  // side pods
  for (const side of [-1, 1]) {
    const pod = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.42, 2.4), darkMat);
    pod.position.set(side * 1.25, 0.35, 0.4);
    lean.add(pod);
    const fin = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.5, 1.2), accentMat);
    fin.position.set(side * 1.25, 0.75, 1.2);
    fin.rotation.x = -0.25;
    lean.add(fin);
  }
  // rear wing
  const wing = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.12, 0.6), accentMat);
  wing.position.set(0, 1.0, 1.9);
  lean.add(wing);
  for (const side of [-1, 1]) {
    const strut = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.5, 0.3), darkMat);
    strut.position.set(side * 0.9, 0.75, 1.9);
    lean.add(strut);
  }
  // engine glow (booster)
  const glowMat = new THREE.MeshBasicMaterial({ color: 0x27e2ff, transparent: true, opacity: 0.9 });
  const engine = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.44, 0.4, 8), darkMat);
  engine.rotation.x = Math.PI / 2;
  engine.position.set(0, 0.5, 2.15);
  lean.add(engine);
  const flame = new THREE.Mesh(new THREE.ConeGeometry(0.32, 1.4, 8), glowMat);
  flame.rotation.x = Math.PI / 2;
  flame.position.set(0, 0.5, 3.0);
  flame.visible = false;
  lean.add(flame);

  // hover pads underneath
  for (const [x, z] of [[-0.9, -1.4], [0.9, -1.4], [-0.9, 1.5], [0.9, 1.5]]) {
    const pad = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.3, 0.22, 8), accentMat);
    pad.position.set(x, 0.1, z);
    lean.add(pad);
  }

  // rider
  const rider = buildRider(ch);
  rider.position.set(0, 0.75, 0.2);
  lean.add(rider);

  // name sprite anchor
  const anchor = new THREE.Object3D();
  anchor.position.set(0, 2.4, 0);
  group.add(anchor);

  // stasis tint overlay
  const tint = new THREE.Mesh(
    new THREE.BoxGeometry(2.6, 1.6, 4.6),
    new THREE.MeshBasicMaterial({ color: 0x4db8ff, transparent: true, opacity: 0.0, depthWrite: false })
  );
  tint.position.y = 0.8;
  lean.add(tint);

  // underglow — bloom picks this up as a hover halo
  const glow = new THREE.Mesh(
    new THREE.PlaneGeometry(3.2, 5.2),
    new THREE.MeshBasicMaterial({
      color: ch.accent, transparent: true, opacity: 0.28,
      blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
    })
  );
  glow.rotation.x = -Math.PI / 2;
  glow.position.y = -0.12;
  lean.add(glow);

  // shadows from every solid part
  lean.traverse((o) => {
    if (o.isMesh && o !== tint && o !== glow && o !== flame) o.castShadow = true;
  });

  return { group, lean, flame, tint, anchor, rider, ch };
}

function buildRider(ch) {
  const g = new THREE.Group();
  const bodyMat = new THREE.MeshStandardMaterial({ color: ch.color, roughness: 0.7, flatShading: true });
  const accMat = new THREE.MeshStandardMaterial({ color: ch.accent, roughness: 0.6, flatShading: true });
  const eyeMat = new THREE.MeshBasicMaterial({ color: 0x111111 });

  const body = new THREE.Mesh(new THREE.SphereGeometry(0.42, 10, 8), bodyMat);
  body.scale.set(1, 1.15, 0.9);
  body.position.y = 0.3;
  g.add(body);
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.34, 10, 8), bodyMat);
  head.position.y = 0.95;
  g.add(head);
  // eyes
  for (const side of [-1, 1]) {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.055, 6, 6), eyeMat);
    eye.position.set(side * 0.13, 1.0, -0.28);
    g.add(eye);
  }
  // muzzle/belly accent
  const belly = new THREE.Mesh(new THREE.SphereGeometry(0.28, 8, 6), accMat);
  belly.scale.set(0.8, 1, 0.5);
  belly.position.set(0, 0.32, -0.22);
  g.add(belly);

  switch (ch.species) {
    case 'fox': {
      for (const side of [-1, 1]) {
        const ear = new THREE.Mesh(new THREE.ConeGeometry(0.13, 0.35, 4), bodyMat);
        ear.position.set(side * 0.2, 1.32, 0);
        g.add(ear);
      }
      const tail = new THREE.Mesh(new THREE.ConeGeometry(0.16, 0.7, 6), accMat);
      tail.position.set(0, 0.35, 0.55);
      tail.rotation.x = 1.2;
      g.add(tail);
      break;
    }
    case 'penguin': {
      const beak = new THREE.Mesh(new THREE.ConeGeometry(0.09, 0.28, 4), accMat);
      beak.rotation.x = -Math.PI / 2;
      beak.position.set(0, 0.95, -0.4);
      g.add(beak);
      for (const side of [-1, 1]) {
        const wing2 = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.5, 0.28), bodyMat);
        wing2.position.set(side * 0.45, 0.35, 0);
        wing2.rotation.z = side * 0.35;
        g.add(wing2);
      }
      break;
    }
    case 'robot': {
      head.geometry = new THREE.BoxGeometry(0.55, 0.5, 0.5);
      const ant = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.35, 4), accMat);
      ant.position.y = 1.4;
      g.add(ant);
      const tip = new THREE.Mesh(new THREE.SphereGeometry(0.07, 6, 6), new THREE.MeshBasicMaterial({ color: ch.accent }));
      tip.position.y = 1.6;
      g.add(tip);
      break;
    }
    case 'cat': {
      for (const side of [-1, 1]) {
        const ear = new THREE.Mesh(new THREE.ConeGeometry(0.12, 0.28, 4), bodyMat);
        ear.position.set(side * 0.19, 1.28, 0);
        g.add(ear);
      }
      const tail = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.09, 0.8, 6), bodyMat);
      tail.position.set(0.15, 0.4, 0.5);
      tail.rotation.x = 1.0;
      g.add(tail);
      break;
    }
    case 'gecko': {
      head.scale.set(1.2, 0.8, 1.15);
      const tail = new THREE.Mesh(new THREE.ConeGeometry(0.14, 0.9, 6), bodyMat);
      tail.position.set(0, 0.3, 0.6);
      tail.rotation.x = 1.35;
      g.add(tail);
      for (const side of [-1, 1]) {
        const eye = new THREE.Mesh(new THREE.SphereGeometry(0.1, 6, 6), accMat);
        eye.position.set(side * 0.28, 1.12, -0.12);
        g.add(eye);
      }
      break;
    }
    case 'dino': {
      for (let i = 0; i < 3; i++) {
        const spike = new THREE.Mesh(new THREE.ConeGeometry(0.1, 0.25, 4), accMat);
        spike.position.set(0, 1.25 - i * 0.28, 0.15 + i * 0.12);
        spike.rotation.x = 0.5;
        g.add(spike);
      }
      const snout = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.2, 0.3), bodyMat);
      snout.position.set(0, 0.88, -0.38);
      g.add(snout);
      break;
    }
  }
  return g;
}

// Floating name label (canvas sprite)
export function buildNameSprite(name, color = '#ffffff') {
  const canvas = document.createElement('canvas');
  canvas.width = 256; canvas.height = 64;
  const ctx = canvas.getContext('2d');
  ctx.font = '900 34px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = 'rgba(8,12,24,0.55)';
  const w = Math.min(240, ctx.measureText(name).width + 30);
  roundRect(ctx, 128 - w / 2, 8, w, 48, 12);
  ctx.fill();
  ctx.fillStyle = color;
  ctx.fillText(name, 128, 33);
  const tex = new THREE.CanvasTexture(canvas);
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true }));
  sprite.scale.set(6, 1.5, 1);
  return sprite;
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
