# PartyBox 2-3-4 (React Native / Expo)

A bright, playful arcade **2, 3, and 4 player mini-game hub** built with **React Native + Expo (TypeScript)** featuring **8 mini-games**, **same-screen local multiplayer + AI bots**, and **online room multiplayer** via a lightweight WebSocket server.

## Included Mini-Games (All 8)
1. **Tank Battle** — Rotate, drive, and shoot ricocheting bullets around cover walls (3 HP each).
2. **Sumo Push** — Elastic bumper push on a shrinking island over water with a Dash lunge.
3. **Light Cycles (Tron)** — Weave around colorful trails and use Boost to trap rivals.
4. **Mini Racing** — 3-lap top-down drift oval with auto-throttle, boost pads, and Turbo.
5. **Reaction Tap** — High-tension quick-draw with fake-out decoy flashes and ms readout (first to 5).
6. **4-Way Air Hockey** — Defend your goal edge (2P top/bottom, 3P/4P multi-edge) with Slap shots.
7. **Board Classics** — Turn-based **Tic-Tac-Toe** (3×3 for 2P, 4×4 3-in-a-row for 3–4P) & **Memory Match** (4×4 pairs).
8. **Coin & Bomb Tag** — Grab glowing coins for points and bump opponents to pass the ticking bomb!

## Run the App (Android / iOS / Web)
```bash
cd party-mini-games
npm install
npx expo start
```
- **Phone (Android/iOS):** Scan the QR code with **Expo Go**.
- **Web preview:** Press `w` in the terminal (or run `npm run web`). Keyboard controls work too: P1 `A`/`D`/`W`/`Space`, P2 `←`/`→`/`↑`/`Enter`.

## Run Online Room Multiplayer Server
In a second terminal:
```bash
cd party-mini-games/server
npm install
npm start
```
- Starts a WebSocket room server at `ws://0.0.0.0:8787` (health check at `http://localhost:8787/health`).
- In the app, tap **🌐 ONLINE**, enter your computer's LAN IP (e.g. `ws://192.168.1.10:8787`) or a deployed `wss://` server URL, and **Create Room** or **Join** using the 4-letter room code.
- Host simulates the game authoritatively and broadcasts snapshots to guests in real time.

## Verification Scripts
```bash
npm run typecheck
```
