import { EMPTY_INPUT, GameConfig, GameEngine, GameInput, PlayerId, RoundResult } from '../types';
import { mulberry32 } from './utils';

export interface InvisiblePlayer {
  id: PlayerId;
  /** Index inside secretPath (0 = start tile, pathLength-1 = finish tile) */
  currentStep: number;
  currentTile: number;
  /** Private list of safe tiles discovered by THIS player only */
  discoveredTiles: number[];
  /** Private last wrong tile tapped by THIS player (briefly flashes red) */
  lastWrongTile: number | null;
  wrongTimer: number;
  /** Private memory of wrong tiles attempted from each step (used by AI without cheating) */
  knownWrongByStep: Record<number, number[]>;
  mistakes: number;
  finished: boolean;
}

export interface InvisiblePathState {
  activePlayers: PlayerId[];
  gridSize: number;
  startTile: number;
  finishTile: number;
  pathLength: number;
  /** Hidden valid path of tile indices (stripped before sending to online guests!) */
  secretPath: number[];
  players: InvisiblePlayer[];
  /** Used in local single-screen pass-and-play mode to separate players' private progress */
  currentTurnIdx: number;
  turnPassTimer: number;
  turnSeq: number;
  localPassMode: boolean;
  /** Online privacy mode: true when snapshot was sanitized for a specific viewer */
  sanitizedForPlayerId?: PlayerId | null;
  winnerId: PlayerId | null;
  elapsed: number;
  finished: boolean;
}

export const INVIS_GRID = 6;
const START_ROW = 5;
const START_COL = 2;
const FINISH_ROW = 0;
const FINISH_COL = 3;

function toIdx(row: number, col: number): number {
  return row * INVIS_GRID + col;
}

function toRC(idx: number): { row: number; col: number } {
  return { row: Math.floor(idx / INVIS_GRID), col: idx % INVIS_GRID };
}

export function areAdjacent(a: number, b: number): boolean {
  const ra = toRC(a);
  const rb = toRC(b);
  return Math.abs(ra.row - rb.row) + Math.abs(ra.col - rb.col) === 1;
}

export function getAdjacentTiles(idx: number): number[] {
  const { row, col } = toRC(idx);
  const res: number[] = [];
  if (row > 0) res.push(toIdx(row - 1, col));
  if (row < INVIS_GRID - 1) res.push(toIdx(row + 1, col));
  if (col > 0) res.push(toIdx(row, col - 1));
  if (col < INVIS_GRID - 1) res.push(toIdx(row, col + 1));
  return res;
}

function generateHiddenPath(seed: number): number[] {
  const rand = mulberry32(seed >>> 0);
  const start = toIdx(START_ROW, START_COL);
  const finish = toIdx(FINISH_ROW, FINISH_COL);

  // Build a guaranteed winding non-self-intersecting path from bottom to top
  for (let attempt = 0; attempt < 30; attempt++) {
    const path: number[] = [start];
    const visited = new Set<number>([start]);
    let cur = start;

    while (cur !== finish) {
      const { row, col } = toRC(cur);
      const candidates = getAdjacentTiles(cur).filter((n) => !visited.has(n));
      if (candidates.length === 0) break;

      // Bias gently upward toward FINISH while allowing fun horizontal zigzags
      const scored = candidates.map((n) => {
        const nr = Math.floor(n / INVIS_GRID);
        const nc = n % INVIS_GRID;
        let w = 1.0;
        if (nr < row) w += 1.35; // progress upward
        if (nr === row) w += 1.1; // fun lateral twist
        if (Math.abs(nc - FINISH_COL) < Math.abs(col - FINISH_COL)) w += 0.45;
        return { tile: n, score: w * (0.4 + rand() * 1.1) };
      });
      scored.sort((a, b) => b.score - a.score);
      const pick = scored[0].tile;
      path.push(pick);
      visited.add(pick);
      cur = pick;
      if (path.length > 18) break;
    }

    if (cur === finish && path.length >= 7 && path.length <= 15) {
      return path;
    }
  }

  // Guaranteed deterministic fallback winding path (length 10)
  return [
    toIdx(5, 2),
    toIdx(4, 2),
    toIdx(4, 1),
    toIdx(3, 1),
    toIdx(2, 1),
    toIdx(2, 2),
    toIdx(2, 3),
    toIdx(1, 3),
    toIdx(0, 3),
  ];
}

