import { GAMES, GAME_ENGINES } from '../src/games/registry.ts';
import type { BoardVariant, GameId, GameInput, PlayerId } from '../src/types.ts';
import { EMPTY_INPUT } from '../src/types.ts';

function runSim(gameId: GameId, activePlayers: PlayerId[], variant?: BoardVariant) {
  const engine = GAME_ENGINES[gameId];
  let state = engine.createInitialState({
    activePlayers,
    variant,
    seed: 42 + activePlayers.length,
  });

  const dt = 1 / 60;
  let ticks = 0;
  const maxTicks = 60 * 110; // up to 110s game time

  while (ticks < maxTicks) {
    const inputs: Record<PlayerId, GameInput> = {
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
    throw new Error(`${gameId} (${activePlayers.length}P${variant ? `/${variant}` : ''}) did not finish within ${maxTicks / 60}s!`);
  }
  if (!hud || hud.entries.length !== activePlayers.length) {
    throw new Error(`${gameId} HUD mismatch`);
  }
  console.log(
    `PASS ${gameId}${variant ? `(${variant})` : ''} ${activePlayers.length}P -> ${result.summary} | winners=${result.winnerIds.join(',')} | ticks=${ticks} (${(ticks / 60).toFixed(1)}s)`
  );
}

for (const g of GAMES) {
  for (const count of [2, 3, 4]) {
    const players = Array.from({ length: count }, (_, i) => i) as PlayerId[];
    if (g.id === 'classic_board') {
      runSim(g.id, players, 'tictactoe');
      runSim(g.id, players, 'memory');
    } else {
      runSim(g.id, players);
    }
  }
}
console.log('\nAll 8 mini-games (all variants & player counts) passed simulation!');
