import { EMPTY_INPUT, GameConfig, GameEngine, GameInput, PlayerId, RoundResult } from '../types';
import { clamp, mulberry32 } from './utils';

export type WindKind =
  | 'calm'
  | 'light'
  | 'strong'
  | 'changing'
  | 'crosswind'
  | 'updraft'
  | 'downdraft'
  | 'gusty'
  | 'swirling';

export const ALL_WIND_KINDS: WindKind[] = [
  'calm',
  'light',
  'crosswind',
  'strong',
  'changing',
  'updraft',
  'downdraft',
  'gusty',
  'swirling',
];

export interface BullseyePlayer {
  id: PlayerId;
  score: number;
  roundScore: number;
  arrowsShot: number;
  bullseyes: number;
}

export interface ArrowShot {
  playerId: PlayerId;
  /** Final landing coordinates relative to target center (target radius = 100) */
  hitX: number;
  hitY: number;
  points: number;
  label: string;
}

export interface BullseyeBattleState {
  activePlayers: PlayerId[];
  players: BullseyePlayer[];
  roundNumber: number;
  maxRounds: number;
  arrowsPerRound: number;
  /** Index inside activePlayers whose turn it is */
  currentTurnIdx: number;
  roundArrowIdx: number;
  /** Shared wind conditions identical for ALL players during this round */
  windKind: WindKind;
  windX: number; // horizontal push (-1..1 normalized force)
  windY: number; // vertical push (-1..1 normalized force)
  windShiftX: number; // mid-flight wind shift for 'changing' wind
  windShiftY: number;
  windLabel: string;
  phase: 'aim' | 'arrow_flight';
  flightTimer: number;
  /** Active flying arrow state (fixed shooting force, 2D directional aim) */
  arrowStartX: number;
  arrowStartY: number;
  arrowAimX: number; // aimed offset -100..100
  arrowAimY: number; // aimed offset -100..100
  arrowCurX: number;
  arrowCurY: number;
  shotsThisRound: ArrowShot[];
  lastShot: ArrowShot | null;
  turnSeq: number;
  elapsed: number;
  finished: boolean;
  rngState: number;
}

export const BULLSEYE_MAX_ROUNDS = 3;
export const BULLSEYE_ARROWS_PER_ROUND = 2;
export const BULLSEYE_FLIGHT_DURATION = 0.72;
/** Consistent fixed shooting force used for every arrow */
const BULLSEYE_FIXED_FLIGHT_SCALE = 0.78;

/**
 * Encodes 2D joystick aim (aimX: -100..100, aimY: -100..100) into a single gridTap integer
 * (300_000..309_999) so online multiplayer works natively without altering server.mjs.
 */
export function encodeBullseyeShot(aimX: number, aimY: number): number {
  const xi = Math.round(clamp((aimX + 100) / 200, 0, 1) * 99);
  const yi = Math.round(clamp((aimY + 100) / 200, 0, 1) * 99);
  return 300_000 + yi * 100 + xi;
}

export function decodeBullseyeShot(code: number): { aimX: number; aimY: number } {
  if (!Number.isInteger(code) || code < 300_000 || code > 309_999) {
    return { aimX: 0, aimY: 0 };
  }
  const payload = code - 300_000;
  const yi = clamp(Math.floor(payload / 100), 0, 99);
  const xi = clamp(payload % 100, 0, 99);
  return {
    aimX: (xi / 99) * 200 - 100,
    aimY: (yi / 99) * 200 - 100,
  };
}

