import { EMPTY_INPUT, GameConfig, GameEngine, GameInput, PlayerId, RoundResult } from '../types';
import {
  ARENA_HALF,
  angleTo,
  clamp,
  dist,
  normalizeAngle,
} from './utils';

export interface SumoPlayer {
  id: PlayerId;
  x: number;
  y: number;
  vx: number;
  vy: number;
  angle: number;
  radius: number;
  alive: boolean;
  dashCooldown: number;
  dashTimer: number;
  wins: number;
  kos: number;
  lastHitBy: PlayerId | null;
}

export interface SumoRipple {
  x: number;
  y: number;
  r: number;
  life: number;
}

export interface SumoPushState {
  activePlayers: PlayerId[];
  players: SumoPlayer[];
  arenaRadius: number;
  minRadius: number;
  ripples: SumoRipple[];
  targetWins: number;
  round: number;
  roundElapsed: number;
  resetTimer: number;
  banner: string | undefined;
  elapsed: number;
  finished: boolean;
}

const INITIAL_RADIUS = 166;
const MIN_RADIUS = 44;
const SUMO_RADIUS = 20;
const TARGET_WINS = 3;

// Canonical corner angles by stable PlayerId matching control zones:
// P0 Red = Bottom-Left, P1 Blue = Top-Right, P2 Gold = Top-Left, P3 Mint = Bottom-Right
const SPAWN_ANGLES: Record<number, number> = {
  0: Math.PI * 0.75,
  1: -Math.PI * 0.25,
  2: -Math.PI * 0.75,
  3: Math.PI * 0.25,
};

function spawnPositions(_activePlayers: PlayerId[], players: SumoPlayer[]): void {
  players.forEach((p) => {
    const a = SPAWN_ANGLES[p.id] ?? -Math.PI * 0.25;
    const r = 82;
    p.x = ARENA_HALF + Math.cos(a) * r;
    p.y = ARENA_HALF + Math.sin(a) * r;
    p.vx = 0;
    p.vy = 0;
    p.angle = normalizeAngle(a + Math.PI);
    p.alive = true;
    p.dashCooldown = 0;
    p.dashTimer = 0;
    p.lastHitBy = null;
  });
}

