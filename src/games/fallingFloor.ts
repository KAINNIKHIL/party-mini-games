import { EMPTY_INPUT, GameConfig, GameEngine, GameInput, PlayerId, RoundResult } from '../types';
import { ARENA_SIZE, clamp, dist, mulberry32 } from './utils';

export type TileStatus = 'safe' | 'warning' | 'falling' | 'gone';

export interface FloorTile {
  id: number;
  row: number;
  col: number;
  status: TileStatus;
  /** Remaining time before warning -> falling -> gone */
  timer: number;
  /** Total duration of current phase for smooth animation (0..1) */
  duration: number;
}

export interface FloorPlayer {
  id: PlayerId;
  x: number;
  y: number;
  vx: number;
  vy: number;
  alive: boolean;
  radius: number;
  survivalTime: number;
}

export interface FallingFloorState {
  activePlayers: PlayerId[];
  gridSize: number;
  tileSize: number;
  boardOrigin: number;
  tiles: FloorTile[];
  players: FloorPlayer[];
  elapsed: number;
  dropTimer: number;
  rngState: number;
  finished: boolean;
  eliminationOrder: PlayerId[];
}

export const FLOOR_GRID = 5;
export const FLOOR_MARGIN = 22;
export const FLOOR_SIZE = ARENA_SIZE - FLOOR_MARGIN * 2;
export const FLOOR_TILE_SIZE = FLOOR_SIZE / FLOOR_GRID;

const PLAYER_RADIUS = 14;
const PLAYER_MAX_SPEED = 148;
const MIN_SAFE_TILES = 2; // fairness guard: never drop all remaining safe tiles at once
const FALL_ANIM_DURATION = 0.42;

// Canonical corner tile spawns matching player controls:
// P0 Red = Bottom-Left, P1 Blue = Top-Right, P2 Gold = Top-Left, P3 Mint = Bottom-Right
const SPAWN_CELLS: { row: number; col: number }[] = [
  { row: 4, col: 0 },
  { row: 0, col: 4 },
  { row: 0, col: 0 },
  { row: 4, col: 4 },
];

function nextRand(state: { rngState: number }): number {
  const fn = mulberry32(state.rngState);
  const val = fn();
  state.rngState = (state.rngState + 1013904223) >>> 0;
  return val;
}

function tileCenter(row: number, col: number): { x: number; y: number } {
  return {
    x: FLOOR_MARGIN + (col + 0.5) * FLOOR_TILE_SIZE,
    y: FLOOR_MARGIN + (row + 0.5) * FLOOR_TILE_SIZE,
  };
}

function getTileAt(tiles: FloorTile[], x: number, y: number): FloorTile | null {
  const col = Math.floor((x - FLOOR_MARGIN) / FLOOR_TILE_SIZE);
  const row = Math.floor((y - FLOOR_MARGIN) / FLOOR_TILE_SIZE);
  if (row < 0 || row >= FLOOR_GRID || col < 0 || col >= FLOOR_GRID) return null;
  return tiles[row * FLOOR_GRID + col] ?? null;
}

