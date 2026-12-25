import { EMPTY_INPUT, GameConfig, GameEngine, GameInput, PlayerId, RoundResult } from '../types';
import { mulberry32 } from './utils';

export type PenaltyPhase = 'keeper_pick' | 'striker_pick' | 'kick_anim';

export interface PenaltyKick {
  strikerId: PlayerId;
  keeperId: PlayerId;
}

export interface PenaltyPlayer {
  id: PlayerId;
  goals: number;
  saves: number;
  shotsTaken: number;
  savesAttempted: number;
  score: number;
}

export interface PenaltyPanicState {
  activePlayers: PlayerId[];
  players: PenaltyPlayer[];
  schedule: PenaltyKick[];
  kickIndex: number;
  kickNumber: number;
  winScore: number;
  phase: PenaltyPhase;
  /** Index inside activePlayers of whoever is expected to tap next (keeper or striker) */
  currentTurnIdx: number;
  keeperChoice: number | null;
  strikerChoice: number | null;
  lastOutcome: 'GOAL!' | 'SAVED!' | null;
  animTimer: number;
  elapsed: number;
  /** Incremented whenever a pick or kick resolution happens so online snapshots flush immediately */
  turnSeq: number;
  finished: boolean;
  rngState: number;
}

export const PENALTY_ZONES = 6; // 3 cols x 2 rows
export const PENALTY_WIN_SCORE = 10;
export const PENALTY_KICK_ANIM_DURATION = 0.95;
const KICK_ANIM_DURATION = PENALTY_KICK_ANIM_DURATION;

/**
 * Penalty Panic requires 2 or 4 players so every player gets an equal number
 * of turns as both striker and goalkeeper (3-player mode is disabled).
 */
export function isValidPenaltyPlayerCount(count: number): boolean {
  return count === 2 || count === 4;
}

export function buildPenaltySchedule(activePlayers: PlayerId[]): PenaltyKick[] {
  if (activePlayers.length === 2) {
    const [p0, p1] = activePlayers;
    // 2 shots + 2 keeper turns each
    return [
      { strikerId: p0, keeperId: p1 },
      { strikerId: p1, keeperId: p0 },
      { strikerId: p0, keeperId: p1 },
      { strikerId: p1, keeperId: p0 },
    ];
  }
  const [p0, p1, p2, p3] = activePlayers;
  // 8 kicks total: every player gets exactly 2 turns as striker & 2 turns as goalkeeper
  return [
    { strikerId: p0, keeperId: p1 },
    { strikerId: p1, keeperId: p2 },
    { strikerId: p2, keeperId: p3 },
    { strikerId: p3, keeperId: p0 },
    { strikerId: p0, keeperId: p2 },
    { strikerId: p2, keeperId: p0 },
    { strikerId: p1, keeperId: p3 },
    { strikerId: p3, keeperId: p1 },
  ];
}

/**
 * Redacts the secret keeper dive zone during 'striker_pick' so online strikers
 * cannot inspect the keeper's choice over WebSocket snapshots.
 */
export function sanitizePenaltyPanicForViewer(
  state: PenaltyPanicState,
  viewerPlayerId: PlayerId
): PenaltyPanicState {
  if (state.phase === 'striker_pick') {
    const cur = state.schedule[state.kickIndex];
    if (cur && viewerPlayerId !== cur.keeperId) {
      return {
        ...state,
        keeperChoice: null,
      };
    }
  }
  return state;
}

function getTurnIdx(activePlayers: PlayerId[], playerId: PlayerId): number {
  const idx = activePlayers.indexOf(playerId);
  return idx >= 0 ? idx : 0;
}

