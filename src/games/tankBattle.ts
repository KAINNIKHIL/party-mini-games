import { GameConfig, GameEngine, GameInput, PlayerId, RoundResult, EMPTY_INPUT } from '../types';
import {
  ARENA_SIZE,
  Rect,
  angleTo,
  clamp,
  dist,
  normalizeAngle,
  resolveCircleRect,
} from './utils';

export interface TankEntity {
  id: PlayerId;
  x: number;
  y: number;
  /** Hull movement & facing angle */
  angle: number;
  /** Independent 360° turret & projectile firing angle */
  turretAngle: number;
  hp: number;
  maxHp: number;
  alive: boolean;
  kills: number;
  cooldown: number;
  invuln: number;
  hitGuard: number;
  damageFlash: number;
  respawnTimer: number;
  /** Prevents duplicate KO point awards for a single death */
  koProcessed: boolean;
  lastDamagedBy: PlayerId | null;
  radius: number;
}

export interface TankBullet {
  id: number;
  ownerId: PlayerId;
  x: number;
  y: number;
  vx: number;
  vy: number;
  bounces: number;
  life: number;
  hit: boolean;
}

export interface TankSpark {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  color: string;
}

export interface TankBattleState {
  activePlayers: PlayerId[];
  tanks: TankEntity[];
  bullets: TankBullet[];
  obstacles: Rect[];
  sparks: TankSpark[];
  nextBulletId: number;
  targetKills: number;
  elapsed: number;
  finished: boolean;
  /** Incremented exactly once per valid knockout for instant scoreboard & online sync */
  koSeq: number;
  lastKoBanner?: string;
  lastKoTimer: number;
}

// Canonical player-corner spawns matching exact human control quadrants:
// P0 Red = Bottom-Left, P1 Blue = Top-Right, P2 Gold = Top-Left, P3 Mint = Bottom-Right
const SPAWNS: { x: number; y: number; angle: number }[] = [
  { x: 56, y: ARENA_SIZE - 56, angle: -Math.PI * 0.25 },
  { x: ARENA_SIZE - 56, y: 56, angle: Math.PI * 0.75 },
  { x: 56, y: 56, angle: Math.PI * 0.25 },
  { x: ARENA_SIZE - 56, y: ARENA_SIZE - 56, angle: -Math.PI * 0.75 },
];

const OBSTACLES: Rect[] = [
  { x: 170, y: 170, w: 60, h: 60 },
  { x: 86, y: 120, w: 30, h: 72 },
  { x: ARENA_SIZE - 116, y: 208, w: 30, h: 72 },
  { x: 120, y: ARENA_SIZE - 116, w: 72, h: 30 },
  { x: 208, y: 86, w: 72, h: 30 },
];

const TANK_RADIUS = 14;
const TANK_SPEED = 122;
const TANK_TURN = 4.0;
const BULLET_SPEED = 260;
const BULLET_RADIUS = 4;
const TARGET_KILLS = 3;
const MAX_HP = 100;
const HIT_DAMAGE = 10; // 10 hits = 1 full health bar / KO
const SPAWN_INVULN = 2.0; // 2 seconds spawn/respawn protection
const RESPAWN_DELAY = 1.15;

function addSparks(sparks: TankSpark[], x: number, y: number, color: string, count: number): void {
  for (let i = 0; i < count; i++) {
    const a = (Math.PI * 2 * i) / count + (i % 2) * 0.2;
    const spd = 45 + (i % 3) * 32;
    sparks.push({
      x,
      y,
      vx: Math.cos(a) * spd,
      vy: Math.sin(a) * spd,
      life: 0.35,
      maxLife: 0.35,
      color,
    });
  }
}

