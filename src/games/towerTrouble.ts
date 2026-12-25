import { EMPTY_INPUT, GameConfig, GameEngine, GameInput, PlayerId, RoundResult } from '../types';
import { clamp, mulberry32 } from './utils';

export interface TowerBlock {
  id: number;
  placedBy: PlayerId;
  /** Offset from tower base center (in world units, base width = 136) */
  xOffset: number;
  width: number;
  height: number;
  level: number;
}

export interface TowerPlayer {
  id: PlayerId;
  wins: number;
  blocksPlaced: number;
  collapsesCaused: number;
}

export interface TowerTroubleState {
  activePlayers: PlayerId[];
  players: TowerPlayer[];
  roundNumber: number;
  winTarget: number;
  baseWidth: number;
  blockHeight: number;
  blocks: TowerBlock[];
  nextBlockId: number;
  /** Center of mass offset relative to tower base (world units) */
  comOffset: number;
  /** Current physics tilt angle (radians, collapses when |tilt| >= collapseAngle) */
  towerTilt: number;
  towerTiltVel: number;
  collapseAngle: number;
  /** Index inside activePlayers of current active placer */
  currentTurnIdx: number;
  phase: 'aim' | 'dropping' | 'turn_break' | 'collapse' | 'round_done';
  phaseTimer: number;
  droppingBlock: { xOffset: number; width: number; yProgress: number; placedBy: PlayerId } | null;
  roundLoserId: PlayerId | null;
  lastEvent: string | null;
  turnSeq: number;
  elapsed: number;
  finished: boolean;
  rngState: number;
}

export const TOWER_WIN_TARGET = 3;
export const TOWER_BASE_WIDTH = 136;
export const TOWER_BLOCK_HEIGHT = 24;
export const TOWER_DROP_MIN_X = -125;
export const TOWER_DROP_MAX_X = 125;
export const TOWER_TURN_BREAK_DURATION = 1.0;
const TOWER_BASE_COLLAPSE_ANGLE = 0.44;

/** Encodes quantized drop X offset (-125..+125) into a single gridTap integer (0..100). */
export function encodeTowerDropX(xOffset: number): number {
  const norm = clamp((xOffset - TOWER_DROP_MIN_X) / (TOWER_DROP_MAX_X - TOWER_DROP_MIN_X), 0, 1);
  return Math.round(norm * 100);
}

export function decodeTowerDropX(code: number): number | null {
  if (!Number.isInteger(code) || code < 0 || code > 100) return null;
  return TOWER_DROP_MIN_X + (code / 100) * (TOWER_DROP_MAX_X - TOWER_DROP_MIN_X);
}

function getNextBlockWidth(level: number, rng: () => number): number {
  // Blocks subtly tighten as tower rises, adding natural height tension
  const base = Math.max(46, 86 - level * 2.5);
  return Math.round(base + (rng() - 0.5) * 14);
}

function computeCenterOfMass(blocks: TowerBlock[]): number {
  if (blocks.length === 0) return 0;
  let totalWeight = 0;
  let weightedSum = 0;
  for (const b of blocks) {
    // Upper blocks exert extra leverage torque
    const w = b.width * (1 + b.level * 0.14);
    totalWeight += w;
    weightedSum += w * b.xOffset;
  }
  return totalWeight > 0 ? weightedSum / totalWeight : 0;
}

function isBlockSupported(blocks: TowerBlock[], newX: number, newW: number): boolean {
  if (blocks.length === 0) {
    return Math.abs(newX) < TOWER_BASE_WIDTH * 0.5 + newW * 0.42;
  }
  const top = blocks[blocks.length - 1];
  const overlap =
    Math.min(newX + newW / 2, top.xOffset + top.width / 2) -
    Math.max(newX - newW / 2, top.xOffset - top.width / 2);
  return overlap >= 10;
}

