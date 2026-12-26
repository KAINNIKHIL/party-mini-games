import { GameId } from '../types';

/**
 * Exact supported player counts per mini-game (single source of truth).
 * - Equal-team / equal-turn games support [2, 4] only.
 * - All other games support [2, 3, 4]. None run meaningfully as 1-player online matches.
 */
const TWO_OR_FOUR: readonly number[] = [2, 4];
const TWO_TO_FOUR: readonly number[] = [2, 3, 4];

export const GAME_SUPPORTED_PLAYERS: Record<GameId, readonly number[]> = {
  tank_battle: TWO_TO_FOUR,
  sumo_push: TWO_TO_FOUR,
  tron_cycles: TWO_TO_FOUR,
  mini_racing: TWO_TO_FOUR,
  reaction_tap: TWO_TO_FOUR,
  air_hockey: TWO_TO_FOUR,
  classic_board: TWO_TO_FOUR,
  bomb_tag: TWO_TO_FOUR,
  falling_floor: TWO_TO_FOUR,
  sequence_master: TWO_TO_FOUR,
  maze_escape: TWO_TO_FOUR,
  territory_rush: TWO_TO_FOUR,
  tug_masters: TWO_OR_FOUR,
  laser_lab: TWO_TO_FOUR,
  invisible_path: TWO_TO_FOUR,
  penalty_panic: TWO_OR_FOUR,
  mini_football: TWO_OR_FOUR,
  mini_cricket: TWO_OR_FOUR,
  bullseye_battle: TWO_TO_FOUR,
  diamond_heist: TWO_TO_FOUR,
  cops_vs_robbers: TWO_OR_FOUR,
  mini_golf: TWO_TO_FOUR,
  tower_trouble: TWO_TO_FOUR,
  spin_clash: TWO_TO_FOUR,
  target_frenzy: TWO_TO_FOUR,
  stone_paper_scissors: TWO_TO_FOUR,
  flappy_challenge: TWO_TO_FOUR,
};

/**
 * Every engine in src/games/ implements functional computeBotInput() AI.
 * If a future game lacks bot AI, mark it false here to disable online bots for it.
 */
export const GAME_BOT_SUPPORT: Record<GameId, boolean> = {
  tank_battle: true,
  sumo_push: true,
  tron_cycles: true,
  mini_racing: true,
  reaction_tap: true,
  air_hockey: true,
  classic_board: true,
  bomb_tag: true,
  falling_floor: true,
  sequence_master: true,
  maze_escape: true,
  territory_rush: true,
  tug_masters: true,
  laser_lab: true,
  invisible_path: true,
  penalty_panic: true,
  mini_football: true,
  mini_cricket: true,
  bullseye_battle: true,
  diamond_heist: true,
  cops_vs_robbers: true,
  mini_golf: true,
  tower_trouble: true,
  spin_clash: true,
  target_frenzy: true,
  stone_paper_scissors: true,
  flappy_challenge: true,
};

export function getSupportedPlayerCounts(gameId: GameId): readonly number[] {
  return GAME_SUPPORTED_PLAYERS[gameId] ?? TWO_TO_FOUR;
}

export function isPlayerCountSupported(gameId: GameId, count: number): boolean {
  return getSupportedPlayerCounts(gameId).includes(count);
}

export function getPlayerCountRequirementLabel(gameId: GameId): string {
  const counts = getSupportedPlayerCounts(gameId);
  if (counts.length === 2 && counts[0] === 2 && counts[1] === 4) {
    return 'Requires 2 or 4 players';
  }
  return 'Requires 2–4 players';
}

export function getShortRequirementBadge(gameId: GameId): string {
  const counts = getSupportedPlayerCounts(gameId);
  if (counts.length === 2 && counts[0] === 2 && counts[1] === 4) {
    return '2P / 4P ONLY';
  }
  return '2–4 PLAYERS';
}

export function supportsOnlineBots(gameId: GameId): boolean {
  return Boolean(GAME_BOT_SUPPORT[gameId]);
}
