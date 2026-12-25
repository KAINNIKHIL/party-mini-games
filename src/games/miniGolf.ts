import { EMPTY_INPUT, GameConfig, GameEngine, GameInput, PlayerId, RoundResult } from '../types';
import { ARENA_SIZE, Rect, clamp, dist, mulberry32, resolveCircleRect } from './utils';

export interface GolfZone extends Rect {
  kind: 'sand' | 'water' | 'slope';
  pushX?: number;
  pushY?: number;
}

export interface GolfWindmill {
  cx: number;
  cy: number;
  bladeLen: number;
  bladeWidth: number;
  angle: number;
  speed: number;
}

export interface GolfPlatform extends Rect {
  baseX: number;
  baseY: number;
  ampX: number;
  ampY: number;
  freq: number;
  phase: number;
}

export interface GolfCourse {
  name: string;
  startX: number;
  startY: number;
  holeX: number;
  holeY: number;
  holeR: number;
  walls: Rect[];
  zones: GolfZone[];
  windmill: GolfWindmill | null;
  platform: GolfPlatform | null;
}

export interface GolfPlayer {
  id: PlayerId;
  x: number;
  y: number;
  vx: number;
  vy: number;
  lastSafeX: number;
  lastSafeY: number;
  r: number;
  holeStrokes: number;
  totalStrokes: number;
  holed: boolean;
  stuckTimer: number;
}

export interface MiniGolfState {
  activePlayers: PlayerId[];
  players: GolfPlayer[];
  holeIndex: number;
  totalHoles: number;
  course: GolfCourse;
  /** Index inside activePlayers of current shooter */
  currentTurnIdx: number;
  phase: 'aim' | 'rolling' | 'hole_done';
  phaseTimer: number;
  lastEvent: string | null;
  turnSeq: number;
  elapsed: number;
  finished: boolean;
  rngState: number;
}

export const GOLF_MAX_SHOT_POWER = 390;
const BALL_R = 8.5;
const STOP_SPEED = 11;
const MAX_HOLE_STROKES = 8;

/**
 * Encodes (angleDeg: 0..359, powerPct: 10..100) into a single gridTap integer
 * so dragging to aim & stretch power works seamlessly over existing online multiplayer.
 */
export function encodeGolfShot(angleRad: number, power01: number): number {
  let deg = Math.round((angleRad * 180) / Math.PI) % 360;
  if (deg < 0) deg += 360;
  const pct = Math.round(clamp(power01, 0.15, 1) * 100);
  return 100_000 + pct * 360 + deg;
}

export function decodeGolfShot(code: number): { angleRad: number; power01: number } | null {
  if (!Number.isInteger(code) || code < 100_000) return null;
  const payload = code - 100_000;
  const pct = clamp(Math.floor(payload / 360), 15, 100);
  const deg = payload % 360;
  return {
    angleRad: (deg * Math.PI) / 180,
    power01: pct / 100,
  };
}

export function buildGolfCourses(): GolfCourse[] {
  return [
    {
      name: 'Windmill Meadow',
      startX: 200,
      startY: 344,
      holeX: 200,
      holeY: 62,
      holeR: 15,
      walls: [
        { x: 46, y: 170, w: 96, h: 18 },
        { x: 258, y: 170, w: 96, h: 18 },
      ],
      zones: [
        { x: 64, y: 244, w: 72, h: 52, kind: 'sand' },
        { x: 266, y: 244, w: 72, h: 52, kind: 'water' },
      ],
      windmill: { cx: 200, cy: 179, bladeLen: 48, bladeWidth: 10, angle: 0, speed: 1.45 },
      platform: null,
    },
    {
      name: 'Slope & Lagoon',
      startX: 78,
      startY: 342,
      holeX: 320,
      holeY: 70,
      holeR: 15,
      walls: [
        { x: 156, y: 132, w: 20, h: 146 },
        { x: 224, y: 224, w: 120, h: 18 },
      ],
      zones: [
        { x: 40, y: 130, w: 98, h: 72, kind: 'slope', pushX: 90, pushY: -105 },
        { x: 196, y: 264, w: 148, h: 86, kind: 'water' },
        { x: 218, y: 80, w: 62, h: 48, kind: 'sand' },
      ],
      windmill: null,
      platform: {
        x: 200,
        y: 152,
        w: 58,
        h: 18,
        baseX: 200,
        baseY: 152,
        ampX: 68,
        ampY: 0,
        freq: 1.35,
        phase: 0,
      },
    },
    {
      name: 'Pinball Green',
      startX: 200,
      startY: 346,
      holeX: 200,
      holeY: 64,
      holeR: 15,
      walls: [
        { x: 76, y: 118, w: 72, h: 18 },
        { x: 252, y: 118, w: 72, h: 18 },
        { x: 136, y: 242, w: 128, h: 18 },
      ],
      zones: [
        { x: 30, y: 164, w: 74, h: 74, kind: 'sand' },
        { x: 296, y: 164, w: 74, h: 74, kind: 'water' },
        { x: 154, y: 138, w: 92, h: 52, kind: 'slope', pushX: 0, pushY: -88 },
      ],
      windmill: { cx: 200, cy: 192, bladeLen: 44, bladeWidth: 10, angle: 0.8, speed: -1.8 },
      platform: {
        x: 200,
        y: 296,
        w: 62,
        h: 16,
        baseX: 200,
        baseY: 296,
        ampX: 74,
        ampY: 0,
        freq: 1.6,
        phase: 1.2,
      },
    },
  ];
}

