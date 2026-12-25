import { EMPTY_INPUT, GameConfig, GameEngine, GameInput, PlayerId, RoundResult } from '../types';
import { ARENA_SIZE, clamp, dist, formatTime, mulberry32, resolveCircleRect } from './utils';

export interface MazeKey {
  id: number;
  row: number;
  col: number;
  x: number;
  y: number;
}

export interface MazeRunner {
  id: PlayerId;
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  collectedKeyIds: number[];
  keysCollected: number;
  unlockedExit: boolean;
  reachedExit: boolean;
  finishTime: number | null;
  /** Round wins (first to MAZE_WIN_SCORE = 3 wins the overall match) */
  points: number;
  score: number;
}

export interface MazeEscapeState {
  activePlayers: PlayerId[];
  rows: number;
  cols: number;
  cellSize: number;
  margin: number;
  /** 1 = wall, 0 = floor */
  walls: number[][];
  exitRow: number;
  exitCol: number;
  exitX: number;
  exitY: number;
  requiredKeys: number;
  winScore: number;
  roundNumber: number;
  roundFreeze: number;
  roundWinnerId: PlayerId | null;
  /** Prevents double-awarding a point for the same escape round */
  roundAwarded: boolean;
  /** Incremented on round score / reset so online snapshots flush immediately */
  koSeq: number;
  baseSeed: number;
  keys: MazeKey[];
  runners: MazeRunner[];
  elapsed: number;
  timeLimit: number;
  winnerId: PlayerId | null;
  finished: boolean;
}

export const MAZE_ROWS = 11;
export const MAZE_COLS = 11;
export const MAZE_MARGIN = 12;
export const MAZE_CELL = (ARENA_SIZE - MAZE_MARGIN * 2) / MAZE_COLS;
export const MAZE_WIN_SCORE = 3;

const REQUIRED_KEYS = 3;
const TIME_LIMIT = 120;
const ROUND_FREEZE_DURATION = 1.35;
const RUNNER_RADIUS = 10.5;
const RUNNER_SPEED = 116;

// Canonical corner spawns matching player controls:
// P0 Red = Bottom-Left, P1 Blue = Top-Right, P2 Gold = Top-Left, P3 Mint = Bottom-Right
const SPAWN_CELLS: { row: number; col: number }[] = [
  { row: 9, col: 1 },
  { row: 1, col: 9 },
  { row: 1, col: 1 },
  { row: 9, col: 9 },
];

const EXIT_CELL = { row: 5, col: 5 };

function cellCenter(row: number, col: number): { x: number; y: number } {
  return {
    x: MAZE_MARGIN + (col + 0.5) * MAZE_CELL,
    y: MAZE_MARGIN + (row + 0.5) * MAZE_CELL,
  };
}

function makeRng(seed: number) {
  let s = seed >>> 0;
  return () => {
    const val = mulberry32(s)();
    s = (s + 1013904223) >>> 0;
    return val;
  };
}

function buildMazeWalls(seed: number): number[][] {
  const rand = makeRng(seed);
  const walls: number[][] = Array.from({ length: MAZE_ROWS }, () =>
    Array.from({ length: MAZE_COLS }, () => 1)
  );

  // Recursive backtracker on odd cells (1, 3, 5, 7, 9)
  const visited = new Set<string>();
  const key = (r: number, c: number) => `${r},${c}`;
  const dirs = [
    [-2, 0],
    [2, 0],
    [0, -2],
    [0, 2],
  ];

  const carve = (r: number, c: number) => {
    visited.add(key(r, c));
    walls[r][c] = 0;
    const shuffled = [...dirs];
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
    for (const [dr, dc] of shuffled) {
      const nr = r + dr;
      const nc = c + dc;
      if (nr >= 1 && nr < MAZE_ROWS - 1 && nc >= 1 && nc < MAZE_COLS - 1 && !visited.has(key(nr, nc))) {
        walls[r + dr / 2][c + dc / 2] = 0;
        carve(nr, nc);
      }
    }
  };

  carve(EXIT_CELL.row, EXIT_CELL.col);

  // Ensure all 4 spawn cells & center exit room are open
  for (const sp of SPAWN_CELLS) {
    walls[sp.row][sp.col] = 0;
  }
  walls[EXIT_CELL.row][EXIT_CELL.col] = 0;

  // Open extra interior loops so players can overtake & race dynamically
  let extra = 0;
  let attempts = 0;
  while (extra < 11 && attempts < 120) {
    attempts++;
    const r = 1 + Math.floor(rand() * (MAZE_ROWS - 2));
    const c = 1 + Math.floor(rand() * (MAZE_COLS - 2));
    if (walls[r][c] !== 1) continue;
    const openV = walls[r - 1][c] === 0 && walls[r + 1][c] === 0;
    const openH = walls[r][c - 1] === 0 && walls[r][c + 1] === 0;
    if (openV || openH) {
      walls[r][c] = 0;
      extra++;
    }
  }

  // BFS reachability guarantee from center exit to every spawn cell
  const reachable = computeBfsDistances(walls, EXIT_CELL.row, EXIT_CELL.col);
  for (const sp of SPAWN_CELLS) {
    if (reachable[sp.row][sp.col] === -1) {
      let r = sp.row;
      let c = sp.col;
      while (r !== EXIT_CELL.row) {
        walls[r][c] = 0;
        r += r < EXIT_CELL.row ? 1 : -1;
      }
      while (c !== EXIT_CELL.col) {
        walls[r][c] = 0;
        c += c < EXIT_CELL.col ? 1 : -1;
      }
    }
  }

  return walls;
}

