import { EMPTY_INPUT, GameConfig, GameEngine, GameInput, PlayerId, RoundResult } from '../types';
import { ARENA_HALF, clamp } from './utils';

export interface SpinTop {
  id: PlayerId;
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  spinAngle: number;
  spinSpeed: number;
  alive: boolean;
  wins: number;
  lastHitBy: PlayerId | null;
}

export interface ClashSpark {
  x: number;
  y: number;
  life: number;
}

export interface SpinClashState {
  activePlayers: PlayerId[];
  tops: SpinTop[];
  arenaRadius: number;
  roundNumber: number;
  winTarget: number;
  roundFreeze: number;
  roundBanner: string | null;
  sparks: ClashSpark[];
  koSeq: number;
  elapsed: number;
  finished: boolean;
}

export const SPIN_ARENA_RADIUS = 162;
export const SPIN_WIN_TARGET = 3;
const TOP_RADIUS = 19;
const BASE_ACCEL = 290;
const MAX_SPEED = 215;
const KNOCKBACK_MAX_SPEED = 560;

function spawnTops(activePlayers: PlayerId[], existingWins: Record<number, number> = {}): SpinTop[] {
  const n = activePlayers.length;
  return activePlayers.map((id, idx) => {
    const ang = (Math.PI * 2 * idx) / n + Math.PI * 0.25;
    const distR = 88;
    return {
      id,
      x: ARENA_HALF + Math.cos(ang) * distR,
      y: ARENA_HALF + Math.sin(ang) * distR,
      vx: 0,
      vy: 0,
      r: TOP_RADIUS,
      spinAngle: idx * 1.1,
      spinSpeed: 8.5,
      alive: true,
      wins: existingWins[id] ?? 0,
      lastHitBy: null,
    };
  });
}

