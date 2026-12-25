import { EMPTY_INPUT, GameConfig, GameEngine, GameInput, PlayerId, RoundResult } from '../types';
import { ARENA_SIZE, clamp, dist, formatTime, mulberry32 } from './utils';

export type TreasureKind = 'normal' | 'rare' | 'golden';

export interface HeistTreasure {
  id: number;
  kind: TreasureKind;
  value: number;
  x: number;
  y: number;
  r: number;
  vx: number;
  vy: number;
  ownerId: PlayerId | null;
  droppedTimer: number;
}

export interface HeistVault {
  playerId: PlayerId;
  x: number;
  y: number;
  r: number;
}

export interface HeistPlayer {
  id: PlayerId;
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  deposited: number;
  carriedCount: number;
  carriedValue: number;
  dashCooldown: number;
  dashTimer: number;
  stunTimer: number;
  tags: number;
}

export interface DiamondHeistState {
  activePlayers: PlayerId[];
  players: HeistPlayer[];
  vaults: HeistVault[];
  treasures: HeistTreasure[];
  nextTreasureId: number;
  spawnTimer: number;
  timeLeft: number;
  koSeq: number;
  elapsed: number;
  finished: boolean;
  rngState: number;
}

export const HEIST_MATCH_SECONDS = 60;
const PLAYER_R = 14;
const VAULT_R = 30;
const BASE_SPEED = 144;
const DASH_SPEED = 260;
const DASH_DURATION = 0.16;
const DASH_COOLDOWN = 1.4;
const MAX_LOOSE_TREASURES = 9;

// Vaults sit safely in each corner matching player colors/sides
const VAULT_POSITIONS: { x: number; y: number }[] = [
  { x: 56, y: 344 }, // P0 Red bottom-left
  { x: 344, y: 56 }, // P1 Blue top-right
  { x: 56, y: 56 }, // P2 Gold top-left
  { x: 344, y: 344 }, // P3 Mint bottom-right
];

function makeTreasure(id: number, rng: () => number): HeistTreasure {
  const roll = rng();
  const kind: TreasureKind = roll < 0.56 ? 'normal' : roll < 0.86 ? 'rare' : 'golden';
  const value = kind === 'normal' ? 1 : kind === 'rare' ? 3 : 5;
  const r = kind === 'normal' ? 8 : kind === 'rare' ? 10 : 12;
  // Spawn biased toward central diamond chamber so everyone races equally
  const x = 92 + rng() * (ARENA_SIZE - 184);
  const y = 92 + rng() * (ARENA_SIZE - 184);
  return { id, kind, value, x, y, r, vx: 0, vy: 0, ownerId: null, droppedTimer: 0 };
}

function recalcCarried(players: HeistPlayer[], treasures: HeistTreasure[]) {
  for (const p of players) {
    let count = 0;
    let val = 0;
    for (const t of treasures) {
      if (t.ownerId === p.id) {
        count += 1;
        val += t.value;
      }
    }
    p.carriedCount = count;
    p.carriedValue = val;
  }
}

