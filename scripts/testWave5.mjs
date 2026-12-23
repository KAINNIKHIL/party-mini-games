import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const root = process.cwd();
const outDir = path.join(root, '.tmp-w5');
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
      'src/games/miniRacing.ts',
      'src/games/fallingFloor.ts',
      'src/components/multitouch.ts',
      'src/components/controlsLayout.ts',
    ],
    { stdio: 'inherit' }
  );

  const { airHockeyEngine, getPaddleCoords } = require(path.join(outDir, 'games', 'airHockey.js'));
  const { classicBoardEngine } = require(path.join(outDir, 'games', 'classicBoard.js'));
  const { miniRacingEngine } = require(path.join(outDir, 'games', 'miniRacing.js'));
  const { fallingFloorEngine } = require(path.join(outDir, 'games', 'fallingFloor.js'));
  const { computeControlsLayout } = require(path.join(outDir, 'components', 'controlsLayout.js'));
  const { EMPTY_INPUT } = require(path.join(outDir, 'types.js'));

  const makeInputs = (overrides = {}) => ({
    0: { ...EMPTY_INPUT(), ...(overrides[0] || {}) },
    1: { ...EMPTY_INPUT(), ...(overrides[1] || {}) },
    2: { ...EMPTY_INPUT(), ...(overrides[2] || {}) },
    3: { ...EMPTY_INPUT(), ...(overrides[3] || {}) },
  });

  // 1. Air Hockey: Slap power vs normal hit, both players, edge-trigger latch, speed cap
  {
    const lay = computeControlsLayout(400, 760, [0, 1], 'paddle_lr');
    assert.equal(lay.buttons.length, 2, 'Both players must have SLAP button in Air Hockey');

    // Measure normal hit puck speed (P0 bottom)
    let normalS = airHockeyEngine.createInitialState({ activePlayers: [0, 1] });
    normalS.serveTimer = 0;
    const p0r = getPaddleCoords(normalS.paddles[0]);
    normalS.puck = { x: normalS.paddles[0].pos, y: p0r.y - 4, vx: 0, vy: 200, radius: 11, lastHitBy: null };
    normalS = airHockeyEngine.step(normalS, 1 / 60, makeInputs());
    const normalSpeed = Math.hypot(normalS.puck.vx, normalS.puck.vy);

    // Measure SLAP hit puck speed (P0 bottom)
    let slapS = airHockeyEngine.createInitialState({ activePlayers: [0, 1] });
    slapS.serveTimer = 0;
    slapS = airHockeyEngine.step(slapS, 1 / 60, makeInputs({ 0: { action: true } })); // trigger slap
    assert.ok(slapS.paddles[0].slap > 0.8);
    assert.equal(slapS.paddles[0].slapArmed, false, 'Slap must latch so holding button does not repeat');
    const p0sr = getPaddleCoords(slapS.paddles[0]);
    slapS.puck = { x: slapS.paddles[0].pos, y: p0sr.y - 4, vx: 0, vy: 200, radius: 11, lastHitBy: null };
    slapS = airHockeyEngine.step(slapS, 1 / 60, makeInputs({ 0: { action: true } }));
    const slapSpeed = Math.hypot(slapS.puck.vx, slapS.puck.vy);

    assert.ok(slapSpeed > normalSpeed * 1.25, `SLAP (${slapSpeed.toFixed(1)}) must be noticeably stronger than normal (${normalSpeed.toFixed(1)})`);
    assert.ok(slapSpeed <= 520.5, `SLAP speed must stay capped <= 520, got ${slapSpeed}`);

    // Holding action through cooldown must NOT re-trigger slap until released!
    for (let i = 0; i < 60; i++) {
      slapS = airHockeyEngine.step(slapS, 1 / 60, makeInputs({ 0: { action: true } }));
    }
    assert.equal(slapS.paddles[0].slap, 0, 'Holding SLAP must NOT repeat-activate after lunge finishes');

    // Release & re-press works for P1 top player too!
    slapS = airHockeyEngine.step(slapS, 1 / 60, makeInputs({ 1: { action: true } }));
    assert.ok(slapS.paddles[1].slap > 0.8, 'P1 top SLAP must work identically');
    const p1sr = getPaddleCoords(slapS.paddles[1]);
    slapS.puck = { x: slapS.paddles[1].pos, y: p1sr.y + p1sr.h + 4, vx: 0, vy: -200, radius: 11, lastHitBy: null };
    slapS = airHockeyEngine.step(slapS, 1 / 60, makeInputs({ 1: { action: true } }));
    assert.ok(Math.hypot(slapS.puck.vx, slapS.puck.vy) > normalSpeed * 1.25, 'P1 top SLAP must boost puck');

    console.log(`PASS #1 Air Hockey SLAP: normal=${normalSpeed.toFixed(1)} vs slap=${slapSpeed.toFixed(1)} px/s (both players, edge-latched, capped)`);
  }

  // 2. Memory Match: Human vs Human + Human vs AI, consecutive matches keep turn starting from 0/2, strict 2-card turns!
  {
    let s = classicBoardEngine.createInitialState({ activePlayers: [0, 1], variant: 'memory', seed: 42 });
    const ids = new Set(s.cards.map((c) => c.id));
    assert.equal(ids.size, 16);

    // Consecutive matches for P0 -> keeps turn starting cleanly at pick_first (0/2)
    for (const pairId of [0, 1]) {
      const pair = s.cards.filter((c) => c.pairId === pairId);
      assert.equal(s.turnPhase, 'pick_first');
      assert.equal(s.turnCardCount, 0);
      assert.equal(s.activePlayers[s.currentTurnIdx], 0);
      s = classicBoardEngine.step(s, 1 / 60, makeInputs({ 0: { gridTap: pair[0].index } }));
      s = classicBoardEngine.step(s, 1 / 60, makeInputs({ 0: { gridTap: pair[1].index } }));
      assert.equal(s.turnPhase, 'resolving_match');
      assert.equal(s.turnCardCount, 2);
      // Human tap blocked during resolution
      const other = s.cards.find((c) => c.matchedBy === null && !c.revealed);
      s = classicBoardEngine.step(s, 1 / 60, makeInputs({ 0: { gridTap: other.index } }));
      assert.equal(s.cards.find((c) => c.id === other.id).revealed, false);
      for (let i = 0; i < 45; i++) s = classicBoardEngine.step(s, 1 / 60, makeInputs());
      assert.equal(s.activePlayers[s.currentTurnIdx], 0, 'Matching player keeps next turn cleanly');
      assert.equal(s.turnCardCount, 0);
      assert.equal(s.turnPhase, 'pick_first');
    }
    assert.equal(s.scores[0], 2);

    // Consecutive mismatches: P0 -> P1 -> P0
    for (let m = 0; m < 2; m++) {
      const turnPid = s.activePlayers[s.currentTurnIdx];
      const unmatched = s.cards.filter((c) => c.matchedBy === null);
      const a = unmatched[0];
      const b = unmatched.find((c) => c.pairId !== a.pairId);
      s = classicBoardEngine.step(s, 1 / 60, makeInputs({ [turnPid]: { gridTap: a.index } }));
      s = classicBoardEngine.step(s, 1 / 60, makeInputs({ [turnPid]: { gridTap: b.index } }));
      assert.equal(s.turnPhase, 'resolving_mismatch');
      for (let i = 0; i < 60; i++) s = classicBoardEngine.step(s, 1 / 60, makeInputs());
      assert.equal(s.cards.find((c) => c.id === a.id).revealed, false);
      assert.equal(s.cards.find((c) => c.id === b.id).revealed, false);
      assert.notEqual(s.activePlayers[s.currentTurnIdx], turnPid, 'Turn must switch after mismatch');
    }

    // Full AI vs AI across 5 seeds: EVERY single turn (incl. consecutive match turns!) MUST flip EXACTLY 2 cards
    for (const seed of [1, 7, 42, 123, 999]) {
      let gs = classicBoardEngine.createInitialState({ activePlayers: [0, 1], variant: 'memory', seed });
      let turnFlips = 0;
      let prevSeq = gs.turnSeq;
      let prevFlipped = 0;
      let ticks = 0;

      while (!gs.finished && ticks < 60 * 120) {
        const inp = makeInputs({
          0: classicBoardEngine.computeBotInput(gs, 0),
          1: classicBoardEngine.computeBotInput(gs, 1),
        });
        gs = classicBoardEngine.step(gs, 1 / 60, inp);
        ticks++;

        if (gs.turnSeq !== prevSeq) {
          assert.equal(turnFlips, 2, `Seed ${seed} turn ${prevSeq} must flip EXACTLY 2 cards, got ${turnFlips}`);
          turnFlips = 0;
          prevSeq = gs.turnSeq;
          prevFlipped = gs.flippedCardIds.length;
        } else if (gs.flippedCardIds.length > prevFlipped) {
          turnFlips += gs.flippedCardIds.length - prevFlipped;
          prevFlipped = gs.flippedCardIds.length;
          assert.ok(turnFlips <= 2, 'AI must never flip >2 cards in one turn');
        }
      }
      assert.equal(gs.finished, true);
      assert.equal(gs.scores[0] + gs.scores[1], 8);
    }

    console.log('PASS #2 Memory Match: consecutive matches/mismatches & AI strictly flips EXACTLY 2 cards every turn (5 seeds)');
  }

  // 3. Mini Racing: progressive Boost/Dash ramp, smooth return to normal, boost+steer, zero accumulation, restart reset
  {
    const baseState = () => {
      const st = miniRacingEngine.createInitialState({ activePlayers: [0, 1] });
      // Place car 0 cleanly on the inner-bottom straightaway heading right, clear of boost pad & walls
      st.cars[0].x = 130;
      st.cars[0].y = 284;
      st.cars[0].vx = 136;
      st.cars[0].vy = 0;
      st.cars[0].angle = 0;
      return st;
    };

    // Baseline cruise speed (no boost)
    let sCruise = baseState();
    for (let i = 0; i < 45; i++) sCruise = miniRacingEngine.step(sCruise, 1 / 60, makeInputs());
    const cruiseSpeed = Math.hypot(sCruise.cars[0].vx, sCruise.cars[0].vy);

    // Short boost: hold 0.25s
    let sShort = baseState();
    for (let i = 0; i < 15; i++) {
      sShort = miniRacingEngine.step(sShort, 1 / 60, makeInputs({ 0: { action: true } }));
    }
    const shortBoostSpeed = Math.hypot(sShort.cars[0].vx, sShort.cars[0].vy);
    const shortCharge = sShort.cars[0].boostCharge;

    // Long boost: hold 0.65s from same starting line
    let sLong = baseState();
    for (let i = 0; i < 39; i++) {
      sLong = miniRacingEngine.step(sLong, 1 / 60, makeInputs({ 0: { action: true } }));
    }
    const longBoostSpeed = Math.hypot(sLong.cars[0].vx, sLong.cars[0].vy);
    const longCharge = sLong.cars[0].boostCharge;

    assert.ok(shortBoostSpeed > cruiseSpeed + 8, `Short boost (${shortBoostSpeed.toFixed(1)}) > cruise (${cruiseSpeed.toFixed(1)})`);
    assert.ok(longBoostSpeed > shortBoostSpeed + 25, `Long boost (${longBoostSpeed.toFixed(1)}) > short boost (${shortBoostSpeed.toFixed(1)})`);
    assert.ok(longCharge > shortCharge, 'boostCharge must ramp up while held');
    assert.ok(longBoostSpeed <= 248.5, 'Boost speed must stay capped <= 248');

    // Simultaneous boost + steering while curving left (up-right along oval)
    let sSteer = baseState();
    const angBefore = sSteer.cars[0].angle;
    const chargeBefore = sSteer.cars[0].boostCharge;
    for (let i = 0; i < 20; i++) {
      sSteer = miniRacingEngine.step(
        sSteer,
        1 / 60,
        makeInputs({ 0: { action: true, stickActive: true, steerX: 0.85, steerY: -0.5 } })
      );
    }
    assert.notEqual(sSteer.cars[0].angle, angBefore, 'Steering must work simultaneously with boost');
    assert.ok(sSteer.cars[0].boostCharge > chargeBefore, 'Boost must continue charging while steering');
    assert.ok(Math.hypot(sSteer.cars[0].vx, sSteer.cars[0].vy) > cruiseSpeed + 10, 'Speed must rise while boosting & steering');

    // Release boost -> boostCharge decays to 0 and speed returns smoothly near normal cruise
    let sRelease = sLong;
    for (let i = 0; i < 120; i++) {
      sRelease = miniRacingEngine.step(sRelease, 1 / 60, makeInputs({ 0: { stickActive: true, steerX: 1, steerY: 0 } }));
    }
    assert.equal(sRelease.cars[0].boostCharge, 0, 'boostCharge must decay back to 0 on release');
    assert.equal(sRelease.cars[0].boosting, false);

    // Release decay check on oval (with bot-style steering so it stays on track)
    let sTrack = miniRacingEngine.createInitialState({ activePlayers: [0, 1] });
    for (let i = 0; i < 25; i++) {
      const bot = miniRacingEngine.computeBotInput(sTrack, 0);
      sTrack = miniRacingEngine.step(sTrack, 1 / 60, makeInputs({ 0: { ...bot, action: true } }));
    }
    const peakSpeed = Math.hypot(sTrack.cars[0].vx, sTrack.cars[0].vy);
    for (let i = 0; i < 120; i++) {
      const bot = miniRacingEngine.computeBotInput(sTrack, 0);
      sTrack = miniRacingEngine.step(sTrack, 1 / 60, makeInputs({ 0: { ...bot, action: false } }));
    }
    const settledSpeed = Math.hypot(sTrack.cars[0].vx, sTrack.cars[0].vy);
    assert.ok(settledSpeed < peakSpeed, `Speed must settle back after release (${peakSpeed.toFixed(1)} -> ${settledSpeed.toFixed(1)})`);
    assert.ok(settledSpeed <= 155, `Settled speed should return near normal cruise, got ${settledSpeed.toFixed(1)}`);

    // Repeated press/release must NOT accumulate speed beyond controlled cap
    let sRep = miniRacingEngine.createInitialState({ activePlayers: [0, 1] });
    for (let rep = 0; rep < 5; rep++) {
      for (let i = 0; i < 20; i++) {
        const bot = miniRacingEngine.computeBotInput(sRep, 0);
        sRep = miniRacingEngine.step(sRep, 1 / 60, makeInputs({ 0: { ...bot, action: true } }));
      }
      for (let i = 0; i < 10; i++) {
        const bot = miniRacingEngine.computeBotInput(sRep, 0);
        sRep = miniRacingEngine.step(sRep, 1 / 60, makeInputs({ 0: { ...bot, action: false } }));
      }
      assert.ok(Math.hypot(sRep.cars[0].vx, sRep.cars[0].vy) <= 248.5);
    }

    // Restart resets boost cleanly
    const fresh = miniRacingEngine.createInitialState({ activePlayers: [0, 1] });
    assert.equal(fresh.cars[0].boostCharge, 0);
    assert.equal(fresh.cars[0].turbo, 100);
    assert.equal(fresh.cars[0].boosting, false);
    console.log(`PASS #3 Mini Racing progressive boost: cruise=${cruiseSpeed.toFixed(1)} -> short=${shortBoostSpeed.toFixed(1)} -> long=${longBoostSpeed.toFixed(1)} px/s | release ${peakSpeed.toFixed(1)} -> ${settledSpeed.toFixed(1)} px/s`);
  }

  // 4. Falling Floor: 2P/3P/4P, warnings -> falling -> gone, fairness guard, simultaneous eliminations, move_only controls
  {
    const lay = computeControlsLayout(400, 760, [0, 1], 'move_only');
    assert.equal(lay.buttons.length, 0, 'Falling Floor must use pure floating joystick with no action buttons');
    assert.equal(lay.fireSticks.length, 0);

    for (const count of [2, 3, 4]) {
      const ids = Array.from({ length: count }, (_, i) => i);
      let s = fallingFloorEngine.createInitialState({ activePlayers: ids, seed: 100 + count });
      assert.equal(s.tiles.length, 25);
      assert.ok(s.tiles.every((t) => t.status === 'safe'));

      let sawWarning = false;
      let sawFalling = false;
      let sawGone = false;
      let ticks = 0;
      while (!s.finished && ticks < 60 * 90) {
        const inp = {};
        for (const id of ids) inp[id] = fallingFloorEngine.computeBotInput(s, id);
        s = fallingFloorEngine.step(s, 1 / 60, makeInputs(inp));
        ticks++;
        if (s.tiles.some((t) => t.status === 'warning')) sawWarning = true;
        if (s.tiles.some((t) => t.status === 'falling')) sawFalling = true;
        if (s.tiles.some((t) => t.status === 'gone')) sawGone = true;
        // Fairness: never all 25 tiles gone while match active
        if (!s.finished) {
          assert.ok(s.tiles.filter((t) => t.status !== 'gone').length >= 1, 'At least 1 tile must remain');
        }
      }
      assert.ok(sawWarning && sawFalling && sawGone, 'Tiles must cycle safe -> warning -> falling -> gone');
      const res = fallingFloorEngine.getResult(s);
      assert.ok(res && res.winnerIds.length >= 1);
      console.log(`PASS #4 Falling Floor ${count}P -> ${res.summary} | winners=${res.winnerIds.join(',')} | ${(ticks / 60).toFixed(1)}s`);
    }
  }

  console.log('\nAll Wave 5 verification tests passed!');
} finally {
  fs.rmSync(outDir, { recursive: true, force: true });
}
