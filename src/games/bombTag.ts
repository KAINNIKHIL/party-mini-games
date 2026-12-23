import { EMPTY_INPUT, GameConfig, GameEngine, GameInput, PlayerId, RoundResult } from '../types';
import { ARENA_SIZE, angleTo, clamp, dist, mulberry32, normalizeAngle } from './utils';

export interface TagPlayer {
  id: PlayerId;
  x: number;
  y: number;
  angle: number;
  vx: number;
  vy: number;
  coins: number;
  alive: boolean;
  dashCooldown: number;
  dashTimer: number;
  radius: number;
}

export interface TagCoin {
  id: number;
  x: number;
  y: number;
  value: number;
}

export interface BombTagState {
  activePlayers: PlayerId[];
  players: TagPlayer[];
  coins: TagCoin[];
  bombHolder: PlayerId | null;
  bombTimer: number;
  passCooldown: number;
  blastEffect: { x: number; y: number; life: number } | null;
  nextCoinId: number;
  coinSpawnTimer: number;
  targetCoins: number;
  elapsed: number;
  rngState: number;
  finished: boolean;
}

// Canonical corner spawns matching control zones:
// P0 Red = Bottom-Left, P1 Blue = Top-Right, P2 Gold = Top-Left, P3 Mint = Bottom-Right
const SPAWNS = [
  { x: 76, y: ARENA_SIZE - 76, angle: -Math.PI * 0.25 },
  { x: ARENA_SIZE - 76, y: 76, angle: Math.PI * 0.75 },
  { x: 76, y: 76, angle: Math.PI * 0.25 },
  { x: ARENA_SIZE - 76, y: ARENA_SIZE - 76, angle: -Math.PI * 0.75 },
];

const PLAYER_RADIUS = 16;
const TARGET_COINS = 15;
const BOMB_DURATION = 11.5;

function rand(state: { rngState: number }): number {
  const f = mulberry32(state.rngState);
  const v = f();
  state.rngState = (state.rngState + 1013904223) >>> 0;
  return v;
}

function spawnCoin(state: BombTagState): TagCoin {
  return {
    id: state.nextCoinId++,
    x: 42 + rand(state) * (ARENA_SIZE - 84),
    y: 42 + rand(state) * (ARENA_SIZE - 84),
    value: rand(state) < 0.2 ? 3 : 1,
  };
}