export const penaltyPanicEngine: GameEngine<PenaltyPanicState> = {
  id: 'penalty_panic',

  createInitialState(config: GameConfig): PenaltyPanicState {
    if (!isValidPenaltyPlayerCount(config.activePlayers.length)) {
      throw new Error(
        `Penalty Panic requires 2 or 4 players; ${config.activePlayers.length}-player mode is disabled.`
      );
    }

    const activePlayers = [...config.activePlayers];
    const schedule = buildPenaltySchedule(activePlayers);
    const players: PenaltyPlayer[] = activePlayers.map((id) => ({
      id,
      goals: 0,
      saves: 0,
      shotsTaken: 0,
      savesAttempted: 0,
      score: 0,
    }));

    return {
      activePlayers,
      players,
      schedule,
      kickIndex: 0,
      kickNumber: 1,
      winScore: PENALTY_WIN_SCORE,
      phase: 'keeper_pick',
      currentTurnIdx: getTurnIdx(activePlayers, schedule[0].keeperId),
      keeperChoice: null,
      strikerChoice: null,
      lastOutcome: null,
      animTimer: 0,
      elapsed: 0,
      turnSeq: 0,
      finished: false,
      rngState: (config.seed ?? Date.now()) >>> 0,
    };
  },

  step(
    state: PenaltyPanicState,
    dt: number,
    inputs: Record<PlayerId, GameInput>
  ): PenaltyPanicState {
    if (state.finished) return state;

    const elapsed = state.elapsed + dt;
    const kick = state.schedule[state.kickIndex];
    if (!kick) {
      return { ...state, elapsed, finished: true };
    }

    if (state.phase === 'kick_anim') {
      const animTimer = state.animTimer - dt;
      if (animTimer > 0) {
        return { ...state, elapsed, animTimer };
      }

      const reachedTarget = state.players.some((p) => p.score >= state.winScore);
      if (reachedTarget) {
        return {
          ...state,
          elapsed,
          animTimer: 0,
          turnSeq: state.turnSeq + 1,
          finished: true,
        };
      }

      const nextKickIndex = (state.kickIndex + 1) % state.schedule.length;
      const nextKick = state.schedule[nextKickIndex];
      return {
        ...state,
        elapsed,
        kickIndex: nextKickIndex,
        kickNumber: state.kickNumber + 1,
        phase: 'keeper_pick',
        currentTurnIdx: getTurnIdx(state.activePlayers, nextKick.keeperId),
        keeperChoice: null,
        strikerChoice: null,
        lastOutcome: null,
        animTimer: 0,
        turnSeq: state.turnSeq + 1,
      };
    }

    if (state.phase === 'keeper_pick') {
      const inp = inputs[kick.keeperId] ?? EMPTY_INPUT();
      const zone = inp.gridTap;
      if (zone === null || !Number.isInteger(zone) || zone < 0 || zone >= PENALTY_ZONES) {
        return { ...state, elapsed };
      }
      return {
        ...state,
        elapsed,
        keeperChoice: zone,
        phase: 'striker_pick',
        currentTurnIdx: getTurnIdx(state.activePlayers, kick.strikerId),
        turnSeq: state.turnSeq + 1,
      };
    }

    // phase === 'striker_pick'
    const inp = inputs[kick.strikerId] ?? EMPTY_INPUT();
    const zone = inp.gridTap;
    if (zone === null || !Number.isInteger(zone) || zone < 0 || zone >= PENALTY_ZONES) {
      return { ...state, elapsed };
    }

    const saved = zone === state.keeperChoice;
    const players = state.players.map((p) => {
      if (p.id === kick.strikerId) {
        return {
          ...p,
          shotsTaken: p.shotsTaken + 1,
          goals: p.goals + (saved ? 0 : 1),
          score: p.score + (saved ? 0 : 1),
        };
      }
      if (p.id === kick.keeperId) {
        return {
          ...p,
          savesAttempted: p.savesAttempted + 1,
          saves: p.saves + (saved ? 1 : 0),
          score: p.score + (saved ? 1 : 0),
        };
      }
      return p;
    });

    return {
      ...state,
      elapsed,
      players,
      strikerChoice: zone,
      lastOutcome: saved ? 'SAVED!' : 'GOAL!',
      phase: 'kick_anim',
      animTimer: KICK_ANIM_DURATION,
      turnSeq: state.turnSeq + 1,
    };
  },

  computeBotInput(state: PenaltyPanicState, playerId: PlayerId): GameInput {
    if (state.finished || state.phase === 'kick_anim') return EMPTY_INPUT();
    const kick = state.schedule[state.kickIndex];
    if (!kick) return EMPTY_INPUT();

    const isMyTurn =
      (state.phase === 'keeper_pick' && playerId === kick.keeperId) ||
      (state.phase === 'striker_pick' && playerId === kick.strikerId);
    if (!isMyTurn) return EMPTY_INPUT();

    // Small delay feel so picks aren't invisible instant jumps during bot turns
    const rng = mulberry32(
      (state.rngState ^ ((state.kickIndex + 1) * 4099) ^ (playerId * 257) ^ Math.floor(state.elapsed * 30)) >>> 0
    );
    if (rng() > 0.25) return EMPTY_INPUT();

    const pick = Math.floor(rng() * PENALTY_ZONES);
    return {
      ...EMPTY_INPUT(),
      gridTap: pick,
    };
  },

  getHud(state: PenaltyPanicState) {
    const kick = state.schedule[state.kickIndex];
    const activeTurnId =
      kick && state.phase === 'keeper_pick'
        ? kick.keeperId
        : kick && state.phase === 'striker_pick'
        ? kick.strikerId
        : null;

    let bannerText: string | undefined;
    if (!state.finished) {
      if (state.phase === 'kick_anim' && state.lastOutcome) {
        bannerText = state.lastOutcome;
      } else if (state.phase === 'keeper_pick' && kick) {
        bannerText = `P${kick.keeperId + 1} DIVE (SECRET)`;
      } else if (state.phase === 'striker_pick' && kick) {
        bannerText = `P${kick.strikerId + 1} SHOOT!`;
      }
    }

    return {
      timerText: `K${state.kickNumber} · TO ${state.winScore}`,
      bannerText,
      entries: state.players.map((p) => ({
        playerId: p.id,
        value: `${p.score}/${state.winScore}`,
        badge: `${p.goals}G/${p.saves}S`,
        alive: true,
        highlight: p.id === activeTurnId,
      })),
    };
  },

  getResult(state: PenaltyPanicState): RoundResult | null {
    if (!state.finished) return null;
    const sorted = [...state.players].sort(
      (a, b) => b.score - a.score || b.goals - a.goals || b.saves - a.saves || a.id - b.id
    );
    const topScore = sorted[0].score;
    const winnerIds = sorted.filter((p) => p.score === topScore).map((p) => p.id);
    const stats: Record<number, string> = {};
    for (const p of state.players) {
      stats[p.id] = `${p.score}/${state.winScore}pt · ${p.goals}G ${p.saves}S`;
    }
    return {
      winnerIds,
      rankings: sorted.map((p) => p.id),
      summary:
        winnerIds.length > 1
          ? `Penalty tie at ${topScore}/${state.winScore}!`
          : `First to ${state.winScore} points!`,
      statLabel: `Target ${state.winScore}`,
      stats,
    };
  },
};
