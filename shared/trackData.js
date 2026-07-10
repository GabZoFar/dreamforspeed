// "Dream Canyon Run" — a long point-to-point course (no laps), SSX-slope style:
// a mostly-downhill canyon run with banked sweepers, halfpipe wall-ride sections,
// gap jumps, and two high-risk/high-reward shortcuts.
//
// Courses are authored as turtle-graphics instructions and compiled to spline
// control points, so the layout below reads like a pacenote sheet.

import { buildRoad, projectToRoad, vec3 as V } from './trackMath.js';

const DEG = Math.PI / 180;

// Each step: advance `len` meters, turning `turn` degrees (yaw) and pitching by
// `dy` meters of elevation change over the step. Attributes stick to the point.
function compile(startPos, startHeading, steps) {
  let [x, y, z] = startPos;
  let h = startHeading * DEG;
  const points = [{ p: [x, y, z], ...stripMotion(steps[0]) }];
  const marks = {};
  // a boost flag on a long step means a short pad at its start, not a
  // 100m-long glowing carpet — split such steps
  steps = steps.flatMap((st) => {
    if (!st.boost || !st.len || st.len <= 30 || st.gap) return [st];
    const k = 24 / st.len;
    return [
      { ...st, len: 24, turn: (st.turn || 0) * k, dy: (st.dy || 0) * k },
      { ...st, boost: false, len: st.len - 24, turn: (st.turn || 0) * (1 - k), dy: (st.dy || 0) * (1 - k) },
    ];
  });
  for (const st of steps) {
    if (st.mark) { marks[st.mark] = { pos: [x, y, z], heading: h / DEG }; continue; }
    // gap/boost flags cover the step's span → they belong on its START point
    if (st.gap) points[points.length - 1].gap = true;
    if (st.boost) points[points.length - 1].boost = true;
    const parts = Math.max(1, Math.ceil(Math.abs(st.turn || 0) / 40)); // split sharp turns
    for (let i = 0; i < parts; i++) {
      h += ((st.turn || 0) / parts) * DEG;
      const len = (st.len || 50) / parts;
      x += Math.sin(h) * len;
      z += -Math.cos(h) * len;
      y += (st.dy || 0) / parts;
      if (i < parts - 1) points.push({ p: [x, y, z], ...stripMotion(st) });
    }
    points.push({ p: [x, y, z], ...stripMotion(st) });
  }
  return { points, marks, end: { pos: [x, y, z], heading: h / DEG } };
}

function stripMotion(st) {
  const { len, turn, dy, mark, gap, boost, ...attrs } = st || {};
  return attrs;
}

const W = 16; // default width

const MAIN_STEPS = [
  // ── The Drop: start gate on a high mesa, big downhill straight to build speed
  { len: 10, dy: 0, width: 20 },
  { len: 120, dy: -6, width: 20 },
  { len: 130, dy: -14, width: 19, boost: true },
  { len: 120, dy: -12, width: 18 },
  // ── Sweepers: fast banked S-curves
  { len: 110, turn: 45, dy: -6, roll: -14, width: W },
  { len: 110, turn: -70, dy: -6, roll: 16, width: W, boost: true },
  { len: 100, turn: 55, dy: -5, roll: -14, width: W },
  { len: 90, turn: 0, dy: -3, roll: 0, width: W, boost: true },
  // ── Canyon Halfpipe: walls rise, ride them through the bends
  { len: 90, turn: 10, dy: -4, width: 15, rL: 7, rR: 7 },
  { len: 110, turn: 60, dy: -5, width: 14, rL: 9, rR: 9, boost: true },
  { len: 110, turn: -75, dy: -5, width: 14, rL: 10, rR: 10 },
  { len: 100, turn: 45, dy: -4, width: 14, rL: 9, rR: 9, boost: true },
  { len: 90, turn: -20, dy: -4, width: 15, rL: 7, rR: 7 },
  { mark: 'splitA' }, // shortcut A leaves here (over the ridge)
  // ── The Long Bend: main route swings wide around a bluff (~215°)
  { len: 120, turn: 20, dy: -4, width: W, rL: 4, rR: 4, boost: true },
  { len: 110, turn: 55, dy: -3, roll: -18, width: W },
  { len: 110, turn: 65, dy: -3, roll: -22, width: W, boost: true },
  { len: 110, turn: 55, dy: -3, roll: -16, width: W },
  { len: 110, turn: 20, dy: -4, width: W, boost: true },
  { mark: 'joinA' }, // shortcut A lands here
  // ── Gorge Jump: boost ramp, a 22m gap, land on a downslope
  { len: 90, turn: -15, dy: -2, width: 17 },
  { len: 60, turn: 0, dy: 4, width: 17, boost: true }, // launch ramp
  { len: 22, turn: 0, dy: -2, width: 17, gap: true },  // the void
  { len: 90, turn: 0, dy: -14, width: 18 },            // landing slope
  // ── Twisty Descent: rhythm section
  { len: 85, turn: -50, dy: -6, roll: 14, width: 15 },
  { len: 85, turn: 55, dy: -6, roll: -14, width: 15, boost: true },
  { len: 85, turn: -55, dy: -6, roll: 14, width: 15 },
  { len: 85, turn: 40, dy: -5, roll: -10, width: 15 },
  { mark: 'splitB' }, // shortcut B: boost-gap over the serpentine
  // ── Serpentine Flats: main route winds along the river
  { len: 100, turn: -60, dy: -3, width: W, boost: true },
  { len: 95, turn: 75, dy: -2, width: W },
  { len: 95, turn: -75, dy: -2, width: W, boost: true },
  { len: 95, turn: 60, dy: -3, width: W },
  { len: 90, turn: -30, dy: -2, width: W, boost: true },
  { mark: 'joinB' }, // shortcut B lands here
  // ── The Spiral: full-tilt halfpipe corkscrew down the final cliff
  { len: 90, turn: 20, dy: -4, width: 14, rL: 8, rR: 8 },
  { len: 100, turn: 80, dy: -7, width: 13, rL: 11, rR: 11, boost: true },
  { len: 100, turn: 85, dy: -8, width: 13, rL: 12, rR: 12 },
  { len: 100, turn: 80, dy: -7, width: 13, rL: 11, rR: 11, boost: true },
  { len: 90, turn: 30, dy: -5, width: 14, rL: 8, rR: 8 },
  // ── Home Straight
  { len: 110, turn: 0, dy: -3, width: 19, boost: true },
  { len: 120, turn: 0, dy: -1, width: 20 },
  { len: 40, turn: 0, dy: 0, width: 20 },
];

