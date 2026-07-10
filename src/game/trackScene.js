// Builds the visible world: road ribbons (with halfpipe walls), skirts, glowing
// edge strips, checkpoint rings, item boxes, and the canyon environment
// (displaced terrain, pine forests, rock spires, crystals). All scenery is
// placed with a road-clearance check so nothing ever intrudes on the circuit.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { profileAt, maxL, frameAt, surfaceAt } from '../../shared/trackMath.js';

const C = {
  deck: new THREE.Color(0x3a4266),
  deckLight: new THREE.Color(0x454e78),
  stripe: new THREE.Color(0xe8ecff),
  stripeAlt: new THREE.Color(0xff7a4d),
  wall: new THREE.Color(0x574d70),
  boost: new THREE.Color(0x27e2ff),
  skirt: new THREE.Color(0x2c2547),
  branch: new THREE.Color(0x4a3b63),
};

export function buildTrackScene(track) {
  const group = new THREE.Group();
  const dynamic = { boxes: new Map(), rings: [], time: 0 };

  for (const id of Object.keys(track.roads)) {
    const road = track.roads[id];
    group.add(buildRoadMesh(road, id !== 'main'));
    group.add(buildSkirt(road));
    group.add(buildEdgeStrips(road, id !== 'main'));
  }

  // Checkpoint rings on the main road
  const main = track.roads.main;
  for (let i = 0; i < track.checkpoints.length; i++) {
    const ring = buildRing(main, track.checkpoints[i], 0x2de1c2);
    group.add(ring);
    dynamic.rings.push(ring);
  }
  group.add(buildArch(main, track.startS + 6, 0x2de1c2));
  group.add(buildArch(main, track.finishS, 0xffd166));

  // Item boxes: spinning "?" crates, unmistakably pickups
  const boxGeo = new THREE.BoxGeometry(1.9, 1.9, 1.9);
  const qTex = questionTexture();
  for (const b of track.itemBoxes) {
    const surf = surfaceAt(track.roads[b.roadId], b.s, b.l);
    const mat = new THREE.MeshStandardMaterial({
      map: qTex, emissive: 0xa64dff, emissiveIntensity: 0.55, emissiveMap: qTex,
      metalness: 0.2, roughness: 0.3, transparent: true, opacity: 0.96,
    });
    const mesh = new THREE.Mesh(boxGeo, mat);
    mesh.position.fromArray(surf.pos).addScaledVector(new THREE.Vector3().fromArray(surf.n), 1.6);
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
    vertexColors: true, roughness: 0.8, metalness: 0.08, side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true;
  return mesh;
}

// Thin glowing ribbons along both drivable edges — Wipeout-style track lighting.
function buildEdgeStrips(road, isBranch) {
  const sm = road.samples;
  const pos = [], idx = [];
  const color = isBranch ? 0xd98a3c : 0x2fc9ab;
  let prev = null;
  for (let i = 0; i < sm.length; i += 2) {
    const a = sm[i];
    const verts = [];
    for (const side of [-1, 1]) {
      const lim = a.width / 2 + ((side > 0 ? a.rR : a.rL) > 0.01 ? (side > 0 ? a.rR : a.rL) * 1.9 : 0);
      for (const off of [0.85, 0.15]) {
        const prof = profileAt(a.width, a.rL, a.rR, side * (lim - off));
        verts.push(pos.length / 3);
        pos.push(
          a.pos[0] + a.B[0] * prof.off[0] + a.N[0] * (prof.off[1] + 0.09),
          a.pos[1] + a.B[1] * prof.off[0] + a.N[1] * (prof.off[1] + 0.09) + 0.0,
          a.pos[2] + a.B[2] * prof.off[0] + a.N[2] * (prof.off[1] + 0.09)
        );
      }
    }
    if (prev && !a.gap && !sm[Math.max(0, i - 2)].gap) {
      for (let e = 0; e < 2; e++) {
        const [a0, b0] = [prev[e * 2], prev[e * 2 + 1]];
        const [a1, b1] = [verts[e * 2], verts[e * 2 + 1]];
        idx.push(a0, b0, a1, a1, b0, b1);
      }
    }
    prev = verts;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(idx);
  const mat = new THREE.MeshBasicMaterial({
    color, side: THREE.DoubleSide, transparent: true, opacity: 0.85,
  });
  return new THREE.Mesh(geo, mat);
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
    color, emissive: color, emissiveIntensity: 2.0, transparent: true, opacity: 0.85,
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

function buildArch(road, s, color) {
  const fr = frameAt(road, s);
  const g = new THREE.Group();
  const B = new THREE.Vector3().fromArray(fr.B);
  const N = new THREE.Vector3().fromArray(fr.N);
  const base = new THREE.Vector3().fromArray(fr.pos);
  const half = fr.width / 2 + 1;
  const mat = new THREE.MeshStandardMaterial({ color: 0x222a44, roughness: 0.6 });
  const glow = new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 2.2 });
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

// ─────────────────────────────────────────────────────────────────────────────
// Environment
// ─────────────────────────────────────────────────────────────────────────────

function buildEnvironment(track) {
  const g = new THREE.Group();
  const rand = mulberry32(1234);

  // Flat list of road points for scenery clearance tests
  const roadPts = [];
  let minY = Infinity;
  for (const id of Object.keys(track.roads)) {
    for (const s of track.roads[id].samples) {
      roadPts.push({ x: s.pos[0], y: s.pos[1], z: s.pos[2], r: s.width / 2 + Math.max(s.rL, s.rR) * 1.9 });
      minY = Math.min(minY, s.pos[1]);
    }
  }
  // clearance: horizontal distance from every road point (margin must include
  // the scenery's own footprint radius); scenery far below a road is allowed
  const clearOf = (x, z, margin, topY) => {
    for (const p of roadPts) {
      const dx = x - p.x, dz = z - p.z;
      if (dx * dx + dz * dz < (p.r + margin) ** 2) {
        if (topY === undefined || topY > p.y - 35) return false;
      }
    }
    return true;
  };

  const bounds = getBounds(track.roads.main);
  const floorY = minY - 65;

  // ── Terrain: displaced canyon floor with height-based coloring
  const size = bounds.size * 2.6;
  const seg = 110;
  const terrGeo = new THREE.PlaneGeometry(size, size, seg, seg);
  terrGeo.rotateX(-Math.PI / 2);
  const tp = terrGeo.attributes.position;
  const tCol = new Float32Array(tp.count * 3);
  const sand = new THREE.Color(0x3a2f52);
  const rockLow = new THREE.Color(0x4c3b63);
  const rockHigh = new THREE.Color(0x76537a);
  const noise = makeNoise2D(rand);
  for (let i = 0; i < tp.count; i++) {
    const x = tp.getX(i) + bounds.cx, z = tp.getZ(i) + bounds.cz;
    let h =
      noise(x * 0.004, z * 0.004) * 18 +
      noise(x * 0.012, z * 0.012) * 7 +
      noise(x * 0.045, z * 0.045) * 2;
    tp.setX(i, x);
    tp.setZ(i, z);
    tp.setY(i, floorY + h);
    const k = Math.max(0, Math.min(1, (h + 20) / 45));
    const c = sand.clone().lerp(rockLow, k).lerp(rockHigh, Math.max(0, k - 0.55));
    tCol[i * 3] = c.r; tCol[i * 3 + 1] = c.g; tCol[i * 3 + 2] = c.b;
  }
  terrGeo.setAttribute('color', new THREE.BufferAttribute(tCol, 3));
  terrGeo.computeVertexNormals();
  const terrain = new THREE.Mesh(terrGeo, new THREE.MeshStandardMaterial({
    vertexColors: true, roughness: 1, flatShading: true,
  }));
  terrain.receiveShadow = true;
  g.add(terrain);

  // ── Distant mountain silhouettes (a ring well outside the course)
  const mountains = [];
  for (let i = 0; i < 42; i++) {
    const a = (i / 42) * Math.PI * 2;
    const dist = bounds.size * (1.15 + rand() * 0.3);
    const h = 120 + rand() * 220;
    const geo = new THREE.ConeGeometry(60 + rand() * 90, h, 5);
    geo.translate(bounds.cx + Math.cos(a) * dist, floorY + h / 2, bounds.cz + Math.sin(a) * dist);
    geo.rotateY(rand() * Math.PI);
    mountains.push(colorize(geo, new THREE.Color(0x2a1d4d).lerp(new THREE.Color(0x4a2f67), rand())));
  }
  g.add(staticMesh(mergeGeometries(mountains), { flatShading: true }));

  // ── Rock spires: displaced cones rising from the terrain near (never on) the track
  const rockGeos = [];
  const rockPalette = [new THREE.Color(0x6b4a85), new THREE.Color(0x8a5570), new THREE.Color(0x4a3d70)];
  const main = track.roads.main;
  for (let i = 0; i < main.samples.length; i += 10) {
    const smp = main.samples[i];
    for (let j = 0; j < 2; j++) {
      const side = rand() > 0.5 ? 1 : -1;
      const dist = 50 + rand() * 150;
      const x = smp.pos[0] + smp.B[0] * side * dist + (rand() - 0.5) * 70;
      const z = smp.pos[2] + smp.B[2] * side * dist + (rand() - 0.5) * 70;
      const h = 28 + rand() * 85;
      const radius = 9 + rand() * 22;
      const baseY = smp.pos[1] - 55 - rand() * 20;
      const topY = Math.max(floorY, baseY) + h;
      // clearance must include the spire's own footprint (plus displacement slack)
      if (!clearOf(x, z, radius * 1.25 + 10, topY)) continue;
      const geo = new THREE.ConeGeometry(radius, h, 6, 3);
      displace(geo, rand, 0.16);
      geo.rotateY(rand() * Math.PI);
      geo.translate(x, Math.max(floorY, baseY) + h / 2 - 5, z);
      rockGeos.push(colorize(geo, rockPalette[Math.floor(rand() * 3)].clone().offsetHSL(0, 0, (rand() - 0.5) * 0.06)));
    }
  }
  const rocks = staticMesh(mergeGeometries(rockGeos), { flatShading: true });
  rocks.castShadow = true;
  g.add(rocks);

  // ── Pine forest: stylized trees on the terrain, clear of every road
  const treeGeos = [];
  const trunkCol = new THREE.Color(0x4a3345);
  const pineCols = [new THREE.Color(0x1e5f63), new THREE.Color(0x2a7f6a), new THREE.Color(0x1b4b5e)];
  let planted = 0;
  for (let tries = 0; tries < 2600 && planted < 420; tries++) {
    const i = Math.floor(rand() * main.samples.length);
    const smp = main.samples[i];
    const side = rand() > 0.5 ? 1 : -1;
    const dist = 26 + rand() * 130;
    const x = smp.pos[0] + smp.B[0] * side * dist + (rand() - 0.5) * 50;
    const z = smp.pos[2] + smp.B[2] * side * dist + (rand() - 0.5) * 50;
    // ground height from the same noise the terrain used
    const h =
      noise(x * 0.004, z * 0.004) * 18 +
      noise(x * 0.012, z * 0.012) * 7 +
      noise(x * 0.045, z * 0.045) * 2;
    const groundY = floorY + h;
    // trees only well below the road deck or far to the side; include canopy radius
    const scale = 0.8 + rand() * 1.7;
    const topY = groundY + 11 * scale;
    if (!clearOf(x, z, 3.4 * scale + 9, topY)) continue;
    planted++;
    const trunk = new THREE.CylinderGeometry(0.45 * scale, 0.7 * scale, 4 * scale, 5);
    trunk.translate(x, groundY + 2 * scale, z);
    treeGeos.push(colorize(trunk, trunkCol));
    const col = pineCols[Math.floor(rand() * 3)].clone().offsetHSL(0, 0, (rand() - 0.5) * 0.05);
    for (let tier = 0; tier < 3; tier++) {
      const tr = (3.4 - tier * 0.9) * scale;
      const th = 3.6 * scale;
      const cone = new THREE.ConeGeometry(tr, th, 6);
      cone.translate(x, groundY + (3.2 + tier * 2.4) * scale, z);
      treeGeos.push(colorize(cone, col));
    }
  }
  const forest = staticMesh(mergeGeometries(treeGeos), { flatShading: true });
  forest.castShadow = true;
  g.add(forest);

  // ── Crystals: glowing landmarks at the shortcut splits and landings
  const crystalSpots = [];
  for (const id of ['shortcutA', 'shortcutB']) {
    const b = track.roads[id];
    for (const s of [10, b.length * 0.5, b.length - 15]) {
      const fr = frameAt(b, Math.max(0, Math.min(b.length - 1, s)));
      for (const side of [-1, 1]) {
        crystalSpots.push({
          x: fr.pos[0] + fr.B[0] * side * (fr.width / 2 + 4),
          y: fr.pos[1],
          z: fr.pos[2] + fr.B[2] * side * (fr.width / 2 + 4),
        });
      }
    }
  }
  const crystalGeos = [];
  for (const spot of crystalSpots) {
    for (let i = 0; i < 3; i++) {
      const cg = new THREE.OctahedronGeometry(0.7 + rand() * 1.2);
      cg.scale(1, 2.2 + rand(), 1);
      cg.rotateZ((rand() - 0.5) * 0.5);
      cg.rotateY(rand() * Math.PI);
      cg.translate(spot.x + (rand() - 0.5) * 3, spot.y + 1 + rand(), spot.z + (rand() - 0.5) * 3);
      crystalGeos.push(cg);
    }
  }
  const crystals = new THREE.Mesh(
    mergeGeometries(crystalGeos),
    new THREE.MeshStandardMaterial({
      color: 0x7be8ff, emissive: 0x38d7ff, emissiveIntensity: 2.4,
      roughness: 0.2, metalness: 0.1, transparent: true, opacity: 0.92,
    })
  );
  g.add(crystals);

  // ── Clouds
  const cloudMat = new THREE.MeshBasicMaterial({ color: 0xffd9c9, transparent: true, opacity: 0.35, fog: false });
  for (let i = 0; i < 26; i++) {
    const cl = new THREE.Mesh(new THREE.BoxGeometry(40 + rand() * 80, 4, 18 + rand() * 36), cloudMat);
    cl.position.set(
      bounds.cx + (rand() - 0.5) * bounds.size * 2.2,
      90 + rand() * 160,
      bounds.cz + (rand() - 0.5) * bounds.size * 2.2
    );
    g.add(cl);
  }
  return g;
}

function questionTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const ctx = c.getContext('2d');
  const grad = ctx.createLinearGradient(0, 0, 128, 128);
  grad.addColorStop(0, '#7a2dff');
  grad.addColorStop(1, '#b84dff');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);
  ctx.strokeStyle = 'rgba(255,255,255,0.85)';
  ctx.lineWidth = 7;
  ctx.strokeRect(6, 6, 116, 116);
  ctx.fillStyle = '#ffffff';
  ctx.font = '900 86px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('?', 64, 70);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function colorize(geo, color) {
  const n = geo.attributes.position.count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    arr[i * 3] = color.r; arr[i * 3 + 1] = color.g; arr[i * 3 + 2] = color.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return geo.toNonIndexed();
}

