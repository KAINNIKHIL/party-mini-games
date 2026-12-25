import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const root = process.cwd();
const outDir = path.join(root, '.tmp-twonew');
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
      'src/games/utils.ts',
      'src/games/penaltyPanic.ts',
      'src/games/miniFootball.ts',
    ],
    { stdio: 'inherit' }
  );

  const { EMPTY_INPUT } = require(path.join(outDir, 'types.js'));
  const {
    penaltyPanicEngine,
    isValidPenaltyPlayerCount,
    sanitizePenaltyPanicForViewer,
  } = require(path.join(outDir, 'games', 'penaltyPanic.js'));
  const {
    miniFootballEngine,
    isValidFootballPlayerCount,
    PITCH_LEFT,
    PITCH_RIGHT,
    GOAL_TOP,
    GOAL_BOTTOM,
    FOOTBALL_WIN_GOALS,
  } = require(path.join(outDir, 'games', 'miniFootball.js'));

  const makeInputs = (overrides = {}) => {
    const out = {
      0: EMPTY_INPUT(),
      1: EMPTY_INPUT(),
      2: EMPTY_INPUT(),
      3: EMPTY_INPUT(),
    };
    for (const [k, v] of Object.entries(overrides)) {
      out[Number(k)] = { ...EMPTY_INPUT(), ...v };
    }
    return out;
  };

  // ---------------------------------------------------------------------------
  // 1. PENALTY PANIC TESTS
  // ---------------------------------------------------------------------------
  {
    assert.equal(isValidPenaltyPlayerCount(2), true);
    assert.equal(isValidPenaltyPlayerCount(4), true);
    assert.equal(isValidPenaltyPlayerCount(3), false);
    assert.equal(isValidPenaltyPlayerCount(1), false);
    assert.throws(
      () => penaltyPanicEngine.createInitialState({ activePlayers: [0, 1, 2], seed: 1 }),
      /3-player mode is disabled/
    );

    // Equal striker & keeper turn counts for both 2P and 4P
    for (const ids of [[0, 1], [0, 1, 2, 3]]) {
      const s = penaltyPanicEngine.createInitialState({ activePlayers: ids, seed: 10 });
      for (const id of ids) {
        const strikerTurns = s.schedule.filter((k) => k.strikerId === id).length;
        const keeperTurns = s.schedule.filter((k) => k.keeperId === id).length;
        assert.equal(strikerTurns, 2, `${ids.length}P player ${id} must get 2 striker turns`);
        assert.equal(keeperTurns, 2, `${ids.length}P player ${id} must get 2 keeper turns`);
      }
      // Every kick must have striker !== keeper
      for (const k of s.schedule) {
        assert.notEqual(k.strikerId, k.keeperId);
      }
    }

    // Scoring (GOAL vs SAVE), wrong-player tap ignored, privacy sanitization
    let s = penaltyPanicEngine.createInitialState({ activePlayers: [0, 1], seed: 5 });
    assert.equal(s.phase, 'keeper_pick');
    const firstKick = s.schedule[0]; // striker 0, keeper 1
    // Wrong player (striker) tapping during keeper_pick is ignored
    s = penaltyPanicEngine.step(s, 1 / 60, makeInputs({ [firstKick.strikerId]: { gridTap: 2 } }));
    assert.equal(s.phase, 'keeper_pick');

    // Keeper picks zone 4
    s = penaltyPanicEngine.step(s, 1 / 60, makeInputs({ [firstKick.keeperId]: { gridTap: 4 } }));
    assert.equal(s.phase, 'striker_pick');
    assert.equal(s.keeperChoice, 4);
    // Privacy: striker view MUST hide keeperChoice, keeper view retains it
    assert.equal(sanitizePenaltyPanicForViewer(s, firstKick.strikerId).keeperChoice, null);
    assert.equal(sanitizePenaltyPanicForViewer(s, firstKick.keeperId).keeperChoice, 4);

    // Striker shoots zone 1 (GOAL!)
    s = penaltyPanicEngine.step(s, 1 / 60, makeInputs({ [firstKick.strikerId]: { gridTap: 1 } }));
    assert.equal(s.phase, 'kick_anim');
    assert.equal(s.lastOutcome, 'GOAL!');
    assert.equal(s.players.find((p) => p.id === firstKick.strikerId).goals, 1);
    assert.equal(s.players.find((p) => p.id === firstKick.strikerId).score, 1);
    // Advance past anim
    for (let i = 0; i < 65; i++) s = penaltyPanicEngine.step(s, 1 / 60, makeInputs({}));
    assert.equal(s.kickIndex, 1);
    assert.equal(s.phase, 'keeper_pick');

    // Kick 2: roles alternate (striker 1, keeper 0) -> SAVE!
    const secondKick = s.schedule[1];
    assert.equal(secondKick.strikerId, 1);
    assert.equal(secondKick.keeperId, 0);
    s = penaltyPanicEngine.step(s, 1 / 60, makeInputs({ [secondKick.keeperId]: { gridTap: 3 } }));
    s = penaltyPanicEngine.step(s, 1 / 60, makeInputs({ [secondKick.strikerId]: { gridTap: 3 } }));
    assert.equal(s.lastOutcome, 'SAVED!');
    assert.equal(s.players.find((p) => p.id === secondKick.keeperId).saves, 1);
    assert.equal(s.players.find((p) => p.id === secondKick.keeperId).score, 2);

    // Full 2P & 4P bot matches complete cleanly at target 10 points
    for (const count of [2, 4]) {
      const ids = Array.from({ length: count }, (_, i) => i);
      let gs = penaltyPanicEngine.createInitialState({ activePlayers: ids, seed: 21 + count });
      assert.equal(gs.winScore, 10, 'Penalty Panic target must be 10 points');
      let ticks = 0;
      while (!gs.finished && ticks < 60 * 180) {
        const inp = {};
        for (const id of ids) inp[id] = penaltyPanicEngine.computeBotInput(gs, id);
        gs = penaltyPanicEngine.step(gs, 1 / 60, makeInputs(inp));
        ticks += 1;
      }
      assert.equal(gs.finished, true);
      const maxPts = Math.max(...gs.players.map((p) => p.score));
      assert.ok(maxPts >= 10, `Penalty Panic winner must reach 10 points (got ${maxPts})`);
      const res = penaltyPanicEngine.getResult(gs);
      assert.ok(res && res.winnerIds.length >= 1);
      // Equal striker/keeper opportunities preserved within ±1 across full cycle
      const shots = gs.players.map((p) => p.shotsTaken);
      const saves = gs.players.map((p) => p.savesAttempted);
      assert.ok(Math.max(...shots) - Math.min(...shots) <= 1, `Striker turns must stay balanced: ${shots}`);
      assert.ok(Math.max(...saves) - Math.min(...saves) <= 1, `Keeper turns must stay balanced: ${saves}`);
      console.log(`PASS Penalty Panic ${count}P (to 10) -> ${res.summary} | winners=${res.winnerIds.join(',')} | ${(ticks / 60).toFixed(1)}s`);
    }
    console.log('PASS Penalty Panic 3P disabled, equal turns, first-to-10, GOAL/SAVE scoring & keeper secrecy verified');
  }

  // ---------------------------------------------------------------------------
  // 2. MINI FOOTBALL MAYHEM TESTS
  // ---------------------------------------------------------------------------
  {
    assert.equal(isValidFootballPlayerCount(2), true);
    assert.equal(isValidFootballPlayerCount(4), true);
    assert.equal(isValidFootballPlayerCount(3), false);
    assert.equal(isValidFootballPlayerCount(1), false);
    assert.throws(
      () => miniFootballEngine.createInitialState({ activePlayers: [0, 1, 2], seed: 1 }),
      /3-player mode is disabled/
    );

    // Verify 2v2 teams match phone sides: P0+P2 vs P1+P3
    const f4 = miniFootballEngine.createInitialState({ activePlayers: [0, 1, 2, 3], seed: 1 });
    assert.deepEqual(f4.players.filter((p) => p.team === 'A').map((p) => p.id), [0, 2]);
    assert.deepEqual(f4.players.filter((p) => p.team === 'B').map((p) => p.id), [1, 3]);

    // Dribbling: pick up ball, move smoothly keeping ball close, stop & ball stays nearby
    let f = miniFootballEngine.createInitialState({ activePlayers: [0, 1], seed: 2 });
    f.players[0].x = 180;
    f.players[0].y = 200;
    f.players[0].angle = 0;
    f.ball.x = 198;
    f.ball.y = 200;
    f.ball.vx = 0;
    f.ball.vy = 0;
    f = miniFootballEngine.step(f, 1 / 60, makeInputs({ 0: { steerX: 1, stickActive: true } }));
    assert.equal(f.ball.ownerId, 0, 'Player touching loose ball must gain possession');
    for (let i = 0; i < 20; i++) {
      f = miniFootballEngine.step(f, 1 / 60, makeInputs({ 0: { steerX: 1, stickActive: true } }));
    }
    const dribbleDist = Math.hypot(f.ball.x - f.players[0].x, f.ball.y - f.players[0].y);
    assert.ok(dribbleDist < 30, `Ball must stay close while dribbling (${dribbleDist.toFixed(1)}px)`);

    // Stop moving -> ball stays right next to player
    for (let i = 0; i < 20; i++) {
      f = miniFootballEngine.step(f, 1 / 60, makeInputs({}));
    }
    const stoppedDist = Math.hypot(f.ball.x - f.players[0].x, f.ball.y - f.players[0].y);
    assert.ok(stoppedDist < 30, `Ball must remain nearby when player stops (${stoppedDist.toFixed(1)}px)`);

    // SHOOT button without possession MUST NOT kick or dash-boost
    const preNoBallVx = f.players[1].vx;
    const preBallVx = f.ball.vx;
    f = miniFootballEngine.step(f, 1 / 60, makeInputs({ 1: { action: true } }));
    assert.equal(f.players[1].kickAnimTimer, 0, 'SHOOT without possession must not trigger kick');
    assert.equal(Math.round(f.players[1].vx), Math.round(preNoBallVx), 'SHOOT button must not give dash speed boost');
    assert.equal(f.ball.ownerId, 0, 'SHOOT without possession must not steal/kick ball');
    assert.ok(Math.abs(f.ball.vx - preBallVx) < 5);

    // SHOOT button WITH possession launches ball in facing direction at high speed & triggers kickAnimTimer
    f.players[1].y = 95; // clear lane so shot travels cleanly
    f.players[0].kickCooldown = 0;
    f.players[0].angle = 0;
    f = miniFootballEngine.step(f, 1 / 60, makeInputs({ 0: { steerX: 1, stickActive: true, action: true } }));
    assert.equal(f.ball.ownerId, null, 'Shooting releases possession');
    assert.ok(f.ball.vx > 280, `SHOOT must launch ball fast (got vx=${f.ball.vx.toFixed(1)})`);
    assert.ok(f.players[0].kickAnimTimer > 0, 'Shooting must trigger short kick animation');

    // Goal scoring right goal (Team A scores) & kickoff reset
    const prevKoSeq = f.koSeq;
    f.ball.x = PITCH_RIGHT + 4;
    f.ball.y = (GOAL_TOP + GOAL_BOTTOM) / 2;
    f.ball.lastTouchBy = 0;
    f = miniFootballEngine.step(f, 1 / 60, makeInputs({}));
    assert.equal(f.scoreA, 1);
    assert.equal(f.koSeq, prevKoSeq + 1);
    assert.equal(f.players[0].goals, 1);
    assert.ok(f.goalFreeze > 0);
    for (let i = 0; i < 75; i++) f = miniFootballEngine.step(f, 1 / 60, makeInputs({}));
    assert.equal(f.goalFreeze, 0);
    assert.equal(f.ball.x, 200, 'Ball must reset to center kickoff after goal');

    // Goal scoring left goal (Team B scores)
    f.ball.x = PITCH_LEFT - 4;
    f.ball.y = (GOAL_TOP + GOAL_BOTTOM) / 2;
    f.ball.lastTouchBy = 1;
    f = miniFootballEngine.step(f, 1 / 60, makeInputs({}));
    assert.equal(f.scoreB, 1);

    // First-to-5 win condition
    f.scoreA = FOOTBALL_WIN_GOALS - 1;
    f.goalFreeze = 0;
    f.ball.x = PITCH_RIGHT + 4;
    f.ball.y = (GOAL_TOP + GOAL_BOTTOM) / 2;
    f.ball.lastTouchBy = 0;
    f = miniFootballEngine.step(f, 1 / 60, makeInputs({}));
    for (let i = 0; i < 75; i++) f = miniFootballEngine.step(f, 1 / 60, makeInputs({}));
    assert.equal(f.finished, true);
    assert.equal(f.winnerTeam, 'A');

    // Full 2P & 4P bot matches finish cleanly
    for (const count of [2, 4]) {
      const ids = Array.from({ length: count }, (_, i) => i);
      let gs = miniFootballEngine.createInitialState({ activePlayers: ids, seed: 55 + count });
      let ticks = 0;
      while (!gs.finished && ticks < 60 * 90) {
        const inp = {};
        for (const id of ids) inp[id] = miniFootballEngine.computeBotInput(gs, id);
        gs = miniFootballEngine.step(gs, 1 / 60, makeInputs(inp));
        ticks += 1;
      }
      assert.equal(gs.finished, true);
      const res = miniFootballEngine.getResult(gs);
      assert.ok(res && res.winnerIds.length >= 1);
      console.log(`PASS Mini Football ${count}P -> ${res.summary} | winners=${res.winnerIds.join(',')} | ${(ticks / 60).toFixed(1)}s`);
    }
    console.log('PASS Mini Football 3P disabled, movement, kick, collisions & goals verified');
  }

  // ---------------------------------------------------------------------------
  // 3. ONLINE WEBSOCKET SYNC FOR BOTH NEW GAMES (reusing existing server.mjs)
  // ---------------------------------------------------------------------------
  {
    const WebSocket = require(path.join(root, 'server', 'node_modules', 'ws'));
    const port = 18821;
    const proc = spawn(process.execPath, [path.join(root, 'server', 'server.mjs')], {
      env: { ...process.env, PORT: String(port) },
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
    const waitMsg = (ws, pred, label) =>
      new Promise((resolve, reject) => {
        const t = setTimeout(() => reject(new Error(`Timeout: ${label}`)), 3000);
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

      const hjP = waitMsg(host, (m) => m.type === 'room_joined', 'host join');
      host.send(JSON.stringify({ type: 'create_room', name: 'H', requestId: 'twonew-1' }));
      const hj = await hjP;
      host.send(JSON.stringify({ type: 'room_ack', roomCode: hj.roomCode }));

      const gjP = waitMsg(guest, (m) => m.type === 'room_joined', 'guest join');
      guest.send(JSON.stringify({ type: 'join_room', roomCode: hj.roomCode, name: 'G' }));
      const gj = await gjP;
      guest.send(JSON.stringify({ type: 'room_ack', roomCode: hj.roomCode }));

      // Mini Football online sync
      const gStartFbP = waitMsg(guest, (m) => m.type === 'game_start' && m.gameId === 'mini_football', 'fb start');
      host.send(JSON.stringify({ type: 'start_game', gameId: 'mini_football', activePlayers: [0, 1], seed: 88 }));
      await gStartFbP;
      const hInpP = waitMsg(host, (m) => m.type === 'remote_input' && m.playerId === 1, 'fb input');
      guest.send(JSON.stringify({ type: 'input', playerId: 1, input: { ...EMPTY_INPUT(), steerX: -1, stickActive: true, action: true } }));
      await hInpP;
      const gSnapP = waitMsg(guest, (m) => m.type === 'state_snapshot' && m.gameId === 'mini_football', 'fb snap');
      host.send(JSON.stringify({ type: 'state_snapshot', gameId: 'mini_football', state: { scoreA: 1, scoreB: 0 }, countdown: 0 }));
      const gSnap = await gSnapP;
      assert.equal(gSnap.state.scoreA, 1);

      // Penalty Panic private snapshot sync (keeper choice redacted from striker!)
      const gStartPenP = waitMsg(guest, (m) => m.type === 'game_start' && m.gameId === 'penalty_panic', 'pen start');
      host.send(JSON.stringify({ type: 'start_game', gameId: 'penalty_panic', activePlayers: [0, 1], seed: 91 }));
      await gStartPenP;
      let ps = penaltyPanicEngine.createInitialState({ activePlayers: [0, 1], seed: 91 });
      ps = penaltyPanicEngine.step(ps, 1 / 60, makeInputs({ 1: { gridTap: 4 } }));
      const gPrivP = waitMsg(guest, (m) => m.type === 'state_snapshot' && m.gameId === 'penalty_panic', 'pen priv snap');
      host.send(JSON.stringify({
        type: 'state_snapshot_private',
        targetClientId: gj.clientId,
        gameId: 'penalty_panic',
        state: sanitizePenaltyPanicForViewer(ps, 1), // keeper sees own choice
        countdown: 0,
      }));
      const gPriv = await gPrivP;
      assert.equal(gPriv.state.keeperChoice, 4);

      host.send(JSON.stringify({ type: 'leave_room' }));
      guest.send(JSON.stringify({ type: 'leave_room' }));
      host.close();
      guest.close();
      console.log(`PASS Online WebSocket sync for mini_football & penalty_panic (room ${hj.roomCode})`);
    } finally {
      proc.kill();
    }
  }

  // ---------------------------------------------------------------------------
  // 4. ONLINE MODAL CHECK: editable server URL removed, Render URL kept internally
  // ---------------------------------------------------------------------------
  {
    const modalSrc = fs.readFileSync(path.join(root, 'src', 'components', 'OnlineModal.tsx'), 'utf8');
    assert.equal(modalSrc.includes('Room Server URL'), false, 'Room Server URL label must be removed');
    assert.equal(modalSrc.includes('setServerUrl'), false, 'Editable serverUrl state must be removed');
    assert.equal(modalSrc.includes('detectDefaultServerUrl'), true, 'Internal default server URL must be preserved');
    console.log('PASS OnlineModal editable server URL removed while keeping internal default URL');
  }

  console.log('\nAll two new games & OnlineModal verification tests passed!');
} finally {
  fs.rmSync(outDir, { recursive: true, force: true });
}
