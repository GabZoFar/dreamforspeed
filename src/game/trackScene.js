// Builds the visible world: road ribbons (with halfpipe walls), skirts,
// checkpoint rings, start/finish arches, item boxes, and the canyon environment.
import * as THREE from 'three';
import { profileAt, maxL, frameAt, surfaceAt } from '../../shared/trackMath.js';

const C = {
  deck: new THREE.Color(0x2c3350),
  deckLight: new THREE.Color(0x353d61),
  stripe: new THREE.Color(0xe8ecff),
  stripeAlt: new THREE.Color(0xff7a4d),
  wall: new THREE.Color(0x4a4160),
  boost: new THREE.Color(0x27e2ff),
  skirt: new THREE.Color(0x141828),
  branch: new THREE.Color(0x3d3050),
};

export function buildTrackScene(track) {
  const group = new THREE.Group();
  const dynamic = { boxes: new Map(), rings: [], time: 0 };

  for (const id of Object.keys(track.roads)) {
    const road = track.roads[id];
    group.add(buildRoadMesh(road, id !== 'main'));
    group.add(buildSkirt(road));
  }

  // Checkpoint rings on the main road
  const main = track.roads.main;
  for (let i = 0; i < track.checkpoints.length; i++) {
    const ring = buildRing(main, track.checkpoints[i], 0x2de1c2);
    group.add(ring);
    dynamic.rings.push(ring);
  }
  group.add(buildArch(main, track.startS + 6, 0x2de1c2, 'START'));
  group.add(buildArch(main, track.finishS, 0xffd166, 'FINISH'));

  // Item boxes
  const boxGeo = new THREE.OctahedronGeometry(1.05);
  for (const b of track.itemBoxes) {
    const surf = surfaceAt(track.roads[b.roadId], b.s, b.l);
    const mat = new THREE.MeshStandardMaterial({
      color: 0x9b5cff, emissive: 0x7a2dff, emissiveIntensity: 0.8,
      metalness: 0.3, roughness: 0.25, transparent: true, opacity: 0.95,
    });
    const mesh = new THREE.Mesh(boxGeo, mat);
    mesh.position.fromArray(surf.pos).addScaledVector(new THREE.Vector3().fromArray(surf.n), 1.3);
    group.add(mesh);
    dynamic.boxes.set(b.id, { mesh, available: true, baseY: 0 });
  }

  group.add(buildEnvironment(track));

  return { group, dynamic };
}