function staticMesh(geo, opts = {}) {
  geo.computeVertexNormals();
  return new THREE.Mesh(geo, new THREE.MeshStandardMaterial({
    vertexColors: true, roughness: 0.95, ...opts,
  }));
}

function displace(geo, rand, amount) {
  const p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const k = 1 + (rand() - 0.5) * amount * 2;
    p.setX(i, p.getX(i) * k);
    p.setZ(i, p.getZ(i) * k);
  }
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

// Value-noise with smooth interpolation — good enough for terrain
function makeNoise2D(rand) {
  const size = 64;
  const grid = new Float32Array(size * size);
  for (let i = 0; i < grid.length; i++) grid[i] = rand() * 2 - 1;
  const at = (ix, iz) => grid[((iz % size + size) % size) * size + ((ix % size + size) % size)];
  const fade = (t) => t * t * (3 - 2 * t);
  return (x, z) => {
    const ix = Math.floor(x), iz = Math.floor(z);
    const fx = fade(x - ix), fz = fade(z - iz);
    const a = at(ix, iz), b = at(ix + 1, iz), c = at(ix, iz + 1), d = at(ix + 1, iz + 1);
    return a + (b - a) * fx + (c - a) * fz + (a - b - c + d) * fx * fz;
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
    r.material.emissiveIntensity = 1.6 + Math.sin(t * 3) * 0.6;
  }
}
