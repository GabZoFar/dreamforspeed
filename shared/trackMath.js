// Spline-space track math shared by client (rendering + physics) and server (validation).
// A "road" is a Catmull-Rom spline swept with a cross-section profile:
//   flat deck of `width`, plus optional quarter-pipe walls (radius rL / rR) at the edges.
// Car physics live in road coordinates (s = distance along, l = arc-length across profile).

const V = {
  sub: (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],
  add: (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]],
  scale: (a, k) => [a[0] * k, a[1] * k, a[2] * k],
  dot: (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
  cross: (a, b) => [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ],
  len: (a) => Math.hypot(a[0], a[1], a[2]),
  norm(a) {
    const l = Math.hypot(a[0], a[1], a[2]) || 1;
    return [a[0] / l, a[1] / l, a[2] / l];
  },
};
export const vec3 = V;

function catmullRom(p0, p1, p2, p3, t) {
  const t2 = t * t, t3 = t2 * t;
  const out = [0, 0, 0];
  for (let i = 0; i < 3; i++) {
    out[i] = 0.5 * (
      2 * p1[i] +
      (-p0[i] + p2[i]) * t +
      (2 * p0[i] - 5 * p1[i] + 4 * p2[i] - p3[i]) * t2 +
      (-p0[i] + 3 * p1[i] - 3 * p2[i] + p3[i]) * t3
    );
  }
  return out;
}

function catmullRom1(a, b, c, d, t) {
  const t2 = t * t, t3 = t2 * t;
  return 0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
}

function lerp(a, b, t) { return a + (b - a) * t; }

// Build arclength-parameterized samples with parallel-transport frames.
// def.points: [{ p:[x,y,z], roll, width, rL, rR, boost, gap }]
export function buildRoad(def) {
  const pts = def.points;
  const n = pts.length;
  const P = (i) => pts[Math.max(0, Math.min(n - 1, i))].p;

  // Dense pre-sampling in parameter space
  const DENSE_PER_SEG = 24;
  const dense = [];
  for (let seg = 0; seg < n - 1; seg++) {
    for (let j = 0; j < DENSE_PER_SEG; j++) {
      const t = j / DENSE_PER_SEG;
      dense.push({
        pos: catmullRom(P(seg - 1), P(seg), P(seg + 1), P(seg + 2), t),
        seg, t,
      });
    }
  }
  dense.push({ pos: P(n - 1).slice(), seg: n - 2, t: 1 });

  // Cumulative arclength over dense samples
  let total = 0;
  dense[0].s = 0;
  for (let i = 1; i < dense.length; i++) {
    total += V.len(V.sub(dense[i].pos, dense[i - 1].pos));
    dense[i].s = total;
  }

  // Resample every STEP meters
  const STEP = 2.0;
  const count = Math.max(2, Math.floor(total / STEP) + 1);
  const samples = [];
  let di = 0;
  for (let i = 0; i < count; i++) {
    const s = Math.min(total - 1e-6, (i / (count - 1)) * total);
    while (di < dense.length - 2 && dense[di + 1].s < s) di++;
    const a = dense[di], b = dense[di + 1];
    const f = (s - a.s) / Math.max(1e-9, b.s - a.s);
    const seg = a.seg;
    const t = lerp(a.t, a.seg === b.seg ? b.t : 1, f);
    const attr = (key, dflt) => {
      const g = (idx) => {
        const p = pts[Math.max(0, Math.min(n - 1, idx))];
        return p[key] !== undefined ? p[key] : dflt;
      };
      return catmullRom1(g(seg - 1), g(seg), g(seg + 1), g(seg + 2), t);
    };
    // Flags cover the span from their point to the next point
    const flag = (key) => !!pts[seg][key];
    samples.push({
      s,
      pos: catmullRom(P(seg - 1), P(seg), P(seg + 1), P(seg + 2), t),
      roll: attr('roll', 0),
      width: Math.max(4, attr('width', 14)),
      rL: Math.max(0, attr('rL', 0)),
      rR: Math.max(0, attr('rR', 0)),
      boost: flag('boost'),
      gap: flag('gap'),
    });
  }

  // Tangents (finite difference)
  for (let i = 0; i < samples.length; i++) {
    const a = samples[Math.max(0, i - 1)].pos;
    const b = samples[Math.min(samples.length - 1, i + 1)].pos;
    samples[i].T = V.norm(V.sub(b, a));
  }

  // Parallel transport an up vector, then apply roll around T
  let up = [0, 1, 0];
  // Ensure initial up not parallel to T
  if (Math.abs(V.dot(up, samples[0].T)) > 0.95) up = [1, 0, 0];
  for (let i = 0; i < samples.length; i++) {
    const T = samples[i].T;
    // project previous up onto plane perpendicular to T
    up = V.norm(V.sub(up, V.scale(T, V.dot(up, T))));
    const roll = (samples[i].roll * Math.PI) / 180;
    const B0 = V.norm(V.cross(T, up)); // right, before roll
    const c = Math.cos(roll), si = Math.sin(roll);
    // rotate up & right around T by roll
    const N = V.norm(V.add(V.scale(up, c), V.scale(B0, si)));
    const B = V.norm(V.cross(T, N));
    samples[i].N = N;
    samples[i].B = B;
    // note: `up` carries forward *without* roll so roll is absolute, not cumulative
  }

  // Curvature terms (per meter): kB = turning toward right, kN = pitching up
  for (let i = 0; i < samples.length; i++) {
    const a = samples[Math.max(0, i - 1)];
    const b = samples[Math.min(samples.length - 1, i + 1)];
    const ds = Math.max(1e-6, b.s - a.s);
    const dT = V.scale(V.sub(b.T, a.T), 1 / ds);
    samples[i].kB = V.dot(dT, samples[i].B);
    samples[i].kN = V.dot(dT, samples[i].N);
  }

  return {
    id: def.id,
    kind: def.kind || 'main',
    length: total,
    step: total / (count - 1),
    samples,
    // filled by track assembly for branches:
    entryS: def.entryS ?? 0,
    exitS: def.exitS ?? 0,
  };
}

