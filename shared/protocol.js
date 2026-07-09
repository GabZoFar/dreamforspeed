// WebSocket message types. All messages are JSON: { t: TYPE, ...payload }.

export const MSG = {
  // client → server
  JOIN: 'join',               // { name, character }
  READY: 'ready',             // { ready }
  STATE: 'state',             // { pos:[x,y,z], q:[x,y,z,w], roadId, s, l, speed, progress, air, drift, boost }
  CHECKPOINT: 'checkpoint',   // { index }
  FINISH: 'finish',           // {}
  PICKUP: 'pickup',           // { boxId }
  FIRE: 'fire',               // { weapon, targets?:[ids], at?:[x,y,z] }  (melee/stasis/shock resolved by server)
  MINE_TRIGGER: 'mineTrigger',// { mineId } — reported by the victim's client
  BOLT_HIT: 'boltHit',        // { boltId, targetId } — reported by the shooter's client

  // server → client
  WELCOME: 'welcome',         // { id, phase, players, boxes, raceStartTime }
  PLAYERS: 'players',         // { players } lobby roster refresh
  SNAPSHOT: 'snapshot',       // { p: { id: stateFields } }
  PHASE: 'phase',             // { phase, countdown?, results? }
  PICKUP_TAKEN: 'pickupTaken',// { boxId, playerId, weapon?, until }
  PICKUP_RESPAWN: 'pickupRespawn', // { boxId }
  HIT: 'hit',                 // { source, targets:[{id, effect}], weapon, at:[x,y,z] }
  MINE_PLACED: 'minePlaced',  // { mineId, owner, pos }
  MINE_GONE: 'mineGone',      // { mineId, exploded }
  BOLT_FIRED: 'boltFired',    // { boltId, owner, from:[x,y,z], targetId }
  BOLT_GONE: 'boltGone',      // { boltId }
  FINISHED: 'finished',       // { playerId, time, rank }
  ERROR: 'error',             // { message }
};

export const PHASE = {
  LOBBY: 'lobby',
  COUNTDOWN: 'countdown',
  RACING: 'racing',
  RESULTS: 'results',
};
