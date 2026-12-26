import { EMPTY_INPUT, GameConfig, GameEngine, GameInput, PlayerId, RoundResult } from '../types';
import { clamp, mulberry32 } from './utils';

export interface FlappyBird {
  id: PlayerId;
  y: number;
  vy: number;
  angle: number;
  alive: boolean;
  pipesCleared: number;
  survivedSec: number;
  eliminatedAt: number | null;
  lastFlapAt: number;
}

export interface FlappyPipe {
  id: number;
  x: number;
  gapY: number; // center Y of the opening
  gapH: number;
  passedBy: PlayerId[];
}

export interface FlappyChallengeState {
  activePlayers: PlayerId[];
  birds: FlappyBird[];
  pipes: FlappyPipe[];
  nextPipeId: number;
  spawnTimer: number;
  pipeSpeed: number;
  winnerIds: PlayerId[];
  elapsed: number;
  koSeq: number;
  finished: boolean;
  rngState: number;
}

export const FLAPPY_FIELD_W = 400;
export const FLAPPY_FIELD_H = 360;
export const FLAPPY_GROUND_Y = 326;
export const FLAPPY_BIRD_X = 96;
export const FLAPPY_BIRD_R = 11;
export const FLAPPY_PIPE_W = 44;
export const FLAPPY_GAP_H = 108;

const FLAPPY_GRAVITY = 680;
const FLAPPY_FLAP_VY = -255;
const FLAPPY_MAX_FALL_VY = 380;
const FLAPPY_BASE_SPEED = 118;
const FLAPPY_MAX_SPEED = 172;
const FLAPPY_SPAWN_SPACING = 188;

function nextRng(state: number): { value: number; nextState: number } {
  const nextState = (Math.imul(state, 1664525) + 1013904223) >>> 0;
  return { value: mulberry32(nextState)(), nextState };
}

function makePipe(id: number, x: number, rngState: number): { pipe: FlappyPipe; rngState: number } {
  const { value, nextState } = nextRng(rngState);
  const minGapY = 82;
  const maxGapY = FLAPPY_GROUND_Y - 82;
  const gapY = Math.round(minGapY + value * (maxGapY - minGapY));
  return {
    pipe: {
      id,
      x,
      gapY,
      gapH: FLAPPY_GAP_H,
      passedBy: [],
    },
    rngState: nextState,
  };
}

function circleIntersectsRect(
  cx: number,
  cy: number,
  r: number,
  rx: number,
  ry: number,
  rw: number,
  rh: number
): boolean {
  const closestX = clamp(cx, rx, rx + rw);
  const closestY = clamp(cy, ry, ry + rh);
  const dx = cx - closestX;
  const dy = cy - closestY;
  return dx * dx + dy * dy < r * r;
}

