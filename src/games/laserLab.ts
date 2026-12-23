import { EMPTY_INPUT, GameConfig, GameEngine, GameInput, PlayerId, RoundResult } from '../types';
import { clamp, formatTime, mulberry32 } from './utils';

export type LaserDir = 'N' | 'S' | 'E' | 'W';
export type MirrorKind = 'slash' | 'backslash'; // '/' | '\'

export interface LaserEmitter {
  playerId: PlayerId;
  row: number;
  col: number;
  dir: LaserDir;
}

export interface LaserTarget {
  playerId: PlayerId;
  row: number;
  col: number;
}

export interface LaserMirror {
  id: number;
  row: number;
  col: number;
  kind: MirrorKind;
  cooldown: number;
  lastRotatedBy: PlayerId | null;
}

export interface BeamSegment {
  r1: number;
  c1: number;
  r2: number;
  c2: number;
}

export interface LaserBeamTrace {
  playerId: PlayerId;
  points: { row: number; col: number }[];
  hitOwnTarget: boolean;
  hitCell: { row: number; col: number } | null;
}

export interface LaserPlayer {
  id: PlayerId;
  score: number;
  lockTimer: number;
  hittingTarget: boolean;
}

export interface LaserLabState {
  activePlayers: PlayerId[];
  gridSize: number;
  emitters: LaserEmitter[];
  targets: LaserTarget[];
  mirrors: LaserMirror[];
  beams: LaserBeamTrace[];
  players: LaserPlayer[];
  elapsed: number;
  timeLimit: number;
  targetScore: number;
  rotateSeq: number;
  finished: boolean;
}

export const LASER_GRID = 7;
const MATCH_TIME_LIMIT = 60;
const WIN_TARGET_SCORE = 10;
const LOCK_PULSE_SEC = 0.65;
const MIRROR_COOLDOWN = 0.24;

// Canonical emitters & targets on 8 distinct perimeter cells
const ALL_EMITTERS: LaserEmitter[] = [
  { playerId: 0, row: 6, col: 1, dir: 'N' },
  { playerId: 1, row: 0, col: 5, dir: 'S' },
  { playerId: 2, row: 1, col: 0, dir: 'E' },
  { playerId: 3, row: 5, col: 6, dir: 'W' },
];

const ALL_TARGETS: LaserTarget[] = [
  { playerId: 0, row: 0, col: 3 },
  { playerId: 1, row: 6, col: 3 },
  { playerId: 2, row: 3, col: 6 },
  { playerId: 3, row: 3, col: 0 },
];

// Shared rotatable mirror lattice covering every emitter/target intersection cleanly
const MIRROR_COORDS: { row: number; col: number }[] = [
  { row: 1, col: 1 },
  { row: 1, col: 3 },
  { row: 1, col: 5 },
  { row: 2, col: 2 },
  { row: 2, col: 4 },
  { row: 3, col: 1 },
  { row: 3, col: 3 },
  { row: 3, col: 5 },
  { row: 4, col: 2 },
  { row: 4, col: 4 },
  { row: 5, col: 1 },
  { row: 5, col: 3 },
  { row: 5, col: 5 },
];

const DIR_DELTA: Record<LaserDir, { dr: number; dc: number }> = {
  N: { dr: -1, dc: 0 },
  S: { dr: 1, dc: 0 },
  E: { dr: 0, dc: 1 },
  W: { dr: 0, dc: -1 },
};

export function reflectDirection(dir: LaserDir, kind: MirrorKind): LaserDir {
  if (kind === 'slash') {
    // '/'
    if (dir === 'N') return 'E';
    if (dir === 'E') return 'N';
    if (dir === 'S') return 'W';
    return 'S';
  }
  // '\'
  if (dir === 'N') return 'W';
  if (dir === 'W') return 'N';
  if (dir === 'S') return 'E';
  return 'S';
}

