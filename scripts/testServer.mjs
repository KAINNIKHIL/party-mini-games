import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';

const require = createRequire(import.meta.url);
const WebSocket = require('../server/node_modules/ws');

const PORT = 18787;
const proc = spawn('node', ['server/server.mjs'], {
  env: { ...process.env, PORT: String(PORT) },
  stdio: ['ignore', 'pipe', 'pipe'],
});

await new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error('Server startup timeout')), 5000);
  proc.stdout.on('data', (chunk) => {
    if (String(chunk).includes('listening')) {
      clearTimeout(timer);
      resolve();
    }
  });
  proc.stderr.on('data', (chunk) => process.stderr.write(chunk));
});

function connect() {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${PORT}`);
    const queue = [];
    ws.on('message', (d) => queue.push(JSON.parse(String(d))));
    ws.on('open', () => {
      resolve({
        ws,
        send: (obj) => ws.send(JSON.stringify(obj)),
        next: (predicate, timeout = 3000) =>
          new Promise((res, rej) => {
            const start = Date.now();
            const iv = setInterval(() => {
              const idx = queue.findIndex(predicate);
              if (idx >= 0) {
                clearInterval(iv);
                const [item] = queue.splice(idx, 1);
                res(item);
              } else if (Date.now() - start > timeout) {
                clearInterval(iv);
                rej(new Error('Timed out waiting for message'));
              }
            }, 15);
          }),
      });
    });
    ws.on('error', reject);
  });
}

try {
  // Check health endpoint
  const healthRes = await fetch(`http://127.0.0.1:${PORT}/health`);
  const health = await healthRes.json();
  assert.equal(health.ok, true);

  const host = await connect();
  const guest = await connect();

  host.send({ type: 'create_room', name: 'Alice', gameId: 'sumo_push' });
  const created = await host.next((m) => m.type === 'room_joined');
  assert.equal(created.isHost, true);
  assert.equal(created.playerId, 0);
  assert.equal(created.roomCode.length, 4);

  guest.send({ type: 'join_room', roomCode: created.roomCode, name: 'Bob' });
  const joined = await guest.next((m) => m.type === 'room_joined');
  assert.equal(joined.isHost, false);
  assert.equal(joined.playerId, 1);

  const update = await host.next((m) => m.type === 'room_update');
  assert.equal(update.players.length, 2);

  host.send({
    type: 'start_game',
    gameId: 'tank_battle',
    variant: 'tictactoe',
    activePlayers: [0, 1],
    seed: 123,
  });
  const guestStart = await guest.next((m) => m.type === 'game_start');
  assert.equal(guestStart.gameId, 'tank_battle');

  guest.send({ type: 'input', playerId: 1, input: { left: true, right: false } });
  const relay = await host.next((m) => m.type === 'remote_input');
  assert.equal(relay.playerId, 1);
  assert.equal(relay.input.left, true);

  host.send({ type: 'state_snapshot', gameId: 'tank_battle', state: { tick: 7 } });
  const snap = await guest.next((m) => m.type === 'state_snapshot');
  assert.equal(snap.state.tick, 7);

  host.ws.close();
  guest.ws.close();
  console.log(`PASS WebSocket room server E2E test (room ${created.roomCode})`);
} finally {
  proc.kill();
}
