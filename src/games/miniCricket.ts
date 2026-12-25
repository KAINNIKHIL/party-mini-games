import { EMPTY_INPUT, GameConfig, GameEngine, GameInput, PlayerId, RoundResult } from '../types';
import { clamp, mulberry32 } from './utils';

export type CricketTeam = 'A' | 'B';
export type CricketPhase = 'toss' | 'bowl_pick' | 'ball_flight' | 'result_anim' | 'innings_break';
export type CricketDeliveryLine = 0 | 1 | 2; // 0 = Leg/Left, 1 = Straight/Mid, 2 = Off/Right

export interface CricketPlayer {
  id: PlayerId;
  team: CricketTeam;
  runs: number;
  ballsFaced: number;
  wickets: number;
}

export interface MiniCricketState {
  activePlayers: PlayerId[];
  players: CricketPlayer[];
  tossWinner: CricketTeam;
  battingTeam: CricketTeam;
  bowlingTeam: CricketTeam;
  innings: 1 | 2;
  /** 1 over = 6 balls, 2 overs per innings = 12 balls */
  maxBallsPerInnings: number;
  maxWickets: number;
  scoreA: number;
  scoreB: number;
  wicketsA: number;
  wicketsB: number;
  ballsA: number;
  ballsB: number;
  target: number | null;
  phase: CricketPhase;
  phaseTimer: number;
  deliveryLine: CricketDeliveryLine;
  /** Ball progress from bowler (0) to batsman (1) */
  ballProgress: number;
  ballSpeed: number;
  /** Timing meter cursor oscillates / sweeps during delivery */
  timingPos: number;
  batterSwung: boolean;
  lastBallText: string | null;
  lastRuns: number;
  lastWicket: boolean;
  currentTurnIdx: number;
  turnSeq: number;
  elapsed: number;
  winnerTeam: CricketTeam | 'TIE' | null;
  finished: boolean;
  rngState: number;
}

export const CRICKET_OVERS_PER_INNINGS = 2;
export const CRICKET_BALLS_PER_INNINGS = CRICKET_OVERS_PER_INNINGS * 6; // 12 balls
export const CRICKET_SWING_TAP = 99; // encoded gridTap sent by batsman Swing button

export function isValidCricketPlayerCount(count: number): boolean {
  return count === 2 || count === 4;
}

export function getCricketTeam(playerId: PlayerId, activePlayers: PlayerId[]): CricketTeam {
  if (activePlayers.length === 2) {
    return playerId === activePlayers[0] ? 'A' : 'B';
  }
  return playerId === 0 || playerId === 2 ? 'A' : 'B';
}

export function getActiveBatterId(state: MiniCricketState): PlayerId {
  const batters = state.players.filter((p) => p.team === state.battingTeam);
  const balls = state.battingTeam === 'A' ? state.ballsA : state.ballsB;
  return batters[balls % batters.length]?.id ?? state.activePlayers[0];
}

export function getActiveBowlerId(state: MiniCricketState): PlayerId {
  const bowlers = state.players.filter((p) => p.team === state.bowlingTeam);
  const balls = state.battingTeam === 'A' ? state.ballsA : state.ballsB;
  const over = Math.floor(balls / 6);
  return bowlers[over % bowlers.length]?.id ?? state.activePlayers[1] ?? state.activePlayers[0];
}

function getTurnIdx(activePlayers: PlayerId[], playerId: PlayerId): number {
  const i = activePlayers.indexOf(playerId);
  return i >= 0 ? i : 0;
}

function judgeShot(ballProgress: number, lineBonus: number): { runs: number; wicket: boolean; label: string } {
  // Ideal contact window is right around 0.80..0.92
  const diff = Math.abs(ballProgress - 0.86);
  if (diff <= 0.045 + lineBonus) return { runs: 6, wicket: false, label: 'SIX! 6' };
  if (diff <= 0.095 + lineBonus) return { runs: 4, wicket: false, label: 'FOUR! 4' };
  if (diff <= 0.145) return { runs: 3, wicket: false, label: '3 RUNS' };
  if (diff <= 0.21) return { runs: 2, wicket: false, label: '2 RUNS' };
  if (diff <= 0.28) return { runs: 1, wicket: false, label: '1 RUN' };
  if (diff <= 0.37) return { runs: 0, wicket: false, label: 'DOT BALL' };
  return { runs: 0, wicket: true, label: 'OUT! WICKET' };
}

