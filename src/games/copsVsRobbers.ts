import { EMPTY_INPUT, GameConfig, GameEngine, GameInput, PlayerId, RoundResult } from '../types';
import { ARENA_SIZE, Rect, clamp, dist, formatTime, normalizeAngle, resolveCircleRect } from './utils';

export type CvrRole = 'cop' | 'robber';

export interface CvrObstacle extends Rect {
  kind: 'building' | 'crate';
}

export interface CvrLoot {
  id: number;
  x: number;
  y: number;
  collected: boolean;
}

export interface CvrPlayer {
  id: PlayerId;
  role: CvrRole;
  team: 'A' | 'B';
  score: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  angle: number;
  r: number;
  captured: boolean;
  escaped: boolean;
  illuminated: boolean;
  lootCarried: number;
}

export interface CopsVsRobbersState {
  activePlayers: PlayerId[];
  players: CvrPlayer[];
  obstacles: CvrObstacle[];
  loot: CvrLoot[];
  lootCollected: number;
  requiredLoot: number;
  getaway: Rect;
  timeLeft: number;
  roundNumber: number;
  winTarget: number;
  teamAScore: number;
  teamBScore: number;
  roundFreeze: number;
  roundBanner: string | null;
  koSeq: number;
  elapsed: number;
  winnerRole: CvrRole | null;
  winnerTeam: 'A' | 'B' | null;
  finished: boolean;
}

export const CVR_MATCH_SECONDS = 75;
export const CVR_WIN_SCORE = 5;
const CVR_ROUND_FREEZE = 1.6;
export const CVR_ROBBER_SPEED = 132; // 100%
export const CVR_COP_SPEED = CVR_ROBBER_SPEED * 0.8; // 80%
export const CVR_ILLUMINATED_ROBBER_SPEED = CVR_ROBBER_SPEED * 0.65; // 65%
export const CVR_FLASHLIGHT_RANGE = 132;
export const CVR_FLASHLIGHT_HALF_ANGLE = 0.44; // ~50° total cone

const PLAYER_R = 12;

// City block layout: buildings, crates, narrow passages, corners & multiple escape routes
export const CVR_OBSTACLES: CvrObstacle[] = [
  // Corner/interior buildings
  { x: 64, y: 74, w: 68, h: 48, kind: 'building' },
  { x: 268, y: 74, w: 68, h: 48, kind: 'building' },
  { x: 64, y: 266, w: 68, h: 48, kind: 'building' },
  { x: 268, y: 266, w: 68, h: 48, kind: 'building' },
  // Central L-shaped vault / cover pillars
  { x: 170, y: 150, w: 60, h: 28, kind: 'building' },
  { x: 170, y: 214, w: 60, h: 28, kind: 'building' },
  // Smaller crates for quick corners & flashlight breaking
  { x: 186, y: 78, w: 28, h: 28, kind: 'crate' },
  { x: 74, y: 182, w: 30, h: 30, kind: 'crate' },
  { x: 296, y: 182, w: 30, h: 30, kind: 'crate' },
  { x: 186, y: 294, w: 28, h: 28, kind: 'crate' },
];

const CVR_GETAWAY: Rect = { x: 162, y: 14, w: 76, h: 30 };

export function isValidCvrPlayerCount(count: number): boolean {
  return count === 2 || count === 4;
}

export function getCvrTeam(playerId: PlayerId, activePlayers: PlayerId[]): 'A' | 'B' {
  if (activePlayers.length === 2) {
    return playerId === activePlayers[0] ? 'A' : 'B';
  }
  // 2v2: P0 + P2 = Team A, P1 + P3 = Team B
  return playerId === 0 || playerId === 2 ? 'A' : 'B';
}

export function getCvrRole(
  playerId: PlayerId,
  activePlayers: PlayerId[],
  roundNumber = 1
): CvrRole {
  const team = getCvrTeam(playerId, activePlayers);
  const swap = roundNumber % 2 === 0;
  if (team === 'A') return swap ? 'robber' : 'cop';
  return swap ? 'cop' : 'robber';
}

function makeFreshRoundLoot(): CvrLoot[] {
  return [
    { id: 0, x: 42, y: 196, collected: false },
    { id: 1, x: 358, y: 196, collected: false },
    { id: 2, x: 200, y: 356, collected: false },
  ];
}

