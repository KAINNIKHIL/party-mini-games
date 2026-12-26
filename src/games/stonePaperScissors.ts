import { EMPTY_INPUT, GameConfig, GameEngine, GameInput, PlayerId, RoundResult } from '../types';
import { mulberry32 } from './utils';

export type SpsMove = 'stone' | 'paper' | 'scissors';

export const SPS_MOVES: readonly SpsMove[] = ['stone', 'paper', 'scissors'];
export const SPS_WIN_TARGET = 3; // Best of 5 rounds (first to 3 round wins)
export const SPS_REVEAL_DURATION = 2.0;
export const SPS_PASS_READY_TAP = 99;

export interface SpsPlayer {
  id: PlayerId;
  wins: number;
  choice: SpsMove | null;
  locked: boolean;
  lastRoundWon: boolean;
}

export interface StonePaperScissorsState {
  activePlayers: PlayerId[];
  players: SpsPlayer[];
  roundNumber: number;
  winTarget: number;
  phase: 'pick' | 'reveal';
  revealTimer: number;
  lastWinningMove: SpsMove | null;
  lastWinnerIds: PlayerId[];
  lastBanner: string | null;
  /** Used when 2+ humans share one local device (pass-the-phone privacy) */
  localPassMode: boolean;
  localPassHidden: boolean;
  localActiveHumanId: PlayerId | null;
  koSeq: number;
  elapsed: number;
  finished: boolean;
  rngState: number;
}

export function decodeSpsMove(code: number): SpsMove | null {
  if (code === 0) return 'stone';
  if (code === 1) return 'paper';
  if (code === 2) return 'scissors';
  return null;
}

export function encodeSpsMove(move: SpsMove): number {
  if (move === 'stone') return 0;
  if (move === 'paper') return 1;
  return 2;
}

export function spsMoveLabel(move: SpsMove): string {
  if (move === 'stone') return 'STONE';
  if (move === 'paper') return 'PAPER';
  return 'SCISSORS';
}

export function spsMoveEmoji(move: SpsMove): string {
  if (move === 'stone') return '🪨';
  if (move === 'paper') return '📄';
  return '✂️';
}

/**
 * Resolves 2P, 3P, or 4P Stone Paper Scissors combinations accurately:
 * - Only 1 unique move played -> TIE (no points)
 * - All 3 unique moves played -> TIE (no points)
 * - Exactly 2 unique moves -> classic dominance rule awards +1 to all players who picked the winning move
 */
export function resolveSpsRound(
  entries: Array<{ playerId: PlayerId; move: SpsMove }>
): { winningMove: SpsMove | null; winnerIds: PlayerId[]; label: string } {
  const unique = new Set<SpsMove>(entries.map((e) => e.move));
  if (unique.size !== 2) {
    return {
      winningMove: null,
      winnerIds: [],
      label: unique.size === 3 ? 'TIE! ALL 3 PLAYED' : 'TIE! SAME CHOICE',
    };
  }

  let winningMove: SpsMove;
  if (unique.has('stone') && unique.has('scissors')) winningMove = 'stone';
  else if (unique.has('paper') && unique.has('stone')) winningMove = 'paper';
  else winningMove = 'scissors';

  const winnerIds = entries.filter((e) => e.move === winningMove).map((e) => e.playerId);
  return {
    winningMove,
    winnerIds,
    label: `${spsMoveEmoji(winningMove)} ${spsMoveLabel(winningMove)} WINS!`,
  };
}

/**
 * Hides rivals' secret choices from each online guest until everyone has locked
 * and the phase enters 'reveal' (or finished). Locked status stays visible.
 */
export function sanitizeStonePaperScissorsForViewer(
  state: StonePaperScissorsState,
  viewerPlayerId: PlayerId
): StonePaperScissorsState {
  if (state.phase === 'reveal' || state.finished) return state;
  return {
    ...state,
    players: state.players.map((p) =>
      p.id === viewerPlayerId ? p : { ...p, choice: null }
    ),
  };
}

