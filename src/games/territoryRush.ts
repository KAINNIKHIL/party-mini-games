import { EMPTY_INPUT, GameConfig, GameEngine, GameInput, PlayerId, RoundResult } from '../types';
import { ARENA_SIZE, clamp, dist, formatTime } from './utils';

export interface TerritoryTile {
  index: number;
  row: number;
  col: number;
  owner: PlayerId | null;
  /** Protection timer after a capture so tiles don't flicker back-and-forth immediately */
  cooldown: number;
  /** Visual capture pulse timer (0.35 -> 0) */
  flashTimer: number;
  isHomeCore: boolean;
}

export interface TerritoryPlayer {
  id: PlayerId;
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  tilesOwned: number;
  percent: number;
}

export interface TerritoryRushState {
  activePlayers: PlayerId[];
  rows: number;
  cols: number;
  tileSize: number;
  margin: number;
  tiles: TerritoryTile[];
  players: TerritoryPlayer[];
  elapsed: number;
  timeLimit: number;
  targetPercent: number;
  captureCountSeq: number;
  finished: boolean;
}

export const TERR_ROWS = 10;
export const TERR_COLS = 10;
export const TERR_MARGIN = 20;
export const TERR_SIZE = ARENA_SIZE - TERR_MARGIN * 2;
export const TERR_TILE_SIZE = TERR_SIZE / TERR_COLS;

const TIME_LIMIT = 60;
const BASE_SPEED = 132;
const HOME_TURF_SPEED_BONUS = 1.12;
const PLAYER_RADIUS = 12;
const TILE_CAPTURE_COOLDOWN = 0.75;
const TILE_FLASH_DURATION = 0.35;

// Canonical 2x2 starting territories matching player colors/controls:
// P0 Red = Bottom-Left, P1 Blue = Top-Right, P2 Gold = Top-Left, P3 Mint = Bottom-Right
const HOME_CORNERS: Record<PlayerId, { rStart: number; cStart: number; coreR: number; coreC: number }> = {
  0: { rStart: 8, cStart: 0, coreR: 9, coreC: 0 },
  1: { rStart: 0, cStart: 8, coreR: 0, coreC: 9 },
  2: { rStart: 0, cStart: 0, coreR: 0, coreC: 0 },
  3: { rStart: 8, cStart: 8, coreR: 9, coreC: 9 },
};

function getTargetPercent(playerCount: number): number {
  if (playerCount <= 2) return 60;
  if (playerCount === 3) return 50;
  return 45;
}

function tileCenter(row: number, col: number): { x: number; y: number } {
  return {
    x: TERR_MARGIN + (col + 0.5) * TERR_TILE_SIZE,
    y: TERR_MARGIN + (row + 0.5) * TERR_TILE_SIZE,
  };
}

function tileIndexAt(x: number, y: number): number | null {
  const col = Math.floor((x - TERR_MARGIN) / TERR_TILE_SIZE);
  const row = Math.floor((y - TERR_MARGIN) / TERR_TILE_SIZE);
  if (row < 0 || row >= TERR_ROWS || col < 0 || col >= TERR_COLS) return null;
  return row * TERR_COLS + col;
}

function recomputeCounts(tiles: TerritoryTile[], players: TerritoryPlayer[]): void {
  const counts: Record<number, number> = { 0: 0, 1: 0, 2: 0, 3: 0 };
  for (const t of tiles) {
    if (t.owner !== null) counts[t.owner] += 1;
  }
  const total = tiles.length || 1;
  for (const p of players) {
    p.tilesOwned = counts[p.id] ?? 0;
    p.percent = Math.round((p.tilesOwned / total) * 100);
  }
}

