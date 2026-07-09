// Weapon definitions, shared so client (visuals/aim) and server (validation,
// effect resolution) agree. Everyone always has MELEE; pickups grant one of
// the others (with limited ammo) and replace what you were holding.

export const MELEE = {
  id: 'melee',
  name: 'Spinner',
  desc: 'Close-range swipe. Always equipped.',
  cooldown: 1.1,
  range: 6.5,          // meters
  arc: 150,            // degrees, centered on facing
  effect: { type: 'knock', power: 14, stun: 0.7 },
};

export const WEAPONS = {
  bolt: {
    id: 'bolt',
    name: 'Plasma Bolt',
    desc: 'Homing bolt that hunts the racer ahead of you.',
    ammo: 2,
    cooldown: 0.8,
    lockRange: 90,
    speed: 75,
    effect: { type: 'knock', power: 10, stun: 1.1 },
  },
  stasis: {
    id: 'stasis',
    name: 'Stasis Wave',
    desc: 'Slows up to 3 racers ahead of you for 3.5s.',
    ammo: 1,
    cooldown: 1.0,
    lockRange: 70,
    maxTargets: 3,
    effect: { type: 'slow', factor: 0.55, duration: 3.5 },
  },
  shock: {
    id: 'shock',
    name: 'Shockwave',
    desc: 'Detonate an area blast — great in a scrum.',
    ammo: 1,
    cooldown: 1.0,
    radius: 20,
    effect: { type: 'knock', power: 20, stun: 1.2 },
  },
  mine: {
    id: 'mine',
    name: 'Trap Mine',
    desc: 'Drop a mine behind you. Arms in 1s, lives 45s.',
    ammo: 2,
    cooldown: 0.6,
    armTime: 1.0,
    lifetime: 45,
    triggerRadius: 5,
    effect: { type: 'knock', power: 16, stun: 1.4 },
  },
};

// Pickup odds shift with race position: leaders get utility, the pack gets
// comeback tools (light Mario-Kart-style rubber-banding).
export function rollWeapon(rank, total, rand = Math.random) {
  const behind = total <= 1 ? 0.5 : (rank - 1) / (total - 1); // 0 = leading, 1 = last
  const table = [
    ['mine', 1.2 - behind * 0.7],
    ['bolt', 0.8 + behind * 0.5],
    ['shock', 0.6 + behind * 0.6],
    ['stasis', 0.6 + behind * 0.8],
  ];
  let sum = 0;
  for (const t of table) sum += t[1];
  let r = rand() * sum;
  for (const [id, w] of table) {
    r -= w;
    if (r <= 0) return id;
  }
  return 'bolt';
}