/**
 * Strips hidden path and OTHER players' private discoveredTiles / wrong tiles
 * so online guests cannot inspect secret info or another player's progress.
 */
export function sanitizeInvisiblePathForViewer(
  state: InvisiblePathState,
  viewerPlayerId: PlayerId
): InvisiblePathState {
  return {
    ...state,
    secretPath: [], // NEVER leak hidden path to clients!
    sanitizedForPlayerId: viewerPlayerId,
    players: state.players.map((p) =>
      p.id === viewerPlayerId
        ? {
            ...p,
            discoveredTiles: [...p.discoveredTiles],
            knownWrongByStep: { ...p.knownWrongByStep },
          }
        : {
            ...p,
            currentTile: p.finished ? state.finishTile : state.startTile,
            discoveredTiles: [], // strictly private!
            lastWrongTile: null, // strictly private!
            wrongTimer: 0,
            knownWrongByStep: {}, // strictly private!
          }
    ),
  };
}

export const invisiblePathEngine: GameEngine<InvisiblePathState> = {
  id: 'invisible_path',

  createInitialState(config: GameConfig): InvisiblePathState {
    const seed = (config.seed ?? Date.now()) >>> 0;
    const secretPath = generateHiddenPath(seed);
    const startTile = secretPath[0];
    const finishTile = secretPath[secretPath.length - 1];

    const players: InvisiblePlayer[] = config.activePlayers.map((id) => ({
      id,
      currentStep: 0,
      currentTile: startTile,
      discoveredTiles: [startTile],
      lastWrongTile: null,
      wrongTimer: 0,
      knownWrongByStep: {},
      mistakes: 0,
      finished: false,
    }));

    return {
      activePlayers: [...config.activePlayers],
      gridSize: INVIS_GRID,
      startTile,
      finishTile,
      pathLength: secretPath.length,
      secretPath,
      players,
      currentTurnIdx: 0,
      turnPassTimer: 0,
      turnSeq: 1,
      localPassMode: false,
      winnerId: null,
      elapsed: 0,
      finished: false,
    };
  },

  step(
    state: InvisiblePathState,
    dt: number,
    inputs: Record<PlayerId, GameInput>
  ): InvisiblePathState {
    if (state.finished) return state;

    const elapsed = state.elapsed + dt;
    const players = state.players.map((p) => ({
      ...p,
      discoveredTiles: [...p.discoveredTiles],
      knownWrongByStep: Object.fromEntries(
        Object.entries(p.knownWrongByStep).map(([k, v]) => [Number(k), [...v]])
      ),
      wrongTimer: Math.max(0, p.wrongTimer - dt),
    }));
    for (const p of players) {
      if (p.wrongTimer <= 0) p.lastWrongTile = null;
    }

    let turnPassTimer = Math.max(0, state.turnPassTimer - dt);
    let currentTurnIdx = state.currentTurnIdx;
    let turnSeq = state.turnSeq;
    let winnerId = state.winnerId;

    // Each player can step independently onto an orthogonal neighbor of their current tile
    for (const p of players) {
      if (p.finished) continue;
      if (state.localPassMode && turnPassTimer > 0) continue;
      if (state.localPassMode && state.activePlayers[currentTurnIdx] !== p.id) continue;

      const inp = inputs[p.id] ?? EMPTY_INPUT();
      const tapped = inp.gridTap;
      if (tapped === null || tapped < 0 || tapped >= INVIS_GRID * INVIS_GRID) continue;

      // Only accept orthogonal adjacent moves from the player's current position
      if (!areAdjacent(p.currentTile, tapped)) continue;

      const expectedNext = state.secretPath[p.currentStep + 1];
      if (tapped === expectedNext) {
        p.currentStep += 1;
        p.currentTile = tapped;
        if (!p.discoveredTiles.includes(tapped)) {
          p.discoveredTiles.push(tapped);
        }
        p.lastWrongTile = null;
        p.wrongTimer = 0;

        if (p.currentStep >= state.secretPath.length - 1) {
          p.finished = true;
          if (winnerId === null) {
            winnerId = p.id;
          }
          break;
        }
      } else {
        // Wrong tile! Record in THIS player's private wrong memory & reset ONLY this player to start
        p.mistakes += 1;
        const stepKey = p.currentStep;
        const list = p.knownWrongByStep[stepKey] ?? [];
        if (!list.includes(tapped)) list.push(tapped);
        p.knownWrongByStep[stepKey] = list;

        p.currentStep = 0;
        p.currentTile = state.startTile;
        p.lastWrongTile = tapped;
        p.wrongTimer = 0.75;

        if (state.localPassMode) {
          currentTurnIdx = (currentTurnIdx + 1) % state.activePlayers.length;
          turnPassTimer = 0.9;
          turnSeq += 1;
        }
      }
    }

    return {
      ...state,
      players,
      currentTurnIdx,
      turnPassTimer,
      turnSeq,
      winnerId,
      elapsed,
      finished: winnerId !== null,
    };
  },

  /**
   * Fair AI bot: NEVER reads state.secretPath!
   * Strictly uses its own discoveredTiles + knownWrongByStep to explore & memorize.
   */
  computeBotInput(state: InvisiblePathState, playerId: PlayerId): GameInput {
    const me = state.players.find((p) => p.id === playerId);
    if (!me || me.finished || state.finished) return EMPTY_INPUT();
    if (state.localPassMode && (state.turnPassTimer > 0 || state.activePlayers[state.currentTurnIdx] !== playerId)) {
      return EMPTY_INPUT();
    }

    // Pace bot moves smoothly so humans have a fair race
    const frame = Math.floor(state.elapsed * 60);
    if (frame % 26 !== (playerId * 7) % 26) return EMPTY_INPUT();

    const adj = getAdjacentTiles(me.currentTile);
    const knownWrong = me.knownWrongByStep[me.currentStep] ?? [];

    // 1. If we already discovered the next tile beyond our current position, replay it accurately!
    const nextKnown = adj.find(
      (t) => me.discoveredTiles.includes(t) && t !== state.startTile && !knownWrong.includes(t) &&
        // Avoid stepping straight back to an earlier discovered tile
        me.discoveredTiles.indexOf(t) === me.currentStep + 1
    );
    if (nextKnown !== undefined) {
      return { ...EMPTY_INPUT(), gridTap: nextKnown };
    }

    // 2. Otherwise explore an unknown orthogonal neighbor not yet marked wrong at this step
    const candidates = adj.filter(
      (t) => !me.discoveredTiles.includes(t) && !knownWrong.includes(t)
    );
    const pool = candidates.length > 0 ? candidates : adj.filter((t) => !knownWrong.includes(t));
    if (pool.length === 0) return EMPTY_INPUT();

    // Gently bias toward top row (finish row 0)
    pool.sort((a, b) => {
      const ra = toRC(a).row;
      const rb = toRC(b).row;
      return ra - rb;
    });
    const rng = mulberry32((frame * 97 + playerId * 31 + me.mistakes * 17) >>> 0);
    const pick = rng() < 0.72 ? pool[0] : pool[Math.floor(rng() * pool.length)];
    return { ...EMPTY_INPUT(), gridTap: pick };
  },

  getHud(state: InvisiblePathState) {
    const maxStep = Math.max(0, ...state.players.map((p) => p.currentStep));
    return {
      timerText: `PATH ${state.pathLength - 1}`,
      bannerText: state.localPassMode && state.turnPassTimer > 0 && !state.finished ? 'NEXT PLAYER!' : undefined,
      entries: state.players.map((p) => ({
        playerId: p.id,
        value: p.finished ? 'WIN!' : `${p.currentStep}/${state.pathLength - 1}`,
        alive: true,
        highlight: p.finished || (p.currentStep === maxStep && maxStep > 0),
      })),
    };
  },

  getResult(state: InvisiblePathState): RoundResult | null {
    if (!state.finished || state.winnerId === null) return null;
    const sorted = [...state.players].sort((a, b) => {
      if (a.finished !== b.finished) return a.finished ? -1 : 1;
      if (b.currentStep !== a.currentStep) return b.currentStep - a.currentStep;
      return a.mistakes - b.mistakes;
    });
    const stats: Record<number, string> = {};
    for (const p of state.players) {
      stats[p.id] = p.finished
        ? `Finished! (${p.mistakes} miss)`
        : `${p.currentStep}/${state.pathLength - 1} (${p.mistakes} miss)`;
    }
    return {
      winnerIds: [state.winnerId],
      rankings: sorted.map((p) => p.id),
      summary: 'Found the hidden path!',
      statLabel: 'Progress',
      stats,
    };
  },
};
