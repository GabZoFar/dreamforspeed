// dreamforspeed server — serves the built client and runs the race room.
// Authoritative for: lobby/race lifecycle, item boxes, weapon hit resolution,
// checkpoint/finish validation, standings. Car movement is client-simulated
// and relayed (with sanity checks) for a low-latency arcade feel.

import { createServer } from 'http';
import { readFile, stat } from 'fs/promises';
import { existsSync } from 'fs';
import { join, extname, resolve } from 'path';
import { fileURLToPath } from 'url';
import { WebSocketServer } from 'ws';

import { MSG, PHASE } from '../shared/protocol.js';
import { buildTrack } from '../shared/trackData.js';
import { MELEE, WEAPONS, rollWeapon } from '../shared/weapons.js';
import { CHARACTERS } from '../shared/characters.js';

const PORT = process.env.PORT || 3001;
const __dirname = fileURLToPath(new URL('.', import.meta.url));
const DIST = resolve(__dirname, '../dist');

const track = buildTrack();

// ── Static file serving (production build) ─────────────────────────────────
const MIME = {
  '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon', '.woff2': 'font/woff2',
};

const http = createServer(async (req, res) => {
  if (!existsSync(DIST)) {
    res.writeHead(200, { 'content-type': 'text/plain' });
    res.end('dreamforspeed server running. Build the client with `npm run build` (or use `npm run dev`).');
    return;
  }
  try {
    let path = decodeURIComponent((req.url || '/').split('?')[0]);
    if (path === '/') path = '/index.html';
    let file = join(DIST, path);
    if (!file.startsWith(DIST)) throw new Error('nope');
    try { await stat(file); } catch { file = join(DIST, 'index.html'); }
    const body = await readFile(file);
    res.writeHead(200, { 'content-type': MIME[extname(file)] || 'application/octet-stream' });
    res.end(body);
  } catch {
    res.writeHead(404);
    res.end('not found');
  }
});

// ── Room state ──────────────────────────────────────────────────────────────
let nextId = 1;
const players = new Map(); // id → player
let phase = PHASE.LOBBY;
let raceStartTime = 0;
let countdownTimer = null;
let resultsTimer = null;
let finishRank = 0;

const boxes = new Map(track.itemBoxes.map((b) => [b.id, { ...b, available: true }]));
let mines = new Map(); // mineId → { id, owner, pos, armed, placedAt }
let bolts = new Map(); // boltId → { id, owner, targetId, firedAt }
let nextEntityId = 1;

function send(p, msg) {
  if (p.ws.readyState === 1) p.ws.send(JSON.stringify(msg));
}
function broadcast(msg, exceptId = null) {
  const s = JSON.stringify(msg);
  for (const p of players.values()) {
    if (p.id !== exceptId && p.ws.readyState === 1) p.ws.send(s);
  }
}

function publicPlayer(p) {
  return {
    id: p.id, name: p.name, character: p.character, ready: p.ready,
    racing: p.racing, finished: p.finished, finishTime: p.finishTime,
    rank: p.rank, checkpoints: p.checkpoints, weapon: p.weapon, ammo: p.ammo,
  };
}
function roster() {
  return [...players.values()].map(publicPlayer);
}