function buildRoadMesh(road, isBranch) {
  const sm = road.samples;
  const K = 22; // profile stations
  const pos = [], col = [], idx = [];
  const rows = [];

  for (let i = 0; i < sm.length; i++) {
    const a = sm[i];
    const row = [];
    for (let k = 0; k < K; k++) {
      const nu = (k / (K - 1)) * 2 - 1;
      const side = nu >= 0 ? 1 : -1;
      const lim = a.width / 2 + ((side > 0 ? a.rR : a.rL) > 0.01 ? (side > 0 ? a.rR : a.rL) * 1.9 : 0);
      const l = nu * lim;
      const prof = profileAt(a.width, a.rL, a.rR, l);
      const px = a.pos[0] + a.B[0] * prof.off[0] + a.N[0] * prof.off[1];
      const py = a.pos[1] + a.B[1] * prof.off[0] + a.N[1] * prof.off[1];
      const pz = a.pos[2] + a.B[2] * prof.off[0] + a.N[2] * prof.off[1];
      row.push(pos.length / 3);
      pos.push(px, py, pz);

      // color
      const half = a.width / 2;
      const onWall = Math.abs(l) > half + 0.05;
      let c;
      if (onWall) {
        c = C.wall.clone();
        c.offsetHSL(0, 0, prof.theta * 0.05);
      } else if (Math.abs(l) > half - 1.1) {
        c = (Math.floor(a.s / 6) % 2 === 0 ? C.stripe : C.stripeAlt).clone();
      } else if (a.boost) {
        c = C.boost.clone();
        // chevron-ish pulse pattern baked in
        if (Math.floor((a.s + Math.abs(l)) / 3) % 2 === 0) c.offsetHSL(0, 0, -0.18);
      } else {
        c = (isBranch ? C.branch : C.deck).clone();
        if (Math.floor(a.s / 4) % 2 === 0) c.lerp(C.deckLight, 0.35);
        // center dashes
        if (Math.abs(l) < 0.35 && Math.floor(a.s / 8) % 2 === 0) c.copy(C.stripe).multiplyScalar(0.75);
      }
      col.push(c.r, c.g, c.b);
    }
    rows.push(row);
  }

  for (let i = 0; i < sm.length - 1; i++) {
    if (sm[i].gap || sm[i + 1].gap) continue;
    for (let k = 0; k < K - 1; k++) {
      const a = rows[i][k], b = rows[i][k + 1], c2 = rows[i + 1][k], d = rows[i + 1][k + 1];
      idx.push(a, c2, b, b, c2, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true, roughness: 0.85, metalness: 0.05, side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = false;
  return mesh;
}

function buildSkirt(road) {
  const sm = road.samples;
  const pos = [], idx = [];
  const push = (p) => { pos.push(p[0], p[1], p[2]); return pos.length / 3 - 1; };
  let prev = null;
  for (let i = 0; i < sm.length; i += 2) {
    const a = sm[i];
    const edges = [];
    for (const side of [-1, 1]) {
      const lim = a.width / 2 + ((side > 0 ? a.rR : a.rL) > 0.01 ? (side > 0 ? a.rR : a.rL) * 1.9 : 0);
      const prof = profileAt(a.width, a.rL, a.rR, side * lim);
      const top = [
        a.pos[0] + a.B[0] * prof.off[0] + a.N[0] * prof.off[1],
        a.pos[1] + a.B[1] * prof.off[0] + a.N[1] * prof.off[1],
        a.pos[2] + a.B[2] * prof.off[0] + a.N[2] * prof.off[1],
      ];
      const bot = [
        top[0] - a.N[0] * 5 + (a.B[0] * -side) * 1.5,
        top[1] - a.N[1] * 5 - 1.5,
        top[2] - a.N[2] * 5 + (a.B[2] * -side) * 1.5,
      ];
      edges.push([push(top), push(bot)]);
    }
    if (prev && !a.gap && !sm[Math.max(0, i - 2)].gap) {
      for (let e = 0; e < 2; e++) {
        const [t0, b0] = prev[e], [t1, b1] = edges[e];
        idx.push(t0, b0, t1, t1, b0, b1);
      }
    }
    prev = edges;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return new THREE.Mesh(geo, new THREE.MeshStandardMaterial({
    color: C.skirt, roughness: 1, side: THREE.DoubleSide,
  }));
}

function buildRing(road, s, color) {
  const fr = frameAt(road, s);
  const r = fr.width / 2 + 2.5;
  const geo = new THREE.TorusGeometry(r, 0.45, 8, 40);
  const mat = new THREE.MeshStandardMaterial({
    color, emissive: color, emissiveIntensity: 1.2, transparent: true, opacity: 0.85,
  });
  const mesh = new THREE.Mesh(geo, mat);
  const center = new THREE.Vector3().fromArray(fr.pos).addScaledVector(new THREE.Vector3().fromArray(fr.N), r * 0.55);
  mesh.position.copy(center);
  const m = new THREE.Matrix4().makeBasis(
    new THREE.Vector3().fromArray(fr.B),
    new THREE.Vector3().fromArray(fr.N),
    new THREE.Vector3().fromArray(fr.T)
  );
  mesh.quaternion.setFromRotationMatrix(m);
  return mesh;
}

function buildArch(road, s, color, label) {
  const fr = frameAt(road, s);
  const g = new THREE.Group();
  const B = new THREE.Vector3().fromArray(fr.B);
  const N = new THREE.Vector3().fromArray(fr.N);
  const base = new THREE.Vector3().fromArray(fr.pos);
  const half = fr.width / 2 + 1;
  const mat = new THREE.MeshStandardMaterial({ color: 0x222a44, roughness: 0.6 });
  const glow = new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 1.4 });
  const poleGeo = new THREE.CylinderGeometry(0.5, 0.7, 9, 8);
  for (const side of [-1, 1]) {
    const pole = new THREE.Mesh(poleGeo, mat);
    pole.position.copy(base).addScaledVector(B, side * half).addScaledVector(N, 4.5);
    pole.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), N);
    g.add(pole);
  }
  const bar = new THREE.Mesh(new THREE.BoxGeometry(half * 2 + 1.4, 1.4, 1.2), glow);
  bar.position.copy(base).addScaledVector(N, 9);
  const m = new THREE.Matrix4().makeBasis(B, N, new THREE.Vector3().fromArray(fr.T));
  bar.quaternion.setFromRotationMatrix(m);
  g.add(bar);
  return g;
}