export function traceBeam(
  emitter: LaserEmitter,
  mirrors: LaserMirror[],
  targets: LaserTarget[],
  emitters: LaserEmitter[],
  gridSize = LASER_GRID
): LaserBeamTrace {
  const mirrorMap = new Map<string, LaserMirror>();
  for (const m of mirrors) mirrorMap.set(`${m.row},${m.col}`, m);

  const targetMap = new Map<string, LaserTarget>();
  for (const t of targets) targetMap.set(`${t.row},${t.col}`, t);

  const emitterSet = new Set<string>();
  for (const e of emitters) emitterSet.add(`${e.row},${e.col}`);

  const points: { row: number; col: number }[] = [{ row: emitter.row, col: emitter.col }];
  const visited = new Set<string>();

  let r = emitter.row;
  let c = emitter.col;
  let dir: LaserDir = emitter.dir;
  let hitOwnTarget = false;
  let hitCell: { row: number; col: number } | null = null;

  for (let step = 0; step < 36; step++) {
    const stateKey = `${r},${c},${dir}`;
    if (visited.has(stateKey)) break;
    visited.add(stateKey);

    const delta = DIR_DELTA[dir];
    const nr = r + delta.dr;
    const nc = c + delta.dc;

    if (nr < 0 || nr >= gridSize || nc < 0 || nc >= gridSize) {
      // Extend beam cleanly to edge cell
      points.push({ row: clamp(nr, -0.45, gridSize - 0.55), col: clamp(nc, -0.45, gridSize - 0.55) });
      break;
    }

    r = nr;
    c = nc;
    points.push({ row: r, col: c });

    const tHit = targetMap.get(`${r},${c}`);
    if (tHit) {
      hitCell = { row: r, col: c };
      if (tHit.playerId === emitter.playerId) {
        hitOwnTarget = true;
      }
      break;
    }

    if (emitterSet.has(`${r},${c}`)) {
      hitCell = { row: r, col: c };
      break;
    }

    const m = mirrorMap.get(`${r},${c}`);
    if (m) {
      dir = reflectDirection(dir, m.kind);
    }
  }

  return {
    playerId: emitter.playerId,
    points,
    hitOwnTarget,
    hitCell,
  };
}

function traceAllBeams(
  emitters: LaserEmitter[],
  mirrors: LaserMirror[],
  targets: LaserTarget[]
): LaserBeamTrace[] {
  return emitters.map((e) => traceBeam(e, mirrors, targets, emitters, LASER_GRID));
}