export const bombTagEngine: GameEngine<BombTagState> = {
  id: 'bomb_tag',

  createInitialState(config: GameConfig): BombTagState {
    const players: TagPlayer[] = config.activePlayers.map((id) => {
      const sp = SPAWNS[id];
      return {
        id,
        x: sp.x,
        y: sp.y,
        angle: sp.angle,
        vx: 0,
        vy: 0,
        coins: 0,
        alive: true,
        dashCooldown: 0,
        dashTimer: 0,
        radius: PLAYER_RADIUS,
      };
    });

    const state: BombTagState = {
      activePlayers: [...config.activePlayers],
      players,
      coins: [],
      bombHolder: config.activePlayers[config.activePlayers.length - 1] ?? null,
      bombTimer: BOMB_DURATION,
      passCooldown: 0.8,
      blastEffect: null,
      nextCoinId: 1,
      coinSpawnTimer: 1.4,
      targetCoins: TARGET_COINS,
      elapsed: 0,
      rngState: (config.seed ?? Date.now()) >>> 0,
      finished: false,
    };

    for (let i = 0; i < 6; i++) {
      state.coins.push(spawnCoin(state));
    }
    return state;
  },

  step(state: BombTagState, dt: number, inputs: Record<PlayerId, GameInput>): BombTagState {
    if (state.finished) return state;

    const next: BombTagState = {
      ...state,
      elapsed: state.elapsed + dt,
      players: state.players.map((p) => ({ ...p })),
      coins: [...state.coins],
      passCooldown: Math.max(0, state.passCooldown - dt),
      bombTimer: state.bombTimer - dt,
      coinSpawnTimer: state.coinSpawnTimer - dt,
      blastEffect: state.blastEffect
        ? { ...state.blastEffect, life: state.blastEffect.life - dt }
        : null,
    };
    if (next.blastEffect && next.blastEffect.life <= 0) next.blastEffect = null;

    // Move players (smooth analog joystick or auto-jog steering + dash!)
    for (const p of next.players) {
      if (!p.alive) continue;
      if (p.dashCooldown > 0) p.dashCooldown = Math.max(0, p.dashCooldown - dt);
      if (p.dashTimer > 0) p.dashTimer = Math.max(0, p.dashTimer - dt);

      const inp = inputs[p.id] ?? EMPTY_INPUT();
      const isHolder = next.bombHolder === p.id;
      const baseSpd = isHolder ? 132 : 114;
      const spd = p.dashTimer > 0 ? baseSpd + 135 : baseSpd;

      const stickMag = inp.stickActive ? Math.hypot(inp.steerX, inp.steerY) : 0;
      if (stickMag > 0.14) {
        const desired = Math.atan2(inp.steerY, inp.steerX);
        const diff = normalizeAngle(desired - p.angle);
        p.angle = normalizeAngle(p.angle + clamp(diff * 12, -8, 8) * dt);
        const mult = clamp(stickMag, 0.4, 1);
        p.vx = Math.cos(desired) * spd * mult;
        p.vy = Math.sin(desired) * spd * mult;
      } else {
        const turn = (inp.right ? 1 : 0) - (inp.left ? 1 : 0);
        p.angle = normalizeAngle(p.angle + turn * 4.2 * dt);
        p.vx = Math.cos(p.angle) * spd;
        p.vy = Math.sin(p.angle) * spd;
      }

      if ((inp.action || inp.tap) && p.dashCooldown <= 0) {
        p.dashTimer = 0.25;
        p.dashCooldown = 1.45;
      }

      p.x = clamp(p.x + p.vx * dt, p.radius + 14, ARENA_SIZE - p.radius - 14);
      p.y = clamp(p.y + p.vy * dt, p.radius + 14, ARENA_SIZE - p.radius - 14);

      // Bounce slightly off walls by flipping angle component
      if (p.x <= p.radius + 15 && Math.cos(p.angle) < 0) p.angle = normalizeAngle(Math.PI - p.angle);
      if (p.x >= ARENA_SIZE - p.radius - 15 && Math.cos(p.angle) > 0) p.angle = normalizeAngle(Math.PI - p.angle);
      if (p.y <= p.radius + 15 && Math.sin(p.angle) < 0) p.angle = normalizeAngle(-p.angle);
      if (p.y >= ARENA_SIZE - p.radius - 15 && Math.sin(p.angle) > 0) p.angle = normalizeAngle(-p.angle);
    }

    // Collect coins
    const remainingCoins: TagCoin[] = [];
    for (const coin of next.coins) {
      let taken = false;
      for (const p of next.players) {
        if (!p.alive) continue;
        if (dist(p.x, p.y, coin.x, coin.y) < p.radius + 11) {
          p.coins += coin.value;
          taken = true;
          break;
        }
      }
      if (!taken) remainingCoins.push(coin);
    }
    next.coins = remainingCoins;

    if (next.coinSpawnTimer <= 0 && next.coins.length < 8) {
      next.coins.push(spawnCoin(next));
      next.coinSpawnTimer = 1.6;
    }

    // Bomb pass on bump
    for (let i = 0; i < next.players.length; i++) {
      for (let j = i + 1; j < next.players.length; j++) {
        const a = next.players[i];
        const b = next.players[j];
        if (!a.alive || !b.alive) continue;
        const d = dist(a.x, a.y, b.x, b.y);
        const minDist = a.radius + b.radius;
        if (d < minDist && d > 0.001) {
          const nx = (b.x - a.x) / d;
          const ny = (b.y - a.y) / d;
          const push = (minDist - d) * 0.5 + 1;
          a.x = clamp(a.x - nx * push, a.radius + 14, ARENA_SIZE - a.radius - 14);
          a.y = clamp(a.y - ny * push, a.radius + 14, ARENA_SIZE - a.radius - 14);
          b.x = clamp(b.x + nx * push, b.radius + 14, ARENA_SIZE - b.radius - 14);
          b.y = clamp(b.y + ny * push, b.radius + 14, ARENA_SIZE - b.radius - 14);

          if (next.passCooldown <= 0) {
            if (next.bombHolder === a.id) {
              next.bombHolder = b.id;
              next.passCooldown = 0.7;
            } else if (next.bombHolder === b.id) {
              next.bombHolder = a.id;
              next.passCooldown = 0.7;
            }
          }
        }
      }
    }

    // Bomb explosion!
    if (next.bombTimer <= 0 && next.bombHolder !== null) {
      const victim = next.players.find((p) => p.id === next.bombHolder);
      if (victim) {
        next.blastEffect = { x: victim.x, y: victim.y, life: 0.65 };
        victim.coins = Math.max(0, victim.coins - 4);
      }
      // Reassign bomb to next player with highest coins (keeps match spicy!)
      const candidates = next.players.filter((p) => p.id !== next.bombHolder);
      if (candidates.length > 0) {
        candidates.sort((a, b) => b.coins - a.coins);
        next.bombHolder = candidates[0].id;
      }
      next.bombTimer = BOMB_DURATION;
      next.passCooldown = 1.1;
    }

    next.finished = next.players.some((p) => p.coins >= next.targetCoins);
    return next;
  },

  computeBotInput(state: BombTagState, playerId: PlayerId): GameInput {
    const me = state.players.find((p) => p.id === playerId);
    if (!me || !me.alive) return EMPTY_INPUT();

    const isHolder = state.bombHolder === playerId;
    let tx = me.x;
    let ty = me.y;
    let dash = false;

    if (isHolder) {
      const others = state.players.filter((p) => p.id !== playerId);
      if (others.length > 0) {
        others.sort((a, b) => dist(me.x, me.y, a.x, a.y) - dist(me.x, me.y, b.x, b.y));
        tx = others[0].x;
        ty = others[0].y;
        dash = dist(me.x, me.y, tx, ty) < 110;
      }
    } else {
      const holder = state.players.find((p) => p.id === state.bombHolder);
      if (holder && dist(me.x, me.y, holder.x, holder.y) < 115) {
        tx = me.x + (me.x - holder.x);
        ty = me.y + (me.y - holder.y);
        dash = dist(me.x, me.y, holder.x, holder.y) < 75;
      } else if (state.coins.length > 0) {
        const sortedCoins = [...state.coins].sort(
          (a, b) => dist(me.x, me.y, a.x, a.y) - dist(me.x, me.y, b.x, b.y)
        );
        tx = sortedCoins[0].x;
        ty = sortedCoins[0].y;
      }
    }

    const desired = angleTo(me.x, me.y, tx, ty);
    const diff = normalizeAngle(desired - me.angle);
    return {
      ...EMPTY_INPUT(),
      left: diff < -0.15,
      right: diff > 0.15,
      up: true,
      action: dash && me.dashCooldown <= 0,
    };
  },

  getHud(state: BombTagState) {
    return {
      timerText: `${state.targetCoins} COINS`,
      bannerText: `💣 ${Math.max(0, state.bombTimer).toFixed(1)}s`,
      entries: state.players.map((p) => ({
        playerId: p.id,
        value: `${p.coins}/${state.targetCoins}`,
        badge: state.bombHolder === p.id ? '💣' : undefined,
        alive: true,
        highlight: state.bombHolder === p.id || p.coins >= state.targetCoins - 3,
      })),
    };
  },

  getResult(state: BombTagState): RoundResult | null {
    if (!state.finished) return null;
    const sorted = [...state.players].sort((a, b) => b.coins - a.coins);
    const top = sorted[0].coins;
    const winners = sorted.filter((p) => p.coins === top).map((p) => p.id);
    const stats: Record<number, string> = {};
    for (const p of state.players) {
      stats[p.id] = `${p.coins}/${state.targetCoins} coins`;
    }
    return {
      winnerIds: winners,
      rankings: sorted.map((p) => p.id),
      summary: `Reached ${state.targetCoins} coins!`,
      statLabel: 'Coins',
      stats,
    };
  },
};