function formatOvers(balls: number): string {
  return `${Math.floor(balls / 6)}.${balls % 6}`;
}

function finishBall(state: MiniCricketState, runs: number, wicket: boolean, label: string): MiniCricketState {
  const batterId = getActiveBatterId(state);
  const bowlerId = getActiveBowlerId(state);
  const players = state.players.map((p) => {
    if (p.id === batterId) {
      return { ...p, runs: p.runs + runs, ballsFaced: p.ballsFaced + 1 };
    }
    if (p.id === bowlerId && wicket) {
      return { ...p, wickets: p.wickets + 1 };
    }
    return p;
  });

  const isTeamA = state.battingTeam === 'A';
  const scoreA = state.scoreA + (isTeamA ? runs : 0);
  const scoreB = state.scoreB + (!isTeamA ? runs : 0);
  const wicketsA = state.wicketsA + (isTeamA && wicket ? 1 : 0);
  const wicketsB = state.wicketsB + (!isTeamA && wicket ? 1 : 0);
  const ballsA = state.ballsA + (isTeamA ? 1 : 0);
  const ballsB = state.ballsB + (!isTeamA ? 1 : 0);

  return {
    ...state,
    players,
    scoreA,
    scoreB,
    wicketsA,
    wicketsB,
    ballsA,
    ballsB,
    phase: 'result_anim',
    phaseTimer: 1.05,
    batterSwung: true,
    lastBallText: label,
    lastRuns: runs,
    lastWicket: wicket,
    turnSeq: state.turnSeq + 1,
  };
}