export function generateTurnWind(
  roundNumber: number,
  turnIdx: number,
  seed: number,
  prevKind?: WindKind
): {
  windKind: WindKind;
  windX: number;
  windY: number;
  windShiftX: number;
  windShiftY: number;
  windLabel: string;
} {
  // Choose a fresh wind variation on EVERY turn, avoiding repeating the previous turn's windKind
  const pool = prevKind ? ALL_WIND_KINDS.filter((k) => k !== prevKind) : [...ALL_WIND_KINDS];
  const turnSalt = (roundNumber * 131 + turnIdx * 37) >>> 0;
  const rng = mulberry32((seed ^ Math.imul(turnSalt + 1, 2654435761)) >>> 0);
  const windKind = pool[Math.floor(rng() * pool.length)];
  const signX = rng() < 0.5 ? -1 : 1;
  const signY = rng() < 0.5 ? -1 : 1;

  if (windKind === 'calm') {
    return {
      windKind,
      windX: (rng() - 0.5) * 0.08,
      windY: (rng() - 0.5) * 0.06,
      windShiftX: 0,
      windShiftY: 0,
      windLabel: 'CALM AIR',
    };
  }
  if (windKind === 'light') {
    const windX = signX * (0.14 + rng() * 0.14);
    const windY = signY * (0.08 + rng() * 0.1);
    return { windKind, windX, windY, windShiftX: 0, windShiftY: 0, windLabel: 'LIGHT WIND' };
  }
  if (windKind === 'strong') {
    const windX = signX * (0.45 + rng() * 0.25);
    const windY = signY * (0.3 + rng() * 0.25);
    return { windKind, windX, windY, windShiftX: 0, windShiftY: 0, windLabel: 'STRONG WIND' };
  }
  if (windKind === 'crosswind') {
    const windX = signX * (0.68 + rng() * 0.24);
    const windY = (rng() - 0.5) * 0.12;
    return { windKind, windX, windY, windShiftX: 0, windShiftY: 0, windLabel: 'CROSSWIND' };
  }
  if (windKind === 'updraft') {
    const windX = (rng() - 0.5) * 0.22;
    const windY = -(0.62 + rng() * 0.24);
    return { windKind, windX, windY, windShiftX: 0, windShiftY: 0, windLabel: 'UPDRAFT' };
  }
  if (windKind === 'downdraft') {
    const windX = (rng() - 0.5) * 0.22;
    const windY = 0.62 + rng() * 0.24;
    return { windKind, windX, windY, windShiftX: 0, windShiftY: 0, windLabel: 'DOWNDRAFT' };
  }
  if (windKind === 'gusty') {
    const windX = signX * (0.22 + rng() * 0.16);
    const windY = signY * (0.16 + rng() * 0.16);
    const windShiftX = signX * (0.58 + rng() * 0.26);
    const windShiftY = -signY * (0.42 + rng() * 0.2);
    return { windKind, windX, windY, windShiftX, windShiftY, windLabel: 'GUSTY WIND' };
  }
  if (windKind === 'swirling') {
    const windX = signX * (0.42 + rng() * 0.2);
    const windY = signY * (0.34 + rng() * 0.18);
    const windShiftX = -signX * (0.64 + rng() * 0.2);
    const windShiftY = -signY * (0.48 + rng() * 0.2);
    return { windKind, windX, windY, windShiftX, windShiftY, windLabel: 'SWIRLING AIR' };
  }
  // changing wind: shifts mid-flight identically for this turn
  const windX = signX * (0.28 + rng() * 0.2);
  const windY = signY * (0.18 + rng() * 0.18);
  const windShiftX = -signX * (0.52 + rng() * 0.25);
  const windShiftY = -signY * (0.24 + rng() * 0.18);
  return { windKind, windX, windY, windShiftX, windShiftY, windLabel: 'CHANGING WIND' };
}

export function generateRoundWind(roundNumber: number, seed: number) {
  return generateTurnWind(roundNumber, 0, seed);
}

/**
 * Deterministic arrow trajectory physics with fixed shooting force, 2D aim & shared wind.
 * Same aim + wind always produce identical landing coordinates for every player.
 */
export function simulateArrowLanding(
  aimX: number,
  aimY: number,
  windX: number,
  windY: number,
  windShiftX: number,
  windShiftY: number
): { hitX: number; hitY: number } {
  const effWindX = windX * 52 + windShiftX * 36;
  const effWindY = windY * 44 + windShiftY * 28;
  return {
    hitX: clamp(aimX * 0.85 + effWindX * BULLSEYE_FIXED_FLIGHT_SCALE, -120, 120),
    hitY: clamp(aimY * 0.85 + effWindY * BULLSEYE_FIXED_FLIGHT_SCALE, -120, 120),
  };
}

export function scoreBullseyeHit(hitX: number, hitY: number): { points: number; label: string } {
  const d = Math.hypot(hitX, hitY);
  if (d <= 16) return { points: 100, label: 'BULLSEYE! +100' };
  if (d <= 34) return { points: 70, label: 'INNER +70' };
  if (d <= 56) return { points: 45, label: 'MID +45' };
  if (d <= 80) return { points: 25, label: 'OUTER +25' };
  if (d <= 100) return { points: 10, label: 'RIM +10' };
  return { points: 0, label: 'MISS +0' };
}

