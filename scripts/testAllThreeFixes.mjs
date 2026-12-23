import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const root = process.cwd();
const outDir = path.join(root, '.tmp-fix3');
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
      'src/games/tankBattle.ts',
      'src/games/sumoPush.ts',
      'src/games/tronCycles.ts',
      'src/games/bombTag.ts',
      'src/components/multitouch.ts',
    ],
    { stdio: 'inherit' }
  );

  const { MultiTouchInputRouter } = require(path.join(outDir, 'components', 'multitouch.js'));
  const { tankBattleEngine } = require(path.join(outDir, 'games', 'tankBattle.js'));
  const { sumoPushEngine } = require(path.join(outDir, 'games', 'sumoPush.js'));
  const { tronCyclesEngine } = require(path.join(outDir, 'games', 'tronCycles.js'));
  const { bombTagEngine } = require(path.join(outDir, 'games', 'bombTag.js'));
  const { EMPTY_INPUT } = require(path.join(outDir, 'types.js'));

  const W = 400;
  const H = 800;
  const halfW = W / 2;
  const halfH = H / 2;

  const makeInputs = (overrides = {}) => ({
    0: { ...EMPTY_INPUT(), ...(overrides[0] || {}) },
    1: { ...EMPTY_INPUT(), ...(overrides[1] || {}) },
    2: { ...EMPTY_INPUT(), ...(overrides[2] || {}) },
    3: { ...EMPTY_INPUT(), ...(overrides[3] || {}) },
  });

  // 1. Verify canonical All-Human player-to-control mapping for 2P, 3P, and 4P
  {
    // 4P canonical mapping matches exact tank spawn corners
    const s4 = tankBattleEngine.createInitialState({ activePlayers: [0, 1, 2, 3] });
    // P0 Red = Bottom-Left, P1 Blue = Top-Right, P2 Gold = Top-Left, P3 Mint = Bottom-Right
    assert.ok(s4.tanks.find((t) => t.id === 0).x < 200 && s4.tanks.find((t) => t.id === 0).y > 200, 'P0 Red must spawn bottom-left');
    assert.ok(s4.tanks.find((t) => t.id === 1).x > 200 && s4.tanks.find((t) => t.id === 1).y < 200, 'P1 Blue must spawn top-right');
    assert.ok(s4.tanks.find((t) => t.id === 2).x < 200 && s4.tanks.find((t) => t.id === 2).y < 200, 'P2 Gold must spawn top-left');
    assert.ok(s4.tanks.find((t) => t.id === 3).x > 200 && s4.tanks.find((t) => t.id === 3).y > 200, 'P3 Mint must spawn bottom-right');

    // Verify Bomb Tag, Tron, and Sumo Push use the same canonical player ID corners
    const b4 = bombTagEngine.createInitialState({ activePlayers: [0, 1, 2, 3] });
    assert.ok(b4.players.find((p) => p.id === 0).y > 200 && b4.players.find((p) => p.id === 0).x < 200);
    assert.ok(b4.players.find((p) => p.id === 1).y < 200 && b4.players.find((p) => p.id === 1).x > 200);

    const t4 = tronCyclesEngine.createInitialState({ activePlayers: [0, 1, 2, 3] });
    assert.ok(t4.cycles.find((c) => c.id === 0).y > 200 && t4.cycles.find((c) => c.id === 0).x < 200);
    assert.ok(t4.cycles.find((c) => c.id === 2).y < 200 && t4.cycles.find((c) => c.id === 2).x < 200);

    const su3 = sumoPushEngine.createInitialState({ activePlayers: [0, 2] });
    assert.ok(su3.players.find((p) => p.id === 2).y < 200 && su3.players.find((p) => p.id === 2).x < 200, 'Sumo P2 must keep stable top-left corner even when P1 absent');

    // Verify 2P, 3P, 4P router zones route each player's touch strictly to their own tank
    for (const activeIds of [
      [0, 1],
      [0, 1, 2],
      [0, 1, 2, 3],
    ]) {
      const r = new MultiTouchInputRouter(44, 0.12, 14);
      const zones =
        activeIds.length === 2
          ? [
              { playerId: 0, x: 0, y: halfH, width: W, height: halfH },
              { playerId: 1, x: 0, y: 0, width: W, height: halfH },
            ]
          : [
              { playerId: 0, x: 0, y: halfH, width: activeIds.includes(3) ? halfW : W, height: halfH },
              { playerId: 1, x: halfW, y: 0, width: halfW, height: halfH },
              { playerId: 2, x: 0, y: 0, width: halfW, height: halfH },
              ...(activeIds.includes(3)
                ? [{ playerId: 3, x: halfW, y: halfH, width: halfW, height: halfH }]
                : []),
            ];
      r.configure(zones, [], []);

      // Drive Blue (id=1) ONLY and ensure only Blue moves!
      let state = tankBattleEngine.createInitialState({ activePlayers: activeIds });
      const before = Object.fromEntries(state.tanks.map((t) => [t.id, { x: t.x, y: t.y }]));
      r.handleStart({ id: 'blue-move', x: W - 60, y: 120 });
      r.handleMove([{ id: 'blue-move', x: W - 104, y: 120 }]);
      const st = r.getStates();
      assert.equal(st[1].joystick.active, true, `Blue must own top-right in ${activeIds.length}P`);
      assert.equal(st[0].joystick.active, false);

      const inp = makeInputs({
        1: { stickActive: true, steerX: st[1].joystick.steerX, steerY: st[1].joystick.steerY },
      });
      for (let i = 0; i < 15; i++) state = tankBattleEngine.step(state, 1 / 60, inp);
      assert.ok(Math.hypot(state.tanks.find((t) => t.id === 1).x - before[1].x, state.tanks.find((t) => t.id === 1).y - before[1].y) > 10);
      for (const id of activeIds) {
        if (id === 1) continue;
        const tk = state.tanks.find((t) => t.id === id);
        assert.equal(tk.x, before[id].x, `Player ${id} must NOT move when Blue steers`);
        assert.equal(tk.y, before[id].y, `Player ${id} must NOT move when Blue steers`);
      }

      // If 3P/4P, verify Yellow/Gold (id=2) owns top-left and moves ONLY Gold tank
      if (activeIds.includes(2)) {
        r.reset();
        let sGold = tankBattleEngine.createInitialState({ activePlayers: activeIds });
        const beforeG = Object.fromEntries(sGold.tanks.map((t) => [t.id, { x: t.x, y: t.y }]));
        r.handleStart({ id: 'gold-move', x: 60, y: 120 });
        r.handleMove([{ id: 'gold-move', x: 104, y: 120 }]);
        assert.equal(r.getStates()[2].joystick.active, true, 'Gold must own top-left');
        const gInp = makeInputs({
          2: { stickActive: true, steerX: r.getStates()[2].joystick.steerX, steerY: r.getStates()[2].joystick.steerY },
        });
        for (let i = 0; i < 15; i++) sGold = tankBattleEngine.step(sGold, 1 / 60, gInp);
        assert.ok(Math.hypot(sGold.tanks.find((t) => t.id === 2).x - beforeG[2].x, sGold.tanks.find((t) => t.id === 2).y - beforeG[2].y) > 10);
        assert.equal(sGold.tanks.find((t) => t.id === 0).x, beforeG[0].x);
        assert.equal(sGold.tanks.find((t) => t.id === 1).x, beforeG[1].x);
      }
    }
    console.log('PASS #1 All-Human 2P/3P/4P mapping: exact player-to-tank colors & canonical spawn corners');
  }

  // 2 & 3 & 4. Dual joystick: move in one direction while firing independently in 360° directions
  {
    const r = new MultiTouchInputRouter(44, 0.12, 14);
    const fsCx = W - 68;
    const fsCy = H - 68;
    r.configure(
      [{ playerId: 0, x: 0, y: 0, width: W, height: H }],
      [],
      [{ playerId: 0, cx: fsCx, cy: fsCy, radius: 52, maxTravel: 37 }]
    );

    // Move finger pulls RIGHT, firing finger rotates through 4 angles (UP, LEFT, DOWN, DIAG)
    r.handleStart({ id: 'move', x: 100, y: 500 });
    r.handleMove([{ id: 'move', x: 144, y: 500 }]); // move RIGHT (angle ~ 0)
    r.handleStart({ id: 'aim', x: fsCx, y: fsCy });

    const targetAngles = [-Math.PI / 2, Math.PI, Math.PI / 2, -Math.PI * 0.75];
    for (const ang of targetAngles) {
      r.handleMove([
        { id: 'aim', x: fsCx + Math.cos(ang) * 35, y: fsCy + Math.sin(ang) * 35 },
      ]);
      const p0 = r.getStates()[0];
      assert.ok(p0.joystick.active && p0.joystick.steerX > 0.9, 'Move stick must remain active right');
      assert.ok(p0.fireStick.active, 'Fire stick must remain active');

      let s = tankBattleEngine.createInitialState({ activePlayers: [0, 1] });
      s.tanks[0].x = 260;
      s.tanks[0].y = 260;
      s.tanks[0].angle = 0; // moving right
      s.tanks[0].cooldown = 0;
      s = tankBattleEngine.step(
        s,
        1 / 60,
        makeInputs({
          0: {
            stickActive: true,
            steerX: p0.joystick.steerX,
            steerY: p0.joystick.steerY,
            aimActive: true,
            aimX: p0.fireStick.aimX,
            aimY: p0.fireStick.aimY,
          },
        })
      );

      const bullet = s.bullets.find((b) => b.ownerId === 0);
      assert.ok(bullet, `Expected bullet for angle ${ang}`);
      const bulletAng = Math.atan2(bullet.vy, bullet.vx);
      const err = Math.abs(Math.atan2(Math.sin(bulletAng - ang), Math.cos(bulletAng - ang)));
      assert.ok(err < 0.05, `Bullet angle ${bulletAng} should match firing stick ${ang} (err=${err})`);
      // Hull stayed moving right, NOT snapped to bullet angle!
      assert.ok(Math.abs(s.tanks[0].angle) < 0.05, 'Tank hull angle must stay independent of firing stick');
      assert.ok(s.tanks[0].x > 260, 'Tank must keep moving right');
    }

    // Release firing stick -> movement continues, firing stops!
    r.handleEnd(['aim']);
    assert.equal(r.getStates()[0].fireStick.active, false);
    assert.equal(r.getStates()[0].joystick.active, true);
    console.log('PASS #2/#3/#4 Dual joystick: independent 360° turret & bullets while moving in another direction');
  }

  // 5 & 6. Multiple KOs award exact points once each; no duplicate points; self-KO blocked; simultaneous KOs safe
  {
    let s = tankBattleEngine.createInitialState({ activePlayers: [0, 1, 2, 3] });
    // Clear spawn shields
    for (let i = 0; i < 125; i++) s = tankBattleEngine.step(s, 1 / 60, makeInputs());

    // Position P0, P1, P2 cleanly with 10 HP remaining
    s.tanks[0].hp = 10; s.tanks[0].x = 200; s.tanks[0].y = 300;
    s.tanks[1].hp = 10; s.tanks[1].x = 280; s.tanks[1].y = 120;
    s.tanks[2].hp = 10; s.tanks[2].x = 120; s.tanks[2].y = 120;

    // Blue (1) finishes Red (0) AND two bullets hit Red (0) on exact same tick -> MUST award EXACTLY +1 KO to Blue!
    s.bullets.push(
      { id: 901, ownerId: 1, x: 200, y: 300, vx: 0, vy: 0, bounces: 0, life: 1, hit: false },
      { id: 902, ownerId: 1, x: 200, y: 300, vx: 0, vy: 0, bounces: 0, life: 1, hit: false }
    );
    // Simultaneous: Gold (2) finishes Blue (1) on exact same tick!
    s.bullets.push(
      { id: 903, ownerId: 2, x: 280, y: 120, vx: 0, vy: 0, bounces: 0, life: 1, hit: false }
    );
    // Self-inflicted bounced bullet hits Gold (2) -> NO self-KO point awarded!
    s.bullets.push(
      { id: 904, ownerId: 2, x: 120, y: 120, vx: 0, vy: 0, bounces: 0, life: 1, hit: false }
    );

    s = tankBattleEngine.step(s, 1 / 60, makeInputs());
    assert.equal(s.tanks[1].kills, 1, 'Blue must get EXACTLY 1 KO (not 2 from double hit)');
    assert.equal(s.tanks[2].kills, 1, 'Gold must get 1 KO for finishing Blue, NOT +1 for self-KO');
    assert.equal(s.tanks[0].alive, false);
    assert.equal(s.tanks[1].alive, false);
    assert.equal(s.tanks[2].alive, false);
    assert.equal(s.koSeq, 2, 'koSeq must increment exactly twice (no duplicate/self KO)');

    // Wait for respawn -> scores persist & Blue can score a 2nd KO after respawn!
    for (let i = 0; i < 80; i++) s = tankBattleEngine.step(s, 1 / 60, makeInputs());
    assert.equal(s.tanks[0].alive, true);
    assert.equal(s.tanks[0].koProcessed, false);
    assert.equal(s.tanks[1].kills, 1);
    assert.equal(s.tanks[2].kills, 1);

    // Clear respawn shield, then Blue KOs Red again -> Blue kills MUST become 2!
    for (let i = 0; i < 125; i++) s = tankBattleEngine.step(s, 1 / 60, makeInputs());
    s.tanks[0].hp = 10;
    s.bullets.push({ id: 999, ownerId: 1, x: s.tanks[0].x, y: s.tanks[0].y, vx: 0, vy: 0, bounces: 0, life: 1, hit: false });
    s = tankBattleEngine.step(s, 1 / 60, makeInputs());
    assert.equal(s.tanks[1].kills, 2, 'Blue must reach 2 KOs after respawn');
    assert.equal(s.koSeq, 3);
    console.log('PASS #5/#6 KO scoring: exact +1 per KO, no double-count, self-KO ignored, simultaneous & post-respawn KOs work');
  }

  console.log('\nAll 3 issue verification suites passed!');
} finally {
  fs.rmSync(outDir, { recursive: true, force: true });
}
