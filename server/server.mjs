import http from 'node:http';
import crypto from 'node:crypto';
import { WebSocketServer } from 'ws';

const PORT = Number(process.env.PORT || 8787);
const rooms = new Map();

function randomCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 4; i++) {
    code += chars[Math.floor(Math.random() * chars.length)];
  }
  return rooms.has(code) ? randomCode() : code;
}

function sendJson(ws, payload) {
  if (ws.readyState === 1) {
    ws.send(JSON.stringify(payload));
  }
}

function broadcastRoom(room, payload, exceptClientId = null) {
  const raw = JSON.stringify(payload);
  for (const member of room.members) {
    if (member.clientId === exceptClientId) continue;
    if (member.ws.readyState === 1) {
      member.ws.send(raw);
    }
  }
}

function publicPlayers(room) {
  return room.members.map((m) => ({
    clientId: m.clientId,
    playerId: m.playerId,
    name: m.name,
    isHost: m.clientId === room.hostId,
  }));
}

function nextSlotId(room) {
  const used = new Set(room.members.map((m) => m.playerId));
  for (let id = 0; id < 4; id++) {
    if (!used.has(id)) return id;
  }
  return null;
}

function leaveCurrentRoom(client) {
  if (!client.roomCode) return;
  const room = rooms.get(client.roomCode);
  client.roomCode = null;
  if (!room) return;

  room.members = room.members.filter((m) => m.clientId !== client.clientId);
  if (room.members.length === 0) {
    rooms.delete(room.code);
    return;
  }
  if (room.hostId === client.clientId) {
    room.hostId = room.members[0].clientId;
  }
  broadcastRoom(room, {
    type: 'room_update',
    players: publicPlayers(room),
    selectedGame: room.selectedGame,
    variant: room.variant,
  });
}

const server = http.createServer((req, res) => {
  if (req.url === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, rooms: rooms.size }));
    return;
  }
  res.writeHead(200, { 'Content-Type': 'text/plain' });
  res.end('PartyBox 2-3-4 WebSocket Room Server is running.');
});

const wss = new WebSocketServer({ server });

