import { EMPTY_INPUT, GameConfig, GameEngine, GameInput, PlayerId, RoundResult } from '../types';
import { ARENA_HALF, ARENA_SIZE, clamp, dist } from './utils';

export type EdgeSide = 'bottom' | 'top' | 'left' | 'right';

export interface HockeyPaddle {
  id: PlayerId;
  side: EdgeSide;
  pos: number;
  /** 0..1 inward lunge animation when SLAP is triggered */
  slap: number;
  slapCooldown: number;
  /** Edge-trigger latch: prevents repeated slap activations from a single held press */
  slapArmed: boolean;
  lives: number;
  alive: boolean;
  saves: number;
}

export interface HockeyPuck {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  lastHitBy: PlayerId | null;
}

export interface AirHockeyState {
  activePlayers: PlayerId[];
  paddles: HockeyPaddle[];
  puck: HockeyPuck;
  serveTimer: number;
  elapsed: number;
  speedLevel: number;
  currentPaddleSpeed: number;
  currentPuckTargetSpeed: number;
  finished: boolean;
  eliminationOrder: PlayerId[];
  flashSide: EdgeSide | null;
  flashTimer: number;
  lastSlapPlayer: PlayerId | null;
}

const PADDLE_HALF = 36;
const PADDLE_THICK = 14;
const GOAL_MIN = 70;
const GOAL_MAX = 330;
const PUCK_RADIUS = 11;
const START_LIVES = 3;

// Smooth progressive match speed ramp (reset on new match)
const SPEED_RAMP_DURATION = 60;
const BASE_PUCK_SPEED = 200;
const MAX_NORMAL_PUCK_SPEED = 390;
const MAX_SLAP_PUCK_SPEED = 520; // noticeably stronger controlled ceiling
const SLAP_SPEED_MULTIPLIER = 1.55;
const SLAP_LUNGE_PX = 22;
const SLAP_COOLDOWN = 0.55;
const BASE_PADDLE_SPEED = 245;
const MAX_PADDLE_SPEED = 395;

const SIDE_FOR_ID: EdgeSide[] = ['bottom', 'top', 'left', 'right'];

export function getPaddleCoords(p: HockeyPaddle): { x: number; y: number; w: number; h: number } {
  const lunge = p.slap * SLAP_LUNGE_PX;
  switch (p.side) {
    case 'bottom':
      return { x: p.pos - PADDLE_HALF, y: ARENA_SIZE - 30 - lunge, w: PADDLE_HALF * 2, h: PADDLE_THICK };
    case 'top':
      return { x: p.pos - PADDLE_HALF, y: 16 + lunge, w: PADDLE_HALF * 2, h: PADDLE_THICK };
    case 'left':
      return { x: 16 + lunge, y: p.pos - PADDLE_HALF, w: PADDLE_THICK, h: PADDLE_HALF * 2 };
    case 'right':
      return { x: ARENA_SIZE - 30 - lunge, y: p.pos - PADDLE_HALF, w: PADDLE_THICK, h: PADDLE_HALF * 2 };
  }
}

function computeSpeeds(elapsed: number): {
  speedLevel: number;
  puckSpeed: number;
  paddleSpeed: number;
} {
  const speedLevel = clamp(elapsed / SPEED_RAMP_DURATION, 0, 1);
  return {
    speedLevel,
    puckSpeed: BASE_PUCK_SPEED + (MAX_NORMAL_PUCK_SPEED - BASE_PUCK_SPEED) * speedLevel,
    paddleSpeed: BASE_PADDLE_SPEED + (MAX_PADDLE_SPEED - BASE_PADDLE_SPEED) * speedLevel,
  };
}

function resetPuck(seed: number, speed: number): HockeyPuck {
  const angle = (seed * 1.9 + 0.55) % (Math.PI * 2);
  const safeAngle = Math.abs(Math.sin(angle)) < 0.35 ? angle + 0.6 : angle;
  return {
    x: ARENA_HALF,
    y: ARENA_HALF,
    vx: Math.cos(safeAngle) * speed,
    vy: Math.sin(safeAngle) * speed,
    radius: PUCK_RADIUS,
    lastHitBy: null,
  };
}

