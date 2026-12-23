import { BoardVariant, EMPTY_INPUT, GameConfig, GameEngine, GameInput, PlayerId, RoundResult } from '../types';
import { mulberry32 } from './utils';

export type MemoryTurnPhase =
  | 'pick_first'
  | 'pick_second'
  | 'resolving_match'
  | 'resolving_mismatch';

export interface MemoryCard {
  /** Stable unique card identifier preserved across rendering & shuffles */
  id: string;
  /** Pair group identifier (0..7) */
  pairId: number;
  /** Current board position (0..15) */
  index: number;
  symbol: string;
  color: string;
  matchedBy: PlayerId | null;
  revealed: boolean;
}

export interface ClassicBoardState {
  variant: BoardVariant;
  activePlayers: PlayerId[];
  currentTurnIdx: number;
  scores: Record<number, number>;
  elapsed: number;
  finished: boolean;
  // Tic-Tac-Toe
  gridSize: number;
  winLength: number;
  board: (PlayerId | null)[];
  winningLine: number[];
  winnerId: PlayerId | null;
  isDraw: boolean;
  // Memory Match
  cards: MemoryCard[];
  flippedCardIds: string[];
  turnPhase: MemoryTurnPhase;
  /** Exact number of distinct cards flipped in the current turn (strictly 0, 1, or 2) */
  turnCardCount: number;
  turnSeq: number;
  resolveTimer: number;
  botThinkTimer: number;
  /** Tracks which (turnSeq, cardSlot) the AI already picked to guarantee zero duplicate picks */
  lastBotPickKey: string;
  /** Maps stable cardId -> symbol remembered after reveal */
  botMemory: Record<string, string>;
  /** Status label for crisp UI feedback */
  statusText?: string;
}

const MEMORY_SYMBOLS = [
  { pairId: 0, symbol: '★', color: '#FFBE0B' },
  { pairId: 1, symbol: '♥', color: '#FF5A5F' },
  { pairId: 2, symbol: '◆', color: '#2E86FF' },
  { pairId: 3, symbol: '♣', color: '#22C55E' },
  { pairId: 4, symbol: '▲', color: '#FF7F50' },
  { pairId: 5, symbol: '●', color: '#8B5CF6' },
  { pairId: 6, symbol: '■', color: '#06B6D4' },
  { pairId: 7, symbol: '♪', color: '#EC4899' },
];

function findWinningLine(
  board: (PlayerId | null)[],
  size: number,
  winLen: number
): { winner: PlayerId; line: number[] } | null {
  const dirs = [
    [1, 0],
    [0, 1],
    [1, 1],
    [1, -1],
  ];
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      const owner = board[r * size + c];
      if (owner === null) continue;
      for (const [dr, dc] of dirs) {
        const line: number[] = [r * size + c];
        let ok = true;
        for (let k = 1; k < winLen; k++) {
          const nr = r + dr * k;
          const nc = c + dc * k;
          if (nr < 0 || nr >= size || nc < 0 || nc >= size || board[nr * size + nc] !== owner) {
            ok = false;
            break;
          }
          line.push(nr * size + nc);
        }
        if (ok) return { winner: owner, line };
      }
    }
  }
  return null;
}

function buildShuffledCards(seed: number): MemoryCard[] {
  const rng = mulberry32(seed >>> 0);
  const rawDeck = MEMORY_SYMBOLS.flatMap((s) => [
    { id: `pair_${s.pairId}_a`, pairId: s.pairId, symbol: s.symbol, color: s.color },
    { id: `pair_${s.pairId}_b`, pairId: s.pairId, symbol: s.symbol, color: s.color },
  ]);

  // Unbiased Fisher-Yates shuffle preserving every card's unique id & pairId
  for (let i = rawDeck.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = rawDeck[i];
    rawDeck[i] = rawDeck[j];
    rawDeck[j] = tmp;
  }

  return rawDeck.map((item, index) => ({
    id: item.id,
    pairId: item.pairId,
    index,
    symbol: item.symbol,
    color: item.color,
    matchedBy: null,
    revealed: false,
  }));
}