function advanceTurnToNextActive(state: MiniGolfState): number {
  const n = state.activePlayers.length;
  for (let off = 1; off <= n; off++) {
    const idx = (state.currentTurnIdx + off) % n;
    const pid = state.activePlayers[idx];
    const p = state.players.find((pl) => pl.id === pid);
    if (p && !p.holed) return idx;
  }
  return 0;
}

function bounceRectWall(p: GolfPlayer, rect: Rect, restitution = 0.82): boolean {
  const hit = resolveCircleRect(p.x, p.y, p.r, rect);
  if (!hit.hit) return false;
  p.x = hit.x;
  p.y = hit.y;
  const vn = p.vx * hit.nx + p.vy * hit.ny;
  if (vn < 0) {
    p.vx -= (1 + restitution) * vn * hit.nx;
    p.vy -= (1 + restitution) * vn * hit.ny;
  }
  return true;
}

export const miniGolfEngine: GameEngine<MiniGolfState> = {
  id: 'mini_golf',

  createInitialState(config: GameConfig): MiniGolfState {
    const activePlayers = [...config.activePlayers];
    const courses = buildGolfCourses();
    const course = courses[0];
    const players: GolfPlayer[] = activePlayers.map((id, idx) => ({
      id,
      x: course.startX + (idx - (activePlayers.length - 1) / 2) * 14,
      y: course.startY,
      vx: 0,
      vy: 0,
      lastSafeX: course.startX,
      lastSafeY: course.startY,
      r: BALL_R,
      holeStrokes: 0,
      totalStrokes: 0,
      holed: false,
      stuckTimer: 0,
    }));

    return {
      activePlayers,
      players,
      holeIndex: 0,
      totalHoles: courses.length,
      course,
      currentTurnIdx: 0,
      phase: 'aim',
      phaseTimer: 0,
      lastEvent: null,
      turnSeq: 0,
      elapsed: 0,
      finished: false,
      rngState: (config.seed ?? Date.now()) >>> 0,
    };
  },

  step(state: MiniGolfState, dt: number, inputs: Record<PlayerId, GameInput>): MiniGolfState {
    if (state.finished) return state;

    const elapsed = state.elapsed + dt;
    // Clone & animate moving obstacles (windmill + moving platform)
    const course: GolfCourse = {
      ...state.course,
      windmill: state.course.windmill
        ? {
            ...state.course.windmill,
            angle: state.course.windmill.angle + state.course.windmill.speed * dt,
          }
        : null,
      platform: state.course.platform
        ? {
            ...state.course.platform,
            x:
              state.course.platform.baseX +
              Math.sin(elapsed * state.course.platform.freq + state.course.platform.phase) *
                state.course.platform.ampX -
              state.course.platform.w / 2,
            y:
              state.course.platform.baseY +
              Math.cos(elapsed * state.course.platform.freq + state.course.platform.phase) *
                state.course.platform.ampY -
              state.course.platform.h / 2,
          }
        : null,
    };

    if (state.phase === 'hole_done') {
      const phaseTimer = state.phaseTimer - dt;
      if (phaseTimer > 0) return { ...state, elapsed, course, phaseTimer };
      const courses = buildGolfCourses();
      const nextHoleIdx = state.holeIndex + 1;
      if (nextHoleIdx >= courses.length) {
        return { ...state, elapsed, course, phaseTimer: 0, finished: true, turnSeq: state.turnSeq + 1 };
      }
      const nextCourse = courses[nextHoleIdx];
      const players = state.players.map((p, idx) => ({
        ...p,
        x: nextCourse.startX + (idx - (state.activePlayers.length - 1) / 2) * 14,
        y: nextCourse.startY,
        vx: 0,
        vy: 0,
        lastSafeX: nextCourse.startX,
        lastSafeY: nextCourse.startY,
        holeStrokes: 0,
        holed: false,
        stuckTimer: 0,
      }));
      return {
        ...state,
        elapsed,
        course: nextCourse,
        holeIndex: nextHoleIdx,
        players,
        currentTurnIdx: 0,
        phase: 'aim',
        phaseTimer: 0,
        lastEvent: `HOLE ${nextHoleIdx + 1}: ${nextCourse.name.toUpperCase()}`,
        turnSeq: state.turnSeq + 1,
      };
    }

    const activeId = state.activePlayers[state.currentTurnIdx];
    const players = state.players.map((p) => ({ ...p }));
    const shooter = players.find((p) => p.id === activeId);
    if (!shooter) return { ...state, elapsed, course };

    if (state.phase === 'aim') {
      const inp = inputs[activeId] ?? EMPTY_INPUT();
      const shot = inp.gridTap !== null ? decodeGolfShot(inp.gridTap) : null;
      if (!shot) return { ...state, elapsed, course };

      shooter.lastSafeX = shooter.x;
      shooter.lastSafeY = shooter.y;
      const speed = shot.power01 * GOLF_MAX_SHOT_POWER;
      shooter.vx = Math.cos(shot.angleRad) * speed;
      shooter.vy = Math.sin(shot.angleRad) * speed;
      shooter.holeStrokes += 1;
      shooter.totalStrokes += 1;
      shooter.stuckTimer = 0;

      return {
        ...state,
        elapsed,
        course,
        players,
        phase: 'rolling',
        lastEvent: null,
        turnSeq: state.turnSeq + 1,
      };
    }

    // phase === 'rolling'
    let lastEvent = state.lastEvent;
    shooter.x += shooter.vx * dt;
    shooter.y += shooter.vy * dt;

    // Outer bouncing walls
    if (shooter.x - shooter.r < 18) {
      shooter.x = 18 + shooter.r;
      shooter.vx = Math.abs(shooter.vx) * 0.84;
    } else if (shooter.x + shooter.r > ARENA_SIZE - 18) {
      shooter.x = ARENA_SIZE - 18 - shooter.r;
      shooter.vx = -Math.abs(shooter.vx) * 0.84;
    }
    if (shooter.y - shooter.r < 18) {
      shooter.y = 18 + shooter.r;
      shooter.vy = Math.abs(shooter.vy) * 0.84;
    } else if (shooter.y + shooter.r > ARENA_SIZE - 18) {
      shooter.y = ARENA_SIZE - 18 - shooter.r;
      shooter.vy = -Math.abs(shooter.vy) * 0.84;
    }

    // Static walls
    for (const w of course.walls) {
      bounceRectWall(shooter, w, 0.82);
    }

    // Moving platform obstacle
    if (course.platform) {
      bounceRectWall(shooter, course.platform, 0.9);
    }

    // Moving windmill blade collision (sampled circles along rotating blade)
    if (course.windmill) {
      const wm = course.windmill;
      for (const s of [-0.9, -0.5, 0, 0.5, 0.9]) {
        const bx = wm.cx + Math.cos(wm.angle) * wm.bladeLen * s;
        const by = wm.cy + Math.sin(wm.angle) * wm.bladeLen * s;
        const d = dist(shooter.x, shooter.y, bx, by);
        const minDist = shooter.r + wm.bladeWidth * 0.7;
        if (d > 0.001 && d < minDist) {
          const nx = (shooter.x - bx) / d;
          const ny = (shooter.y - by) / d;
          shooter.x = bx + nx * minDist;
          shooter.y = by + ny * minDist;
          shooter.vx = shooter.vx * 0.4 + nx * 135;
          shooter.vy = shooter.vy * 0.4 + ny * 135;
        }
      }
    }

    // Zones: water hazard, sand patch, ramp/slope push
    let drag = Math.pow(0.24, dt);
    let splashed = false;
    for (const z of course.zones) {
      const inside =
        shooter.x >= z.x && shooter.x <= z.x + z.w && shooter.y >= z.y && shooter.y <= z.y + z.h;
      if (!inside) continue;
      if (z.kind === 'water') {
        splashed = true;
        shooter.x = shooter.lastSafeX;
        shooter.y = shooter.lastSafeY;
        shooter.vx = 0;
        shooter.vy = 0;
        shooter.holeStrokes += 1;
        shooter.totalStrokes += 1;
        lastEvent = 'SPLASH! +1 STROKE';
        break;
      } else if (z.kind === 'sand') {
        drag = Math.pow(0.015, dt);
      } else if (z.kind === 'slope') {
        shooter.vx += (z.pushX ?? 0) * dt;
        shooter.vy += (z.pushY ?? 0) * dt;
      }
    }

    shooter.vx *= drag;
    shooter.vy *= drag;

    // Anti-stuck safeguard: if ball rolls too long or gets trapped by obstacles, gently stop it
    shooter.stuckTimer += dt;
    const speedNow = Math.hypot(shooter.vx, shooter.vy);
    const inHole = dist(shooter.x, shooter.y, course.holeX, course.holeY) <= course.holeR;

    if (inHole) {
      shooter.holed = true;
      shooter.x = course.holeX;
      shooter.y = course.holeY;
      shooter.vx = 0;
      shooter.vy = 0;
      lastEvent = `IN THE HOLE! (${shooter.holeStrokes})`;
    } else if (!splashed && shooter.holeStrokes >= MAX_HOLE_STROKES && (speedNow < STOP_SPEED || shooter.stuckTimer > 4.2)) {
      shooter.holed = true;
      shooter.vx = 0;
      shooter.vy = 0;
      lastEvent = `MAX ${MAX_HOLE_STROKES} STROKES`;
    } else if (!splashed && speedNow >= STOP_SPEED && shooter.stuckTimer <= 4.5) {
      return { ...state, elapsed, course, players, lastEvent };
    } else {
      shooter.vx = 0;
      shooter.vy = 0;
    }

    // Turn ended -> check if everyone completed this hole
    const allHoled = players.every((p) => p.holed);
    if (allHoled) {
      return {
        ...state,
        elapsed,
        course,
        players,
        phase: 'hole_done',
        phaseTimer: 1.4,
        lastEvent: lastEvent ?? 'HOLE COMPLETE!',
        turnSeq: state.turnSeq + 1,
      };
    }

    const nextIdx = advanceTurnToNextActive({ ...state, players });
    return {
      ...state,
      elapsed,
      course,
      players,
      currentTurnIdx: nextIdx,
      phase: 'aim',
      lastEvent,
      turnSeq: state.turnSeq + 1,
    };
  },

  computeBotInput(state: MiniGolfState, playerId: PlayerId): GameInput {
    if (state.finished || state.phase !== 'aim') return EMPTY_INPUT();
    if (state.activePlayers[state.currentTurnIdx] !== playerId) return EMPTY_INPUT();
    const me = state.players.find((p) => p.id === playerId);
    if (!me || me.holed) return EMPTY_INPUT();

    const rng = mulberry32(
      (state.rngState ^ (state.holeIndex * 4099) ^ (me.holeStrokes * 571) ^ (playerId * 131) ^ Math.floor(state.elapsed * 20)) >>> 0
    );
    if (rng() > 0.25) return EMPTY_INPUT();

    const dx = state.course.holeX - me.x;
    const dy = state.course.holeY - me.y;
    const d = Math.hypot(dx, dy);
    const angle = Math.atan2(dy, dx) + (rng() - 0.5) * 0.42;
    const power = clamp(d / 320 + 0.12 + (rng() - 0.5) * 0.16, 0.28, 0.95);
    return { ...EMPTY_INPUT(), gridTap: encodeGolfShot(angle, power) };
  },

  getHud(state: MiniGolfState) {
    const curId = state.activePlayers[state.currentTurnIdx];
    return {
      timerText: `H${state.holeIndex + 1}/${state.totalHoles}`,
      bannerText: state.lastEvent ?? (!state.finished ? `P${curId + 1} DRAG TO PUTT` : undefined),
      entries: state.players.map((p) => ({
        playerId: p.id,
        value: `${p.totalStrokes}st`,
        badge: p.holed ? 'IN' : undefined,
        alive: true,
        highlight: p.id === curId && !state.finished,
      })),
    };
  },

  getResult(state: MiniGolfState): RoundResult | null {
    if (!state.finished) return null;
    const sorted = [...state.players].sort((a, b) => a.totalStrokes - b.totalStrokes || a.id - b.id);
    const best = sorted[0].totalStrokes;
    const winnerIds = sorted.filter((p) => p.totalStrokes === best).map((p) => p.id);
    const stats: Record<number, string> = {};
    for (const p of state.players) {
      stats[p.id] = `${p.totalStrokes} Stroke${p.totalStrokes === 1 ? '' : 's'}`;
    }
    return {
      winnerIds,
      rankings: sorted.map((p) => p.id),
      summary: winnerIds.length > 1 ? `Golf tie (${best} strokes)!` : `Lowest score: ${best} strokes!`,
      statLabel: 'Total Strokes',
      stats,
    };
  },
};