// Shortcuts are authored as waypoints along the straight chord between their
// split and join marks: f = fraction along the chord, side = horizontal offset
// perpendicular to it, up = extra elevation. Since the main route winds and the
// chord doesn't, a shortcut is always meaningfully shorter — the risk is in its
// geometry (narrow ledges, gaps).

// Shortcut A — "Ridge Rail": a narrow one-walled ledge over the bluff the long
// hairpin swings around. 6m wide with a sheer drop off one side.
const SHORTCUT_A = [
  { f: 0.10, side: 12, up: 1, width: 8 },
  { f: 0.26, side: 24, up: 7, width: 6, rL: 5, boost: true },
  { f: 0.46, side: 28, up: 10, width: 6, rL: 6 },
  { f: 0.66, side: 22, up: 7, width: 6, rL: 6 },
  { f: 0.86, side: 9, up: 2, width: 8 },
];

// Shortcut B — "Leap of Faith": a steep boost ramp over the serpentine. You
// need boost in the tank to clear the ~90m gap; short of speed you fall.
// Ramp, lip and landing strip are collinear (same `side`) so a straight
// ballistic flight lands on the strip without needing mid-air corrections.
const SHORTCUT_B = [
  { f: 0.08, side: 4, up: 0.5, width: 9 },
  { f: 0.20, side: 9, up: 5, width: 9, boost: true },   // ramp up
  { f: 0.30, side: 10, up: 10, width: 9, gap: true },   // launch lip → the void
  // ghost point just past the lip keeps the spline tangent pointing UP at
  // launch (otherwise Catmull-Rom smooths the lip down toward the landing)
  { f: 0.36, side: 10, up: 17, width: 9, gap: true },
  { f: 0.58, side: 10, up: 3, width: 18 },              // wide landing apron over the serpentine
  { f: 0.80, side: 5, up: 7, width: 12 },               // stays elevated, drops at the rejoin
];

function buildBranch(id, main, marks, fromMark, toMark, waypoints) {
  const from = marks[fromMark], to = marks[toMark];
  const A = from.pos, B = to.pos;
  const chord = [B[0] - A[0], 0, B[2] - A[2]];
  const perp = V.norm([chord[2], 0, -chord[0]]);
  const points = [{ p: A.slice(), width: waypoints[0].width }];
  for (const w of waypoints) {
    const { f, side = 0, up = 0, ...attrs } = w;
    points.push({
      p: [
        A[0] + (B[0] - A[0]) * f + perp[0] * side,
        A[1] + (B[1] - A[1]) * f + up,
        A[2] + (B[2] - A[2]) * f + perp[2] * side,
      ],
      ...attrs,
    });
  }
  points.push({ p: B.slice(), width: waypoints[waypoints.length - 1].width });
  const road = buildRoad({ id, kind: 'branch', points });
  road.entryS = projectToRoad(main, from.pos).s;
  road.exitS = projectToRoad(main, to.pos).s;
  return road;
}

export function buildTrack() {
  const c = compile([0, 160, 0], 0, MAIN_STEPS);
  const main = buildRoad({ id: 'main', kind: 'main', points: c.points });

  const shortcutA = buildBranch('shortcutA', main, c.marks, 'splitA', 'joinA', SHORTCUT_A);
  const shortcutB = buildBranch('shortcutB', main, c.marks, 'splitB', 'joinB', SHORTCUT_B);

  const roads = { main, shortcutA, shortcutB };

  // Checkpoints: s positions on the main course (also your respawn points).
  // Spaced ~every 350–450m, kept clear of branch spans' interiors.
  const branchSpans = [shortcutA, shortcutB].map((b) => [b.entryS + 20, b.exitS - 20]);
  const cps = [];
  for (let s = 320; s < main.length - 250; s += 380) {
    let cp = s;
    const span = branchSpans.find(([a, b]) => cp > a && cp < b);
    if (span) cp = span[1] + 40;
    cp = Math.round(Math.min(main.length - 220, cp));
    if (cps.length === 0 || cp - cps[cps.length - 1] >= 180) cps.push(cp);
  }

  // Item boxes: rows across the main road (and one mid-shortcut reward).
  const itemBoxes = [];
  let boxId = 0;
  const row = (roadId, s, count = 3) => {
    for (let i = 0; i < count; i++) {
      itemBoxes.push({ id: boxId++, roadId, s, l: (i - (count - 1) / 2) * 4.5 });
    }
  };
  for (const s of [260, 700, 1150, 1600, 2050, 2500, 2950, 3400]) {
    if (s < main.length - 150) row('main', s, 3);
  }
  row('shortcutA', shortcutA.length * 0.55, 1);
  row('shortcutB', shortcutB.length * 0.15, 1);

  const finishS = main.length - 60;

  return {
    name: 'Dream Canyon Run',
    roads,
    checkpoints: cps,
    itemBoxes,
    finishS,
    startS: 25,
    length: main.length,
  };
}
