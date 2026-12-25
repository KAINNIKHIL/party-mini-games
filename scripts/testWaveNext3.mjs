import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const root = process.cwd();
const outDir = path.join(root, '.tmp-next3');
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
      'src/theme.ts',
      'src/games/utils.ts',
      'src/games/towerTrouble.ts',
      'src/games/spinClash.ts',
      'src/games/targetFrenzy.ts',
    ],
    { stdio: 'inherit' }
  );

  const { EMPTY_INPUT } = require(path.join(outDir, 'types.js'));
  const { PLAYERS } = require(path.join(outDir, 'theme.js'));
  const { towerTroubleEngine, encodeTowerDropX } = require(path.join(outDir, 'games', 'towerTrouble.js'));
  const { spinClashEngine } = require(path.join(outDir, 'games', 'spinClash.js'));
  const { targetFrenzyEngine, encodeFrenzyShot } = require(path.join(outDir, 'games', 'targetFrenzy.js'));

  // Verify P1=Red, P2=Blue, P3=Green, P4=Purple
  assert.deepEqual(
    PLAYERS.map((p) => [p.short, p.name]),
    [['P1', 'Red'], ['P2', 'Blue'], ['P3', 'Green'], ['P4', 'Purple']]
  );
  console.log('PASS Player palette (P1 Red, P2 Blue, P3 Green, P4 Purple)');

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
  // 1. TOWER TROUBLE
  // ---------------------------------------------------------------------------
  {
    let t = towerTroubleEngine.createInitialState({ activePlayers: [0, 1], seed: 11 });
    assert.equal(t.phase, 'aim');
    // Wrong player (P1) cannot place on P0's turn
    t = towerTroubleEngine.step(t, 1 / 60, makeInputs({ 1: { gridTap: encodeTowerDropX(0) } }));
    assert.equal(t.phase, 'aim');
    // P0 places safely at center -> dropping -> prevents double placement
    t = towerTroubleEngine.step(t, 1 / 60, makeInputs({ 0: { gridTap: encodeTowerDropX(0) } }));
    assert.equal(t.phase, 'dropping');
    t = towerTroubleEngine.step(t, 1 / 60, makeInputs({ 0: { gridTap: encodeTowerDropX(0) } }));
    assert.equal(t.blocks.length, 0, 'Cannot double-place while block is dropping');
    for (let i = 0; i < 30; i++) t = towerTroubleEngine.step(t, 1 / 60, makeInputs());
    assert.equal(t.blocks.length, 1);
    assert.equal(t.currentTurnIdx, 1, 'Turn must advance after safe placement');
    assert.equal(t.phase, 'turn_break', 'Must pause for 1s break before next player drops');
    // Drops must be ignored during the 1s break
    t = towerTroubleEngine.step(t, 1 / 60, makeInputs({ 1: { gridTap: encodeTowerDropX(0) } }));
    assert.equal(t.phase, 'turn_break', 'Cannot drop during 1s turn break');
    for (let i = 0; i < 65; i++) t = towerTroubleEngine.step(t, 1 / 60, makeInputs());
    assert.equal(t.phase, 'aim', 'Aim resumes after 1s turn break');

    // Extreme off-center drop causes collapse -> P1 loses round, P0 gets +1 win, then resets round
    t = towerTroubleEngine.step(t, 1 / 60, makeInputs({ 1: { gridTap: encodeTowerDropX(125) } }));
    for (let i = 0; i < 30; i++) t = towerTroubleEngine.step(t, 1 / 60, makeInputs());
    assert.equal(t.phase, 'collapse');
    assert.equal(t.roundLoserId, 1);
    assert.equal(t.players[0].wins, 1);
    assert.equal(t.players[1].wins, 0);
    for (let i = 0; i < 140; i++) t = towerTroubleEngine.step(t, 1 / 60, makeInputs());
    assert.equal(t.phase, 'aim');
    assert.equal(t.blocks.length, 0, 'Fresh round must reset blocks');
    assert.equal(t.players[0].wins, 1, 'Round wins must persist across reset');

    for (const count of [2, 3, 4]) {
      const ids = Array.from({ length: count }, (_, i) => i);
      let gs = towerTroubleEngine.createInitialState({ activePlayers: ids, seed: 800 + count });
      let ticks = 0;
      while (!gs.finished && ticks < 60 * 180) {
        const inp = {};
        for (const id of ids) inp[id] = towerTroubleEngine.computeBotInput(gs, id);
        gs = towerTroubleEngine.step(gs, 1 / 60, makeInputs(inp));
        ticks++;
      }
      assert.equal(gs.finished, true, `Tower Trouble ${count}P must finish`);
      const res = towerTroubleEngine.getResult(gs);
      assert.ok(res && res.winnerIds.length >= 1);
      console.log(`PASS Tower Trouble ${count}P -> ${res.summary} | winners=${res.winnerIds.join(',')}`);
    }
  }

  // ---------------------------------------------------------------------------
  // 2. SPIN CLASH
  // ---------------------------------------------------------------------------
  {
    let s = spinClashEngine.createInitialState({ activePlayers: [0, 1], seed: 21 });
    // Verify Boost is completely removed — action: true must NOT affect movement or add boost state
    assert.equal('boostTimer' in s.tops[0], false, 'boostTimer must be removed');
    assert.equal('boostCooldown' in s.tops[0], false, 'boostCooldown must be removed');
    let sAction = spinClashEngine.step(s, 1 / 60, makeInputs({ 0: { steerX: 1, stickActive: true, action: true } }));
    let sNoAction = spinClashEngine.step(s, 1 / 60, makeInputs({ 0: { steerX: 1, stickActive: true, action: false } }));
    assert.equal(sAction.tops[0].vx, sNoAction.tops[0].vx, 'action input must have zero boost effect');
    assert.equal(sAction.tops[0].spinSpeed, sNoAction.tops[0].spinSpeed, 'action input must not boost spin');
    s = sNoAction;

    // Eliminated top ignores input
    s.tops[0].alive = false;
    s.tops[0].x = 500;
    s = spinClashEngine.step(s, 1 / 60, makeInputs({ 0: { steerX: -1, stickActive: true, action: true } }));
    assert.equal(s.tops[0].x, 500, 'Eliminated top must ignore movement input');

    // Simultaneous elimination draw awards NO point
    let sd = spinClashEngine.createInitialState({ activePlayers: [0, 1], seed: 22 });
    sd.tops[0].x = 500;
    sd.tops[1].x = -200;
    sd = spinClashEngine.step(sd, 1 / 60, makeInputs());
    assert.equal(sd.tops[0].alive, false);
    assert.equal(sd.tops[1].alive, false);
    assert.equal(sd.tops[0].wins, 0);
    assert.equal(sd.tops[1].wins, 0);
    assert.equal(sd.roundBanner, 'DRAW! NO WINNER');

    // Collision transfers force between tops
    let sc = spinClashEngine.createInitialState({ activePlayers: [0, 1], seed: 23 });
    sc.tops[0].x = 185;
    sc.tops[0].y = 200;
    sc.tops[0].vx = 180;
    sc.tops[1].x = 215;
    sc.tops[1].y = 200;
    sc.tops[1].vx = -120;
    sc = spinClashEngine.step(sc, 1 / 60, makeInputs());
    assert.ok(sc.tops[1].vx > 0 && sc.tops[0].vx < 0, 'Elastic collision must reverse/transfer momentum');
    assert.ok(sc.sparks.length >= 1, 'Collision must create spark FX');

    for (const count of [2, 3, 4]) {
      const ids = Array.from({ length: count }, (_, i) => i);
      let gs = spinClashEngine.createInitialState({ activePlayers: ids, seed: 850 + count });
      let ticks = 0;
      while (!gs.finished && ticks < 60 * 180) {
        const inp = {};
        for (const id of ids) inp[id] = spinClashEngine.computeBotInput(gs, id);
        gs = spinClashEngine.step(gs, 1 / 60, makeInputs(inp));
        ticks++;
      }
      assert.equal(gs.finished, true, `Spin Clash ${count}P must finish`);
      const res = spinClashEngine.getResult(gs);
      assert.ok(res && res.winnerIds.length >= 1);
      console.log(`PASS Spin Clash ${count}P -> ${res.summary} | winners=${res.winnerIds.join(',')}`);
    }
  }

  // ---------------------------------------------------------------------------
  // 3. TARGET FRENZY
  // ---------------------------------------------------------------------------
  {
    let f = targetFrenzyEngine.createInitialState({ activePlayers: [0, 1], seed: 31 });
    // Put a zigzag target & a bonus target, verify direction flip + no duplicate scoring
    f.targets = [
      { id: 1, kind: 'zigzag', x: 200, y: 140, r: 20, vx: 100, vy: 40, points: 20, dirTimer: 0.01, life: 5 },
      { id: 2, kind: 'bonus', x: 100, y: 100, r: 18, vx: 0, vy: 0, points: 50, dirTimer: 0, life: 5 },
    ];
    f = targetFrenzyEngine.step(f, 1 / 60, makeInputs());
    assert.ok(f.targets[0].vx < 0, 'Zigzag target must reverse direction');

    // Both players shoot the SAME bonus target simultaneously -> scored ONLY ONCE!
    const bonusShot = encodeFrenzyShot(f.targets[1].x, f.targets[1].y);
    f = targetFrenzyEngine.step(f, 1 / 60, makeInputs({ 0: { gridTap: bonusShot }, 1: { gridTap: bonusShot } }));
    const totalBonusScore = f.players[0].score + f.players[1].score;
    assert.equal(totalBonusScore, 50, 'Same target must only be scored once even on simultaneous shots');
    assert.equal(f.players[0].shotsLeft, 11);
    assert.equal(f.players[1].shotsLeft, 11);
    assert.equal(f.targets.some((t) => t.id === 2), false, 'Hit target must be removed immediately');

    // Miss consumes a shot
    f = targetFrenzyEngine.step(f, 1 / 60, makeInputs({ 0: { gridTap: encodeFrenzyShot(5, 5) } }));
    assert.equal(f.players[0].shotsLeft, 10);
    assert.equal(f.players[0].misses, 1);

    for (const count of [2, 3, 4]) {
      const ids = Array.from({ length: count }, (_, i) => i);
      let gs = targetFrenzyEngine.createInitialState({ activePlayers: ids, seed: 900 + count });
      let ticks = 0;
      while (!gs.finished && ticks < 60 * 60) {
        const inp = {};
        for (const id of ids) inp[id] = targetFrenzyEngine.computeBotInput(gs, id);
        gs = targetFrenzyEngine.step(gs, 1 / 60, makeInputs(inp));
        ticks++;
      }
      assert.equal(gs.finished, true, `Target Frenzy ${count}P must finish`);
      const res = targetFrenzyEngine.getResult(gs);
      assert.ok(res && res.winnerIds.length >= 1);
      console.log(`PASS Target Frenzy ${count}P -> ${res.summary} | winners=${res.winnerIds.join(',')}`);
    }
  }

  // ---------------------------------------------------------------------------
  // 4. ONLINE WEBSOCKET SYNC FOR ALL 3 NEW GAMES
  // ---------------------------------------------------------------------------
  {
    const WebSocket = require(path.join(root, 'server', 'node_modules', 'ws'));
    const port = 18841;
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
      host.send(JSON.stringify({ type: 'create_room', name: 'H', requestId: 'next3-1' }));
      const hj = await hjP;
      host.send(JSON.stringify({ type: 'room_ack', roomCode: hj.roomCode }));
      const gjP = waitMsg(guest, (m) => m.type === 'room_joined', 'guest join');
      guest.send(JSON.stringify({ type: 'join_room', roomCode: hj.roomCode, name: 'G' }));
      await gjP;
      guest.send(JSON.stringify({ type: 'room_ack', roomCode: hj.roomCode }));

      for (const gid of ['tower_trouble', 'spin_clash', 'target_frenzy']) {
        const gsP = waitMsg(guest, (m) => m.type === 'game_start' && m.gameId === gid, `${gid} start`);
        host.send(JSON.stringify({ type: 'start_game', gameId: gid, activePlayers: [0, 1], seed: 321 }));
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
      console.log(`PASS Online WebSocket sync verified for tower_trouble, spin_clash & target_frenzy (room ${hj.roomCode})`);
    } finally {
      proc.kill();
    }
  }

  console.log('\nAll 3 new games verification tests passed!');
} finally {
  fs.rmSync(outDir, { recursive: true, force: true });
}
