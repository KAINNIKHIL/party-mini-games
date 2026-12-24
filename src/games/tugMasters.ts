import { EMPTY_INPUT, GameConfig, GameEngine, GameInput, PlayerId, RoundResult } from '../types';
import { clamp, mulberry32 } from './utils';

export type TugTeam = 'A' | 'B';

export interface TugPlayer {
  id: PlayerId;
  team: TugTeam;
  score: number;
  perfects: number;
  goods: number;
  misses: number;
  combo: number;
  cooldown: number;
  /** True once this player's single allowed tap for the current meter cycle is consumed */
  hasTappedThisCycle: boolean;
  lastJudge: 'PERFECT!' | 'GOOD' | 'MISS' | null;
  judgeTimer: number;
}

export interface TugMastersState {
  activePlayers: PlayerId[];
  players: TugPlayer[];
  /** -100 = Team A (Left) wins, 0 = center line, +100 = Team B (Right) wins */
  ropePos: number;
  ropeVel: number;
  /** Oscillating timing bar cursor (0..1) */
  beatPos: number;
  beatDir: 1 | -1;
  /** Number of completed full meter cycles (0 -> 1 -> 0) */
  cycleCount: number;
  /** Current active/rendered center of the PERFECT zone (0..1) */
  perfectCenter: number;
  /** Target center the PERFECT zone is smoothly gliding toward (0..1) */
  perfectTargetCenter: number;
  /** Incremented once per game step when at least one PERFECT hit moves the zone */
  perfectMoveCount: number;
  elapsed: number;
  winnerTeam: TugTeam | null;
  invalidPlayerCount: boolean;
  finished: boolean;
  rngState: number;
  lastPullTeam: TugTeam | null;
  lastPullStrength: number;
}

export const TUG_WIN_THRESHOLD = 100;
export const TUG_PERFECT_MIN = 0.42;
export const TUG_PERFECT_MAX = 0.58;
export const TUG_PERFECT_HALF_WIDTH = (TUG_PERFECT_MAX - TUG_PERFECT_MIN) / 2;
export const TUG_GOOD_MIN = 0.28;
export const TUG_GOOD_MAX = 0.72;
/** Keep the entire PERFECT zone inside the GOOD zone and away from extreme meter edges. */
export const TUG_PERFECT_CENTER_MIN = TUG_GOOD_MIN + TUG_PERFECT_HALF_WIDTH; // 0.36
export const TUG_PERFECT_CENTER_MAX = TUG_GOOD_MAX - TUG_PERFECT_HALF_WIDTH; // 0.64
/** Minimum center shift on each PERFECT hit so movement is clearly noticeable. */
export const TUG_PERFECT_MIN_SHIFT = 0.11;
const PERFECT_LERP_RATE = 8.5;
const PERFECT_SNAP_EPSILON = 0.0005;
const TAP_COOLDOWN = 0.2;

export function getPerfectZoneBounds(center: number): { min: number; max: number } {
  const safeCenter = clamp(center, TUG_PERFECT_CENTER_MIN, TUG_PERFECT_CENTER_MAX);
  return {
    min: safeCenter - TUG_PERFECT_HALF_WIDTH,
    max: safeCenter + TUG_PERFECT_HALF_WIDTH,
  };
}

/**
 * Picks a new valid PERFECT zone center uniformly from the allowed intervals
 * that are at least TUG_PERFECT_MIN_SHIFT away from currentCenter.
 */
export function pickNextPerfectCenter(currentCenter: number, rng: () => number): number {
  const leftEnd = Math.min(TUG_PERFECT_CENTER_MAX, currentCenter - TUG_PERFECT_MIN_SHIFT);
  const rightStart = Math.max(TUG_PERFECT_CENTER_MIN, currentCenter + TUG_PERFECT_MIN_SHIFT);

  const segments: Array<[number, number]> = [];
  if (leftEnd > TUG_PERFECT_CENTER_MIN) {
    segments.push([TUG_PERFECT_CENTER_MIN, leftEnd]);
  }
  if (rightStart < TUG_PERFECT_CENTER_MAX) {
    segments.push([rightStart, TUG_PERFECT_CENTER_MAX]);
  }

  const totalLen = segments.reduce((sum, [a, b]) => sum + (b - a), 0);
  if (totalLen <= 0) {
    return currentCenter < 0.5 ? TUG_PERFECT_CENTER_MAX : TUG_PERFECT_CENTER_MIN;
  }

  let pick = rng() * totalLen;
  for (const [a, b] of segments) {
    const len = b - a;
    if (pick <= len) {
      return a + pick;
    }
    pick -= len;
  }
  return segments[segments.length - 1][1];
}

/**
 * Tug Masters strictly requires equal teams:
 *  - 2 players: 1v1
 *  - 4 players: 2v2
 * 3-player mode is explicitly unsupported & disabled.
 */