// Interpolated frame lookup at arclength s
export function frameAt(road, s) {
  const sm = road.samples;
  const f = Math.max(0, Math.min(sm.length - 1.001, s / road.step));
  const i = Math.floor(f);
  const t = f - i;
  const a = sm[i], b = sm[Math.min(sm.length - 1, i + 1)];
  const mix = (ka, kb) => [
    lerp(ka[0], kb[0], t), lerp(ka[1], kb[1], t), lerp(ka[2], kb[2], t),
  ];
  return {
    pos: mix(a.pos, b.pos),
    T: V.norm(mix(a.T, b.T)),
    N: V.norm(mix(a.N, b.N)),
    B: V.norm(mix(a.B, b.B)),
    width: lerp(a.width, b.width, t),
    rL: lerp(a.rL, b.rL, t),
    rR: lerp(a.rR, b.rR, t),
    kB: lerp(a.kB, b.kB, t),
    kN: lerp(a.kN, b.kN, t),
    boost: t < 0.5 ? a.boost : b.boost,
    gap: t < 0.5 ? a.gap : b.gap,
  };
}

// Cross-section profile at lateral arc coordinate l (meters along the surface).
// Returns { off: [x(alongB), y(alongN)], tan: [dx, dy], curv } — 2D in the frame plane.
// curv > 0 bends up toward center (holds the car on walls).
export function profileAt(width, rL, rR, l) {
  const half = width / 2;
  if (l >= -half && l <= half) {
    return { off: [l, 0], tan: [1, 0], curv: 0, theta: 0 };
  }
  const side = l > 0 ? 1 : -1;
  const r = side > 0 ? rR : rL;
  if (r <= 0.01) {
    // no wall: flat continuation (car will be flagged off-road by bounds check)
    return { off: [l, 0], tan: [1, 0], curv: 0, theta: 0 };
  }
  const arc = Math.abs(l) - half;
  const theta = Math.min(arc / r, THETA_MAX);
  const x = side * (half + r * Math.sin(theta));
  const y = r * (1 - Math.cos(theta));
  // tangent in +l direction: l>0: x=half+r·sinθ → dx/dl=cosθ, dy/dl=sinθ (mirrored for l<0)
  return { off: [x, y], tan: [Math.cos(theta), side * Math.sin(theta)], curv: 1 / r, theta };
}
export const THETA_MAX = 1.9; // ~109°, a bit past vertical