export const classicBoardEngine: GameEngine<ClassicBoardState> = {
  id: 'classic_board',

  createInitialState(config: GameConfig): ClassicBoardState {
    const variant: BoardVariant = config.variant ?? 'tictactoe';
    const gridSize = 3;
    const winLength = 3;
    const scores: Record<number, number> = {};
    for (const id of config.activePlayers) scores[id] = 0;

    return {
      variant,
      activePlayers: [...config.activePlayers],
      currentTurnIdx: 0,
      scores,
      elapsed: 0,
      finished: false,
      gridSize,
      winLength,
      board: Array(gridSize * gridSize).fill(null),
      winningLine: [],
      winnerId: null,
      isDraw: false,
      cards: buildShuffledCards(config.seed ?? Date.now()),
      flippedCardIds: [],
      turnPhase: 'pick_first',
      turnCardCount: 0,
      turnSeq: 1,
      resolveTimer: 0,
      botThinkTimer: 0.55,
      lastBotPickKey: '',
      botMemory: {},
      statusText: undefined,
    };
  },

  step(state: ClassicBoardState, dt: number, inputs: Record<PlayerId, GameInput>): ClassicBoardState {
    if (state.finished) return state;

    const currentPlayer = state.activePlayers[state.currentTurnIdx];
    const next: ClassicBoardState = {
      ...state,
      elapsed: state.elapsed + dt,
      scores: { ...state.scores },
      board: [...state.board],
      cards: state.cards.map((c) => ({ ...c })),
      flippedCardIds: [...state.flippedCardIds],
      botThinkTimer: Math.max(0, state.botThinkTimer - dt),
      botMemory: { ...state.botMemory },
    };

    if (next.variant === 'tictactoe') {
      const tapCell = inputs[currentPlayer]?.gridTap;
      if (tapCell !== null && tapCell !== undefined && tapCell >= 0 && tapCell < next.board.length) {
        if (next.board[tapCell] === null) {
          next.board[tapCell] = currentPlayer;
          const found = findWinningLine(next.board, next.gridSize, next.winLength);
          if (found) {
            next.winnerId = found.winner;
            next.winningLine = found.line;
            next.scores[found.winner] = 1;
            next.finished = true;
          } else if (next.board.every((c) => c !== null)) {
            next.isDraw = true;
            next.finished = true;
          } else {
            const tttCount = Math.min(2, next.activePlayers.length);
            next.currentTurnIdx = (next.currentTurnIdx + 1) % tttCount;
            next.turnSeq += 1;
            next.botThinkTimer = 0.5;
          }
        }
      }
      return next;
    }

    // Memory Match: block ALL flips during match/mismatch resolution delay
    if (next.turnPhase === 'resolving_match' || next.turnPhase === 'resolving_mismatch') {
      next.resolveTimer = Math.max(0, next.resolveTimer - dt);
      if (next.resolveTimer <= 0) {
        const wasMatch = next.turnPhase === 'resolving_match';
        if (!wasMatch) {
          for (const cardId of next.flippedCardIds) {
            const c = next.cards.find((item) => item.id === cardId);
            if (c && c.matchedBy === null) {
              c.revealed = false;
            }
          }
        }

        next.flippedCardIds = [];
        next.turnCardCount = 0;
        next.statusText = undefined;

        if (next.cards.every((c) => c.matchedBy !== null)) {
          next.finished = true;
        } else {
          // On a match, player keeps turn cleanly starting from pick_first (0/2 cards).
          // On a mismatch, turn switches cleanly to the next player starting from pick_first (0/2 cards).
          if (!wasMatch) {
            next.currentTurnIdx = (next.currentTurnIdx + 1) % next.activePlayers.length;
          }
          next.turnPhase = 'pick_first';
          next.turnSeq += 1;
          next.botThinkTimer = 0.55;
        }
      }
      return next;
    }

    // Strictly accept 1 distinct unrevealed, unmatched card during pick_first / pick_second
    const tapCell = inputs[currentPlayer]?.gridTap;
    if (
      tapCell !== null &&
      tapCell !== undefined &&
      tapCell >= 0 &&
      tapCell < next.cards.length &&
      next.turnCardCount < 2 &&
      next.flippedCardIds.length < 2
    ) {
      const card = next.cards.find((c) => c.index === tapCell);
      if (
        card &&
        !card.revealed &&
        card.matchedBy === null &&
        !next.flippedCardIds.includes(card.id)
      ) {
        card.revealed = true;
        next.botMemory[card.id] = card.symbol;
        next.flippedCardIds.push(card.id);
        next.turnCardCount += 1;
        next.lastBotPickKey = `${next.turnSeq}:${next.turnCardCount - 1}`;

        if (next.turnCardCount === 1) {
          next.turnPhase = 'pick_second';
          next.botThinkTimer = 0.5;
          next.statusText = undefined;
        } else if (next.turnCardCount === 2) {
          const [idA, idB] = next.flippedCardIds;
          const cardA = next.cards.find((c) => c.id === idA);
          const cardB = next.cards.find((c) => c.id === idB);

          if (cardA && cardB && cardA.pairId === cardB.pairId && cardA.id !== cardB.id) {
            cardA.matchedBy = currentPlayer;
            cardB.matchedBy = currentPlayer;
            next.scores[currentPlayer] = (next.scores[currentPlayer] ?? 0) + 1;
            next.turnPhase = 'resolving_match';
            next.resolveTimer = 0.65;
            next.statusText = `P${currentPlayer + 1} MATCH! +1`;
          } else {
            next.turnPhase = 'resolving_mismatch';
            next.resolveTimer = 0.85;
            next.statusText = 'NO MATCH';
          }
          next.botThinkTimer = 0.9;
        }
      }
    }

    return next;
  },

  computeBotInput(state: ClassicBoardState, playerId: PlayerId): GameInput {
    const currentPlayer = state.activePlayers[state.currentTurnIdx];
    if (
      state.finished ||
      currentPlayer !== playerId ||
      state.botThinkTimer > 0 ||
      state.resolveTimer > 0
    ) {
      return EMPTY_INPUT();
    }

    if (state.variant === 'tictactoe') {
      const empty = state.board
        .map((val, idx) => (val === null ? idx : -1))
        .filter((i) => i >= 0);
      if (empty.length === 0) return EMPTY_INPUT();

      for (const idx of empty) {
        const test = [...state.board];
        test[idx] = playerId;
        if (findWinningLine(test, state.gridSize, state.winLength)) {
          return { ...EMPTY_INPUT(), gridTap: idx };
        }
      }
      for (const opp of state.activePlayers.slice(0, 2)) {
        if (opp === playerId) continue;
        for (const idx of empty) {
          const test = [...state.board];
          test[idx] = opp;
          if (findWinningLine(test, state.gridSize, state.winLength)) {
            return { ...EMPTY_INPUT(), gridTap: idx };
          }
        }
      }
      const center = Math.floor(state.board.length / 2);
      const pick = empty.includes(center)
        ? center
        : empty[Math.floor((state.elapsed * 13 + playerId * 7) % empty.length)];
      return { ...EMPTY_INPUT(), gridTap: pick };
    }

    // Memory Match AI: strictly one pick per (turnSeq, turnCardCount) slot, never > 2 cards/turn
    if (
      state.turnCardCount >= 2 ||
      state.flippedCardIds.length >= 2 ||
      (state.turnPhase !== 'pick_first' && state.turnPhase !== 'pick_second')
    ) {
      return EMPTY_INPUT();
    }

    const pickKey = `${state.turnSeq}:${state.turnCardCount}`;
    if (state.lastBotPickKey === pickKey) {
      return EMPTY_INPUT();
    }

    const available = state.cards.filter(
      (c) =>
        !c.revealed &&
        c.matchedBy === null &&
        !state.flippedCardIds.includes(c.id)
    );
    if (available.length === 0) return EMPTY_INPUT();
    // Never start a new 2-card turn if fewer than 2 unmatched cards remain
    if (state.turnPhase === 'pick_first' && available.length < 2) {
      return EMPTY_INPUT();
    }

    if (state.turnPhase === 'pick_second' && state.flippedCardIds.length === 1) {
      const openCard = state.cards.find((c) => c.id === state.flippedCardIds[0]);
      if (openCard) {
        const rememberedMatch = available.find(
          (c) => state.botMemory[c.id] === openCard.symbol && c.id !== openCard.id
        );
        if (rememberedMatch) {
          return { ...EMPTY_INPUT(), gridTap: rememberedMatch.index };
        }
      }
    } else if (state.turnPhase === 'pick_first') {
      const seenBySym = new Map<string, MemoryCard[]>();
      for (const c of available) {
        const sym = state.botMemory[c.id];
        if (!sym) continue;
        const list = seenBySym.get(sym) ?? [];
        list.push(c);
        seenBySym.set(sym, list);
        if (list.length >= 2) {
          return { ...EMPTY_INPUT(), gridTap: list[0].index };
        }
      }
      const unseen = available.filter((c) => !state.botMemory[c.id]);
      if (unseen.length > 0) {
        const pick = unseen[Math.floor((state.elapsed * 11 + playerId * 3) % unseen.length)];
        return { ...EMPTY_INPUT(), gridTap: pick.index };
      }
    }

    const pick = available[Math.floor((state.elapsed * 17 + playerId * 5) % available.length)];
    return { ...EMPTY_INPUT(), gridTap: pick.index };
  },

  getHud(state: ClassicBoardState) {
    const turnId = state.activePlayers[state.currentTurnIdx];
    const modeLabel = state.variant === 'tictactoe' ? '3×3 X vs O' : 'MEMORY';
    return {
      timerText: modeLabel,
      bannerText: undefined,
      entries: state.activePlayers.map((id, idx) => ({
        playerId: id,
        value:
          state.variant === 'tictactoe'
            ? id === state.winnerId
              ? 'WIN!'
              : idx === 0
              ? 'X'
              : idx === 1
              ? 'O'
              : 'WAIT'
            : `${state.scores[id] ?? 0} pairs`,
        alive: state.variant !== 'tictactoe' || idx < 2,
        highlight: id === turnId && !state.finished,
      })),
    };
  },

  getResult(state: ClassicBoardState): RoundResult | null {
    if (!state.finished) return null;

    if (state.variant === 'tictactoe') {
      const stats: Record<number, string> = {};
      for (const id of state.activePlayers) {
        stats[id] = state.isDraw ? 'Draw' : id === state.winnerId ? 'Winner!' : 'Runner-up';
      }
      const rankings =
        state.winnerId !== null
          ? [state.winnerId, ...state.activePlayers.filter((id) => id !== state.winnerId)]
          : [...state.activePlayers];
      return {
        winnerIds: state.winnerId !== null ? [state.winnerId] : [...state.activePlayers],
        rankings,
        summary: state.isDraw ? "It's a tie!" : '3 in a row!',
        statLabel: 'Board',
        stats,
      };
    }

    const sorted = [...state.activePlayers].sort(
      (a, b) => (state.scores[b] ?? 0) - (state.scores[a] ?? 0)
    );
    const top = state.scores[sorted[0]] ?? 0;
    const winners = sorted.filter((id) => (state.scores[id] ?? 0) === top);
    const stats: Record<number, string> = {};
    for (const id of state.activePlayers) {
      stats[id] = `${state.scores[id] ?? 0} pairs`;
    }
    return {
      winnerIds: winners,
      rankings: sorted,
      summary: winners.length === 1 ? 'Memory master!' : 'Shared victory!',
      statLabel: 'Pairs',
      stats,
    };
  },
};