export const airHockeyEngine: GameEngine<AirHockeyState> = {
  id: 'air_hockey',

  createInitialState(config: GameConfig): AirHockeyState {
    const sortedIds = [...config.activePlayers].sort((a, b) => a - b);
    const paddles: HockeyPaddle[] = sortedIds.map((id, idx) => ({
      id,
      side:
        sortedIds.length === 2
          ? idx === 0
            ? 'bottom'
            : 'top'
          : SIDE_FOR_ID[id] ?? SIDE_FOR_ID[idx],
      pos: ARENA_HALF,
      slap: 0,
      slapCooldown: 0,
      slapArmed: true,
      lives: START_LIVES,
      alive: true,
      saves: 0,
    }));

    const { speedLevel, puckSpeed, paddleSpeed } = computeSpeeds(0);

    return {
      activePlayers: [...sortedIds],
      paddles,
      puck: resetPuck(1, puckSpeed),
      serveTimer: 0.7,
      elapsed: 0,
      speedLevel,
      currentPaddleSpeed: paddleSpeed,
      currentPuckTargetSpeed: puckSpeed,
      finished: false,
      eliminationOrder: [],
      flashSide: null,
      flashTimer: 0,
      lastSlapPlayer: null,
    };
  },

  step(state: AirHockeyState, dt: number, inputs: Record<PlayerId, GameInput>): AirHockeyState {
    if (state.finished) return state;

    const elapsed = state.elapsed + dt;
    const { speedLevel, puckSpeed, paddleSpeed } = computeSpeeds(elapsed);
    const paddles = state.paddles.map((p) => ({ ...p }));
    const puck = { ...state.puck };
    const eliminationOrder = [...state.eliminationOrder];
    let serveTimer = Math.max(0, state.serveTimer - dt);
    let flashTimer = Math.max(0, state.flashTimer - dt);
    let flashSide = flashTimer > 0 ? state.flashSide : null;
    let lastSlapPlayer = state.lastSlapPlayer;

    for (const p of paddles) {
      if (!p.alive) continue;
      const inp = inputs[p.id] ?? EMPTY_INPUT();
      let move = 0;
      if (inp.stickActive) {
        move = p.side === 'bottom' || p.side === 'top' ? inp.steerX : inp.steerY;
      } else {
        move = (inp.right ? 1 : 0) - (inp.left ? 1 : 0);
      }
      p.pos = clamp(p.pos + move * paddleSpeed * dt, 78, ARENA_SIZE - 78);

      if (p.slapCooldown > 0) p.slapCooldown = Math.max(0, p.slapCooldown - dt);
      const wantSlap = inp.action || inp.tap;
      if (!wantSlap) {
        p.slapArmed = true;
      }
      // Edge-triggered slap: ONE powerful lunge per button press (cannot spam while held)
      if (wantSlap && p.slapArmed && p.slapCooldown <= 0) {
        p.slap = 1;
        p.slapCooldown = SLAP_COOLDOWN;
        p.slapArmed = false;
        lastSlapPlayer = p.id;
      } else {
        p.slap = Math.max(0, p.slap - dt * 4.5);
      }
    }

    if (serveTimer <= 0) {
      puck.x += puck.vx * dt;
      puck.y += puck.vy * dt;

      // Gently guide puck speed toward progressive target (allow slap boosts to glide above normal up to MAX_SLAP_PUCK_SPEED)
      const curSpd = Math.hypot(puck.vx, puck.vy);
      if (curSpd > 0.1) {
        const decayRate = curSpd > puckSpeed ? 0.55 : 1.8;
        const nextSpd = clamp(
          curSpd + (puckSpeed - curSpd) * clamp(decayRate * dt, 0, 1),
          BASE_PUCK_SPEED,
          MAX_SLAP_PUCK_SPEED
        );
        puck.vx = (puck.vx / curSpd) * nextSpd;
        puck.vy = (puck.vy / curSpd) * nextSpd;
      }

      // Paddle collisions
      for (const p of paddles) {
        if (!p.alive) continue;
        const r = getPaddleCoords(p);
        const nx = clamp(puck.x, r.x, r.x + r.w);
        const ny = clamp(puck.y, r.y, r.y + r.h);
        if (dist(puck.x, puck.y, nx, ny) < puck.radius) {
          const isSlap = p.slap > 0.15;
          const curSpeed = Math.hypot(puck.vx, puck.vy);
          const speed = isSlap
            ? clamp(
                Math.max(curSpeed * SLAP_SPEED_MULTIPLIER, puckSpeed * 1.48),
                330,
                MAX_SLAP_PUCK_SPEED
              )
            : clamp(
                Math.max(curSpeed * 1.03, puckSpeed),
                BASE_PUCK_SPEED,
                MAX_NORMAL_PUCK_SPEED
              );

          const offset =
            p.side === 'bottom' || p.side === 'top'
              ? (puck.x - p.pos) / PADDLE_HALF
              : (puck.y - p.pos) / PADDLE_HALF;

          if (p.side === 'bottom') {
            puck.y = r.y - puck.radius - 2;
            puck.vx = offset * speed * 0.68;
            puck.vy = -Math.sqrt(Math.max(4000, speed * speed - puck.vx * puck.vx));
          } else if (p.side === 'top') {
            puck.y = r.y + r.h + puck.radius + 2;
            puck.vx = offset * speed * 0.68;
            puck.vy = Math.sqrt(Math.max(4000, speed * speed - puck.vx * puck.vx));
          } else if (p.side === 'left') {
            puck.x = r.x + r.w + puck.radius + 2;
            puck.vy = offset * speed * 0.68;
            puck.vx = Math.sqrt(Math.max(4000, speed * speed - puck.vy * puck.vy));
          } else {
            puck.x = r.x - puck.radius - 2;
            puck.vy = offset * speed * 0.68;
            puck.vx = -Math.sqrt(Math.max(4000, speed * speed - puck.vy * puck.vy));
          }
          puck.lastHitBy = p.id;
          p.saves += 1;
        }
      }

      // Edges / Goals
      const checkEdge = (side: EdgeSide, out: boolean, inGoalRange: boolean) => {
        if (!out) return false;
        const defender = paddles.find((p) => p.side === side && p.alive);
        if (defender && inGoalRange) {
          defender.lives -= 1;
          flashSide = side;
          flashTimer = 0.45;
          if (defender.lives <= 0) {
            defender.alive = false;
            if (!eliminationOrder.includes(defender.id)) {
              eliminationOrder.push(defender.id);
            }
          }
          const served = resetPuck(elapsed * 7 + defender.id * 3, puckSpeed);
          puck.x = served.x;
          puck.y = served.y;
          puck.vx = served.vx;
          puck.vy = served.vy;
          puck.lastHitBy = null;
          serveTimer = 0.85;
          return true;
        }
        return false;
      };

      const inHGoal = puck.x > GOAL_MIN && puck.x < GOAL_MAX;
      const inVGoal = puck.y > GOAL_MIN && puck.y < GOAL_MAX;

      if (puck.y < 14 + puck.radius) {
        if (!checkEdge('top', true, inHGoal)) {
          puck.y = 14 + puck.radius;
          puck.vy = Math.abs(puck.vy);
        }
      } else if (puck.y > ARENA_SIZE - 14 - puck.radius) {
        if (!checkEdge('bottom', true, inHGoal)) {
          puck.y = ARENA_SIZE - 14 - puck.radius;
          puck.vy = -Math.abs(puck.vy);
        }
      }

      if (puck.x < 14 + puck.radius) {
        if (!checkEdge('left', true, inVGoal)) {
          puck.x = 14 + puck.radius;
          puck.vx = Math.abs(puck.vx);
        }
      } else if (puck.x > ARENA_SIZE - 14 - puck.radius) {
        if (!checkEdge('right', true, inVGoal)) {
          puck.x = ARENA_SIZE - 14 - puck.radius;
          puck.vx = -Math.abs(puck.vx);
        }
      }
    }

    const alive = paddles.filter((p) => p.alive);
    const finished = alive.length <= 1;

    return {
      ...state,
      paddles,
      puck,
      serveTimer,
      elapsed,
      speedLevel,
      currentPaddleSpeed: paddleSpeed,
      currentPuckTargetSpeed: puckSpeed,
      finished,
      eliminationOrder,
      flashSide,
      flashTimer,
      lastSlapPlayer,
    };
  },

  computeBotInput(state: AirHockeyState, playerId: PlayerId): GameInput {
    const me = state.paddles.find((p) => p.id === playerId);
    if (!me || !me.alive) return EMPTY_INPUT();

    const target = me.side === 'bottom' || me.side === 'top' ? state.puck.x : state.puck.y;
    const wobble = Math.sin(state.elapsed * 2.1 + playerId * 1.9) * 52;
    const diff = target + wobble - me.pos;
    const close =
      (me.side === 'bottom' && state.puck.y > 325) ||
      (me.side === 'top' && state.puck.y < 75) ||
      (me.side === 'left' && state.puck.x < 75) ||
      (me.side === 'right' && state.puck.x > 325);

    return {
      ...EMPTY_INPUT(),
      left: diff < -32,
      right: diff > 32,
      action: close && Math.abs(diff) < 34 && me.slapCooldown <= 0 && me.slapArmed,
    };
  },

  getHud(state: AirHockeyState) {
    const speedMult = (1 + state.speedLevel * 0.95).toFixed(1);
    return {
      timerText: `${START_LIVES} LIVES · ${speedMult}x`,
      bannerText: state.serveTimer > 0.15 ? 'GET READY!' : undefined,
      entries: state.paddles.map((p) => ({
        playerId: p.id,
        value: p.alive ? '●'.repeat(Math.max(0, p.lives)) : 'OUT',
        badge: p.saves > 0 ? `${p.saves}sv` : undefined,
        alive: p.alive,
      })),
    };
  },

  getResult(state: AirHockeyState): RoundResult | null {
    if (!state.finished) return null;
    const sorted = [...state.paddles].sort((a, b) => {
      if (a.alive !== b.alive) return a.alive ? -1 : 1;
      if (a.lives !== b.lives) return b.lives - a.lives;
      return b.saves - a.saves;
    });
    const best = sorted[0];
    const winners = sorted
      .filter((p) => p.alive === best.alive && p.lives === best.lives)
      .map((p) => p.id);

    const stats: Record<number, string> = {};
    for (const p of state.paddles) {
      stats[p.id] = `${p.lives} lives · ${p.saves} saves`;
    }

    return {
      winnerIds: winners,
      rankings: sorted.map((p) => p.id),
      summary: winners.length === 1 ? 'Air Hockey Ace!' : 'Rink standoff!',
      statLabel: 'Defense',
      stats,
    };
  },
};