export const fallingFloorEngine: GameEngine<FallingFloorState> = {
  id: 'falling_floor',

  createInitialState(config: GameConfig): FallingFloorState {
    const tiles: FloorTile[] = [];
    for (let row = 0; row < FLOOR_GRID; row++) {
      for (let col = 0; col < FLOOR_GRID; col++) {
        tiles.push({
          id: row * FLOOR_GRID + col,
          row,
          col,
          status: 'safe',
          timer: 0,
          duration: 1,
        });
      }
    }

    const players: FloorPlayer[] = config.activePlayers.map((id) => {
      const cell = SPAWN_CELLS[id] ?? SPAWN_CELLS[0];
      const pos = tileCenter(cell.row, cell.col);
      return {
        id,
        x: pos.x,
        y: pos.y,
        vx: 0,
        vy: 0,
        alive: true,
        radius: PLAYER_RADIUS,
        survivalTime: 0,
      };
    });

    return {
      activePlayers: [...config.activePlayers],
      gridSize: FLOOR_GRID,
      tileSize: FLOOR_TILE_SIZE,
      boardOrigin: FLOOR_MARGIN,
      tiles,
      players,
      elapsed: 0,
      dropTimer: 1.0,
      rngState: (config.seed ?? Date.now()) >>> 0,
      finished: false,
      eliminationOrder: [],
    };
  },

  step(
    state: FallingFloorState,
    dt: number,
    inputs: Record<PlayerId, GameInput>
  ): FallingFloorState {
    if (state.finished) return state;

    const elapsed = state.elapsed + dt;
    const difficulty = clamp(elapsed / 32, 0, 1);
    const dropInterval = 1.25 - difficulty * 0.72; // 1.25s -> 0.53s
    const warnDuration = 1.35 - difficulty * 0.52; // 1.35s -> 0.83s

    const tiles = state.tiles.map((t) => ({ ...t }));
    const players = state.players.map((p) => ({ ...p }));
    const eliminationOrder = [...state.eliminationOrder];
    const nextRng = { rngState: state.rngState };
    let dropTimer = state.dropTimer - dt;

    // 1. Advance existing warning / falling tiles
    for (const tile of tiles) {
      if (tile.status === 'warning') {
        tile.timer -= dt;
        if (tile.timer <= 0) {
          tile.status = 'falling';
          tile.timer = FALL_ANIM_DURATION;
          tile.duration = FALL_ANIM_DURATION;
        }
      } else if (tile.status === 'falling') {
        tile.timer -= dt;
        if (tile.timer <= 0) {
          tile.status = 'gone';
          tile.timer = 0;
        }
      }
    }

    // 2. Schedule new warning tiles
    // Fairness guard: never drop all safe tiles simultaneously.
    // In sudden-death endgame (>34s) with 2+ survivors and no other warning tiles active,
    // allow the final remaining platform to warn & collapse so matches cannot stalemate forever.
    if (dropTimer <= 0) {
      const safeTiles = tiles.filter((t) => t.status === 'safe');
      const warningTiles = tiles.filter((t) => t.status === 'warning');
      const aliveCount = players.filter((p) => p.alive).length;
      const allowSuddenDeathFinal =
        elapsed > 34 && aliveCount >= 2 && safeTiles.length === 1 && warningTiles.length === 0;
      const minKeep = allowSuddenDeathFinal ? 0 : elapsed > 28 ? 1 : MIN_SAFE_TILES;
      if (safeTiles.length > minKeep) {
        const pickCount =
          !allowSuddenDeathFinal && difficulty > 0.55 && safeTiles.length > minKeep + 2 ? 2 : 1;
        for (let k = 0; k < pickCount; k++) {
          const currentSafe = tiles.filter((t) => t.status === 'safe');
          if (currentSafe.length <= minKeep) break;
          const idx = Math.floor(nextRand(nextRng) * currentSafe.length);
          const chosen = currentSafe[idx];
          chosen.status = 'warning';
          chosen.timer = warnDuration;
          chosen.duration = warnDuration;
        }
      }
      dropTimer = dropInterval;
    }

    // 3. Smooth 360° player movement via dynamic floating joystick (with keyboard fallback)
    for (const p of players) {
      if (!p.alive) continue;
      p.survivalTime = elapsed;

      const inp = inputs[p.id] ?? EMPTY_INPUT();
      let dirX = 0;
      let dirY = 0;
      let mag = 0;

      if (inp.stickActive) {
        const d = Math.hypot(inp.steerX, inp.steerY);
        if (d > 0.12) {
          dirX = inp.steerX / d;
          dirY = inp.steerY / d;
          mag = clamp(d, 0, 1);
        }
      } else {
        dirX = (inp.right ? 1 : 0) - (inp.left ? 1 : 0);
        dirY = (inp.up ? -1 : 0);
        const d = Math.hypot(dirX, dirY);
        if (d > 0) {
          dirX /= d;
          dirY /= d;
          mag = 1;
        }
      }

      const targetVx = dirX * PLAYER_MAX_SPEED * mag;
      const targetVy = dirY * PLAYER_MAX_SPEED * mag;
      const blend = clamp(12 * dt, 0, 1);
      p.vx += (targetVx - p.vx) * blend;
      p.vy += (targetVy - p.vy) * blend;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
    }

    // 4. Gentle player-to-player bump separation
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
          const push = (minDist - d) * 0.5;
          a.x -= nx * push;
          a.y -= ny * push;
          b.x += nx * push;
          b.y += ny * push;
        }
      }
    }

    // 5. Check eliminations simultaneously (falling off grid OR standing on a gone tile)
    for (const p of players) {
      if (!p.alive) continue;
      const tile = getTileAt(tiles, p.x, p.y);
      if (!tile || tile.status === 'gone') {
        p.alive = false;
        p.survivalTime = elapsed;
        if (!eliminationOrder.includes(p.id)) {
          eliminationOrder.push(p.id);
        }
      }
    }

    const alive = players.filter((p) => p.alive);
    const finished =
      alive.length <= 1 || (state.activePlayers.length === 1 && alive.length === 0);

    return {
      ...state,
      tiles,
      players,
      elapsed,
      dropTimer,
      rngState: nextRng.rngState,
      finished,
      eliminationOrder,
    };
  },

  computeBotInput(state: FallingFloorState, playerId: PlayerId): GameInput {
    const me = state.players.find((p) => p.id === playerId);
    if (!me || !me.alive) return EMPTY_INPUT();

    const curTile = getTileAt(state.tiles, me.x, me.y);
    const safeTiles = state.tiles.filter((t) => t.status === 'safe');
    const fallbackTiles = state.tiles.filter((t) => t.status === 'warning');
    const candidates = safeTiles.length > 0 ? safeTiles : fallbackTiles;
    if (candidates.length === 0) return EMPTY_INPUT();

    // If already near center of a safe tile, stay calmly with tiny drift
    if (curTile && curTile.status === 'safe') {
      const c = tileCenter(curTile.row, curTile.col);
      const d = dist(me.x, me.y, c.x, c.y);
      if (d < 12) {
        return EMPTY_INPUT();
      }
      return {
        ...EMPTY_INPUT(),
        stickActive: true,
        steerX: (c.x - me.x) / d,
        steerY: (c.y - me.y) / d,
      };
    }

    // Move urgently toward nearest safe tile
    candidates.sort((a, b) => {
      const ca = tileCenter(a.row, a.col);
      const cb = tileCenter(b.row, b.col);
      return dist(me.x, me.y, ca.x, ca.y) - dist(me.x, me.y, cb.x, cb.y);
    });
    const target = tileCenter(candidates[0].row, candidates[0].col);
    const dx = target.x - me.x;
    const dy = target.y - me.y;
    const d = Math.hypot(dx, dy);
    if (d < 4) return EMPTY_INPUT();

    return {
      ...EMPTY_INPUT(),
      stickActive: true,
      steerX: dx / d,
      steerY: dy / d,
    };
  },

  getHud(state: FallingFloorState) {
    const remainingSafe = state.tiles.filter((t) => t.status === 'safe').length;
    const aliveCount = state.players.filter((p) => p.alive).length;
    return {
      timerText: `${remainingSafe} SAFE`,
      bannerText: aliveCount <= 1 ? undefined : remainingSafe <= 5 ? 'HURRY!' : undefined,
      entries: state.players.map((p) => ({
        playerId: p.id,
        value: p.alive ? 'SAFE' : 'FELL',
        alive: p.alive,
        highlight: p.alive && aliveCount === 1,
      })),
    };
  },

  getResult(state: FallingFloorState): RoundResult | null {
    if (!state.finished) return null;
    const sorted = [...state.players].sort((a, b) => {
      if (a.alive !== b.alive) return a.alive ? -1 : 1;
      if (a.survivalTime !== b.survivalTime) return b.survivalTime - a.survivalTime;
      return state.eliminationOrder.indexOf(b.id) - state.eliminationOrder.indexOf(a.id);
    });

    const alive = sorted.filter((p) => p.alive);
    const winners =
      alive.length > 0
        ? alive.map((p) => p.id)
        : sorted
            .filter((p) => Math.abs(p.survivalTime - sorted[0].survivalTime) < 0.05)
            .map((p) => p.id);

    const stats: Record<number, string> = {};
    for (const p of state.players) {
      stats[p.id] = p.alive ? 'Survived!' : `${p.survivalTime.toFixed(1)}s`;
    }

    return {
      winnerIds: winners,
      rankings: sorted.map((p) => p.id),
      summary: winners.length === 1 ? 'Last player standing!' : 'Shared survival!',
      statLabel: 'Survival',
      stats,
    };
  },
};