wss.on('connection', (ws) => {
  const client = {
    clientId: crypto.randomUUID(),
    ws,
    name: 'Player',
    roomCode: null,
    playerId: 0,
  };

  ws.on('message', (data) => {
    let msg;
    try {
      msg = JSON.parse(String(data));
    } catch {
      return;
    }

    if (msg.type === 'ping') {
      sendJson(ws, { type: 'pong', ts: msg.ts });
      return;
    }

    if (msg.type === 'create_room') {
      leaveCurrentRoom(client);
      const code = randomCode();
      client.name = String(msg.name || 'Host').slice(0, 14);
      client.roomCode = code;
      client.playerId = 0;

      const room = {
        code,
        hostId: client.clientId,
        selectedGame: msg.gameId || 'tank_battle',
        variant: msg.variant || 'tictactoe',
        status: 'lobby',
        activeGame: null,
        matchSeq: 0,
        members: [client],
      };
      rooms.set(code, room);

      sendJson(ws, {
        type: 'room_joined',
        roomCode: code,
        clientId: client.clientId,
        playerId: 0,
        isHost: true,
        players: publicPlayers(room),
        selectedGame: room.selectedGame,
        variant: room.variant,
        status: room.status,
        activeGame: room.activeGame,
      });
      return;
    }

    if (msg.type === 'join_room') {
      leaveCurrentRoom(client);
      const code = String(msg.roomCode || '').trim().toUpperCase();
      const room = rooms.get(code);
      if (!room) {
        sendJson(ws, { type: 'error', message: `Room "${code}" not found.` });
        return;
      }
      const slot = nextSlotId(room);
      if (slot === null) {
        sendJson(ws, { type: 'error', message: `Room "${code}" is full (4/4).` });
        return;
      }
      client.name = String(msg.name || `P${slot + 1}`).slice(0, 14);
      client.roomCode = code;
      client.playerId = slot;
      room.members.push(client);

      sendJson(ws, {
        type: 'room_joined',
        roomCode: code,
        clientId: client.clientId,
        playerId: slot,
        isHost: false,
        players: publicPlayers(room),
        selectedGame: room.selectedGame,
        variant: room.variant,
        status: room.status,
        activeGame: room.activeGame,
      });

      broadcastRoom(room, {
        type: 'room_update',
        players: publicPlayers(room),
        selectedGame: room.selectedGame,
        variant: room.variant,
        status: room.status,
      });
      return;
    }

    const room = client.roomCode ? rooms.get(client.roomCode) : null;
    if (!room) return;

    if (msg.type === 'select_game' && client.clientId === room.hostId) {
      room.selectedGame = msg.gameId || room.selectedGame;
      room.variant = msg.variant || room.variant;
      broadcastRoom(room, {
        type: 'room_update',
        players: publicPlayers(room),
        selectedGame: room.selectedGame,
        variant: room.variant,
        status: room.status,
      });
      return;
    }

    if (msg.type === 'start_game' && client.clientId === room.hostId) {
      const gameId = msg.gameId || room.selectedGame;
      const variant = msg.variant || room.variant || 'tictactoe';
      const activePlayers = Array.isArray(msg.activePlayers) && msg.activePlayers.length > 0
        ? msg.activePlayers
        : room.members.map((m) => m.playerId);
      const seed = Number.isFinite(msg.seed) ? msg.seed : Math.floor(Math.random() * 1_000_000);
      const matchId = msg.matchId || `${room.code}-${++room.matchSeq}-${seed}`;

      // Guard against duplicate start_game requests with the same matchId
      if (room.activeGame && room.activeGame.matchId === matchId) {
        return;
      }

      room.selectedGame = gameId;
      room.variant = variant;
      room.status = 'playing';
      room.activeGame = {
        matchId,
        gameId,
        variant,
        activePlayers,
        seed,
        players: publicPlayers(room),
      };

      // Broadcast authoritative game_start to ALL room members (host + every guest)
      broadcastRoom(room, {
        type: 'game_start',
        matchId,
        gameId,
        variant,
        activePlayers,
        seed,
        players: room.activeGame.players,
      });
      return;
    }

    if (msg.type === 'input') {
      // Relay guest inputs directly to host
      const host = room.members.find((m) => m.clientId === room.hostId);
      if (host && host.clientId !== client.clientId) {
        sendJson(host.ws, {
          type: 'remote_input',
          playerId: client.playerId,
          input: msg.input,
        });
      }
      return;
    }

    if (msg.type === 'state_snapshot' && client.clientId === room.hostId) {
      broadcastRoom(
        room,
        {
          type: 'state_snapshot',
          gameId: msg.gameId,
          state: msg.state,
          countdown: typeof msg.countdown === 'number' ? msg.countdown : undefined,
        },
        client.clientId
      );
      return;
    }

    if (msg.type === 'state_snapshot_private' && client.clientId === room.hostId) {
      const target = room.members.find((m) => m.clientId === msg.targetClientId);
      if (target && target.ws.readyState === 1) {
        sendJson(target.ws, {
          type: 'state_snapshot',
          gameId: msg.gameId,
          state: msg.state,
          countdown: typeof msg.countdown === 'number' ? msg.countdown : undefined,
        });
      }
      return;
    }

    if (msg.type === 'return_lobby' && client.clientId === room.hostId) {
      room.status = 'lobby';
      room.activeGame = null;
      broadcastRoom(room, { type: 'return_lobby' });
    }
  });

  ws.on('close', () => leaveCurrentRoom(client));
  ws.on('error', () => leaveCurrentRoom(client));
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`PartyBox 2-3-4 WebSocket server listening on ws://0.0.0.0:${PORT}`);
});