export const territoryRushEngine: GameEngine<TerritoryRushState> = {
  id: 'territory_rush',

  createInitialState(config: GameConfig): TerritoryRushState {
    const tiles: TerritoryTile[] = [];
    for (let row = 0; row < TERR_ROWS; row++) {
      for (let col = 0; col < TERR_COLS; col++) {
        tiles.push({
          index: row * TERR_COLS + col,
          row,
          col,
          owner: null,
          cooldown: 0,
          flashTimer: 0,
          isHomeCore: false,
        });
      }
    }

    const players: TerritoryPlayer[] = config.activePlayers.map((id) => {
      const home = HOME_CORNERS[id];
      for (let r = home.rStart; r < home.rStart + 2; r++) {
        for (let c = home.cStart; c < home.cStart + 2; c++) {
          const tile = tiles[r * TERR_COLS + c];
          if (tile) {
            tile.owner = id;
            tile.isHomeCore = r === home.coreR && c === home.coreC;
          }
        }
      }
      const center = tileCenter(home.rStart + 0.5, home.cStart + 0.5);
      return {
        id,
        x: center.x,
        y: center.y,
        vx: 0,
        vy: 0,
        radius: PLAYER_RADIUS,
        tilesOwned: 4,
        percent: 4,
      };
    });

    recomputeCounts(tiles, players);

    return {
      activePlayers: [...config.activePlayers],
      rows: TERR_ROWS,
      cols: TERR_COLS,
      tileSize: TERR_TILE_SIZE,
      margin: TERR_MARGIN,
      tiles,
      players,
      elapsed: 0,
      timeLimit: TIME_LIMIT,
      targetPercent: getTargetPercent(config.activePlayers.length),
      captureCountSeq: 0,
      finished: false,
    };
  },

  step(
    state: TerritoryRushState,
    dt: number,
    inputs: Record<PlayerId, GameInput>
  ): TerritoryRushState {
    if (state.finished) return state;

    const elapsed = state.elapsed + dt;
    const tiles = state.tiles.map((t) => ({
      ...t,
      cooldown: Math.max(0, t.cooldown - dt),
      flashTimer: Math.max(0, t.flashTimer - dt),
    }));
    const players = state.players.map((p) => ({ ...p }));
    let captureCountSeq = state.captureCountSeq;

    // 1. Move players with smooth 360° joystick + subtle home-turf speed bonus
    for (const p of players) {
      const inp = inputs[p.id] ?? EMPTY_INPUT();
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

      const curTileIdx = tileIndexAt(p.x, p.y);
      const onOwnTurf = curTileIdx !== null && tiles[curTileIdx]?.owner === p.id;
      const maxSpeed = BASE_SPEED * (onOwnTurf ? HOME_TURF_SPEED_BONUS : 1);

      const targetVx = dx * maxSpeed * mag;
      const targetVy = dy * maxSpeed * mag;
      const blend = clamp(15 * dt, 0, 1);
      p.vx += (targetVx - p.vx) * blend;
      p.vy += (targetVy - p.vy) * blend;

      p.x = clamp(
        p.x + p.vx * dt,
        TERR_MARGIN + p.radius,
        ARENA_SIZE - TERR_MARGIN - p.radius
      );
      p.y = clamp(
        p.y + p.vy * dt,
        TERR_MARGIN + p.radius,
        ARENA_SIZE - TERR_MARGIN - p.radius
      );
    }

    // 2. Strategic player-to-player bump blocking
    for (let i = 0; i < players.length; i++) {
      for (let j = i + 1; j < players.length; j++) {
        const a = players[i];
        const b = players[j];
        const d = dist(a.x, a.y, b.x, b.y);
        const minDist = a.radius + b.radius;
        if (d < minDist && d > 0.001) {
          const nx = (b.x - a.x) / d;
          const ny = (b.y - a.y) / d;
          const push = (minDist - d) * 0.5;
          a.x = clamp(a.x - nx * push, TERR_MARGIN + a.radius, ARENA_SIZE - TERR_MARGIN - a.radius);
          a.y = clamp(a.y - ny * push, TERR_MARGIN + a.radius, ARENA_SIZE - TERR_MARGIN - a.radius);
          b.x = clamp(b.x + nx * push, TERR_MARGIN + b.radius, ARENA_SIZE - TERR_MARGIN - b.radius);
          b.y = clamp(b.y + ny * push, TERR_MARGIN + b.radius, ARENA_SIZE - TERR_MARGIN - b.radius);
        }
      }
    }

    // 3. Collect simultaneous tile capture claims deterministically
    const claims = new Map<number, { player: TerritoryPlayer; distToCenter: number }[]>();
    for (const p of players) {
      const idx = tileIndexAt(p.x, p.y);
      if (idx === null) continue;
      const tile = tiles[idx];
      if (!tile || tile.owner === p.id) continue;
      // Protected home core anchor cannot be stolen; freshly captured tiles wait out cooldown
      if (tile.isHomeCore && tile.owner !== null) continue;
      if (tile.cooldown > 0) continue;

      const c = tileCenter(tile.row, tile.col);
      const list = claims.get(idx) ?? [];
      list.push({ player: p, distToCenter: dist(p.x, p.y, c.x, c.y) });
      claims.set(idx, list);
    }

    for (const [tileIdx, claimants] of claims.entries()) {
      claimants.sort((a, b) => {
        if (Math.abs(a.distToCenter - b.distToCenter) > 0.5) {
          return a.distToCenter - b.distToCenter;
        }
        return a.player.id - b.player.id;
      });
      const winner = claimants[0].player;
      const tile = tiles[tileIdx];
      if (tile && tile.owner !== winner.id) {
        tile.owner = winner.id;
        tile.cooldown = TILE_CAPTURE_COOLDOWN;
        tile.flashTimer = TILE_FLASH_DURATION;
        captureCountSeq += 1;
      }
    }

    recomputeCounts(tiles, players);

    const reachedTarget = players.some((p) => p.percent >= state.targetPercent);
    const finished = elapsed >= state.timeLimit || reachedTarget;

    return {
      ...state,
      tiles,
      players,
      elapsed,
      captureCountSeq,
      finished,
    };
  },

  computeBotInput(state: TerritoryRushState, playerId: PlayerId): GameInput {
    const me = state.players.find((p) => p.id === playerId);
    if (!me || state.finished) return EMPTY_INPUT();

    // Identify current leader to slightly prioritize contesting their turf
    const sorted = [...state.players].sort((a, b) => b.tilesOwned - a.tilesOwned);
    const leaderId = sorted[0]?.id;

    let bestTile: TerritoryTile | null = null;
    let bestScore = -Infinity;

    for (const t of state.tiles) {
      if (t.owner === me.id) continue;
      if (t.isHomeCore && t.owner !== null) continue;
      if (t.cooldown > 0.25) continue;

      const c = tileCenter(t.row, t.col);
      const d = dist(me.x, me.y, c.x, c.y);

      let value = t.owner === null ? 14 : 9;
      if (t.owner === leaderId && leaderId !== me.id) value += 3;

      // Prefer tiles adjacent to unclaimed space for efficient sweep paths
      const adj = [
        [t.row - 1, t.col],
        [t.row + 1, t.col],
        [t.row, t.col - 1],
        [t.row, t.col + 1],
      ];
      for (const [nr, nc] of adj) {
        if (nr >= 0 && nr < state.rows && nc >= 0 && nc < state.cols) {
          const nt = state.tiles[nr * state.cols + nc];
          if (nt && nt.owner === null) value += 1.2;
        }
      }

      const score = value - d * 0.085;
      if (score > bestScore) {
        bestScore = score;
        bestTile = t;
      }
    }

    if (!bestTile) return EMPTY_INPUT();
    const target = tileCenter(bestTile.row, bestTile.col);
    const dx = target.x - me.x;
    const dy = target.y - me.y;
    const d = Math.hypot(dx, dy);
    if (d < 3) return EMPTY_INPUT();

    return {
      ...EMPTY_INPUT(),
      stickActive: true,
      steerX: dx / d,
      steerY: dy / d,
    };
  },

  getHud(state: TerritoryRushState) {
    const sorted = [...state.players].sort((a, b) => b.tilesOwned - a.tilesOwned);
    const topOwned = sorted[0]?.tilesOwned ?? 0;
    return {
      timerText: `${formatTime(state.timeLimit - state.elapsed)} · ${state.targetPercent}%`,
      bannerText:
        !state.finished && state.timeLimit - state.elapsed <= 10 ? 'FINAL 10s!' : undefined,
      entries: state.players.map((p) => ({
        playerId: p.id,
        value: `${p.percent}%`,
        badge: `${p.tilesOwned}`,
        alive: true,
        highlight: p.tilesOwned === topOwned && topOwned > 0,
      })),
    };
  },

  getResult(state: TerritoryRushState): RoundResult | null {
    if (!state.finished) return null;
    const sorted = [...state.players].sort((a, b) => b.tilesOwned - a.tilesOwned);
    const topOwned = sorted[0]?.tilesOwned ?? 0;
    const winners = sorted.filter((p) => p.tilesOwned === topOwned).map((p) => p.id);

    const stats: Record<number, string> = {};
    for (const p of state.players) {
      stats[p.id] = `${p.tilesOwned} tiles (${p.percent}%)`;
    }

    return {
      winnerIds: winners,
      rankings: sorted.map((p) => p.id),
      summary:
        winners.length > 1
          ? 'Territory tie!'
          : sorted[0].percent >= state.targetPercent
          ? `Dominated ${sorted[0].percent}%!`
          : 'Most territory captured!',
      statLabel: 'Territory',
      stats,
    };
  },
};