export function computeBfsDistances(
  walls: number[][],
  startRow: number,
  startCol: number
): number[][] {
  const distGrid: number[][] = Array.from({ length: MAZE_ROWS }, () =>
    Array.from({ length: MAZE_COLS }, () => -1)
  );
  if (walls[startRow]?.[startCol] === 1) return distGrid;
  const queue: [number, number][] = [[startRow, startCol]];
  distGrid[startRow][startCol] = 0;
  let head = 0;
  const dirs = [
    [-1, 0],
    [1, 0],
    [0, -1],
    [0, 1],
  ];
  while (head < queue.length) {
    const [r, c] = queue[head++];
    for (const [dr, dc] of dirs) {
      const nr = r + dr;
      const nc = c + dc;
      if (
        nr >= 0 &&
        nr < MAZE_ROWS &&
        nc >= 0 &&
        nc < MAZE_COLS &&
        walls[nr][nc] === 0 &&
        distGrid[nr][nc] === -1
      ) {
        distGrid[nr][nc] = distGrid[r][c] + 1;
        queue.push([nr, nc]);
      }
    }
  }
  return distGrid;
}

function findNextStepToward(
  walls: number[][],
  fromRow: number,
  fromCol: number,
  targetRow: number,
  targetCol: number
): { row: number; col: number } {
  if (fromRow === targetRow && fromCol === targetCol) {
    return { row: targetRow, col: targetCol };
  }
  const distFromTarget = computeBfsDistances(walls, targetRow, targetCol);
  const dirs = [
    [-1, 0],
    [1, 0],
    [0, -1],
    [0, 1],
  ];
  let best = { row: fromRow, col: fromCol };
  let bestDist = distFromTarget[fromRow]?.[fromCol] ?? 9999;
  if (bestDist === -1) bestDist = 9999;
  for (const [dr, dc] of dirs) {
    const nr = fromRow + dr;
    const nc = fromCol + dc;
    if (nr < 0 || nr >= MAZE_ROWS || nc < 0 || nc >= MAZE_COLS) continue;
    if (walls[nr][nc] !== 0) continue;
    const d = distFromTarget[nr][nc];
    if (d !== -1 && d < bestDist) {
      bestDist = d;
      best = { row: nr, col: nc };
    }
  }
  return best;
}

function placeFairKeys(walls: number[][], seed: number): MazeKey[] {
  const rand = makeRng(seed + 7919);
  const distFromExit = computeBfsDistances(walls, EXIT_CELL.row, EXIT_CELL.col);
  const spawnKey = new Set(SPAWN_CELLS.map((s) => `${s.row},${s.col}`));

  // Pick 1 reachable key in each quadrant so every player has balanced routes
  const quadrants = [
    { rMin: 1, rMax: 4, cMin: 1, cMax: 4 },
    { rMin: 1, rMax: 4, cMin: 6, cMax: 9 },
    { rMin: 6, rMax: 9, cMin: 1, cMax: 4 },
    { rMin: 6, rMax: 9, cMin: 6, cMax: 9 },
  ];

  const keys: MazeKey[] = [];
  for (let i = 0; i < quadrants.length; i++) {
    const q = quadrants[i];
    const candidates: { row: number; col: number }[] = [];
    for (let r = q.rMin; r <= q.rMax; r++) {
      for (let c = q.cMin; c <= q.cMax; c++) {
        if (walls[r][c] === 0 && !spawnKey.has(`${r},${c}`) && distFromExit[r][c] >= 2) {
          candidates.push({ row: r, col: c });
        }
      }
    }
    const chosen =
      candidates.length > 0
        ? candidates[Math.floor(rand() * candidates.length)]
        : { row: q.rMin + 1, col: q.cMin + 1 };
    const pos = cellCenter(chosen.row, chosen.col);
    keys.push({
      id: i,
      row: chosen.row,
      col: chosen.col,
      x: pos.x,
      y: pos.y,
    });
  }
  return keys;
}

