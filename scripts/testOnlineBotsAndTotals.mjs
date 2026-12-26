import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const root = process.cwd();
const outDir = path.join(root, '.tmp-bots-totals');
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
      'src/games/playerRules.ts',
    ],
    { stdio: 'inherit' }
  );

  const {
    GAME_SUPPORTED_PLAYERS,
    isPlayerCountSupported,
    getPlayerCountRequirementLabel,
    supportsOnlineBots,
  } = require(path.join(outDir, 'games', 'playerRules.js'));

  // 1. Verify exact supported player counts across all 27 games
  const allGameIds = Object.keys(GAME_SUPPORTED_PLAYERS);
  assert.equal(allGameIds.length, 27, 'Must map all 27 mini-games');
  const twoOrFour = ['tug_masters', 'penalty_panic', 'mini_football', 'mini_cricket', 'cops_vs_robbers'];
  for (const gid of allGameIds) {
    assert.equal(isPlayerCountSupported(gid, 1), false, `${gid} must lock 1P online`);
    assert.equal(isPlayerCountSupported(gid, 2), true, `${gid} must unlock 2P`);
    assert.equal(isPlayerCountSupported(gid, 4), true, `${gid} must unlock 4P`);
    if (twoOrFour.includes(gid)) {
      assert.equal(isPlayerCountSupported(gid, 3), false, `${gid} must lock 3P`);
      assert.equal(getPlayerCountRequirementLabel(gid), 'Requires 2 or 4 players');
    } else {
      assert.equal(isPlayerCountSupported(gid, 3), true, `${gid} must unlock 3P`);
      assert.equal(getPlayerCountRequirementLabel(gid), 'Requires 2–4 players');
    }
    assert.equal(supportsOnlineBots(gid), true, `${gid} supports real computeBotInput AI`);
  }
  console.log('PASS Exact player-count locking & bot-support matrix (all 27 games)');

  // 2. Live WebSocket server integration tests
  const WebSocket = require(path.join(root, 'server', 'node_modules', 'ws'));
  const port = 18855;
  const proc = spawn(process.execPath, [path.join(root, 'server', 'server.mjs')], {
    env: { ...process.env, PORT: String(port), RECONNECT_GRACE_MS: '450' },
    stdio: 'pipe',
  });

  const ready = new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('Server timeout')), 5000);
    proc.stdout.on('data', (d) => {
      if (String(d).includes('listening')) {
        clearTimeout(t);
        resolve();
      }
    });
  });

  const openWs = () =>
    new Promise((resolve, reject) => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}`);
      ws.once('open', () => resolve(ws));
      ws.once('error', reject);
    });

  const waitMsg = (ws, pred, label, ms = 3000) =>
    new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error(`Timeout: ${label}`)), ms);
      const fn = (raw) => {
        const m = JSON.parse(String(raw));
        if (pred(m)) {
          clearTimeout(t);
          ws.off('message', fn);
          resolve(m);
        }
      };
      ws.on('message', fn);
    });

  try {
    await ready;
    const host = await openWs();
    const guest = await openWs();

    // Create room -> MUST contain ONLY 1 human player, NO auto-bots, grandTotal=0
    const hjP = waitMsg(host, (m) => m.type === 'room_joined', 'host create');
    host.send(JSON.stringify({ type: 'create_room', name: 'Alice', requestId: 'bt-1' }));
    const hj = await hjP;
    host.send(JSON.stringify({ type: 'room_ack', roomCode: hj.roomCode }));
    assert.equal(hj.players.length, 1, 'Room must start with ONLY the human host (no auto bots)');
    assert.equal(hj.players[0].isBot, false);
    assert.equal(hj.players[0].grandTotal, 0);

    // Server rejects starting 1P online game
    const err1P = waitMsg(host, (m) => m.type === 'error' && m.code === 'INVALID_PLAYER_COUNT', '1P rejected');
    host.send(JSON.stringify({ type: 'start_game', gameId: 'mini_football', activePlayers: [0], seed: 1 }));
    await err1P;
    const err1PTank = waitMsg(host, (m) => m.type === 'error' && m.code === 'INVALID_PLAYER_COUNT', '1P tank rejected');
    host.send(JSON.stringify({ type: 'start_game', gameId: 'tank_battle', activePlayers: [0], seed: 2 }));
    await err1PTank;
    console.log('PASS Server rejects unsupported 1P launches');

    // Guest joins -> 2 humans, no bots
    const guP = waitMsg(host, (m) => m.type === 'room_update' && m.players.length === 2, 'host sees guest');
    const gjP = waitMsg(guest, (m) => m.type === 'room_joined', 'guest join');
    guest.send(JSON.stringify({ type: 'join_room', roomCode: hj.roomCode, name: 'Bob' }));
    const gj = await gjP;
    guest.send(JSON.stringify({ type: 'room_ack', roomCode: hj.roomCode }));
    const gu = await guP;
    assert.deepEqual(gu.players.map((p) => p.name), ['Alice', 'Bob']);

    // Guest CANNOT add bots (host-only!)
    guest.send(JSON.stringify({ type: 'add_bot', count: 1 }));
    await new Promise((r) => setTimeout(r, 120));

    // Host adds 1 bot -> 3 total (2 humans + 1 bot). Both clients receive identical order.
    const hostBotP = waitMsg(host, (m) => m.type === 'room_update' && m.players.length === 3, 'host sees bot');
    const guestBotP = waitMsg(guest, (m) => m.type === 'room_update' && m.players.length === 3, 'guest sees bot');
    host.send(JSON.stringify({ type: 'add_bot', count: 1 }));
    const [hb, gb] = await Promise.all([hostBotP, guestBotP]);
    assert.deepEqual(hb.players, gb.players, 'Host & Guest must see identical player/bot list & order');
    assert.equal(hb.players[2].isBot, true);
    assert.equal(hb.players[2].grandTotal, 0);

    // At 3 players (2H+1B), server REJECTS 2P/4P-only game!
    const err3P = waitMsg(host, (m) => m.type === 'error' && m.code === 'INVALID_PLAYER_COUNT', '3P rejected');
    host.send(JSON.stringify({ type: 'start_game', gameId: 'cops_vs_robbers', activePlayers: [0, 1, 2], seed: 3 }));
    await err3P;
    console.log('PASS Server rejects unsupported 3P launch for 2P/4P-only game');

    // Host adds 2 more bots -> capped at max 4 total!
    const host4P = waitMsg(host, (m) => m.type === 'room_update' && m.players.length === 4, 'cap at 4');
    host.send(JSON.stringify({ type: 'add_bot', count: 2 }));
    const h4 = await host4P;
    assert.equal(h4.players.length, 4, 'Max total players including bots must be 4');

    // 3rd human tries to join 4/4 room -> ROOM_FULL
    const extra = await openWs();
    const fullP = waitMsg(extra, (m) => m.type === 'error' && m.code === 'ROOM_FULL', 'room full');
    extra.send(JSON.stringify({ type: 'join_room', roomCode: hj.roomCode, name: 'Eve' }));
    await fullP;
    extra.close();
    console.log('PASS Optional bots obey max 4 cap & ROOM_FULL enforced');

    // Start 4P game (now unlocked at 4 total: Alice, Bob, Bot 3, Bot 4)
    const gsH = waitMsg(host, (m) => m.type === 'game_start' && m.matchId === 'm-1', 'host game start');
    const gsG = waitMsg(guest, (m) => m.type === 'game_start' && m.matchId === 'm-1', 'guest game start');
    host.send(JSON.stringify({ type: 'start_game', matchId: 'm-1', gameId: 'cops_vs_robbers', activePlayers: [0, 1, 2, 3], seed: 99 }));
    await Promise.all([gsH, gsG]);

    // Adding/removing bots while playing is ignored
    host.send(JSON.stringify({ type: 'remove_bot' }));
    await new Promise((r) => setTimeout(r, 120));

    // Guest CANNOT report match_result
    guest.send(JSON.stringify({ type: 'match_result', matchId: 'm-1', winnerIds: [1] }));
    await new Promise((r) => setTimeout(r, 100));

    // Host reports match_result: Alice (0) & Bot 3 (2) win -> grandTotal +1 each!
    const srH = waitMsg(host, (m) => m.type === 'room_update' && m.players[0].grandTotal === 1, 'host grand total');
    const srG = waitMsg(guest, (m) => m.type === 'room_update' && m.players[0].grandTotal === 1, 'guest grand total');
    host.send(JSON.stringify({ type: 'match_result', matchId: 'm-1', winnerIds: [0, 2] }));
    const [sruH, sruG] = await Promise.all([srH, srG]);
    assert.deepEqual(
      sruH.players.map((p) => [p.name, p.isBot, p.grandTotal]),
      sruG.players.map((p) => [p.name, p.isBot, p.grandTotal])
    );
    assert.deepEqual(sruH.players.map((p) => p.grandTotal), [1, 0, 1, 0]);

    // Duplicate match_result for SAME matchId MUST be ignored (no double scoring!)
    host.send(JSON.stringify({ type: 'match_result', matchId: 'm-1', winnerIds: [0, 1, 2, 3] }));
    await new Promise((r) => setTimeout(r, 120));

    // Return to lobby -> scores PRESERVED; host removes one bot cleanly
    const rlP = waitMsg(host, (m) => m.type === 'return_lobby', 'return lobby');
    host.send(JSON.stringify({ type: 'return_lobby' }));
    await rlP;
    const rbP = waitMsg(host, (m) => m.type === 'room_update' && m.players.length === 3, 'remove bot');
    host.send(JSON.stringify({ type: 'remove_bot', clientId: sruH.players[3].clientId }));
    const rb = await rbP;
    assert.equal(rb.players.length, 3);
    assert.equal(rb.players.find((p) => p.clientId === hj.clientId).grandTotal, 1, 'Alice score preserved after return_lobby & bot removal');
    assert.equal(rb.players.find((p) => p.isBot).grandTotal, 1, 'Bot 3 score preserved');
    console.log('PASS Server-authoritative idempotent grand totals & lobby bot removal verified');

    // Test temporary disconnect + resume_session preserves Bob's grandTotal (first award Bob a win!)
    const m2H = waitMsg(host, (m) => m.type === 'game_start' && m.matchId === 'm-2', 'm-2 start');
    host.send(JSON.stringify({ type: 'start_game', matchId: 'm-2', gameId: 'tank_battle', activePlayers: [0, 1, 2], seed: 100 }));
    await m2H;
    const bobWinP = waitMsg(host, (m) => m.type === 'room_update' && m.players.find((p) => p.clientId === gj.clientId)?.grandTotal === 1, 'bob win 1');
    host.send(JSON.stringify({ type: 'match_result', matchId: 'm-2', winnerIds: [1] }));
    await bobWinP;
    const rl2 = waitMsg(host, (m) => m.type === 'return_lobby', 'return lobby 2');
    host.send(JSON.stringify({ type: 'return_lobby' }));
    await rl2;

    // Bob drops temporarily inside grace -> resume_session restores identity & score = 1
    guest.terminate();
    await new Promise((r) => setTimeout(r, 80));
    const guest2 = await openWs();
    const resP = waitMsg(guest2, (m) => m.type === 'room_joined', 'bob resume');
    guest2.send(JSON.stringify({
      type: 'resume_session',
      roomCode: hj.roomCode,
      clientId: gj.clientId,
      reconnectToken: gj.reconnectToken,
    }));
    const resMsg = await resP;
    assert.equal(resMsg.clientId, gj.clientId);
    assert.equal(resMsg.players.find((p) => p.clientId === gj.clientId).grandTotal, 1, 'Score preserved on resume');
    console.log('PASS Temporary disconnect + resume preserves identity & grand total');

    // Bob drops permanently past grace (450ms) -> rejoin SAME room with previousClientId + token restores score!
    const bobToken2 = resMsg.reconnectToken;
    guest2.terminate();
    await waitMsg(host, (m) => m.type === 'room_update' && m.players.length === 2, 'bob grace expired', 2000);

    // Imposter tries to steal Bob's score with wrong token -> MUST get fresh clientId & score 0!
    const imposter = await openWs();
    const impP = waitMsg(imposter, (m) => m.type === 'room_joined', 'imposter join');
    imposter.send(JSON.stringify({
      type: 'join_room',
      roomCode: hj.roomCode,
      name: 'FakeBob',
      previousClientId: gj.clientId,
      previousReconnectToken: 'wrong-token-000',
    }));
    const imp = await impP;
    assert.notEqual(imp.clientId, gj.clientId, 'Wrong token must NOT steal player identity');
    assert.equal(imp.players.find((p) => p.clientId === imp.clientId).grandTotal, 0, 'Wrong token must NOT steal grandTotal');
    imposter.send(JSON.stringify({ type: 'leave_room' }));
    imposter.close();
    await new Promise((r) => setTimeout(r, 80));

    // Real Bob rejoins with valid previousClientId + token -> restores identity & grandTotal = 1!
    const guest3 = await openWs();
    const rejoinP = waitMsg(guest3, (m) => m.type === 'room_joined', 'bob rejoin same room');
    guest3.send(JSON.stringify({
      type: 'join_room',
      roomCode: hj.roomCode,
      name: 'Bob',
      previousClientId: gj.clientId,
      previousReconnectToken: bobToken2,
    }));
    const rejoined = await rejoinP;
    assert.equal(rejoined.clientId, gj.clientId, 'Valid token must restore exact player identity');
    assert.equal(rejoined.players.find((p) => p.clientId === gj.clientId).grandTotal, 1, 'Valid token must restore preserved grandTotal');
    console.log('PASS Grace-expired rejoin restores identity & grandTotal (and rejects wrong token)');

    // Intentional leave_room -> rejoin SAME room still restores identity & grandTotal = 1!
    const bobToken3 = rejoined.reconnectToken;
    guest3.send(JSON.stringify({ type: 'leave_room' }));
    guest3.close();
    await waitMsg(host, (m) => m.type === 'room_update' && m.players.length === 2, 'bob left lobby');
    const guest4 = await openWs();
    const rejoinAfterLeaveP = waitMsg(guest4, (m) => m.type === 'room_joined', 'bob rejoin after leave');
    guest4.send(JSON.stringify({
      type: 'join_room',
      roomCode: hj.roomCode,
      name: 'Bob',
      previousClientId: gj.clientId,
      previousReconnectToken: bobToken3,
    }));
    const rejoinedAfterLeave = await rejoinAfterLeaveP;
    assert.equal(rejoinedAfterLeave.clientId, gj.clientId, 'Leave + rejoin same room must restore identity');
    assert.equal(rejoinedAfterLeave.players.find((p) => p.clientId === gj.clientId).grandTotal, 1, 'Leave + rejoin same room must restore grandTotal');
    console.log('PASS Leave lobby + rejoin same room restores identity & grandTotal');

    // Host drops permanently -> human Guest (Bob), NEVER Bot 3, must be promoted to Host!
    const hcP = waitMsg(guest4, (m) => m.type === 'host_changed', 'guest promoted not bot');
    host.close();
    const hc = await hcP;
    assert.equal(hc.newHostId, gj.clientId, 'Human guest must become host, NEVER a bot');
    console.log('PASS Bot is never promoted to host on host expiry');

    // Remaining human leaves -> room deleted even though Bot 3 is still listed in room
    guest4.send(JSON.stringify({ type: 'leave_room' }));
    guest4.close();
    await new Promise((r) => setTimeout(r, 120));
    const health = await fetch(`http://127.0.0.1:${port}/health`).then((r) => r.json());
    assert.equal(health.rooms, 0, 'Room with zero humans must be deleted cleanly');
    console.log('PASS Room containing only bots deletes cleanly when last human leaves');

    // Test adding 3 bots straight away in a fresh 1-human room -> 4/4 total
    const solo = await openWs();
    const sjP = waitMsg(solo, (m) => m.type === 'room_joined', 'solo create');
    solo.send(JSON.stringify({ type: 'create_room', name: 'Solo', requestId: 'bt-solo' }));
    const sj = await sjP;
    solo.send(JSON.stringify({ type: 'room_ack', roomCode: sj.roomCode }));
    const s4P = waitMsg(solo, (m) => m.type === 'room_update' && m.players.length === 4, 'solo +3 bots');
    solo.send(JSON.stringify({ type: 'add_bot', count: 3 }));
    const s4 = await s4P;
    assert.equal(s4.players.filter((p) => p.isBot).length, 3, 'Host can add 3 bots when 3 slots are open');
    solo.send(JSON.stringify({ type: 'leave_room' }));
    solo.close();
    console.log('PASS Host can add 1, 2, or 3 bots within available room capacity');

    console.log('\nAll online locking, optional bot & grand total tests passed!');
  } finally {
    proc.kill();
  }
} finally {
  fs.rmSync(outDir, { recursive: true, force: true });
}
