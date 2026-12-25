import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const root = process.cwd();
const outDir = path.join(root, '.tmp-new3');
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
      'src/games/sequenceMaster.ts',
      'src/games/mazeEscape.ts',
      'src/games/territoryRush.ts',
      'src/components/multitouch.ts',
      'src/components/controlsLayout.ts',
    ],
    { stdio: 'inherit' }
  );

  const { sequenceMasterEngine } = require(path.join(outDir, 'games', 'sequenceMaster.js'));
  const { mazeEscapeEngine, computeBfsDistances } = require(path.join(outDir, 'games', 'mazeEscape.js'));
  const { territoryRushEngine } = require(path.join(outDir, 'games', 'territoryRush.js'));
  const { computeControlsLayout } = require(path.join(outDir, 'components', 'controlsLayout.js'));
  const { EMPTY_INPUT } = require(path.join(outDir, 'types.js'));

  const makeInputs = (overrides = {}) => ({
    0: { ...EMPTY_INPUT(), ...(overrides[0] || {}) },
    1: { ...EMPTY_INPUT(), ...(overrides[1] || {}) },
    2: { ...EMPTY_INPUT(), ...(overrides[2] || {}) },
    3: { ...EMPTY_INPUT(), ...(overrides[3] || {}) },
  });

  // ---------------------------------------------------------------------------
  // 1. SEQUENCE MASTER TESTS
  // ---------------------------------------------------------------------------
  {
    // Scripted Human vs Bot check: exact sequence clear, direction cue appears by round 3, wrong input loses life, elimination works
    let s = sequenceMasterEngine.createInitialState({ activePlayers: [0, 1], seed: 1234 });
    assert.equal(s.phase, 'countdown');
    assert.equal(s.players[0].lives, 3);
    assert.equal(s.sequence.length, 2);
    const startSoundSeq = s.soundSeq;

    // Advance through countdown -> showing -> input
    let guard = 0;
    while (s.phase !== 'input' && guard++ < 60 * 10) {
      s = sequenceMasterEngine.step(s, 1 / 60, makeInputs());
    }
    assert.equal(s.phase, 'input');
    assert.ok(s.soundSeq > startSoundSeq, 'Audio cue sequence must advance during playback');

    // Player 0 repeats exact sequence
    for (const step of s.sequence) {
      s = sequenceMasterEngine.step(s, 1 / 60, makeInputs({ 0: { gridTap: step.pad } }));
    }
    assert.equal(s.phase, 'round_clear');
    assert.equal(s.players[0].bestLength, 2);
    assert.ok(s.players[0].score >= 4);

    // Advance to P1 turn and verify bot input handles P1 turn properly
    while (s.phase !== 'input' && guard++ < 60 * 20) {
      s = sequenceMasterEngine.step(s, 1 / 60, makeInputs());
    }
    assert.equal(s.currentTurnIdx, 1);

    // Test wrong input costs 1 life & records expectedPad
    const wrongPad = (s.sequence[0].pad + 1) % 4;
    const expectedPad = s.sequence[0].pad;
    s = sequenceMasterEngine.step(s, 1 / 60, makeInputs({ 1: { gridTap: wrongPad } }));
    assert.equal(s.phase, 'wrong');
    assert.equal(s.expectedPad, expectedPad);
    assert.equal(s.players[1].lives, 2);

    // Verify direction challenge appears by round 3
    let dirTest = sequenceMasterEngine.createInitialState({ activePlayers: [0, 1], seed: 99 });
    let sawDirectionMode = false;
    let t = 0;
    while (dirTest.roundNumber < 4 && t++ < 60 * 40 && !dirTest.finished) {
      const cur = dirTest.players[dirTest.currentTurnIdx];
      const inp =
        dirTest.phase === 'input'
          ? makeInputs({ [cur.id]: { gridTap: dirTest.sequence[dirTest.inputIndex].pad } })
          : makeInputs();
      dirTest = sequenceMasterEngine.step(dirTest, 1 / 60, inp);
      if (dirTest.sequence.some((st) => st.mode === 'direction')) sawDirectionMode = true;
    }
    assert.ok(sawDirectionMode, 'Sequence Master must include directional challenges by round 3+');

    // Full 2P/3P/4P AI matches finish cleanly & serialize to JSON
    for (const count of [2, 3, 4]) {
      const ids = Array.from({ length: count }, (_, i) => i);
      let gs = sequenceMasterEngine.createInitialState({ activePlayers: ids, seed: 500 + count });
      let ticks = 0;
      while (!gs.finished && ticks < 60 * 180) {
        const inp = {};
        for (const id of ids) inp[id] = sequenceMasterEngine.computeBotInput(gs, id);
        gs = sequenceMasterEngine.step(gs, 1 / 60, makeInputs(inp));
        ticks++;
      }
      assert.equal(gs.finished, true, `Sequence Master ${count}P must finish`);
      const res = sequenceMasterEngine.getResult(gs);
      assert.ok(res && res.winnerIds.length >= 1);
      // JSON serializable check for online snapshots
      assert.doesNotThrow(() => JSON.stringify(gs));
      console.log(`PASS Sequence Master ${count}P -> ${res.summary} | winners=${res.winnerIds.join(',')} | ${(ticks / 60).toFixed(1)}s`);
    }

    // Restart produces clean reset
    const fresh = sequenceMasterEngine.createInitialState({ activePlayers: [0, 1], seed: 1234 });
    assert.equal(fresh.roundNumber, 1);
    assert.equal(fresh.players[0].score, 0);
    assert.equal(fresh.players[0].lives, 3);
  }

  // ---------------------------------------------------------------------------
  // 2. MAZE ESCAPE RACE TESTS
  // ---------------------------------------------------------------------------
  {
    const lay = computeControlsLayout(400, 760, [0, 1], 'move_only');
    assert.equal(lay.buttons.length, 0, 'Maze Escape must use pure floating joystick with no buttons');

    // Verify 20 random maze seeds ALL have valid paths from every spawn & every key to exit
    const layoutSignatures = new Set();
    for (let seed = 1000; seed < 1020; seed++) {
      const s = mazeEscapeEngine.createInitialState({ activePlayers: [0, 1, 2, 3], seed });
      layoutSignatures.add(JSON.stringify(s.walls));
      const dMap = computeBfsDistances(s.walls, s.exitRow, s.exitCol);
      for (const r of s.runners) {
        const row = Math.floor((r.y - s.margin) / s.cellSize);
        const col = Math.floor((r.x - s.margin) / s.cellSize);
        assert.ok(dMap[row][col] >= 0, `Seed ${seed}: P${r.id} spawn (${row},${col}) must reach exit`);
      }
      for (const k of s.keys) {
        assert.ok(dMap[k.row][k.col] >= 0, `Seed ${seed}: key ${k.id} (${k.row},${k.col}) must reach exit`);
      }
      // Distinct spawns
      const spawnSet = new Set(s.runners.map((r) => `${Math.round(r.x)},${Math.round(r.y)}`));
      assert.equal(spawnSet.size, 4, 'All 4 players must start in distinct locations');
    }
    assert.ok(layoutSignatures.size >= 18, 'Different seeds must produce varied maze layouts');

    // Wall collision test: pushing directly into outer left wall never clips outside maze
    {
      let s = mazeEscapeEngine.createInitialState({ activePlayers: [0, 1], seed: 42 });
      for (let i = 0; i < 120; i++) {
        s = mazeEscapeEngine.step(s, 1 / 60, makeInputs({ 0: { stickActive: true, steerX: -1, steerY: 0 } }));
        const r0 = s.runners[0];
        assert.ok(r0.x >= s.margin + r0.radius - 0.1, 'Runner must never pass through left wall');
      }
    }

    // Cannot win by reaching center exit without required keys
    {
      const s = mazeEscapeEngine.createInitialState({ activePlayers: [0, 1], seed: 42 });
      s.runners[0].x = s.exitX;
      s.runners[0].y = s.exitY;
      const after = mazeEscapeEngine.step(s, 1 / 60, makeInputs());
      assert.equal(after.finished, false, 'Must NOT win without collecting required keys');
      assert.equal(after.runners[0].reachedExit, false);
    }

    // First escape awards EXACTLY 1 point & resets round (does NOT end match until 3 points!)
    {
      let ms = mazeEscapeEngine.createInitialState({ activePlayers: [0, 1], seed: 42 });
      ms.runners[0].keysCollected = ms.requiredKeys;
      ms.runners[0].unlockedExit = true;
      ms.runners[0].x = ms.exitX;
      ms.runners[0].y = ms.exitY;
      ms = mazeEscapeEngine.step(ms, 1 / 60, makeInputs());
      assert.equal(ms.finished, false, '1st escape must NOT end overall match');
      assert.equal(ms.runners[0].points, 1, '1st escape must award exactly 1 point');
      assert.equal(ms.roundWinnerId, 0);
      assert.ok(ms.roundFreeze > 0);
      // Duplicate frame during roundFreeze must NOT double-award
      ms = mazeEscapeEngine.step(ms, 1 / 60, makeInputs());
      assert.equal(ms.runners[0].points, 1, 'Points must be awarded only once per escape');
      // Advance past roundFreeze -> fresh round 2 with scores preserved & keys reset
      for (let i = 0; i < 95; i++) ms = mazeEscapeEngine.step(ms, 1 / 60, makeInputs());
      assert.equal(ms.roundNumber, 2);
      assert.equal(ms.runners[0].points, 1);
      assert.equal(ms.runners[0].keysCollected, 0);
      assert.equal(ms.runners[0].unlockedExit, false);

      // 2nd escape -> 2 points, still playing
      ms.runners[0].keysCollected = ms.requiredKeys;
      ms.runners[0].unlockedExit = true;
      ms.runners[0].x = ms.exitX;
      ms.runners[0].y = ms.exitY;
      ms = mazeEscapeEngine.step(ms, 1 / 60, makeInputs());
      assert.equal(ms.runners[0].points, 2);
      assert.equal(ms.finished, false);
      for (let i = 0; i < 95; i++) ms = mazeEscapeEngine.step(ms, 1 / 60, makeInputs());

      // 3rd escape -> 3 points, match ENDS with P0 winning!
      ms.runners[0].keysCollected = ms.requiredKeys;
      ms.runners[0].unlockedExit = true;
      ms.runners[0].x = ms.exitX;
      ms.runners[0].y = ms.exitY;
      ms = mazeEscapeEngine.step(ms, 1 / 60, makeInputs());
      assert.equal(ms.runners[0].points, 3);
      assert.equal(ms.finished, true);
      assert.equal(ms.winnerId, 0);
      const res3 = mazeEscapeEngine.getResult(ms);
      assert.deepEqual(res3.winnerIds, [0]);
      console.log('PASS Maze Escape first-to-3 points (no double award, round reset & final win)');
    }

    // 2P, 3P, 4P BFS pathfinding bots race & finish cleanly
    for (const count of [2, 3, 4]) {
      const ids = Array.from({ length: count }, (_, i) => i);
      let gs = mazeEscapeEngine.createInitialState({ activePlayers: ids, seed: 2026 + count });
      let ticks = 0;
      while (!gs.finished && ticks < 60 * 125) {
        const inp = {};
        for (const id of ids) inp[id] = mazeEscapeEngine.computeBotInput(gs, id);
        gs = mazeEscapeEngine.step(gs, 1 / 60, makeInputs(inp));
        ticks++;
      }
      assert.equal(gs.finished, true, `Maze Escape ${count}P must finish`);
      const res = mazeEscapeEngine.getResult(gs);
      assert.ok(res && res.winnerIds.length >= 1);
      assert.ok(gs.runners.some((r) => r.reachedExit), `Maze Escape ${count}P bot should reach exit`);
      assert.doesNotThrow(() => JSON.stringify(gs));
      console.log(`PASS Maze Escape ${count}P -> ${res.summary} | winners=${res.winnerIds.join(',')} | ${(ticks / 60).toFixed(1)}s`);
    }
  }

  // ---------------------------------------------------------------------------
  // 3. TERRITORY RUSH TESTS
  // ---------------------------------------------------------------------------
  {
    const lay = computeControlsLayout(400, 760, [0, 1], 'move_only');
    assert.equal(lay.buttons.length, 0, 'Territory Rush must use pure floating joystick with no buttons');

    // Starting areas, neutral capture, no duplicate capture on own turf, home core protection
    {
      let s = territoryRushEngine.createInitialState({ activePlayers: [0, 1], seed: 10 });
      assert.equal(s.tiles.length, 100);
      assert.equal(s.players[0].tilesOwned, 4);
      assert.equal(s.players[1].tilesOwned, 4);

      const seqBefore = s.captureCountSeq;
      // Stand still on own turf -> zero duplicate captures
      for (let i = 0; i < 20; i++) s = territoryRushEngine.step(s, 1 / 60, makeInputs());
      assert.equal(s.captureCountSeq, seqBefore, 'Own turf must not trigger duplicate captures');

      // Move P0 right onto neutral tile -> captures & flashes
      for (let i = 0; i < 40; i++) {
        s = territoryRushEngine.step(s, 1 / 60, makeInputs({ 0: { stickActive: true, steerX: 1, steerY: 0 } }));
      }
      assert.ok(s.players[0].tilesOwned > 4, 'Moving onto neutral tiles must capture them');
      assert.ok(s.captureCountSeq > seqBefore);

      // Home core protection: place P1 directly on P0 home core (row 9, col 0) -> must stay P0
      const p0Core = s.tiles.find((t) => t.isHomeCore && t.owner === 0);
      assert.ok(p0Core);
      s.players[1].x = s.margin + (p0Core.col + 0.5) * s.tileSize;
      s.players[1].y = s.margin + (p0Core.row + 0.5) * s.tileSize;
      s = territoryRushEngine.step(s, 1 / 60, makeInputs());
      assert.equal(s.tiles[p0Core.index].owner, 0, 'Protected home core cannot be stolen');
    }

    // Simultaneous capture determinism: two players enter exact same neutral tile on same tick
    {
      const s = territoryRushEngine.createInitialState({ activePlayers: [0, 1], seed: 20 });
      const target = s.tiles[55]; // row 5, col 5 neutral
      const cx = s.margin + (target.col + 0.5) * s.tileSize;
      const cy = s.margin + (target.row + 0.5) * s.tileSize;
      s.players[0].x = cx - 4;
      s.players[0].y = cy;
      s.players[1].x = cx + 1; // closer to center!
      s.players[1].y = cy;
      const next = territoryRushEngine.step(s, 1 / 60, makeInputs());
      assert.equal(next.tiles[55].owner, 1, 'Simultaneous capture awards tile to closest player consistently');
    }

    // Timer expiration check
    {
      let s = territoryRushEngine.createInitialState({ activePlayers: [0, 1], seed: 30 });
      s.elapsed = s.timeLimit - 0.01;
      s = territoryRushEngine.step(s, 0.02, makeInputs());
      assert.equal(s.finished, true, 'Round must end cleanly when timer expires');
      const res = territoryRushEngine.getResult(s);
      assert.ok(res && res.winnerIds.length === 2, 'Tied tile counts should yield shared victory');
    }

    // 2P, 3P, 4P strategic AI bots finish cleanly
    for (const count of [2, 3, 4]) {
      const ids = Array.from({ length: count }, (_, i) => i);
      let gs = territoryRushEngine.createInitialState({ activePlayers: ids, seed: 300 + count });
      let ticks = 0;
      while (!gs.finished && ticks < 60 * 65) {
        const inp = {};
        for (const id of ids) inp[id] = territoryRushEngine.computeBotInput(gs, id);
        gs = territoryRushEngine.step(gs, 1 / 60, makeInputs(inp));
        ticks++;
      }
      assert.equal(gs.finished, true, `Territory Rush ${count}P must finish`);
      const res = territoryRushEngine.getResult(gs);
      assert.ok(res && res.winnerIds.length >= 1);
      assert.doesNotThrow(() => JSON.stringify(gs));
      console.log(`PASS Territory Rush ${count}P -> ${res.summary} | winners=${res.winnerIds.join(',')} | ${(ticks / 60).toFixed(1)}s`);
    }
  }

  // ---------------------------------------------------------------------------
  // 4. ONLINE WEBSOCKET SYNC TEST FOR ALL 3 NEW GAMES
  // ---------------------------------------------------------------------------
  {
    const port = 18791;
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

    try {
      await waitForReady();
      const WebSocket = require(path.join(root, 'server', 'node_modules', 'ws'));

      const connect = () =>
        new Promise((resolve, reject) => {
          const ws = new WebSocket(`ws://127.0.0.1:${port}`);
          ws.once('open', () => resolve(ws));
          ws.once('error', reject);
        });

      const nextMsg = (ws, predicate, label) =>
        new Promise((resolve, reject) => {
          const timer = setTimeout(() => reject(new Error(`Timeout waiting for ${label}`)), 4000);
          const handler = (raw) => {
            const msg = JSON.parse(String(raw));
            if (predicate(msg)) {
              clearTimeout(timer);
              ws.off('message', handler);
              resolve(msg);
            }
          };
          ws.on('message', handler);
        });

      const host = await connect();
      const guest = await connect();

      const joinedPromise = nextMsg(host, (m) => m.type === 'room_joined', 'room_joined');
      host.send(JSON.stringify({ type: 'create_room', name: 'Host', gameId: 'sequence_master' }));
      const joined = await joinedPromise;

      const guestJoinPromise = nextMsg(guest, (m) => m.type === 'room_joined', 'guest room_joined');
      guest.send(JSON.stringify({ type: 'join_room', roomCode: joined.roomCode, name: 'Guest' }));
      await guestJoinPromise;

      const cases = [
        {
          gameId: 'sequence_master',
          state: sequenceMasterEngine.createInitialState({ activePlayers: [0, 1], seed: 7 }),
          input: { ...EMPTY_INPUT(), gridTap: 2 },
        },
        {
          gameId: 'maze_escape',
          state: mazeEscapeEngine.createInitialState({ activePlayers: [0, 1], seed: 8 }),
          input: { ...EMPTY_INPUT(), stickActive: true, steerX: 0.7, steerY: -0.7 },
        },
        {
          gameId: 'territory_rush',
          state: territoryRushEngine.createInitialState({ activePlayers: [0, 1], seed: 9 }),
          input: { ...EMPTY_INPUT(), stickActive: true, steerX: 1, steerY: 0 },
        },
      ];

      for (const tc of cases) {
        const startSeen = nextMsg(guest, (m) => m.type === 'game_start' && m.gameId === tc.gameId, `${tc.gameId} start`);
        host.send(JSON.stringify({ type: 'start_game', gameId: tc.gameId, activePlayers: [0, 1], seed: 123 }));
        await startSeen;

        const inputSeen = nextMsg(host, (m) => m.type === 'remote_input' && m.playerId === 1, `${tc.gameId} input`);
        guest.send(JSON.stringify({ type: 'input', input: tc.input }));
        const recvInput = await inputSeen;
        assert.deepEqual(recvInput.input, tc.input, `${tc.gameId} remote input must match`);

        const snapSeen = nextMsg(guest, (m) => m.type === 'state_snapshot' && m.gameId === tc.gameId, `${tc.gameId} snapshot`);
        host.send(JSON.stringify({ type: 'state_snapshot', gameId: tc.gameId, state: tc.state }));
        const recvSnap = await snapSeen;
        assert.equal(recvSnap.gameId, tc.gameId);
      }

      host.close();
      guest.close();
      console.log(`PASS Online WebSocket sync verified for sequence_master, maze_escape, territory_rush (room ${joined.roomCode})`);
    } finally {
      serverProc.kill();
    }
  }

  console.log('\nAll 3 new games verification tests passed!');
} finally {
  fs.rmSync(outDir, { recursive: true, force: true });
}