// Max |l| at a frame (edge of drivable surface)
export function maxL(frame, side) {
  const r = side > 0 ? frame.rR : frame.rL;
  return frame.width / 2 + (r > 0.01 ? r * THETA_MAX : 0);
}

// World-space surface point + basis at (s, l)
export function surfaceAt(road, s, l) {
  const fr = frameAt(road, s);
  const prof = profileAt(fr.width, fr.rL, fr.rR, l);
  const pos = [
    fr.pos[0] + fr.B[0] * prof.off[0] + fr.N[0] * prof.off[1],
    fr.pos[1] + fr.B[1] * prof.off[0] + fr.N[1] * prof.off[1],
    fr.pos[2] + fr.B[2] * prof.off[0] + fr.N[2] * prof.off[1],
  ];
  // eL: direction of increasing l on the surface
  const eL = V.norm([
    fr.B[0] * prof.tan[0] + fr.N[0] * prof.tan[1],
    fr.B[1] * prof.tan[0] + fr.N[1] * prof.tan[1],
    fr.B[2] * prof.tan[0] + fr.N[2] * prof.tan[1],
  ]);
  const eS = fr.T;
  let n = V.cross(eL, eS);
  // ensure normal points away from surface, roughly along frame N when flat
  if (V.dot(n, fr.N) < 0) n = V.scale(n, -1);
  n = V.norm(n);
  return { pos, eS, eL, n, frame: fr, prof };
}

// Project a world point onto a road → { s, l, h (height above surface), dist }
// lastIdx (optional) narrows the search window for continuity.
export function projectToRoad(road, p, lastIdx = -1) {
  const sm = road.samples;
  let best = Infinity, bi = 0;
  let i0 = 0, i1 = sm.length;
  if (lastIdx >= 0) {
    i0 = Math.max(0, lastIdx - 40);
    i1 = Math.min(sm.length, lastIdx + 40);
  }
  for (let i = i0; i < i1; i++) {
    const d = V.sub(p, sm[i].pos);
    const dd = d[0] * d[0] + d[1] * d[1] + d[2] * d[2];
    if (dd < best) { best = dd; bi = i; }
  }
  const fr = frameAt(road, sm[bi].s);
  const d = V.sub(p, fr.pos);
  let s = sm[bi].s + V.dot(d, fr.T);
  s = Math.max(0, Math.min(road.length, s));
  const fr2 = frameAt(road, s);
  const d2 = V.sub(p, fr2.pos);
  const x = V.dot(d2, fr2.B);
  const y = V.dot(d2, fr2.N);
  // invert profile
  // NOTE: l is NOT clamped to the drivable extent — callers rely on
  // out-of-bounds l to reject projections from far-away points.
  const half = fr2.width / 2;
  let l, h;
  const side = x >= 0 ? 1 : -1;
  const r = side > 0 ? fr2.rR : fr2.rL;
  if (Math.abs(x) <= half || r <= 0.01) {
    l = x;
    h = y;
  } else {
    // circle center at (side*half, r) in (x, y)
    const cx = side * half, cy = r;
    const dx = x - cx, dy = y - cy;
    let theta = Math.atan2(side * dx, -dy); // theta=0 at bottom of arc
    theta = Math.max(0, Math.min(THETA_MAX, theta));
    l = side * (half + r * theta);
    h = r - Math.hypot(dx, dy);
  }
  return { s, l, h, idx: bi, dist: Math.hypot(x, y) };
}

// Course progress in meters-of-main-course for standings/checkpoints.
// Branches map their local s onto the parent span they replace.
export function courseProgress(track, roadId, s) {
  const road = track.roads[roadId];
  if (road.kind === 'main') return s;
  const span = road.exitS - road.entryS;
  return road.entryS + (s / road.length) * span;
}