export const miniCricketEngine: GameEngine<MiniCricketState> = {
  id: 'mini_cricket',

  createInitialState(config: GameConfig): MiniCricketState {
    if (!isValidCricketPlayerCount(config.activePlayers.length)) {
      throw new Error(
        `Mini Cricket Clash requires 2 (1v1) or 4 (2v2) players; ${config.activePlayers.length}-player mode is disabled.`
      );
    }

    const activePlayers = [...config.activePlayers];
    const seed = (config.seed ?? Date.now()) >>> 0;
    const rng = mulberry32(seed);
    const tossWinner: CricketTeam = rng() < 0.5 ? 'A' : 'B';
    const bowlingTeam: CricketTeam = tossWinner === 'A' ? 'B' : 'A';
    const players: CricketPlayer[] = activePlayers.map((id) => ({
      id,
      team: getCricketTeam(id, activePlayers),
      runs: 0,
      ballsFaced: 0,
      wickets: 0,
    }));

    const base: MiniCricketState = {
      activePlayers,
      players,
      tossWinner,
      battingTeam: tossWinner,
      bowlingTeam,
      innings: 1,
      maxBallsPerInnings: CRICKET_BALLS_PER_INNINGS,
      maxWickets: activePlayers.length === 4 ? 2 : 2,
      scoreA: 0,
      scoreB: 0,
      wicketsA: 0,
      wicketsB: 0,
      ballsA: 0,
      ballsB: 0,
      target: null,
      phase: 'toss',
      phaseTimer: 1.4,
      deliveryLine: 1,
      ballProgress: 0,
      ballSpeed: 0.92,
      timingPos: 0,
      batterSwung: false,
      lastBallText: `TEAM ${tossWinner} WON TOSS · BATTING!`,
      lastRuns: 0,
      lastWicket: false,
      currentTurnIdx: 0,
      turnSeq: 0,
      elapsed: 0,
      winnerTeam: null,
      finished: false,
      rngState: seed,
    };
    base.currentTurnIdx = getTurnIdx(activePlayers, getActiveBowlerId(base));
    return base;
  },

  step(state: MiniCricketState, dt: number, inputs: Record<PlayerId, GameInput>): MiniCricketState {
    if (state.finished) return state;
    const elapsed = state.elapsed + dt;

    if (state.phase === 'toss' || state.phase === 'innings_break') {
      const phaseTimer = state.phaseTimer - dt;
      if (phaseTimer > 0) return { ...state, elapsed, phaseTimer };
      const next: MiniCricketState = {
        ...state,
        elapsed,
        phase: 'bowl_pick',
        phaseTimer: 0,
        ballProgress: 0,
        timingPos: 0,
        batterSwung: false,
        lastBallText: null,
        turnSeq: state.turnSeq + 1,
      };
      next.currentTurnIdx = getTurnIdx(next.activePlayers, getActiveBowlerId(next));
      return next;
    }

    if (state.phase === 'result_anim') {
      const phaseTimer = state.phaseTimer - dt;
      if (phaseTimer > 0) return { ...state, elapsed, phaseTimer };

      const batScore = state.battingTeam === 'A' ? state.scoreA : state.scoreB;
      const batWickets = state.battingTeam === 'A' ? state.wicketsA : state.wicketsB;
      const batBalls = state.battingTeam === 'A' ? state.ballsA : state.ballsB;

      // Second innings chase succeeded!
      if (state.innings === 2 && state.target !== null && batScore >= state.target) {
        return {
          ...state,
          elapsed,
          phaseTimer: 0,
          winnerTeam: state.battingTeam,
          finished: true,
          turnSeq: state.turnSeq + 1,
        };
      }

      const inningsEnded = batBalls >= state.maxBallsPerInnings || batWickets >= state.maxWickets;
      if (inningsEnded) {
        if (state.innings === 1) {
          const nextBat = state.bowlingTeam;
          const nextBowl = state.battingTeam;
          const target = batScore + 1;
          const next: MiniCricketState = {
            ...state,
            elapsed,
            battingTeam: nextBat,
            bowlingTeam: nextBowl,
            innings: 2,
            target,
            phase: 'innings_break',
            phaseTimer: 1.5,
            ballProgress: 0,
            timingPos: 0,
            batterSwung: false,
            lastBallText: `INNINGS OVER · TARGET ${target}!`,
            turnSeq: state.turnSeq + 1,
          };
          next.currentTurnIdx = getTurnIdx(next.activePlayers, getActiveBowlerId(next));
          return next;
        }

        // Match finished after innings 2!
        const winnerTeam: CricketTeam | 'TIE' =
          state.scoreA > state.scoreB ? 'A' : state.scoreB > state.scoreA ? 'B' : 'TIE';
        return {
          ...state,
          elapsed,
          phaseTimer: 0,
          winnerTeam,
          finished: true,
          turnSeq: state.turnSeq + 1,
        };
      }

      const next: MiniCricketState = {
        ...state,
        elapsed,
        phase: 'bowl_pick',
        phaseTimer: 0,
        ballProgress: 0,
        timingPos: 0,
        batterSwung: false,
        lastBallText: null,
        turnSeq: state.turnSeq + 1,
      };
      next.currentTurnIdx = getTurnIdx(next.activePlayers, getActiveBowlerId(next));
      return next;
    }

    if (state.phase === 'bowl_pick') {
      const bowlerId = getActiveBowlerId(state);
      const inp = inputs[bowlerId] ?? EMPTY_INPUT();
      const tap = inp.gridTap;
      if (tap === null || !Number.isInteger(tap) || tap < 0 || tap > 2) {
        return { ...state, elapsed };
      }
      const line = tap as CricketDeliveryLine;
      const rngState = (Math.imul(state.rngState, 1664525) + 1013904223) >>> 0;
      const r = mulberry32(rngState)();
      const ballSpeed = 0.85 + r * 0.35 + (line === 1 ? 0.08 : 0);
      const next: MiniCricketState = {
        ...state,
        elapsed,
        deliveryLine: line,
        ballSpeed,
        ballProgress: 0,
        timingPos: 0,
        batterSwung: false,
        phase: 'ball_flight',
        rngState,
        turnSeq: state.turnSeq + 1,
      };
      next.currentTurnIdx = getTurnIdx(next.activePlayers, getActiveBatterId(next));
      return next;
    }

    // phase === 'ball_flight'
    const ballProgress = clamp(state.ballProgress + state.ballSpeed * dt, 0, 1.15);
    const batterId = getActiveBatterId(state);
    const inp = inputs[batterId] ?? EMPTY_INPUT();
    const swung = inp.tap || inp.action || inp.gridTap === CRICKET_SWING_TAP;

    if (swung && ballProgress >= 0.35) {
      const lineBonus = state.deliveryLine === 1 ? 0 : 0.015;
      const judged = judgeShot(ballProgress, lineBonus);
      return finishBall({ ...state, elapsed, ballProgress, timingPos: clamp(ballProgress, 0, 1) }, judged.runs, judged.wicket, judged.label);
    }

    // Ball passed the stumps without a swing -> bowled / dot
    if (ballProgress >= 1.08) {
      const rng = mulberry32((state.rngState ^ Math.floor(elapsed * 997)) >>> 0);
      const bowled = state.deliveryLine === 1 || rng() < 0.45;
      return finishBall(
        { ...state, elapsed, ballProgress: 1.08, timingPos: 1 },
        0,
        bowled,
        bowled ? 'BOWLED! WICKET' : 'DOT BALL'
      );
    }

    return {
      ...state,
      elapsed,
      ballProgress,
      timingPos: clamp(ballProgress, 0, 1),
    };
  },

  computeBotInput(state: MiniCricketState, playerId: PlayerId): GameInput {
    if (state.finished) return EMPTY_INPUT();
    const rng = mulberry32((state.rngState ^ (playerId * 197) ^ Math.floor(state.elapsed * 45)) >>> 0);

    if (state.phase === 'bowl_pick' && playerId === getActiveBowlerId(state)) {
      if (rng() > 0.18) return EMPTY_INPUT();
      const line = Math.floor(rng() * 3);
      return { ...EMPTY_INPUT(), gridTap: line };
    }

    if (state.phase === 'ball_flight' && playerId === getActiveBatterId(state)) {
      const sweet = Math.abs(state.ballProgress - 0.86) < 0.13 && rng() < 0.38;
      if (sweet) {
        return { ...EMPTY_INPUT(), gridTap: CRICKET_SWING_TAP, tap: true };
      }
    }

    return EMPTY_INPUT();
  },

  getHud(state: MiniCricketState) {
    const batBalls = state.battingTeam === 'A' ? state.ballsA : state.ballsB;
    const batWkts = state.battingTeam === 'A' ? state.wicketsA : state.wicketsB;
    const batScore = state.battingTeam === 'A' ? state.scoreA : state.scoreB;
    let bannerText: string | undefined;
    if (!state.finished) {
      if (state.lastBallText) bannerText = state.lastBallText;
      else if (state.phase === 'bowl_pick') bannerText = `P${getActiveBowlerId(state) + 1} BOWL LINE`;
      else if (state.phase === 'ball_flight') bannerText = `P${getActiveBatterId(state) + 1} TAP TO HIT!`;
    }

    return {
      timerText: `I${state.innings} · ${batScore}/${batWkts} (${formatOvers(batBalls)})`,
      bannerText,
      entries: state.players.map((p) => ({
        playerId: p.id,
        value: `${p.team}:${p.team === 'A' ? state.scoreA : state.scoreB}`,
        badge: p.team === state.battingTeam ? 'BAT' : 'BOWL',
        alive: true,
        highlight:
          (state.phase === 'bowl_pick' && p.id === getActiveBowlerId(state)) ||
          (state.phase === 'ball_flight' && p.id === getActiveBatterId(state)),
      })),
    };
  },

  getResult(state: MiniCricketState): RoundResult | null {
    if (!state.finished || !state.winnerTeam) return null;
    const winners =
      state.winnerTeam === 'TIE'
        ? state.players.map((p) => p.id)
        : state.players.filter((p) => p.team === state.winnerTeam).map((p) => p.id);
    const losers =
      state.winnerTeam === 'TIE'
        ? []
        : state.players.filter((p) => p.team !== state.winnerTeam).map((p) => p.id);
    const stats: Record<number, string> = {};
    for (const p of state.players) {
      stats[p.id] = `${p.runs}R(${p.ballsFaced}b) · ${p.wickets}W`;
    }
    return {
      winnerIds: winners,
      rankings: [...winners, ...losers],
      summary:
        state.winnerTeam === 'TIE'
          ? `Match tied ${state.scoreA}-${state.scoreB}!`
          : `Team ${state.winnerTeam} wins ${state.scoreA}-${state.scoreB}!`,
      statLabel: 'Batting/Bowling',
      stats,
    };
  },
};