export const towerTroubleEngine: GameEngine<TowerTroubleState> = {
  id: 'tower_trouble',

  createInitialState(config: GameConfig): TowerTroubleState {
    const activePlayers = [...config.activePlayers];
    const seed = (config.seed ?? Date.now()) >>> 0;
    const players: TowerPlayer[] = activePlayers.map((id) => ({
      id,
      wins: 0,
      blocksPlaced: 0,
      collapsesCaused: 0,
    }));

    return {
      activePlayers,
      players,
      roundNumber: 1,
      winTarget: TOWER_WIN_TARGET,
      baseWidth: TOWER_BASE_WIDTH,
      blockHeight: TOWER_BLOCK_HEIGHT,
      blocks: [],
      nextBlockId: 1,
      comOffset: 0,
      towerTilt: 0,
      towerTiltVel: 0,
      collapseAngle: TOWER_BASE_COLLAPSE_ANGLE,
      currentTurnIdx: 0,
      phase: 'aim',
      phaseTimer: 0,
      droppingBlock: null,
      roundLoserId: null,
      lastEvent: null,
      turnSeq: 0,
      elapsed: 0,
      finished: false,
      rngState: seed,
    };
  },

  step(state: TowerTroubleState, dt: number, inputs: Record<PlayerId, GameInput>): TowerTroubleState {
    if (state.finished) return state;
    const elapsed = state.elapsed + dt;

    // Gentle physics spring + gravity torque balancing based on uneven mass distribution
    let towerTilt = state.towerTilt;
    let towerTiltVel = state.towerTiltVel;
    const heightFactor = 1 + state.blocks.length * 0.11;
    const torque = (state.comOffset / 82) * heightFactor * 0.85;
    const restoring = state.phase === 'collapse' ? 0 : -towerTilt * Math.max(1.2, 3.4 - state.blocks.length * 0.12);
    towerTiltVel += (torque + restoring) * dt;
    towerTiltVel *= Math.pow(state.phase === 'collapse' ? 0.85 : 0.14, dt);
    towerTilt += towerTiltVel * dt;

    if (state.phase === 'turn_break') {
      const phaseTimer = Math.max(0, state.phaseTimer - dt);
      if (phaseTimer > 0) {
        return { ...state, elapsed, towerTilt, towerTiltVel, phaseTimer };
      }
      return {
        ...state,
        elapsed,
        towerTilt,
        towerTiltVel,
        phase: 'aim',
        phaseTimer: 0,
        lastEvent: null,
        turnSeq: state.turnSeq + 1,
      };
    }

    if (state.phase === 'round_done' || state.phase === 'collapse') {
      const phaseTimer = state.phaseTimer - dt;
      if (state.phase === 'collapse') {
        towerTilt += Math.sign(towerTilt || state.comOffset || 1) * 1.45 * dt;
      }
      if (phaseTimer > 0) {
        return { ...state, elapsed, towerTilt, towerTiltVel, phaseTimer };
      }

      if (state.phase === 'collapse') {
        const winnerExists = state.players.some((p) => p.wins >= state.winTarget);
        if (winnerExists) {
          return { ...state, elapsed, towerTilt, towerTiltVel, phaseTimer: 0, finished: true, turnSeq: state.turnSeq + 1 };
        }
        return {
          ...state,
          elapsed,
          towerTilt,
          towerTiltVel,
          phase: 'round_done',
          phaseTimer: 0.75,
          turnSeq: state.turnSeq + 1,
        };
      }

      // Reset fresh round keeping match wins intact
      const nextRound = state.roundNumber + 1;
      const nextStarter = (nextRound - 1) % state.activePlayers.length;
      return {
        ...state,
        elapsed,
        roundNumber: nextRound,
        blocks: [],
        comOffset: 0,
        towerTilt: 0,
        towerTiltVel: 0,
        collapseAngle: TOWER_BASE_COLLAPSE_ANGLE,
        currentTurnIdx: nextStarter,
        phase: 'aim',
        phaseTimer: 0,
        droppingBlock: null,
        roundLoserId: null,
        lastEvent: `ROUND ${nextRound}`,
        turnSeq: state.turnSeq + 1,
      };
    }

    if (state.phase === 'dropping' && state.droppingBlock) {
      const nextProg = Math.min(1, state.droppingBlock.yProgress + dt * 3.8);
      if (nextProg < 1) {
        return {
          ...state,
          elapsed,
          towerTilt,
          towerTiltVel,
          droppingBlock: { ...state.droppingBlock, yProgress: nextProg },
        };
      }

      // Block landed — evaluate support & balance physics!
      const drop = state.droppingBlock;
      const supported = isBlockSupported(state.blocks, drop.xOffset, drop.width);
      const newBlock: TowerBlock = {
        id: state.nextBlockId,
        placedBy: drop.placedBy,
        xOffset: drop.xOffset,
        width: drop.width,
        height: state.blockHeight,
        level: state.blocks.length,
      };
      const blocks = [...state.blocks, newBlock];
      const comOffset = computeCenterOfMass(blocks);
      const dynamicLimit = Math.max(0.24, TOWER_BASE_COLLAPSE_ANGLE - blocks.length * 0.015);
      // Placing off-center kicks the tower angular velocity immediately
      towerTiltVel += (drop.xOffset - (state.blocks[state.blocks.length - 1]?.xOffset ?? 0)) * 0.0085;
      const unstableCom = Math.abs(comOffset) > 36 + Math.max(0, 22 - blocks.length * 1.4);
      const collapsed = !supported || Math.abs(towerTilt) >= dynamicLimit || unstableCom;

      if (collapsed) {
        const loserId = drop.placedBy;
        const players = state.players.map((p) =>
          p.id === loserId
            ? { ...p, collapsesCaused: p.collapsesCaused + 1 }
            : { ...p, wins: p.wins + 1 }
        );
        return {
          ...state,
          elapsed,
          players,
          blocks,
          nextBlockId: state.nextBlockId + 1,
          comOffset,
          collapseAngle: dynamicLimit,
          towerTilt: Math.abs(towerTilt) < 0.08 ? Math.sign(drop.xOffset || 1) * 0.14 : towerTilt,
          towerTiltVel: towerTiltVel + Math.sign(drop.xOffset || comOffset || 1) * 0.9,
          droppingBlock: null,
          phase: 'collapse',
          phaseTimer: 1.25,
          roundLoserId: loserId,
          lastEvent: `CRASH! P${loserId + 1} TOPPLED IT`,
          turnSeq: state.turnSeq + 1,
        };
      }

      const players = state.players.map((p) =>
        p.id === drop.placedBy ? { ...p, blocksPlaced: p.blocksPlaced + 1 } : p
      );
      const nextTurnIdx = (state.currentTurnIdx + 1) % state.activePlayers.length;
      const nextId = state.activePlayers[nextTurnIdx];
      return {
        ...state,
        elapsed,
        players,
        blocks,
        nextBlockId: state.nextBlockId + 1,
        comOffset,
        collapseAngle: dynamicLimit,
        towerTilt,
        towerTiltVel,
        droppingBlock: null,
        phase: 'turn_break',
        phaseTimer: TOWER_TURN_BREAK_DURATION,
        currentTurnIdx: nextTurnIdx,
        lastEvent: `SAFE! P${nextId + 1} NEXT`,
        turnSeq: state.turnSeq + 1,
      };
    }

    // phase === 'aim' — only the active player may place a block
    const activeId = state.activePlayers[state.currentTurnIdx];
    const inp = inputs[activeId] ?? EMPTY_INPUT();
    const dropX = inp.gridTap !== null ? decodeTowerDropX(inp.gridTap) : null;
    if (dropX === null) {
      return { ...state, elapsed, towerTilt, towerTiltVel };
    }

    const rngState = (Math.imul(state.rngState, 1664525) + 1013904223) >>> 0;
    const rng = mulberry32(rngState);
    const width = getNextBlockWidth(state.blocks.length, rng);

    return {
      ...state,
      elapsed,
      towerTilt,
      towerTiltVel,
      rngState,
      phase: 'dropping',
      droppingBlock: { xOffset: dropX, width, yProgress: 0, placedBy: activeId },
      lastEvent: null,
      turnSeq: state.turnSeq + 1,
    };
  },

  computeBotInput(state: TowerTroubleState, playerId: PlayerId): GameInput {
    if (state.finished || state.phase !== 'aim') return EMPTY_INPUT();
    if (state.activePlayers[state.currentTurnIdx] !== playerId) return EMPTY_INPUT();

    const rng = mulberry32(
      (state.rngState ^ (state.roundNumber * 997) ^ (state.blocks.length * 131) ^ (playerId * 257) ^ Math.floor(state.elapsed * 20)) >>> 0
    );
    if (rng() > 0.25) return EMPTY_INPUT();

    // Balance counter to center of mass with slight risky variance
    const topX = state.blocks.length > 0 ? state.blocks[state.blocks.length - 1].xOffset : 0;
    const ideal = clamp(topX * 0.65 - state.comOffset * 0.45, -70, 70);
    const risk = (rng() - 0.5) * (36 + state.blocks.length * 5);
    return { ...EMPTY_INPUT(), gridTap: encodeTowerDropX(ideal + risk) };
  },

  getHud(state: TowerTroubleState) {
    const curId = state.activePlayers[state.currentTurnIdx];
    return {
      timerText: `R${state.roundNumber} · H${state.blocks.length}`,
      bannerText:
        state.phase === 'turn_break'
          ? `P${curId + 1} NEXT`
          : state.lastEvent ??
            (!state.finished && state.phase === 'aim' ? `P${curId + 1} DROP BLOCK` : undefined),
      entries: state.players.map((p) => ({
        playerId: p.id,
        value: `${p.wins}/${state.winTarget}`,
        alive: p.id !== state.roundLoserId,
        highlight: p.id === curId && !state.finished,
      })),
    };
  },

  getResult(state: TowerTroubleState): RoundResult | null {
    if (!state.finished) return null;
    const sorted = [...state.players].sort(
      (a, b) => b.wins - a.wins || a.collapsesCaused - b.collapsesCaused || b.blocksPlaced - a.blocksPlaced || a.id - b.id
    );
    const top = sorted[0].wins;
    const winnerIds = sorted.filter((p) => p.wins === top).map((p) => p.id);
    const stats: Record<number, string> = {};
    for (const p of state.players) {
      stats[p.id] = `${p.wins}/${state.winTarget} wins · ${p.blocksPlaced} blk`;
    }
    return {
      winnerIds,
      rankings: sorted.map((p) => p.id),
      summary: winnerIds.length > 1 ? 'Tower tie!' : `First to ${state.winTarget} wins!`,
      statLabel: 'Round Wins',
      stats,
    };
  },
};