export const bullseyeBattleEngine: GameEngine<BullseyeBattleState> = {
  id: 'bullseye_battle',

  createInitialState(config: GameConfig): BullseyeBattleState {
    const activePlayers = [...config.activePlayers];
    const seed = (config.seed ?? Date.now()) >>> 0;
    const wind = generateTurnWind(1, 0, seed);
    const players: BullseyePlayer[] = activePlayers.map((id) => ({
      id,
      score: 0,
      roundScore: 0,
      arrowsShot: 0,
      bullseyes: 0,
    }));

    return {
      activePlayers,
      players,
      roundNumber: 1,
      maxRounds: BULLSEYE_MAX_ROUNDS,
      arrowsPerRound: BULLSEYE_ARROWS_PER_ROUND,
      currentTurnIdx: 0,
      roundArrowIdx: 0,
      ...wind,
      phase: 'aim',
      flightTimer: 0,
      arrowStartX: 0,
      arrowStartY: 0,
      arrowAimX: 0,
      arrowAimY: 0,
      arrowCurX: 0,
      arrowCurY: 0,
      shotsThisRound: [],
      lastShot: null,
      turnSeq: 0,
      elapsed: 0,
      finished: false,
      rngState: seed,
    };
  },

  step(state: BullseyeBattleState, dt: number, inputs: Record<PlayerId, GameInput>): BullseyeBattleState {
    if (state.finished) return state;
    const elapsed = state.elapsed + dt;

    if (state.phase === 'arrow_flight') {
      const flightTimer = state.flightTimer - dt;
      const prog = clamp(1 - flightTimer / BULLSEYE_FLIGHT_DURATION, 0, 1);
      const land = simulateArrowLanding(
        state.arrowAimX,
        state.arrowAimY,
        state.windX,
        state.windY,
        state.windShiftX,
        state.windShiftY
      );
      // Mid-flight changing wind visibly bends the second half of trajectory
      const curWindScale = prog > 0.48 ? (prog - 0.48) / 0.52 : 0;
      const arrowCurX =
        state.arrowStartX +
        (land.hitX - state.arrowStartX) * prog +
        state.windShiftX * 14 * curWindScale * (1 - prog);
      const arrowCurY =
        state.arrowStartY +
        (land.hitY - state.arrowStartY) * prog -
        Math.sin(prog * Math.PI) * 24;

      if (flightTimer > 0) {
        return { ...state, elapsed, flightTimer, arrowCurX, arrowCurY };
      }

      // Flight finished -> advance turn or round
      const totalTurnsInRound = state.activePlayers.length * state.arrowsPerRound;
      const nextRoundArrowIdx = state.roundArrowIdx + 1;

      if (nextRoundArrowIdx >= totalTurnsInRound) {
        if (state.roundNumber >= state.maxRounds) {
          return {
            ...state,
            elapsed,
            flightTimer: 0,
            arrowCurX: land.hitX,
            arrowCurY: land.hitY,
            turnSeq: state.turnSeq + 1,
            finished: true,
          };
        }

        const nextRound = state.roundNumber + 1;
        const wind = generateTurnWind(nextRound, 0, state.rngState, state.windKind);
        return {
          ...state,
          elapsed,
          roundNumber: nextRound,
          roundArrowIdx: 0,
          currentTurnIdx: 0,
          ...wind,
          players: state.players.map((p) => ({ ...p, roundScore: 0 })),
          phase: 'aim',
          flightTimer: 0,
          shotsThisRound: [],
          turnSeq: state.turnSeq + 1,
        };
      }

      const nextWind = generateTurnWind(
        state.roundNumber,
        nextRoundArrowIdx,
        state.rngState,
        state.windKind
      );
      return {
        ...state,
        elapsed,
        roundArrowIdx: nextRoundArrowIdx,
        currentTurnIdx: nextRoundArrowIdx % state.activePlayers.length,
        ...nextWind,
        phase: 'aim',
        flightTimer: 0,
        turnSeq: state.turnSeq + 1,
      };
    }

    // phase === 'aim'
    const activeId = state.activePlayers[state.currentTurnIdx];
    const inp = inputs[activeId] ?? EMPTY_INPUT();
    if (inp.gridTap === null || !Number.isInteger(inp.gridTap) || inp.gridTap < 300_000) {
      return { ...state, elapsed };
    }

    const { aimX, aimY } = decodeBullseyeShot(inp.gridTap);
    const { hitX, hitY } = simulateArrowLanding(
      aimX,
      aimY,
      state.windX,
      state.windY,
      state.windShiftX,
      state.windShiftY
    );
    const { points, label } = scoreBullseyeHit(hitX, hitY);
    const shot: ArrowShot = { playerId: activeId, hitX, hitY, points, label };

    const players = state.players.map((p) =>
      p.id === activeId
        ? {
            ...p,
            score: p.score + points,
            roundScore: p.roundScore + points,
            arrowsShot: p.arrowsShot + 1,
            bullseyes: p.bullseyes + (points === 100 ? 1 : 0),
          }
        : p
    );

    return {
      ...state,
      elapsed,
      players,
      phase: 'arrow_flight',
      flightTimer: BULLSEYE_FLIGHT_DURATION,
      arrowStartX: aimX * 0.4,
      arrowStartY: aimY * 0.4,
      arrowAimX: aimX,
      arrowAimY: aimY,
      arrowCurX: aimX * 0.4,
      arrowCurY: aimY * 0.4,
      shotsThisRound: [...state.shotsThisRound, shot],
      lastShot: shot,
      turnSeq: state.turnSeq + 1,
    };
  },

  computeBotInput(state: BullseyeBattleState, playerId: PlayerId): GameInput {
    if (state.finished || state.phase !== 'aim') return EMPTY_INPUT();
    if (state.activePlayers[state.currentTurnIdx] !== playerId) return EMPTY_INPUT();

    const rng = mulberry32(
      (state.rngState ^ (state.roundNumber * 997) ^ (state.roundArrowIdx * 571) ^ (playerId * 131) ^ Math.floor(state.elapsed * 30)) >>> 0
    );
    if (rng() > 0.25) return EMPTY_INPUT();

    // Bots compensate partially for 2D wind with realistic human spread
    const compFactor = 0.65 + (rng() - 0.5) * 0.4;
    const rawAimX = -((state.windX * 52 + state.windShiftX * 36) * BULLSEYE_FIXED_FLIGHT_SCALE) * compFactor / 0.85;
    const rawAimY = -((state.windY * 44 + state.windShiftY * 28) * BULLSEYE_FIXED_FLIGHT_SCALE) * compFactor / 0.85;
    const aimX = clamp(rawAimX + (rng() - 0.5) * 32, -98, 98);
    const aimY = clamp(rawAimY + (rng() - 0.5) * 32, -98, 98);
    return { ...EMPTY_INPUT(), gridTap: encodeBullseyeShot(aimX, aimY) };
  },

  getHud(state: BullseyeBattleState) {
    const curId = state.activePlayers[state.currentTurnIdx];
    return {
      timerText: `R${state.roundNumber}/${state.maxRounds}`,
      bannerText:
        state.phase === 'arrow_flight' && state.lastShot
          ? state.lastShot.label
          : !state.finished
          ? `P${curId + 1} · ${state.windLabel}`
          : undefined,
      entries: state.players.map((p) => ({
        playerId: p.id,
        value: `${p.score}pt`,
        badge: p.bullseyes > 0 ? `🎯${p.bullseyes}` : undefined,
        alive: true,
        highlight: p.id === curId && !state.finished,
      })),
    };
  },

  getResult(state: BullseyeBattleState): RoundResult | null {
    if (!state.finished) return null;
    const sorted = [...state.players].sort(
      (a, b) => b.score - a.score || b.bullseyes - a.bullseyes || a.id - b.id
    );
    const top = sorted[0].score;
    const winnerIds = sorted.filter((p) => p.score === top).map((p) => p.id);
    const stats: Record<number, string> = {};
    for (const p of state.players) {
      stats[p.id] = `${p.score}pt · ${p.bullseyes} Bullseye${p.bullseyes === 1 ? '' : 's'}`;
    }
    return {
      winnerIds,
      rankings: sorted.map((p) => p.id),
      summary: winnerIds.length > 1 ? 'Archery tie!' : 'Sharpshooter!',
      statLabel: 'Score',
      stats,
    };
  },
};