function buildEnvironment(track) {
  const g = new THREE.Group();
  const main = track.roads.main;
  const rand = mulberry32(1234);

  // canyon rocks & mesas along the course
  const rockMat = new THREE.MeshStandardMaterial({ color: 0x5a4a6e, roughness: 1, flatShading: true });
  const rockMat2 = new THREE.MeshStandardMaterial({ color: 0x71586b, roughness: 1, flatShading: true });
  const rockGeo = new THREE.ConeGeometry(1, 1, 6);
  const rocks = [];
  let minY = Infinity;
  for (let i = 0; i < main.samples.length; i += 6) {
    const smp = main.samples[i];
    minY = Math.min(minY, smp.pos[1]);
    for (let j = 0; j < 2; j++) {
      const side = rand() > 0.5 ? 1 : -1;
      const dist = 45 + rand() * 160;
      const h = 25 + rand() * 90;
      const r = 10 + rand() * 30;
      const p = [
        smp.pos[0] + smp.B[0] * side * dist + (rand() - 0.5) * 60,
        0, // set later relative to floor
        smp.pos[2] + smp.B[2] * side * dist + (rand() - 0.5) * 60,
      ];
      rocks.push({ p, h, r, m: rand() > 0.5 ? 0 : 1, baseY: smp.pos[1] - 60 - rand() * 30 });
    }
  }
  const floorY = minY - 70;
  for (const rk of rocks) {
    const mesh = new THREE.Mesh(rockGeo, rk.m ? rockMat2 : rockMat);
    mesh.position.set(rk.p[0], Math.max(floorY, rk.baseY) + rk.h / 2 - 4, rk.p[2]);
    mesh.scale.set(rk.r, rk.h, rk.r);
    mesh.rotation.y = rand() * Math.PI;
    g.add(mesh);
  }

  // canyon floor
  const bounds = getBounds(main);
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(bounds.size * 2.4, bounds.size * 2.4),
    new THREE.MeshStandardMaterial({ color: 0x241f36, roughness: 1 })
  );
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(bounds.cx, floorY, bounds.cz);
  g.add(floor);

  // clouds
  const cloudMat = new THREE.MeshBasicMaterial({ color: 0xdde6ff, transparent: true, opacity: 0.5 });
  for (let i = 0; i < 26; i++) {
    const cl = new THREE.Mesh(new THREE.BoxGeometry(30 + rand() * 60, 4, 16 + rand() * 30), cloudMat);
    cl.position.set(
      bounds.cx + (rand() - 0.5) * bounds.size * 2,
      80 + rand() * 140,
      bounds.cz + (rand() - 0.5) * bounds.size * 2
    );
    g.add(cl);
  }
  return g;
}

function getBounds(road) {
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const s of road.samples) {
    minX = Math.min(minX, s.pos[0]); maxX = Math.max(maxX, s.pos[0]);
    minZ = Math.min(minZ, s.pos[2]); maxZ = Math.max(maxZ, s.pos[2]);
  }
  return { cx: (minX + maxX) / 2, cz: (minZ + maxZ) / 2, size: Math.max(maxX - minX, maxZ - minZ) };
}

function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// per-frame animation of dynamic pieces
export function animateTrack(dynamic, dt) {
  dynamic.time += dt;
  const t = dynamic.time;
  for (const b of dynamic.boxes.values()) {
    if (!b.mesh.visible) continue;
    b.mesh.rotation.y += dt * 2.2;
    b.mesh.rotation.x = Math.sin(t * 1.5) * 0.3;
  }
  for (const r of dynamic.rings) {
    r.material.emissiveIntensity = 1.0 + Math.sin(t * 3) * 0.4;
  }
}