export function isValidTugPlayerCount(count: number): boolean {
  return count === 2 || count === 4;
}

export function getTugTeam(playerId: PlayerId, activePlayers: PlayerId[]): TugTeam {
  if (activePlayers.length === 2) {
    return playerId === activePlayers[0] ? 'A' : 'B';
  }
  // Canonical 2v2 split matching phone sides: P0 Red + P2 Gold = Left (A), P1 Blue + P3 Mint = Right (B)
  return playerId === 0 || playerId === 2 ? 'A' : 'B';
}

export const tugMastersEngine: GameEngine<TugMastersState> = {
  id: 'tug_masters',

  createInitialState(config: GameConfig): TugMastersState {
    if (!isValidTugPlayerCount(config.activePlayers.length)) {
      throw new Error(
        `Tug Masters requires 2 (1v1) or 4 (2v2) players; ${config.activePlayers.length}-player mode is disabled.`
      );
    }

    const players: TugPlayer[] = config.activePlayers.map((id) => ({
      id,
      team: getTugTeam(id, config.activePlayers),
      score: 0,
      perfects: 0,
      goods: 0,
      misses: 0,
      combo: 0,
      cooldown: 0,
      hasTappedThisCycle: false,
      lastJudge: null,
      judgeTimer: 0,
    }));

    return {
      activePlayers: [...config.activePlayers],
      players,
      ropePos: 0,
      ropeVel: 0,
      beatPos: 0.15,
      beatDir: 1,
      cycleCount: 0,
      perfectCenter: 0.5,
      perfectTargetCenter: 0.5,
      perfectMoveCount: 0,
      elapsed: 0,
      winnerTeam: null,
      invalidPlayerCount: false,
      finished: false,
      rngState: (config.seed ?? Date.now()) >>> 0,
      lastPullTeam: null,
      lastPullStrength: 0,
    };
  },

  step(
    state: TugMastersState,
    dt: number,
    inputs: Record<PlayerId, GameInput>
  ): TugMastersState {
    if (state.finished || state.invalidPlayerCount) return state;

    const elapsed = state.elapsed + dt;
    // Timing bar gradually speeds up as tension rises for exciting climaxes
    const beatSpeed = clamp(1.05 + Math.abs(state.ropePos) * 0.005 + elapsed * 0.008, 1.05, 1.85);
    let beatPos = state.beatPos + state.beatDir * beatSpeed * dt;
    let beatDir: 1 | -1 = state.beatDir;
    // Complete meter cycle boundary: cursor completes 0 -> 1 -> 0 and begins sweeping right again
    let cycleCount = state.cycleCount;
    let cycleReset = false;
    if (beatPos >= 1) {
      beatPos = 1 - (beatPos - 1);
      beatDir = -1;
    } else if (beatPos <= 0) {
      beatPos = -beatPos;
      beatDir = 1;
      cycleCount += 1;
      cycleReset = true;
    }

    let ropeVel = state.ropeVel;
    let lastPullTeam = state.lastPullTeam;
    let lastPullStrength = state.lastPullStrength * Math.pow(0.08, dt);
    let perfectCenter = state.perfectCenter;
    let perfectTargetCenter = state.perfectTargetCenter;
    let perfectMoveCount = state.perfectMoveCount;
    let rngState = state.rngState;

    // Smoothly glide the visible/active PERFECT zone toward its target position
    if (Math.abs(perfectTargetCenter - perfectCenter) > PERFECT_SNAP_EPSILON) {
      const alpha = 1 - Math.exp(-PERFECT_LERP_RATE * dt);
      perfectCenter += (perfectTargetCenter - perfectCenter) * alpha;
      if (Math.abs(perfectTargetCenter - perfectCenter) <= PERFECT_SNAP_EPSILON) {
        perfectCenter = perfectTargetCenter;
      }
    }

    const perfectBounds = getPerfectZoneBounds(perfectCenter);

    const players = state.players.map((p) => ({
      ...p,
      cooldown: Math.max(0, p.cooldown - dt),
      hasTappedThisCycle: cycleReset ? false : p.hasTappedThisCycle,
      judgeTimer: Math.max(0, p.judgeTimer - dt),
    }));

    const teamScale = state.activePlayers.length === 4 ? 0.65 : 1.0;
    let anyPerfectThisStep = false;

    for (const p of players) {
      if (p.judgeTimer <= 0) p.lastJudge = null;
      const inp = inputs[p.id] ?? EMPTY_INPUT();
      if (!inp.tap || p.cooldown > 0 || p.hasTappedThisCycle) continue;

      p.cooldown = TAP_COOLDOWN;
      p.hasTappedThisCycle = true;
      const inPerfect = beatPos >= perfectBounds.min && beatPos <= perfectBounds.max;
      const inGood = beatPos >= TUG_GOOD_MIN && beatPos <= TUG_GOOD_MAX;

      let pull = 0;
      if (inPerfect) {
        p.combo = Math.min(8, p.combo + 1);
        p.perfects += 1;
        const comboBonus = Math.min(4, p.combo - 1) * 1.1;
        pull = (12.5 + comboBonus) * teamScale;
        p.score += 3 + Math.min(2, p.combo - 1);
        p.lastJudge = 'PERFECT!';
        p.judgeTimer = 0.55;
        anyPerfectThisStep = true;
      } else if (inGood) {
        p.goods += 1;
        pull = 6.8 * teamScale;
        p.score += 1;
        p.lastJudge = 'GOOD';
        p.judgeTimer = 0.4;
      } else {
        p.combo = 0;
        p.misses += 1;
        pull = 1.4 * teamScale;
        p.lastJudge = 'MISS';
        p.judgeTimer = 0.4;
      }

      const dir = p.team === 'A' ? -1 : 1;
      ropeVel += dir * pull * 4.2;
      lastPullTeam = p.team;
      lastPullStrength = Math.max(lastPullStrength, pull / 16);
    }

    // Relocate the PERFECT zone at most ONCE per step, even on simultaneous PERFECT hits
    if (anyPerfectThisStep) {
      rngState = (Math.imul(rngState, 1664525) + 1013904223) >>> 0;
      const rng = mulberry32(rngState);
      perfectTargetCenter = pickNextPerfectCenter(perfectCenter, rng);
      perfectMoveCount += 1;
    }

    // Apply weighted rope physics & damping
    ropeVel *= Math.pow(0.015, dt);
    const ropePos = clamp(state.ropePos + ropeVel * dt, -TUG_WIN_THRESHOLD, TUG_WIN_THRESHOLD);

    let winnerTeam: TugTeam | null = null;
    if (ropePos <= -TUG_WIN_THRESHOLD) winnerTeam = 'A';
    else if (ropePos >= TUG_WIN_THRESHOLD) winnerTeam = 'B';

    return {
      ...state,
      players,
      ropePos,
      ropeVel: winnerTeam ? 0 : ropeVel,
      beatPos,
      beatDir,
      cycleCount,
      perfectCenter,
      perfectTargetCenter,
      perfectMoveCount,
      elapsed,
      winnerTeam,
      finished: winnerTeam !== null,
      rngState,
      lastPullTeam,
      lastPullStrength,
    };
  },

  computeBotInput(state: TugMastersState, playerId: PlayerId): GameInput {
    const me = state.players.find((p) => p.id === playerId);
    if (!me || state.finished || me.cooldown > 0 || me.hasTappedThisCycle) return EMPTY_INPUT();

    const rng = mulberry32((state.rngState ^ Math.floor(state.elapsed * 1000) ^ (playerId * 97)) >>> 0);
    // Bots must aim at the current visible PERFECT position, never the future target position
    const distFromPerfect = Math.abs(state.beatPos - state.perfectCenter);
    const distFromGoodCenter = Math.abs(state.beatPos - (TUG_GOOD_MIN + TUG_GOOD_MAX) * 0.5);
    // Bots tap reliably near the sweet spot with realistic human variance
    const inSweet = distFromPerfect < 0.085 && rng() < 0.24;
    const inGoodFallback = distFromGoodCenter < 0.16 && rng() < 0.045;
    if (inSweet || inGoodFallback) {
      return {
        ...EMPTY_INPUT(),
        tap: true,
      };
    }
    return EMPTY_INPUT();
  },

  getHud(state: TugMastersState) {
    const modeLabel = state.activePlayers.length === 4 ? '2v2' : '1v1';
    return {
      timerText: `${modeLabel} · ${Math.abs(Math.round(state.ropePos))}%`,
      bannerText: state.lastPullStrength > 0.78 && !state.finished ? 'PERFECT PULL!' : undefined,
      entries: state.players.map((p) => ({
        playerId: p.id,
        value: `${p.team}:${p.score}`,
        badge: p.combo >= 2 ? `x${p.combo}` : undefined,
        alive: true,
        highlight:
          (p.team === 'A' && state.ropePos < -15) ||
          (p.team === 'B' && state.ropePos > 15),
      })),
    };
  },

  getResult(state: TugMastersState): RoundResult | null {
    if (!state.finished || !state.winnerTeam) return null;
    const winners = state.players.filter((p) => p.team === state.winnerTeam).map((p) => p.id);
    const losers = state.players.filter((p) => p.team !== state.winnerTeam).map((p) => p.id);
    const stats: Record<number, string> = {};
    for (const p of state.players) {
      stats[p.id] = `Team ${p.team} · ${p.perfects}P/${p.goods}G`;
    }
    const modeLabel = state.activePlayers.length === 4 ? '2v2' : '1v1';
    return {
      winnerIds: winners,
      rankings: [...winners, ...losers],
      summary: `Team ${state.winnerTeam} wins (${modeLabel})!`,
      statLabel: 'Timing',
      stats,
    };
  },
};
