import { EMPTY_INPUT, GameConfig, GameEngine, GameInput, PlayerId, RoundResult } from '../types';
import { ARENA_HALF, angleTo, clamp, dist, normalizeAngle } from './utils';

export interface RaceCar {
  id: PlayerId;
  x: number;
  y: number;
  vx: number;
  vy: number;
  angle: number;
  lap: number;
  checkpoint: number; // 0..3
  progress: number;
  turbo: number;
  /** Smooth progressive boost level (0..1) while holding Boost/Dash */
  boostCharge: number;
  boosting: boolean;
  finished: boolean;
  finishTime: number | null;
}

export interface RacingState {
  activePlayers: PlayerId[];
  cars: RaceCar[];
  totalLaps: number;
  elapsed: number;
  finished: boolean;
  boostPads: { x: number; y: number; r: number }[];
}

// Stadium oval track centered at (200, 200)
export const TRACK_RX = 132;
export const TRACK_RY = 112;
export const TRACK_HALF_WIDTH = 42;
const TOTAL_LAPS = 3;

const BOOST_PADS = [
  { x: 200, y: 200 - TRACK_RY, r: 16 },
  { x: 200, y: 200 + TRACK_RY, r: 16 },
];

function trackRadiusFactor(x: number, y: number): number {
  const dx = (x - ARENA_HALF) / TRACK_RX;
  const dy = (y - ARENA_HALF) / TRACK_RY;
  return Math.sqrt(dx * dx + dy * dy);
}

function trackAngle(x: number, y: number): number {
  return Math.atan2((y - ARENA_HALF) / TRACK_RY, (x - ARENA_HALF) / TRACK_RX);
}