export const laserLabEngine: GameEngine<LaserLabState> = {
  id: 'laser_lab',

  createInitialState(config: GameConfig): LaserLabState {
    const rand = mulberry32((config.seed ?? Date.now()) >>> 0);
    const emitters = config.activePlayers.map(
      (id) => ALL_EMITTERS.find((e) => e.playerId === id)!
    );
    const targets = config.activePlayers.map(
      (id) => ALL_TARGETS.find((t) => t.playerId === id)!
    );

    const mirrors: LaserMirror[] = MIRROR_COORDS.map((pos, idx) => ({
      id: idx,
      row: pos.row,
      col: pos.col,
      kind: rand() < 0.5 ? 'slash' : 'backslash',
      cooldown: 0,
      lastRotatedBy: null,
    }));

    // Ensure players don't start with an already-completed free target on frame 0
    for (let guard = 0; guard < 4; guard++) {
      const testBeams = traceAllBeams(emitters, mirrors, targets);
      const anyFree = testBeams.find((b) => b.hitOwnTarget);
      if (!anyFree) break;
      const flipTarget = mirrors.find((m) =>
        anyFree.points.some((pt) => pt.row === m.row && pt.col === m.col)
      );
      if (!flipTarget) break;
      flipTarget.kind = flipTarget.kind === 'slash' ? 'backslash' : 'slash';
    }

    const beams = traceAllBeams(emitters, mirrors, targets);
    const players: LaserPlayer[] = config.activePlayers.map((id) => ({
      id,
      score: 0,
      lockTimer: 0,
      hittingTarget: beams.some((b) => b.playerId === id && b.hitOwnTarget),
    }));

    return {
      activePlayers: [...config.activePlayers],
      gridSize: LASER_GRID,
      emitters,
      targets,
      mirrors,
      beams,
      players,
      elapsed: 0,
      timeLimit: MATCH_TIME_LIMIT,
      targetScore: WIN_TARGET_SCORE,
      rotateSeq: 0,
      finished: false,
    };
  },

  step(
    state: LaserLabState,
    dt: number,
    inputs: Record<PlayerId, GameInput>
  ): LaserLabState {
    if (state.finished) return state;

    const elapsed = state.elapsed + dt;
    const mirrors = state.mirrors.map((m) => ({
      ...m,
      cooldown: Math.max(0, m.cooldown - dt),
    }));
    const players = state.players.map((p) => ({ ...p }));
    let rotateSeq = state.rotateSeq;

    // 1. Collect mirror rotation requests deterministically so simultaneous taps never double-flip
    const requests = new Map<number, PlayerId[]>();
    for (const p of players) {
      const inp = inputs[p.id] ?? EMPTY_INPUT();
      const tapIdx = inp.gridTap;
      if (tapIdx === null || tapIdx < 0 || tapIdx >= LASER_GRID * LASER_GRID) continue;
      const r = Math.floor(tapIdx / LASER_GRID);
      const c = tapIdx % LASER_GRID;
      const m = mirrors.find((item) => item.row === r && item.col === c);
      if (!m || m.cooldown > 0) continue;
      const list = requests.get(m.id) ?? [];
      list.push(p.id);
      requests.set(m.id, list);
    }

    let mirrorsChanged = false;
    for (const [mirrorId, claimants] of requests.entries()) {
      const m = mirrors[mirrorId];
      if (!m) continue;
      // Pick claimant deterministically: prefer someone who didn't just rotate it, then parity
      claimants.sort((a, b) => {
        const aLast = m.lastRotatedBy === a ? 1 : 0;
        const bLast = m.lastRotatedBy === b ? 1 : 0;
        if (aLast !== bLast) return aLast - bLast;
        return ((a + rotateSeq) % 4) - ((b + rotateSeq) % 4);
      });
      const chosen = claimants[0];
      m.kind = m.kind === 'slash' ? 'backslash' : 'slash';
      m.cooldown = MIRROR_COOLDOWN;
      m.lastRotatedBy = chosen;
      rotateSeq += 1;
      mirrorsChanged = true;
    }

    // 2. Recompute beam reflections whenever mirrors change
    const beams = mirrorsChanged
      ? traceAllBeams(state.emitters, mirrors, state.targets)
      : state.beams;

    // 3. Award points smoothly while beam stays locked on player's own target
    let hitTargetScore = false;
    for (const p of players) {
      const beam = beams.find((b) => b.playerId === p.id);
      p.hittingTarget = Boolean(beam?.hitOwnTarget);
      if (p.hittingTarget) {
        p.lockTimer += dt;
        if (p.lockTimer >= LOCK_PULSE_SEC) {
          p.lockTimer -= LOCK_PULSE_SEC;
          p.score += 1;
          if (p.score >= state.targetScore) {
            hitTargetScore = true;
          }
        }
      } else {
        p.lockTimer = Math.max(0, p.lockTimer - dt * 0.6);
      }
    }

    const finished = elapsed >= state.timeLimit || hitTargetScore;

    return {
      ...state,
      mirrors,
      beams,
      players,
      elapsed,
      rotateSeq,
      finished,
    };
  },

  computeBotInput(state: LaserLabState, playerId: PlayerId): GameInput {
    const me = state.players.find((p) => p.id === playerId);
    const myEmitter = state.emitters.find((e) => e.playerId === playerId);
    const myTarget = state.targets.find((t) => t.playerId === playerId);
    if (!me || !myEmitter || !myTarget || state.finished) return EMPTY_INPUT();

    // Pace bot rotations so humans can clearly react & duel over mirrors
    const tickSlot = Math.floor(state.elapsed * 1.8) + playerId * 7;
    const gate = Math.floor(state.elapsed * 60) % 45;
    if (gate !== (playerId * 11) % 45) return EMPTY_INPUT();

    const currentBeam = state.beams.find((b) => b.playerId === playerId);
    const leader = [...state.players].sort((a, b) => b.score - a.score)[0];

    // If already hitting own target, try sabotaging the leader if they're also hitting
    if (me.hittingTarget) {
      if (leader && leader.id !== playerId && leader.hittingTarget) {
        const leaderBeam = state.beams.find((b) => b.playerId === leader.id);
        const sabotageMirror = state.mirrors.find(
          (m) =>
            m.cooldown <= 0 &&
            leaderBeam?.points.some((pt) => pt.row === m.row && pt.col === m.col)
        );
        if (sabotageMirror) {
          return {
            ...EMPTY_INPUT(),
            gridTap: sabotageMirror.row * LASER_GRID + sabotageMirror.col,
          };
        }
      }
      return EMPTY_INPUT();
    }

    // Score every single mirror flip by how close our beam gets to our own target
    const curEnd = currentBeam?.points[currentBeam.points.length - 1] ?? {
      row: myEmitter.row,
      col: myEmitter.col,
    };
    const curDist = Math.abs(curEnd.row - myTarget.row) + Math.abs(curEnd.col - myTarget.col);

    let bestMirror: LaserMirror | null = null;
    let bestScore = -999;

    for (const m of state.mirrors) {
      if (m.cooldown > 0) continue;
      const flipped = state.mirrors.map((item) =>
        item.id === m.id
          ? { ...item, kind: item.kind === 'slash' ? 'backslash' : ('slash' as MirrorKind) }
          : item
      );
      const test = traceBeam(myEmitter, flipped, state.targets, state.emitters, LASER_GRID);
      const end = test.points[test.points.length - 1];
      const d = Math.abs(end.row - myTarget.row) + Math.abs(end.col - myTarget.col);
      let score = curDist - d;
      if (test.hitOwnTarget) score += 100;
      if (test.points.length > (currentBeam?.points.length ?? 0)) score += 0.35;
      if (score > bestScore) {
        bestScore = score;
        bestMirror = m;
      }
    }

    if (bestMirror && bestScore > 0) {
      return {
        ...EMPTY_INPUT(),
        gridTap: bestMirror.row * LASER_GRID + bestMirror.col,
      };
    }

    // Fallback: rotate a mirror along our current beam so bots stay active & explore routes
    const onPath = state.mirrors.filter(
      (m) =>
        m.cooldown <= 0 &&
        currentBeam?.points.some((pt) => pt.row === m.row && pt.col === m.col)
    );
    if (onPath.length > 0) {
      const pick = onPath[tickSlot % onPath.length];
      return {
        ...EMPTY_INPUT(),
        gridTap: pick.row * LASER_GRID + pick.col,
      };
    }

    return EMPTY_INPUT();
  },

  getHud(state: LaserLabState) {
    const topScore = Math.max(0, ...state.players.map((p) => p.score));
    return {
      timerText: `${formatTime(state.timeLimit - state.elapsed)} · ${state.targetScore}pt`,
      bannerText: state.players.some((p) => p.hittingTarget) && !state.finished ? 'LOCKED ON!' : undefined,
      entries: state.players.map((p) => ({
        playerId: p.id,
        value: p.hittingTarget ? `⚡${p.score}` : `${p.score}pt`,
        alive: true,
        highlight: p.hittingTarget || (p.score === topScore && topScore > 0),
      })),
    };
  },

  getResult(state: LaserLabState): RoundResult | null {
    if (!state.finished) return null;
    const sorted = [...state.players].sort((a, b) => b.score - a.score);
    const top = sorted[0]?.score ?? 0;
    const winners = sorted.filter((p) => p.score === top).map((p) => p.id);
    const stats: Record<number, string> = {};
    for (const p of state.players) {
      stats[p.id] = `${p.score} pts`;
    }
    return {
      winnerIds: winners,
      rankings: sorted.map((p) => p.id),
      summary:
        winners.length > 1
          ? 'Laser tie!'
          : top >= state.targetScore
          ? 'Target master!'
          : 'Most beam hits!',
      statLabel: 'Score',
      stats,
    };
  },
};