function spawnCvrPlayers(
  activePlayers: PlayerId[],
  roundNumber: number,
  scoresMap: Record<number, number> = {}
): CvrPlayer[] {
  const spawns: Record<CvrRole, { x: number; y: number; angle: number }[]> = {
    cop: [
      { x: 140, y: 196, angle: Math.PI / 2 },
      { x: 260, y: 196, angle: Math.PI / 2 },
    ],
    robber: [
      { x: 42, y: 360, angle: -Math.PI / 4 },
      { x: 358, y: 360, angle: (-3 * Math.PI) / 4 },
    ],
  };
  const roleIdx = { cop: 0, robber: 0 };

  return activePlayers.map((id) => {
    const role = getCvrRole(id, activePlayers, roundNumber);
    const sp = spawns[role][roleIdx[role]++] ?? spawns[role][0];
    return {
      id,
      role,
      team: getCvrTeam(id, activePlayers),
      score: scoresMap[id] ?? 0,
      x: sp.x,
      y: sp.y,
      vx: 0,
      vy: 0,
      angle: sp.angle,
      r: PLAYER_R,
      captured: false,
      escaped: false,
      illuminated: false,
      lootCarried: 0,
    };
  });
}

function segmentIntersectsSegment(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  dx: number,
  dy: number
): boolean {
  const ccw = (p1x: number, p1y: number, p2x: number, p2y: number, p3x: number, p3y: number) =>
    (p3y - p1y) * (p2x - p1x) > (p2y - p1y) * (p3x - p1x);
  return (
    ccw(ax, ay, cx, cy, dx, dy) !== ccw(bx, by, cx, cy, dx, dy) &&
    ccw(ax, ay, bx, by, cx, cy) !== ccw(ax, ay, bx, by, dx, dy)
  );
}

/**
 * Checks whether a line segment from (x1, y1) to (x2, y2) is blocked by a solid Rect.
 */
export function segmentBlockedByRect(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  r: Rect
): boolean {
  // Check endpoint containment or intersection against all 4 edges
  if (x2 >= r.x && x2 <= r.x + r.w && y2 >= r.y && y2 <= r.y + r.h) return true;
  const rx2 = r.x + r.w;
  const ry2 = r.y + r.h;
  return (
    segmentIntersectsSegment(x1, y1, x2, y2, r.x, r.y, rx2, r.y) ||
    segmentIntersectsSegment(x1, y1, x2, y2, rx2, r.y, rx2, ry2) ||
    segmentIntersectsSegment(x1, y1, x2, y2, rx2, ry2, r.x, ry2) ||
    segmentIntersectsSegment(x1, y1, x2, y2, r.x, ry2, r.x, r.y)
  );
}

/**
 * Returns true if the robber at (tx, ty) is inside the cop's flashlight cone
 * AND has clear unblocked line of sight (not occluded by any wall/building/crate).
 */
export function isIlluminatedByFlashlight(
  cop: Pick<CvrPlayer, 'x' | 'y' | 'angle' | 'role'>,
  tx: number,
  ty: number,
  obstacles: Rect[]
): boolean {
  if (cop.role !== 'cop') return false;
  const dx = tx - cop.x;
  const dy = ty - cop.y;
  const d = Math.hypot(dx, dy);
  if (d > CVR_FLASHLIGHT_RANGE) return false;
  if (d > 1) {
    const angTo = Math.atan2(dy, dx);
    if (Math.abs(normalizeAngle(angTo - cop.angle)) > CVR_FLASHLIGHT_HALF_ANGLE) {
      return false;
    }
  }
  for (const obs of obstacles) {
    if (segmentBlockedByRect(cop.x, cop.y, tx, ty, obs)) {
      return false;
    }
  }
  return true;
}

/**
 * Casts a single flashlight ray clipped by obstacles (used for exact visual cone rendering).
 */
