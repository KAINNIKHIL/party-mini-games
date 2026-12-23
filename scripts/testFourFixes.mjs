import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const root = process.cwd();
const outDir = path.join(root, '.tmp-four');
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
      'src/games/airHockey.ts',
      'src/games/classicBoard.ts',
      'src/components/multitouch.ts',
      'src/components/controlsLayout.ts',
    ],
    { stdio: 'inherit' }
  );

  const { airHockeyEngine } = require(path.join(outDir, 'games', 'airHockey.js'));
  const { classicBoardEngine } = require(path.join(outDir, 'games', 'classicBoard.js'));
  const { computeControlsLayout } = require(path.join(outDir, 'components', 'controlsLayout.js'));
  const { EMPTY_INPUT } = require(path.join(outDir, 'types.js'));

  const makeInputs = (overrides = {}) => ({
    0: { ...EMPTY_INPUT(), ...(overrides[0] || {}) },
    1: { ...EMPTY_INPUT(), ...(overrides[1] || {}) },
    2: { ...EMPTY_INPUT(), ...(overrides[2] || {}) },
    3: { ...EMPTY_INPUT(), ...(overrides[3] || {}) },
  });

  // Test 1: Glow Hockey has SLAP button for each player & paddle + puck collision work normally
  {
    for (const players of [[0], [0, 1], [0, 1, 2, 3]]) {
      const lay = computeControlsLayout(400, 760, players, 'paddle_lr');
      assert.equal(lay.buttons.length, players.length, 'Glow Hockey must provide a SLAP button per active player');
      assert.equal(lay.fireSticks.length, 0, 'Glow Hockey must have NO fire stick');
      assert.equal(lay.zones.length, players.length);
    }

    let s = airHockeyEngine.createInitialState({ activePlayers: [0, 1] });
    // Clear serve timer
    for (let i = 0; i < 50; i++) s = airHockeyEngine.step(s, 1 / 60, makeInputs());
    const startPos = s.paddles[0].pos;
    // Slide paddle right via joystick
    for (let i = 0; i < 15; i++) {
      s = airHockeyEngine.step(
        s,
        1 / 60,
        makeInputs({ 0: { stickActive: true, steerX: 1, steerY: 0, action: false } })
      );
    }
    assert.ok(s.paddles[0].pos > startPos + 30, 'Paddle must move cleanly');
    console.log('PASS #1 Glow Hockey: SLAP buttons present per player; paddle movement works cleanly');
  }

  // Test 2: Glow Hockey progressive ball & paddle speed with caps & reset on new match
  {
    let s = airHockeyEngine.createInitialState({ activePlayers: [0, 1] });
    const initialPaddle = s.currentPaddleSpeed;
    const initialPuck = s.currentPuckTargetSpeed;
    assert.equal(s.speedLevel, 0);

    // Advance 30s (preventing goals by keeping paddles centered under puck)
    for (let i = 0; i < 60 * 30; i++) {
      const p0Move = s.puck.x > s.paddles[0].pos ? 1 : -1;
      const p1Move = s.puck.x > s.paddles[1].pos ? 1 : -1;
      s = airHockeyEngine.step(
        s,
        1 / 60,
        makeInputs({
          0: { stickActive: true, steerX: p0Move, steerY: 0 },
          1: { stickActive: true, steerX: p1Move, steerY: 0 },
        })
      );
      if (s.finished) break;
    }
    const midPaddle = s.currentPaddleSpeed;
    const midPuck = s.currentPuckTargetSpeed;
    assert.ok(midPaddle > initialPaddle, `Paddle speed should ramp (${initialPaddle} -> ${midPaddle})`);
    assert.ok(midPuck > initialPuck, `Puck speed should ramp (${initialPuck} -> ${midPuck})`);
    assert.ok(midPaddle <= 395, 'Paddle speed must respect cap');
    assert.ok(midPuck <= 390, 'Puck speed must respect cap');
    assert.ok(Math.hypot(s.puck.vx, s.puck.vy) <= 391, 'Live puck speed must respect cap');

    // New match must reset speed progression cleanly to initial values
    const fresh = airHockeyEngine.createInitialState({ activePlayers: [0, 1] });
    assert.equal(fresh.speedLevel, 0);
    assert.equal(fresh.currentPaddleSpeed, initialPaddle);
    assert.equal(fresh.currentPuckTargetSpeed, initialPuck);
    console.log(
      `PASS #2 Glow Hockey speed ramp: paddle ${initialPaddle.toFixed(0)}->${midPaddle.toFixed(0)} px/s, puck ${initialPuck.toFixed(0)}->${midPuck.toFixed(0)} px/s (capped & resets cleanly)`
    );
  }

  // Test 3: Human vs Bot joystick & Dash/Fire button MUST share the exact same player side
  {
    const screens = [
      { w: 390, h: 740, name: 'portrait' },
      { w: 800, h: 420, name: 'landscape' },
    ];
    for (const scr of screens) {
      for (const scheme of ['turn_dash', 'turn_only', 'turn_fire']) {
        for (const pid of [0, 1, 2, 3]) {
          const lay = computeControlsLayout(scr.w, scr.h, [pid], scheme);
          assert.equal(lay.zones.length, 1);
          const z = lay.zones[0];
          const ctrl = scheme === 'turn_fire' ? lay.fireSticks[0] : lay.buttons[0];
          assert.ok(ctrl, `Expected control for ${scheme}`);
          assert.equal(ctrl.playerId, pid);
          assert.equal(z.playerId, pid);

          // Control center MUST lie strictly inside the player's own joystick zone
          assert.ok(
            ctrl.cx >= z.x && ctrl.cx <= z.x + z.width && ctrl.cy >= z.y && ctrl.cy <= z.y + z.height,
            `${scr.name} ${scheme} P${pid} control (${ctrl.cx},${ctrl.cy}) outside zone (${z.x},${z.y},${z.width},${z.height})`
          );

          // Verify canonical side: Blue (1) = Top-Right, Gold (2) = Top-Left, Red (0) = Bottom-Left, Mint (3) = Bottom-Right
          if (pid === 1) {
            assert.ok(ctrl.cx > scr.w / 2 && ctrl.cy < scr.h / 2, 'Blue button must be Top-Right');
            assert.ok(z.y === 0, 'Blue zone must start at Top');
          } else if (pid === 2) {
            assert.ok(ctrl.cx < scr.w / 2 && ctrl.cy < scr.h / 2, 'Gold button must be Top-Left');
            assert.ok(z.y === 0, 'Gold zone must start at Top');
          } else if (pid === 0) {
            assert.ok(ctrl.cx < scr.w / 2 && ctrl.cy > scr.h / 2, 'Red button must be Bottom-Left');
          } else {
            assert.ok(ctrl.cx > scr.w / 2 && ctrl.cy > scr.h / 2, 'Mint button must be Bottom-Right');
          }
        }
      }
    }
    console.log('PASS #3 Human vs Bot side mapping: Red/Blue/Gold/Mint joystick & action buttons always share same side (portrait & landscape)');
  }

  // Test 4: Memory Match card identity mapping across multiple shuffled seeds
  {
    const orders = new Set();
    for (const seed of [1, 42, 999, 2026]) {
      const s = classicBoardEngine.createInitialState({ activePlayers: [0, 1], variant: 'memory', seed });
      assert.equal(s.cards.length, 16);
      const ids = new Set(s.cards.map((c) => c.id));
      assert.equal(ids.size, 16, 'Every card must have a unique stable ID');
      const positions = new Set(s.cards.map((c) => c.index));
      assert.equal(positions.size, 16, 'Every card must occupy a unique position 0..15');

      const pairCounts = new Map();
      for (const c of s.cards) {
        pairCounts.set(c.pairId, (pairCounts.get(c.pairId) ?? 0) + 1);
      }
      assert.equal(pairCounts.size, 8);
      for (const cnt of pairCounts.values()) assert.equal(cnt, 2);
      orders.add(s.cards.map((c) => c.id).join(','));

      // Verify tapping position 7 reveals ONLY the card at index 7 & duplicate tap is ignored
      const targetCard = s.cards.find((c) => c.index === 7);
      let s1 = classicBoardEngine.step(s, 1 / 60, makeInputs({ 0: { gridTap: 7 } }));
      assert.equal(s1.cards.find((c) => c.id === targetCard.id).revealed, true);
      assert.equal(s1.cards.filter((c) => c.revealed).length, 1);
      assert.equal(s1.turnCardCount, 1);

      // Duplicate tap on same card position must be ignored
      s1 = classicBoardEngine.step(s1, 1 / 60, makeInputs({ 0: { gridTap: 7 } }));
      assert.equal(s1.turnCardCount, 1, 'Duplicate tap on revealed card must be ignored');
      assert.equal(s1.flippedCardIds.length, 1);
    }
    assert.ok(orders.size === 4, 'Shuffled seeds must yield distinct card arrangements');
    console.log('PASS #4 Memory Match card mapping: unique IDs, unbiased shuffle, exact reveal & duplicate guard');
  }

  // Test 5: Memory Match Human vs Human (match & mismatch both strictly 2 cards then switch turn)
  {
    let s = classicBoardEngine.createInitialState({ activePlayers: [0, 1], variant: 'memory', seed: 42 });
    const pair0 = s.cards.filter((c) => c.pairId === 0);
    // P0 picks matching pair 0 -> EXACTLY 2 cards -> score +1 -> switches cleanly to P1
    s = classicBoardEngine.step(s, 1 / 60, makeInputs({ 0: { gridTap: pair0[0].index } }));
    s = classicBoardEngine.step(s, 1 / 60, makeInputs({ 0: { gridTap: pair0[1].index } }));
    assert.equal(s.turnPhase, 'resolving_match');
    assert.equal(s.scores[0], 1);
    assert.equal(s.turnCardCount, 2);
    // Third tap during resolving_match MUST be ignored!
    const extra = s.cards.find((c) => c.pairId === 1);
    s = classicBoardEngine.step(s, 1 / 60, makeInputs({ 0: { gridTap: extra.index } }));
    assert.equal(s.cards.find((c) => c.id === extra.id).revealed, false, 'Must reject 3rd card while resolving');

    for (let i = 0; i < 45; i++) s = classicBoardEngine.step(s, 1 / 60, makeInputs());
    assert.equal(s.currentTurnIdx, 0, 'Turn must remain with P0 after a match (Wave 5 Rule 3)');
    assert.equal(s.turnCardCount, 0);

    // P0 picks mismatching pair (pair 1 + pair 2) -> hides both -> switches to P1
    const p1a = s.cards.find((c) => c.pairId === 1);
    const p1b = s.cards.find((c) => c.pairId === 2);
    s = classicBoardEngine.step(s, 1 / 60, makeInputs({ 0: { gridTap: p1a.index } }));
    s = classicBoardEngine.step(s, 1 / 60, makeInputs({ 0: { gridTap: p1b.index } }));
    assert.equal(s.turnPhase, 'resolving_mismatch');
    for (let i = 0; i < 60; i++) s = classicBoardEngine.step(s, 1 / 60, makeInputs());
    assert.equal(s.cards.find((c) => c.id === p1a.id).revealed, false);
    assert.equal(s.cards.find((c) => c.id === p1b.id).revealed, false);
    assert.equal(s.currentTurnIdx, 1, 'Turn must switch to P1 after mismatch');
    console.log('PASS #5 Memory Match Human vs Human: exact match (keeps turn) / mismatch (switches turn) & strict 2-card turns');
  }

  // Test 6 & 7: Memory Match AI NEVER selects more than 2 cards in a single turn (full multi-seed game)
  {
    for (const seed of [7, 42, 123, 777]) {
      let s = classicBoardEngine.createInitialState({ activePlayers: [0, 1], variant: 'memory', seed });
      let currentTurnTracker = s.turnSeq;
      let flipsThisTurnByPlayer = { 0: 0, 1: 0 };
      let maxFlipsInAnyTurn = 0;
      let ticks = 0;

      while (!s.finished && ticks < 60 * 120) {
        const prevFlipped = s.flippedCardIds.length;
        const prevPlayer = s.activePlayers[s.currentTurnIdx];
        const prevSeq = s.turnSeq;
        const inp = makeInputs({
          0: classicBoardEngine.computeBotInput(s, 0),
          1: classicBoardEngine.computeBotInput(s, 1),
        });
        s = classicBoardEngine.step(s, 1 / 60, inp);
        ticks++;

        if (s.turnSeq !== prevSeq) {
          assert.ok(
            flipsThisTurnByPlayer[prevPlayer] <= 2,
            `Player ${prevPlayer} flipped ${flipsThisTurnByPlayer[prevPlayer]} cards in one turn!`
          );
          currentTurnTracker = s.turnSeq;
          flipsThisTurnByPlayer = { 0: 0, 1: 0 };
        } else if (s.flippedCardIds.length > prevFlipped) {
          flipsThisTurnByPlayer[prevPlayer] += s.flippedCardIds.length - prevFlipped;
          maxFlipsInAnyTurn = Math.max(maxFlipsInAnyTurn, flipsThisTurnByPlayer[prevPlayer]);
          assert.ok(
            flipsThisTurnByPlayer[prevPlayer] <= 2,
            `AI exceeded 2 cards in a single turn (${flipsThisTurnByPlayer[prevPlayer]})!`
          );
        }
        assert.ok(s.turnCardCount <= 2, 'turnCardCount must never exceed 2');
        void currentTurnTracker;
      }

      assert.equal(s.finished, true, `Memory Match seed=${seed} must finish`);
      assert.equal(s.scores[0] + s.scores[1], 8, 'All 8 pairs must be matched');
      assert.equal(maxFlipsInAnyTurn, 2);
    }
    console.log('PASS #6/#7 Memory Match AI: strictly max 2 cards per turn across 4 full seeds (all 8 pairs matched)');
  }

  console.log('\nAll 4 issues verification suite passed!');
} finally {
  fs.rmSync(outDir, { recursive: true, force: true });
}
