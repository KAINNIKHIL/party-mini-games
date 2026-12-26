import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const root = process.cwd();
const outDir = path.join(root, '.tmp-smoke');
const tscPath = path.join(root, 'node_modules', 'typescript', 'bin', 'tsc');

fs.rmSync(outDir, { recursive: true, force: true });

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
    'src/games/miniRacing.ts',
    'src/games/reactionTap.ts',
    'src/games/airHockey.ts',
    'src/games/classicBoard.ts',
    'src/games/bombTag.ts',
    'src/games/fallingFloor.ts',
    'src/games/sequenceMaster.ts',
    'src/games/mazeEscape.ts',
    'src/games/territoryRush.ts',
    'src/games/tugMasters.ts',
    'src/games/laserLab.ts',
    'src/games/invisiblePath.ts',
    'src/games/penaltyPanic.ts',
    'src/games/miniFootball.ts',
    'src/games/miniCricket.ts',
    'src/games/bullseyeBattle.ts',
    'src/games/diamondHeist.ts',
    'src/games/copsVsRobbers.ts',
    'src/games/miniGolf.ts',
    'src/games/towerTrouble.ts',
    'src/games/spinClash.ts',
    'src/games/targetFrenzy.ts',
    'src/games/stonePaperScissors.ts',
    'src/games/flappyChallenge.ts',
    'src/games/registry.ts',
  ],
  { stdio: 'inherit' }
);

const { GAMES, GAME_ENGINES } = require(path.join(outDir, 'games', 'registry.js'));
const { EMPTY_INPUT } = require(path.join(outDir, 'types.js'));

function runSim(gameId, activePlayers, variant) {
  const engine = GAME_ENGINES[gameId];
  let state = engine.createInitialState({
    activePlayers,
    variant,
    seed: 42 + activePlayers.length,
  });

  const dt = 1 / 60;
  let ticks = 0;
  const maxTicks = 60 * 300; // up to 300s simulated game time for score-to-win games

  while (ticks < maxTicks) {
    const inputs = {
      0: EMPTY_INPUT(),
      1: EMPTY_INPUT(),
      2: EMPTY_INPUT(),
      3: EMPTY_INPUT(),
    };
    for (const pid of activePlayers) {
      inputs[pid] = engine.computeBotInput(state, pid, ticks * dt);
    }
    state = engine.step(state, dt, inputs);
    ticks++;
    if (engine.getResult(state)) break;
  }

  const hud = engine.getHud(state);
  const result = engine.getResult(state);
  if (!result) {
    throw new Error(`${gameId} (${activePlayers.length}P${variant ? `/${variant}` : ''}) did not finish!`);
  }
  if (!hud || hud.entries.length !== activePlayers.length) {
    throw new Error(`${gameId} HUD mismatch`);
  }
  console.log(
    `PASS ${gameId}${variant ? `(${variant})` : ''} ${activePlayers.length}P -> ${result.summary} | winners=${result.winnerIds.join(',')} | ${(ticks / 60).toFixed(1)}s`
  );
}

try {
  for (const g of GAMES) {
    for (const count of [2, 3, 4]) {
      // Tug Masters strictly supports 2P (1v1) and 4P (2v2); 3P is disabled
      if (
        (g.id === 'tug_masters' ||
          g.id === 'penalty_panic' ||
          g.id === 'mini_football' ||
          g.id === 'mini_cricket' ||
          g.id === 'cops_vs_robbers') &&
        count === 3
      )
        continue;
      const players = Array.from({ length: count }, (_, i) => i);
      if (g.id === 'classic_board') {
        runSim(g.id, players, 'tictactoe');
        runSim(g.id, players, 'memory');
      } else {
        runSim(g.id, players);
      }
    }
  }
  console.log('\nAll 47 mini-game simulation runs passed!');
} finally {
  fs.rmSync(outDir, { recursive: true, force: true });
}
