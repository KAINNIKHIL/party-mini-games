import { PlayerId } from '../types';
import { clamp } from '../games/utils';

export type TouchId = number | string;

export interface Point2D {
  x: number;
  y: number;
}

export interface RectZone {
  playerId: PlayerId;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ActionButtonHitbox {
  playerId: PlayerId;
  cx: number;
  cy: number;
  radius: number;
}

export interface FireStickHitbox {
  playerId: PlayerId;
  cx: number;
  cy: number;
  radius: number;
  maxTravel: number;
}

export interface FloatingJoystickState {
  visible: boolean;
  baseX: number;
  baseY: number;
  knobX: number;
  knobY: number;
  steerX: number;
  steerY: number;
  intensity: number;
  active: boolean;
}

export interface FireStickState {
  active: boolean;
  knobX: number;
  knobY: number;
  aimX: number;
  aimY: number;
  intensity: number;
}

export interface PlayerControlState {
  joystick: FloatingJoystickState;
  fireStick: FireStickState;
  actionPressed: boolean;
}

export interface RouterUpdate {
  states: Record<PlayerId, PlayerControlState>;
  joystickChanged: PlayerId[];
  fireStickChanged: PlayerId[];
  actionChanged: PlayerId[];
}

export interface ActiveTouch {
  id: TouchId;
  x: number;
  y: number;
}

type Assignment =
  | { kind: 'joystick'; playerId: PlayerId; originX: number; originY: number }
  | {
      kind: 'fire_stick';
      playerId: PlayerId;
      cx: number;
      cy: number;
      maxTravel: number;
    }
  | { kind: 'action'; playerId: PlayerId };

const IDLE_JOYSTICK = (): FloatingJoystickState => ({
  visible: false,
  baseX: 0,
  baseY: 0,
  knobX: 0,
  knobY: 0,
  steerX: 0,
  steerY: 0,
  intensity: 0,
  active: false,
});

const IDLE_FIRE_STICK = (): FireStickState => ({
  active: false,
  knobX: 0,
  knobY: 0,
  aimX: 0,
  aimY: 0,
  intensity: 0,
});

const IDLE_PLAYER = (): PlayerControlState => ({
  joystick: IDLE_JOYSTICK(),
  fireStick: IDLE_FIRE_STICK(),
  actionPressed: false,
});

/**
 * Unified, pure multi-touch input router shared by Android/iOS (single responder
 * multi-touch stream) and Web (DOM PointerEvent stream).
 *
 * Each touch/pointer identifier is assigned ONCE on down to one of:
 *   1. a player's fixed 360° FIRING JOYSTICK (Tank Battle), OR
 *   2. a player's ACTION button (other games), OR
 *   3. that player zone's dynamic FLOATING MOVEMENT JOYSTICK.
 *
 * Moving or releasing one touch NEVER cancels, overwrites, or steals another
 * active touch — allowing true simultaneous movement + independent 360° aiming/
 * firing across 1, 2, 3, or 4 human players.
 */
export class MultiTouchInputRouter {
  private readonly maxTravel: number;
  private readonly deadzone: number;
  private readonly hitPadding: number;

  private zones: RectZone[] = [];
  private buttons: ActionButtonHitbox[] = [];
  private fireSticks: FireStickHitbox[] = [];
  private readonly assignments = new Map<TouchId, Assignment>();
  private readonly actionTouchIds = new Map<PlayerId, Set<TouchId>>();
  private readonly joystickTouchId = new Map<PlayerId, TouchId>();
  private readonly fireStickTouchId = new Map<PlayerId, TouchId>();
  private states: Record<PlayerId, PlayerControlState> = {
    0: IDLE_PLAYER(),
    1: IDLE_PLAYER(),
    2: IDLE_PLAYER(),
    3: IDLE_PLAYER(),
  };

  constructor(maxTravel = 44, deadzone = 0.12, hitPadding = 14) {
    this.maxTravel = maxTravel;
    this.deadzone = deadzone;
    this.hitPadding = hitPadding;
  }

  configure(
    zones: RectZone[],
    buttons: ActionButtonHitbox[],
    fireSticks: FireStickHitbox[] = []
  ): void {
    this.zones = zones;
    this.buttons = buttons;
    this.fireSticks = fireSticks;
  }

  getStates(): Record<PlayerId, PlayerControlState> {
    return this.states;
  }

