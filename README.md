# Dream for Speed

Multiplayer arcade racing in the browser — one long mountain-descent run (no laps),
Trackmania-style track, SSX-style flow, Mario-Kart-style boost & weapons.

Built with **Three.js** + a **Node.js WebSocket server**. No game engine, no 3D assets —
the track, cars and characters are all generated in code.

![genre] racing · combat · multiplayer (LAN + online)

## The game

- **Dream Canyon Run**: a ~3.7 km point-to-point descent — banked sweepers, halfpipe
  canyon sections you can ride up the walls, a gorge jump, a corkscrew finale.
- **2 shortcuts**, hard to take but very rewarding:
  - **Ridge Rail** — a 6m-wide one-walled ledge that cuts the long bend (saves ~370m).
  - **Leap of Faith** — a launch ramp over the serpentine. Clearable **only with boost**;
    come up short and you fall to a respawn.
- **Boost**: fill the meter by drifting, catching air, and hitting boost pads; spend it
  with Shift. Charged drift-releases give a mini-turbo burst.
- **Combat**: everyone always has the **Spinner** (close-range melee swipe). Item boxes
  grant weapons — odds shift by race position (comeback-friendly):
  | Weapon | Effect |
  |---|---|
  | Plasma Bolt | homing bolt at the racer ahead (2 ammo) |
  | Stasis Wave | slows up to 3 racers ahead for 3.5s |
  | Shockwave | area blast around you — knockback + stun |
  | Trap Mine | drop behind you; arms in 1s (2 ammo) |
- **Racers**: pick a name and one of 6 characters (Blaze, Chill, Volt, Luna, Mango, Rex).
- **Checkpoints** are your respawn points; fall off the track and you return to the last one.

## Controls

| Input | Action |
|---|---|
| W/S or ↑/↓ | throttle / brake |
| A/D or ←/→ | steer |
| Space | drift (hold) |
| Shift | boost (hold, uses meter) |
| E or Left-click | use weapon / melee |
| R | respawn at last checkpoint |

## Run it

```bash
npm install

# development (hot reload): client on http://localhost:5173, server on :3001
npm run dev

# production / LAN party: build once, serve everything from one process
npm run build
npm start          # → http://<your-ip>:3001, share it on your LAN
```

**LAN play**: one person runs `npm start` and everyone opens `http://<host-ip>:3001`.

**Online play**: deploy this repo to any Node host (Fly.io, Railway, a VPS…) —
`npm run build && npm start`, single port (`PORT` env respected), WebSocket on `/ws`.
Everyone who opens the URL joins the same starting grid; the race begins when all
players ready up.

## Architecture

```
shared/    — code used by BOTH client and server
  trackMath.js   spline sweep + cross-section profile math (the core)
  trackData.js   the course, authored as turtle-graphics pacenotes + chord-based shortcuts
  weapons.js     weapon definitions + position-weighted pickup rolls
  protocol.js    websocket message types
server/
  index.js       authoritative race server: lobby/countdown/results lifecycle,
                 item boxes, weapon hit resolution, checkpoint/finish validation,
                 15 Hz state relay; also serves the built client
src/
  game/carPhysics.js  arcade car controller in SPLINE SPACE (s = along, l = across):
                      wall rides fall out of the halfpipe profile + gravity projection,
                      capped-tire-force grip model, drift/slip, ballistic air phase
  game/trackScene.js  road ribbon mesh, skirts, rings, item boxes, canyon environment
  game/game.js        loop, remote-player interpolation, weapons, effects wiring
  ...
```

Design notes:

- **Spline-space physics** (the Trackmania approach): while grounded, the car lives in
  road coordinates. Gravity is projected onto the local surface tangent, so banked turns,
  halfpipe walls and corkscrews need no special cases — riding a wall is just driving at
  large `l`. Airborne, the car is a world-space ballistic body that re-projects onto the
  nearest road surface to land.
- **Networking**: clients simulate their own car (zero input latency) and stream state at
  20 Hz; the server owns everything contested — race phase, standings, item boxes, weapon
  hits (validated by server-side positions) — and relays snapshots at 15 Hz. Remote cars
  render ~130 ms in the past with interpolation.
- **Verified by simulation**: the physics is exercised headlessly in Node (a lane-keeping
  bot drives the full course); the shortcut jump is tuned so an unboosted car falls and a
  boosted one lands the strip.

## Roadmap ideas

- More circuits (the pacenote DSL in `trackData.js` makes new courses cheap)
- Room codes for multiple concurrent lobbies on one server
- Character stat variation, more weapons, defensive items
- Time-trial ghosts and personal bests
