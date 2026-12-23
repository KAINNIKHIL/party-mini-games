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
export const TUG_GOOD_MIN = 0.28;
export const TUG_GOOD_MAX = 0.72;
const TAP_COOLDOWN = 0.2;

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
    if (beatPos >= 1) {
      beatPos = 1 - (beatPos - 1);
      beatDir = -1;
    } else if (beatPos <= 0) {
      beatPos = -beatPos;
      beatDir = 1;
    }

    let ropeVel = state.ropeVel;
    let lastPullTeam = state.lastPullTeam;
    let lastPullStrength = state.lastPullStrength * Math.pow(0.08, dt);

    const players = state.players.map((p) => ({
      ...p,
      cooldown: Math.max(0, p.cooldown - dt),
      judgeTimer: Math.max(0, p.judgeTimer - dt),
    }));

    const teamScale = state.activePlayers.length === 4 ? 0.65 : 1.0;

    for (const p of players) {
      if (p.judgeTimer <= 0) p.lastJudge = null;
      const inp = inputs[p.id] ?? EMPTY_INPUT();
      if (!inp.tap || p.cooldown > 0) continue;

      p.cooldown = TAP_COOLDOWN;
      const inPerfect = beatPos >= TUG_PERFECT_MIN && beatPos <= TUG_PERFECT_MAX;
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
      elapsed,
      winnerTeam,
      finished: winnerTeam !== null,
      lastPullTeam,
      lastPullStrength,
    };
  },

  computeBotInput(state: TugMastersState, playerId: PlayerId): GameInput {
    const me = state.players.find((p) => p.id === playerId);
    if (!me || state.finished || me.cooldown > 0) return EMPTY_INPUT();

    const rng = mulberry32((state.rngState ^ Math.floor(state.elapsed * 1000) ^ (playerId * 97)) >>> 0);
    const distFromCenter = Math.abs(state.beatPos - 0.5);
    // Bots tap reliably near the sweet spot with realistic human variance
    const inSweet = distFromCenter < 0.085 && rng() < 0.24;
    const inGoodFallback = distFromCenter < 0.16 && rng() < 0.045;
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
