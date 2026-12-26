import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const root = process.cwd();
const outDir = path.join(root, '.tmp-sps-flappy');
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
      'src/games/stonePaperScissors.ts',
      'src/games/flappyChallenge.ts',
      'src/games/playerRules.ts',
    ],
    { stdio: 'inherit' }
  );

  const { EMPTY_INPUT } = require(path.join(outDir, 'types.js'));
  const {
    stonePaperScissorsEngine,
    resolveSpsRound,
    sanitizeStonePaperScissorsForViewer,
    encodeSpsMove,
    SPS_PASS_READY_TAP,
  } = require(path.join(outDir, 'games', 'stonePaperScissors.js'));
  const {
    flappyChallengeEngine,
    FLAPPY_GROUND_Y,
  } = require(path.join(outDir, 'games', 'flappyChallenge.js'));
  const {
    isPlayerCountSupported,
    supportsOnlineBots,
  } = require(path.join(outDir, 'games', 'playerRules.js'));

  const makeInputs = (overrides = {}) => {
    const out = { 0: EMPTY_INPUT(), 1: EMPTY_INPUT(), 2: EMPTY_INPUT(), 3: EMPTY_INPUT() };
    for (const [k, v] of Object.entries(overrides)) {
      out[Number(k)] = { ...EMPTY_INPUT(), ...v };
    }
    return out;
  };

  // Player count & bot support checks
  for (const gid of ['stone_paper_scissors', 'flappy_challenge']) {
    assert.equal(isPlayerCountSupported(gid, 1), false, `${gid} must lock 1P online`);
    assert.equal(isPlayerCountSupported(gid, 2), true);
    assert.equal(isPlayerCountSupported(gid, 3), true);
    assert.equal(isPlayerCountSupported(gid, 4), true);
    assert.equal(supportsOnlineBots(gid), true);
  }

  // ---------------------------------------------------------------------------
  // 1. STONE PAPER SCISSORS
  // ---------------------------------------------------------------------------
  {
    // Exact 2P/3P/4P resolution rules
    assert.deepEqual(
      resolveSpsRound([{ playerId: 0, move: 'stone' }, { playerId: 1, move: 'scissors' }]).winnerIds,
      [0]
    );
    assert.deepEqual(
      resolveSpsRound([{ playerId: 0, move: 'stone' }, { playerId: 1, move: 'paper' }]).winnerIds,
      [1]
    );
    assert.deepEqual(
      resolveSpsRound([{ playerId: 0, move: 'scissors' }, { playerId: 1, move: 'paper' }]).winnerIds,
      [0]
    );
    assert.deepEqual(
      resolveSpsRound([{ playerId: 0, move: 'stone' }, { playerId: 1, move: 'stone' }]).winnerIds,
      []
    );
    // 3P all 3 distinct -> tie
    assert.deepEqual(
      resolveSpsRound([
        { playerId: 0, move: 'stone' },
        { playerId: 1, move: 'paper' },
        { playerId: 2, move: 'scissors' },
      ]).winnerIds,
      []
    );
    // 3P two Stone vs one Scissors -> both Stone win
    assert.deepEqual(
      resolveSpsRound([
        { playerId: 0, move: 'stone' },
        { playerId: 1, move: 'scissors' },
        { playerId: 2, move: 'stone' },
      ]).winnerIds,
      [0, 2]
    );
    // 4P three Paper vs one Stone -> all 3 Paper win
    assert.deepEqual(
      resolveSpsRound([
        { playerId: 0, move: 'paper' },
        { playerId: 1, move: 'stone' },
        { playerId: 2, move: 'paper' },
        { playerId: 3, move: 'paper' },
      ]).winnerIds,
      [0, 2, 3]
    );

    // Locking immutability + online privacy sanitization
    let s = stonePaperScissorsEngine.createInitialState({ activePlayers: [0, 1], seed: 11 });
    s = stonePaperScissorsEngine.step(s, 1 / 60, makeInputs({ 0: { gridTap: encodeSpsMove('stone') } }));
    assert.equal(s.players[0].locked, true);
    assert.equal(s.players[0].choice, 'stone');
    // Attempt to change locked selection -> MUST be ignored
    s = stonePaperScissorsEngine.step(s, 1 / 60, makeInputs({ 0: { gridTap: encodeSpsMove('paper') } }));
    assert.equal(s.players[0].choice, 'stone', 'Locked choice must NEVER change');
    // Sanitized view for P1 MUST hide P0's choice before reveal while keeping locked=true
    const p1View = sanitizeStonePaperScissorsForViewer(s, 1);
    assert.equal(p1View.players[0].choice, null, 'Secret rival choice must be hidden before reveal');
    assert.equal(p1View.players[0].locked, true, 'Locked indicator remains visible');

    // P1 picks scissors -> reveal together & P0 gets +1 win; sanitized view now shows both!
    s = stonePaperScissorsEngine.step(s, 1 / 60, makeInputs({ 1: { gridTap: encodeSpsMove('scissors') } }));
    assert.equal(s.phase, 'reveal');
    assert.equal(s.players[0].wins, 1);
    assert.equal(s.players[1].wins, 0);
    const p1Reveal = sanitizeStonePaperScissorsForViewer(s, 1);
    assert.equal(p1Reveal.players[0].choice, 'stone', 'Reveal must show all choices together');
    assert.equal(p1Reveal.players[1].choice, 'scissors');

    // Pass-the-phone local privacy check
    let lp = stonePaperScissorsEngine.createInitialState({ activePlayers: [0, 1], seed: 12 });
    lp.localPassMode = true;
    lp.localPassHidden = true;
    lp = stonePaperScissorsEngine.step(lp, 1 / 60, makeInputs({ 0: { gridTap: SPS_PASS_READY_TAP } }));
    assert.equal(lp.localPassHidden, false);
    lp = stonePaperScissorsEngine.step(lp, 1 / 60, makeInputs({ 0: { gridTap: encodeSpsMove('paper') } }));
    assert.equal(lp.localPassHidden, true, 'Curtain must cover between local human players');
    assert.equal(lp.localActiveHumanId, 1);

    // 2P, 3P, 4P bot simulations (Best of 5)
    for (const count of [2, 3, 4]) {
      const ids = Array.from({ length: count }, (_, i) => i);
      let gs = stonePaperScissorsEngine.createInitialState({ activePlayers: ids, seed: 1200 + count });
      let ticks = 0;
      while (!gs.finished && ticks < 60 * 120) {
        const inp = {};
        for (const id of ids) inp[id] = stonePaperScissorsEngine.computeBotInput(gs, id);
        gs = stonePaperScissorsEngine.step(gs, 1 / 60, makeInputs(inp));
        ticks++;
      }
      assert.equal(gs.finished, true, `Stone Paper Scissors ${count}P must finish`);
      const res = stonePaperScissorsEngine.getResult(gs);
      assert.ok(res && res.winnerIds.length >= 1);
      assert.ok(gs.players.some((p) => p.wins >= 3), 'Best-of-5 winner must reach 3 round wins');
      console.log(`PASS Stone Paper Scissors ${count}P -> ${res.summary} | winners=${res.winnerIds.join(',')}`);
    }
  }

  // ---------------------------------------------------------------------------
  // 2. FLAPPY CHALLENGE
  // ---------------------------------------------------------------------------
  {
    // Synchronized obstacles across birds & identical seed
    const a = flappyChallengeEngine.createInitialState({ activePlayers: [0, 1], seed: 777 });
    const b = flappyChallengeEngine.createInitialState({ activePlayers: [0, 1], seed: 777 });
    assert.deepEqual(a.pipes, b.pipes, 'Synchronized obstacles must be identical for same seed');

    // Independent tap physics & elimination (bird 0 flaps, bird 1 falls to ground)
    let f = flappyChallengeEngine.createInitialState({ activePlayers: [0, 1], seed: 77 });
    const y0Start = f.birds[0].y;
    const y1Start = f.birds[1].y;
    f = flappyChallengeEngine.step(f, 1 / 60, makeInputs({ 0: { tap: true } }));
    assert.ok(f.birds[0].y < y0Start, 'Tapping must push bird 0 upward');
    assert.ok(f.birds[1].y >= y1Start, 'Bird 1 without tap must fall independently');

    // Force bird 1 to crash -> bird 0 survives & wins immediately; eliminated bird ignores taps
    f.birds[0].y = 140;
    f.birds[0].vy = 0;
    f.birds[1].y = FLAPPY_GROUND_Y - 1;
    f = flappyChallengeEngine.step(f, 1 / 60, makeInputs());
    assert.equal(f.birds[1].alive, false);
    assert.equal(f.birds[0].alive, true);
    assert.equal(f.finished, true);
    assert.deepEqual(f.winnerIds, [0], 'Last surviving bird must win');

    // Simultaneous elimination -> declared as tie!
    let sim = flappyChallengeEngine.createInitialState({ activePlayers: [0, 1, 2], seed: 88 });
    sim.birds[0].y = 140;
    sim.birds[0].alive = false; // eliminated earlier
    sim.birds[1].y = FLAPPY_GROUND_Y - 1;
    sim.birds[2].y = FLAPPY_GROUND_Y - 1;
    sim = flappyChallengeEngine.step(sim, 1 / 60, makeInputs());
    assert.equal(sim.finished, true);
    assert.deepEqual(sim.winnerIds, [1, 2], 'Simultaneous elimination must tie ONLY the final eliminated birds');

    // Eliminated bird cannot re-enter or accept taps
    let elim = flappyChallengeEngine.createInitialState({ activePlayers: [0, 1, 2], seed: 89 });
    elim.birds[2].alive = false;
    const deadY = elim.birds[2].y;
    elim = flappyChallengeEngine.step(elim, 1 / 60, makeInputs({ 2: { tap: true } }));
    assert.equal(elim.birds[2].alive, false);
    assert.equal(elim.birds[2].y, deadY, 'Eliminated bird must ignore taps');

    // 2P, 3P, 4P bot simulations
    for (const count of [2, 3, 4]) {
      const ids = Array.from({ length: count }, (_, i) => i);
      let gs = flappyChallengeEngine.createInitialState({ activePlayers: ids, seed: 1300 + count });
      let ticks = 0;
      while (!gs.finished && ticks < 60 * 120) {
        const inp = {};
        for (const id of ids) inp[id] = flappyChallengeEngine.computeBotInput(gs, id);
        gs = flappyChallengeEngine.step(gs, 1 / 60, makeInputs(inp));
        ticks++;
      }
      assert.equal(gs.finished, true, `Flappy Challenge ${count}P must finish`);
      const res = flappyChallengeEngine.getResult(gs);
      assert.ok(res && res.winnerIds.length >= 1);
      console.log(`PASS Flappy Challenge ${count}P -> ${res.summary} | winners=${res.winnerIds.join(',')} | ${gs.elapsed.toFixed(1)}s`);
    }
  }

  // ---------------------------------------------------------------------------
  // 3. ONLINE WEBSOCKET SYNC (including private sanitized SPS snapshots)
  // ---------------------------------------------------------------------------
  {
    const WebSocket = require(path.join(root, 'server', 'node_modules', 'ws'));
    const port = 18866;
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

      const hjP = waitMsg(host, (m) => m.type === 'room_joined', 'host create');
      host.send(JSON.stringify({ type: 'create_room', name: 'H', requestId: 'sf-1' }));
      const hj = await hjP;
      host.send(JSON.stringify({ type: 'room_ack', roomCode: hj.roomCode }));

      const gjP = waitMsg(guest, (m) => m.type === 'room_joined', 'guest join');
      guest.send(JSON.stringify({ type: 'join_room', roomCode: hj.roomCode, name: 'G' }));
      const gj = await gjP;
      guest.send(JSON.stringify({ type: 'room_ack', roomCode: hj.roomCode }));

      // Start SPS & send private sanitized snapshot hiding host's secret pick
      const gs1 = waitMsg(guest, (m) => m.type === 'game_start' && m.gameId === 'stone_paper_scissors', 'sps start');
      host.send(JSON.stringify({ type: 'start_game', gameId: 'stone_paper_scissors', activePlayers: [0, 1], seed: 44 }));
      await gs1;
      let spsState = stonePaperScissorsEngine.createInitialState({ activePlayers: [0, 1], seed: 44 });
      spsState = stonePaperScissorsEngine.step(spsState, 1 / 60, makeInputs({ 0: { gridTap: encodeSpsMove('stone') } }));
      const sn1 = waitMsg(guest, (m) => m.type === 'state_snapshot' && m.gameId === 'stone_paper_scissors', 'sps private snap');
      host.send(JSON.stringify({
        type: 'state_snapshot_private',
        targetClientId: gj.clientId,
        gameId: 'stone_paper_scissors',
        state: sanitizeStonePaperScissorsForViewer(spsState, 1),
        countdown: 0,
      }));
      const gotSps = await sn1;
      assert.equal(gotSps.state.players[0].choice, null, 'Online guest must NEVER receive host hidden choice');
      assert.equal(gotSps.state.players[0].locked, true);

      // Start Flappy Challenge & verify synchronized countdown relay (3 -> 2 -> 1 -> GO! -> 0) + tap input
      const gs2 = waitMsg(guest, (m) => m.type === 'game_start' && m.gameId === 'flappy_challenge', 'flappy start');
      host.send(JSON.stringify({ type: 'start_game', gameId: 'flappy_challenge', activePlayers: [0, 1], seed: 55 }));
      await gs2;

      const flappyInit = flappyChallengeEngine.createInitialState({ activePlayers: [0, 1], seed: 55 });
      for (const cdVal of [3.6, 2.5, 1.5, 0.5, 0]) {
        const snapP = waitMsg(
          guest,
          (m) => m.type === 'state_snapshot' && m.gameId === 'flappy_challenge' && m.countdown === cdVal,
          `flappy countdown ${cdVal}`
        );
        host.send(JSON.stringify({
          type: 'state_snapshot',
          gameId: 'flappy_challenge',
          state: flappyInit,
          countdown: cdVal,
        }));
        const snap = await snapP;
        assert.equal(snap.countdown, cdVal, 'Server must relay exact authoritative countdown value');
        assert.equal(snap.state.elapsed, 0, 'Flappy physics must remain frozen during countdown');
        assert.deepEqual(snap.state.pipes, flappyInit.pipes, 'Obstacles must stay frozen during countdown');
      }

      const inP = waitMsg(host, (m) => m.type === 'remote_input' && m.playerId === 1 && m.input.tap === true, 'flappy tap');
      guest.send(JSON.stringify({ type: 'input', playerId: 1, input: { ...EMPTY_INPUT(), tap: true } }));
      await inP;

      host.send(JSON.stringify({ type: 'leave_room' }));
      guest.send(JSON.stringify({ type: 'leave_room' }));
      host.close();
      guest.close();
      console.log(`PASS Online WebSocket sync & SPS privacy verified (room ${hj.roomCode})`);
    } finally {
      proc.kill();
    }
  }

  console.log('\nAll Stone Paper Scissors & Flappy Challenge tests passed!');
} finally {
  fs.rmSync(outDir, { recursive: true, force: true });
}