export const flappyChallengeEngine: GameEngine<FlappyChallengeState> = {
  id: 'flappy_challenge',

  createInitialState(config: GameConfig): FlappyChallengeState {
    const activePlayers = [...config.activePlayers];
    let rngState = (config.seed ?? Date.now()) >>> 0;

    // Seed synchronized starting pipes identical for ALL birds
    const pipes: FlappyPipe[] = [];
    let nextPipeId = 1;
    const p1 = makePipe(nextPipeId++, FLAPPY_FIELD_W + 40, rngState);
    rngState = p1.rngState;
    pipes.push(p1.pipe);
    const p2 = makePipe(nextPipeId++, FLAPPY_FIELD_W + 40 + FLAPPY_SPAWN_SPACING, rngState);
    rngState = p2.rngState;
    pipes.push(p2.pipe);

    const n = activePlayers.length;
    const birds: FlappyBird[] = activePlayers.map((id, idx) => ({
      id,
      y: 138 + (idx - (n - 1) / 2) * 14,
      vy: 0,
      angle: 0,
      alive: true,
      pipesCleared: 0,
      survivedSec: 0,
      eliminatedAt: null,
      lastFlapAt: -10,
    }));

    return {
      activePlayers,
      birds,
      pipes,
      nextPipeId,
      spawnTimer: 0,
      pipeSpeed: FLAPPY_BASE_SPEED,
      winnerIds: [],
      elapsed: 0,
      koSeq: 0,
      finished: false,
      rngState,
    };
  },

  step(
    state: FlappyChallengeState,
    dt: number,
    inputs: Record<PlayerId, GameInput>
  ): FlappyChallengeState {
    if (state.finished) return state;

    const elapsed = state.elapsed + dt;
    const pipeSpeed = Math.min(FLAPPY_MAX_SPEED, FLAPPY_BASE_SPEED + elapsed * 2.2);
    let rngState = state.rngState;
    let nextPipeId = state.nextPipeId;
    let koSeq = state.koSeq;

    // 1. Move synchronized pipes & spawn new ones deterministically
    let pipes = state.pipes
      .map((p) => ({ ...p, x: p.x - pipeSpeed * dt, passedBy: [...p.passedBy] }))
      .filter((p) => p.x + FLAPPY_PIPE_W > -20);

    const rightmostX = pipes.reduce((m, p) => Math.max(m, p.x), 0);
    if (pipes.length === 0 || rightmostX < FLAPPY_FIELD_W - FLAPPY_SPAWN_SPACING + 40) {
      const spawnX = pipes.length === 0 ? FLAPPY_FIELD_W + 20 : rightmostX + FLAPPY_SPAWN_SPACING;
      const created = makePipe(nextPipeId++, spawnX, rngState);
      rngState = created.rngState;
      pipes.push(created.pipe);
    }

    // 2. Step each bird independently (eliminated birds NEVER re-enter or accept taps)
    const birds = state.birds.map((b) => ({ ...b }));
    const eliminatedThisTick: PlayerId[] = [];

    for (const b of birds) {
      if (!b.alive) continue;
      const inp = inputs[b.id] ?? EMPTY_INPUT();
      if (inp.tap) {
        b.vy = FLAPPY_FLAP_VY;
        b.lastFlapAt = elapsed;
      } else {
        b.vy = Math.min(FLAPPY_MAX_FALL_VY, b.vy + FLAPPY_GRAVITY * dt);
      }

      b.y += b.vy * dt;
      b.angle = clamp((b.vy / 340) * 0.65, -0.52, 0.88);
      b.survivedSec = elapsed;

      // Ceiling & ground check
      let hit = b.y - FLAPPY_BIRD_R <= 2 || b.y + FLAPPY_BIRD_R >= FLAPPY_GROUND_Y;

      // Pipe collision & survival progress
      if (!hit) {
        for (const p of pipes) {
          const topH = Math.max(0, p.gapY - p.gapH / 2);
          const botY = p.gapY + p.gapH / 2;
          const botH = Math.max(0, FLAPPY_GROUND_Y - botY);
          if (
            circleIntersectsRect(FLAPPY_BIRD_X, b.y, FLAPPY_BIRD_R - 1, p.x, 0, FLAPPY_PIPE_W, topH) ||
            circleIntersectsRect(FLAPPY_BIRD_X, b.y, FLAPPY_BIRD_R - 1, p.x, botY, FLAPPY_PIPE_W, botH)
          ) {
            hit = true;
            break;
          }
          if (p.x + FLAPPY_PIPE_W < FLAPPY_BIRD_X - FLAPPY_BIRD_R && !p.passedBy.includes(b.id)) {
            p.passedBy.push(b.id);
            b.pipesCleared += 1;
            koSeq += 1;
          }
        }
      }

      if (hit) {
        b.alive = false;
        b.vy = 0;
        b.eliminatedAt = elapsed;
        eliminatedThisTick.push(b.id);
        koSeq += 1;
      }
    }

    // 3. Last player standing OR simultaneous elimination tie!
    const alive = birds.filter((b) => b.alive);
    let finished = false;
    let winnerIds: PlayerId[] = state.winnerIds;

    if (alive.length === 1 && state.activePlayers.length > 1) {
      finished = true;
      winnerIds = [alive[0].id];
      koSeq += 1;
    } else if (alive.length === 0) {
      finished = true;
      // Tie among all birds eliminated on the exact same final tick
      winnerIds = eliminatedThisTick.length > 0 ? eliminatedThisTick : birds.map((b) => b.id);
      koSeq += 1;
    }

    return {
      ...state,
      birds,
      pipes,
      nextPipeId,
      pipeSpeed,
      winnerIds,
      elapsed,
      koSeq,
      finished,
      rngState,
    };
  },

  computeBotInput(state: FlappyChallengeState, playerId: PlayerId): GameInput {
    const me = state.birds.find((b) => b.id === playerId);
    if (!me || !me.alive || state.finished) return EMPTY_INPUT();

    const nextPipe = state.pipes
      .filter((p) => p.x + FLAPPY_PIPE_W >= FLAPPY_BIRD_X - FLAPPY_BIRD_R)
      .sort((a, b) => a.x - b.x)[0];

    // Keep bot aiming cleanly at the center of the gap with gentle per-bird skill spread
    const skillOffset = ((playerId * 7 + (state.rngState & 7)) % 5 - 2) * 3;
    const rng = mulberry32(
      (state.rngState ^
        Math.imul(playerId + 1, 733) ^
        Math.imul(Math.floor(state.elapsed * 4), 197) ^
        Math.imul(me.pipesCleared + 1, 53)) >>>
        0
    );

    const lateDrift =
      state.elapsed > 3.5 && rng() < 0.03 + (state.elapsed - 3.5) * 0.015 + playerId * 0.008
        ? (rng() < 0.5 ? 28 : -28)
        : 0;
    const baseTargetY = nextPipe ? nextPipe.gapY + skillOffset + lateDrift : FLAPPY_GROUND_Y * 0.48;
    const targetY = clamp(baseTargetY, 44, FLAPPY_GROUND_Y - 40);

    // Prevent slamming into the ceiling when already rising fast
    const minCooldown = me.y > targetY + 18 ? 0.14 : 0.24;
    if (state.elapsed - me.lastFlapAt < minCooldown) return EMPTY_INPUT();

    const predictedY = me.y + Math.max(0, me.vy) * 0.11;
    if (predictedY > targetY + 6 && me.y > 24) {
      return { ...EMPTY_INPUT(), tap: true };
    }
    return EMPTY_INPUT();
  },

  getHud(state: FlappyChallengeState) {
    const aliveCount = state.birds.filter((b) => b.alive).length;
    return {
      timerText: `${aliveCount} ALIVE · ${state.elapsed.toFixed(0)}s`,
      bannerText:
        state.finished
          ? state.winnerIds.length > 1
            ? 'SIMULTANEOUS TIE!'
            : `P${state.winnerIds[0] + 1} SURVIVED!`
          : undefined,
      entries: state.birds.map((b) => ({
        playerId: b.id,
        value: b.alive ? `${b.pipesCleared}p` : 'OUT',
        badge: b.alive ? '🐦' : '✕',
        alive: b.alive,
        highlight: state.finished && state.winnerIds.includes(b.id),
      })),
    };
  },

  getResult(state: FlappyChallengeState): RoundResult | null {
    if (!state.finished) return null;
    const winnerSet = new Set<PlayerId>(state.winnerIds);
    const sorted = [...state.birds].sort((a, b) => {
      const aw = winnerSet.has(a.id) ? 1 : 0;
      const bw = winnerSet.has(b.id) ? 1 : 0;
      if (bw !== aw) return bw - aw;
      if (b.alive !== a.alive) return (b.alive ? 1 : 0) - (a.alive ? 1 : 0);
      if (b.survivedSec !== a.survivedSec) return b.survivedSec - a.survivedSec;
      return b.pipesCleared - a.pipesCleared || a.id - b.id;
    });
    const stats: Record<number, string> = {};
    for (const b of state.birds) {
      stats[b.id] = `${b.pipesCleared} pipe${b.pipesCleared === 1 ? '' : 's'} · ${b.survivedSec.toFixed(1)}s`;
    }
    return {
      winnerIds: [...state.winnerIds],
      rankings: sorted.map((b) => b.id),
      summary:
        state.winnerIds.length > 1
          ? 'Simultaneous elimination tie!'
          : 'Last bird flying!',
      statLabel: 'Survival',
      stats,
    };
  },
};