export const stonePaperScissorsEngine: GameEngine<StonePaperScissorsState> = {
  id: 'stone_paper_scissors',

  createInitialState(config: GameConfig): StonePaperScissorsState {
    const activePlayers = [...config.activePlayers];
    const seed = (config.seed ?? Date.now()) >>> 0;
    const players: SpsPlayer[] = activePlayers.map((id) => ({
      id,
      wins: 0,
      choice: null,
      locked: false,
      lastRoundWon: false,
    }));

    return {
      activePlayers,
      players,
      roundNumber: 1,
      winTarget: SPS_WIN_TARGET,
      phase: 'pick',
      revealTimer: 0,
      lastWinningMove: null,
      lastWinnerIds: [],
      lastBanner: null,
      localPassMode: false,
      localPassHidden: false,
      localActiveHumanId: activePlayers[0] ?? null,
      koSeq: 0,
      elapsed: 0,
      finished: false,
      rngState: seed,
    };
  },

  step(
    state: StonePaperScissorsState,
    dt: number,
    inputs: Record<PlayerId, GameInput>
  ): StonePaperScissorsState {
    if (state.finished) return state;
    const elapsed = state.elapsed + dt;

    if (state.phase === 'reveal') {
      const revealTimer = Math.max(0, state.revealTimer - dt);
      if (revealTimer > 0) {
        return { ...state, elapsed, revealTimer };
      }

      // Check Best-of-5 match completion (first to 3 round wins)
      if (state.players.some((p) => p.wins >= state.winTarget)) {
        return {
          ...state,
          elapsed,
          revealTimer: 0,
          finished: true,
          koSeq: state.koSeq + 1,
        };
      }

      // Next round (ties replay cleanly without advancing wins)
      const isTie = state.lastWinnerIds.length === 0;
      const nextRound = isTie ? state.roundNumber : state.roundNumber + 1;
      return {
        ...state,
        elapsed,
        roundNumber: nextRound,
        phase: 'pick',
        revealTimer: 0,
        lastWinningMove: null,
        lastWinnerIds: [],
        lastBanner: isTie ? 'REMATCH ROUND!' : null,
        localPassHidden: state.localPassMode,
        localActiveHumanId: state.activePlayers[0] ?? null,
        players: state.players.map((p) => ({
          ...p,
          choice: null,
          locked: false,
          lastRoundWon: false,
        })),
        koSeq: state.koSeq + 1,
      };
    }

    // phase === 'pick'
    let players = state.players.map((p) => ({ ...p }));
    let localPassHidden = state.localPassHidden;
    let localActiveHumanId = state.localActiveHumanId;
    let koSeq = state.koSeq;
    let changed = false;

    for (const p of players) {
      const inp = inputs[p.id] ?? EMPTY_INPUT();
      if (inp.gridTap === null) continue;

      if (state.localPassMode && localPassHidden && inp.gridTap === SPS_PASS_READY_TAP) {
        localPassHidden = false;
        changed = true;
        koSeq += 1;
        continue;
      }

      // Prevent changing selection after locking it
      if (p.locked) continue;

      const move = decodeSpsMove(inp.gridTap);
      if (!move) continue;

      p.choice = move;
      p.locked = true;
      changed = true;
      koSeq += 1;

      if (state.localPassMode) {
        const nextUnlocked = players.find((other) => !other.locked && other.id !== p.id);
        if (nextUnlocked) {
          localActiveHumanId = nextUnlocked.id;
          localPassHidden = true;
        } else {
          localPassHidden = false;
        }
      }
    }

    if (!changed) {
      return { ...state, elapsed };
    }

    // Once EVERY player has locked their choice, reveal all choices together!
    const allLocked = players.every((p) => p.locked && p.choice !== null);
    if (!allLocked) {
      return {
        ...state,
        elapsed,
        players,
        localPassHidden,
        localActiveHumanId,
        koSeq,
      };
    }

    const resolution = resolveSpsRound(
      players.map((p) => ({ playerId: p.id, move: p.choice as SpsMove }))
    );
    const winnerSet = new Set<PlayerId>(resolution.winnerIds);
    players = players.map((p) => ({
      ...p,
      wins: winnerSet.has(p.id) ? p.wins + 1 : p.wins,
      lastRoundWon: winnerSet.has(p.id),
    }));

    return {
      ...state,
      elapsed,
      players,
      phase: 'reveal',
      revealTimer: SPS_REVEAL_DURATION,
      lastWinningMove: resolution.winningMove,
      lastWinnerIds: resolution.winnerIds,
      lastBanner: resolution.label,
      localPassHidden: false,
      koSeq: koSeq + 1,
    };
  },

  computeBotInput(state: StonePaperScissorsState, playerId: PlayerId): GameInput {
    if (state.finished || state.phase !== 'pick') return EMPTY_INPUT();
    const me = state.players.find((p) => p.id === playerId);
    if (!me || me.locked) return EMPTY_INPUT();

    const rng = mulberry32(
      (state.rngState ^
        Math.imul(state.roundNumber + 1, 997) ^
        Math.imul(playerId + 1, 313) ^
        Math.imul(state.koSeq + 1, 131) ^
        Math.floor(state.elapsed * 17)) >>>
        0
    );
    // Small stagger so bots don't always lock on the exact same frame
    if (rng() > 0.16) return EMPTY_INPUT();
    const moveIdx = Math.floor(rng() * 3);
    return { ...EMPTY_INPUT(), gridTap: moveIdx };
  },

  getHud(state: StonePaperScissorsState) {
    const lockedCount = state.players.filter((p) => p.locked).length;
    return {
      timerText: `R${state.roundNumber} · BO5`,
      bannerText: state.lastBanner ?? undefined,
      entries: state.players.map((p) => ({
        playerId: p.id,
        value: `${p.wins}/${state.winTarget}`,
        badge:
          state.phase === 'reveal' && p.choice
            ? spsMoveEmoji(p.choice)
            : p.locked
            ? '✓'
            : '...',
        alive: true,
        highlight: state.phase === 'reveal' ? p.lastRoundWon : !p.locked && lockedCount > 0,
      })),
    };
  },

  getResult(state: StonePaperScissorsState): RoundResult | null {
    if (!state.finished) return null;
    const sorted = [...state.players].sort((a, b) => b.wins - a.wins || a.id - b.id);
    const best = sorted[0].wins;
    const winnerIds = sorted.filter((p) => p.wins === best).map((p) => p.id);
    const stats: Record<number, string> = {};
    for (const p of state.players) {
      stats[p.id] = `${p.wins}/${state.winTarget} round wins`;
    }
    return {
      winnerIds,
      rankings: sorted.map((p) => p.id),
      summary:
        winnerIds.length > 1
          ? 'Tie at match point!'
          : `Best of 5 winner!`,
      statLabel: 'Rounds Won',
      stats,
    };
  },
};
