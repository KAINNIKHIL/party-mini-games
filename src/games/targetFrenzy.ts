import { EMPTY_INPUT, GameConfig, GameEngine, GameInput, PlayerId, RoundResult } from '../types';
import { clamp, dist, formatTime, mulberry32 } from './utils';

export type FrenzyTargetKind = 'slow' | 'fast' | 'zigzag' | 'bonus';

export interface FrenzyTarget {
  id: number;
  kind: FrenzyTargetKind;
  x: number;
  y: number;
  r: number;
  vx: number;
  vy: number;
  points: number;
  dirTimer: number;
  life: number;
}

export interface FrenzyPlayer {
  id: PlayerId;
  score: number;
  shotsLeft: number;
  hits: number;
  misses: number;
}

export interface FrenzyShotFx {
  x: number;
  y: number;
  playerId: PlayerId;
  hit: boolean;
  label: string;
  life: number;
}

export interface TargetFrenzyState {
  activePlayers: PlayerId[];
  players: FrenzyPlayer[];
  targets: FrenzyTarget[];
  nextTargetId: number;
  spawnTimer: number;
  shotsPerPlayer: number;
  timeLeft: number;
  shotsFx: FrenzyShotFx[];
  koSeq: number;
  elapsed: number;
  finished: boolean;
  rngState: number;
}

export const FRENZY_FIELD_W = 400;
export const FRENZY_FIELD_H = 280;
export const FRENZY_SHOTS_PER_PLAYER = 12;
export const FRENZY_ROUND_SECONDS = 45;

/**
 * Encodes shot coordinates (0..400, 0..280) into a single gridTap integer
 * so simultaneous shots work natively over existing online multiplayer.
 */
export function encodeFrenzyShot(x: number, y: number): number {
  const xi = Math.round(clamp(x / FRENZY_FIELD_W, 0, 1) * 99);
  const yi = Math.round(clamp(y / FRENZY_FIELD_H, 0, 1) * 99);
  return 200_000 + yi * 100 + xi;
}

export function decodeFrenzyShot(code: number): { x: number; y: number } | null {
  if (!Number.isInteger(code) || code < 200_000 || code > 209_999) return null;
  const payload = code - 200_000;
  const yi = clamp(Math.floor(payload / 100), 0, 99);
  const xi = clamp(payload % 100, 0, 99);
  return {
    x: (xi / 99) * FRENZY_FIELD_W,
    y: (yi / 99) * FRENZY_FIELD_H,
  };
}

function makeTarget(id: number, rng: () => number): FrenzyTarget {
  const roll = rng();
  const kind: FrenzyTargetKind =
    roll < 0.42 ? 'slow' : roll < 0.68 ? 'fast' : roll < 0.9 ? 'zigzag' : 'bonus';

  const r = kind === 'slow' ? 23 : kind === 'fast' ? 16 : kind === 'zigzag' ? 19 : 17;
  const points = kind === 'slow' ? 10 : kind === 'fast' ? 25 : kind === 'zigzag' ? 20 : 50;
  const speed = kind === 'slow' ? 56 : kind === 'fast' ? 152 : kind === 'zigzag' ? 98 : 118;
  const fromLeft = rng() < 0.5;
  const x = fromLeft ? r + 6 : FRENZY_FIELD_W - r - 6;
  const y = 42 + rng() * (FRENZY_FIELD_H - 84);
  const dir = fromLeft ? 1 : -1;
  const vy = kind === 'zigzag' ? (rng() < 0.5 ? 1 : -1) * 44 : 0;

  return {
    id,
    kind,
    x,
    y,
    r,
    vx: dir * speed,
    vy,
    points,
    dirTimer: kind === 'zigzag' ? 0.8 + rng() * 0.65 : 0,
    life: kind === 'bonus' ? 3.8 : 7.5,
  };
}