function resolveWalls(walls: number[][], x: number, y: number, r: number): { x: number; y: number } {
  let nx = clamp(x, MAZE_MARGIN + r, ARENA_SIZE - MAZE_MARGIN - r);
  let ny = clamp(y, MAZE_MARGIN + r, ARENA_SIZE - MAZE_MARGIN - r);

  const cMin = Math.max(0, Math.floor((nx - r - MAZE_MARGIN) / MAZE_CELL) - 1);
  const cMax = Math.min(MAZE_COLS - 1, Math.floor((nx + r - MAZE_MARGIN) / MAZE_CELL) + 1);
  const rMin = Math.max(0, Math.floor((ny - r - MAZE_MARGIN) / MAZE_CELL) - 1);
  const rMax = Math.min(MAZE_ROWS - 1, Math.floor((ny + r - MAZE_MARGIN) / MAZE_CELL) + 1);

  for (let pass = 0; pass < 2; pass++) {
    for (let row = rMin; row <= rMax; row++) {
      for (let col = cMin; col <= cMax; col++) {
        if (walls[row][col] !== 1) continue;
        const rect = {
          x: MAZE_MARGIN + col * MAZE_CELL,
          y: MAZE_MARGIN + row * MAZE_CELL,
          w: MAZE_CELL,
          h: MAZE_CELL,
        };
        const res = resolveCircleRect(nx, ny, r, rect);
        if (res.hit) {
          nx = res.x;
          ny = res.y;
        }
      }
    }
  }
  return { x: nx, y: ny };
}