export function castFlashlightRay(
  ox: number,
  oy: number,
  angle: number,
  maxDist: number,
  obstacles: Rect[]
): { x: number; y: number } {
  const steps = 18;
  const dx = Math.cos(angle);
  const dy = Math.sin(angle);
  let lastX = ox;
  let lastY = oy;
  for (let i = 1; i <= steps; i++) {
    const distNow = (maxDist * i) / steps;
    const px = clamp(ox + dx * distNow, 12, ARENA_SIZE - 12);
    const py = clamp(oy + dy * distNow, 12, ARENA_SIZE - 12);
    const blocked = obstacles.some(
      (r) => px >= r.x && px <= r.x + r.w && py >= r.y && py <= r.y + r.h
    );
    if (blocked) break;
    lastX = px;
    lastY = py;
  }
  return { x: lastX, y: lastY };
}

function resolveObstacles(obstacles: Rect[], x: number, y: number, r: number): { x: number; y: number } {
  let nx = clamp(x, 12 + r, ARENA_SIZE - 12 - r);
  let ny = clamp(y, 12 + r, ARENA_SIZE - 12 - r);
  for (let pass = 0; pass < 2; pass++) {
    for (const obs of obstacles) {
      const hit = resolveCircleRect(nx, ny, r, obs);
      if (hit.hit) {
        nx = hit.x;
        ny = hit.y;
      }
    }
  }
  return { x: nx, y: ny };
}

