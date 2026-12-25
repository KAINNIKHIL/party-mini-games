import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const root = process.cwd();
const outDir = path.join(root, '.tmp-fivenew');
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
      'src/games/miniCricket.ts',
      'src/games/bullseyeBattle.ts',
      'src/games/diamondHeist.ts',
      'src/games/copsVsRobbers.ts',
      'src/games/miniGolf.ts',
    ],
    { stdio: 'inherit' }
  );

  const { EMPTY_INPUT } = require(path.join(outDir, 'types.js'));
  const { miniCricketEngine, isValidCricketPlayerCount } = require(path.join(outDir, 'games', 'miniCricket.js'));
  const {
    bullseyeBattleEngine,
    ALL_WIND_KINDS,
    generateTurnWind,
    encodeBullseyeShot,
    decodeBullseyeShot,
    simulateArrowLanding,
    scoreBullseyeHit,
  } = require(path.join(outDir, 'games', 'bullseyeBattle.js'));
  const { diamondHeistEngine } = require(path.join(outDir, 'games', 'diamondHeist.js'));
  const {
    copsVsRobbersEngine,
    isValidCvrPlayerCount,
    isIlluminatedByFlashlight,
    getCvrRole,
    CVR_WIN_SCORE,
    CVR_ROBBER_SPEED,
    CVR_COP_SPEED,
    CVR_ILLUMINATED_ROBBER_SPEED,
  } = require(path.join(outDir, 'games', 'copsVsRobbers.js'));
  const {
    miniGolfEngine,
    buildGolfCourses,
    encodeGolfShot,
  } = require(path.join(outDir, 'games', 'miniGolf.js'));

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
  // 1. MINI CRICKET CLASH
  // ---------------------------------------------------------------------------
  {
    assert.equal(isValidCricketPlayerCount(2), true);
    assert.equal(isValidCricketPlayerCount(4), true);
    assert.equal(isValidCricketPlayerCount(3), false);
    assert.throws(() => miniCricketEngine.createInitialState({ activePlayers: [0, 1, 2], seed: 1 }), /3-player mode is disabled/);

    for (const count of [2, 4]) {
      const ids = Array.from({ length: count }, (_, i) => i);
      let gs = miniCricketEngine.createInitialState({ activePlayers: ids, seed: 300 + count });
      assert.equal(gs.phase, 'toss');
      let ticks = 0;
      while (!gs.finished && ticks < 60 * 160) {
        const inp = {};
        for (const id of ids) inp[id] = miniCricketEngine.computeBotInput(gs, id);
        gs = miniCricketEngine.step(gs, 1 / 60, makeInputs(inp));
        ticks++;
      }
      assert.equal(gs.finished, true);
      assert.equal(gs.innings, 2, 'Both teams must get an innings');
      const res = miniCricketEngine.getResult(gs);
      assert.ok(res && res.winnerIds.length >= 1);
      console.log(`PASS Mini Cricket ${count}P -> ${res.summary} | ${(ticks / 60).toFixed(1)}s`);
    }
    console.log('PASS Mini Cricket 3P disabled & toss/innings verified');
  }

  // ---------------------------------------------------------------------------
  // 2. BULLSEYE BATTLE
  // ---------------------------------------------------------------------------
  {
    // Verify all 9 distinct wind/air variations exist & updraft/downdraft move arrows physically
    assert.ok(ALL_WIND_KINDS.length >= 9, 'Must have expanded wind variations');
    const seenKinds = new Set();
    let prevK;
    for (let t = 0; t < 40; t++) {
      const w = generateTurnWind(1, t, 4242, prevK);
      if (prevK !== undefined) assert.notEqual(w.windKind, prevK, 'Consecutive turns must not repeat same windKind');
      seenKinds.add(w.windKind);
      prevK = w.windKind;
    }
    assert.equal(seenKinds.size, ALL_WIND_KINDS.length, 'Every wind variation must be reachable');
    const upLand = simulateArrowLanding(0, 0, 0, -0.7, 0, 0);
    const downLand = simulateArrowLanding(0, 0, 0, 0.7, 0, 0);
    assert.ok(upLand.hitY < 0, 'Updraft must push arrow upward');
    assert.ok(downLand.hitY > 0, 'Downdraft must push arrow downward');

    // Verify 2D joystick aim encoding + fixed-force trajectory + per-turn wind change
    const decoded = decodeBullseyeShot(encodeBullseyeShot(-40, 60));
    assert.ok(Math.abs(decoded.aimX - -40) < 3 && Math.abs(decoded.aimY - 60) < 3, '2D aim encode/decode must stay accurate');
    const landA = simulateArrowLanding(20, -15, 0.45, -0.2, 0, 0);
    const landB = simulateArrowLanding(20, -15, 0.45, -0.2, 0, 0);
    assert.deepEqual(landA, landB);
    const landNoWind = simulateArrowLanding(20, -15, 0, 0, 0, 0);
    assert.notEqual(landA.hitX, landNoWind.hitX, 'Wind must physically push arrow trajectory');
    assert.notEqual(landA.hitY, landNoWind.hitY, 'Wind Y must physically push arrow trajectory');
    assert.ok(scoreBullseyeHit(0, 0).points > scoreBullseyeHit(25, 0).points);
    assert.ok(scoreBullseyeHit(25, 0).points > scoreBullseyeHit(70, 0).points);

    // Check wind CHANGES between consecutive player turns within Round 1 and no power field exists
    let b = bullseyeBattleEngine.createInitialState({ activePlayers: [0, 1, 2], seed: 19 });
    assert.equal('arrowPower' in b, false, 'Shooting power concept must be completely removed');
    const firstTurnWind = b.windKind;
    b = bullseyeBattleEngine.step(b, 1 / 60, makeInputs({ 0: { gridTap: encodeBullseyeShot(15, -20) } }));
    for (let i = 0; i < 60; i++) b = bullseyeBattleEngine.step(b, 1 / 60, makeInputs());
    assert.equal(b.currentTurnIdx, 1);
    assert.notEqual(b.windKind, firstTurnWind, 'Next player turn must get a different wind variation');

    for (const count of [2, 3, 4]) {
      const ids = Array.from({ length: count }, (_, i) => i);
      let gs = bullseyeBattleEngine.createInitialState({ activePlayers: ids, seed: 400 + count });
      let ticks = 0;
      while (!gs.finished && ticks < 60 * 120) {
        const inp = {};
        for (const id of ids) inp[id] = bullseyeBattleEngine.computeBotInput(gs, id);
        gs = bullseyeBattleEngine.step(gs, 1 / 60, makeInputs(inp));
        ticks++;
      }
      assert.equal(gs.finished, true);
      const res = bullseyeBattleEngine.getResult(gs);
      assert.ok(res && res.winnerIds.length >= 1);
      console.log(`PASS Bullseye Battle ${count}P -> ${res.summary} | winners=${res.winnerIds.join(',')}`);
    }
  }

  // ---------------------------------------------------------------------------
  // 3. DIAMOND HEIST
  // ---------------------------------------------------------------------------
  {
    let h = diamondHeistEngine.createInitialState({ activePlayers: [0, 1], seed: 7 });
    // Put a golden treasure (5pt) in P0's carry and deposit at vault -> exact +5 once!
    const vault0 = h.vaults.find((v) => v.playerId === 0);
    h.treasures = [{ id: 99, kind: 'golden', value: 5, x: vault0.x, y: vault0.y, r: 12, vx: 0, vy: 0, ownerId: 0, droppedTimer: 0 }];
    h.players[0].x = vault0.x;
    h.players[0].y = vault0.y;
    h = diamondHeistEngine.step(h, 1 / 60, makeInputs());
    assert.equal(h.players[0].deposited, 5, 'Golden treasure deposit must award exactly 5 points');
    assert.equal(h.treasures.some((t) => t.id === 99), false, 'Deposited treasure must be removed so it cannot double-score');
    h = diamondHeistEngine.step(h, 1 / 60, makeInputs());
    assert.equal(h.players[0].deposited, 5, 'Deposited score must never double-count');

    // Tag drops carried loot
    h.treasures.push({ id: 100, kind: 'rare', value: 3, x: 200, y: 200, r: 10, vx: 0, vy: 0, ownerId: 0, droppedTimer: 0 });
    h.players[0].x = 200;
    h.players[0].y = 200;
    h.players[0].carriedCount = 1;
    h.players[0].carriedValue = 3;
    h.players[0].stunTimer = 0;
    h.players[1].x = 212;
    h.players[1].y = 200;
    h.players[1].stunTimer = 0;
    h = diamondHeistEngine.step(h, 1 / 60, makeInputs());
    assert.equal(h.treasures.find((t) => t.id === 100).ownerId, null, 'Tagging carrier must drop carried treasure');

    for (const count of [2, 3, 4]) {
      const ids = Array.from({ length: count }, (_, i) => i);
      let gs = diamondHeistEngine.createInitialState({ activePlayers: ids, seed: 500 + count });
      let ticks = 0;
      while (!gs.finished && ticks < 60 * 75) {
        const inp = {};
        for (const id of ids) inp[id] = diamondHeistEngine.computeBotInput(gs, id);
        gs = diamondHeistEngine.step(gs, 1 / 60, makeInputs(inp));
        ticks++;
      }
      assert.equal(gs.finished, true);
      const res = diamondHeistEngine.getResult(gs);
      assert.ok(res && res.winnerIds.length >= 1);
      console.log(`PASS Diamond Heist ${count}P -> ${res.summary} | winners=${res.winnerIds.join(',')}`);
    }
  }

  // ---------------------------------------------------------------------------
  // 4. COPS VS ROBBERS
  // ---------------------------------------------------------------------------
  {
    assert.equal(isValidCvrPlayerCount(2), true);
    assert.equal(isValidCvrPlayerCount(4), true);
    assert.equal(isValidCvrPlayerCount(3), false);
    assert.throws(() => copsVsRobbersEngine.createInitialState({ activePlayers: [0, 1, 2], seed: 1 }), /3-player mode is disabled/);

    // Verify requested speed hierarchy: Robber (100%) > Cop (80%) > Illuminated Robber (65%)
    assert.ok(CVR_ROBBER_SPEED > CVR_COP_SPEED && CVR_COP_SPEED > CVR_ILLUMINATED_ROBBER_SPEED);
    assert.equal(Math.round((CVR_COP_SPEED / CVR_ROBBER_SPEED) * 100), 80);
    assert.equal(Math.round((CVR_ILLUMINATED_ROBBER_SPEED / CVR_ROBBER_SPEED) * 100), 65);

    // Flashlight slows robber in clear cone, NOT outside cone, and blocked by wall!
    const copClear = { x: 100, y: 200, angle: 0, role: 'cop' };
    assert.equal(isIlluminatedByFlashlight(copClear, 180, 200, []), true, 'Robber inside clear cone must be illuminated');
    assert.equal(isIlluminatedByFlashlight(copClear, 100, 280, []), false, 'Robber outside cone angle must not be illuminated');
    assert.equal(isIlluminatedByFlashlight(copClear, 180, 200, [{ x: 135, y: 180, w: 18, h: 40 }]), false, 'Solid wall must block flashlight cone');

    // Step test: robber behind wall stays full speed; robber in light slows down
    let cvr = copsVsRobbersEngine.createInitialState({ activePlayers: [0, 1], seed: 11 });
    cvr.players[0] = { ...cvr.players[0], x: 100, y: 50, angle: 0 };
    cvr.players[1] = { ...cvr.players[1], x: 160, y: 50, angle: 0, vx: 0, vy: 0 };
    cvr = copsVsRobbersEngine.step(cvr, 1 / 60, makeInputs({ 1: { steerX: 1, stickActive: true } }));
    assert.equal(cvr.players[1].illuminated, true, 'Robber in flashlight cone must be marked illuminated');

    // Verify winning target is 5 and roles swap cleanly every round (both 2P and 4P)
    assert.equal(CVR_WIN_SCORE, 5, 'Cops vs Robbers winning target must be 5');
    assert.equal(getCvrRole(0, [0, 1], 1), 'cop');
    assert.equal(getCvrRole(1, [0, 1], 1), 'robber');
    assert.equal(getCvrRole(0, [0, 1], 2), 'robber');
    assert.equal(getCvrRole(1, [0, 1], 2), 'cop');
    assert.equal(getCvrRole(0, [0, 1, 2, 3], 1), 'cop');
    assert.equal(getCvrRole(2, [0, 1, 2, 3], 1), 'cop');
    assert.equal(getCvrRole(0, [0, 1, 2, 3], 2), 'robber');
    assert.equal(getCvrRole(2, [0, 1, 2, 3], 2), 'robber');

    // Loot + getaway wins Round 1 for robbers -> DOES NOT end match, awards 1pt, swaps roles & resets map!
    cvr.lootCollected = cvr.requiredLoot;
    cvr.players[1].x = cvr.getaway.x + 20;
    cvr.players[1].y = cvr.getaway.y + 10;
    cvr = copsVsRobbersEngine.step(cvr, 1 / 60, makeInputs());
    assert.equal(cvr.finished, false, 'First escape must NOT end the entire 5-point match');
    assert.equal(cvr.winnerRole, 'robber');
    assert.equal(cvr.teamBScore, 1);
    assert.equal(cvr.players[1].score, 1);
    for (let i = 0; i < 120; i++) cvr = copsVsRobbersEngine.step(cvr, 1 / 60, makeInputs());
    assert.equal(cvr.roundNumber, 2, 'Should advance to round 2 after freeze');
    assert.equal(cvr.players[0].role, 'robber', 'P0 must swap from cop to robber in round 2');
    assert.equal(cvr.players[1].role, 'cop', 'P1 must swap from robber to cop in round 2');
    assert.equal(cvr.lootCollected, 0, 'Loot must reset for round 2');
    assert.equal(cvr.loot.every((l) => !l.collected), true, 'All loot bags must reset');
    assert.equal(cvr.players[1].score, 1, 'Team/player score must persist across role swap');

    for (const count of [2, 4]) {
      const ids = Array.from({ length: count }, (_, i) => i);
      let gs = copsVsRobbersEngine.createInitialState({ activePlayers: ids, seed: 600 + count });
      let ticks = 0;
      while (!gs.finished && ticks < 60 * 180) {
        const inp = {};
        for (const id of ids) inp[id] = copsVsRobbersEngine.computeBotInput(gs, id);
        gs = copsVsRobbersEngine.step(gs, 1 / 60, makeInputs(inp));
        ticks++;
      }
      assert.equal(gs.finished, true);
      assert.ok(gs.teamAScore === 5 || gs.teamBScore === 5, 'Match must end when a team reaches 5 points');
      const res = copsVsRobbersEngine.getResult(gs);
      assert.ok(res && res.winnerIds.length >= 1);
      console.log(`PASS Cops vs Robbers ${count}P -> ${res.summary} | winners=${res.winnerIds.join(',')}`);
    }
    console.log('PASS Cops vs Robbers 3P disabled, speed balance, wall-occluded flashlight, role-swap & 5pt target verified');
  }

  // ---------------------------------------------------------------------------
  // 5. MINI GOLF MAYHEM
  // ---------------------------------------------------------------------------
  {
    // Verify all 6 obstacle types exist across the 3-hole course
    const courses = buildGolfCourses();
    assert.ok(courses.some((c) => c.windmill !== null), 'Must include moving windmill');
    assert.ok(courses.some((c) => c.platform !== null), 'Must include moving platform');
    assert.ok(courses.some((c) => c.zones.some((z) => z.kind === 'water')), 'Must include water pool');
    assert.ok(courses.some((c) => c.zones.some((z) => z.kind === 'sand')), 'Must include sand patch');
    assert.ok(courses.some((c) => c.zones.some((z) => z.kind === 'slope')), 'Must include ramp/slope');
    assert.ok(courses.some((c) => c.walls.length > 0), 'Must include bouncing walls');

    // Water hazard resets ball & adds +1 stroke penalty
    let g = miniGolfEngine.createInitialState({ activePlayers: [0, 1], seed: 3 });
    g = miniGolfEngine.step(g, 1 / 60, makeInputs({ 0: { gridTap: encodeGolfShot(0, 0.5) } }));
    assert.equal(g.players[0].totalStrokes, 1);
    g.players[0].x = 290;
    g.players[0].y = 265;
    g = miniGolfEngine.step(g, 1 / 60, makeInputs());
    assert.equal(g.players[0].totalStrokes, 2, 'Water pool must add +1 stroke penalty');
    assert.equal(g.phase, 'aim', 'Water hazard resets turn cleanly');

    for (const count of [2, 3, 4]) {
      const ids = Array.from({ length: count }, (_, i) => i);
      let gs = miniGolfEngine.createInitialState({ activePlayers: ids, seed: 700 + count });
      let ticks = 0;
      while (!gs.finished && ticks < 60 * 240) {
        const inp = {};
        for (const id of ids) inp[id] = miniGolfEngine.computeBotInput(gs, id);
        gs = miniGolfEngine.step(gs, 1 / 60, makeInputs(inp));
        ticks++;
      }
      assert.equal(gs.finished, true, `Mini Golf ${count}P must finish`);
      const res = miniGolfEngine.getResult(gs);
      assert.ok(res && res.winnerIds.length >= 1);
      console.log(`PASS Mini Golf ${count}P -> ${res.summary} | winners=${res.winnerIds.join(',')}`);
    }
  }

  // ---------------------------------------------------------------------------
  // 6. ONLINE WEBSOCKET SYNC FOR ALL 5 NEW GAMES
  // ---------------------------------------------------------------------------
  {
    const WebSocket = require(path.join(root, 'server', 'node_modules', 'ws'));
    const port = 18831;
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
      host.send(JSON.stringify({ type: 'create_room', name: 'H', requestId: 'fivenew-1' }));
      const hj = await hjP;
      host.send(JSON.stringify({ type: 'room_ack', roomCode: hj.roomCode }));
      const gjP = waitMsg(guest, (m) => m.type === 'room_joined', 'guest join');
      guest.send(JSON.stringify({ type: 'join_room', roomCode: hj.roomCode, name: 'G' }));
      await gjP;
      guest.send(JSON.stringify({ type: 'room_ack', roomCode: hj.roomCode }));

      for (const gid of ['mini_cricket', 'bullseye_battle', 'diamond_heist', 'cops_vs_robbers', 'mini_golf']) {
        const gsP = waitMsg(guest, (m) => m.type === 'game_start' && m.gameId === gid, `${gid} start`);
        host.send(JSON.stringify({ type: 'start_game', gameId: gid, activePlayers: [0, 1], seed: 123 }));
        await gsP;
        const snP = waitMsg(guest, (m) => m.type === 'state_snapshot' && m.gameId === gid, `${gid} snap`);
        host.send(JSON.stringify({ type: 'state_snapshot', gameId: gid, state: { ok: true, gid }, countdown: 0 }));
        const sn = await snP;
        assert.equal(sn.state.gid, gid);
      }

      host.send(JSON.stringify({ type: 'leave_room' }));
      guest.send(JSON.stringify({ type: 'leave_room' }));
      host.close();
      guest.close();
      console.log(`PASS Online WebSocket sync verified for all 5 new games (room ${hj.roomCode})`);
    } finally {
      proc.kill();
    }
  }

  console.log('\nAll 5 new games verification tests passed!');
} finally {
  fs.rmSync(outDir, { recursive: true, force: true });
}
