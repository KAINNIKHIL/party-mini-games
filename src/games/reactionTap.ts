import { EMPTY_INPUT, GameConfig, GameEngine, GameInput, PlayerId, RoundResult } from '../types';
import { mulberry32 } from './utils';

export type ReactionPhase = 'wait' | 'fake' | 'go' | 'result';

export interface ReactionPlayer {
  id: PlayerId;
  score: number;
  lockedOut: boolean;
  lastReactionMs: number | null;
  falseStarts: number;
  bestMs: number | null;
}

export interface ReactionState {
  activePlayers: PlayerId[];
  players: ReactionPlayer[];
  phase: ReactionPhase;
  round: number;
  targetScore: number;
  phaseTimer: number;
  goElapsed: number;
  promptColor: string;
  promptLabel: string;
  roundWinner: PlayerId | null;
  elapsed: number;
  rngState: number;
  finished: boolean;
}

const TARGET_SCORE = 5;

function nextRand(state: { rngState: number }): number {
  const fn = mulberry32(state.rngState);
  const v = fn();
  state.rngState = (state.rngState + 1013904223) >>> 0;
  return v;
}

function setupRound(state: ReactionState): void {
  const wait = 1.4 + nextRand(state) * 2.2;
  state.phase = 'wait';
  state.phaseTimer = wait;
  state.goElapsed = 0;
  state.promptColor = '#FFE082';
  state.promptLabel = 'WAIT...';
  state.roundWinner = null;
  for (const p of state.players) {
    p.lockedOut = false;
    p.lastReactionMs = null;
  }
}

export const reactionTapEngine: GameEngine<ReactionState> = {
  id: 'reaction_tap',

  createInitialState(config: GameConfig): ReactionState {
    const state: ReactionState = {
      activePlayers: [...config.activePlayers],
      players: config.activePlayers.map((id) => ({
        id,
        score: 0,
        lockedOut: false,
        lastReactionMs: null,
        falseStarts: 0,
        bestMs: null,
      })),
      phase: 'wait',
      round: 1,
      targetScore: TARGET_SCORE,
      phaseTimer: 2.0,
      goElapsed: 0,
      promptColor: '#FFE082',
      promptLabel: 'WAIT...',
      roundWinner: null,
      elapsed: 0,
      rngState: (config.seed ?? Date.now()) >>> 0,
      finished: false,
    };
    setupRound(state);
    return state;
  },

  step(state: ReactionState, dt: number, inputs: Record<PlayerId, GameInput>): ReactionState {
    if (state.finished) return state;

    const next: ReactionState = {
      ...state,
      elapsed: state.elapsed + dt,
      players: state.players.map((p) => ({ ...p })),
    };

    if (next.phase === 'wait' || next.phase === 'fake') {
      next.phaseTimer -= dt;

      // Early tap -> false start lockout
      for (const p of next.players) {
        const inp = inputs[p.id] ?? EMPTY_INPUT();
        if (!p.lockedOut && (inp.tap || inp.action)) {
          p.lockedOut = true;
          p.falseStarts += 1;
        }
      }

      if (next.phaseTimer <= 0) {
        if (next.phase === 'wait' && next.round >= 2 && nextRand(next) < 0.34) {
          next.phase = 'fake';
          next.phaseTimer = 0.9;
          next.promptColor = '#FF9F68';
          next.promptLabel = 'NOT YET!';
        } else {
          next.phase = 'go';
          next.goElapsed = 0;
          next.promptColor = '#22C55E';
          next.promptLabel = 'TAP NOW!';
        }
      }

      // If everyone locked out, skip round cleanly
      if (next.players.every((p) => p.lockedOut)) {
        next.phase = 'result';
        next.phaseTimer = 1.25;
        next.promptColor = '#FF5D73';
        next.promptLabel = 'ALL TOO EARLY!';
        next.roundWinner = null;
      }
    } else if (next.phase === 'go') {
      next.goElapsed += dt;

      let winner: ReactionPlayer | null = null;
      for (const p of next.players) {
        const inp = inputs[p.id] ?? EMPTY_INPUT();
        if (!p.lockedOut && (inp.tap || inp.action)) {
          const ms = Math.max(1, Math.round(next.goElapsed * 1000));
          p.lastReactionMs = ms;
          if (p.bestMs === null || ms < p.bestMs) p.bestMs = ms;
          winner = p;
          break;
        }
      }

      if (winner) {
        winner.score += 1;
        next.roundWinner = winner.id;
        next.phase = 'result';
        next.phaseTimer = 1.45;
        next.promptColor = '#FFD166';
        next.promptLabel = `${winner.lastReactionMs} ms!`;

        if (winner.score >= next.targetScore) {
          next.finished = true;
        }
      } else if (next.goElapsed > 4.0) {
        next.phase = 'result';
        next.phaseTimer = 1.1;
        next.promptColor = '#CBD5E1';
        next.promptLabel = 'TOO SLOW!';
      }
    } else if (next.phase === 'result') {
      next.phaseTimer -= dt;
      if (next.phaseTimer <= 0) {
        next.round += 1;
        setupRound(next);
      }
    }

    return next;
  },

  computeBotInput(state: ReactionState, playerId: PlayerId, time: number): GameInput {
    const me = state.players.find((p) => p.id === playerId);
    if (!me || me.lockedOut || state.phase !== 'go') return EMPTY_INPUT();

    // Realistic varied reaction time (0.28s - 0.56s)
    const targetDelay = 0.27 + (((playerId * 37 + state.round * 19) % 10) * 0.032);
    const shouldTap = state.goElapsed >= targetDelay && Math.sin(time * 3 + playerId) > -0.9;
    return {
      ...EMPTY_INPUT(),
      tap: shouldTap,
      action: shouldTap,
    };
  },

  getHud(state: ReactionState) {
    return {
      timerText: `R${state.round} · ${state.targetScore}pts`,
      bannerText: state.promptLabel,
      entries: state.players.map((p) => ({
        playerId: p.id,
        value: `${p.score}/${state.targetScore}`,
        badge: p.lockedOut ? 'EARLY!' : p.lastReactionMs ? `${p.lastReactionMs}ms` : undefined,
        alive: !p.lockedOut,
        highlight: state.roundWinner === p.id,
      })),
    };
  },

  getResult(state: ReactionState): RoundResult | null {
    if (!state.finished) return null;
    const sorted = [...state.players].sort((a, b) => {
      if (a.score !== b.score) return b.score - a.score;
      return (a.bestMs ?? 9999) - (b.bestMs ?? 9999);
    });
    const best = sorted[0];
    const winners = sorted.filter((p) => p.score === best.score).map((p) => p.id);
    const stats: Record<number, string> = {};
    for (const p of state.players) {
      stats[p.id] = `${p.score} pts · Best ${p.bestMs ? p.bestMs + 'ms' : '-'}`;
    }

    return {
      winnerIds: winners,
      rankings: sorted.map((p) => p.id),
      summary: 'Lightning reflexes!',
      statLabel: 'Reflexes',
      stats,
    };
  },
};
