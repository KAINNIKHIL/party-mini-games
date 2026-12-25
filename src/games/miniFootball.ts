import { EMPTY_INPUT, GameConfig, GameEngine, GameInput, PlayerId, RoundResult } from '../types';
import { clamp, dist, formatTime, mulberry32 } from './utils';

export type FootballTeam = 'A' | 'B';

export interface FootballPlayer {
  id: PlayerId;
  team: FootballTeam;
  x: number;
  y: number;
  vx: number;
  vy: number;
  angle: number;
  r: number;
  kickCooldown: number;
  kickAnimTimer: number;
  stealCooldown: number;
  goals: number;
}

export interface FootballBall {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  ownerId: PlayerId | null;
  lastTouchBy: PlayerId | null;
}

export interface MiniFootballState {
  activePlayers: PlayerId[];
  players: FootballPlayer[];
  ball: FootballBall;
  scoreA: number;
  scoreB: number;
  timeLeft: number;
  goalFreeze: number;
  lastScorerTeam: FootballTeam | null;
  lastScorerId: PlayerId | null;
  /** Incremented on every goal so Host broadcasts immediate snapshot */
  koSeq: number;
  elapsed: number;
  winnerTeam: FootballTeam | 'TIE' | null;
  finished: boolean;
  rngState: number;
}

export const PITCH_LEFT = 22;
export const PITCH_RIGHT = 378;
export const PITCH_TOP = 44;
export const PITCH_BOTTOM = 356;
export const GOAL_TOP = 145;
export const GOAL_BOTTOM = 255;
export const GOAL_DEPTH = 16;
export const FOOTBALL_WIN_GOALS = 5;
export const FOOTBALL_MATCH_SECONDS = 75;

const PLAYER_RADIUS = 15;
const BALL_RADIUS = 9;
const MAX_BALL_SPEED = 390;
const PLAYER_SPEED = 148;
const KICK_COOLDOWN = 0.45;
const KICK_ANIM_DURATION = 0.24;
const STEAL_IMMUNITY = 0.28;
const KICK_POWER = 345;
const DRIBBLE_OFFSET = PLAYER_RADIUS + BALL_RADIUS + 2;
const POSSESSION_PICKUP_DIST = PLAYER_RADIUS + BALL_RADIUS + 8;

/**
 * Mini Football Mayhem strictly requires equal teams:
 *  - 2 players: 1v1
 *  - 4 players: 2v2
 * 3-player mode is explicitly disabled.
 */
export function isValidFootballPlayerCount(count: number): boolean {
  return count === 2 || count === 4;
}

export function getFootballTeam(playerId: PlayerId, activePlayers: PlayerId[]): FootballTeam {
  if (activePlayers.length === 2) {
    return playerId === activePlayers[0] ? 'A' : 'B';
  }
  // Canonical 2v2 split matching phone sides: P0 Red + P2 Gold = Team A (Left), P1 Blue + P3 Mint = Team B (Right)
  return playerId === 0 || playerId === 2 ? 'A' : 'B';
}

function getSpawnPosition(playerId: PlayerId, team: FootballTeam, activePlayers: PlayerId[]) {
  const isFour = activePlayers.length === 4;
  if (!isFour) {
    return team === 'A'
      ? { x: 112, y: 200, angle: 0 }
      : { x: 288, y: 200, angle: Math.PI };
  }
  const teammates = activePlayers.filter((id) => getFootballTeam(id, activePlayers) === team);
  const idx = teammates.indexOf(playerId);
  const y = idx === 0 ? 148 : 252;
  return team === 'A'
    ? { x: idx === 0 ? 124 : 96, y, angle: 0 }
    : { x: idx === 0 ? 276 : 304, y, angle: Math.PI };
}

function resetPositions(state: MiniFootballState): { players: FootballPlayer[]; ball: FootballBall } {
  const players = state.players.map((p) => {
    const sp = getSpawnPosition(p.id, p.team, state.activePlayers);
    return {
      ...p,
      x: sp.x,
      y: sp.y,
      vx: 0,
      vy: 0,
      angle: sp.angle,
      kickCooldown: 0,
      kickAnimTimer: 0,
      stealCooldown: 0,
    };
  });
  return {
    players,
    ball: {
      x: 200,
      y: 200,
      vx: 0,
      vy: 0,
      r: BALL_RADIUS,
      ownerId: null,
      lastTouchBy: null,
    },
  };
}