export const spinClashEngine: GameEngine<SpinClashState> = {
  id: 'spin_clash',

  createInitialState(config: GameConfig): SpinClashState {
    const activePlayers = [...config.activePlayers];
    return {
      activePlayers,
      tops: spawnTops(activePlayers),
      arenaRadius: SPIN_ARENA_RADIUS,
      roundNumber: 1,
      winTarget: SPIN_WIN_TARGET,
      roundFreeze: 0,
      roundBanner: null,
      sparks: [],
      koSeq: 0,
      elapsed: 0,
      finished: false,
    };
  },

  step(state: SpinClashState, dt: number, inputs: Record<PlayerId, GameInput>): SpinClashState {
    if (state.finished) return state;

    const elapsed = state.elapsed + dt;
    const sparks = state.sparks
      .map((s) => ({ ...s, life: s.life - dt }))
      .filter((s) => s.life > 0)
      .slice(-6); // cap sparks for smooth mobile perf

    if (state.roundFreeze > 0) {
      const roundFreeze = state.roundFreeze - dt;
      if (roundFreeze <= 0) {
        if (state.tops.some((t) => t.wins >= state.winTarget)) {
          return { ...state, elapsed, sparks, roundFreeze: 0, finished: true, koSeq: state.koSeq + 1 };
        }
        const winsMap: Record<number, number> = {};
        for (const t of state.tops) winsMap[t.id] = t.wins;
        return {
          ...state,
          elapsed,
          sparks: [],
          roundNumber: state.roundNumber + 1,
          roundFreeze: 0,
          roundBanner: null,
          tops: spawnTops(state.activePlayers, winsMap),
          koSeq: state.koSeq + 1,
        };
      }
      return { ...state, elapsed, sparks, roundFreeze };
    }

    const tops = state.tops.map((t) => ({ ...t }));
    let koSeq = state.koSeq;

    // 1. Apply consistent joystick movement (eliminated tops ignore ALL input!)
    for (const t of tops) {
      if (!t.alive) continue;
      const inp = inputs[t.id] ?? EMPTY_INPUT();
      let ix = inp.stickActive ? inp.steerX : 0;
      let iy = inp.stickActive ? inp.steerY : 0;
      const mag = Math.hypot(ix, iy);
      if (mag > 0.08) {
        ix /= Math.max(1, mag);
        iy /= Math.max(1, mag);
      } else {
        ix = 0;
        iy = 0;
      }

      const prevSpd = Math.hypot(t.vx, t.vy);
      if (prevSpd <= MAX_SPEED) {
        t.vx += ix * BASE_ACCEL * dt;
        t.vy += iy * BASE_ACCEL * dt;
      } else {
        // While knocked back faster than normal cap, player gets reduced steering control
        t.vx += ix * BASE_ACCEL * 0.2 * dt;
        t.vy += iy * BASE_ACCEL * 0.2 * dt;
      }

      // Friction / momentum (let knockback carry naturally before slowing back to normal speed)
      const dragBase = prevSpd > MAX_SPEED ? 0.42 : 0.24;
      const drag = Math.pow(dragBase, dt);
      t.vx *= drag;
      t.vy *= drag;

      const spd = Math.hypot(t.vx, t.vy);
      const effectiveCap =
        prevSpd > MAX_SPEED ? Math.max(MAX_SPEED, Math.min(KNOCKBACK_MAX_SPEED, prevSpd)) : MAX_SPEED;
      if (spd > effectiveCap) {
        t.vx = (t.vx / spd) * effectiveCap;
        t.vy = (t.vy / spd) * effectiveCap;
      }

      t.x += t.vx * dt;
      t.y += t.vy * dt;

      // Smooth spinning animation driven by movement speed
      const targetSpin = 9 + spd * 0.045;
      t.spinSpeed += (targetSpin - t.spinSpeed) * Math.min(1, dt * 8);
      t.spinAngle += t.spinSpeed * dt;
    }

    // 2. Elastic spinning-top collisions transferring real momentum + spark FX
    for (let i = 0; i < tops.length; i++) {
      for (let j = i + 1; j < tops.length; j++) {
        const a = tops[i];
        const b = tops[j];
        if (!a.alive || !b.alive) continue;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const minDist = a.r + b.r;
        const d = Math.hypot(dx, dy);
        if (d > 0.0001 && d < minDist) {
          const nx = dx / d;
          const ny = dy / d;
          const overlap = (minDist - d) * 0.52;
          a.x -= nx * overlap;
          a.y -= ny * overlap;
          b.x += nx * overlap;
          b.y += ny * overlap;

          const aVn = a.vx * nx + a.vy * ny;
          const bVn = b.vx * nx + b.vy * ny;
          const aTx = a.vx - aVn * nx;
          const aTy = a.vy - aVn * ny;
          const bTx = b.vx - bVn * nx;
          const bTy = b.vy - bVn * ny;
          const closing = Math.max(0, aVn - bVn);
          // Momentum-weighted outward reflection: faster-charging top sends rival further
          const aAlong = Math.max(0, aVn);
          const bAlong = Math.max(0, -bVn);
          const totalAlong = aAlong + bAlong + 1;
          const baseOut = 175 + closing * 0.56;
          const aOut = Math.min(KNOCKBACK_MAX_SPEED, baseOut * (0.62 + (bAlong / totalAlong) * 0.72));
          const bOut = Math.min(KNOCKBACK_MAX_SPEED, baseOut * (0.62 + (aAlong / totalAlong) * 0.72));

          a.vx = aTx - nx * aOut;
          a.vy = aTy - ny * aOut;
          b.vx = bTx + nx * bOut;
          b.vy = bTy + ny * bOut;
          const aSpd = Math.hypot(a.vx, a.vy);
          if (aSpd > KNOCKBACK_MAX_SPEED) {
            a.vx = (a.vx / aSpd) * KNOCKBACK_MAX_SPEED;
            a.vy = (a.vy / aSpd) * KNOCKBACK_MAX_SPEED;
          }
          const bSpd = Math.hypot(b.vx, b.vy);
          if (bSpd > KNOCKBACK_MAX_SPEED) {
            b.vx = (b.vx / bSpd) * KNOCKBACK_MAX_SPEED;
            b.vy = (b.vy / bSpd) * KNOCKBACK_MAX_SPEED;
          }
          a.lastHitBy = b.id;
          b.lastHitBy = a.id;

          sparks.push({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, life: 0.24 });
        }
      }
    }

    // 3. Arena rim check -> eliminate tops pushed past circular boundary
    for (const t of tops) {
      if (!t.alive) continue;
      const distCenter = Math.hypot(t.x - ARENA_HALF, t.y - ARENA_HALF);
      if (distCenter > state.arenaRadius + 4) {
        t.alive = false;
        t.vx = 0;
        t.vy = 0;
        koSeq += 1;
      }
    }

    // 4. Round victory / simultaneous elimination draw
    const aliveTops = tops.filter((t) => t.alive);
    let roundFreeze = 0;
    let roundBanner: string | null = state.roundBanner;

    if (aliveTops.length === 1) {
      aliveTops[0].wins += 1;
      roundFreeze = 1.25;
      roundBanner = `P${aliveTops[0].id + 1} WINS ROUND ${state.roundNumber}!`;
      koSeq += 1;
    } else if (aliveTops.length === 0) {
      // Simultaneous elimination -> fair draw, no point awarded
      roundFreeze = 1.25;
      roundBanner = 'DRAW! NO WINNER';
      koSeq += 1;
    }

    return {
      ...state,
      tops,
      sparks: sparks.slice(-6),
      roundFreeze,
      roundBanner,
      koSeq,
      elapsed,
    };
  },

  computeBotInput(state: SpinClashState, playerId: PlayerId): GameInput {
    const me = state.tops.find((t) => t.id === playerId);
    if (!me || !me.alive || state.finished || state.roundFreeze > 0) return EMPTY_INPUT();

    const enemies = state.tops.filter((t) => t.id !== playerId && t.alive);
    if (enemies.length === 0) return EMPTY_INPUT();

    const distFromCenter = Math.hypot(me.x - ARENA_HALF, me.y - ARENA_HALF);
    let tx = ARENA_HALF;
    let ty = ARENA_HALF;
    if (distFromCenter < state.arenaRadius - 36) {
      enemies.sort((a, b) => Math.hypot(a.x - me.x, a.y - me.y) - Math.hypot(b.x - me.x, b.y - me.y));
      const target = enemies[0];
      const flankSign = (playerId + state.roundNumber) % 2 === 0 ? 1 : -1;
      const flankAmt = Math.sin(state.elapsed * (1.4 + playerId * 0.55) + state.roundNumber) * 32 * flankSign;
      const edx = target.x - me.x;
      const edy = target.y - me.y;
      const ed = Math.hypot(edx, edy) || 1;
      tx = target.x + (-edy / ed) * flankAmt;
      ty = target.y + (edx / ed) * flankAmt;
    }

    const dx = tx - me.x;
    const dy = ty - me.y;
    const d = Math.hypot(dx, dy) || 1;
    return {
      ...EMPTY_INPUT(),
      steerX: clamp(dx / d, -1, 1),
      steerY: clamp(dy / d, -1, 1),
      stickActive: true,
    };
  },

  getHud(state: SpinClashState) {
    return {
      timerText: `R${state.roundNumber} · TO ${state.winTarget}`,
      bannerText: state.roundBanner ?? undefined,
      entries: state.tops.map((t) => ({
        playerId: t.id,
        value: `${t.wins}/${state.winTarget}`,
        badge: t.alive ? undefined : 'OUT',
        alive: t.alive,
        highlight: t.wins === state.winTarget,
      })),
    };
  },

  getResult(state: SpinClashState): RoundResult | null {
    if (!state.finished) return null;
    const sorted = [...state.tops].sort((a, b) => b.wins - a.wins || a.id - b.id);
    const best = sorted[0].wins;
    const winnerIds = sorted.filter((t) => t.wins === best).map((t) => t.id);
    const stats: Record<number, string> = {};
    for (const t of state.tops) {
      stats[t.id] = `${t.wins}/${state.winTarget} rounds`;
    }
    return {
      winnerIds,
      rankings: sorted.map((t) => t.id),
      summary: winnerIds.length > 1 ? 'Spin tie!' : `First to ${state.winTarget} rounds!`,
      statLabel: 'Rounds Won',
      stats,
    };
  },
};