export const sumoPushEngine: GameEngine<SumoPushState> = {
  id: 'sumo_push',

  createInitialState(config: GameConfig): SumoPushState {
    const players: SumoPlayer[] = config.activePlayers.map((id) => ({
      id,
      x: ARENA_HALF,
      y: ARENA_HALF,
      vx: 0,
      vy: 0,
      angle: 0,
      radius: SUMO_RADIUS,
      alive: true,
      dashCooldown: 0,
      dashTimer: 0,
      wins: 0,
      kos: 0,
      lastHitBy: null,
    }));
    spawnPositions(config.activePlayers, players);

    return {
      activePlayers: [...config.activePlayers],
      players,
      arenaRadius: INITIAL_RADIUS,
      minRadius: MIN_RADIUS,
      ripples: [],
      targetWins: TARGET_WINS,
      round: 1,
      roundElapsed: 0,
      resetTimer: 0,
      banner: undefined,
      elapsed: 0,
      finished: false,
    };
  },

  step(state: SumoPushState, dt: number, inputs: Record<PlayerId, GameInput>): SumoPushState {
    if (state.finished) return state;

    const elapsed = state.elapsed + dt;
    const players = state.players.map((p) => ({ ...p }));
    const ripples = state.ripples
      .map((r) => ({ ...r, r: r.r + 75 * dt, life: r.life - dt }))
      .filter((r) => r.life > 0);

    // Pause briefly between rounds before resetting island
    if (state.resetTimer > 0) {
      const nextReset = state.resetTimer - dt;
      if (nextReset <= 0) {
        spawnPositions(state.activePlayers, players);
        return {
          ...state,
          players,
          ripples: [],
          arenaRadius: INITIAL_RADIUS,
          round: state.round + 1,
          roundElapsed: 0,
          resetTimer: 0,
          banner: undefined,
          elapsed,
        };
      }
      return { ...state, players, ripples, resetTimer: nextReset, elapsed };
    }

    const roundElapsed = state.roundElapsed + dt;
    const shrinkProgress = clamp(roundElapsed / 24, 0, 1);
    const arenaRadius = INITIAL_RADIUS - (INITIAL_RADIUS - state.minRadius) * shrinkProgress;

    for (const p of players) {
      if (!p.alive) continue;
      if (p.dashCooldown > 0) p.dashCooldown = Math.max(0, p.dashCooldown - dt);
      if (p.dashTimer > 0) p.dashTimer = Math.max(0, p.dashTimer - dt);

      const inp = inputs[p.id] ?? EMPTY_INPUT();
      const stickMag = inp.stickActive ? Math.hypot(inp.steerX, inp.steerY) : 0;
      if (stickMag > 0.14) {
        const desired = Math.atan2(inp.steerY, inp.steerX);
        const diff = normalizeAngle(desired - p.angle);
        p.angle = normalizeAngle(p.angle + clamp(diff * 10, -6, 6) * dt);
        const thrust = 190 * clamp(stickMag, 0.35, 1);
        p.vx += Math.cos(desired) * thrust * dt;
        p.vy += Math.sin(desired) * thrust * dt;
      } else {
        const turn = (inp.right ? 1 : 0) - (inp.left ? 1 : 0);
        p.angle = normalizeAngle(p.angle + turn * 4.0 * dt);
        const thrust = inp.up ? 195 : 120;
        p.vx += Math.cos(p.angle) * thrust * dt;
        p.vy += Math.sin(p.angle) * thrust * dt;
      }

      if ((inp.action || inp.tap) && p.dashCooldown <= 0) {
        p.vx += Math.cos(p.angle) * 185;
        p.vy += Math.sin(p.angle) * 185;
        p.dashCooldown = 1.65;
        p.dashTimer = 0.28;
      }

      // Friction
      const drag = Math.pow(0.18, dt);
      p.vx *= drag;
      p.vy *= drag;

      p.x += p.vx * dt;
      p.y += p.vy * dt;
    }

    // Sumo elastic bumps
    for (let i = 0; i < players.length; i++) {
      for (let j = i + 1; j < players.length; j++) {
        const a = players[i];
        const b = players[j];
        if (!a.alive || !b.alive) continue;
        const d = dist(a.x, a.y, b.x, b.y);
        const minDist = a.radius + b.radius;
        if (d < minDist && d > 0.001) {
          const nx = (b.x - a.x) / d;
          const ny = (b.y - a.y) / d;
          const overlap = (minDist - d) * 0.5 + 0.5;
          a.x -= nx * overlap;
          a.y -= ny * overlap;
          b.x += nx * overlap;
          b.y += ny * overlap;

          const aPower = a.dashTimer > 0 ? 1.55 : 1;
          const bPower = b.dashTimer > 0 ? 1.55 : 1;
          const relVx = b.vx - a.vx;
          const relVy = b.vy - a.vy;
          const impact = -(relVx * nx + relVy * ny);
          const bounce = Math.max(95, impact * 0.95 + 75);

          a.vx -= nx * bounce * bPower * 0.72;
          a.vy -= ny * bounce * bPower * 0.72;
          b.vx += nx * bounce * aPower * 0.72;
          b.vy += ny * bounce * aPower * 0.72;

          a.lastHitBy = b.id;
          b.lastHitBy = a.id;
          ripples.push({ x: (a.x + b.x) * 0.5, y: (a.y + b.y) * 0.5, r: 8, life: 0.35 });
        }
      }
    }

    // Check ring outs
    for (const p of players) {
      if (!p.alive) continue;
      const dFromCenter = dist(p.x, p.y, ARENA_HALF, ARENA_HALF);
      if (dFromCenter > arenaRadius + 6) {
        p.alive = false;
        ripples.push({ x: p.x, y: p.y, r: 10, life: 0.75 });
        if (p.lastHitBy !== null && p.lastHitBy !== p.id) {
          const attacker = players.find((k) => k.id === p.lastHitBy);
          if (attacker) attacker.kos += 1;
        }
      }
    }

    const alive = players.filter((p) => p.alive);
    if (alive.length <= 1) {
      let banner = 'DRAW ROUND!';
      if (alive.length === 1) {
        alive[0].wins += 1;
        banner = `P${alive[0].id + 1} +1 POINT!`;
      }
      const winner = players.find((p) => p.wins >= state.targetWins);
      if (winner) {
        return {
          ...state,
          players,
          arenaRadius,
          ripples,
          roundElapsed,
          elapsed,
          banner: `P${winner.id + 1} WINS!`,
          finished: true,
        };
      }
      return {
        ...state,
        players,
        arenaRadius,
        ripples,
        roundElapsed,
        resetTimer: 1.15,
        banner,
        elapsed,
      };
    }

    return {
      ...state,
      players,
      arenaRadius,
      ripples,
      roundElapsed,
      banner: arenaRadius < 100 ? 'SHRINKING!' : undefined,
      elapsed,
    };
  },

  computeBotInput(state: SumoPushState, playerId: PlayerId): GameInput {
    const me = state.players.find((p) => p.id === playerId);
    if (!me || !me.alive) return EMPTY_INPUT();

    const centerDist = dist(me.x, me.y, ARENA_HALF, ARENA_HALF);
    const enemies = state.players.filter((p) => p.alive && p.id !== playerId);

    // Retreat to center if near edge
    let tx = ARENA_HALF;
    let ty = ARENA_HALF;
    let dash = false;

    if (centerDist < state.arenaRadius * 0.58 && enemies.length > 0) {
      enemies.sort(
        (a, b) =>
          dist(b.x, b.y, ARENA_HALF, ARENA_HALF) - dist(a.x, a.y, ARENA_HALF, ARENA_HALF)
      );
      const target = enemies[0];
      tx = target.x;
      ty = target.y;
      dash = dist(me.x, me.y, target.x, target.y) < 95 && centerDist < state.arenaRadius * 0.52;
    }

    const desired =
      angleTo(me.x, me.y, tx, ty) +
      Math.sin(state.elapsed * (2.1 + playerId * 0.35) + playerId * 2.1) * 0.34;
    const diff = normalizeAngle(desired - me.angle);

    return {
      ...EMPTY_INPUT(),
      left: diff < -0.14,
      right: diff > 0.14,
      up: true,
      action: dash && Math.abs(diff) < 0.45 && me.dashCooldown <= 0,
    };
  },

  getHud(state: SumoPushState) {
    return {
      timerText: `FIRST TO ${state.targetWins}`,
      bannerText: state.banner,
      entries: state.players.map((p) => ({
        playerId: p.id,
        value: `${p.wins}/${state.targetWins}`,
        badge: p.alive ? (p.kos > 0 ? `${p.kos}KO` : undefined) : 'OUT',
        alive: p.alive,
        highlight: p.wins >= state.targetWins - 1 && p.wins > 0,
      })),
    };
  },

  getResult(state: SumoPushState): RoundResult | null {
    if (!state.finished) return null;
    const sorted = [...state.players].sort((a, b) => {
      if (a.wins !== b.wins) return b.wins - a.wins;
      return b.kos - a.kos;
    });
    const best = sorted[0];
    const winners = sorted.filter((p) => p.wins === best.wins).map((p) => p.id);

    const stats: Record<number, string> = {};
    for (const p of state.players) {
      stats[p.id] = `${p.wins}/${state.targetWins} pts · ${p.kos} KO`;
    }

    return {
      winnerIds: winners,
      rankings: sorted.map((p) => p.id),
      summary: `Reached ${state.targetWins} ring wins!`,
      statLabel: 'Score',
      stats,
    };
  },
};
