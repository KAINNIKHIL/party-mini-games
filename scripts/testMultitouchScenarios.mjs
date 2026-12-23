import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const root = process.cwd();
const outDir = path.join(root, '.tmp-mt');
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
      'src/games/sumoPush.ts',
      'src/games/tronCycles.ts',
      'src/games/airHockey.ts',
      'src/games/bombTag.ts',
      'src/components/multitouch.ts',
    ],
    { stdio: 'inherit' }
  );

  const { MultiTouchInputRouter } = require(path.join(outDir, 'components', 'multitouch.js'));
  const { tankBattleEngine } = require(path.join(outDir, 'games', 'tankBattle.js'));
  const { miniRacingEngine } = require(path.join(outDir, 'games', 'miniRacing.js'));
  const { sumoPushEngine } = require(path.join(outDir, 'games', 'sumoPush.js'));
  const { tronCyclesEngine } = require(path.join(outDir, 'games', 'tronCycles.js'));
  const { airHockeyEngine } = require(path.join(outDir, 'games', 'airHockey.js'));
  const { bombTagEngine } = require(path.join(outDir, 'games', 'bombTag.js'));
  const { EMPTY_INPUT } = require(path.join(outDir, 'types.js'));

  const W = 400;
  const H = 700;
  const BTN_R = 38;
  const BTN_CX = W - (BTN_R + 16);
  const BTN_CY = H - (BTN_R + 16);

  const makeRouter1P = () => {
    const r = new MultiTouchInputRouter(44, 0.12, 14);
    r.configure(
      [{ playerId: 0, x: 0, y: 0, width: W, height: H }],
      [{ playerId: 0, cx: BTN_CX, cy: BTN_CY, radius: BTN_R }]
    );
    return r;
  };

  const toGameInput = (st) => ({
    ...EMPTY_INPUT(),
    steerX: st.joystick.steerX,
    steerY: st.joystick.steerY,
    stickActive: st.joystick.active,
    action: st.actionPressed,
  });

  const makeAllInputs = (p0) => ({
    0: p0,
    1: EMPTY_INPUT(),
    2: EMPTY_INPUT(),
    3: EMPTY_INPUT(),
  });

  // Scenario 1: Move tank while continuously firing
  {
    const r = makeRouter1P();
    let s = tankBattleEngine.createInitialState({ activePlayers: [0, 1] });
    const startX = s.tanks[0].x;
    const startY = s.tanks[0].y;
    const shotIds = new Set();

    r.handleStart({ id: 'move', x: 100, y: 450 });
    r.handleMove([{ id: 'move', x: 145, y: 465 }]);
    r.handleStart({ id: 'fire', x: BTN_CX, y: BTN_CY });

    for (let i = 0; i < 90; i++) {
      s = tankBattleEngine.step(s, 1 / 60, makeAllInputs(toGameInput(r.getStates()[0])));
      for (const b of s.bullets) if (b.ownerId === 0) shotIds.add(b.id);
    }

    const moved = Math.hypot(s.tanks[0].x - startX, s.tanks[0].y - startY);
    assert.ok(moved > 50, `Expected tank movement while firing, got ${moved}`);
    assert.ok(shotIds.size >= 3, `Expected continuous shots, got ${shotIds.size}`);
    console.log(`PASS #1 Move tank while continuously firing (${moved.toFixed(1)}px, ${shotIds.size} shots)`);
  }

  // Scenario 2: Move tank without firing
  {
    const r = makeRouter1P();
    let s = tankBattleEngine.createInitialState({ activePlayers: [0, 1] });
    const startX = s.tanks[0].x;
    const startY = s.tanks[0].y;
    r.handleStart({ id: 'move', x: 60, y: 200 });
    r.handleMove([{ id: 'move', x: 110, y: 220 }]);
    for (let i = 0; i < 60; i++) {
      s = tankBattleEngine.step(s, 1 / 60, makeAllInputs(toGameInput(r.getStates()[0])));
    }
    const moved = Math.hypot(s.tanks[0].x - startX, s.tanks[0].y - startY);
    assert.ok(moved > 40);
    assert.equal(s.bullets.filter((b) => b.ownerId === 0).length, 0);
    console.log(`PASS #2 Move tank without firing (${moved.toFixed(1)}px, 0 shots)`);
  }

  // Scenario 3: Fire without moving
  {
    const r = makeRouter1P();
    let s = tankBattleEngine.createInitialState({ activePlayers: [0, 1] });
    const startX = s.tanks[0].x;
    const startY = s.tanks[0].y;
    const shotIds = new Set();
    r.handleStart({ id: 'fire', x: BTN_CX, y: BTN_CY });
    for (let i = 0; i < 90; i++) {
      s = tankBattleEngine.step(s, 1 / 60, makeAllInputs(toGameInput(r.getStates()[0])));
      for (const b of s.bullets) if (b.ownerId === 0) shotIds.add(b.id);
    }
    assert.equal(s.tanks[0].x, startX);
    assert.equal(s.tanks[0].y, startY);
    assert.ok(shotIds.size >= 3);
    assert.equal(r.getStates()[0].joystick.visible, false, 'Touching FIRE must NOT spawn joystick');
    console.log(`PASS #3 Fire without moving (0px moved, ${shotIds.size} shots, no joystick)`);
  }

  // Scenario 4: Steer race car while boosting
  {
    const r = makeRouter1P();
    let s = miniRacingEngine.createInitialState({ activePlayers: [0, 1] });
    const startAngle = s.cars[0].angle;
    r.handleStart({ id: 'steer', x: 110, y: 500 });
    r.handleMove([{ id: 'steer', x: 140, y: 450 }]); // steer up-right
    r.handleStart({ id: 'boost', x: BTN_CX, y: BTN_CY });
    for (let i = 0; i < 45; i++) {
      s = miniRacingEngine.step(s, 1 / 60, makeAllInputs(toGameInput(r.getStates()[0])));
    }
    assert.notEqual(s.cars[0].angle, startAngle, 'Car must steer while boosting');
    assert.equal(s.cars[0].boosting, true);
    assert.ok(s.cars[0].turbo < 100, 'Turbo must drain while boosting');
    console.log(`PASS #4 Steer race car while boosting (angle=${s.cars[0].angle.toFixed(2)}, turbo=${s.cars[0].turbo.toFixed(1)})`);
  }

  // Scenario 5: Steer without boosting
  {
    const r = makeRouter1P();
    let s = miniRacingEngine.createInitialState({ activePlayers: [0, 1] });
    const startAngle = s.cars[0].angle;
    r.handleStart({ id: 'steer', x: 120, y: 350 });
    r.handleMove([{ id: 'steer', x: 150, y: 300 }]);
    for (let i = 0; i < 45; i++) {
      s = miniRacingEngine.step(s, 1 / 60, makeAllInputs(toGameInput(r.getStates()[0])));
    }
    assert.notEqual(s.cars[0].angle, startAngle);
    assert.equal(s.cars[0].boosting, false);
    assert.equal(s.cars[0].turbo, 100);
    console.log(`PASS #5 Steer race car without boosting (angle=${s.cars[0].angle.toFixed(2)}, turbo=100)`);
  }

  // Scenario 6: Boost without steering + releasing boost does not stop car
  {
    const r = makeRouter1P();
    let s = miniRacingEngine.createInitialState({ activePlayers: [0, 1] });
    r.handleStart({ id: 'boost', x: BTN_CX, y: BTN_CY });
    for (let i = 0; i < 25; i++) {
      s = miniRacingEngine.step(s, 1 / 60, makeAllInputs(toGameInput(r.getStates()[0])));
    }
    const boostSpeed = Math.hypot(s.cars[0].vx, s.cars[0].vy);
    assert.equal(s.cars[0].boosting, true);
    assert.ok(boostSpeed > 80);

    // Release boost -> car keeps cruising forward smoothly along straightaway
    r.handleEnd(['boost']);
    for (let i = 0; i < 25; i++) {
      s = miniRacingEngine.step(s, 1 / 60, makeAllInputs(toGameInput(r.getStates()[0])));
    }
    const cruiseSpeed = Math.hypot(s.cars[0].vx, s.cars[0].vy);
    assert.equal(s.cars[0].boosting, false);
    assert.ok(cruiseSpeed > 100, `Car must keep driving after releasing boost, got ${cruiseSpeed}`);
    console.log(`PASS #6 Boost without steering & release keeps cruising (${boostSpeed.toFixed(1)} -> ${cruiseSpeed.toFixed(1)} px/s)`);
  }

  // Scenario 7: Start dynamic floating joystick from different screen positions (1P, 2P, 4P)
  {
    const r = makeRouter1P();
    for (const pt of [
      { x: 25, y: 25 },
      { x: 200, y: 350 },
      { x: 350, y: 120 },
      { x: 80, y: 660 },
    ]) {
      const u = r.handleStart({ id: `t-${pt.x}`, x: pt.x, y: pt.y });
      assert.equal(u.states[0].joystick.visible, true);
      assert.equal(u.states[0].joystick.baseX, pt.x);
      assert.equal(u.states[0].joystick.baseY, pt.y);
      r.handleEnd([`t-${pt.x}`]);
      assert.equal(r.getStates()[0].joystick.visible, false);
    }

    // 2P split screen: bottom half -> P0, top half -> P1 simultaneously
    const r2 = new MultiTouchInputRouter(44, 0.12, 14);
    r2.configure(
      [
        { playerId: 0, x: 0, y: H / 2, width: W, height: H / 2 },
        { playerId: 1, x: 0, y: 0, width: W, height: H / 2 },
      ],
      [
        { playerId: 0, cx: W - 54, cy: H - 54, radius: 38 },
        { playerId: 1, cx: 54, cy: 54, radius: 38 },
      ]
    );
    r2.handleStart({ id: 'p0-move', x: 80, y: 550 });
    r2.handleStart({ id: 'p1-move', x: 300, y: 140 });
    r2.handleStart({ id: 'p0-act', x: W - 54, y: H - 54 });
    r2.handleStart({ id: 'p1-act', x: 54, y: 54 });
    assert.equal(r2.getStates()[0].joystick.active, true);
    assert.equal(r2.getStates()[0].actionPressed, true);
    assert.equal(r2.getStates()[1].joystick.active, true);
    assert.equal(r2.getStates()[1].actionPressed, true);
    console.log('PASS #7 Dynamic floating joystick starts anywhere (1P all corners + 2P simultaneous split)');
  }

  // Scenario 8: Release one finger while keeping other control active (incl. Android ACTION_POINTER_UP sync)
  {
    const r = makeRouter1P();
    // Order A: FIRE first, then MOVE, then release FIRE -> MOVE continues
    r.handleStart({ id: 10, x: BTN_CX, y: BTN_CY });
    r.handleStart({ id: 11, x: 100, y: 400 });
    r.handleMove([{ id: 11, x: 144, y: 400 }]);
    assert.equal(r.getStates()[0].actionPressed, true);
    assert.ok(r.getStates()[0].joystick.steerX > 0.9);
    // Simulate Android ACTION_POINTER_UP where only touch 11 remains in touches
    r.syncLiveTouches(new Set([11]));
    assert.equal(r.getStates()[0].actionPressed, false, 'FIRE must release');
    assert.ok(r.getStates()[0].joystick.steerX > 0.9, 'MOVE must stay active!');

    // Order B: Hold FIRE again, release MOVE -> FIRE stays active!
    r.handleStart({ id: 12, x: BTN_CX, y: BTN_CY });
    assert.equal(r.getStates()[0].actionPressed, true);
    r.syncLiveTouches(new Set([12]));
    assert.equal(r.getStates()[0].joystick.active, false, 'MOVE must stop');
    assert.equal(r.getStates()[0].joystick.visible, false, 'Joystick must hide');
    assert.equal(r.getStates()[0].actionPressed, true, 'FIRE must stay active!');

    // Also verify other real-time games accept simultaneous joystick + action cleanly
    const sumo = sumoPushEngine.step(
      sumoPushEngine.createInitialState({ activePlayers: [0, 1] }),
      1 / 60,
      makeAllInputs({ ...EMPTY_INPUT(), stickActive: true, steerX: 1, steerY: 0, action: true })
    );
    assert.ok(sumo.players[0].dashTimer > 0 && Math.hypot(sumo.players[0].vx, sumo.players[0].vy) > 50);

    const tron = tronCyclesEngine.step(
      tronCyclesEngine.createInitialState({ activePlayers: [0, 1] }),
      1 / 60,
      makeAllInputs({ ...EMPTY_INPUT(), stickActive: true, steerX: 0, steerY: 1, action: true })
    );
    assert.equal(tron.cycles[0].boosting, true);

    const hockey = airHockeyEngine.step(
      airHockeyEngine.createInitialState({ activePlayers: [0, 1] }),
      1 / 60,
      makeAllInputs({ ...EMPTY_INPUT(), stickActive: true, steerX: 1, steerY: 0, action: false })
    );
    assert.ok(hockey.paddles[0].pos > 200, 'Glow Hockey paddle must move cleanly without Hit button');

    const bomb = bombTagEngine.step(
      bombTagEngine.createInitialState({ activePlayers: [0, 1] }),
      1 / 60,
      makeAllInputs({ ...EMPTY_INPUT(), stickActive: true, steerX: 1, steerY: 0, action: true })
    );
    assert.ok(bomb.players[0].dashTimer > 0 && bomb.players[0].vx > 100);

    console.log('PASS #8 Independent release isolation (both orders + Android syncLiveTouches) & all 6 games');
  }

  // Scenario 9: Pause/Exit reset clears all active inputs cleanly
  {
    const r = makeRouter1P();
    r.handleStart({ id: 'm', x: 90, y: 400 });
    r.handleStart({ id: 'a', x: BTN_CX, y: BTN_CY });
    assert.equal(r.getStates()[0].joystick.active, true);
    assert.equal(r.getStates()[0].actionPressed, true);
    const upd = r.reset();
    assert.deepEqual(upd.joystickChanged, [0]);
    assert.deepEqual(upd.actionChanged, [0]);
    assert.equal(upd.states[0].joystick.visible, false);
    assert.equal(upd.states[0].joystick.active, false);
    assert.equal(upd.states[0].actionPressed, false);
    console.log('PASS #9 Pause/Exit reset cleanly clears all active joystick and action inputs');
  }

  console.log('\nAll 9 mandatory multitouch & gameplay scenarios passed!');
} finally {
  fs.rmSync(outDir, { recursive: true, force: true });
}