  private emptyUpdate(): RouterUpdate {
    return {
      states: this.states,
      joystickChanged: [],
      fireStickChanged: [],
      actionChanged: [],
    };
  }

  private findFireStickHit(x: number, y: number): FireStickHitbox | null {
    for (const fs of this.fireSticks) {
      const r = fs.radius + this.hitPadding;
      const dx = x - fs.cx;
      const dy = y - fs.cy;
      if (dx * dx + dy * dy <= r * r) {
        return fs;
      }
    }
    return null;
  }

  private findButtonHit(x: number, y: number): ActionButtonHitbox | null {
    for (const btn of this.buttons) {
      const r = btn.radius + this.hitPadding;
      const dx = x - btn.cx;
      const dy = y - btn.cy;
      if (dx * dx + dy * dy <= r * r) {
        return btn;
      }
    }
    return null;
  }

  private findZone(x: number, y: number): RectZone | null {
    for (const z of this.zones) {
      if (x >= z.x && x <= z.x + z.width && y >= z.y && y <= z.y + z.height) {
        return z;
      }
    }
    // Nearest zone fallback (never silently maps an out-of-bounds tap to P0)
    let best: RectZone | null = null;
    let bestDist = Infinity;
    for (const z of this.zones) {
      const cx = clamp(x, z.x, z.x + z.width);
      const cy = clamp(y, z.y, z.y + z.height);
      const d = Math.hypot(x - cx, y - cy);
      if (d < bestDist) {
        bestDist = d;
        best = z;
      }
    }
    return best;
  }

  private computeAim(
    x: number,
    y: number,
    cx: number,
    cy: number,
    maxTravel: number
  ): FireStickState {
    const dx = x - cx;
    const dy = y - cy;
    const dist = Math.hypot(dx, dy);
    const clampedDist = Math.min(dist, maxTravel);
    const scale = dist > 0.001 ? clampedDist / dist : 0;
    const kx = dx * scale;
    const ky = dy * scale;

    const rawMag = maxTravel > 0 ? clamp(clampedDist / maxTravel, 0, 1) : 0;
    const outside = rawMag >= this.deadzone;
    const nx = outside && maxTravel > 0 ? kx / maxTravel : 0;
    const ny = outside && maxTravel > 0 ? ky / maxTravel : 0;
    const intensity = outside
      ? clamp((rawMag - this.deadzone) / (1 - this.deadzone), 0, 1)
      : 0;

    return {
      active: true,
      knobX: kx,
      knobY: ky,
      aimX: nx,
      aimY: ny,
      intensity,
    };
  }

  private ensureActionSet(pid: PlayerId): Set<TouchId> {
    let set = this.actionTouchIds.get(pid);
    if (!set) {
      set = new Set<TouchId>();
      this.actionTouchIds.set(pid, set);
    }
    return set;
  }

  handleStart(touch: ActiveTouch): RouterUpdate {
    const update = this.emptyUpdate();
    if (this.assignments.has(touch.id)) return update;

    // 1. Check fixed firing joystick hitboxes first (Tank Battle)
    const fs = this.findFireStickHit(touch.x, touch.y);
    if (fs) {
      if (this.fireStickTouchId.has(fs.playerId)) {
        return update;
      }
      this.fireStickTouchId.set(fs.playerId, touch.id);
      this.assignments.set(touch.id, {
        kind: 'fire_stick',
        playerId: fs.playerId,
        cx: fs.cx,
        cy: fs.cy,
        maxTravel: fs.maxTravel,
      });
      const nextAim = this.computeAim(touch.x, touch.y, fs.cx, fs.cy, fs.maxTravel);
      this.states = {
        ...this.states,
        [fs.playerId]: {
          ...this.states[fs.playerId],
          fireStick: nextAim,
        },
      };
      update.states = this.states;
      update.fireStickChanged.push(fs.playerId);
      return update;
    }

    // 2. Check action button hitboxes (other games)
    const btn = this.findButtonHit(touch.x, touch.y);
    if (btn) {
      const set = this.ensureActionSet(btn.playerId);
      const wasPressed = set.size > 0;
      set.add(touch.id);
      this.assignments.set(touch.id, { kind: 'action', playerId: btn.playerId });
      if (!wasPressed) {
        this.states = {
          ...this.states,
          [btn.playerId]: {
            ...this.states[btn.playerId],
            actionPressed: true,
          },
        };
        update.states = this.states;
        update.actionChanged.push(btn.playerId);
      }
      return update;
    }

    // 3. Otherwise assign touch to that player zone's dynamic floating movement joystick
    const zone = this.findZone(touch.x, touch.y);
    if (!zone) return update;

    if (this.joystickTouchId.has(zone.playerId)) {
      return update;
    }

    this.joystickTouchId.set(zone.playerId, touch.id);
    this.assignments.set(touch.id, {
      kind: 'joystick',
      playerId: zone.playerId,
      originX: touch.x,
      originY: touch.y,
    });

    this.states = {
      ...this.states,
      [zone.playerId]: {
        ...this.states[zone.playerId],
        joystick: {
          visible: true,
          baseX: touch.x,
          baseY: touch.y,
          knobX: 0,
          knobY: 0,
          steerX: 0,
          steerY: 0,
          intensity: 0,
          active: true,
        },
      },
    };
    update.states = this.states;
    update.joystickChanged.push(zone.playerId);
    return update;
  }