export const targetFrenzyEngine: GameEngine<TargetFrenzyState> = {
  id: 'target_frenzy',

  createInitialState(config: GameConfig): TargetFrenzyState {
    const activePlayers = [...config.activePlayers];
    const seed = (config.seed ?? Date.now()) >>> 0;
    const rng = mulberry32(seed);
    const players: FrenzyPlayer[] = activePlayers.map((id) => ({
      id,
      score: 0,
      shotsLeft: FRENZY_SHOTS_PER_PLAYER,
      hits: 0,
      misses: 0,
    }));

    const targets: FrenzyTarget[] = [];
    let nextId = 1;
    for (let i = 0; i < 4; i++) {
      targets.push(makeTarget(nextId++, rng));
    }

    return {
      activePlayers,
      players,
      targets,
      nextTargetId: nextId,
      spawnTimer: 1.15,
      shotsPerPlayer: FRENZY_SHOTS_PER_PLAYER,
      timeLeft: FRENZY_ROUND_SECONDS,
      shotsFx: [],
      koSeq: 0,
      elapsed: 0,
      finished: false,
      rngState: seed,
    };
  },

  step(state: TargetFrenzyState, dt: number, inputs: Record<PlayerId, GameInput>): TargetFrenzyState {
    if (state.finished) return state;

    const elapsed = state.elapsed + dt;
    const timeLeft = Math.max(0, state.timeLeft - dt);
    const players = state.players.map((p) => ({ ...p }));
    let rngState = state.rngState;
    let nextTargetId = state.nextTargetId;
    let spawnTimer = state.spawnTimer - dt;
    let koSeq = state.koSeq;

    const shotsFx = state.shotsFx
      .map((fx) => ({ ...fx, life: fx.life - dt }))
      .filter((fx) => fx.life > 0)
      .slice(-6);

    // 1. Move all shared targets consistently (including direction-changing zigzag!)
    const targets: FrenzyTarget[] = [];
    for (const raw of state.targets) {
      const t = { ...raw, life: raw.life - dt };
      if (t.life <= 0) continue;

      if (t.kind === 'zigzag') {
        t.dirTimer -= dt;
        if (t.dirTimer <= 0) {
          t.vx = -t.vx;
          t.vy = -t.vy;
          t.dirTimer = 0.9;
        }
      }

      t.x += t.vx * dt;
      t.y += t.vy * dt;

      if (t.x - t.r < 6) {
        t.x = 6 + t.r;
        t.vx = Math.abs(t.vx);
      } else if (t.x + t.r > FRENZY_FIELD_W - 6) {
        t.x = FRENZY_FIELD_W - 6 - t.r;
        t.vx = -Math.abs(t.vx);
      }
      if (t.y - t.r < 22) {
        t.y = 22 + t.r;
        t.vy = Math.abs(t.vy);
      } else if (t.y + t.r > FRENZY_FIELD_H - 22) {
        t.y = FRENZY_FIELD_H - 22 - t.r;
        t.vy = -Math.abs(t.vy);
      }

      targets.push(t);
    }

    // 2. Process authoritative shots — each target can only be hit & scored ONCE
    const hitIds = new Set<number>();
    for (const p of players) {
      if (p.shotsLeft <= 0) continue;
      const inp = inputs[p.id] ?? EMPTY_INPUT();
      const shot = inp.gridTap !== null ? decodeFrenzyShot(inp.gridTap) : null;
      if (!shot) continue;

      p.shotsLeft -= 1;
      koSeq += 1;

      let best: FrenzyTarget | null = null;
      let bestDist = Infinity;
      for (const t of targets) {
        if (hitIds.has(t.id)) continue;
        const d = dist(shot.x, shot.y, t.x, t.y);
        if (d <= t.r + 5 && d < bestDist) {
          best = t;
          bestDist = d;
        }
      }

      if (best) {
        hitIds.add(best.id);
        p.hits += 1;
        p.score += best.points;
        shotsFx.push({ x: best.x, y: best.y, playerId: p.id, hit: true, label: `+${best.points}`, life: 0.45 });
      } else {
        p.misses += 1;
        shotsFx.push({ x: shot.x, y: shot.y, playerId: p.id, hit: false, label: 'MISS', life: 0.35 });
      }
    }

    const survivingTargets = hitIds.size > 0 ? targets.filter((t) => !hitIds.has(t.id)) : targets;

    // 3. Deterministic target spawning
    if (spawnTimer <= 0 && survivingTargets.length < 6) {
      rngState = (Math.imul(rngState, 1664525) + 1013904223) >>> 0;
      const rng = mulberry32(rngState);
      survivingTargets.push(makeTarget(nextTargetId++, rng));
      spawnTimer = 1.05;
    }

    const allOutOfShots = players.every((p) => p.shotsLeft <= 0);
    const finished = allOutOfShots || timeLeft <= 0;

    return {
      ...state,
      players,
      targets: survivingTargets,
      nextTargetId,
      spawnTimer,
      timeLeft,
      shotsFx: shotsFx.slice(-6),
      koSeq,
      elapsed,
      finished,
      rngState,
    };
  },

  computeBotInput(state: TargetFrenzyState, playerId: PlayerId): GameInput {
    const me = state.players.find((p) => p.id === playerId);
    if (!me || me.shotsLeft <= 0 || state.finished || state.targets.length === 0) {
      return EMPTY_INPUT();
    }
    const rng = mulberry32(
      (state.rngState ^ (playerId * 313) ^ (me.shotsLeft * 571) ^ Math.floor(state.elapsed * 20)) >>> 0
    );
    if (rng() > 0.08) return EMPTY_INPUT();

    const sorted = [...state.targets].sort((a, b) => b.points - a.points);
    const target = sorted[0];
    const missSpread = target.kind === 'fast' ? 24 : 14;
    const sx = target.x + (rng() - 0.5) * missSpread;
    const sy = target.y + (rng() - 0.5) * missSpread;
    return { ...EMPTY_INPUT(), gridTap: encodeFrenzyShot(sx, sy) };
  },

  getHud(state: TargetFrenzyState) {
    const maxScore = Math.max(0, ...state.players.map((p) => p.score));
    return {
      timerText: formatTime(state.timeLeft),
      bannerText: state.timeLeft <= 8 && !state.finished ? 'FINAL SECONDS!' : undefined,
      entries: state.players.map((p) => ({
        playerId: p.id,
        value: `${p.score}pt`,
        badge: `●${p.shotsLeft}`,
        alive: p.shotsLeft > 0,
        highlight: maxScore > 0 && p.score === maxScore,
      })),
    };
  },

  getResult(state: TargetFrenzyState): RoundResult | null {
    if (!state.finished) return null;
    const sorted = [...state.players].sort((a, b) => b.score - a.score || b.hits - a.hits || a.id - b.id);
    const top = sorted[0].score;
    const winnerIds = sorted.filter((p) => p.score === top).map((p) => p.id);
    const stats: Record<number, string> = {};
    for (const p of state.players) {
      stats[p.id] = `${p.score}pt · ${p.hits} hit${p.hits === 1 ? '' : 's'}`;
    }
    return {
      winnerIds,
      rankings: sorted.map((p) => p.id),
      summary: winnerIds.length > 1 ? 'Sharp tie!' : 'Top marksman!',
      statLabel: 'Score',
      stats,
    };
  },
};
