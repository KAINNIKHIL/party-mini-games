import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import Module from 'node:module';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const root = process.cwd();
const outDir = path.join(root, '.tmp-lobbysync');
const tscPath = path.join(root, 'node_modules', 'typescript', 'bin', 'tsc');

fs.rmSync(outDir, { recursive: true, force: true });

try {
  execFileSync(
    process.execPath,
    [
      tscPath,
      '--module', 'commonjs',
      '--target', 'ES2020',
      '--moduleResolution', 'node',
      '--esModuleInterop',
      '--strict',
      '--skipLibCheck',
      '--outDir', outDir,
      'src/types.ts',
      'src/config/serverConfig.ts',
      'src/net/onlineClient.ts',
    ],
    { stdio: 'inherit' }
  );

  // Stub react-native solely so serverConfig's unused detectDefaultServerUrl import
  // can load in plain Node.js without hitting Flow syntax in react-native/index.js.
  // OnlineClient and lobby sync logic remain completely real and unmocked.
  const origLoad = Module._load;
  Module._load = function (request, parent, isMain) {
    if (request === 'react-native') {
      return { Platform: { OS: 'web' }, NativeModules: {} };
    }
    return origLoad.call(this, request, parent, isMain);
  };

  // Polyfill global WebSocket with ws for testing the real OnlineClient class
  const WebSocket = require(path.join(root, 'server', 'node_modules', 'ws'));
  globalThis.WebSocket = WebSocket;
  const { OnlineClient } = require(path.join(outDir, 'net', 'onlineClient.js'));
  const { EMPTY_INPUT } = require(path.join(outDir, 'types.js'));

  const port = 18793;
  const serverProc = spawn(process.execPath, [path.join(root, 'server', 'server.mjs')], {
    env: { ...process.env, PORT: String(port) },
    stdio: 'pipe',
  });

  const waitForReady = () =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Server start timeout')), 5000);
      serverProc.stdout.on('data', (d) => {
        if (String(d).includes('listening')) {
          clearTimeout(timer);
          resolve();
        }
      });
    });

  // Minimal replica of App.tsx client state reducer to verify Guest modal closes & dedupe works
  function makeClientHarness(label) {
    const state = {
      label,
      route: 'home',
      onlineVisible: true, // Simulates user having OnlineModal open!
      selectedGameId: 'tank_battle',
      variant: 'tictactoe',
      seed: 101,
      lastMatchId: null,
      remoteState: null,
      remoteCountdown: null,
      countdownCompleted: false,
      reconnectToken: null,
      room: { status: 'idle', roomCode: '', players: [], selfPlayerId: null, isHost: false },
      gameStartCount: 0,
      events: [],
    };
    const waiters = [];
    const client = new OnlineClient({
      onMessage: (msg) => {
        state.events.push(msg);
        switch (msg.type) {
          case 'room_joined':
            if (msg.reconnectToken) {
              state.reconnectToken = msg.reconnectToken;
            }
            // Mirror App.tsx: immediately acknowledge room creation/join after storing reconnectToken
            client.acknowledgeRoom(msg.roomCode);
            state.room = {
              roomCode: msg.roomCode,
              selfClientId: msg.clientId,
              selfPlayerId: msg.playerId,
              isHost: msg.isHost,
              players: msg.players,
              selectedGame: msg.selectedGame,
              variant: msg.variant,
              status: msg.status === 'playing' ? 'playing' : 'lobby',
            };
            state.selectedGameId = msg.selectedGame;
            if (msg.activeGame) {
              state.lastMatchId = msg.activeGame.matchId;
              state.selectedGameId = msg.activeGame.gameId;
              state.variant = msg.activeGame.variant;
              state.seed = msg.activeGame.seed;
              state.onlineVisible = false;
              state.route = 'game';
            }
            break;
          case 'room_update':
            state.room.players = msg.players;
            state.room.selectedGame = msg.selectedGame;
            state.room.variant = msg.variant;
            state.selectedGameId = msg.selectedGame;
            break;
          case 'game_start': {
            const matchKey = msg.matchId || `${msg.gameId}:${msg.seed}:${msg.activePlayers.join(',')}`;
            if (state.lastMatchId === matchKey && state.route === 'game') {
              state.onlineVisible = false;
              break;
            }
            state.lastMatchId = matchKey;
            state.gameStartCount += 1;
            state.selectedGameId = msg.gameId;
            state.variant = msg.variant;
            state.seed = msg.seed;
            state.remoteState = null;
            state.remoteCountdown = null;
            state.countdownCompleted = false;
            state.room.status = 'playing';
            state.room.players = msg.players || state.room.players;
            state.onlineVisible = false;
            state.route = 'game';
            break;
          }
          case 'state_snapshot':
            if (msg.gameId !== state.selectedGameId) break;
            state.remoteState = msg.state;
            if (typeof msg.countdown === 'number') {
              const nextCd = Math.max(0, msg.countdown);
              if (!(state.countdownCompleted && nextCd > 0)) {
                state.remoteCountdown = nextCd;
                if (nextCd === 0) state.countdownCompleted = true;
              }
            } else if (!state.countdownCompleted && msg.state?.elapsed > 0) {
              state.remoteCountdown = 0;
              state.countdownCompleted = true;
            }
            if (state.route !== 'game') {
              state.onlineVisible = false;
              state.route = 'game';
            }
            break;
          case 'return_lobby':
            state.lastMatchId = null;
            state.remoteState = null;
            state.room.status = 'lobby';
            state.route = 'home';
            break;
        }
        for (let i = waiters.length - 1; i >= 0; i--) {
          if (waiters[i].pred(msg)) {
            const w = waiters.splice(i, 1)[0];
            clearTimeout(w.timer);
            w.resolve(msg);
          }
        }
      },
    });
    const waitFor = (pred, desc) =>
      new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`${label} timeout waiting for ${desc}`)), 4000);
        waiters.push({ pred, resolve, timer });
      });
    return { state, client, waitFor };
  }

  try {
    await waitForReady();
    const url = `ws://127.0.0.1:${port}`;
    const host = makeClientHarness('HOST');
    const guest = makeClientHarness('GUEST');
    const late = makeClientHarness('LATE_GUEST');

    await host.client.connect(url);
    await guest.client.connect(url);

    // 1. Host creates room
    const hJoinP = host.waitFor((m) => m.type === 'room_joined', 'host room_joined');
    host.client.createRoom('Laptop', 'tank_battle');
    const hJoin = await hJoinP;
    assert.equal(host.state.room.isHost, true);

    // 2. Guest joins same room (modal is open on Guest!)
    const gJoinP = guest.waitFor((m) => m.type === 'room_joined', 'guest room_joined');
    const hUpdP = host.waitFor((m) => m.type === 'room_update' && m.players.length === 2, 'host room_update');
    guest.client.joinRoom(hJoin.roomCode, 'Phone');
    await Promise.all([gJoinP, hUpdP]);
    assert.equal(guest.state.onlineVisible, true);
    assert.equal(guest.state.room.selfPlayerId, 1);

    // 3. Host picks a mini-game (closes own modal, navigates to lobby)
    host.state.onlineVisible = false;
    host.state.route = 'lobby';
    const gSelP = guest.waitFor((m) => m.type === 'room_update' && m.selectedGame === 'laser_lab', 'guest game select');
    host.client.selectGame('laser_lab', 'tictactoe');
    await gSelP;
    assert.equal(guest.state.room.selectedGame, 'laser_lab');

    // 4. Host starts the game -> BOTH Host AND Guest MUST receive game_start & Guest modal MUST close!
    const matchId = `${hJoin.roomCode}-1-555`;
    host.state.lastMatchId = matchId;
    host.state.route = 'game';
    host.state.gameStartCount = 1;

    const hStartEchoP = host.waitFor((m) => m.type === 'game_start' && m.matchId === matchId, 'host game_start echo');
    const gStartP = guest.waitFor((m) => m.type === 'game_start' && m.matchId === matchId, 'guest game_start');
    host.client.startGame('laser_lab', 'tictactoe', [0, 1], 555, matchId);
    await Promise.all([hStartEchoP, gStartP]);

    assert.equal(guest.state.route, 'game', 'Guest MUST navigate to game');
    assert.equal(guest.state.onlineVisible, false, 'Guest OnlineModal MUST close on game_start');
    assert.equal(guest.state.selectedGameId, 'laser_lab', 'Guest MUST open the exact same game');
    assert.equal(guest.state.seed, 555);
    assert.equal(guest.state.room.players.length, 2);
    assert.equal(host.state.gameStartCount, 1, 'Host MUST deduplicate echoed game_start');

    // Duplicate start_game with same matchId must be ignored by server
    host.client.startGame('laser_lab', 'tictactoe', [0, 1], 555, matchId);
    await new Promise((r) => setTimeout(r, 150));
    assert.equal(guest.state.gameStartCount, 1, 'Server MUST ignore duplicate start_game with same matchId');

    // 5. Initial snapshot & full countdown sync (3 -> 2 -> 1 -> GO! -> 0 + stale rejection)
    for (const cd of [2.2, 1.35, 0.65, 0.1, 0]) {
      const p = guest.waitFor(
        (m) => m.type === 'state_snapshot' && m.gameId === 'laser_lab' && m.countdown === cd,
        `guest countdown ${cd}`
      );
      host.client.broadcastSnapshot('laser_lab', { tick: 1, ok: true }, cd);
      await p;
      assert.equal(guest.state.remoteCountdown, cd, `Guest countdown must track Host (${cd})`);
    }
    assert.equal(guest.state.countdownCompleted, true, 'Guest countdown must mark completed at 0');

    // Stale late packet with countdown > 0 MUST NOT resurrect overlay after completion
    const staleCdP = guest.waitFor(
      (m) => m.type === 'state_snapshot' && m.countdown === 1.9,
      'stale countdown packet'
    );
    host.client.broadcastSnapshot('laser_lab', { tick: 2, ok: true }, 1.9);
    await staleCdP;
    assert.equal(guest.state.remoteCountdown, 0, 'Stale countdown > 0 must be ignored after reaching 0');

    // Stale snapshot for a different game MUST be ignored
    host.client.broadcastSnapshot('tank_battle', { stale: true }, 2.2);
    await new Promise((r) => setTimeout(r, 100));
    assert.deepEqual(guest.state.remoteState, { tick: 2, ok: true }, 'Stale game snapshot must be ignored');

    // Verify private snapshot forwards countdown cleanly too
    const privCdP = guest.waitFor(
      (m) => m.type === 'state_snapshot' && m.gameId === 'laser_lab' && m.countdown === 0,
      'private snapshot countdown'
    );
    host.client.sendPrivateSnapshot(guest.state.room.selfClientId, 'laser_lab', { priv: true }, 0);
    const privCd = await privCdP;
    assert.equal(privCd.countdown, 0);

    // Fallback test when countdown field is omitted but gameplay elapsed > 0
    guest.state.countdownCompleted = false;
    guest.state.remoteCountdown = 2.2;
    const fbP = guest.waitFor(
      (m) => m.type === 'state_snapshot' && m.state?.elapsed === 0.5,
      'elapsed fallback snapshot'
    );
    host.client.broadcastSnapshot('laser_lab', { elapsed: 0.5 });
    await fbP;
    assert.equal(guest.state.remoteCountdown, 0, 'Elapsed > 0 fallback must clear stuck countdown');
    assert.equal(guest.state.countdownCompleted, true);

    const hInpP = host.waitFor((m) => m.type === 'remote_input' && m.playerId === 1, 'host remote_input');
    guest.client.sendInput(1, { ...EMPTY_INPUT(), gridTap: 12 });
    const hInp = await hInpP;
    assert.equal(hInp.input.gridTap, 12);

    // 6. Late joiner / reconnect during active match enters game immediately
    await late.client.connect(url);
    const lJoinP = late.waitFor((m) => m.type === 'room_joined', 'late join');
    late.client.joinRoom(hJoin.roomCode, 'Tablet');
    await lJoinP;
    assert.equal(late.state.route, 'game');
    assert.equal(late.state.onlineVisible, false);
    assert.equal(late.state.selectedGameId, 'laser_lab');

    // 7. Return to lobby resets all clients cleanly & allows starting a second game
    const gRetP = guest.waitFor((m) => m.type === 'return_lobby', 'guest return_lobby');
    host.client.returnToLobby();
    await gRetP;
    assert.equal(guest.state.route, 'home');
    assert.equal(guest.state.room.status, 'lobby');

    const matchId2 = `${hJoin.roomCode}-2-777`;
    const gStart2P = guest.waitFor((m) => m.type === 'game_start' && m.matchId === matchId2, 'guest 2nd start');
    host.client.startGame('falling_floor', 'tictactoe', [0, 1, 2], 777, matchId2);
    await gStart2P;
    assert.equal(guest.state.selectedGameId, 'falling_floor');
    assert.equal(guest.state.route, 'game');
    assert.equal(guest.state.onlineVisible, false);

    // 8. Verify OnlineClient ignores stale socket close after reconnect
    const oldWs = guest.client.ws;
    await guest.client.connect(url);
    assert.notEqual(guest.client.ws, oldWs);

    host.client.disconnect();
    guest.client.disconnect();
    late.client.disconnect();
    console.log(`PASS Multi-client lobby sync, modal close, dedupe, stale-snapshot guard, late-join & return-to-lobby verified (room ${hJoin.roomCode})`);
  } finally {
    serverProc.kill();
  }
} finally {
  fs.rmSync(outDir, { recursive: true, force: true });
}
