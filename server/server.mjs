import http from 'node:http';
import crypto from 'node:crypto';
import { WebSocketServer } from 'ws';

const PORT = Number(process.env.PORT || 8787);
const RECONNECT_GRACE_MS = Number(process.env.RECONNECT_GRACE_MS || 20_000);
const ROOM_CONFIRM_TIMEOUT_MS = Number(process.env.ROOM_CONFIRM_TIMEOUT_MS || 10_000);
const CREATE_IDEMPOTENCY_TTL_MS = 120_000;
const DEPARTED_SCORE_TTL_MS = 30 * 60_000;

const TWO_OR_FOUR_ONLY = new Set([
  'tug_masters',
  'penalty_panic',
  'mini_football',
  'mini_cricket',
  'cops_vs_robbers',
]);

function isSupportedOnlineCount(gameId, count) {
  if (TWO_OR_FOUR_ONLY.has(gameId)) {
    return count === 2 || count === 4;
  }
  return count >= 2 && count <= 4;
}

const rooms = new Map();
/** Same-socket create_room idempotency records: requestId -> { ws, roomCode, createdAt } */
const recentCreates = new Map();

function randomCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 4; i++) {
    code += chars[Math.floor(Math.random() * chars.length)];
  }
  return rooms.has(code) ? randomCode() : code;
}

function generateReconnectToken() {
  return crypto.randomBytes(24).toString('base64url');
}

function tokensMatch(stored, provided) {
  try {
    if (typeof stored !== 'string' || typeof provided !== 'string') return false;
    if (stored.length === 0 || provided.length === 0) return false;
    const bufA = Buffer.from(stored, 'utf8');
    const bufB = Buffer.from(provided, 'utf8');
    if (bufA.length !== bufB.length) return false;
    return crypto.timingSafeEqual(bufA, bufB);
  } catch {
    return false;
  }
}

function pruneRecentCreates(now = Date.now()) {
  for (const [reqId, entry] of recentCreates.entries()) {
    if (now - entry.createdAt > CREATE_IDEMPOTENCY_TTL_MS || !rooms.has(entry.roomCode)) {
      recentCreates.delete(reqId);
    }
  }
}

function purgeCreatesForRoom(roomCode) {
  for (const [reqId, entry] of recentCreates.entries()) {
    if (entry.roomCode === roomCode) {
      recentCreates.delete(reqId);
    }
  }
}

function clearMemberTimers(member) {
  if (member.graceTimer) {
    clearTimeout(member.graceTimer);
    member.graceTimer = null;
  }
}

function deleteRoom(room) {
  if (room.confirmTimer) {
    clearTimeout(room.confirmTimer);
    room.confirmTimer = null;
  }
  for (const m of room.members) {
    clearMemberTimers(m);
    m.reconnectToken = '';
    m.roomCode = null;
  }
  room.members = [];
  if (room.departedScores) room.departedScores.clear();
  if (room.scoredMatchIds) room.scoredMatchIds.clear();
  purgeCreatesForRoom(room.code);
  rooms.delete(room.code);
}

function pruneDepartedScores(room, now = Date.now()) {
  if (!room.departedScores) return;
  for (const [cid, entry] of room.departedScores.entries()) {
    if (now - entry.departedAt > DEPARTED_SCORE_TTL_MS) {
      room.departedScores.delete(cid);
    }
  }
}

function sendJson(ws, payload) {
  if (ws && ws.readyState === 1) {
    ws.send(JSON.stringify(payload));
  }
}

function broadcastRoom(room, payload, exceptClientId = null) {
  const raw = JSON.stringify(payload);
  for (const member of room.members) {
    if (member.clientId === exceptClientId) continue;
    if (member.ws && member.ws.readyState === 1) {
      member.ws.send(raw);
    }
  }
}

/** Never exposes reconnectToken or socket objects. Always sorted by playerId so every client sees identical order. */
function publicPlayers(room) {
  return [...room.members]
    .sort((a, b) => a.playerId - b.playerId)
    .map((m) => ({
      clientId: m.clientId,
      playerId: m.playerId,
      name: m.name,
      isHost: !m.isBot && m.clientId === room.hostId,
      isBot: Boolean(m.isBot),
      grandTotal: m.grandTotal || 0,
      connected: m.isBot ? true : (m.disconnectedAt === null && Boolean(m.ws && m.ws.readyState === 1)),
    }));
}

function nextSlotId(room) {
  const used = new Set(room.members.map((m) => m.playerId));
  for (let id = 0; id < 4; id++) {
    if (!used.has(id)) return id;
  }
  return null;
}