export const tankBattleEngine: GameEngine<TankBattleState> = {
  id: 'tank_battle',

  createInitialState(config: GameConfig): TankBattleState {
    const tanks: TankEntity[] = config.activePlayers.map((id) => {
      const sp = SPAWNS[id];
      return {
        id,
        x: sp.x,
        y: sp.y,
        angle: sp.angle,
        turretAngle: sp.angle,
        hp: MAX_HP,
        maxHp: MAX_HP,
        alive: true,
        kills: 0,
        cooldown: 0.25,
        invuln: SPAWN_INVULN,
        hitGuard: 0,
        damageFlash: 0,
        respawnTimer: 0,
        koProcessed: false,
        lastDamagedBy: null,
        radius: TANK_RADIUS,
      };
    });

    return {
      activePlayers: [...config.activePlayers],
      tanks,
      bullets: [],
      obstacles: OBSTACLES.map((o) => ({ ...o })),
      sparks: [],
      nextBulletId: 1,
      targetKills: TARGET_KILLS,
      elapsed: 0,
      finished: false,
      koSeq: 0,
      lastKoBanner: undefined,
      lastKoTimer: 0,
    };
  },

  step(state: TankBattleState, dt: number, inputs: Record<PlayerId, GameInput>): TankBattleState {
    if (state.finished) return state;

    const tanks = state.tanks.map((t) => ({ ...t }));
    const bullets = state.bullets.map((b) => ({ ...b }));
    const sparks = state.sparks
      .map((s) => ({ ...s, x: s.x + s.vx * dt, y: s.y + s.vy * dt, life: s.life - dt }))
      .filter((s) => s.life > 0);
    let nextBulletId = state.nextBulletId;
    let koSeq = state.koSeq;
    let lastKoTimer = Math.max(0, state.lastKoTimer - dt);
    let lastKoBanner = lastKoTimer > 0 ? state.lastKoBanner : undefined;
    const elapsed = state.elapsed + dt;

    // Update tanks & respawns
    for (const tank of tanks) {
      if (!tank.alive) {
        tank.respawnTimer -= dt;
        if (tank.respawnTimer <= 0) {
          // Reset position, rotation, turret, health, KO flags, and spawn shield without affecting scores
          const sp = SPAWNS[tank.id];
          tank.x = sp.x;
          tank.y = sp.y;
          tank.angle = sp.angle;
          tank.turretAngle = sp.angle;
          tank.hp = MAX_HP;
          tank.maxHp = MAX_HP;
          tank.alive = true;
          tank.invuln = SPAWN_INVULN;
          tank.hitGuard = 0;
          tank.damageFlash = 0;
          tank.cooldown = 0.25;
          tank.respawnTimer = 0;
          tank.koProcessed = false;
          tank.lastDamagedBy = null;
        }
        continue;
      }
      if (tank.cooldown > 0) tank.cooldown = Math.max(0, tank.cooldown - dt);
      if (tank.invuln > 0) tank.invuln = Math.max(0, tank.invuln - dt);
      if (tank.hitGuard > 0) tank.hitGuard = Math.max(0, tank.hitGuard - dt);
      if (tank.damageFlash > 0) tank.damageFlash = Math.max(0, tank.damageFlash - dt);

      const inp = inputs[tank.id] ?? EMPTY_INPUT();
      const stickMag = inp.stickActive ? Math.hypot(inp.steerX, inp.steerY) : 0;
      if (stickMag > 0.14) {
        const desiredAngle = Math.atan2(inp.steerY, inp.steerX);
        const diff = normalizeAngle(desiredAngle - tank.angle);
        tank.angle = normalizeAngle(tank.angle + clamp(diff * 8.5, -TANK_TURN * 1.45, TANK_TURN * 1.45) * dt);
        const throttle = clamp(stickMag, 0.35, 1);
        tank.x += Math.cos(tank.angle) * TANK_SPEED * throttle * dt;
        tank.y += Math.sin(tank.angle) * TANK_SPEED * throttle * dt;
      } else {
        const turnDir = (inp.right ? 1 : 0) - (inp.left ? 1 : 0);
        tank.angle = normalizeAngle(tank.angle + turnDir * TANK_TURN * dt);
        if (inp.up) {
          tank.x += Math.cos(tank.angle) * TANK_SPEED * dt;
          tank.y += Math.sin(tank.angle) * TANK_SPEED * dt;
        }
      }

      // Arena bounds
      tank.x = clamp(tank.x, tank.radius + 10, ARENA_SIZE - tank.radius - 10);
      tank.y = clamp(tank.y, tank.radius + 10, ARENA_SIZE - tank.radius - 10);

      // Obstacles
      for (const obs of state.obstacles) {
        const res = resolveCircleRect(tank.x, tank.y, tank.radius, obs);
        if (res.hit) {
          tank.x = res.x;
          tank.y = res.y;
        }
      }

      // Independent 360° aiming & continuous firing via fixed firing joystick
      const aimMag = inp.aimActive ? Math.hypot(inp.aimX, inp.aimY) : 0;
      const aimReady = inp.aimActive && aimMag >= 0.14;
      if (aimReady) {
        // Exact 360° turret angle independent of tank hull movement/rotation
        tank.turretAngle = Math.atan2(inp.aimY, inp.aimX);
      } else if (!inp.aimActive) {
        // When not actively aiming, turret rests along hull angle (supports keyboard/bot fallback)
        tank.turretAngle = tank.angle;
      }

      const shouldFire = aimReady || inp.action || inp.tap;
      if (shouldFire && tank.cooldown <= 0) {
        const fireAngle = aimReady ? Math.atan2(inp.aimY, inp.aimX) : tank.turretAngle;
        const muzzleX = tank.x + Math.cos(fireAngle) * (tank.radius + 6);
        const muzzleY = tank.y + Math.sin(fireAngle) * (tank.radius + 6);
        bullets.push({
          id: nextBulletId++,
          ownerId: tank.id,
          x: muzzleX,
          y: muzzleY,
          vx: Math.cos(fireAngle) * BULLET_SPEED,
          vy: Math.sin(fireAngle) * BULLET_SPEED,
          bounces: 1,
          life: 2.3,
          hit: false,
        });
        tank.cooldown = 0.36;
      }
    }

    // Tank-tank separation
    for (let i = 0; i < tanks.length; i++) {
      for (let j = i + 1; j < tanks.length; j++) {
        const a = tanks[i];
        const b = tanks[j];
        if (!a.alive || !b.alive) continue;
        const d = dist(a.x, a.y, b.x, b.y);
        const minDist = a.radius + b.radius;
        if (d < minDist && d > 0.001) {
          const push = (minDist - d) * 0.5;
          const nx = (b.x - a.x) / d;
          const ny = (b.y - a.y) / d;
          a.x = clamp(a.x - nx * push, a.radius + 10, ARENA_SIZE - a.radius - 10);
          a.y = clamp(a.y - ny * push, a.radius + 10, ARENA_SIZE - a.radius - 10);
          b.x = clamp(b.x + nx * push, b.radius + 10, ARENA_SIZE - b.radius - 10);
          b.y = clamp(b.y + ny * push, b.radius + 10, ARENA_SIZE - b.radius - 10);
        }
      }
    }

    // Update bullets
    const survivingBullets: TankBullet[] = [];
    for (const b of bullets) {
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      b.life -= dt;
      if (b.life <= 0) continue;

      let alive = true;
      // Walls
      if (b.x < 10 + BULLET_RADIUS || b.x > ARENA_SIZE - 10 - BULLET_RADIUS) {
        if (b.bounces > 0) {
          b.vx = -b.vx;
          b.x = clamp(b.x, 10 + BULLET_RADIUS, ARENA_SIZE - 10 - BULLET_RADIUS);
          b.bounces--;
          addSparks(sparks, b.x, b.y, '#FFD166', 4);
        } else {
          alive = false;
        }
      }
      if (alive && (b.y < 10 + BULLET_RADIUS || b.y > ARENA_SIZE - 10 - BULLET_RADIUS)) {
        if (b.bounces > 0) {
          b.vy = -b.vy;
          b.y = clamp(b.y, 10 + BULLET_RADIUS, ARENA_SIZE - 10 - BULLET_RADIUS);
          b.bounces--;
          addSparks(sparks, b.x, b.y, '#FFD166', 4);
        } else {
          alive = false;
        }
      }

      // Obstacles
      if (alive) {
        for (const obs of state.obstacles) {
          const res = resolveCircleRect(b.x, b.y, BULLET_RADIUS, obs);
          if (res.hit) {
            if (b.bounces > 0) {
              b.x = res.x;
              b.y = res.y;
              if (Math.abs(res.nx) > Math.abs(res.ny)) b.vx = -b.vx;
              else b.vy = -b.vy;
              b.bounces--;
              addSparks(sparks, b.x, b.y, '#FFD166', 4);
            } else {
              alive = false;
              addSparks(sparks, b.x, b.y, '#E2E8F0', 4);
            }
            break;
          }
        }
      }

      // Hit tanks (prevent duplicate damage registration per bullet & respect 2s spawn shield)
      if (alive && !b.hit) {
        for (const tank of tanks) {
          if (!tank.alive) continue;
          // Small grace so you don't shoot yourself immediately
          if (b.ownerId === tank.id && b.bounces === 1 && b.life > 2.05) continue;
          if (dist(b.x, b.y, tank.x, tank.y) < tank.radius + BULLET_RADIUS) {
            b.hit = true;
            alive = false;

            // Completely immune during spawn protection (block bullet with shield spark)
            if (tank.invuln > 0) {
              addSparks(sparks, b.x, b.y, '#38BDF8', 6);
              break;
            }
            if (tank.hitGuard > 0) {
              break;
            }

            tank.hp = Math.max(0, tank.hp - HIT_DAMAGE);
            tank.hitGuard = 0.06;
            tank.damageFlash = 0.14;
            if (b.ownerId !== tank.id) {
              tank.lastDamagedBy = b.ownerId;
            }
            addSparks(sparks, tank.x, tank.y, '#FF5A5F', 6);

            // Award exactly +1 KO point once when a full health bar (10 hits) is depleted
            if (tank.hp <= 0 && !tank.koProcessed) {
              tank.koProcessed = true;
              tank.alive = false;
              tank.respawnTimer = RESPAWN_DELAY;
              addSparks(sparks, tank.x, tank.y, '#FFBE0B', 16);

              // Do not award points for invalid or self-inflicted knockouts
              if (b.ownerId !== tank.id) {
                const owner = tanks.find((t) => t.id === b.ownerId);
                if (owner) {
                  owner.kills += 1;
                  koSeq += 1;
                  lastKoBanner = `P${owner.id + 1} KO'd P${tank.id + 1}!`;
                  lastKoTimer = 1.4;
                }
              }
            }
            break;
          }
        }
      }

      if (alive) survivingBullets.push(b);
    }

    const finished =
      tanks.some((t) => t.kills >= state.targetKills) ||
      state.activePlayers.length === 1;

    return {
      ...state,
      tanks,
      bullets: survivingBullets,
      sparks,
      nextBulletId,
      elapsed,
      finished,
      koSeq,
      lastKoBanner,
      lastKoTimer,
    };
  },

  computeBotInput(state: TankBattleState, playerId: PlayerId, time: number): GameInput {
    const me = state.tanks.find((t) => t.id === playerId);
    if (!me || !me.alive) return EMPTY_INPUT();

    const targets = state.tanks.filter((t) => t.alive && t.id !== playerId);
    if (targets.length === 0) return EMPTY_INPUT();

    targets.sort((a, b) => dist(me.x, me.y, a.x, a.y) - dist(me.x, me.y, b.x, b.y));
    const target = targets[0];
    const desired = angleTo(me.x, me.y, target.x, target.y);
    const d = dist(me.x, me.y, target.x, target.y);

    // Check if an obstacle blocks the path straight ahead and steer around it
    const lookX = me.x + Math.cos(me.angle) * 28;
    const lookY = me.y + Math.sin(me.angle) * 28;
    const blockedAhead = state.obstacles.some(
      (o) => lookX >= o.x - 10 && lookX <= o.x + o.w + 10 && lookY >= o.y - 10 && lookY <= o.y + o.h + 10
    );

    // Dodge nearby bullet if close
    const nearBullet = state.bullets.find(
      (b) => b.ownerId !== playerId && dist(me.x, me.y, b.x, b.y) < 58
    );

    const orbitOffset = blockedAhead ? (playerId % 2 === 0 ? 1.15 : -1.15) : Math.sin(time * 1.9 + playerId * 2.1) * 0.16;
    const diff = normalizeAngle(desired + orbitOffset - me.angle);

    return {
      ...EMPTY_INPUT(),
      left: diff < -0.14 || Boolean(nearBullet && playerId % 2 === 0),
      right: diff > 0.14 || Boolean(nearBullet && playerId % 2 === 1),
      up: blockedAhead || d > 82,
      action: Math.abs(normalizeAngle(desired - me.angle)) < 0.34 && me.cooldown <= 0.02,
    };
  },

  getHud(state: TankBattleState) {
    return {
      timerText: `FIRST TO ${state.targetKills}`,
      bannerText: state.lastKoBanner,
      entries: state.tanks.map((t) => ({
        playerId: t.id,
        value: `${t.kills}/${state.targetKills}`,
        badge: !t.alive
          ? 'RESPAWN'
          : t.invuln > 0
          ? 'SHIELD'
          : `${Math.round((t.hp / t.maxHp) * 100)}%`,
        alive: t.alive,
        highlight: t.kills >= state.targetKills - 1 && t.kills > 0,
      })),
    };
  },

  getResult(state: TankBattleState): RoundResult | null {
    if (!state.finished) return null;
    const sorted = [...state.tanks].sort((a, b) => {
      if (a.kills !== b.kills) return b.kills - a.kills;
      return b.hp - a.hp;
    });
    const topKills = sorted[0].kills;
    const winners = sorted.filter((t) => t.kills === topKills).map((t) => t.id);

    const stats: Record<number, string> = {};
    for (const t of state.tanks) {
      stats[t.id] = `${t.kills}/${state.targetKills} KO`;
    }

    return {
      winnerIds: winners,
      rankings: sorted.map((t) => t.id),
      summary: winners.length === 1 ? `Reached ${state.targetKills} KOs!` : 'Draw battle!',
      statLabel: 'Score',
      stats,
    };
  },
};
