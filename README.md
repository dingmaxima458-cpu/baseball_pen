# Baseball Pen

A lightweight, client-side React app for setting Little League defensive lineups by inning, rendering the players on a baseball field, and tracking a live game.

## Requirements

- Node.js 20 or newer
- npm

## Install

```bash
npm install
```

## Start Local Testing

```bash
npm run dev
```

This starts both the Vite app and the WebSocket sync server. Open the local URL printed by Vite, usually:

```text
http://localhost:5173/
```

For other devices on the same network, use the Network URL printed by Vite.

## Shared Game Rooms

Browsers sync through the WebSocket server by joining the same `team` and `game` room.

Primary clients can edit and broadcast updates:

```text
http://localhost:5173/?team=hawks&game=2026-05-16&role=primary
```

Viewer clients can only watch:

```text
http://localhost:5173/?team=hawks&game=2026-05-16
```

To require a key for primary access, start the server with `BROADCAST_PRIMARY_KEY` and include it in the primary URL:

```bash
BROADCAST_PRIMARY_KEY=secret npm run dev
```

```text
http://localhost:5173/?team=hawks&game=2026-05-16&role=primary&primaryKey=secret
```

## Build Check

```bash
npm run build
```

This runs TypeScript checking and creates the production bundle in `dist/`.

## How To Use

1. Enter one player per line in the Players box. Commas also work.
2. Click Save Players to update the roster used by the position dropdowns.
3. The roster, lineup, game tracker, and stats are automatically saved in this browser and synced to other browsers in the same room when connected.
4. Pick an inning with the inning buttons.
5. Assign a player to each position using the dropdowns.
6. Use Game Tracker to manage score, balls, strikes, outs, and live batting events.
7. Use Batting Order to set the lineup and choose who is currently hitting.
8. Review Player Stats for live PA, AB, H, R, RBI, BB, and SO totals.
9. Use Copy to copy the current inning lineup as text.
10. Use Fullscreen to expand the field graph for dugout or sideline viewing.
11. Use P to print the current field view.

Lineups, live game state, and stats are cached in browser `localStorage`. When `npm run dev` is running, the WebSocket server keeps the latest shared room state in memory and broadcasts primary-client updates to viewers.
