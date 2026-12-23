import { ControlScheme, PlayerId } from '../types';
import { ActionButtonHitbox, FireStickHitbox, RectZone } from './multitouch';

export interface ComputedLayout {
  zones: RectZone[];
  buttons: ActionButtonHitbox[];
  fireSticks: FireStickHitbox[];
  rotatedMap: Record<number, boolean>;
}

/**
 * Canonical player-side configuration — SINGLE source of truth used by BOTH
 * the floating joystick zone AND the Dash/Boost/Fire button so they can NEVER
 * drift onto opposite sides in Human-vs-Bot or local multiplayer modes.
 *
 * Matches arena spawn corners across Tank Battle, Bomb Tag, Light Cycles, Sumo Push:
 *   P0 (Red)    -> bottom / left
 *   P1 (Blue)   -> top / right
 *   P2 (Gold)   -> top / left
 *   P3 (Mint)   -> bottom / right
 */
const PLAYER_SIDE_CONFIG: Record<
  PlayerId,
  { vertical: 'top' | 'bottom'; horizontal: 'left' | 'right' }
> = {
  0: { vertical: 'bottom', horizontal: 'left' },
  1: { vertical: 'top', horizontal: 'right' },
  2: { vertical: 'top', horizontal: 'left' },
  3: { vertical: 'bottom', horizontal: 'right' },
};

function placeControlInZone(
  zone: RectZone,
  horizontal: 'left' | 'right',
  vertical: 'top' | 'bottom',
  controlRadius: number
): { cx: number; cy: number } {
  const insetX = Math.min(controlRadius + 16, zone.width * 0.45);
  const insetY = Math.min(controlRadius + 16, zone.height * 0.45);
  const cx = horizontal === 'left' ? zone.x + insetX : zone.x + zone.width - insetX;
  const cy = vertical === 'top' ? zone.y + insetY : zone.y + zone.height - insetY;
  return { cx, cy };
}

export function computeControlsLayout(
  width: number,
  height: number,
  humanPlayers: PlayerId[],
  scheme: ControlScheme
): ComputedLayout {
  const zones: RectZone[] = [];
  const buttons: ActionButtonHitbox[] = [];
  const fireSticks: FireStickHitbox[] = [];
  const rotatedMap: Record<number, boolean> = {};

  const sortedIds = [...humanPlayers].sort((a, b) => a - b);
  if (width <= 0 || height <= 0 || sortedIds.length === 0) {
    return { zones, buttons, fireSticks, rotatedMap };
  }

  // Tank Battle uses fixed 360° fireStick; Falling Floor (move_only) uses pure movement;
  // Air Hockey (paddle_lr) gets powerful SLAP button; others get DASH/BOOST button.
  const useFireStick = scheme === 'turn_fire';
  const hasActionButton = scheme !== 'move_only' && !useFireStick;
  const compact = sortedIds.length >= 3;
  const controlRadius = useFireStick ? (compact ? 42 : 52) : compact ? 32 : 38;
  const maxTravel = Math.round(controlRadius * 0.72);

  const attachControl = (
    zone: RectZone,
    horizontal: 'left' | 'right',
    vertical: 'top' | 'bottom'
  ) => {
    if (!useFireStick && !hasActionButton) return;
    const { cx, cy } = placeControlInZone(zone, horizontal, vertical, controlRadius);
    if (useFireStick) {
      fireSticks.push({ playerId: zone.playerId, cx, cy, radius: controlRadius, maxTravel });
    } else {
      buttons.push({ playerId: zone.playerId, cx, cy, radius: controlRadius });
    }
  };

  const halfW = width / 2;
  const halfH = height / 2;

  // 1P Human vs Bot (or Online single player):
  // Anchor BOTH the joystick zone AND Dash/Boost/Fire button strictly to the
  // chosen player's canonical side (e.g. Blue = Top-Right, Gold = Top-Left,
  // Red = Bottom-Left, Mint = Bottom-Right).
  if (sortedIds.length === 1) {
    const pid = sortedIds[0];
    const side = PLAYER_SIDE_CONFIG[pid];
    const zone: RectZone = {
      playerId: pid,
      x: 0,
      y: side.vertical === 'top' ? 0 : halfH * 0.65,
      width,
      height: side.vertical === 'top' ? halfH * 1.35 : height - halfH * 0.65,
    };
    zones.push(zone);
    attachControl(zone, side.horizontal, side.vertical);
    // Keep upright in 1P solo mode so a single player holds the phone normally
    rotatedMap[pid] = false;
    return { zones, buttons, fireSticks, rotatedMap };
  }

  // 2P: each player gets their half derived from PLAYER_SIDE_CONFIG (opposite sides if same vertical)
  if (sortedIds.length === 2) {
    const [pA, pB] = sortedIds;
    const sameVert = PLAYER_SIDE_CONFIG[pA].vertical === PLAYER_SIDE_CONFIG[pB].vertical;
    const assignments: { pid: PlayerId; vertical: 'top' | 'bottom'; horizontal: 'left' | 'right' }[] =
      sameVert
        ? [
            { pid: pA, vertical: 'bottom', horizontal: PLAYER_SIDE_CONFIG[pA].horizontal },
            { pid: pB, vertical: 'top', horizontal: PLAYER_SIDE_CONFIG[pB].horizontal },
          ]
        : [
            { pid: pA, vertical: PLAYER_SIDE_CONFIG[pA].vertical, horizontal: PLAYER_SIDE_CONFIG[pA].horizontal },
            { pid: pB, vertical: PLAYER_SIDE_CONFIG[pB].vertical, horizontal: PLAYER_SIDE_CONFIG[pB].horizontal },
          ];

    for (const a of assignments) {
      const zone: RectZone = {
        playerId: a.pid,
        x: 0,
        y: a.vertical === 'top' ? 0 : halfH,
        width,
        height: halfH,
      };
      zones.push(zone);
      attachControl(zone, a.horizontal, a.vertical);
      rotatedMap[a.pid] = a.vertical === 'top';
    }
    return { zones, buttons, fireSticks, rotatedMap };
  }

  // 3P / 4P: canonical quadrants matching exact tank/character spawn corners
  const hasBottomRight = sortedIds.includes(3);
  for (const pid of sortedIds) {
    const side = PLAYER_SIDE_CONFIG[pid];
    let zone: RectZone;
    if (pid === 0 && !hasBottomRight) {
      // 3P mode: P0 Red owns the entire bottom half (no unmapped dead quadrant)
      zone = { playerId: pid, x: 0, y: halfH, width, height: halfH };
    } else {
      zone = {
        playerId: pid,
        x: side.horizontal === 'left' ? 0 : halfW,
        y: side.vertical === 'top' ? 0 : halfH,
        width: halfW,
        height: halfH,
      };
    }
    zones.push(zone);
    attachControl(zone, side.horizontal, side.vertical);
    rotatedMap[pid] = side.vertical === 'top';
  }

  return { zones, buttons, fireSticks, rotatedMap };
}
