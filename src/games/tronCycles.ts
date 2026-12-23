import { EMPTY_INPUT, GameConfig, GameEngine, GameInput, PlayerId, RoundResult } from '../types';
import { ARENA_SIZE, clamp, dist, normalizeAngle } from './utils';

export interface TrailPoint {
  x: number;
  y: number;
}

export interface TronCycle {
  id: PlayerId;
  x: number;
  y: number;
  angle: number;
  alive: boolean;
  boost: number;
  boosting: boolean;
  trail: TrailPoint[];
  wins: number;
  survivalTime: number;
}

export interface TronState {
  activePlayers: PlayerId[];
  cycles: TronCycle[];
  targetWins: number;
  round: number;
  roundElapsed: number;
  resetTimer: number;
  banner: string | undefined;
  elapsed: number;
  finished: boolean;
}

const TARGET_WINS = 3;

// Canonical corner spawns matching control zones:
// P0 Red = Bottom-Left, P1 Blue = Top-Right, P2 Gold = Top-Left, P3 Mint = Bottom-Right
const SPAWNS = [
  { x: 84, y: ARENA_SIZE - 66, angle: -Math.PI * 0.5 },
  { x: ARENA_SIZE - 84, y: 66, angle: Math.PI * 0.5 },
  { x: 66, y: 84, angle: 0 },
  { x: ARENA_SIZE - 66, y: ARENA_SIZE - 84, angle: Math.PI },
];

function resetCycles(cycles: TronCycle[]): void {
  for (const c of cycles) {
    const sp = SPAWNS[c.id];
    c.x = sp.x;
    c.y = sp.y;
    c.angle = sp.angle;
    c.alive = true;
    c.boost = 100;
    c.boosting = false;
    c.trail = [{ x: sp.x, y: sp.y }];
    c.survivalTime = 0;
  }
}

const BASE_SPEED = 96;
const BOOST_SPEED = 148;
const TURN_RATE = 3.6;
const TRAIL_SPACING = 6;
const HIT_RADIUS = 5.5;

function isDanger(
  x: number,
  y: number,
  cycles: TronCycle[],
  selfId: PlayerId
): boolean {
  if (x < 14 || x > ARENA_SIZE - 14 || y < 14 || y > ARENA_SIZE - 14) {
    return true;
  }
  for (const c of cycles) {
    const end = c.id === selfId ? Math.max(0, c.trail.length - 8) : c.trail.length;
    for (let i = 0; i < end; i++) {
      const pt = c.trail[i];
      if (Math.hypot(x - pt.x, y - pt.y) < HIT_RADIUS) return true;
    }
  }
  return false;
}