export const copsVsRobbersEngine: GameEngine<CopsVsRobbersState> = {
  id: 'cops_vs_robbers',

  createInitialState(config: GameConfig): CopsVsRobbersState {
    if (!isValidCvrPlayerCount(config.activePlayers.length)) {
      throw new Error(
        `Cops vs Robbers requires 2 (1v1) or 4 (2v2) players; ${config.activePlayers.length}-player mode is disabled.`
      );
    }

    const activePlayers = [...config.activePlayers];
    return {
      activePlayers,
      players: spawnCvrPlayers(activePlayers, 1),
      obstacles: CVR_OBSTACLES,
      loot: makeFreshRoundLoot(),
      lootCollected: 0,
      requiredLoot: 3,
      getaway: CVR_GETAWAY,
      timeLeft: CVR_MATCH_SECONDS,
      roundNumber: 1,
      winTarget: CVR_WIN_SCORE,
      teamAScore: 0,
      teamBScore: 0,
      roundFreeze: 0,
      roundBanner: null,
      koSeq: 0,
      elapsed: 0,
      winnerRole: null,
      winnerTeam: null,
      finished: false,
    };
  },

  step(state: CopsVsRobbersState, dt: number, inputs: Record<PlayerId, GameInput>): CopsVsRobbersState {
    if (state.finished) return state;

    const elapsed = state.elapsed + dt;

    // Brief round-end freeze so all players see who scored before roles swap
    if (state.roundFreeze > 0) {
      const roundFreeze = state.roundFreeze - dt;
      if (roundFreeze <= 0) {
        if (state.teamAScore >= state.winTarget || state.teamBScore >= state.winTarget) {
          return {
            ...state,
            elapsed,
            roundFreeze: 0,
            finished: true,
            koSeq: state.koSeq + 1,
          };
        }
        const nextRound = state.roundNumber + 1;
        const scoresMap: Record<number, number> = {};
        for (const p of state.players) scoresMap[p.id] = p.score;
        return {
          ...state,
          elapsed,
          roundNumber: nextRound,
          roundFreeze: 0,
          roundBanner: null,
          players: spawnCvrPlayers(state.activePlayers, nextRound, scoresMap),
          loot: makeFreshRoundLoot(),
          lootCollected: 0,
          timeLeft: CVR_MATCH_SECONDS,
          winnerRole: null,
          koSeq: state.koSeq + 1,
        };
      }
      return { ...state, elapsed, roundFreeze };
    }

    const timeLeft = Math.max(0, state.timeLeft - dt);
    const players = state.players.map((p) => ({ ...p, illuminated: false }));
    const loot = state.loot.map((l) => ({ ...l }));
    let lootCollected = state.lootCollected;
    let koSeq = state.koSeq;

    // 1. Evaluate police flashlight cones against all active robbers FIRST (with wall occlusion!)
    for (const robber of players) {
      if (robber.role !== 'robber' || robber.captured || robber.escaped) continue;
      for (const cop of players) {
        if (cop.role !== 'cop') continue;
        if (isIlluminatedByFlashlight(cop, robber.x, robber.y, state.obstacles)) {
          robber.illuminated = true;
          break;
        }
      }
    }

    // 2. Move players using exact speed balance (100% / 80% / 65% illuminated)
    for (const p of players) {
      if (p.captured || p.escaped) continue;
      const inp = inputs[p.id] ?? EMPTY_INPUT();
      let ix = inp.stickActive ? inp.steerX : 0;
      let iy = inp.stickActive ? inp.steerY : 0;
      const mag = Math.hypot(ix, iy);
      if (mag > 0.08) {
        ix /= Math.max(1, mag);
        iy /= Math.max(1, mag);
        p.angle = Math.atan2(iy, ix);
      } else {
        ix = 0;
        iy = 0;
      }

      const speed =
        p.role === 'cop'
          ? CVR_COP_SPEED
          : p.illuminated
          ? CVR_ILLUMINATED_ROBBER_SPEED
          : CVR_ROBBER_SPEED;

      const blend = 1 - Math.exp(-14 * dt);
      p.vx += (ix * speed - p.vx) * blend;
      p.vy += (iy * speed - p.vy) * blend;

      const res = resolveObstacles(state.obstacles, p.x + p.vx * dt, p.y + p.vy * dt, p.r);
      p.x = res.x;
      p.y = res.y;
    }

    // 3. Re-evaluate illumination after move so HUD/render matches exact positions
    for (const robber of players) {
      if (robber.role !== 'robber' || robber.captured || robber.escaped) {
        robber.illuminated = false;
        continue;
      }
      robber.illuminated = players.some(
        (cop) =>
          cop.role === 'cop' &&
          isIlluminatedByFlashlight(cop, robber.x, robber.y, state.obstacles)
      );
    }

    // 4. Loot pickup by active robbers
    for (const p of players) {
      if (p.role !== 'robber' || p.captured || p.escaped) continue;
      for (const item of loot) {
        if (!item.collected && dist(p.x, p.y, item.x, item.y) < p.r + 13) {
          item.collected = true;
          lootCollected += 1;
          p.lootCarried += 1;
          koSeq += 1;
        }
      }
    }

    // 5. Capture check: cop tags robber
    for (const cop of players) {
      if (cop.role !== 'cop') continue;
      for (const robber of players) {
        if (robber.role !== 'robber' || robber.captured || robber.escaped) continue;
        if (dist(cop.x, cop.y, robber.x, robber.y) < cop.r + robber.r + 3) {
          robber.captured = true;
          robber.illuminated = false;
          koSeq += 1;
        }
      }
    }

    // 6. Getaway escape check once required loot is collected
    const getawayOpen = lootCollected >= state.requiredLoot;
    if (getawayOpen) {
      for (const robber of players) {
        if (robber.role !== 'robber' || robber.captured || robber.escaped) continue;
        if (
          robber.x >= state.getaway.x &&
          robber.x <= state.getaway.x + state.getaway.w &&
          robber.y >= state.getaway.y &&
          robber.y <= state.getaway.y + state.getaway.h + 8
        ) {
          robber.escaped = true;
          koSeq += 1;
        }
      }
    }

    // 7. Round win check -> award 1 point to winning role's team, then swap roles (first to 5 wins!)
    const robbers = players.filter((p) => p.role === 'robber');
    const anyEscaped = robbers.some((r) => r.escaped);
    const allCaptured = robbers.every((r) => r.captured);

    let winnerRole: CvrRole | null = state.winnerRole;
    let winnerTeam: 'A' | 'B' | null = state.winnerTeam;
    let teamAScore = state.teamAScore;
    let teamBScore = state.teamBScore;
    let roundFreeze = 0;
    let roundBanner: string | null = null;

    if (anyEscaped || allCaptured || timeLeft <= 0) {
      winnerRole = anyEscaped ? 'robber' : 'cop';
      const scoringPlayer = players.find((p) => p.role === winnerRole);
      const roundWinTeam = scoringPlayer?.team ?? 'A';
      if (roundWinTeam === 'A') teamAScore += 1;
      else teamBScore += 1;
      for (const p of players) {
        if (p.role === winnerRole) p.score += 1;
      }
      const reachedTarget = teamAScore >= state.winTarget || teamBScore >= state.winTarget;
      if (reachedTarget) {
        winnerTeam = teamAScore >= state.winTarget ? 'A' : 'B';
      }
      roundFreeze = CVR_ROUND_FREEZE;
      roundBanner = reachedTarget
        ? `${winnerRole === 'robber' ? 'ROBBERS' : 'COPS'} WIN MATCH (${teamAScore}-${teamBScore})!`
        : `${winnerRole === 'robber' ? 'ROBBERS ESCAPED' : 'COPS CAPTURED'}! R${state.roundNumber} · SWAPPING ROLES`;
      koSeq += 1;
    }

    return {
      ...state,
      players,
      loot,
      lootCollected,
      timeLeft,
      teamAScore,
      teamBScore,
      roundFreeze,
      roundBanner,
      koSeq,
      elapsed,
      winnerRole,
      winnerTeam,
      finished: false,
    };
  },

  computeBotInput(state: CopsVsRobbersState, playerId: PlayerId): GameInput {
    const me = state.players.find((p) => p.id === playerId);
    if (!me || me.captured || me.escaped || state.finished || state.roundFreeze > 0) return EMPTY_INPUT();

    let tx = 200;
    let ty = 200;

    if (me.role === 'cop') {
      const targets = state.players.filter((p) => p.role === 'robber' && !p.captured && !p.escaped);
      if (targets.length > 0) {
        targets.sort((a, b) => dist(me.x, me.y, a.x, a.y) - dist(me.x, me.y, b.x, b.y));
        tx = targets[0].x;
        ty = targets[0].y;
      }
    } else {
      if (state.lootCollected >= state.requiredLoot) {
        tx = state.getaway.x + state.getaway.w / 2;
        ty = state.getaway.y + state.getaway.h / 2;
      } else {
        const avail = state.loot.filter((l) => !l.collected);
        if (avail.length > 0) {
          avail.sort((a, b) => dist(me.x, me.y, a.x, a.y) - dist(me.x, me.y, b.x, b.y));
          tx = avail[0].x;
          ty = avail[0].y;
        }
      }
    }

    const dx = tx - me.x;
    const dy = ty - me.y;
    const d = Math.hypot(dx, dy);
    // Slight perpendicular weave when blocked near obstacle corners
    let sx = d > 2 ? dx / d : 0;
    let sy = d > 2 ? dy / d : 0;
    if (Math.hypot(me.vx, me.vy) < 18 && d > 18) {
      const wobble = Math.sin(state.elapsed * 3.5 + playerId * 2.1) > 0 ? 1 : -1;
      const oldX = sx;
      sx = -sy * wobble;
      sy = oldX * wobble;
    }
    return { ...EMPTY_INPUT(), steerX: sx, steerY: sy, stickActive: d > 2 };
  },

  getHud(state: CopsVsRobbersState) {
    const open = state.lootCollected >= state.requiredLoot;
    return {
      timerText: `R${state.roundNumber} · ${formatTime(state.timeLeft)}`,
      bannerText: state.roundBanner
        ? state.roundBanner
        : !state.finished && open
        ? 'GETAWAY OPEN!'
        : !state.finished && state.players.some((p) => p.illuminated)
        ? 'SPOTTED! SLOWED!'
        : undefined,
      entries: state.players.map((p) => ({
        playerId: p.id,
        value: `${p.role === 'cop' ? 'COP' : 'ROB'} ${p.score}/${state.winTarget}`,
        badge: p.captured ? 'OUT' : p.illuminated ? 'SLOW' : undefined,
        alive: !p.captured,
        highlight: p.illuminated || (open && p.role === 'robber' && !p.captured),
      })),
    };
  },

  getResult(state: CopsVsRobbersState): RoundResult | null {
    if (!state.finished || !state.winnerTeam) return null;
    const winners = state.players.filter((p) => p.team === state.winnerTeam).map((p) => p.id);
    const losers = state.players.filter((p) => p.team !== state.winnerTeam).map((p) => p.id);
    const stats: Record<number, string> = {};
    for (const p of state.players) {
      stats[p.id] = `${p.score}/${state.winTarget} pts · Team ${p.team}`;
    }
    const label = state.activePlayers.length === 2
      ? `P${winners[0] + 1} wins ${state.teamAScore}-${state.teamBScore}!`
      : `Team ${state.winnerTeam} wins ${state.teamAScore}-${state.teamBScore}!`;
    return {
      winnerIds: winners,
      rankings: [...winners, ...losers],
      summary: label,
      statLabel: 'Score',
      stats,
    };
  },
};