function sendRoomJoined(ws, room, member) {
  sendJson(ws, {
    type: 'room_joined',
    roomCode: room.code,
    clientId: member.clientId,
    playerId: member.playerId,
    isHost: member.clientId === room.hostId,
    reconnectToken: member.reconnectToken,
    players: publicPlayers(room),
    selectedGame: room.selectedGame,
    variant: room.variant,
    status: room.status,
    hostDisconnected: room.hostDisconnected,
    activeGame: room.activeGame,
  });
}

const ZERO_INPUT = Object.freeze({
  left: false,
  right: false,
  up: false,
  action: false,
  tap: false,
  gridTap: null,
  axis: 0,
  steerX: 0,
  steerY: 0,
  stickActive: false,
  aimX: 0,
  aimY: 0,
  aimActive: false,
});

function clearRemoteInputOnHost(room, playerId) {
  const host = room.members.find((m) => m.clientId === room.hostId);
  if (host && host.playerId !== playerId && host.ws && host.ws.readyState === 1) {
    sendJson(host.ws, {
      type: 'remote_input',
      playerId,
      input: { ...ZERO_INPUT },
      reset: true,
    });
  }
}

function broadcastRoomUpdate(room) {
  broadcastRoom(room, {
    type: 'room_update',
    players: publicPlayers(room),
    selectedGame: room.selectedGame,
    variant: room.variant,
    status: room.status,
    hostDisconnected: room.hostDisconnected,
  });
}

function removeMemberImmediately(room, clientId, reason = 'left') {
  const target = room.members.find((m) => m.clientId === clientId);
  if (!target) return;

  clearMemberTimers(target);
  const wasHost = room.hostId === clientId;
  // Preserve grandTotal for the lifetime of the party session (including leaves,
  // disconnects, and grace expiry) so rejoining the SAME room restores identity & score.
  if (!target.isBot && target.reconnectToken && (target.grandTotal || 0) > 0) {
    if (!room.departedScores) room.departedScores = new Map();
    pruneDepartedScores(room);
    room.departedScores.set(target.clientId, {
      token: target.reconnectToken,
      grandTotal: target.grandTotal || 0,
      name: target.name,
      departedAt: Date.now(),
    });
  }
  target.reconnectToken = '';
  target.roomCode = null;
  target.ws = null;
  room.members = room.members.filter((m) => m.clientId !== clientId);

  if (room.members.filter((m) => !m.isBot).length === 0) {
    deleteRoom(room);
    return;
  }

  if (wasHost) {
    const connectedMembers = room.members.filter(
      (m) => !m.isBot && m.disconnectedAt === null && m.ws && m.ws.readyState === 1
    );
    if (connectedMembers.length === 0) {
      // No connected human clients remain to host or hold state — clean up entire room consistently
      deleteRoom(room);
      return;
    }
    const nextHost = connectedMembers[0];
    room.hostId = nextHost.clientId;
    room.hostDisconnected = false;
    const wasPlaying = room.status === 'playing';
    if (wasPlaying) {
      room.status = 'lobby';
      room.activeGame = null;
    }
    broadcastRoomUpdate(room);
    broadcastRoom(room, {
      type: 'host_changed',
      newHostId: nextHost.clientId,
      newHostPlayerId: nextHost.playerId,
      reason,
      returnToLobby: wasPlaying,
    });
    return;
  }

  if (!wasHost) {
    clearRemoteInputOnHost(room, target.playerId);
  }
  broadcastRoomUpdate(room);
}

function handleUnexpectedDisconnect(member) {
  if (!member || !member.roomCode) return;
  const room = rooms.get(member.roomCode);
  if (!room) {
    member.roomCode = null;
    return;
  }

  // If the room was never confirmed by its creator (room_ack never arrived),
  // delete immediately so no orphan/duplicate room lingers.
  if (!room.confirmed && room.hostId === member.clientId) {
    deleteRoom(room);
    return;
  }

  // Already marked disconnected
  if (member.disconnectedAt !== null) return;

  member.ws = null;
  member.disconnectedAt = Date.now();
  if (room.hostId === member.clientId) {
    room.hostDisconnected = true;
  } else {
    // Immediately clear stale held inputs on Host so the player doesn't drift/fire while reconnecting
    clearRemoteInputOnHost(room, member.playerId);
  }
  clearMemberTimers(member);
  member.graceTimer = setTimeout(() => {
    const liveRoom = rooms.get(room.code);
    if (!liveRoom) return;
    const liveMember = liveRoom.members.find((m) => m.clientId === member.clientId);
    if (!liveMember || liveMember.disconnectedAt === null) return;
    const reason = liveRoom.hostId === member.clientId ? 'host_timeout' : 'disconnect_timeout';
    removeMemberImmediately(liveRoom, member.clientId, reason);
  }, RECONNECT_GRACE_MS);

  broadcastRoomUpdate(room);
}