export const miniRacingEngine: GameEngine<RacingState> = {
  id: 'mini_racing',

  createInitialState(config: GameConfig): RacingState {
    const cars: RaceCar[] = config.activePlayers.map((id, idx) => {
      const row = Math.floor(idx / 2);
      const col = idx % 2;
      const laneOffset = col === 0 ? -15 : 15;
      const x = ARENA_HALF - 18 - row * 24;
      const y = ARENA_HALF + TRACK_RY + laneOffset;
      return {
        id,
        x,
        y,
        vx: 0,
        vy: 0,
        angle: 0, // Moving clockwise along bottom edge -> wait, bottom goes right (0 rad) = counter-clockwise
        lap: 1,
        checkpoint: 0,
        progress: 0,
        turbo: 100,
        boostCharge: 0,
        boosting: false,
        finished: false,
        finishTime: null,
      };
    });

    return {
      activePlayers: [...config.activePlayers],
      cars,
      totalLaps: TOTAL_LAPS,
      elapsed: 0,
      finished: false,
      boostPads: BOOST_PADS,
    };
  },

  step(state: RacingState, dt: number, inputs: Record<PlayerId, GameInput>): RacingState {
    if (state.finished) return state;
    const elapsed = state.elapsed + dt;
    const cars = state.cars.map((c) => ({ ...c }));

    for (const car of cars) {
      if (car.finished) {
        car.vx *= Math.pow(0.15, dt);
        car.vy *= Math.pow(0.15, dt);
        car.x += car.vx * dt;
        car.y += car.vy * dt;
        continue;
      }

      const inp = inputs[car.id] ?? EMPTY_INPUT();
      const stickMag = inp.stickActive ? Math.hypot(inp.steerX, inp.steerY) : 0;
      if (stickMag > 0.14) {
        // Forgiving analog steering: soft response curve for small thumb nudges
        const desired = Math.atan2(inp.steerY, inp.steerX);
        const diff = normalizeAngle(desired - car.angle);
        const smoothGain = Math.min(1, stickMag * 1.15);
        const turnRate = clamp(diff * 4.4, -3.1, 3.1) * smoothGain;
        car.angle = normalizeAngle(car.angle + turnRate * dt);
      } else {
        const turn = (inp.right ? 1 : 0) - (inp.left ? 1 : 0);
        car.angle = normalizeAngle(car.angle + turn * 2.9 * dt);
      }

      const rf = trackRadiusFactor(car.x, car.y);
      const offTrack = rf < 0.66 || rf > 1.34;

      const wantBoost = (inp.action || inp.tap) && car.turbo > 4;
      car.boosting = wantBoost;
      if (wantBoost) {
        // Progressively increase boost power while button remains held (0 -> 1)
        car.boostCharge = clamp(car.boostCharge + 1.45 * dt, 0, 1);
        car.turbo = Math.max(0, car.turbo - 34 * dt);
      } else {
        // Smoothly decay boost back to normal speed on release (no accumulation bugs!)
        car.boostCharge = Math.max(0, car.boostCharge - 1.85 * dt);
        car.turbo = Math.min(100, car.turbo + 22 * dt);
      }

      // Base speed + progressive boost bonus (controlled max speed)
      const baseSpeed = offTrack ? 92 : 136;
      const boostBonus = 92 * car.boostCharge; // up to +92 px/s progressive dash!
      let targetSpeed = baseSpeed + boostBonus;
      if (inp.up) targetSpeed += 12;

      // Boost pad check (smooth extra push, capped cleanly)
      for (const pad of state.boostPads) {
        if (dist(car.x, car.y, pad.x, pad.y) < pad.r + 10) {
          targetSpeed += 48;
          car.turbo = Math.min(100, car.turbo + 30 * dt);
        }
      }
      targetSpeed = Math.min(targetSpeed, 248);

      // Current velocity decomposed into forward/lateral components
      const fwdX = Math.cos(car.angle);
      const fwdY = Math.sin(car.angle);
      const rightX = -fwdY;
      const rightY = fwdX;
      const fwdSpeed = car.vx * fwdX + car.vy * fwdY;
      const latSpeed = car.vx * rightX + car.vy * rightY;

      // Smooth acceleration while boosting and smooth deceleration when released
      const accelRate = targetSpeed > fwdSpeed ? (wantBoost ? 3.8 : 2.8) : 2.6;
      const nextFwd = clamp(
        fwdSpeed + (targetSpeed - fwdSpeed) * clamp(accelRate * dt, 0, 1),
        0,
        248
      );
      // High lateral grip prevents excessive sliding and spinning
      const nextLat = latSpeed * Math.pow(0.008, dt);

      car.vx = fwdX * nextFwd + rightX * nextLat;
      car.vy = fwdY * nextFwd + rightY * nextLat;

      car.x = clamp(car.x + car.vx * dt, 18, 382);
      car.y = clamp(car.y + car.vy * dt, 18, 382);

      // Forgiving grass guardrails gently guide cars along the oval instead of hard bouncing
      const newRf = trackRadiusFactor(car.x, car.y);
      if (newRf > 1.4 || newRf < 0.6) {
        const clampedRf = clamp(newRf, 0.6, 1.4);
        const ang = trackAngle(car.x, car.y);
        car.x = ARENA_HALF + Math.cos(ang) * TRACK_RX * clampedRf;
        car.y = ARENA_HALF + Math.sin(ang) * TRACK_RY * clampedRf;
        const tangentAng = normalizeAngle(ang - Math.PI * 0.5);
        const angleErr = normalizeAngle(tangentAng - car.angle);
        car.angle = normalizeAngle(car.angle + angleErr * clamp(3.5 * dt, 0, 0.25));
        car.vx *= 0.92;
        car.vy *= 0.92;
      }

      // Checkpoints CCW starting from bottom (angle ~ PI/2)
      const ang = trackAngle(car.x, car.y); // -PI..PI
      // Convert to 0..1 progress starting at bottom (PI/2) moving CCW (decreasing angle)
      const raw = (Math.PI * 0.5 - ang) / (Math.PI * 2);
      const norm = ((raw % 1) + 1) % 1;
      const sector = Math.floor(norm * 4); // 0,1,2,3

      if (sector === (car.checkpoint + 1) % 4) {
        if (car.checkpoint === 3 && sector === 0) {
          car.lap += 1;
          if (car.lap > state.totalLaps) {
            car.lap = state.totalLaps;
            car.finished = true;
            car.finishTime = elapsed;
          }
        }
        car.checkpoint = sector;
      }
      car.progress = car.finished
        ? state.totalLaps + 1
        : car.lap - 1 + norm;
    }

    // Car-to-car bumps
    for (let i = 0; i < cars.length; i++) {
      for (let j = i + 1; j < cars.length; j++) {
        const a = cars[i];
        const b = cars[j];
        const d = dist(a.x, a.y, b.x, b.y);
        if (d < 20 && d > 0.001) {
          const nx = (b.x - a.x) / d;
          const ny = (b.y - a.y) / d;
          const push = (20 - d) * 0.5;
          a.x -= nx * push;
          a.y -= ny * push;
          b.x += nx * push;
          b.y += ny * push;
        }
      }
    }

    const finishedCars = cars.filter((c) => c.finished);
    const finished = finishedCars.length >= 1;

    return {
      ...state,
      cars,
      elapsed,
      finished,
    };
  },

  computeBotInput(state: RacingState, playerId: PlayerId): GameInput {
    const me = state.cars.find((c) => c.id === playerId);
    if (!me || me.finished) return EMPTY_INPUT();

    const ang = trackAngle(me.x, me.y);
    const targetAng = ang - 0.34;
    const laneR = 0.92 + (playerId % 2) * 0.14;
    const tx = ARENA_HALF + Math.cos(targetAng) * TRACK_RX * laneR;
    const ty = ARENA_HALF + Math.sin(targetAng) * TRACK_RY * laneR;
    const desired = angleTo(me.x, me.y, tx, ty);
    const diff = normalizeAngle(desired - me.angle);

    return {
      ...EMPTY_INPUT(),
      left: diff < -0.1,
      right: diff > 0.1,
      up: true,
      action: Math.abs(diff) < 0.25 && me.turbo > 55,
    };
  },

  getHud(state: RacingState) {
    const sorted = [...state.cars].sort((a, b) => b.progress - a.progress);
    const posMap: Record<number, number> = {};
    sorted.forEach((c, i) => (posMap[c.id] = i + 1));

    return {
      timerText: `${state.totalLaps} LAPS`,
      entries: state.cars.map((c) => ({
        playerId: c.id,
        value: c.finished ? 'FIN!' : `L${c.lap}/${state.totalLaps}`,
        badge: `#${posMap[c.id]}`,
        alive: true,
        highlight: posMap[c.id] === 1,
      })),
    };
  },

  getResult(state: RacingState): RoundResult | null {
    if (!state.finished) return null;
    const sorted = [...state.cars].sort((a, b) => {
      if (a.finished && b.finished) return (a.finishTime ?? 999) - (b.finishTime ?? 999);
      if (a.finished !== b.finished) return a.finished ? -1 : 1;
      return b.progress - a.progress;
    });
    const winner = sorted[0];
    const stats: Record<number, string> = {};
    for (const c of state.cars) {
      stats[c.id] = c.finished
        ? `${c.finishTime?.toFixed(1)}s`
        : `Lap ${c.lap}/${state.totalLaps}`;
    }

    return {
      winnerIds: [winner.id],
      rankings: sorted.map((c) => c.id),
      summary: 'Checkered flag!',
      statLabel: 'Finish',
      stats,
    };
  },
};