function resolvePostBounce(ball: FootballBall, px: number, py: number) {
  const postR = 4.5;
  const minDist = ball.r + postR;
  const dx = ball.x - px;
  const dy = ball.y - py;
  const d = Math.hypot(dx, dy);
  if (d > 0.0001 && d < minDist) {
    const nx = dx / d;
    const ny = dy / d;
    ball.x = px + nx * minDist;
    ball.y = py + ny * minDist;
    const vn = ball.vx * nx + ball.vy * ny;
    if (vn < 0) {
      ball.vx -= 1.85 * vn * nx;
      ball.vy -= 1.85 * vn * ny;
    }
  }
}

export const miniFootballEngine: GameEngine<MiniFootballState> = {
  id: 'mini_football',

  createInitialState(config: GameConfig): MiniFootballState {
    if (!isValidFootballPlayerCount(config.activePlayers.length)) {
      throw new Error(
        `Mini Football Mayhem requires 2 (1v1) or 4 (2v2) players; ${config.activePlayers.length}-player mode is disabled.`
      );
    }

    const activePlayers = [...config.activePlayers];
    const players: FootballPlayer[] = activePlayers.map((id) => {
      const team = getFootballTeam(id, activePlayers);
      const sp = getSpawnPosition(id, team, activePlayers);
      return {
        id,
        team,
        x: sp.x,
        y: sp.y,
        vx: 0,
        vy: 0,
        angle: sp.angle,
        r: PLAYER_RADIUS,
        kickCooldown: 0,
        kickAnimTimer: 0,
        stealCooldown: 0,
        goals: 0,
      };
    });

    return {
      activePlayers,
      players,
      ball: {
        x: 200,
        y: 200,
        vx: 0,
        vy: 0,
        r: BALL_RADIUS,
        ownerId: null,
        lastTouchBy: null,
      },
      scoreA: 0,
      scoreB: 0,
      timeLeft: FOOTBALL_MATCH_SECONDS,
      goalFreeze: 0,
      lastScorerTeam: null,
      lastScorerId: null,
      koSeq: 0,
      elapsed: 0,
      winnerTeam: null,
      finished: false,
      rngState: (config.seed ?? Date.now()) >>> 0,
    };
  },

  step(
    state: MiniFootballState,
    dt: number,
    inputs: Record<PlayerId, GameInput>
  ): MiniFootballState {
    if (state.finished) return state;

    const elapsed = state.elapsed + dt;

    if (state.goalFreeze > 0) {
      const goalFreeze = state.goalFreeze - dt;
      if (goalFreeze <= 0) {
        if (state.scoreA >= FOOTBALL_WIN_GOALS) {
          return { ...state, elapsed, goalFreeze: 0, winnerTeam: 'A', finished: true };
        }
        if (state.scoreB >= FOOTBALL_WIN_GOALS) {
          return { ...state, elapsed, goalFreeze: 0, winnerTeam: 'B', finished: true };
        }
        const reset = resetPositions(state);
        return {
          ...state,
          elapsed,
          goalFreeze: 0,
          players: reset.players,
          ball: reset.ball,
          lastScorerTeam: null,
          lastScorerId: null,
        };
      }
      return { ...state, elapsed, goalFreeze };
    }

    const timeLeft = Math.max(0, state.timeLeft - dt);
    const players = state.players.map((p) => ({
      ...p,
      kickCooldown: Math.max(0, p.kickCooldown - dt),
      kickAnimTimer: Math.max(0, p.kickAnimTimer - dt),
      stealCooldown: Math.max(0, p.stealCooldown - dt),
    }));
    const ball: FootballBall = { ...state.ball };

    // 1. Move players smoothly with normal movement (no dash/speed boost)
    for (const p of players) {
      const inp = inputs[p.id] ?? EMPTY_INPUT();
      let ix = inp.stickActive ? inp.steerX : 0;
      let iy = inp.stickActive ? inp.steerY : 0;
      if (!inp.stickActive && (inp.left || inp.right || inp.up)) {
        ix = (inp.right ? 1 : 0) - (inp.left ? 1 : 0);
        iy = inp.up ? -1 : 0;
      }
      const mag = Math.hypot(ix, iy);
      if (mag > 0.08) {
        ix /= Math.max(1, mag);
        iy /= Math.max(1, mag);
        p.angle = Math.atan2(iy, ix);
      } else {
        ix = 0;
        iy = 0;
      }

      const targetVx = ix * PLAYER_SPEED;
      const targetVy = iy * PLAYER_SPEED;
      const blend = 1 - Math.exp(-13 * dt);
      p.vx += (targetVx - p.vx) * blend;
      p.vy += (targetVy - p.vy) * blend;

      p.x = clamp(p.x + p.vx * dt, PITCH_LEFT + p.r, PITCH_RIGHT - p.r);
      p.y = clamp(p.y + p.vy * dt, PITCH_TOP + p.r, PITCH_BOTTOM - p.r);
    }

    // 2. Player-to-player solid separation + steal check
    for (let i = 0; i < players.length; i++) {
      for (let j = i + 1; j < players.length; j++) {
        const a = players[i];
        const b = players[j];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const minDist = a.r + b.r;
        const d = Math.hypot(dx, dy);
        if (d > 0.0001 && d < minDist) {
          const overlap = (minDist - d) * 0.5;
          const nx = dx / d;
          const ny = dy / d;
          a.x = clamp(a.x - nx * overlap, PITCH_LEFT + a.r, PITCH_RIGHT - a.r);
          a.y = clamp(a.y - ny * overlap, PITCH_TOP + a.r, PITCH_BOTTOM - a.r);
          b.x = clamp(b.x + nx * overlap, PITCH_LEFT + b.r, PITCH_RIGHT - b.r);
          b.y = clamp(b.y + ny * overlap, PITCH_TOP + b.r, PITCH_BOTTOM - b.r);
          const relVn = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
          if (relVn < 0) {
            const imp = -relVn * 0.55;
            a.vx -= nx * imp;
            a.vy -= ny * imp;
            b.vx += nx * imp;
            b.vy += ny * imp;
          }
          // Tackle steal if bumping opposing ball carrier
          if (a.team !== b.team) {
            if (ball.ownerId === a.id && b.stealCooldown <= 0) {
              ball.ownerId = b.id;
              ball.lastTouchBy = b.id;
              a.stealCooldown = STEAL_IMMUNITY;
              b.stealCooldown = STEAL_IMMUNITY;
            } else if (ball.ownerId === b.id && a.stealCooldown <= 0) {
              ball.ownerId = a.id;
              ball.lastTouchBy = a.id;
              a.stealCooldown = STEAL_IMMUNITY;
              b.stealCooldown = STEAL_IMMUNITY;
            }
          }
        }
      }
    }

    // 3. Handle SHOOT button (inp.action) — ONLY kicks if player possesses the ball!
    for (const p of players) {
      const inp = inputs[p.id] ?? EMPTY_INPUT();
      if (inp.action && p.kickCooldown <= 0 && ball.ownerId === p.id) {
        p.kickCooldown = KICK_COOLDOWN;
        p.kickAnimTimer = KICK_ANIM_DURATION;
        p.stealCooldown = STEAL_IMMUNITY;
        ball.ownerId = null;
        ball.lastTouchBy = p.id;
        // Kick decisively in the player's facing direction
        ball.vx = Math.cos(p.angle) * KICK_POWER;
        ball.vy = Math.sin(p.angle) * KICK_POWER;
        // Give a tiny clearance forward so it visually launches off the foot cleanly
        ball.x = clamp(p.x + Math.cos(p.angle) * (DRIBBLE_OFFSET + 3), PITCH_LEFT + ball.r, PITCH_RIGHT - ball.r);
        ball.y = clamp(p.y + Math.sin(p.angle) * (DRIBBLE_OFFSET + 3), PITCH_TOP + ball.r, PITCH_BOTTOM - ball.r);
      }
    }

    // 4. Dribble follow (when owned) OR free ball roll + pickup/block (when loose)
    let owner = ball.ownerId !== null ? players.find((p) => p.id === ball.ownerId) ?? null : null;
    if (!owner) {
      ball.ownerId = null;
      const looseSpeed = Math.hypot(ball.vx, ball.vy);
      if (looseSpeed >= 240) {
        // High-speed shots deflect cleanly off defenders instead of snapping dead into dribble glue
        for (const p of players) {
          if (p.stealCooldown > 0) continue;
          const dx = ball.x - p.x;
          const dy = ball.y - p.y;
          const minDist = p.r + ball.r;
          const d = Math.hypot(dx, dy);
          if (d > 0.0001 && d < minDist) {
            const nx = dx / d;
            const ny = dy / d;
            ball.x = p.x + nx * minDist;
            ball.y = p.y + ny * minDist;
            const vn = ball.vx * nx + ball.vy * ny;
            if (vn < 0) {
              ball.vx -= 1.65 * vn * nx;
              ball.vy -= 1.65 * vn * ny;
            }
            ball.lastTouchBy = p.id;
            p.stealCooldown = 0.14;
            break;
          }
        }
      } else {
        // Check if any player picks up the loose ball into close dribble possession
        let bestPicker: FootballPlayer | null = null;
        let bestDist = POSSESSION_PICKUP_DIST;
        for (const p of players) {
          if (p.stealCooldown > 0) continue;
          const d = dist(p.x, p.y, ball.x, ball.y);
          if (d < bestDist) {
            bestDist = d;
            bestPicker = p;
          }
        }
        if (bestPicker) {
          owner = bestPicker;
          ball.ownerId = bestPicker.id;
          ball.lastTouchBy = bestPicker.id;
        }
      }
    }

    if (owner) {
      // Smooth close dribbling: ball stays gently in front of player and rests nearby when stopped
      const desiredX = clamp(
        owner.x + Math.cos(owner.angle) * DRIBBLE_OFFSET,
        PITCH_LEFT + ball.r,
        PITCH_RIGHT - ball.r
      );
      const desiredY = clamp(
        owner.y + Math.sin(owner.angle) * DRIBBLE_OFFSET,
        PITCH_TOP + ball.r,
        PITCH_BOTTOM - ball.r
      );
      const follow = 1 - Math.exp(-18 * dt);
      ball.x += (desiredX - ball.x) * follow;
      ball.y += (desiredY - ball.y) * follow;
      ball.vx = owner.vx;
      ball.vy = owner.vy;
    } else {
      ball.x += ball.vx * dt;
      ball.y += ball.vy * dt;
      const turfDrag = Math.pow(0.28, dt);
      ball.vx *= turfDrag;
      ball.vy *= turfDrag;
    }

    // Clamp ball speed
    const bSpeed = Math.hypot(ball.vx, ball.vy);
    if (bSpeed > MAX_BALL_SPEED) {
      const s = MAX_BALL_SPEED / bSpeed;
      ball.vx *= s;
      ball.vy *= s;
    }

    // Top & bottom sideline bounces
    if (ball.y - ball.r < PITCH_TOP) {
      ball.y = PITCH_TOP + ball.r;
      ball.vy = Math.abs(ball.vy) * 0.84;
    } else if (ball.y + ball.r > PITCH_BOTTOM) {
      ball.y = PITCH_BOTTOM - ball.r;
      ball.vy = -Math.abs(ball.vy) * 0.84;
    }

    // Goal post bounces
    resolvePostBounce(ball, PITCH_LEFT, GOAL_TOP);
    resolvePostBounce(ball, PITCH_LEFT, GOAL_BOTTOM);
    resolvePostBounce(ball, PITCH_RIGHT, GOAL_TOP);
    resolvePostBounce(ball, PITCH_RIGHT, GOAL_BOTTOM);

    // Check goals vs endline bounces
    const inGoalMouth = ball.y > GOAL_TOP + 2 && ball.y < GOAL_BOTTOM - 2;
    let scoreA = state.scoreA;
    let scoreB = state.scoreB;
    let goalFreeze = 0;
    let lastScorerTeam = state.lastScorerTeam;
    let lastScorerId = state.lastScorerId;
    let koSeq = state.koSeq;

    if (inGoalMouth && ball.x < PITCH_LEFT - 2) {
      scoreB += 1;
      goalFreeze = 1.05;
      lastScorerTeam = 'B';
      lastScorerId = ball.lastTouchBy;
      koSeq += 1;
      ball.ownerId = null;
      const scorer = players.find((p) => p.id === ball.lastTouchBy && p.team === 'B');
      if (scorer) scorer.goals += 1;
      ball.x = Math.max(PITCH_LEFT - GOAL_DEPTH + ball.r, ball.x);
      ball.vx *= 0.25;
      ball.vy *= 0.25;
    } else if (inGoalMouth && ball.x > PITCH_RIGHT + 2) {
      scoreA += 1;
      goalFreeze = 1.05;
      lastScorerTeam = 'A';
      lastScorerId = ball.lastTouchBy;
      koSeq += 1;
      ball.ownerId = null;
      const scorer = players.find((p) => p.id === ball.lastTouchBy && p.team === 'A');
      if (scorer) scorer.goals += 1;
      ball.x = Math.min(PITCH_RIGHT + GOAL_DEPTH - ball.r, ball.x);
      ball.vx *= 0.25;
      ball.vy *= 0.25;
    } else {
      // Bounce off endlines outside goal mouth
      if (!inGoalMouth && ball.x - ball.r < PITCH_LEFT) {
        ball.x = PITCH_LEFT + ball.r;
        ball.vx = Math.abs(ball.vx) * 0.84;
      } else if (!inGoalMouth && ball.x + ball.r > PITCH_RIGHT) {
        ball.x = PITCH_RIGHT - ball.r;
        ball.vx = -Math.abs(ball.vx) * 0.84;
      }
    }

    // Time expiration check
    let winnerTeam: FootballTeam | 'TIE' | null = null;
    let finished = false;
    if (goalFreeze <= 0 && timeLeft <= 0) {
      finished = true;
      if (scoreA > scoreB) winnerTeam = 'A';
      else if (scoreB > scoreA) winnerTeam = 'B';
      else winnerTeam = 'TIE';
    }

    return {
      ...state,
      elapsed,
      timeLeft,
      players,
      ball,
      scoreA,
      scoreB,
      goalFreeze,
      lastScorerTeam,
      lastScorerId,
      koSeq,
      winnerTeam,
      finished,
    };
  },

  computeBotInput(state: MiniFootballState, playerId: PlayerId): GameInput {
    const me = state.players.find((p) => p.id === playerId);
    if (!me || state.finished || state.goalFreeze > 0) return EMPTY_INPUT();

    const rng = mulberry32((state.rngState ^ Math.floor(state.elapsed * 20) ^ (playerId * 131)) >>> 0);
    const enemyGoalX = me.team === 'A' ? PITCH_RIGHT : PITCH_LEFT;
    const ownGoalX = me.team === 'A' ? PITCH_LEFT : PITCH_RIGHT;
    const attackDir = me.team === 'A' ? 1 : -1;
    const hasBall = state.ball.ownerId === me.id;

    // In 2v2, let the teammate closer to own goal hang slightly back on defense when not carrying
    const teammates = state.players.filter((p) => p.team === me.team);
    const isDefender =
      !hasBall &&
      teammates.length === 2 &&
      Math.abs(me.x - ownGoalX) < Math.abs(teammates.find((t) => t.id !== me.id)!.x - ownGoalX) &&
      Math.abs(state.ball.x - enemyGoalX) < 180;

    let targetX = state.ball.x;
    let targetY = state.ball.y;

    if (hasBall) {
      targetX = enemyGoalX;
      targetY = clamp(200 + (rng() - 0.5) * 48, GOAL_TOP + 16, GOAL_BOTTOM - 16);
    } else if (isDefender) {
      targetX = ownGoalX + attackDir * 72;
      targetY = clamp(state.ball.y, GOAL_TOP + 12, GOAL_BOTTOM - 12);
    }

    const dx = targetX - me.x;
    const dy = targetY - me.y;
    const d = Math.hypot(dx, dy);
    const steerX = d > 4 ? dx / d : 0;
    const steerY = d > 4 ? dy / d : 0;

    // Shoot ONLY when possessing the ball and facing near the enemy goal
    const distToGoal = Math.abs(enemyGoalX - me.x);
    const facingGoal = Math.cos(me.angle) * attackDir > 0.72;
    const shouldShoot = hasBall && me.kickCooldown <= 0 && facingGoal && distToGoal < 195 && rng() < 0.35;

    return {
      ...EMPTY_INPUT(),
      steerX,
      steerY,
      stickActive: d > 4,
      action: shouldShoot,
    };
  },

  getHud(state: MiniFootballState) {
    const modeLabel = state.activePlayers.length === 4 ? '2v2' : '1v1';
    return {
      timerText: `${modeLabel} · ${formatTime(state.timeLeft)}`,
      bannerText:
        state.goalFreeze > 0 && state.lastScorerTeam && !state.finished
          ? `GOAL! TEAM ${state.lastScorerTeam}`
          : undefined,
      entries: state.players.map((p) => ({
        playerId: p.id,
        value: `${p.team}:${p.team === 'A' ? state.scoreA : state.scoreB}`,
        badge: p.goals > 0 ? `⚽${p.goals}` : undefined,
        alive: true,
        highlight:
          state.ball.ownerId === p.id ||
          (p.team === 'A' && state.scoreA > state.scoreB) ||
          (p.team === 'B' && state.scoreB > state.scoreA),
      })),
    };
  },

  getResult(state: MiniFootballState): RoundResult | null {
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
      stats[p.id] = `Team ${p.team} · ${p.goals} Goal${p.goals === 1 ? '' : 's'}`;
    }
    const modeLabel = state.activePlayers.length === 4 ? '2v2' : '1v1';
    return {
      winnerIds: winners,
      rankings: [...winners, ...losers],
      summary:
        state.winnerTeam === 'TIE'
          ? `Full-time draw (${state.scoreA}-${state.scoreB})!`
          : `Team ${state.winnerTeam} wins ${state.scoreA}-${state.scoreB} (${modeLabel})!`,
      statLabel: 'Goals',
      stats,
    };
  },
};