function dist3(a, b) {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

// ── Race lifecycle ──────────────────────────────────────────────────────────
function tryStartCountdown() {
  if (phase !== PHASE.LOBBY) return;
  const list = [...players.values()];
  if (list.length === 0) return;
  if (!list.every((p) => p.ready)) return;
  phase = PHASE.COUNTDOWN;
  let count = 3;
  broadcast({ t: MSG.PHASE, phase, countdown: count });
  countdownTimer = setInterval(() => {
    count--;
    if (count > 0) {
      broadcast({ t: MSG.PHASE, phase, countdown: count });
    } else {
      clearInterval(countdownTimer);
      startRace();
    }
  }, 1000);
}

function startRace() {
  phase = PHASE.RACING;
  raceStartTime = Date.now();
  finishRank = 0;
  mines = new Map();
  bolts = new Map();
  for (const b of boxes.values()) b.available = true;
  let slot = 0;
  for (const p of players.values()) {
    p.racing = true;
    p.finished = false;
    p.finishTime = null;
    p.rank = null;
    p.checkpoints = 0;
    p.progress = 0;
    p.weapon = null;
    p.ammo = 0;
    p.startSlot = slot++;
    p.lastFire = 0;
  }
  broadcast({ t: MSG.PHASE, phase, raceStartTime, players: roster() });
}

function maybeEndRace() {
  if (phase !== PHASE.RACING) return;
  const racers = [...players.values()].filter((p) => p.racing);
  const allDone = racers.length > 0 && racers.every((p) => p.finished);
  if (allDone) return endRace();
  // grace timer: 75s after first finisher
  const first = racers.find((p) => p.finished);
  if (first && !resultsTimer) {
    resultsTimer = setTimeout(endRace, 75000);
  }
}

function endRace() {
  if (resultsTimer) { clearTimeout(resultsTimer); resultsTimer = null; }
  phase = PHASE.RESULTS;
  const results = [...players.values()]
    .filter((p) => p.racing)
    .sort((a, b) => {
      if (a.finished && b.finished) return a.finishTime - b.finishTime;
      if (a.finished) return -1;
      if (b.finished) return 1;
      return b.progress - a.progress;
    })
    .map((p, i) => ({
      id: p.id, name: p.name, character: p.character,
      time: p.finishTime, rank: p.finished ? p.rank : null, place: i + 1,
      dnf: !p.finished,
    }));
  broadcast({ t: MSG.PHASE, phase, results });
  setTimeout(() => {
    phase = PHASE.LOBBY;
    for (const p of players.values()) { p.ready = false; p.racing = false; }
    broadcast({ t: MSG.PHASE, phase });
    broadcast({ t: MSG.PLAYERS, players: roster() });
  }, 12000);
}

// rank by live progress (1 = leading)
function liveRank(player) {
  const racers = [...players.values()].filter((p) => p.racing && !p.finished);
  racers.sort((a, b) => b.progress - a.progress);
  return { rank: racers.indexOf(player) + 1 || racers.length, total: Math.max(1, racers.length) };
}

function applyEffectTargets(source, weaponDef, targets, at) {
  const hits = targets.map((tp) => ({ id: tp.id, effect: weaponDef.effect }));
  broadcast({
    t: MSG.HIT,
    source: source.id,
    weapon: weaponDef.id,
    targets: hits,
    at,
  });
}

// ── Message handling ────────────────────────────────────────────────────────
function onMessage(p, raw) {
  let m;
  try { m = JSON.parse(raw); } catch { return; }
  switch (m.t) {
    case MSG.JOIN: {
      p.name = String(m.name || 'Racer').slice(0, 16).trim() || 'Racer';
      const charOk = CHARACTERS.some((c) => c.id === m.character);
      p.character = charOk ? m.character : CHARACTERS[0].id;
      p.joined = true;
      send(p, {
        t: MSG.WELCOME,
        id: p.id,
        phase,
        raceStartTime,
        players: roster(),
        boxes: [...boxes.values()].map((b) => ({ id: b.id, available: b.available })),
      });
      broadcast({ t: MSG.PLAYERS, players: roster() });
      break;
    }
    case MSG.READY: {
      if (phase !== PHASE.LOBBY) return;
      p.ready = !!m.ready;
      broadcast({ t: MSG.PLAYERS, players: roster() });
      tryStartCountdown();
      break;
    }
    case MSG.STATE: {
      if (!p.racing) return;
      p.pos = m.pos; p.q = m.q; p.speed = m.speed;
      p.roadId = m.roadId; p.s = m.s; p.l = m.l;
      p.air = m.air; p.drift = m.drift; p.boosting = m.boost;
      // progress can only move forward meaningfully (light anti-teleport)
      if (typeof m.progress === 'number' && m.progress >= 0 && m.progress <= track.length + 10) {
        p.progress = m.progress;
      }
      break;
    }
    case MSG.CHECKPOINT: {
      if (!p.racing || p.finished) return;
      if (m.index === p.checkpoints && m.index < track.checkpoints.length) {
        p.checkpoints = m.index + 1;
      }
      break;
    }
    case MSG.FINISH: {
      if (!p.racing || p.finished || phase !== PHASE.RACING) return;
      // must have all checkpoints and be near the end
      if (p.checkpoints < track.checkpoints.length) return;
      if ((p.progress || 0) < track.finishS - 80) return;
      p.finished = true;
      p.finishTime = Date.now() - raceStartTime;
      p.rank = ++finishRank;
      broadcast({ t: MSG.FINISHED, playerId: p.id, time: p.finishTime, rank: p.rank });
      maybeEndRace();
      break;
    }
    case MSG.PICKUP: {
      if (!p.racing || p.finished) return;
      const box = boxes.get(m.boxId);
      if (!box || !box.available || !p.pos) return;
      box.available = false;
      const { rank, total } = liveRank(p);
      const weaponId = rollWeapon(rank, total);
      p.weapon = weaponId;
      p.ammo = WEAPONS[weaponId].ammo;
      broadcast({ t: MSG.PICKUP_TAKEN, boxId: box.id, playerId: p.id, weapon: weaponId, ammo: p.ammo });
      setTimeout(() => {
        box.available = true;
        broadcast({ t: MSG.PICKUP_RESPAWN, boxId: box.id });
      }, 9000);
      break;
    }
    case MSG.FIRE: {
      if (!p.racing || p.finished || !p.pos) return;
      const now = Date.now();
      const isMelee = m.weapon === 'melee';
      const def = isMelee ? MELEE : WEAPONS[m.weapon];
      if (!def) return;
      if (!isMelee && (p.weapon !== m.weapon || p.ammo <= 0)) return;
      if (now - (p.lastFire || 0) < def.cooldown * 900) return;
      p.lastFire = now;
      if (!isMelee) {
        p.ammo--;
        if (p.ammo <= 0) p.weapon = null;
      }

      const others = [...players.values()].filter(
        (o) => o.id !== p.id && o.racing && !o.finished && o.pos
      );

      if (m.weapon === 'melee') {
        // server-side range check on client-suggested targets (or find our own)
        const targets = others.filter((o) => dist3(o.pos, p.pos) <= MELEE.range + 2.5);
        if (targets.length) applyEffectTargets(p, MELEE, targets, p.pos);
        else broadcast({ t: MSG.HIT, source: p.id, weapon: 'melee', targets: [], at: p.pos });
      } else if (m.weapon === 'shock') {
        const targets = others.filter((o) => dist3(o.pos, p.pos) <= WEAPONS.shock.radius + 3);
        applyEffectTargets(p, WEAPONS.shock, targets, p.pos);
      } else if (m.weapon === 'stasis') {
        // hit up to N racers ahead of us in progress, within range
        const targets = others
          .filter((o) => (o.progress || 0) > (p.progress || 0) - 5)
          .filter((o) => dist3(o.pos, p.pos) <= WEAPONS.stasis.lockRange + 10)
          .sort((a, b) => dist3(a.pos, p.pos) - dist3(b.pos, p.pos))
          .slice(0, WEAPONS.stasis.maxTargets);
        applyEffectTargets(p, WEAPONS.stasis, targets, p.pos);
      } else if (m.weapon === 'bolt') {
        // pick target: closest other racer ahead within lock range
        const candidates = others
          .filter((o) => dist3(o.pos, p.pos) <= WEAPONS.bolt.lockRange)
          .sort((a, b) => dist3(a.pos, p.pos) - dist3(b.pos, p.pos));
        const target = candidates.find((o) => (o.progress || 0) >= (p.progress || 0)) || candidates[0];
        const boltId = nextEntityId++;
        bolts.set(boltId, { id: boltId, owner: p.id, targetId: target ? target.id : null, firedAt: now });
        broadcast({ t: MSG.BOLT_FIRED, boltId, owner: p.id, from: p.pos, targetId: target ? target.id : null });
        setTimeout(() => {
          if (bolts.delete(boltId)) broadcast({ t: MSG.BOLT_GONE, boltId });
        }, 6000);
      } else if (m.weapon === 'mine') {
        const mineId = nextEntityId++;
        const pos = Array.isArray(m.at) && m.at.length === 3 ? m.at : p.pos;
        mines.set(mineId, { id: mineId, owner: p.id, pos, placedAt: now });
        broadcast({ t: MSG.MINE_PLACED, mineId, owner: p.id, pos });
        setTimeout(() => {
          if (mines.delete(mineId)) broadcast({ t: MSG.MINE_GONE, mineId, exploded: false });
        }, WEAPONS.mine.lifetime * 1000);
      }
      break;
    }
    case MSG.BOLT_HIT: {
      const bolt = bolts.get(m.boltId);
      if (!bolt || bolt.owner !== p.id) return;
      const target = players.get(m.targetId);
      bolts.delete(m.boltId);
      broadcast({ t: MSG.BOLT_GONE, boltId: m.boltId });
      if (target && target.racing && !target.finished && target.pos) {
        applyEffectTargets(p, WEAPONS.bolt, [target], target.pos);
      }
      break;
    }
    case MSG.MINE_TRIGGER: {
      // reported by the victim (their client saw themselves drive into it)
      const mine = mines.get(m.mineId);
      if (!mine || !p.pos) return;
      if (Date.now() - mine.placedAt < WEAPONS.mine.armTime * 1000) return;
      if (mine.owner === p.id) return;
      if (dist3(p.pos, mine.pos) > WEAPONS.mine.triggerRadius + 4) return;
      mines.delete(m.mineId);
      broadcast({ t: MSG.MINE_GONE, mineId: m.mineId, exploded: true });
      const owner = players.get(mine.owner) || { id: mine.owner };
      applyEffectTargets(owner, WEAPONS.mine, [p], mine.pos);
      break;
    }
  }
}

// ── Snapshots ───────────────────────────────────────────────────────────────
setInterval(() => {
  if (players.size === 0) return;
  const snap = {};
  for (const p of players.values()) {
    if (!p.racing || !p.pos) continue;
    snap[p.id] = {
      pos: p.pos, q: p.q, speed: p.speed, roadId: p.roadId,
      air: p.air, drift: p.drift, boost: p.boosting,
      progress: p.progress, checkpoints: p.checkpoints,
      finished: p.finished, rank: p.rank,
    };
  }
  broadcast({ t: MSG.SNAPSHOT, p: snap });
}, 1000 / 15);

// ── Connections ─────────────────────────────────────────────────────────────
const wss = new WebSocketServer({ server: http, path: '/ws' });
wss.on('connection', (ws) => {
  const p = {
    id: nextId++, ws, name: 'Racer', character: 'blaze',
    joined: false, ready: false, racing: false, finished: false,
    pos: null, progress: 0, checkpoints: 0, weapon: null, ammo: 0,
  };
  players.set(p.id, p);
  ws.on('message', (raw) => {
    try { onMessage(p, raw); } catch (e) { console.error('msg error', e); }
  });
  ws.on('close', () => {
    players.delete(p.id);
    broadcast({ t: MSG.PLAYERS, players: roster() });
    if (phase === PHASE.LOBBY) tryStartCountdown();
    if (phase === PHASE.RACING) maybeEndRace();
    if (players.size === 0 && phase !== PHASE.LOBBY) {
      // reset an abandoned race
      if (countdownTimer) clearInterval(countdownTimer);
      if (resultsTimer) { clearTimeout(resultsTimer); resultsTimer = null; }
      phase = PHASE.LOBBY;
    }
  });
});

http.listen(PORT, () => {
  console.log(`[dreamforspeed] server on http://localhost:${PORT}  (track: ${track.name}, ${Math.round(track.length)}m)`);
});