export const tronCyclesEngine: GameEngine<TronState> = {
  id: 'tron_cycles',

  createInitialState(config: GameConfig): TronState {
    const cycles: TronCycle[] = config.activePlayers.map((id) => {
      const sp = SPAWNS[id];
      return {
        id,
        x: sp.x,
        y: sp.y,
        angle: sp.angle,
        alive: true,
        boost: 100,
        boosting: false,
        trail: [{ x: sp.x, y: sp.y }],
        wins: 0,
        survivalTime: 0,
      };
    });

    return {
      activePlayers: [...config.activePlayers],
      cycles,
      targetWins: TARGET_WINS,
      round: 1,
      roundElapsed: 0,
      resetTimer: 0,
      banner: undefined,
      elapsed: 0,
      finished: false,
    };
  },

  step(state: TronState, dt: number, inputs: Record<PlayerId, GameInput>): TronState {
    if (state.finished) return state;

    const elapsed = state.elapsed + dt;
    const cycles = state.cycles.map((c) => ({ ...c, trail: [...c.trail] }));

    if (state.resetTimer > 0) {
      const nextReset = state.resetTimer - dt;
      if (nextReset <= 0) {
        resetCycles(cycles);
        return {
          ...state,
          cycles,
          round: state.round + 1,
          roundElapsed: 0,
          resetTimer: 0,
          banner: undefined,
          elapsed,
        };
      }
      return { ...state, cycles, resetTimer: nextReset, elapsed };
    }

    const roundElapsed = state.roundElapsed + dt;

    for (const c of cycles) {
      if (!c.alive) continue;
      c.survivalTime = roundElapsed;

      const inp = inputs[c.id] ?? EMPTY_INPUT();
      const stickMag = inp.stickActive ? Math.hypot(inp.steerX, inp.steerY) : 0;
      if (stickMag > 0.14) {
        const desired = Math.atan2(inp.steerY, inp.steerX);
        const diff = normalizeAngle(desired - c.angle);
        c.angle = normalizeAngle(c.angle + clamp(diff * 8, -TURN_RATE, TURN_RATE) * dt);
      } else {
        const turn = (inp.right ? 1 : 0) - (inp.left ? 1 : 0);
        c.angle = normalizeAngle(c.angle + turn * TURN_RATE * dt);
      }

      c.boosting = (inp.action || inp.up) && c.boost > 8;
      if (c.boosting) {
        c.boost = Math.max(0, c.boost - 42 * dt);
      } else {
        c.boost = Math.min(100, c.boost + 18 * dt);
      }

      const spd = c.boosting ? BOOST_SPEED : BASE_SPEED;
      c.x += Math.cos(c.angle) * spd * dt;
      c.y += Math.sin(c.angle) * spd * dt;
    }

    // Check collisions simultaneously
    for (const c of cycles) {
      if (!c.alive) continue;
      if (roundElapsed > 0.25 && isDanger(c.x, c.y, cycles, c.id)) {
        c.alive = false;
        continue;
      }

      const last = c.trail[c.trail.length - 1];
      if (!last || dist(c.x, c.y, last.x, last.y) >= TRAIL_SPACING) {
        c.trail.push({ x: c.x, y: c.y });
        if (c.trail.length > 280) {
          c.trail.shift();
        }
      }
    }

    const alive = cycles.filter((c) => c.alive);
    if (alive.length <= 1) {
      let banner = 'CRASH!';
      if (alive.length === 1) {
        alive[0].wins += 1;
        banner = `P${alive[0].id + 1} +1 POINT!`;
      }
      const winner = cycles.find((c) => c.wins >= state.targetWins);
      if (winner) {
        return {
          ...state,
          cycles,
          roundElapsed,
          banner: `P${winner.id + 1} WINS!`,
          elapsed,
          finished: true,
        };
      }
      return {
        ...state,
        cycles,
        roundElapsed,
        resetTimer: 1.1,
        banner,
        elapsed,
      };
    }

    return {
      ...state,
      cycles,
      roundElapsed,
      elapsed,
    };
  },

  computeBotInput(state: TronState, playerId: PlayerId, time: number): GameInput {
    const me = state.cycles.find((c) => c.id === playerId);
    if (!me || !me.alive) return EMPTY_INPUT();

    const probe = (angleOffset: number, distance: number) => {
      const a = me.angle + angleOffset;
      for (let d = 10; d <= distance; d += 10) {
        if (isDanger(me.x + Math.cos(a) * d, me.y + Math.sin(a) * d, state.cycles, playerId)) {
          return d;
        }
      }
      return distance + 1;
    };

    const fwd = probe(0, 76 + (playerId % 3) * 10);
    const leftNear = probe(-0.52, 78);
    const leftWide = probe(-1.05, 72);
    const rightNear = probe(0.52, 78);
    const rightWide = probe(1.05, 72);

    if (fwd > 54 && leftNear > 28 && rightNear > 28) {
      const weave = Math.sin(time * (1.8 + playerId * 0.45) + playerId * 1.9);
      return {
        ...EMPTY_INPUT(),
        left: weave > 0.78,
        right: weave < -0.78,
        action: fwd > 72 && me.boost > 55 + playerId * 8,
      };
    }

    const leftScore = leftNear + leftWide * 0.6;
    const rightScore = rightNear + rightWide * 0.6;
    return {
      ...EMPTY_INPUT(),
      left: leftScore >= rightScore,
      right: rightScore > leftScore,
      action: false,
    };
  },

  getHud(state: TronState) {
    return {
      timerText: `FIRST TO ${state.targetWins}`,
      bannerText: state.banner,
      entries: state.cycles.map((c) => ({
        playerId: c.id,
        value: `${c.wins}/${state.targetWins}`,
        badge: c.alive ? `${Math.round(c.boost)}%` : 'OUT',
        alive: c.alive,
        highlight: c.wins >= state.targetWins - 1 && c.wins > 0,
      })),
    };
  },

  getResult(state: TronState): RoundResult | null {
    if (!state.finished) return null;
    const sorted = [...state.cycles].sort((a, b) => {
      if (a.wins !== b.wins) return b.wins - a.wins;
      return b.trail.length - a.trail.length;
    });
    const best = sorted[0];
    const winners = sorted.filter((c) => c.wins === best.wins).map((c) => c.id);

    const stats: Record<number, string> = {};
    for (const c of state.cycles) {
      stats[c.id] = `${c.wins}/${state.targetWins} wins`;
    }

    return {
      winnerIds: winners,
      rankings: sorted.map((c) => c.id),
      summary: `Reached ${state.targetWins} round wins!`,
      statLabel: 'Score',
      stats,
    };
  },
};
