import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const root = process.cwd();
const outDir = path.join(root, '.tmp-req');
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
      'src/games/miniRacing.ts',
      'src/games/classicBoard.ts',
      'src/components/multitouch.ts',
    ],
    { stdio: 'inherit' }
  );

  const { tankBattleEngine } = require(path.join(outDir, 'games', 'tankBattle.js'));
  const { miniRacingEngine } = require(path.join(outDir, 'games', 'miniRacing.js'));
  const { classicBoardEngine } = require(path.join(outDir, 'games', 'classicBoard.js'));
  const {
    JoystickTouchTracker,
    ActionButtonTouchTracker,
  } = require(path.join(outDir, 'components', 'multitouch.js'));
  const { EMPTY_INPUT } = require(path.join(outDir, 'types.js'));

  const none = () => ({ 0: EMPTY_INPUT(), 1: EMPTY_INPUT(), 2: EMPTY_INPUT(), 3: EMPTY_INPUT() });

  // 1. Tank spawn protection (~2.0s), 10 hits = 100 HP = 1 KO, respawn reset
  {
    let s = tankBattleEngine.createInitialState({ activePlayers: [0, 1] });
    const spawn0 = { x: s.tanks[0].x, y: s.tanks[0].y, angle: s.tanks[0].angle };
    const spawn1 = { x: s.tanks[1].x, y: s.tanks[1].y, angle: s.tanks[1].angle };
    assert.equal(s.tanks[0].invuln, 2.0, 'Spawn invuln should be 2.0s');
    assert.equal(s.tanks[1].invuln, 2.0, 'Spawn invuln should be 2.0s');
    assert.equal(s.tanks[1].maxHp, 100);

    // Move tank 1 away from spawn to test respawn position reset later
    s.tanks[1].x = 260;
    s.tanks[1].y = 120;
    s.tanks[1].angle = 1.2;

    // Bullet hits tank 1 while protected -> MUST NOT take damage or award KO
    s.bullets.push({
      id: 900, ownerId: 0,
      x: s.tanks[1].x, y: s.tanks[1].y,
      vx: 0, vy: 0, bounces: 0, life: 1, hit: false,
    });
    s = tankBattleEngine.step(s, 1 / 60, none());
    assert.equal(s.tanks[1].hp, 100, 'Protected tank must take 0 damage');
    assert.equal(s.tanks[0].kills, 0, 'Protected hit must not award KO');

    // Expire spawn protection (2.05s)
    for (let i = 0; i < 125; i++) s = tankBattleEngine.step(s, 1 / 60, none());
    assert.equal(s.tanks[1].invuln, 0, 'Protection must expire cleanly to 0');

    // Apply 9 normal hits -> HP should drop 10 each time (100 -> 10), still alive, 0 KOs
    for (let hit = 1; hit <= 9; hit++) {
      s.bullets.push({
        id: 1000 + hit, ownerId: 0,
        x: s.tanks[1].x, y: s.tanks[1].y,
        vx: 0, vy: 0, bounces: 0, life: 1, hit: false,
      });
      s = tankBattleEngine.step(s, 1 / 60, none());
      assert.equal(s.tanks[1].hp, 100 - hit * 10, `Hit ${hit} should reduce HP by 10`);
      assert.equal(s.tanks[1].alive, true, 'Tank must survive hits 1..9');
      assert.equal(s.tanks[0].kills, 0, 'No KO before full health bar depleted');
      // Let 0.06s hitGuard clear before next bullet
      for (let k = 0; k < 6; k++) s = tankBattleEngine.step(s, 1 / 60, none());
    }

    // Also verify a pre-marked hit bullet cannot deal duplicate damage
    s.bullets.push({
      id: 1999, ownerId: 0,
      x: s.tanks[1].x, y: s.tanks[1].y,
      vx: 0, vy: 0, bounces: 0, life: 1, hit: true,
    });
    s = tankBattleEngine.step(s, 1 / 60, none());
    assert.equal(s.tanks[1].hp, 10, 'Duplicate hit bullet must be ignored');

    // 10th hit depletes bar -> tank dies, attacker gets +1 KO
    s.bullets.push({
      id: 2000, ownerId: 0,
      x: s.tanks[1].x, y: s.tanks[1].y,
      vx: 0, vy: 0, bounces: 0, life: 1, hit: false,
    });
    s = tankBattleEngine.step(s, 1 / 60, none());
    assert.equal(s.tanks[1].hp, 0);
    assert.equal(s.tanks[1].alive, false);
    assert.equal(s.tanks[0].kills, 1, '10th hit must award 1 KO');

    // Wait for respawn (1.25s) -> exact spawn coords, angle, full HP, 2.0s shield, kills preserved
    for (let i = 0; i < 80; i++) s = tankBattleEngine.step(s, 1 / 60, none());
    assert.equal(s.tanks[1].alive, true);
    assert.equal(s.tanks[1].x, spawn1.x, 'Respawn X must match original start');
    assert.equal(s.tanks[1].y, spawn1.y, 'Respawn Y must match original start');
    assert.equal(s.tanks[1].angle, spawn1.angle, 'Respawn angle must match original start');
    assert.equal(s.tanks[1].hp, 100, 'Respawn HP must reset to 100');
    assert.ok(s.tanks[1].invuln > 1.7, 'Respawn must restore ~2.0s spawn shield');
    assert.equal(s.tanks[0].kills, 1, 'Respawn must NOT reset scores');
    assert.equal(s.tanks[0].x, spawn0.x, 'Other tank unaffected');
    console.log('PASS Tank Battle: 2s spawn shield, 10 hits/KO, duplicate-hit guard & respawn reset');
  }

  // 2. Mini Racing smooth forgiving steering & accel/decel
  {
    let s = miniRacingEngine.createInitialState({ activePlayers: [0, 1] });
    const startAngle = s.cars[0].angle;
    // Small joystick nudge right-up -> smooth gentle turn, not sudden snap
    const inp = none();
    inp[0] = { ...EMPTY_INPUT(), stickActive: true, steerX: 0.4, steerY: -0.25 };
    s = miniRacingEngine.step(s, 1 / 60, inp);
    const deltaAngle = Math.abs(s.cars[0].angle - startAngle);
    assert.ok(deltaAngle > 0.001 && deltaAngle < 0.05, `Expected gentle turn, got ${deltaAngle}`);
    const spd1 = Math.hypot(s.cars[0].vx, s.cars[0].vy);
    assert.ok(spd1 > 0 && spd1 < 15, `Expected gradual initial accel, got ${spd1}`);
    console.log(`PASS Mini Racing: gentle turn (${deltaAngle.toFixed(4)} rad/tick) & smooth accel (${spd1.toFixed(2)} px/s first tick)`);
  }

  // 3. Tic-Tac-Toe 2P bottom row (cells 6, 7, 8) fully playable & wins cleanly
  {
    let s = classicBoardEngine.createInitialState({ activePlayers: [0, 1], variant: 'tictactoe' });
    const moves = [
      { pid: 0, cell: 6 }, // X bottom-left
      { pid: 1, cell: 0 }, // O top-left
      { pid: 0, cell: 7 }, // X bottom-mid
      { pid: 1, cell: 1 }, // O top-mid
      { pid: 0, cell: 8 }, // X bottom-right -> WIN!
    ];
    for (const m of moves) {
      const inp = none();
      inp[m.pid] = { ...EMPTY_INPUT(), gridTap: m.cell };
      s = classicBoardEngine.step(s, 1 / 60, inp);
    }
    assert.equal(s.finished, true);
    assert.equal(s.winnerId, 0);
    assert.deepEqual(s.winningLine, [6, 7, 8], 'Bottom row win line must match [6,7,8]');
    console.log('PASS Tic-Tac-Toe: bottom row cells 6, 7, 8 register and win [6,7,8]');
  }

  // 4. Multitouch trackers: joystick + FIRE work independently and simultaneously
  {
    const stick = new JoystickTouchTracker(0.14);
    const fire = new ActionButtonTouchTracker();

    // Finger 1 starts dragging floating joystick
    const sStart = stick.start(1, 60, 50, 160, 650, 200, 108, 41);
    assert.ok(sStart && sStart.visible && sStart.active);
    assert.equal(fire.isPressed, false);

    // Finger 2 presses FIRE while finger 1 holds joystick
    const fPress = fire.press(2);
    assert.equal(fPress.pressed, true);
    assert.equal(fPress.changed, true);

    // Extra finger (id=3) touching joystick area must NOT hijack finger 1
    assert.equal(stick.start(3, 10, 10, 110, 610, 200, 108, 41), null);

    // Finger 1 drags right while finger 2 keeps holding FIRE
    const sMove = stick.move(1, 195, 650, 29.52, false);
    assert.ok(sMove && sMove.steerX > 0.9 && sMove.active);
    assert.equal(fire.isPressed, true, 'Dragging joystick must NOT cancel FIRE');

    // Releasing joystick (finger 1) must stop movement WITHOUT cancelling FIRE
    const sEnd = stick.end(1);
    assert.ok(sEnd && !sEnd.visible && !sEnd.active && sEnd.steerX === 0 && sEnd.steerY === 0);
    assert.equal(fire.isPressed, true, 'Releasing joystick must NOT interrupt firing');

    // Start joystick again (finger 4), then release FIRE (finger 2) -> movement continues!
    stick.start(4, 80, 50, 180, 650, 200, 108, 41);
    const sMove2 = stick.move(4, 180, 620, 29.52, false);
    assert.ok(sMove2 && sMove2.steerY < -0.9 && sMove2.active);
    const fRelease = fire.release(2);
    assert.equal(fRelease.pressed, false);
    assert.equal(fRelease.changed, true);
    assert.equal(stick.getActiveId(), 4, 'Releasing FIRE must NOT interrupt joystick movement');

    // Also verify starting FIRE first then dragging joystick keeps FIRE active
    const fFirst = fire.press(10);
    assert.equal(fFirst.pressed, true);
    const sMove3 = stick.move(4, 205, 650, 29.52, false);
    assert.ok(sMove3 && sMove3.steerX > 0.8);
    assert.equal(fire.isPressed, true, 'Joystick drag must NOT cancel pre-held FIRE');

    // Verify rotated 180deg top pad keeps steering in screen space while flipping visual knob
    const topStick = new JoystickTouchTracker(0.14);
    topStick.start(20, 50, 50, 100, 100, 200, 108, 41);
    const topMove = topStick.move(20, 130, 100, 30, true);
    assert.ok(topMove && topMove.steerX > 0.9 && topMove.knobX < -0.9);
    console.log('PASS Multitouch trackers: independent joystick + FIRE, release isolation & rotated flip');
  }

  // 5. Tank Battle simultaneous movement + continuous firing respecting cooldown
  {
    let s = tankBattleEngine.createInitialState({ activePlayers: [0, 1] });
    const startX = s.tanks[0].x;
    const startY = s.tanks[0].y;
    const spawnedBulletIds = new Set();

    // Hold joystick diagonal + hold FIRE continuously for 1.5s
    const bothInp = () => {
      const inp = none();
      inp[0] = {
        ...EMPTY_INPUT(),
        stickActive: true,
        steerX: 0.9,
        steerY: 0.4,
        action: true,
      };
      return inp;
    };

    for (let i = 0; i < 90; i++) {
      s = tankBattleEngine.step(s, 1 / 60, bothInp());
      for (const b of s.bullets) {
        if (b.ownerId === 0) spawnedBulletIds.add(b.id);
      }
    }

    const movedDist = Math.hypot(s.tanks[0].x - startX, s.tanks[0].y - startY);
    assert.ok(movedDist > 60, `Expected tank to move while firing, moved ${movedDist.toFixed(1)}px`);
    assert.ok(spawnedBulletIds.size >= 3, `Expected continuous shots respecting 0.36s cooldown, got ${spawnedBulletIds.size}`);

    // Now release joystick while STILL holding FIRE -> tank stops moving, keeps firing!
    const stopX = s.tanks[0].x;
    const stopY = s.tanks[0].y;
    const beforeFireOnly = spawnedBulletIds.size;
    for (let i = 0; i < 45; i++) {
      const inp = none();
      inp[0] = { ...EMPTY_INPUT(), stickActive: false, action: true };
      s = tankBattleEngine.step(s, 1 / 60, inp);
      for (const b of s.bullets) {
        if (b.ownerId === 0) spawnedBulletIds.add(b.id);
      }
    }
    assert.equal(s.tanks[0].x, stopX, 'Tank X must stop when joystick released');
    assert.equal(s.tanks[0].y, stopY, 'Tank Y must stop when joystick released');
    assert.ok(spawnedBulletIds.size > beforeFireOnly, 'Tank must keep firing after joystick released');

    // Now release FIRE while dragging joystick -> tank moves, NO new shots!
    const moveAgainStartX = s.tanks[0].x;
    const moveAgainStartY = s.tanks[0].y;
    const beforeMoveOnly = spawnedBulletIds.size;
    for (let i = 0; i < 45; i++) {
      const inp = none();
      inp[0] = { ...EMPTY_INPUT(), stickActive: true, steerX: -0.9, steerY: -0.3, action: false };
      s = tankBattleEngine.step(s, 1 / 60, inp);
      for (const b of s.bullets) {
        if (b.ownerId === 0) spawnedBulletIds.add(b.id);
      }
    }
    const movedAgain = Math.hypot(s.tanks[0].x - moveAgainStartX, s.tanks[0].y - moveAgainStartY);
    assert.ok(movedAgain > 20, `Expected tank to keep moving after FIRE released, moved ${movedAgain.toFixed(1)}px`);
    assert.equal(spawnedBulletIds.size, beforeMoveOnly, 'Tank must stop firing when FIRE released');

    console.log(
      `PASS Tank Battle simultaneous input: moved ${movedDist.toFixed(1)}px while firing ${beforeFireOnly} bullets, independent stop/fire verified`
    );
  }

  console.log('\nAll targeted requirement tests passed!');
} finally {
  fs.rmSync(outDir, { recursive: true, force: true });
}