  handleMove(touches: ActiveTouch[]): RouterUpdate {
    const update = this.emptyUpdate();
    const joyChanged = new Set<PlayerId>();
    const fireChanged = new Set<PlayerId>();

    for (const touch of touches) {
      const assign = this.assignments.get(touch.id);
      if (!assign) continue;

      if (assign.kind === 'joystick') {
        const dx = touch.x - assign.originX;
        const dy = touch.y - assign.originY;
        const dist = Math.hypot(dx, dy);
        const clampedDist = Math.min(dist, this.maxTravel);
        const scale = dist > 0.001 ? clampedDist / dist : 0;
        const kx = dx * scale;
        const ky = dy * scale;

        const rawMag = this.maxTravel > 0 ? clamp(clampedDist / this.maxTravel, 0, 1) : 0;
        const outside = rawMag >= this.deadzone;
        const nx = outside && this.maxTravel > 0 ? kx / this.maxTravel : 0;
        const ny = outside && this.maxTravel > 0 ? ky / this.maxTravel : 0;
        const intensity = outside
          ? clamp((rawMag - this.deadzone) / (1 - this.deadzone), 0, 1)
          : 0;

        this.states = {
          ...this.states,
          [assign.playerId]: {
            ...this.states[assign.playerId],
            joystick: {
              visible: true,
              baseX: assign.originX,
              baseY: assign.originY,
              knobX: kx,
              knobY: ky,
              steerX: nx,
              steerY: ny,
              intensity,
              active: true,
            },
          },
        };
        joyChanged.add(assign.playerId);
      } else if (assign.kind === 'fire_stick') {
        const nextAim = this.computeAim(
          touch.x,
          touch.y,
          assign.cx,
          assign.cy,
          assign.maxTravel
        );
        this.states = {
          ...this.states,
          [assign.playerId]: {
            ...this.states[assign.playerId],
            fireStick: nextAim,
          },
        };
        fireChanged.add(assign.playerId);
      }
    }

    if (joyChanged.size > 0 || fireChanged.size > 0) {
      update.states = this.states;
      update.joystickChanged = Array.from(joyChanged);
      update.fireStickChanged = Array.from(fireChanged);
    }
    return update;
  }

  handleEnd(touchIds: TouchId[]): RouterUpdate {
    const update = this.emptyUpdate();
    const joyChanged = new Set<PlayerId>();
    const fireChanged = new Set<PlayerId>();
    const actChanged = new Set<PlayerId>();

    for (const id of touchIds) {
      const assign = this.assignments.get(id);
      if (!assign) continue;
      this.assignments.delete(id);

      if (assign.kind === 'joystick') {
        if (this.joystickTouchId.get(assign.playerId) === id) {
          this.joystickTouchId.delete(assign.playerId);
          this.states = {
            ...this.states,
            [assign.playerId]: {
              ...this.states[assign.playerId],
              joystick: IDLE_JOYSTICK(),
            },
          };
          joyChanged.add(assign.playerId);
        }
      } else if (assign.kind === 'fire_stick') {
        if (this.fireStickTouchId.get(assign.playerId) === id) {
          this.fireStickTouchId.delete(assign.playerId);
          this.states = {
            ...this.states,
            [assign.playerId]: {
              ...this.states[assign.playerId],
              fireStick: IDLE_FIRE_STICK(),
            },
          };
          fireChanged.add(assign.playerId);
        }
      } else {
        const set = this.actionTouchIds.get(assign.playerId);
        if (set) {
          set.delete(id);
          if (set.size === 0 && this.states[assign.playerId].actionPressed) {
            this.states = {
              ...this.states,
              [assign.playerId]: {
                ...this.states[assign.playerId],
                actionPressed: false,
              },
            };
            actChanged.add(assign.playerId);
          }
        }
      }
    }

    update.states = this.states;
    update.joystickChanged = Array.from(joyChanged);
    update.fireStickChanged = Array.from(fireChanged);
    update.actionChanged = Array.from(actChanged);
    return update;
  }