const server = http.createServer((req, res) => {
  if (req.url === '/health') {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, rooms: rooms.size }));
    return;
  }
  res.writeHead(200, { 'Content-Type': 'text/plain' });
  res.end('PartyBox 2-3-4 WebSocket Room Server is running.');
});

const wss = new WebSocketServer({ server });

wss.on('connection', (ws) => {
  let activeMember = null;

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
      pruneRecentCreates();
      const requestId = typeof msg.requestId === 'string' && msg.requestId.trim()
        ? msg.requestId.trim()
        : null;

      // Same-socket idempotency: if this exact live socket already created a room
      // for this requestId, return the exact same room_joined instead of creating another room.
      if (requestId) {
        const existing = recentCreates.get(requestId);
        if (existing && existing.ws === ws) {
          const existingRoom = rooms.get(existing.roomCode);
          if (existingRoom && activeMember && activeMember.roomCode === existingRoom.code) {
            sendRoomJoined(ws, existingRoom, activeMember);
            return;
          }
        }
      }

      if (activeMember && activeMember.roomCode) {
        const prevRoom = rooms.get(activeMember.roomCode);
        if (prevRoom) removeMemberImmediately(prevRoom, activeMember.clientId, 'left');
        activeMember = null;
      }

      const code = randomCode();
      const member = {
        clientId: crypto.randomUUID(),
        ws,
        isBot: false,
        name: String(msg.name || 'Host').slice(0, 14),
        roomCode: code,
        playerId: 0,
        grandTotal: 0,
        reconnectToken: generateReconnectToken(),
        disconnectedAt: null,
        graceTimer: null,
      };

      const room = {
        code,
        hostId: member.clientId,
        hostDisconnected: false,
        confirmed: false,
        confirmTimer: null,
        selectedGame: msg.gameId || 'tank_battle',
        variant: msg.variant || 'tictactoe',
        status: 'lobby',
        activeGame: null,
        matchSeq: 0,
        scoredMatchIds: new Set(),
        departedScores: new Map(),
        members: [member],
      };

      // Delete unconfirmed rooms automatically if room_ack never arrives
      room.confirmTimer = setTimeout(() => {
        const live = rooms.get(code);
        if (live && !live.confirmed) {
          deleteRoom(live);
        }
      }, ROOM_CONFIRM_TIMEOUT_MS);

      rooms.set(code, room);
      activeMember = member;

      if (requestId) {
        recentCreates.set(requestId, {
          ws,
          roomCode: code,
          createdAt: Date.now(),
        });
      }

      sendRoomJoined(ws, room, member);
      return;
    }

    if (msg.type === 'room_ack') {
      const ackCode = typeof msg.roomCode === 'string' ? msg.roomCode.trim().toUpperCase() : '';
      if (!activeMember || !activeMember.roomCode) {
        sendJson(ws, {
          type: 'error',
          code: 'RESUME_FAILED',
          message: 'Room confirmation timed out — please create a new room.',
        });
        return;
      }
      const room = rooms.get(activeMember.roomCode);
      if (!room || (ackCode && ackCode !== room.code)) {
        sendJson(ws, {
          type: 'error',
          code: 'RESUME_FAILED',
          message: 'Room confirmation timed out — please create a new room.',
        });
        return;
      }
      if (room.hostId === activeMember.clientId && !room.confirmed) {
        room.confirmed = true;
        if (room.confirmTimer) {
          clearTimeout(room.confirmTimer);
          room.confirmTimer = null;
        }
      }
      return;
    }

    if (msg.type === 'resume_session') {
      const code = typeof msg.roomCode === 'string' ? msg.roomCode.trim().toUpperCase() : '';
      const clientId = typeof msg.clientId === 'string' ? msg.clientId : '';
      const providedToken = msg.reconnectToken;

      const room = rooms.get(code);
      const member = room ? room.members.find((m) => m.clientId === clientId) : null;

      if (
        !room ||
        !member ||
        member.isBot ||
        member.disconnectedAt === null ||
        Date.now() - member.disconnectedAt > RECONNECT_GRACE_MS ||
        !tokensMatch(member.reconnectToken, providedToken)
      ) {
        sendJson(ws, {
          type: 'error',
          code: 'RESUME_FAILED',
          message: 'Session expired — please rejoin or create a room.',
        });
        return;
      }

      // If this socket was previously bound to another member, detach cleanly
      if (activeMember && activeMember !== member && activeMember.roomCode) {
        const prevRoom = rooms.get(activeMember.roomCode);
        if (prevRoom) removeMemberImmediately(prevRoom, activeMember.clientId, 'left');
      }

      clearMemberTimers(member);
      member.disconnectedAt = null;
      member.ws = ws;
      activeMember = member;

      if (room.hostId === member.clientId) {
        room.hostDisconnected = false;
      }

      sendRoomJoined(ws, room, member);
      broadcastRoomUpdate(room);
      return;
    }

    if (msg.type === 'join_room') {
      if (activeMember && activeMember.roomCode) {
        const prevRoom = rooms.get(activeMember.roomCode);
        if (prevRoom) removeMemberImmediately(prevRoom, activeMember.clientId, 'left');
        activeMember = null;
      }

      const code = String(msg.roomCode || '').trim().toUpperCase();
      const room = rooms.get(code);
      if (!room) {
        sendJson(ws, {
          type: 'error',
          code: 'ROOM_NOT_FOUND',
          message: `Room "${code}" not found.`,
        });
        return;
      }
      const slot = nextSlotId(room);
      if (slot === null) {
        sendJson(ws, {
          type: 'error',
          code: 'ROOM_FULL',
          message: `Room "${code}" is full (4/4).`,
        });
        return;
      }

      // If returning player presents matching previousClientId + previousReconnectToken
      // for this exact room, restore their stable identity & preserved grandTotal!
      pruneDepartedScores(room);
      let restoredClientId = null;
      let restoredScore = 0;
      const prevClientId = typeof msg.previousClientId === 'string' ? msg.previousClientId : '';
      const prevToken = msg.previousReconnectToken;
      if (prevClientId && prevToken && room.departedScores && room.departedScores.has(prevClientId)) {
        const saved = room.departedScores.get(prevClientId);
        if (tokensMatch(saved.token, prevToken)) {
          const alreadyActive = room.members.some((m) => m.clientId === prevClientId);
          if (!alreadyActive) {
            restoredClientId = prevClientId;
            restoredScore = saved.grandTotal || 0;
            room.departedScores.delete(prevClientId);
          }
        }
      }

      const member = {
        clientId: restoredClientId || crypto.randomUUID(),
        ws,
        isBot: false,
        name: String(msg.name || `P${slot + 1}`).slice(0, 14),
        roomCode: code,
        playerId: slot,
        grandTotal: restoredScore,
        reconnectToken: generateReconnectToken(),
        disconnectedAt: null,
        graceTimer: null,
      };
      room.members.push(member);
      activeMember = member;

      sendRoomJoined(ws, room, member);
      broadcastRoomUpdate(room);
      return;
    }

    if (msg.type === 'leave_room') {
      if (activeMember && activeMember.roomCode) {
        const room = rooms.get(activeMember.roomCode);
        if (room) removeMemberImmediately(room, activeMember.clientId, 'left');
        activeMember = null;
      }
      return;
    }

    if (!activeMember || !activeMember.roomCode) return;
    const room = rooms.get(activeMember.roomCode);
    if (!room) return;

    if (msg.type === 'add_bot' && activeMember.clientId === room.hostId) {
      if (room.status !== 'lobby') return;
      const requested = Number.isInteger(msg.count) ? Math.max(1, Math.min(3, msg.count)) : 1;
      let added = 0;
      for (let i = 0; i < requested; i++) {
        const slot = nextSlotId(room);
        if (slot === null) break;
        room.members.push({
          clientId: `bot-${crypto.randomUUID()}`,
          ws: null,
          isBot: true,
          name: `Bot ${slot + 1}`,
          roomCode: room.code,
          playerId: slot,
          grandTotal: 0,
          reconnectToken: '',
          disconnectedAt: null,
          graceTimer: null,
        });
        added += 1;
      }
      if (added > 0) {
        broadcastRoomUpdate(room);
      }
      return;
    }

    if (msg.type === 'remove_bot' && activeMember.clientId === room.hostId) {
      if (room.status !== 'lobby') return;
      const targetBot = typeof msg.clientId === 'string' && msg.clientId
        ? room.members.find((m) => m.isBot && m.clientId === msg.clientId)
        : [...room.members].filter((m) => m.isBot).sort((a, b) => b.playerId - a.playerId)[0];
      if (!targetBot) return;
      room.members = room.members.filter((m) => m.clientId !== targetBot.clientId);
      broadcastRoomUpdate(room);
      return;
    }

    if (msg.type === 'select_game' && activeMember.clientId === room.hostId) {
      room.selectedGame = msg.gameId || room.selectedGame;
      room.variant = msg.variant || room.variant;
      broadcastRoomUpdate(room);
      return;
    }

    if (msg.type === 'start_game' && activeMember.clientId === room.hostId) {
      const gameId = msg.gameId || room.selectedGame;
      const variant = msg.variant || room.variant || 'tictactoe';
      const roomPlayerIds = room.members.map((m) => m.playerId).sort((a, b) => a - b);
      const validIdSet = new Set(roomPlayerIds);
      const requestedPlayers = Array.isArray(msg.activePlayers) && msg.activePlayers.length > 0
        ? [...new Set(msg.activePlayers.filter((id) => validIdSet.has(id)))]
        : roomPlayerIds;
      const activePlayers = requestedPlayers.length > 0 ? requestedPlayers : roomPlayerIds;

      if (!isSupportedOnlineCount(gameId, activePlayers.length)) {
        const reqText = TWO_OR_FOUR_ONLY.has(gameId)
          ? 'Requires 2 or 4 players.'
          : 'Requires 2–4 players.';
        sendJson(ws, {
          type: 'error',
          code: 'INVALID_PLAYER_COUNT',
          message: `Cannot start ${gameId}: ${reqText}`,
        });
        return;
      }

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

    if (msg.type === 'match_result' && activeMember.clientId === room.hostId) {
      const matchId = typeof msg.matchId === 'string' ? msg.matchId : '';
      if (
        !matchId ||
        !room.activeGame ||
        room.activeGame.matchId !== matchId ||
        room.scoredMatchIds.has(matchId)
      ) {
        return;
      }
      room.scoredMatchIds.add(matchId);
      const rawWinners = Array.isArray(msg.winnerIds) ? [...new Set(msg.winnerIds)] : [];
      const lockedBySlot = new Map(
        room.activeGame.players.map((p) => [p.playerId, p.clientId])
      );
      let updated = false;
      for (const pid of rawWinners) {
        const winnerClientId = lockedBySlot.get(pid);
        if (!winnerClientId) continue;
        const member = room.members.find((m) => m.clientId === winnerClientId);
        if (member) {
          member.grandTotal = (member.grandTotal || 0) + 1;
          updated = true;
        } else if (room.departedScores && room.departedScores.has(winnerClientId)) {
          // Even if the winner disconnected slightly before match end, preserve their earned point!
          const saved = room.departedScores.get(winnerClientId);
          saved.grandTotal = (saved.grandTotal || 0) + 1;
        }
      }
      room.activeGame.scored = true;
      if (updated) {
        room.activeGame.players = publicPlayers(room);
        broadcastRoomUpdate(room);
      }
      return;
    }

    if (msg.type === 'input') {
      // Relay guest inputs directly to host
      const host = room.members.find((m) => m.clientId === room.hostId);
      if (host && host.clientId !== activeMember.clientId && host.ws) {
        sendJson(host.ws, {
          type: 'remote_input',
          playerId: activeMember.playerId,
          input: msg.input,
        });
      }
      return;
    }

    if (msg.type === 'state_snapshot' && activeMember.clientId === room.hostId) {
      broadcastRoom(
        room,
        {
          type: 'state_snapshot',
          gameId: msg.gameId,
          state: msg.state,
          countdown: typeof msg.countdown === 'number' ? msg.countdown : undefined,
        },
        activeMember.clientId
      );
      return;
    }

    if (msg.type === 'state_snapshot_private' && activeMember.clientId === room.hostId) {
      const target = room.members.find((m) => m.clientId === msg.targetClientId);
      if (target && target.ws && target.ws.readyState === 1) {
        sendJson(target.ws, {
          type: 'state_snapshot',
          gameId: msg.gameId,
          state: msg.state,
          countdown: typeof msg.countdown === 'number' ? msg.countdown : undefined,
        });
      }
      return;
    }

    if (msg.type === 'return_lobby' && activeMember.clientId === room.hostId) {
      room.status = 'lobby';
      room.activeGame = null;
      broadcastRoom(room, { type: 'return_lobby' });
    }
  });

  ws.on('close', () => {
    // Only disconnect if this exact socket is still the active socket for activeMember
    if (activeMember && activeMember.ws === ws) {
      handleUnexpectedDisconnect(activeMember);
    }
  });
  ws.on('error', () => {
    if (activeMember && activeMember.ws === ws) {
      handleUnexpectedDisconnect(activeMember);
    }
  });
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`PartyBox 2-3-4 WebSocket server listening on ws://0.0.0.0:${PORT}`);
});
