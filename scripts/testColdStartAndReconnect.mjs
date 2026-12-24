import { execFileSync, spawn } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const root = process.cwd();
const outDir = path.join(root, '.tmp-coldstart');
const tscPath = path.join(root, 'node_modules', 'typescript', 'bin', 'tsc');

fs.rmSync(outDir, { recursive: true, force: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function startRoomServer(port, extraEnv = {}) {
  const proc = spawn(process.execPath, [path.join(root, 'server', 'server.mjs')], {
    env: { ...process.env, PORT: String(port), ...extraEnv },
    stdio: 'pipe',
  });
  const ready = new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`Server ${port} start timeout`)), 5000);
    proc.stdout.on('data', (d) => {
      if (String(d).includes('listening')) {
        clearTimeout(t);
        resolve();
      }
    });
  });
  return { proc, ready };
}

async function getHealth(port) {
  const res = await fetch(`http://127.0.0.1:${port}/health`);
  return { status: res.status, cors: res.headers.get('access-control-allow-origin'), body: await res.json() };
}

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
      'src/net/sessionState.ts',
      'src/net/appStateLifecycle.ts',
      'src/net/onlineClient.ts',
    ],
    { stdio: 'inherit' }
  );

  const WebSocket = require(path.join(root, 'server', 'node_modules', 'ws'));
  const { WebSocketServer } = WebSocket;
  globalThis.WebSocket = WebSocket;

  // Minimal react-native stub for serverConfig.ts
  const Module = require('node:module');
  const origLoad = Module._load;
  Module._load = function (req, parent, isMain) {
    if (req === 'react-native') {
      return { Platform: { OS: 'web' }, NativeModules: {} };
    }
    return origLoad.call(this, req, parent, isMain);
  };

  const {
    OnlineClient,
    DEFAULT_HEARTBEAT_POLICY,
  } = require(path.join(outDir, 'net', 'onlineClient.js'));
  const { createAppStateLifecycle } = require(path.join(outDir, 'net', 'appStateLifecycle.js'));
  const {
    resolveRetryPlan,
    resolveActivePlayers,
    clearDisconnectedRemoteInputs,
  } = require(path.join(outDir, 'net', 'sessionState.js'));
  const { EMPTY_INPUT } = require(path.join(outDir, 'types.js'));
  const {
    PRODUCTION_WS_SERVER_URL,
    detectDefaultServerUrl,
    detectLocalDevServerUrl,
    isRemoteSecureUrl,
    toHealthUrl,
  } = require(path.join(outDir, 'config', 'serverConfig.js'));

  const origWsEnv = process.env.EXPO_PUBLIC_WS_SERVER_URL;
  try {
    assert.equal(PRODUCTION_WS_SERVER_URL, 'wss://party-mini-games-cixf.onrender.com');
    delete process.env.EXPO_PUBLIC_WS_SERVER_URL;
    assert.equal(detectDefaultServerUrl(), 'wss://party-mini-games-cixf.onrender.com');
    process.env.EXPO_PUBLIC_WS_SERVER_URL = '   ';
    assert.equal(detectDefaultServerUrl(), 'wss://party-mini-games-cixf.onrender.com');
    process.env.EXPO_PUBLIC_WS_SERVER_URL = 'not-a-valid-url';
    assert.equal(detectDefaultServerUrl(), 'wss://party-mini-games-cixf.onrender.com');
    process.env.EXPO_PUBLIC_WS_SERVER_URL = 'https://party-mini-games-cixf.onrender.com';
    assert.equal(detectDefaultServerUrl(), 'wss://party-mini-games-cixf.onrender.com');
    process.env.EXPO_PUBLIC_WS_SERVER_URL = 'ws://192.168.1.10:8787';
    assert.equal(detectDefaultServerUrl(), 'ws://192.168.1.10:8787');
    assert.equal(isRemoteSecureUrl(PRODUCTION_WS_SERVER_URL), true);
    assert.equal(isRemoteSecureUrl('ws://192.168.1.10:8787'), false);
    assert.equal(
      toHealthUrl(PRODUCTION_WS_SERVER_URL),
      'https://party-mini-games-cixf.onrender.com/health'
    );
    assert.ok(/^ws:\/\/.+:8787$/.test(detectLocalDevServerUrl()));
    console.log('PASS Server config (Render wss:// default, https:// /health, env guard & local dev preserved)');
  } finally {
    if (origWsEnv === undefined) delete process.env.EXPO_PUBLIC_WS_SERVER_URL;
    else process.env.EXPO_PUBLIC_WS_SERVER_URL = origWsEnv;
  }

  assert.equal(toHealthUrl('wss://partybox.onrender.com'), 'https://partybox.onrender.com/health');
  assert.equal(toHealthUrl('ws://127.0.0.1:8787'), 'http://127.0.0.1:8787/health');
  assert.equal(toHealthUrl('invalid-url'), null);

  // Adaptive heartbeat default policy bounds check:
  assert.ok(
    DEFAULT_HEARTBEAT_POLICY.playingPingAfterMs >= 6_000 &&
      DEFAULT_HEARTBEAT_POLICY.playingPingAfterMs <= 8_000,
    `Active match ping threshold must be 6-8s (got ${DEFAULT_HEARTBEAT_POLICY.playingPingAfterMs})`
  );
  assert.ok(
    DEFAULT_HEARTBEAT_POLICY.playingTimeoutMs >= 12_000 &&
      DEFAULT_HEARTBEAT_POLICY.playingTimeoutMs <= 15_000,
    `Active match silence timeout must be 12-15s (got ${DEFAULT_HEARTBEAT_POLICY.playingTimeoutMs})`
  );
  assert.ok(
    DEFAULT_HEARTBEAT_POLICY.lobbyPingAfterMs >= 15_000 &&
      DEFAULT_HEARTBEAT_POLICY.lobbyPingAfterMs <= 20_000,
    `Idle lobby heartbeat must be 15-20s (got ${DEFAULT_HEARTBEAT_POLICY.lobbyPingAfterMs})`
  );
  assert.ok(
    DEFAULT_HEARTBEAT_POLICY.playingTimeoutMs + 500 + 3_500 <= 20_000,
    'Playing silence timeout + first reconnect attempt must fit inside 20s server grace'
  );
  console.log(
    `PASS Adaptive heartbeat policy bounds (playing=${DEFAULT_HEARTBEAT_POLICY.playingPingAfterMs}/${DEFAULT_HEARTBEAT_POLICY.playingTimeoutMs}ms, lobby=${DEFAULT_HEARTBEAT_POLICY.lobbyPingAfterMs}/${DEFAULT_HEARTBEAT_POLICY.lobbyTimeoutMs}ms)`
  );

  // AppState lifecycle unit tests (transient inactive ignored, background pauses, deduped foreground)
  {
    let hasSession = false;
    let bgCalls = 0;
    let fgCalls = 0;
    let resolveFg = null;
    const lifecycle = createAppStateLifecycle({
      hasSession: () => hasSession,
      onEnterBackground: () => { bgCalls += 1; },
      onResumeForeground: () => {
        fgCalls += 1;
        return new Promise((r) => { resolveFg = r; });
      },
    });

    // Transient states ignored
    assert.equal(lifecycle.handleStateChange('inactive'), 'ignored');
    assert.equal(lifecycle.handleStateChange('unknown'), 'ignored');
    assert.equal(bgCalls, 0);

    // No session (HomeScreen): foreground return does zero network work
    assert.equal(lifecycle.handleStateChange('background'), 'background');
    assert.equal(bgCalls, 1);
    assert.equal(lifecycle.handleStateChange('background'), 'ignored'); // duplicate ignored
    assert.equal(lifecycle.handleStateChange('active'), 'foreground_no_session');
    assert.equal(fgCalls, 0);

    // With session: rapid background -> active -> background -> active dedupes foreground check
    hasSession = true;
    assert.equal(lifecycle.handleStateChange('inactive'), 'ignored');
    assert.equal(lifecycle.handleStateChange('background'), 'background');
    assert.equal(bgCalls, 2);
    assert.equal(lifecycle.handleStateChange('inactive'), 'ignored');
    assert.equal(lifecycle.handleStateChange('active'), 'foreground');
    assert.equal(fgCalls, 1);
    assert.equal(lifecycle.handleStateChange('active'), 'ignored'); // already active

    // Finish first foreground check cleanly
    resolveFg();
    await sleep(10);
    assert.equal(lifecycle.isCheckInFlight(), false);

    // Repeated cycle works normally again
    assert.equal(lifecycle.handleStateChange('background'), 'background');
    assert.equal(lifecycle.handleStateChange('active'), 'foreground');
    assert.equal(fgCalls, 2);
    resolveFg();
    await sleep(10);
    console.log('PASS AppState lifecycle (inactive ignored, no-session quiet, dedupe & repeat transitions)');
  }

  // Pure sessionState helper checks (retry plan, edited form details, roster lock, remote input reset)
  {
    const session = {
      serverUrl: 'wss://srv.example.com',
      roomCode: 'ABCD',
      clientId: 'c-1',
      reconnectToken: 'tok-xyz',
    };
    const pendingCreate = {
      kind: 'create',
      serverUrl: 'ws://old:8787',
      name: 'OldHost',
      requestId: 'cr-1',
    };
    // 1. Established session -> Retry resumes existing session (even if user edited form inputs)
    const resumePlan = resolveRetryPlan(session, pendingCreate, {
      serverUrl: 'ws://new:8787',
      name: 'NewName',
      roomCode: 'WXYZ',
    });
    assert.deepEqual(resumePlan, { kind: 'resume', session });

    // 2. After RESUME_FAILED (session cleared & no pending action) -> Retry unavailable
    assert.deepEqual(resolveRetryPlan(null, null), { kind: 'none' });

    // 3. Pending create edited URL/name -> uses NEW URL/name and fresh requestId
    const editedCreate = resolveRetryPlan(
      null,
      pendingCreate,
      { serverUrl: 'wss://fresh.onrender.com', name: 'NewHost', roomCode: '' },
      () => 'cr-fresh'
    );
    assert.deepEqual(editedCreate, {
      kind: 'action',
      action: {
        kind: 'create',
        serverUrl: 'wss://fresh.onrender.com',
        name: 'NewHost',
        requestId: 'cr-fresh',
      },
    });

    // 4. Pending create unchanged URL -> keeps idempotent requestId with edited name
    const sameUrlCreate = resolveRetryPlan(
      null,
      pendingCreate,
      { serverUrl: 'ws://old:8787', name: 'Renamed', roomCode: '' },
      () => 'cr-should-not-use'
    );
    assert.equal(sameUrlCreate.action.requestId, 'cr-1');
    assert.equal(sameUrlCreate.action.name, 'Renamed');

    // 5. Pending join edited roomCode/name/URL -> uses NEW values; invalid <4 char code -> none
    const pendingJoin = { kind: 'join', serverUrl: 'ws://old:8787', name: 'G1', roomCode: 'OLD1' };
    const editedJoin = resolveRetryPlan(null, pendingJoin, {
      serverUrl: 'ws://new:8787',
      name: 'G2',
      roomCode: 'new2',
    });
    assert.deepEqual(editedJoin, {
      kind: 'action',
      action: { kind: 'join', serverUrl: 'ws://new:8787', name: 'G2', roomCode: 'NEW2' },
    });
    assert.deepEqual(
      resolveRetryPlan(null, pendingJoin, { serverUrl: 'ws://new:8787', name: 'G2', roomCode: 'AB' }),
      { kind: 'none' }
    );
    console.log('PASS Retry plan (established resume, RESUME_FAILED none, edited URL/name/roomCode)');

    // Active match player locking
    const locked = [0, 1];
    const lobbyPlayers = [
      { clientId: 'a', playerId: 0, name: 'H', isHost: true, connected: true },
      { clientId: 'b', playerId: 1, name: 'G1', isHost: false, connected: false },
      { clientId: 'c', playerId: 2, name: 'Late', isHost: false, connected: true },
    ];
    assert.deepEqual(resolveActivePlayers(true, locked, lobbyPlayers, 2), [0, 1], 'Locked match roster must ignore mid-match joins/drops');
    assert.deepEqual(resolveActivePlayers(true, [0, 1], [lobbyPlayers[0]], 2), [0, 1], 'Locked match roster must ignore mid-match expiry');
    assert.deepEqual(resolveActivePlayers(true, null, [lobbyPlayers[0], lobbyPlayers[2]], 2), [0, 2], 'Lobby roster updates normally once unlocked');
    console.log('PASS Active match roster locking & lobby unlock behavior');

    // Disconnected/expired remote input cleanup
    const remoteInputs = {
      0: { ...EMPTY_INPUT(), steerX: 0.9, action: true },
      1: { ...EMPTY_INPUT(), steerX: -1, steerY: 0.8, stickActive: true, action: true, tap: true, gridTap: 5 },
      2: { ...EMPTY_INPUT(), aimX: 1, aimActive: true },
      3: EMPTY_INPUT(),
    };
    const cleared = clearDisconnectedRemoteInputs(
      remoteInputs,
      lobbyPlayers,
      [
        { clientId: 'a', playerId: 0, name: 'H', isHost: true, connected: true },
        { clientId: 'b', playerId: 1, name: 'G1', isHost: false, connected: false },
      ],
      0
    );
    assert.deepEqual(cleared.sort(), [1, 2]);
    assert.deepEqual(remoteInputs[1], EMPTY_INPUT(), 'Disconnected guest input (incl. tap/gridTap) must be zeroed');
    assert.deepEqual(remoteInputs[2], EMPTY_INPUT(), 'Expired guest input must be zeroed');
    assert.equal(remoteInputs[0].steerX, 0.9, 'Host self input must never be cleared');
    console.log('PASS Disconnected/expired remote input cleanup (incl. tap/gridTap)');
  }

  // ---------------------------------------------------------------------------
  // A. Cold-start simulation (503 -> awake), timeout+retry, and cancel mid-retry
  // ---------------------------------------------------------------------------
  {
    const mockPort = 18810;
    let awake = false;
    let healthHits = 0;
    let wsUpgradesRejected = 0;
    const mockHttp = http.createServer((req, res) => {
      if (req.url === '/health') {
        healthHits += 1;
        res.setHeader('Access-Control-Allow-Origin', '*');
        if (!awake) {
          res.writeHead(503, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false }));
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true }));
        return;
      }
      res.writeHead(404);
      res.end();
    });
    const mockWss = new WebSocketServer({ noServer: true });
    mockHttp.on('upgrade', (req, socket, head) => {
      if (!awake) {
        wsUpgradesRejected += 1;
        if (wsUpgradesRejected >= 2) awake = true;
        socket.write('HTTP/1.1 503 Service Unavailable\r\n\r\n');
        socket.destroy();
        return;
      }
      mockWss.handleUpgrade(req, socket, head, (ws) => mockWss.emit('connection', ws, req));
    });
    await new Promise((r) => mockHttp.listen(mockPort, '127.0.0.1', r));

    try {
      const stages = [];
      const c = new OnlineClient({});
      await c.connect(`ws://127.0.0.1:${mockPort}`, {
        maxBudgetMs: 10_000,
        firstAttemptTimeoutMs: 1_000,
        retryAttemptTimeoutMs: 1_500,
        backoffMs: [150, 200, 250],
        onProgress: (p) => stages.push(p.status),
      });
      assert.ok(stages[0] === 'connecting', 'First attempt must be connecting');
      assert.ok(stages.includes('waking'), 'Cold start must transition to waking');
      assert.ok(healthHits >= 1, 'Cold start must probe /health');
      assert.ok(c.isOpen());
      c.disconnect();
      console.log(`PASS Cold-start wake simulation: stages=[${stages.join('->')}], healthHits=${healthHits}`);

      // Timeout + Retry test
      awake = false;
      wsUpgradesRejected = -999; // stay asleep
      const cFail = new OnlineClient({});
      let errCaught = false;
      try {
        await cFail.connect(`ws://127.0.0.1:${mockPort}`, {
          maxBudgetMs: 900,
          firstAttemptTimeoutMs: 250,
          retryAttemptTimeoutMs: 250,
          backoffMs: [150],
        });
      } catch {
        errCaught = true;
      }
      assert.equal(errCaught, true, 'Must fail cleanly once maxBudgetMs is exceeded');
      // Now wake server and Retry succeeds
      awake = true;
      const retryStages = [];
      await cFail.connect(`ws://127.0.0.1:${mockPort}`, {
        maxBudgetMs: 4_000,
        onProgress: (p) => retryStages.push(p.status),
      });
      assert.equal(retryStages.includes('waking'), false, 'Awake server must connect immediately without waking');
      cFail.disconnect();
      console.log('PASS Timeout -> Retry & awake fast-path verified');

      // Cancel mid-retry test
      awake = false;
      wsUpgradesRejected = -999;
      let attemptsSeen = 0;
      const cCancel = new OnlineClient({});
      const connectP = cCancel.connect(`ws://127.0.0.1:${mockPort}`, {
        maxBudgetMs: 10_000,
        firstAttemptTimeoutMs: 500,
        retryAttemptTimeoutMs: 1_500,
        backoffMs: [600, 600, 600],
        onProgress: () => { attemptsSeen += 1; },
      });
      await sleep(120);
      cCancel.cancelConnect();
      const afterCancelCount = attemptsSeen;
      await assert.rejects(connectP, /CANCELLED/);
      await sleep(450);
      assert.equal(attemptsSeen, afterCancelCount, 'No retries may fire after cancelConnect()');
      assert.equal(cCancel.isOpen(), false);
      console.log('PASS Cancel mid-retry stops timers & sockets immediately');

      // Reconnect timing budget guard test against a GENUINELY HANGING WS upgrade
      // (never responds or destroys socket, proving attemptTimeoutMs & maxBudgetMs actually fire!)
      const hangPort = 18813;
      const hangSockets = new Set();
      const hangHttp = http.createServer((_req, _res) => {
        // intentionally hang
      });
      hangHttp.on('upgrade', (_req, socket) => {
        hangSockets.add(socket);
        socket.on('close', () => hangSockets.delete(socket));
        // intentionally never complete upgrade or close socket
      });
      await new Promise((r) => hangHttp.listen(hangPort, '127.0.0.1', r));
      try {
        const t0 = Date.now();
        await assert.rejects(
          cCancel.reconnectForResume(`ws://127.0.0.1:${hangPort}`, {
            maxBudgetMs: 1_200,
            attemptTimeoutMs: 550,
            minAttemptWindowMs: 300,
            delaysMs: [150, 200, 1_500],
          }),
          /RECONNECT_TIMEOUT/
        );
        const elapsed = Date.now() - t0;
        assert.ok(elapsed >= 500, `Hanging upgrade must wait for attempt timeout (${elapsed}ms)`);
        assert.ok(elapsed <= 1_650, `Reconnect must respect maxBudgetMs (${elapsed}ms <= 1650ms)`);
        console.log(`PASS Hanging WS upgrade attempt timeout & budget guard verified (${elapsed}ms)`);
      } finally {
        for (const s of hangSockets) s.destroy();
        hangHttp.close();
      }
    } finally {
      mockWss.close();
      mockHttp.close();
    }
  }

  // ---------------------------------------------------------------------------
  // B. Real server.mjs: CORS, idempotency, room_ack, security, resume & host migration
  // ---------------------------------------------------------------------------
  {
    const port = 18811;
    const { proc, ready } = startRoomServer(port, {
      RECONNECT_GRACE_MS: '600',
      ROOM_CONFIRM_TIMEOUT_MS: '450',
    });

    const waitMsg = (ws, pred, label) =>
      new Promise((resolve, reject) => {
        const t = setTimeout(() => reject(new Error(`Timeout waiting for ${label}`)), 3000);
        const onMsg = (raw) => {
          const msg = JSON.parse(String(raw));
          if (pred(msg)) {
            clearTimeout(t);
            ws.off('message', onMsg);
            resolve(msg);
          }
        };
        ws.on('message', onMsg);
      });

    const openWs = () =>
      new Promise((resolve, reject) => {
        const ws = new WebSocket(`ws://127.0.0.1:${port}`);
        ws.once('open', () => resolve(ws));
        ws.once('error', reject);
      });

    try {
      await ready;

      // 1. /health CORS header
      const health0 = await getHealth(port);
      assert.equal(health0.status, 200);
      assert.equal(health0.cors, '*');
      assert.equal(health0.body.rooms, 0);

      // 2. Unconfirmed room auto-deleted on pre-ack socket close
      {
        const w = await openWs();
        const jp = waitMsg(w, (m) => m.type === 'room_joined', 'pre-ack join');
        w.send(JSON.stringify({ type: 'create_room', name: 'Dropper', requestId: 'req-drop' }));
        await jp;
        assert.equal((await getHealth(port)).body.rooms, 1);
        // Close WITHOUT sending room_ack -> must delete immediately
        w.close();
        await sleep(120);
        assert.equal((await getHealth(port)).body.rooms, 0, 'Unconfirmed room must be deleted on pre-ack drop');
      }

      // 3. Unconfirmed room auto-deleted on confirmTimeout even while socket stays open,
      //    AND a late room_ack returns RESUME_FAILED instead of silently returning!
      {
        const w = await openWs();
        const jp = waitMsg(w, (m) => m.type === 'room_joined', 'no-ack join');
        w.send(JSON.stringify({ type: 'create_room', name: 'Silent', requestId: 'req-noack' }));
        const joined = await jp;
        assert.equal((await getHealth(port)).body.rooms, 1);
        await sleep(600);
        assert.equal((await getHealth(port)).body.rooms, 0, 'Unconfirmed room must expire on confirmTimeout');

        const lateAckErrP = waitMsg(w, (m) => m.type === 'error' && m.code === 'RESUME_FAILED', 'late room_ack err');
        w.send(JSON.stringify({ type: 'room_ack', roomCode: joined.roomCode }));
        await lateAckErrP;
        w.close();
      }
      console.log('PASS Two-phase room_ack cleanup (pre-ack drop, confirm timeout & late room_ack error)');

      // 4. Same-socket duplicate create_room returns same roomCode; different socket cannot hijack!
      const host = await openWs();
      const hJoinP = waitMsg(host, (m) => m.type === 'room_joined', 'host join');
      host.send(JSON.stringify({ type: 'create_room', name: 'Host', requestId: 'req-same-1' }));
      const hJoin = await hJoinP;
      host.send(JSON.stringify({ type: 'room_ack', roomCode: hJoin.roomCode }));

      const hDupP = waitMsg(host, (m) => m.type === 'room_joined', 'host dup');
      host.send(JSON.stringify({ type: 'create_room', name: 'Host', requestId: 'req-same-1' }));
      const hDup = await hDupP;
      assert.equal(hDup.roomCode, hJoin.roomCode, 'Same-socket duplicate requestId must return same roomCode');
      assert.equal((await getHealth(port)).body.rooms, 1);

      // Attacker socket sends Host's requestId & clientId -> MUST NOT hijack Host's room
      const other = await openWs();
      const oJoinP = waitMsg(other, (m) => m.type === 'room_joined', 'other join');
      other.send(JSON.stringify({ type: 'create_room', name: 'Other', requestId: 'req-same-1', clientId: hJoin.clientId }));
      const oJoin = await oJoinP;
      assert.notEqual(oJoin.roomCode, hJoin.roomCode, 'Different socket must NOT take over another room via requestId');
      other.send(JSON.stringify({ type: 'leave_room' }));
      other.close();
      await sleep(80);
      assert.equal((await getHealth(port)).body.rooms, 1);
      console.log('PASS Same-socket create_room idempotency & cross-socket hijack prevention');

      // 5. Guest joins; verify reconnectToken is NOT exposed in publicPlayers
      const guest = await openWs();
      const gJoinP = waitMsg(guest, (m) => m.type === 'room_joined', 'guest join');
      const hUpdP = waitMsg(host, (m) => m.type === 'room_update' && m.players.length === 2, 'host sees guest');
      guest.send(JSON.stringify({ type: 'join_room', roomCode: hJoin.roomCode, name: 'Guest' }));
      const [gJoin, hUpd] = await Promise.all([gJoinP, hUpdP]);
      assert.ok(gJoin.reconnectToken && gJoin.reconnectToken.length >= 20);
      assert.equal(hUpd.players.every((p) => !('reconnectToken' in p)), true, 'reconnectToken must never leak in publicPlayers');

      // 6. timingSafeEqual safety: malformed/empty/wrong-length/non-string tokens & live-session hijack rejected
      const probe = await openWs();
      for (const badToken of ['', 'short', 'x'.repeat(gJoin.reconnectToken.length), 'x'.repeat(200), null, 12345, {}]) {
        const ep = waitMsg(probe, (m) => m.type === 'error' && m.code === 'RESUME_FAILED', 'bad token err');
        probe.send(JSON.stringify({
          type: 'resume_session',
          roomCode: hJoin.roomCode,
          clientId: gJoin.clientId,
          reconnectToken: badToken,
        }));
        await ep;
      }
      // Valid token while original Guest socket is STILL LIVE must also be rejected!
      const liveHijackP = waitMsg(probe, (m) => m.type === 'error' && m.code === 'RESUME_FAILED', 'live hijack');
      probe.send(JSON.stringify({
        type: 'resume_session',
        roomCode: hJoin.roomCode,
        clientId: gJoin.clientId,
        reconnectToken: gJoin.reconnectToken,
      }));
      await liveHijackP;
      console.log('PASS timingSafeEqual safety & live-session hijack rejection');

      // 7. Guest drops & resumes inside grace period -> restores exact playerId/clientId/slot
      guest.close();
      await sleep(120);
      const guest2 = await openWs();
      const gResP = waitMsg(guest2, (m) => m.type === 'room_joined', 'guest resume');
      guest2.send(JSON.stringify({
        type: 'resume_session',
        roomCode: hJoin.roomCode,
        clientId: gJoin.clientId,
        reconnectToken: gJoin.reconnectToken,
      }));
      const gRes = await gResP;
      assert.equal(gRes.clientId, gJoin.clientId);
      assert.equal(gRes.playerId, gJoin.playerId);
      assert.equal(gRes.roomCode, hJoin.roomCode);
      console.log('PASS Guest resume restores exact slot & playerId inside grace window');

      // 8. Start match, test disconnected guest remote_input reset, mid-match join & expiry roster stability
      host.send(JSON.stringify({ type: 'start_game', gameId: 'laser_lab', activePlayers: [0, 1], seed: 42 }));
      await waitMsg(guest2, (m) => m.type === 'game_start', 'game started');

      // 8a. Guest sends held input -> then disconnects -> Host MUST immediately receive reset: true zeroed input
      const hHeldP = waitMsg(host, (m) => m.type === 'remote_input' && m.playerId === 1 && !m.reset, 'guest held input');
      guest2.send(JSON.stringify({
        type: 'input',
        playerId: 1,
        input: { ...EMPTY_INPUT(), steerX: 0.9, action: true, tap: true, gridTap: 4 },
      }));
      await hHeldP;

      const hResetP = waitMsg(host, (m) => m.type === 'remote_input' && m.playerId === 1 && m.reset === true, 'guest reset input');
      guest2.close();
      const hReset = await hResetP;
      assert.deepEqual(hReset.input, EMPTY_INPUT(), 'Server must immediately emit zeroed input on guest disconnect');

      // 8b. Mid-match new player joins -> room.activeGame.activePlayers MUST stay locked to [0, 1]
      const lateJoiner = await openWs();
      const ljJoinP = waitMsg(lateJoiner, (m) => m.type === 'room_joined', 'late joiner during match');
      lateJoiner.send(JSON.stringify({ type: 'join_room', roomCode: hJoin.roomCode, name: 'LateP' }));
      const ljJoin = await ljJoinP;
      assert.deepEqual(ljJoin.activeGame.activePlayers, [0, 1], 'Mid-match join must not mutate activeGame.activePlayers');

      // Resume guest2 inside grace & confirm fresh input flows normally again
      const guest2b = await openWs();
      const g2bResP = waitMsg(guest2b, (m) => m.type === 'room_joined', 'guest2b resume');
      guest2b.send(JSON.stringify({
        type: 'resume_session',
        roomCode: hJoin.roomCode,
        clientId: gJoin.clientId,
        reconnectToken: gJoin.reconnectToken,
      }));
      const g2bRes = await g2bResP;
      assert.deepEqual(g2bRes.activeGame.activePlayers, [0, 1]);
      const hFreshP = waitMsg(host, (m) => m.type === 'remote_input' && m.playerId === 1 && m.input.steerX === -0.5, 'fresh post-resume input');
      guest2b.send(JSON.stringify({
        type: 'input',
        playerId: 1,
        input: { ...EMPTY_INPUT(), steerX: -0.5 },
      }));
      await hFreshP;
      console.log('PASS Disconnected guest input reset, fresh post-resume input & locked mid-match roster');

      // 8c. Temporary Host drop & resume preserves hostId & match state
      const gHostDiscP = waitMsg(guest2b, (m) => m.type === 'room_update' && m.hostDisconnected === true, 'host disc notice');
      host.close();
      await gHostDiscP;

      const host2 = await openWs();
      const hResP = waitMsg(host2, (m) => m.type === 'room_joined', 'host resume');
      host2.send(JSON.stringify({
        type: 'resume_session',
        roomCode: hJoin.roomCode,
        clientId: hJoin.clientId,
        reconnectToken: hJoin.reconnectToken,
      }));
      const hRes = await hResP;
      assert.equal(hRes.isHost, true);
      assert.equal(hRes.status, 'playing');
      assert.equal(hRes.activeGame.gameId, 'laser_lab');
      assert.deepEqual(hRes.activeGame.activePlayers, [0, 1]);
      console.log('PASS Temporary Host drop & resume preserves hostId and active match');

      // 8d. Member expiry mid-match leaves room.activeGame.activePlayers locked to [0, 1]
      const hLateExpP = waitMsg(host2, (m) => m.type === 'room_update' && m.players.length === 2, 'late joiner expired');
      lateJoiner.close();
      await hLateExpP;
      // Verify via guest2b drop+resume that activeGame.activePlayers is still [0, 1]
      const guest2c = await openWs();
      guest2b.close();
      await sleep(80);
      const g2cResP = waitMsg(guest2c, (m) => m.type === 'room_joined', 'guest2c resume after peer expiry');
      guest2c.send(JSON.stringify({
        type: 'resume_session',
        roomCode: hJoin.roomCode,
        clientId: gJoin.clientId,
        reconnectToken: gJoin.reconnectToken,
      }));
      const g2cRes = await g2cResP;
      assert.deepEqual(g2cRes.activeGame.activePlayers, [0, 1], 'Member expiry mid-match must not mutate activeGame.activePlayers');
      console.log('PASS Mid-match member expiry preserves locked activeGame.activePlayers');

      // 8e. Expired resume_session AFTER grace window returns RESUME_FAILED
      const expiredGuest = await openWs();
      const expJoinP = waitMsg(expiredGuest, (m) => m.type === 'room_joined', 'exp guest join');
      expiredGuest.send(JSON.stringify({ type: 'join_room', roomCode: hJoin.roomCode, name: 'ExpireMe' }));
      const expJoin = await expJoinP;
      expiredGuest.close();
      await sleep(750); // past 600ms grace
      const expRetry = await openWs();
      const expErrP = waitMsg(expRetry, (m) => m.type === 'error' && m.code === 'RESUME_FAILED', 'expired resume error');
      expRetry.send(JSON.stringify({
        type: 'resume_session',
        roomCode: hJoin.roomCode,
        clientId: expJoin.clientId,
        reconnectToken: expJoin.reconnectToken,
      }));
      await expErrP;
      expRetry.close();
      console.log('PASS resume_session after grace window returns RESUME_FAILED');

      // 9. Permanent Host expiry promotes connected Guest & returns match to lobby
      const hostChangeP = waitMsg(guest2c, (m) => m.type === 'host_changed', 'host promoted');
      host2.close();
      const hc = await hostChangeP;
      assert.equal(hc.newHostId, gJoin.clientId);
      assert.equal(hc.returnToLobby, true);
      console.log('PASS Permanent Host expiry promotes connected Guest cleanly to lobby');

      // 10. Host expiry with NO connected remaining members deletes room cleanly (no undefined hostId)
      const g3 = await openWs();
      const g3JoinP = waitMsg(g3, (m) => m.type === 'room_joined', 'g3 join');
      g3.send(JSON.stringify({ type: 'join_room', roomCode: hJoin.roomCode, name: 'G3' }));
      await g3JoinP;
      guest2c.close();
      g3.close();
      await sleep(850); // past 600ms grace window
      assert.equal((await getHealth(port)).body.rooms, 0, 'Room with zero connected members after host expiry must be deleted');
      probe.close();
      console.log('PASS Host expiry with zero connected members deletes room cleanly');

      // 11. Adaptive heartbeat: idle mode zero pings, snapshot suppression in playing,
      //     lobby slower timing, silence detection, background pause & foreground probe recovery
      const hbPort = 18812;
      let pingsReceived = 0;
      let answerPongs = true;
      const hbSockets = new Set();
      const hbWss = new WebSocketServer({ port: hbPort });
      hbWss.on('connection', (s) => {
        hbSockets.add(s);
        s.on('close', () => hbSockets.delete(s));
        s.on('message', (d) => {
          const m = JSON.parse(String(d));
          if (m.type === 'ping') {
            pingsReceived += 1;
            if (answerPongs) s.send(JSON.stringify({ type: 'pong', ts: m.ts }));
          }
        });
      });
      try {
        const fastPolicy = {
          playingPingAfterMs: 120,
          playingTimeoutMs: 260,
          lobbyPingAfterMs: 220,
          lobbyTimeoutMs: 520,
          tickMs: 25,
          foregroundProbeTimeoutMs: 140,
        };
        let unexpectedDrops = 0;
        const hbClient = new OnlineClient(
          { onUnexpectedDisconnect: () => { unexpectedDrops += 1; } },
          fastPolicy
        );
        await hbClient.connect(`ws://127.0.0.1:${hbPort}`);

        // 11a. 'idle' mode (no established room session) sends ZERO pings
        await sleep(180);
        assert.equal(pingsReceived, 0, 'Idle mode before room_joined must send zero pings');
        assert.equal(hbClient.isHeartbeatRunning(), false);

        // 11b. 'playing' mode with frequent snapshots sends ZERO unnecessary pings
        // (simulate game_start arriving right as the match starts)
        for (const s of hbSockets) {
          if (s.readyState === 1) {
            s.send(JSON.stringify({ type: 'game_start', gameId: 'tank_battle', variant: 'tictactoe', activePlayers: [0, 1], seed: 1 }));
          }
        }
        await sleep(20);
        hbClient.setHeartbeatMode('playing');
        assert.equal(hbClient.isHeartbeatRunning(), true);
        const snapTimer = setInterval(() => {
          for (const s of hbSockets) {
            if (s.readyState === 1) {
              s.send(JSON.stringify({ type: 'state_snapshot', gameId: 'tank_battle', state: { ok: true } }));
            }
          }
        }, 40);
        await sleep(360);
        clearInterval(snapTimer);
        assert.equal(pingsReceived, 0, 'Frequent snapshots in active match must suppress pings');
        assert.equal(unexpectedDrops, 0);

        // 11c. 'lobby' mode uses slower ping interval (does NOT ping at playingPingAfterMs=120ms)
        for (const s of hbSockets) {
          if (s.readyState === 1) {
            s.send(JSON.stringify({ type: 'return_lobby' }));
          }
        }
        await sleep(20);
        hbClient.setHeartbeatMode('lobby');
        await sleep(140);
        assert.equal(pingsReceived, 0, 'Idle lobby must not ping at active-match interval');
        await sleep(160);
        assert.ok(pingsReceived >= 1, 'Idle lobby must ping once lobbyPingAfterMs passes');
        assert.equal(unexpectedDrops, 0);

        // 11d. Background pause stops pings WITHOUT closing open socket or triggering leave/drop
        const pingsBeforeBg = pingsReceived;
        hbClient.pauseForBackground();
        assert.equal(hbClient.isHeartbeatRunning(), false);
        assert.equal(hbClient.isOpen(), true, 'pauseForBackground must keep open socket intact');
        await sleep(320);
        assert.equal(pingsReceived, pingsBeforeBg, 'No pings may fire while backgrounded');
        assert.equal(unexpectedDrops, 0);

        // 11e. Foreground resume on healthy socket sends 1 probe -> 'healthy' & resumes heartbeat
        const healthyProbe = await hbClient.resumeHeartbeatAndProbe();
        assert.equal(healthyProbe, 'healthy');
        assert.equal(hbClient.isHeartbeatRunning(), true);

        // 11f. Foreground resume on silently dead socket -> 'stale', closes safely without duplicate drop event
        answerPongs = false;
        hbClient.pauseForBackground();
        const staleProbe = await hbClient.resumeHeartbeatAndProbe();
        assert.equal(staleProbe, 'stale');
        assert.equal(hbClient.isOpen(), false, 'Stale probe must close old socket');
        await sleep(120);
        assert.equal(unexpectedDrops, 0, 'Stale probe must NOT also emit duplicate onUnexpectedDisconnect');
        hbClient.disconnect();

        // 11g. Active match total silence detection closes socket cleanly & stops timer
        pingsReceived = 0;
        unexpectedDrops = 0;
        answerPongs = false;
        const silenceClient = new OnlineClient(
          { onUnexpectedDisconnect: () => { unexpectedDrops += 1; } },
          fastPolicy
        );
        await silenceClient.connect(`ws://127.0.0.1:${hbPort}`);
        silenceClient.setHeartbeatMode('playing');
        await sleep(420);
        assert.ok(pingsReceived >= 1 && pingsReceived <= 2, `Should ping without spamming (${pingsReceived})`);
        assert.equal(unexpectedDrops, 1, 'Total silence past playingTimeoutMs must trigger onUnexpectedDisconnect');
        const pingsAfterDrop = pingsReceived;
        await sleep(160);
        assert.equal(pingsReceived, pingsAfterDrop, 'Heartbeat must stop immediately after drop');
        silenceClient.disconnect();
        console.log('PASS Adaptive heartbeat (idle zero, snapshot suppression, lobby slower, silence detect, bg pause & fg probe)');
      } finally {
        hbWss.close();
      }

      // 12. ROOM_NOT_FOUND closes socket & stops heartbeat (mirrors App.tsx case 'error')
      {
        let pongsAfterErr = 0;
        let sawNotFound = false;
        const badClient = new OnlineClient(
          {
            onMessage: (m) => {
              if (m.type === 'error' && m.code === 'ROOM_NOT_FOUND') {
                sawNotFound = true;
                badClient.disconnect();
              } else if (m.type === 'pong') {
                pongsAfterErr += 1;
              }
            },
          },
          { lobbyPingAfterMs: 60, lobbyTimeoutMs: 260, tickMs: 20 }
        );
        await badClient.connect(`ws://127.0.0.1:${port}`);
        badClient.joinRoom('ZZZZ', 'BadJoin');
        await sleep(80);
        assert.equal(sawNotFound, true, 'Server must return ROOM_NOT_FOUND');
        assert.equal(badClient.isOpen(), false, 'Client must close socket on ROOM_NOT_FOUND');
        await sleep(220);
        assert.equal(pongsAfterErr, 0, 'Heartbeat must stop immediately after ROOM_NOT_FOUND disconnect');
        console.log('PASS ROOM_NOT_FOUND disconnects socket and stops heartbeat');
      }

      // 13. Real OnlineClient end-to-end silent-drop -> reconnectForResume() -> resumeSession() inside grace
      {
        const resumeHost = await openWs();
        const rhJoinP = waitMsg(resumeHost, (m) => m.type === 'room_joined', 'resume host join');
        resumeHost.send(JSON.stringify({ type: 'create_room', name: 'RH', requestId: 'rh-1' }));
        const rhJoin = await rhJoinP;
        resumeHost.send(JSON.stringify({ type: 'room_ack', roomCode: rhJoin.roomCode }));

        let sessionInfo = null;
        let resumedOk = false;
        let droppedOnce = false;
        const gClient = new OnlineClient(
          {
            onMessage: (m) => {
              if (m.type === 'room_joined') {
                if (!sessionInfo) {
                  sessionInfo = {
                    roomCode: m.roomCode,
                    clientId: m.clientId,
                    reconnectToken: m.reconnectToken,
                  };
                  gClient.acknowledgeRoom(m.roomCode);
                  gClient.setHeartbeatMode('lobby');
                } else {
                  assert.equal(m.clientId, sessionInfo.clientId);
                  assert.equal(m.playerId, 1);
                  resumedOk = true;
                }
              }
            },
            onUnexpectedDisconnect: () => {
              if (droppedOnce || !sessionInfo) return;
              droppedOnce = true;
              void gClient
                .reconnectForResume(`ws://127.0.0.1:${port}`, {
                  maxBudgetMs: 450,
                  attemptTimeoutMs: 250,
                  minAttemptWindowMs: 100,
                  delaysMs: [80, 100],
                })
                .then(() => {
                  gClient.resumeSession(
                    sessionInfo.roomCode,
                    sessionInfo.clientId,
                    sessionInfo.reconnectToken
                  );
                });
            },
          },
          { lobbyPingAfterMs: 60, lobbyTimeoutMs: 260, tickMs: 20 }
        );
        await gClient.connect(`ws://127.0.0.1:${port}`);
        gClient.joinRoom(rhJoin.roomCode, 'AutoGuest');
        await sleep(80);
        assert.ok(sessionInfo, 'AutoGuest must store reconnectToken');

        // Force-drop underlying socket (simulates real disconnect detected by client)
        gClient.ws.terminate();
        await sleep(350);
        assert.equal(droppedOnce, true, 'Unexpected disconnect must trigger reconnectForResume');
        assert.equal(resumedOk, true, 'OnlineClient must auto-resume exact session inside grace window');

        // Foreground recovery after grace expiration -> returns RESUME_FAILED cleanly & stops heartbeat
        gClient.disconnect();
        await sleep(750); // past 600ms grace
        let sawExpired = false;
        const expClient = new OnlineClient({
          onMessage: (m) => {
            if (m.type === 'error' && m.code === 'RESUME_FAILED') {
              sawExpired = true;
              expClient.disconnect();
            }
          },
        });
        await expClient.connect(`ws://127.0.0.1:${port}`);
        expClient.resumeSession(sessionInfo.roomCode, sessionInfo.clientId, sessionInfo.reconnectToken);
        await sleep(100);
        assert.equal(sawExpired, true, 'Expired foreground session recovery must receive RESUME_FAILED');
        assert.equal(expClient.isHeartbeatRunning(), false);
        assert.equal(expClient.isOpen(), false);

        resumeHost.send(JSON.stringify({ type: 'leave_room' }));
        resumeHost.close();
        await sleep(80);
        console.log('PASS OnlineClient reconnectForResume() -> resumeSession() & expired foreground recovery');
      }
    } finally {
      proc.kill();
    }
  }

  console.log('\nAll cold-start, reconnect, idempotency & security tests passed!');
} finally {
  fs.rmSync(outDir, { recursive: true, force: true });
}