  syncLiveTouches(liveIds: Set<TouchId>): RouterUpdate {
    const stale: TouchId[] = [];
    for (const id of this.assignments.keys()) {
      if (!liveIds.has(id)) stale.push(id);
    }
    return stale.length > 0 ? this.handleEnd(stale) : this.emptyUpdate();
  }

  reset(): RouterUpdate {
    const joyChanged: PlayerId[] = [];
    const fireChanged: PlayerId[] = [];
    const actChanged: PlayerId[] = [];

    for (const pid of [0, 1, 2, 3] as PlayerId[]) {
      if (this.states[pid].joystick.active || this.states[pid].joystick.visible) {
        joyChanged.push(pid);
      }
      if (this.states[pid].fireStick.active) {
        fireChanged.push(pid);
      }
      if (this.states[pid].actionPressed) {
        actChanged.push(pid);
      }
    }

    this.assignments.clear();
    this.joystickTouchId.clear();
    this.fireStickTouchId.clear();
    this.actionTouchIds.clear();
    this.states = {
      0: IDLE_PLAYER(),
      1: IDLE_PLAYER(),
      2: IDLE_PLAYER(),
      3: IDLE_PLAYER(),
    };

    return {
      states: this.states,
      joystickChanged: joyChanged,
      fireStickChanged: fireChanged,
      actionChanged: actChanged,
    };
  }
}

export class JoystickTouchTracker {
  private readonly router: MultiTouchInputRouter;
  private activeId: TouchId | null = null;

  constructor(deadzone = 0.14) {
    this.router = new MultiTouchInputRouter(30, deadzone, 0);
  }

  getActiveId(): TouchId | null {
    return this.activeId;
  }

  start(
    id: TouchId,
    localX: number,
    localY: number,
    pageX: number,
    pageY: number,
    zoneWidth: number,
    zoneHeight: number,
    radius: number
  ) {
    const pad = radius * 0.55;
    const baseX = clamp(localX, pad, Math.max(pad, zoneWidth - pad));
    const baseY = clamp(localY, pad, Math.max(pad, zoneHeight - pad));
    this.router.configure([{ playerId: 0, x: 0, y: 0, width: 10000, height: 10000 }], []);
    const res = this.router.handleStart({ id, x: pageX, y: pageY });
    if (res.joystickChanged.length === 0) return null;
    this.activeId = id;
    return { ...res.states[0].joystick, baseX, baseY };
  }

  move(id: TouchId, pageX: number, pageY: number, maxTravel: number, rotated: boolean) {
    if (this.activeId !== id) return null;
    const r = new MultiTouchInputRouter(maxTravel, 0.14, 0);
    r.configure([{ playerId: 0, x: 0, y: 0, width: 10000, height: 10000 }], []);
    const snap = this.router.handleMove([{ id, x: pageX, y: pageY }]).states[0].joystick;
    const flip = rotated ? -1 : 1;
    void r;
    return { ...snap, knobX: snap.knobX * flip, knobY: snap.knobY * flip };
  }

  end(id: TouchId) {
    if (this.activeId !== id) return null;
    this.activeId = null;
    return this.router.handleEnd([id]).states[0].joystick;
  }

  reset() {
    this.activeId = null;
    return this.router.reset().states[0].joystick;
  }
}

export class ActionButtonTouchTracker {
  private readonly activeIds = new Set<TouchId>();

  get isPressed(): boolean {
    return this.activeIds.size > 0;
  }

  press(id: TouchId) {
    const was = this.activeIds.size > 0;
    this.activeIds.add(id);
    const now = this.activeIds.size > 0;
    return { pressed: now, changed: now !== was };
  }

  release(id: TouchId) {
    const was = this.activeIds.size > 0;
    this.activeIds.delete(id);
    const now = this.activeIds.size > 0;
    return { pressed: now, changed: now !== was };
  }

  reset() {
    const was = this.activeIds.size > 0;
    this.activeIds.clear();
    return { pressed: false, changed: was };
  }
}