export const mazeEscapeEngine: GameEngine<MazeEscapeState> = {
  id: 'maze_escape',

  createInitialState(config: GameConfig): MazeEscapeState {
    const seed = (config.seed ?? Date.now()) >>> 0;
    const walls = buildMazeWalls(seed);
    const keys = placeFairKeys(walls, seed);
    const exitPos = cellCenter(EXIT_CELL.row, EXIT_CELL.col);

    const runners: MazeRunner[] = config.activePlayers.map((id) => {
      const sp = SPAWN_CELLS[id] ?? SPAWN_CELLS[0];
      const pos = cellCenter(sp.row, sp.col);
      return {
        id,
        x: pos.x,
        y: pos.y,
        vx: 0,
        vy: 0,
        radius: RUNNER_RADIUS,
        collectedKeyIds: [],
        keysCollected: 0,
        unlockedExit: false,
        reachedExit: false,
        finishTime: null,
        points: 0,
        score: 0,
      };
    });

    return {
      activePlayers: [...config.activePlayers],
      rows: MAZE_ROWS,
      cols: MAZE_COLS,
      cellSize: MAZE_CELL,
      margin: MAZE_MARGIN,
      walls,
      exitRow: EXIT_CELL.row,
      exitCol: EXIT_CELL.col,
      exitX: exitPos.x,
      exitY: exitPos.y,
      requiredKeys: REQUIRED_KEYS,
      winScore: MAZE_WIN_SCORE,
      roundNumber: 1,
      roundFreeze: 0,
      roundWinnerId: null,
      roundAwarded: false,
      koSeq: 0,
      baseSeed: seed,
      keys,
      runners,
      elapsed: 0,
      timeLimit: TIME_LIMIT,
      winnerId: null,
      finished: false,
    };
  },

  step(
    state: MazeEscapeState,
    dt: number,
    inputs: Record<PlayerId, GameInput>
  ): MazeEscapeState {
    if (state.finished) return state;

    const elapsed = state.elapsed + dt;

    // Brief celebration pause after a round escape before resetting to the next round
    if (state.roundFreeze > 0) {
      const roundFreeze = state.roundFreeze - dt;
      if (roundFreeze <= 0) {
        const nextRound = state.roundNumber + 1;
        const roundSeed = (state.baseSeed + nextRound * 7919) >>> 0;
        const walls = buildMazeWalls(roundSeed);
        const keys = placeFairKeys(walls, roundSeed);
        const runners = state.runners.map((r) => {
          const sp = SPAWN_CELLS[r.id] ?? SPAWN_CELLS[0];
          const pos = cellCenter(sp.row, sp.col);
          return {
            ...r,
            x: pos.x,
            y: pos.y,
            vx: 0,
            vy: 0,
            collectedKeyIds: [],
            keysCollected: 0,
            unlockedExit: false,
            reachedExit: false,
            finishTime: null,
          };
        });
        return {
          ...state,
          walls,
          keys,
          runners,
          roundNumber: nextRound,
          roundFreeze: 0,
          roundWinnerId: null,
          roundAwarded: false,
          koSeq: state.koSeq + 1,
          elapsed: 0,
        };
      }
      return { ...state, elapsed, roundFreeze };
    }

    const runners = state.runners.map((r) => ({
      ...r,
      collectedKeyIds: [...r.collectedKeyIds],
    }));

    // 1. Move runners smoothly & slide cleanly along walls
    for (const r of runners) {
      const inp = inputs[r.id] ?? EMPTY_INPUT();
      let dx = 0;
      let dy = 0;
      let mag = 0;

      if (inp.stickActive) {
        const d = Math.hypot(inp.steerX, inp.steerY);
        if (d > 0.12) {
          dx = inp.steerX / d;
          dy = inp.steerY / d;
          mag = clamp(d, 0, 1);
        }
      } else {
        dx = (inp.right ? 1 : 0) - (inp.left ? 1 : 0);
        dy = inp.up ? -1 : 0;
        const d = Math.hypot(dx, dy);
        if (d > 0) {
          dx /= d;
          dy /= d;
          mag = 1;
        }
      }

      const targetVx = dx * RUNNER_SPEED * mag;
      const targetVy = dy * RUNNER_SPEED * mag;
      const blend = clamp(16 * dt, 0, 1);
      r.vx += (targetVx - r.vx) * blend;
      r.vy += (targetVy - r.vy) * blend;

      const resolved = resolveWalls(state.walls, r.x + r.vx * dt, r.y + r.vy * dt, r.radius);
      r.x = resolved.x;
      r.y = resolved.y;
    }

    // 2. Gentle player-to-player bump separation (re-resolved against walls!)
    for (let i = 0; i < runners.length; i++) {
      for (let j = i + 1; j < runners.length; j++) {
        const a = runners[i];
        const b = runners[j];
        const d = dist(a.x, a.y, b.x, b.y);
        const minDist = a.radius + b.radius;
        if (d < minDist && d > 0.001) {
          const nx = (b.x - a.x) / d;
          const ny = (b.y - a.y) / d;
          const push = (minDist - d) * 0.42;
          const ra = resolveWalls(state.walls, a.x - nx * push, a.y - ny * push, a.radius);
          const rb = resolveWalls(state.walls, b.x + nx * push, b.y + ny * push, b.radius);
          a.x = ra.x;
          a.y = ra.y;
          b.x = rb.x;
          b.y = rb.y;
        }
      }
    }

    // 3. Collect keys & check exit gate (award exactly 1 point per round escape; first to 3 wins!)
    let roundWinnerId = state.roundWinnerId;
    let roundAwarded = state.roundAwarded;
    let roundFreeze = state.roundFreeze;
    let winnerId: PlayerId | null = null;
    let finished = false;
    let koSeq = state.koSeq;

    for (const r of runners) {
      for (const k of state.keys) {
        if (!r.collectedKeyIds.includes(k.id) && dist(r.x, r.y, k.x, k.y) < r.radius + 10) {
          r.collectedKeyIds.push(k.id);
          r.keysCollected = r.collectedKeyIds.length;
          r.score += 100;
          if (r.keysCollected >= state.requiredKeys) {
            r.unlockedExit = true;
          }
        }
      }

      if (!roundAwarded && r.unlockedExit && dist(r.x, r.y, state.exitX, state.exitY) < r.radius + 12) {
        roundAwarded = true;
        roundWinnerId = r.id;
        r.reachedExit = true;
        r.finishTime = elapsed;
        r.points += 1;
        r.score += 250 + Math.max(0, Math.round((state.timeLimit - elapsed) * 2));
        koSeq += 1;

        if (r.points >= state.winScore) {
          winnerId = r.id;
          finished = true;
        } else {
          roundFreeze = ROUND_FREEZE_DURATION;
        }
        break;
      }
    }

    // If round timer expires with no escaper, reset a fresh round without awarding a point
    if (!roundAwarded && elapsed >= state.timeLimit) {
      roundFreeze = 0.05;
      koSeq += 1;
    }

    return {
      ...state,
      runners,
      elapsed,
      roundWinnerId,
      roundAwarded,
      roundFreeze,
      koSeq,
      winnerId,
      finished,
    };
  },

  computeBotInput(state: MazeEscapeState, playerId: PlayerId): GameInput {
    const me = state.runners.find((r) => r.id === playerId);
    if (!me || state.finished || state.roundFreeze > 0) return EMPTY_INPUT();

    const curCol = clamp(Math.floor((me.x - state.margin) / state.cellSize), 0, state.cols - 1);
    const curRow = clamp(Math.floor((me.y - state.margin) / state.cellSize), 0, state.rows - 1);

    let targetRow = state.exitRow;
    let targetCol = state.exitCol;

    if (!me.unlockedExit) {
      const remaining = state.keys.filter((k) => !me.collectedKeyIds.includes(k.id));
      if (remaining.length > 0) {
        const dMap = computeBfsDistances(state.walls, curRow, curCol);
        remaining.sort((a, b) => {
          const da = dMap[a.row][a.col] >= 0 ? dMap[a.row][a.col] : 999;
          const db = dMap[b.row][b.col] >= 0 ? dMap[b.row][b.col] : 999;
          return da - db;
        });
        targetRow = remaining[0].row;
        targetCol = remaining[0].col;
      }
    }

    const nextCell = findNextStepToward(state.walls, curRow, curCol, targetRow, targetCol);
    const targetPt = cellCenter(nextCell.row, nextCell.col);

    // If inside the target cell directly, head straight for the exact pickup/exit center
    let tx = targetPt.x;
    let ty = targetPt.y;
    if (nextCell.row === curRow && nextCell.col === curCol) {
      if (me.unlockedExit) {
        tx = state.exitX;
        ty = state.exitY;
      } else {
        const k = state.keys.find((item) => item.row === targetRow && item.col === targetCol);
        if (k) {
          tx = k.x;
          ty = k.y;
        }
      }
    }

    const dx = tx - me.x;
    const dy = ty - me.y;
    const d = Math.hypot(dx, dy);
    if (d < 2) return EMPTY_INPUT();

    return {
      ...EMPTY_INPUT(),
      stickActive: true,
      steerX: dx / d,
      steerY: dy / d,
    };
  },

  getHud(state: MazeEscapeState) {
    const rw = state.roundWinnerId !== null ? `P${state.roundWinnerId + 1} +1 PT!` : null;
    return {
      timerText: `R${state.roundNumber} · ${formatTime(state.timeLimit - state.elapsed)}`,
      bannerText:
        state.roundFreeze > 0 && rw && !state.finished
          ? rw
          : state.runners.some((r) => r.unlockedExit) && !state.finished
          ? 'EXIT OPEN!'
          : undefined,
      entries: state.runners.map((r) => ({
        playerId: r.id,
        value: `${r.points}/${state.winScore} · 🔑${r.keysCollected}`,
        alive: true,
        highlight: r.reachedExit || r.unlockedExit || r.points === state.winScore,
      })),
    };
  },

  getResult(state: MazeEscapeState): RoundResult | null {
    if (!state.finished) return null;
    const sorted = [...state.runners].sort((a, b) => {
      if (b.points !== a.points) return b.points - a.points;
      if (b.score !== a.score) return b.score - a.score;
      return a.id - b.id;
    });

    const topPoints = sorted[0].points;
    const winners = sorted.filter((r) => r.points === topPoints).map((r) => r.id);

    const stats: Record<number, string> = {};
    for (const r of state.runners) {
      stats[r.id] = `${r.points}/${state.winScore} pts · ${r.score}xp`;
    }

    return {
      winnerIds: winners,
      rankings: sorted.map((r) => r.id),
      summary: `First to ${state.winScore} escapes!`,
      statLabel: 'Escapes',
      stats,
    };
  },
};