export const diamondHeistEngine: GameEngine<DiamondHeistState> = {
  id: 'diamond_heist',

  createInitialState(config: GameConfig): DiamondHeistState {
    const activePlayers = [...config.activePlayers];
    const seed = (config.seed ?? Date.now()) >>> 0;
    const rng = mulberry32(seed);

    const vaults: HeistVault[] = activePlayers.map((id) => ({
      playerId: id,
      x: VAULT_POSITIONS[id]?.x ?? 200,
      y: VAULT_POSITIONS[id]?.y ?? 200,
      r: VAULT_R,
    }));

    const players: HeistPlayer[] = activePlayers.map((id) => {
      const v = VAULT_POSITIONS[id] ?? { x: 200, y: 200 };
      const dx = 200 - v.x;
      const dy = 200 - v.y;
      const d = Math.hypot(dx, dy) || 1;
      return {
        id,
        x: v.x + (dx / d) * 44,
        y: v.y + (dy / d) * 44,
        vx: 0,
        vy: 0,
        r: PLAYER_R,
        deposited: 0,
        carriedCount: 0,
        carriedValue: 0,
        dashCooldown: 0,
        dashTimer: 0,
        stunTimer: 0,
        tags: 0,
      };
    });

    const treasures: HeistTreasure[] = [];
    let nextId = 1;
    for (let i = 0; i < 6; i++) {
      treasures.push(makeTreasure(nextId++, rng));
    }

    return {
      activePlayers,
      players,
      vaults,
      treasures,
      nextTreasureId: nextId,
      spawnTimer: 3.2,
      timeLeft: HEIST_MATCH_SECONDS,
      koSeq: 0,
      elapsed: 0,
      finished: false,
      rngState: seed,
    };
  },

  step(state: DiamondHeistState, dt: number, inputs: Record<PlayerId, GameInput>): DiamondHeistState {
    if (state.finished) return state;

    const elapsed = state.elapsed + dt;
    const timeLeft = Math.max(0, state.timeLeft - dt);
    const players = state.players.map((p) => ({
      ...p,
      dashCooldown: Math.max(0, p.dashCooldown - dt),
      dashTimer: Math.max(0, p.dashTimer - dt),
      stunTimer: Math.max(0, p.stunTimer - dt),
    }));
    const treasures = state.treasures.map((t) => ({
      ...t,
      droppedTimer: Math.max(0, t.droppedTimer - dt),
    }));
    let koSeq = state.koSeq;
    let rngState = state.rngState;
    let nextTreasureId = state.nextTreasureId;
    let spawnTimer = state.spawnTimer - dt;

    // 1. Move players (carrying heavy treasure slightly reduces speed)
    for (const p of players) {
      const inp = inputs[p.id] ?? EMPTY_INPUT();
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

      const carryPenalty = clamp(1 - p.carriedValue * 0.026, 0.72, 1);
      const speedMult = (p.stunTimer > 0 ? 0.52 : 1) * carryPenalty;

      if (inp.action && p.dashCooldown <= 0 && p.stunTimer <= 0 && mag > 0.08) {
        p.dashCooldown = DASH_COOLDOWN;
        p.dashTimer = DASH_DURATION;
        p.vx = ix * DASH_SPEED * carryPenalty;
        p.vy = iy * DASH_SPEED * carryPenalty;
      } else if (p.dashTimer > 0) {
        p.vx *= Math.pow(0.22, dt);
        p.vy *= Math.pow(0.22, dt);
      } else {
        const blend = 1 - Math.exp(-12 * dt);
        p.vx += (ix * BASE_SPEED * speedMult - p.vx) * blend;
        p.vy += (iy * BASE_SPEED * speedMult - p.vy) * blend;
      }

      p.x = clamp(p.x + p.vx * dt, 18 + p.r, ARENA_SIZE - 18 - p.r);
      p.y = clamp(p.y + p.vy * dt, 18 + p.r, ARENA_SIZE - 18 - p.r);
    }

    // 2. Player-to-player tag -> knock loose carried treasure!
    for (let i = 0; i < players.length; i++) {
      for (let j = i + 1; j < players.length; j++) {
        const a = players[i];
        const b = players[j];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const d = Math.hypot(dx, dy);
        const minDist = a.r + b.r;
        if (d > 0.0001 && d < minDist) {
          const nx = dx / d;
          const ny = dy / d;
          const overlap = (minDist - d) * 0.55;
          a.x = clamp(a.x - nx * overlap, 18 + a.r, ARENA_SIZE - 18 - a.r);
          a.y = clamp(a.y - ny * overlap, 18 + a.r, ARENA_SIZE - 18 - a.r);
          b.x = clamp(b.x + nx * overlap, 18 + b.r, ARENA_SIZE - 18 - b.r);
          b.y = clamp(b.y + ny * overlap, 18 + b.r, ARENA_SIZE - 18 - b.r);

          const dropCarried = (victim: HeistPlayer, attacker: HeistPlayer) => {
            if (victim.carriedCount <= 0 || victim.stunTimer > 0) return;
            victim.stunTimer = 0.65;
            attacker.tags += 1;
            let scatter = 0;
            for (const t of treasures) {
              if (t.ownerId === victim.id) {
                const ang = (scatter++ * 1.9 + elapsed * 3) % (Math.PI * 2);
                t.ownerId = null;
                t.droppedTimer = 0.55;
                t.x = victim.x;
                t.y = victim.y;
                t.vx = Math.cos(ang) * 145;
                t.vy = Math.sin(ang) * 145;
              }
            }
          };

          if (a.dashTimer > 0 && b.dashTimer <= 0) {
            dropCarried(b, a);
          } else if (b.dashTimer > 0 && a.dashTimer <= 0) {
            dropCarried(a, b);
          } else {
            dropCarried(a, b);
            dropCarried(b, a);
          }
        }
      }
    }

    // 3. Move loose treasures & auto-collect
    for (const t of treasures) {
      if (t.ownerId === null) {
        t.x = clamp(t.x + t.vx * dt, 24 + t.r, ARENA_SIZE - 24 - t.r);
        t.y = clamp(t.y + t.vy * dt, 24 + t.r, ARENA_SIZE - 24 - t.r);
        const drag = Math.pow(0.09, dt);
        t.vx *= drag;
        t.vy *= drag;

        if (t.droppedTimer <= 0) {
          for (const p of players) {
            if (p.stunTimer > 0) continue;
            if (dist(p.x, p.y, t.x, t.y) < p.r + t.r + 4) {
              t.ownerId = p.id;
              t.vx = 0;
              t.vy = 0;
              break;
            }
          }
        }
      }
    }

    // 4. Auto-deposit safely in player's own vault (removes treasure immediately -> zero duplicate scoring!)
    const remainingTreasures: HeistTreasure[] = [];
    for (const t of treasures) {
      if (t.ownerId !== null) {
        const owner = players.find((p) => p.id === t.ownerId);
        const vault = state.vaults.find((v) => v.playerId === t.ownerId);
        if (owner && vault && dist(owner.x, owner.y, vault.x, vault.y) < vault.r + 6) {
          owner.deposited += t.value;
          koSeq += 1;
          continue; // safely deposited & removed from map
        }
      }
      remainingTreasures.push(t);
    }

    // Position carried treasures orbiting closely behind carrier
    for (const p of players) {
      let idx = 0;
      for (const t of remainingTreasures) {
        if (t.ownerId === p.id) {
          const ang = elapsed * 2.5 + idx * 1.4;
          t.x = p.x + Math.cos(ang) * (p.r + 7);
          t.y = p.y + Math.sin(ang) * (p.r + 7);
          idx += 1;
        }
      }
    }

    recalcCarried(players, remainingTreasures);

    // 5. Spawn fresh treasures periodically
    const looseCount = remainingTreasures.filter((t) => t.ownerId === null).length;
    if (spawnTimer <= 0 && looseCount < MAX_LOOSE_TREASURES) {
      rngState = (Math.imul(rngState, 1664525) + 1013904223) >>> 0;
      const rng = mulberry32(rngState);
      remainingTreasures.push(makeTreasure(nextTreasureId++, rng));
      spawnTimer = 2.6;
    }

    return {
      ...state,
      players,
      treasures: remainingTreasures,
      nextTreasureId,
      spawnTimer,
      timeLeft,
      koSeq,
      elapsed,
      finished: timeLeft <= 0,
      rngState,
    };
  },

  computeBotInput(state: DiamondHeistState, playerId: PlayerId): GameInput {
    const me = state.players.find((p) => p.id === playerId);
    const vault = state.vaults.find((v) => v.playerId === playerId);
    if (!me || !vault || state.finished) return EMPTY_INPUT();

    let tx = 200;
    let ty = 200;
    if (me.carriedValue >= 4 || (me.carriedValue > 0 && state.timeLeft < 10)) {
      tx = vault.x;
      ty = vault.y;
    } else {
      const loose = state.treasures.filter((t) => t.ownerId === null && t.droppedTimer <= 0);
      if (loose.length > 0) {
        loose.sort((a, b) => dist(me.x, me.y, a.x, a.y) / a.value - dist(me.x, me.y, b.x, b.y) / b.value);
        tx = loose[0].x;
        ty = loose[0].y;
      } else if (me.carriedValue > 0) {
        tx = vault.x;
        ty = vault.y;
      }
    }

    const dx = tx - me.x;
    const dy = ty - me.y;
    const d = Math.hypot(dx, dy);
    return {
      ...EMPTY_INPUT(),
      steerX: d > 4 ? dx / d : 0,
      steerY: d > 4 ? dy / d : 0,
      stickActive: d > 4,
      action: me.dashCooldown <= 0 && d > 85 && me.carriedValue === 0,
    };
  },

  getHud(state: DiamondHeistState) {
    const maxDep = Math.max(0, ...state.players.map((p) => p.deposited));
    return {
      timerText: formatTime(state.timeLeft),
      bannerText: state.timeLeft <= 10 && !state.finished ? 'HURRY — DEPOSIT LOOT!' : undefined,
      entries: state.players.map((p) => ({
        playerId: p.id,
        value: `💎${p.deposited}${p.carriedValue > 0 ? `+${p.carriedValue}` : ''}`,
        alive: true,
        highlight: maxDep > 0 && p.deposited === maxDep,
      })),
    };
  },

  getResult(state: DiamondHeistState): RoundResult | null {
    if (!state.finished) return null;
    const sorted = [...state.players].sort(
      (a, b) => b.deposited - a.deposited || b.tags - a.tags || a.id - b.id
    );
    const top = sorted[0].deposited;
    const winnerIds = sorted.filter((p) => p.deposited === top).map((p) => p.id);
    const stats: Record<number, string> = {};
    for (const p of state.players) {
      stats[p.id] = `💎 ${p.deposited} banked · ${p.tags} tags`;
    }
    return {
      winnerIds,
      rankings: sorted.map((p) => p.id),
      summary: winnerIds.length > 1 ? 'Heist tie!' : 'Master thief!',
      statLabel: 'Banked',
      stats,
    };
  },
};
