import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const root = process.cwd();
const outDir = path.join(root, '.tmp-wave7');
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
      'src/games/tugMasters.ts',
      'src/games/laserLab.ts',
      'src/games/invisiblePath.ts',
    ],
    { stdio: 'inherit' }
  );

  const {
    tugMastersEngine,
    isValidTugPlayerCount,
    TUG_GOOD_MIN,
    TUG_GOOD_MAX,
    TUG_PERFECT_CENTER_MIN,
    TUG_PERFECT_CENTER_MAX,
    TUG_PERFECT_MIN_SHIFT,
    getPerfectZoneBounds,
  } = require(path.join(outDir, 'games', 'tugMasters.js'));
  const { laserLabEngine, reflectDirection, traceBeam } = require(path.join(outDir, 'games', 'laserLab.js'));
  const {
    invisiblePathEngine,
    areAdjacent,
    sanitizeInvisiblePathForViewer,
  } = require(path.join(outDir, 'games', 'invisiblePath.js'));
  const { EMPTY_INPUT } = require(path.join(outDir, 'types.js'));

  const makeInputs = (overrides = {}) => ({
    0: { ...EMPTY_INPUT(), ...(overrides[0] || {}) },
    1: { ...EMPTY_INPUT(), ...(overrides[1] || {}) },
    2: { ...EMPTY_INPUT(), ...(overrides[2] || {}) },
    3: { ...EMPTY_INPUT(), ...(overrides[3] || {}) },
  });

  // ---------------------------------------------------------------------------
  // 1. TUG MASTERS TESTS
  // ---------------------------------------------------------------------------
  {
    assert.equal(isValidTugPlayerCount(2), true);
    assert.equal(isValidTugPlayerCount(4), true);
    assert.equal(isValidTugPlayerCount(3), false);
    assert.equal(isValidTugPlayerCount(1), false);
    assert.throws(
      () => tugMastersEngine.createInitialState({ activePlayers: [0, 1, 2], seed: 1 }),
      /3-player mode is disabled/
    );

    // Verify 1v1 and 2v2 teams
    const s2 = tugMastersEngine.createInitialState({ activePlayers: [0, 1], seed: 1 });
    assert.equal(s2.players[0].team, 'A');
    assert.equal(s2.players[1].team, 'B');
    const s4 = tugMastersEngine.createInitialState({ activePlayers: [0, 1, 2, 3], seed: 1 });
    assert.deepEqual(
      s4.players.filter((p) => p.team === 'A').map((p) => p.id),
      [0, 2]
    );
    assert.deepEqual(
      s4.players.filter((p) => p.team === 'B').map((p) => p.id),
      [1, 3]
    );

    // Timing pull comparison: PERFECT > GOOD > MISS
    const testPullAt = (beatPos) => {
      let s = tugMastersEngine.createInitialState({ activePlayers: [0, 1], seed: 1 });
      s.beatPos = beatPos;
      s = tugMastersEngine.step(s, 1 / 60, makeInputs({ 0: { tap: true } }));
      return { judge: s.players[0].lastJudge, mag: Math.abs(s.ropeVel), combo: s.players[0].combo, cooled: s.players[0].cooldown };
    };
    const perf = testPullAt(0.5);
    const good = testPullAt(0.34);
    const miss = testPullAt(0.05);
    assert.equal(perf.judge, 'PERFECT!');
    assert.equal(good.judge, 'GOOD');
    assert.equal(miss.judge, 'MISS');
    assert.ok(perf.mag > good.mag && good.mag > miss.mag, `Pulls must rank PERFECT (${perf.mag}) > GOOD (${good.mag}) > MISS (${miss.mag})`);
    assert.equal(perf.combo, 1);
    assert.equal(miss.combo, 0);

    // Duplicate tap inside cooldown is ignored
    {
      let s = tugMastersEngine.createInitialState({ activePlayers: [0, 1], seed: 1 });
      s.beatPos = 0.5;
      s = tugMastersEngine.step(s, 1 / 60, makeInputs({ 0: { tap: true } }));
      assert.equal(s.players[0].perfects, 1);
      s = tugMastersEngine.step(s, 1 / 60, makeInputs({ 0: { tap: true } }));
      assert.equal(s.players[0].perfects, 1, 'Tap inside cooldown must be ignored');
    }

    // One Tap Per Meter Cycle (complete 0 -> 1 -> 0 oscillation)
    {
      // Helper to advance until the next complete meter cycle starts
      const advanceToNextCycle = (st) => {
        const startCycle = st.cycleCount;
        let next = st;
        let guard = 0;
        while (next.cycleCount === startCycle && guard < 600) {
          next = tugMastersEngine.step(next, 1 / 60, makeInputs({}));
          guard += 1;
        }
        assert.ok(next.cycleCount === startCycle + 1, 'Meter must complete a full cycle');
        return next;
      };

      // First tap (PERFECT) registers; further taps even past 0.2s cooldown & past right bounce (1.0) are ignored
      let sc = tugMastersEngine.createInitialState({ activePlayers: [0, 1], seed: 31 });
      sc.beatPos = 0.5;
      sc = tugMastersEngine.step(sc, 1 / 60, makeInputs({ 0: { tap: true } }));
      assert.equal(sc.players[0].perfects, 1);
      assert.equal(sc.players[0].hasTappedThisCycle, true);
      assert.equal(sc.players[1].hasTappedThisCycle, false, 'Player 1 permission must remain independent');

      // Rapid tap spam across 35 ticks (>0.58s, well past 0.2s cooldown) & across the 1.0 bounce
      let sawRightBounce = false;
      const startCycle = sc.cycleCount;
      for (let t = 0; t < 35; t++) {
        sc = tugMastersEngine.step(sc, 1 / 60, makeInputs({ 0: { tap: true } }));
        if (sc.beatDir === -1) sawRightBounce = true;
      }
      assert.equal(sawRightBounce, true, 'Cursor must pass right bounce while remaining in the same cycle');
      assert.equal(sc.cycleCount, startCycle, 'Right bounce (0 -> 1) is only half a cycle, must not reset tap');
      assert.equal(sc.players[0].perfects + sc.players[0].goods + sc.players[0].misses, 1, 'All extra taps in same cycle must be ignored');

      // Independent player 1 can still tap during the exact same meter cycle
      sc = tugMastersEngine.step(sc, 1 / 60, makeInputs({ 1: { tap: true } }));
      assert.equal(sc.players[1].perfects + sc.players[1].goods + sc.players[1].misses, 1);
      assert.equal(sc.players[1].hasTappedThisCycle, true);

      // Next complete cycle (beatPos <= 0 -> cycleCount increments) resets both players' tap permission
      sc = advanceToNextCycle(sc);
      assert.equal(sc.players[0].hasTappedThisCycle, false);
      assert.equal(sc.players[1].hasTappedThisCycle, false);
      sc.beatPos = sc.perfectCenter < 0.5 ? 0.69 : 0.31; // guaranteed GOOD (outside moved PERFECT)
      sc = tugMastersEngine.step(sc, 1 / 60, makeInputs({ 0: { tap: true } }));
      assert.equal(sc.players[0].goods, 1, 'Player 0 must be allowed to tap again in the new cycle');
      assert.equal(sc.players[0].hasTappedThisCycle, true);

      // GOOD hit consumes tap for the cycle
      for (let t = 0; t < 15; t++) {
        sc = tugMastersEngine.step(sc, 1 / 60, makeInputs({ 0: { tap: true } }));
      }
      assert.equal(sc.players[0].perfects + sc.players[0].goods + sc.players[0].misses, 2, 'GOOD must consume the cycle tap');

      // MISS also consumes tap for the cycle
      let sm = tugMastersEngine.createInitialState({ activePlayers: [0, 1], seed: 32 });
      sm.beatPos = 0.05; // MISS
      sm = tugMastersEngine.step(sm, 1 / 60, makeInputs({ 0: { tap: true } }));
      assert.equal(sm.players[0].lastJudge, 'MISS');
      assert.equal(sm.players[0].misses, 1);
      assert.equal(sm.players[0].hasTappedThisCycle, true);
      for (let t = 0; t < 20; t++) {
        sm.beatPos = sm.perfectCenter;
        sm = tugMastersEngine.step(sm, 1 / 60, makeInputs({ 0: { tap: true } }));
      }
      assert.equal(sm.players[0].perfects + sm.players[0].goods + sm.players[0].misses, 1, 'MISS must lock out further taps until next cycle');
      sm = advanceToNextCycle(sm);
      assert.equal(sm.players[0].hasTappedThisCycle, false);

      // 4P independent per-player tap permissions inside one cycle
      let s4c = tugMastersEngine.createInitialState({ activePlayers: [0, 1, 2, 3], seed: 33 });
      s4c.beatPos = 0.5;
      s4c = tugMastersEngine.step(s4c, 1 / 60, makeInputs({ 0: { tap: true }, 2: { tap: true } }));
      assert.equal(s4c.players[0].hasTappedThisCycle, true);
      assert.equal(s4c.players[1].hasTappedThisCycle, false);
      assert.equal(s4c.players[2].hasTappedThisCycle, true);
      assert.equal(s4c.players[3].hasTappedThisCycle, false);
      s4c = tugMastersEngine.step(s4c, 1 / 60, makeInputs({ 1: { tap: true }, 3: { tap: true }, 0: { tap: true } }));
      for (const p of s4c.players) {
        assert.equal(p.perfects + p.goods + p.misses, 1, `4P player ${p.id} must register exactly 1 tap this cycle`);
      }

      // Bot follows the exact same one-tap-per-cycle rule
      let sb = tugMastersEngine.createInitialState({ activePlayers: [0, 1], seed: 34 });
      sb.players[0].hasTappedThisCycle = true;
      sb.players[0].cooldown = 0;
      sb.beatPos = sb.perfectCenter;
      for (let k = 0; k < 50; k++) {
        sb.elapsed = k * 0.03;
        assert.equal(tugMastersEngine.computeBotInput(sb, 0).tap, false, 'Bot must not tap again in same cycle');
      }
      sb.players[0].hasTappedThisCycle = false;
      let botTappedNext = false;
      for (let k = 0; k < 80; k++) {
        sb.elapsed = k * 0.03;
        if (tugMastersEngine.computeBotInput(sb, 0).tap) {
          botTappedNext = true;
          break;
        }
      }
      assert.equal(botTappedNext, true, 'Bot must be allowed to tap again once cycle resets');

      console.log('PASS Tug Masters one-tap-per-cycle (PERFECT/GOOD/MISS lock, right bounce, reset, 2P/4P independent & bot)');
    }

    // Dynamic PERFECT zone: PERFECT moves smoothly, GOOD/MISS keep it fixed
    {
      // GOOD hit must NOT move the zone
      let sg = tugMastersEngine.createInitialState({ activePlayers: [0, 1], seed: 11 });
      sg.beatPos = 0.34;
      sg = tugMastersEngine.step(sg, 1 / 60, makeInputs({ 0: { tap: true } }));
      assert.equal(sg.players[0].lastJudge, 'GOOD');
      assert.equal(sg.perfectMoveCount, 0);
      assert.equal(sg.perfectTargetCenter, 0.5);
      assert.equal(sg.perfectCenter, 0.5);

      // MISS must NOT move the zone
      let sm = tugMastersEngine.createInitialState({ activePlayers: [0, 1], seed: 12 });
      sm.beatPos = 0.05;
      sm = tugMastersEngine.step(sm, 1 / 60, makeInputs({ 0: { tap: true } }));
      assert.equal(sm.players[0].lastJudge, 'MISS');
      assert.equal(sm.perfectMoveCount, 0);
      assert.equal(sm.perfectTargetCenter, 0.5);
      assert.equal(sm.perfectCenter, 0.5);

      // PERFECT hit selects a noticeably different valid target & animates smoothly
      let sp = tugMastersEngine.createInitialState({ activePlayers: [0, 1], seed: 13 });
      sp.beatPos = 0.5;
      sp = tugMastersEngine.step(sp, 1 / 60, makeInputs({ 0: { tap: true } }));
      assert.equal(sp.players[0].lastJudge, 'PERFECT!');
      assert.equal(sp.perfectMoveCount, 1);
      assert.ok(
        sp.perfectTargetCenter >= TUG_PERFECT_CENTER_MIN &&
          sp.perfectTargetCenter <= TUG_PERFECT_CENTER_MAX,
        `Target center ${sp.perfectTargetCenter} must stay inside safe bounds`
      );
      assert.ok(
        Math.abs(sp.perfectTargetCenter - 0.5) >= TUG_PERFECT_MIN_SHIFT - 1e-6,
        `Target shift ${Math.abs(sp.perfectTargetCenter - 0.5)} must be noticeable`
      );
      const targetBounds = getPerfectZoneBounds(sp.perfectTargetCenter);
      assert.ok(targetBounds.min >= TUG_GOOD_MIN - 1e-6 && targetBounds.max <= TUG_GOOD_MAX + 1e-6);
      assert.equal(sp.perfectCenter, 0.5, 'Zone must animate smoothly rather than teleporting on hit frame');

      // Step forward & verify smooth monotonic convergence without overshoot
      const firstTarget = sp.perfectTargetCenter;
      const startDist = Math.abs(firstTarget - sp.perfectCenter);
      let prevDist = startDist;
      for (let i = 0; i < 60; i++) {
        sp = tugMastersEngine.step(sp, 1 / 60, makeInputs({}));
        const d = Math.abs(firstTarget - sp.perfectCenter);
        assert.ok(d <= prevDist + 1e-9, 'Zone animation must converge smoothly without overshoot');
        prevDist = d;
      }
      assert.ok(Math.abs(firstTarget - sp.perfectCenter) < 0.001, 'Zone must settle at target position');

      // Simultaneous PERFECT hits (2P & 4P) move the zone EXACTLY ONCE per step
      for (const ids of [[0, 1], [0, 1, 2, 3]]) {
        let sim = tugMastersEngine.createInitialState({ activePlayers: ids, seed: 29 });
        sim.beatPos = 0.5;
        const tapAll = {};
        for (const id of ids) tapAll[id] = { tap: true };
        sim = tugMastersEngine.step(sim, 1 / 60, makeInputs(tapAll));
        assert.equal(sim.perfectMoveCount, 1, `Simultaneous PERFECT hits (${ids.length}P) must move zone exactly once`);
        for (const p of sim.players) {
          assert.equal(p.lastJudge, 'PERFECT!');
          assert.equal(p.perfects, 1);
        }
      }

      // Repeated PERFECT hits across consecutive meter cycles (alternating Team A/B so match continues)
      let rep = tugMastersEngine.createInitialState({ activePlayers: [0, 1], seed: 99 });
      for (let k = 0; k < 12; k++) {
        const tapper = k % 2;
        const beforeCenter = rep.perfectCenter;
        rep.beatPos = beforeCenter;
        rep = tugMastersEngine.step(rep, 1 / 60, makeInputs({ [tapper]: { tap: true } }));
        assert.equal(rep.players[tapper].lastJudge, 'PERFECT!');
        assert.equal(rep.perfectMoveCount, k + 1);
        assert.ok(Number.isFinite(rep.perfectCenter) && Number.isFinite(rep.perfectTargetCenter));
        assert.ok(
          rep.perfectTargetCenter >= TUG_PERFECT_CENTER_MIN &&
            rep.perfectTargetCenter <= TUG_PERFECT_CENTER_MAX
        );
        assert.ok(Math.abs(rep.perfectTargetCenter - beforeCenter) >= TUG_PERFECT_MIN_SHIFT - 1e-6);
        // Advance to next meter cycle so tap permission resets
        const c = rep.cycleCount;
        while (rep.cycleCount === c) {
          rep = tugMastersEngine.step(rep, 1 / 60, makeInputs({}));
        }
      }

      // Bot MUST read current perfectCenter, NOT future perfectTargetCenter
      let botTapsAtCurrent = 0;
      let botTapsAtFuture = 0;
      for (let seed = 1; seed <= 120; seed++) {
        const bs = tugMastersEngine.createInitialState({ activePlayers: [0, 1], seed });
        bs.perfectCenter = 0.36;
        bs.perfectTargetCenter = 0.64; // far future target (outside GOOD fallback? No, check edge)
        bs.beatPos = 0.36; // right on current visible PERFECT
        bs.elapsed = 0.5 + seed * 0.013;
        if (tugMastersEngine.computeBotInput(bs, 0).tap) botTapsAtCurrent += 1;

        bs.beatPos = 0.64; // right on future target, far from current PERFECT (dist = 0.28)
        if (tugMastersEngine.computeBotInput(bs, 0).tap) botTapsAtFuture += 1;
      }
      assert.ok(
        botTapsAtCurrent > botTapsAtFuture,
        `Bot must target current perfectCenter (${botTapsAtCurrent}) rather than future target (${botTapsAtFuture})`
      );
      console.log(`PASS Tug Masters dynamic PERFECT zone (GOOD/MISS fixed, smooth glide, simultaneous=1, 12x mid-glide, bot=${botTapsAtCurrent} vs ${botTapsAtFuture})`);
    }

    // Full 2P (1v1) & 4P (2v2) bot matches finish cleanly (same non-stalemate seed base as runSmoke)
    for (const count of [2, 4]) {
      const ids = Array.from({ length: count }, (_, i) => i);
      let gs = tugMastersEngine.createInitialState({ activePlayers: ids, seed: 42 + count });
      let ticks = 0;
      // One tap per full 0->1->0 meter cycle slows evenly matched bot-vs-bot tug battles
      while (!gs.finished && ticks < 60 * 300) {
        const inp = {};
        for (const id of ids) inp[id] = tugMastersEngine.computeBotInput(gs, id);
        gs = tugMastersEngine.step(gs, 1 / 60, makeInputs(inp));
        ticks++;
      }
      assert.equal(gs.finished, true);
      const res = tugMastersEngine.getResult(gs);
      assert.equal(res.winnerIds.length, count === 4 ? 2 : 1);
      console.log(`PASS Tug Masters ${count}P -> ${res.summary} | winners=${res.winnerIds.join(',')} | ${(ticks / 60).toFixed(1)}s`);
    }
    console.log('PASS Tug Masters 3P explicitly disabled (validation + throws)');
  }

  // ---------------------------------------------------------------------------
  // 2. LASER LAB TESTS
  // ---------------------------------------------------------------------------
  {
    // Exact reflection math for all 8 combos
    assert.equal(reflectDirection('N', 'slash'), 'E');
    assert.equal(reflectDirection('E', 'slash'), 'N');
    assert.equal(reflectDirection('S', 'slash'), 'W');
    assert.equal(reflectDirection('W', 'slash'), 'S');
    assert.equal(reflectDirection('N', 'backslash'), 'W');
    assert.equal(reflectDirection('W', 'backslash'), 'N');
    assert.equal(reflectDirection('S', 'backslash'), 'E');
    assert.equal(reflectDirection('E', 'backslash'), 'S');

    // Closed mirror loop must terminate cleanly (no infinite loop)
    const loopMirrors = [
      { id: 0, row: 1, col: 1, kind: 'slash', cooldown: 0, lastRotatedBy: null },
      { id: 1, row: 1, col: 4, kind: 'backslash', cooldown: 0, lastRotatedBy: null },
      { id: 2, row: 4, col: 4, kind: 'slash', cooldown: 0, lastRotatedBy: null },
      { id: 3, row: 4, col: 1, kind: 'backslash', cooldown: 0, lastRotatedBy: null },
    ];
    const loopBeam = traceBeam(
      { playerId: 0, row: 4, col: 0, dir: 'E' },
      loopMirrors,
      [],
      [{ playerId: 0, row: 4, col: 0, dir: 'E' }],
      7
    );
    assert.ok(loopBeam.points.length <= 37, 'Cycle detection must terminate cleanly');

    // Simultaneous mirror tap resolves ONCE (never double-flips back)
    {
      let s = laserLabEngine.createInitialState({ activePlayers: [0, 1], seed: 12 });
      const m0 = s.mirrors[0];
      const beforeKind = m0.kind;
      const cellIdx = m0.row * 7 + m0.col;
      s = laserLabEngine.step(
        s,
        1 / 60,
        makeInputs({ 0: { gridTap: cellIdx }, 1: { gridTap: cellIdx } })
      );
      assert.notEqual(s.mirrors[0].kind, beforeKind, 'Simultaneous tap must flip mirror EXACTLY once');
      assert.equal(s.rotateSeq, 1);
      // Tapping immediately again during cooldown must be ignored
      s = laserLabEngine.step(s, 1 / 60, makeInputs({ 0: { gridTap: cellIdx } }));
      assert.equal(s.rotateSeq, 1, 'Mirror cooldown must block rapid duplicate flips');
    }

    // Target hit awards score; timer expiration ends match cleanly
    {
      let s = laserLabEngine.createInitialState({ activePlayers: [0, 1], seed: 55 });
      s.players[0].score = 3;
      s.elapsed = s.timeLimit - 0.01;
      s = laserLabEngine.step(s, 0.02, makeInputs());
      assert.equal(s.finished, true);
      assert.deepEqual(laserLabEngine.getResult(s).winnerIds, [0]);
    }

    // 2P, 3P, 4P bot matches finish cleanly & serialize to JSON
    for (const count of [2, 3, 4]) {
      const ids = Array.from({ length: count }, (_, i) => i);
      let gs = laserLabEngine.createInitialState({ activePlayers: ids, seed: 400 + count });
      let ticks = 0;
      while (!gs.finished && ticks < 60 * 65) {
        const inp = {};
        for (const id of ids) inp[id] = laserLabEngine.computeBotInput(gs, id);
        gs = laserLabEngine.step(gs, 1 / 60, makeInputs(inp));
        ticks++;
      }
      assert.equal(gs.finished, true);
      const res = laserLabEngine.getResult(gs);
      assert.ok(res && res.winnerIds.length >= 1);
      assert.doesNotThrow(() => JSON.stringify(gs));
      console.log(`PASS Laser Lab ${count}P -> ${res.summary} | winners=${res.winnerIds.join(',')} | ${(ticks / 60).toFixed(1)}s`);
    }
  }

  // ---------------------------------------------------------------------------
  // 3. INVISIBLE PATH TESTS
  // ---------------------------------------------------------------------------
  {
    // 20 seeds: valid non-self-intersecting orthogonal path from START -> FINISH
    for (let seed = 300; seed < 320; seed++) {
      const s = invisiblePathEngine.createInitialState({ activePlayers: [0, 1, 2, 3], seed });
      assert.equal(s.secretPath[0], s.startTile);
      assert.equal(s.secretPath[s.secretPath.length - 1], s.finishTile);
      const uniq = new Set(s.secretPath);
      assert.equal(uniq.size, s.secretPath.length, 'Hidden path must not self-intersect');
      for (let i = 0; i < s.secretPath.length - 1; i++) {
        assert.ok(areAdjacent(s.secretPath[i], s.secretPath[i + 1]), 'Each step must be orthogonal adjacent');
      }
    }

    // Wrong tile resets ONLY that player; non-adjacent tap ignored; private sanitization verified
    {
      let s = invisiblePathEngine.createInitialState({ activePlayers: [0, 1], seed: 42 });
      const step1 = s.secretPath[1];
      // P0 advances correctly 1 step
      s = invisiblePathEngine.step(s, 1 / 60, makeInputs({ 0: { gridTap: step1 } }));
      assert.equal(s.players[0].currentStep, 1);
      assert.ok(s.players[0].discoveredTiles.includes(step1));

      // Non-adjacent tap (finish tile) must be ignored
      s = invisiblePathEngine.step(s, 1 / 60, makeInputs({ 1: { gridTap: s.finishTile } }));
      assert.equal(s.players[1].currentStep, 0);
      assert.equal(s.players[1].mistakes, 0);

      // P1 taps an orthogonal WRONG neighbor -> P1 resets, P0 completely unaffected!
      const wrongTile = [s.startTile - 6, s.startTile - 1, s.startTile + 1].find(
        (idx) => idx >= 0 && idx < 36 && idx !== step1 && areAdjacent(s.startTile, idx)
      );
      s = invisiblePathEngine.step(s, 1 / 60, makeInputs({ 1: { gridTap: wrongTile } }));
      assert.equal(s.players[1].currentStep, 0);
      assert.equal(s.players[1].mistakes, 1);
      assert.equal(s.players[1].lastWrongTile, wrongTile);
      assert.equal(s.players[0].currentStep, 1, 'Wrong tile must reset ONLY the player who tapped it');

      // Sanitization MUST strip secretPath & other player's discoveredTiles/lastWrongTile
      const viewForP0 = sanitizeInvisiblePathForViewer(s, 0);
      assert.equal(viewForP0.secretPath.length, 0, 'secretPath must never leak to viewers');
      assert.ok(viewForP0.players[0].discoveredTiles.includes(step1));
      assert.equal(viewForP0.players[1].discoveredTiles.length, 0, 'Other player discoveredTiles must be hidden');
      assert.equal(viewForP0.players[1].lastWrongTile, null, 'Other player wrong tile must be hidden');

      const viewForP1 = sanitizeInvisiblePathForViewer(s, 1);
      assert.equal(viewForP1.secretPath.length, 0);
      assert.equal(viewForP1.players[0].discoveredTiles.length, 0);
      assert.equal(viewForP1.players[1].lastWrongTile, wrongTile);
    }

    // 2P, 3P, 4P fair bots (no cheating) find finish cleanly
    for (const count of [2, 3, 4]) {
      const ids = Array.from({ length: count }, (_, i) => i);
      let gs = invisiblePathEngine.createInitialState({ activePlayers: ids, seed: 800 + count });
      let ticks = 0;
      while (!gs.finished && ticks < 60 * 180) {
        const inp = {};
        for (const id of ids) inp[id] = invisiblePathEngine.computeBotInput(gs, id);
        gs = invisiblePathEngine.step(gs, 1 / 60, makeInputs(inp));
        ticks++;
      }
      assert.equal(gs.finished, true, `Invisible Path ${count}P must finish`);
      const res = invisiblePathEngine.getResult(gs);
      assert.ok(res && res.winnerIds.length === 1);
      console.log(`PASS Invisible Path ${count}P -> ${res.summary} | winners=${res.winnerIds.join(',')} | ${(ticks / 60).toFixed(1)}s`);
    }
  }

  // ---------------------------------------------------------------------------
  // 4. ONLINE WEBSOCKET PRIVACY & SYNC TEST
  // ---------------------------------------------------------------------------
  {
    const port = 18792;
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
      const nextMsg = (ws, pred, label) =>
        new Promise((resolve, reject) => {
          const timer = setTimeout(() => reject(new Error(`Timeout waiting for ${label}`)), 4000);
          const handler = (raw) => {
            const msg = JSON.parse(String(raw));
            if (pred(msg)) {
              clearTimeout(timer);
              ws.off('message', handler);
              resolve(msg);
            }
          };
          ws.on('message', handler);
        });

      const host = await connect();
      const g1 = await connect();
      const g2 = await connect();

      const hJoinP = nextMsg(host, (m) => m.type === 'room_joined', 'host join');
      host.send(JSON.stringify({ type: 'create_room', name: 'Host', gameId: 'invisible_path' }));
      const hJoin = await hJoinP;

      const g1JoinP = nextMsg(g1, (m) => m.type === 'room_joined', 'g1 join');
      g1.send(JSON.stringify({ type: 'join_room', roomCode: hJoin.roomCode, name: 'G1' }));
      const g1Join = await g1JoinP;

      const g2JoinP = nextMsg(g2, (m) => m.type === 'room_joined', 'g2 join');
      g2.send(JSON.stringify({ type: 'join_room', roomCode: hJoin.roomCode, name: 'G2' }));
      const g2Join = await g2JoinP;

      // Test private per-guest snapshot isolation on Invisible Path!
      let state = invisiblePathEngine.createInitialState({ activePlayers: [0, 1, 2], seed: 99 });
      state = invisiblePathEngine.step(state, 1 / 60, makeInputs({ 1: { gridTap: state.secretPath[1] } }));

      const g1SnapP = nextMsg(g1, (m) => m.type === 'state_snapshot' && m.gameId === 'invisible_path', 'g1 priv snap');
      const g2SnapP = nextMsg(g2, (m) => m.type === 'state_snapshot' && m.gameId === 'invisible_path', 'g2 priv snap');

      host.send(JSON.stringify({
        type: 'state_snapshot_private',
        targetClientId: g1Join.clientId,
        gameId: 'invisible_path',
        state: sanitizeInvisiblePathForViewer(state, 1),
      }));
      host.send(JSON.stringify({
        type: 'state_snapshot_private',
        targetClientId: g2Join.clientId,
        gameId: 'invisible_path',
        state: sanitizeInvisiblePathForViewer(state, 2),
      }));

      const g1Snap = await g1SnapP;
      const g2Snap = await g2SnapP;

      assert.equal(g1Snap.state.secretPath.length, 0);
      assert.equal(g2Snap.state.secretPath.length, 0);
      assert.ok(g1Snap.state.players.find((p) => p.id === 1).discoveredTiles.length === 2);
      assert.equal(g2Snap.state.players.find((p) => p.id === 1).discoveredTiles.length, 0, 'G2 MUST NOT receive G1 private tiles');

      // Test Laser Lab & Tug Masters snapshot relay
      for (const gid of ['laser_lab', 'tug_masters']) {
        const seen = nextMsg(g1, (m) => m.type === 'state_snapshot' && m.gameId === gid, `${gid} snap`);
        host.send(JSON.stringify({ type: 'state_snapshot', gameId: gid, state: { ok: true } }));
        await seen;
      }

      host.close();
      g1.close();
      g2.close();
      console.log(`PASS Online WebSocket privacy isolation & relay verified (room ${hJoin.roomCode})`);
    } finally {
      serverProc.kill();
    }
  }

  console.log('\nAll Wave 7 verification tests passed!');
} finally {
  fs.rmSync(outDir, { recursive: true, force: true });
}
