import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  GestureResponderEvent,
  LayoutChangeEvent,
  Platform,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { ControlScheme, GameId, PlayerId } from '../types';
import { PLAYERS, THEME } from '../theme';
import { tapHaptic } from './SoundFeedback';
import {
  ActiveTouch,
  MultiTouchInputRouter,
  PlayerControlState,
  RouterUpdate,
  TouchId,
} from './multitouch';
import { computeControlsLayout } from './controlsLayout';

interface Props {
  humanPlayers: PlayerId[];
  scheme: ControlScheme;
  gameId?: GameId;
  disabled?: boolean;
  onJoystickChange: (
    playerId: PlayerId,
    steerX: number,
    steerY: number,
    active: boolean
  ) => void;
  onAimChange?: (
    playerId: PlayerId,
    aimX: number,
    aimY: number,
    active: boolean
  ) => void;
  onActionChange: (playerId: PlayerId, pressed: boolean) => void;
  children?: React.ReactNode;
}

const MOVE_STICK_SIZE = 104;
const MOVE_STICK_RADIUS = MOVE_STICK_SIZE / 2;
const MOVE_KNOB_SIZE = 44;
const MOVE_KNOB_RADIUS = MOVE_KNOB_SIZE / 2;
const MOVE_MAX_TRAVEL = 44;

function getActionLabel(scheme: ControlScheme, gameId?: GameId): string {
  if (gameId === 'mini_football') return 'SHOOT';
  if (scheme === 'turn_fire') return 'FIRE';
  if (scheme === 'paddle_lr') return 'SLAP';
  if (scheme === 'turn_only') return 'BOOST';
  return 'DASH';
}

/**
 * Full-screen unified multi-touch gameplay input surface.
 *
 * - Tank Battle (`turn_fire`): Dynamic floating movement joystick anywhere in the
 *   player's zone + a dedicated FIXED 360° firing joystick in the corner.
 * - Other action games: Dynamic floating movement joystick + round action button.
 * - Android/iOS: Single responder View demultiplexing all fingers by `identifier`.
 * - Web: Real DOM pointerdown/move/up/cancel listeners via ref + setPointerCapture.
 */
export function FullScreenControlsOverlay({
  humanPlayers,
  scheme,
  gameId,
  disabled = false,
  onJoystickChange,
  onAimChange,
  onActionChange,
  children,
}: Props) {
  const useFireStick = scheme === 'turn_fire';
  const hostRef = useRef<View | null>(null);
  const windowOffsetRef = useRef<{ x: number; y: number; measured: boolean }>({
    x: 0,
    y: 0,
    measured: false,
  });
  const [size, setSize] = useState({ width: 0, height: 0 });

  const routerRef = useRef(new MultiTouchInputRouter(MOVE_MAX_TRAVEL, 0.12, 14));
  const [controlStates, setControlStates] = useState<Record<PlayerId, PlayerControlState>>(
    () => routerRef.current.getStates()
  );

  const onJoystickRef = useRef(onJoystickChange);
  onJoystickRef.current = onJoystickChange;
  const onAimRef = useRef(onAimChange);
  onAimRef.current = onAimChange;
  const onActionRef = useRef(onActionChange);
  onActionRef.current = onActionChange;
  const disabledRef = useRef(disabled);
  disabledRef.current = disabled;

  const layoutConfig = useMemo(
    () => computeControlsLayout(size.width, size.height, humanPlayers, scheme),
    [size.width, size.height, humanPlayers, scheme]
  );

  useEffect(() => {
    routerRef.current.configure(
      layoutConfig.zones,
      layoutConfig.buttons,
      layoutConfig.fireSticks
    );
  }, [layoutConfig]);

  const emitUpdate = (upd: RouterUpdate) => {
    if (
      upd.joystickChanged.length === 0 &&
      upd.fireStickChanged.length === 0 &&
      upd.actionChanged.length === 0
    ) {
      return;
    }
    setControlStates(upd.states);

    for (const pid of upd.joystickChanged) {
      const j = upd.states[pid].joystick;
      onJoystickRef.current(pid, j.steerX, j.steerY, j.active);
    }
    for (const pid of upd.fireStickChanged) {
      const fs = upd.states[pid].fireStick;
      onAimRef.current?.(pid, fs.aimX, fs.aimY, fs.active);
    }
    for (const pid of upd.actionChanged) {
      const pressed = upd.states[pid].actionPressed;
      if (pressed) tapHaptic('medium');
      onActionRef.current(pid, pressed);
    }
  };

  const resetAll = () => {
    emitUpdate(routerRef.current.reset());
  };

  useEffect(() => {
    if (disabled) {
      resetAll();
    }
  }, [disabled]);

  useEffect(() => {
    return () => {
      const upd = routerRef.current.reset();
      for (const pid of upd.joystickChanged) {
        onJoystickRef.current(pid, 0, 0, false);
      }
      for (const pid of upd.fireStickChanged) {
        onAimRef.current?.(pid, 0, 0, false);
      }
      for (const pid of upd.actionChanged) {
        onActionRef.current(pid, false);
      }
    };
  }, []);

  const refreshWindowOffset = () => {
    if (Platform.OS === 'web') return;
    try {
      (hostRef.current as unknown as {
        measureInWindow?: (cb: (x: number, y: number, w: number, h: number) => void) => void;
      })?.measureInWindow?.((wx, wy, w, h) => {
        windowOffsetRef.current = { x: wx, y: wy, measured: true };
        if (w > 0 && h > 0) {
          setSize((prev) =>
            Math.abs(prev.width - w) > 0.5 || Math.abs(prev.height - h) > 0.5
              ? { width: w, height: h }
              : prev
          );
        }
      });
    } catch {
      // ignore fallback
    }
  };

  const handleLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    setSize({ width, height });
    refreshWindowOffset();
  };

  const toLocalNative = (t: {
    identifier: TouchId;
    pageX: number;
    pageY: number;
    locationX?: number;
    locationY?: number;
  }): ActiveTouch => {
    if (windowOffsetRef.current.measured && Number.isFinite(t.pageX) && Number.isFinite(t.pageY)) {
      return {
        id: t.identifier,
        x: t.pageX - windowOffsetRef.current.x,
        y: t.pageY - windowOffsetRef.current.y,
      };
    }
    return {
      id: t.identifier,
      x: t.locationX ?? 0,
      y: t.locationY ?? 0,
    };
  };

  // Web: real DOM pointer listeners for true multi-pointer capture
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const node = hostRef.current as unknown as HTMLElement | null;
    if (!node || typeof node.addEventListener !== 'function') return;

    const getLocal = (e: PointerEvent): ActiveTouch => {
      const rect = node.getBoundingClientRect();
      return {
        id: e.pointerId,
        x: e.clientX - rect.left,
        y: e.clientY - rect.top,
      };
    };

    const onDown = (e: PointerEvent) => {
      if (disabledRef.current) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      e.preventDefault();
      try {
        node.setPointerCapture(e.pointerId);
      } catch {
        // ignore
      }
      const upd = routerRef.current.handleStart(getLocal(e));
      if (upd.joystickChanged.length > 0 || upd.fireStickChanged.length > 0) {
        tapHaptic('light');
      }
      emitUpdate(upd);
    };

    const onMove = (e: PointerEvent) => {
      if (disabledRef.current) return;
      const upd = routerRef.current.handleMove([getLocal(e)]);
      if (upd.joystickChanged.length > 0 || upd.fireStickChanged.length > 0) {
        e.preventDefault();
        emitUpdate(upd);
      }
    };

    const onUp = (e: PointerEvent) => {
      try {
        if (node.hasPointerCapture(e.pointerId)) {
          node.releasePointerCapture(e.pointerId);
        }
      } catch {
        // ignore
      }
      emitUpdate(routerRef.current.handleEnd([e.pointerId]));
    };

    const onBlur = () => resetAll();

    node.addEventListener('pointerdown', onDown, { passive: false });
    node.addEventListener('pointermove', onMove, { passive: false });
    node.addEventListener('pointerup', onUp);
    node.addEventListener('pointercancel', onUp);
    window.addEventListener('blur', onBlur);

    return () => {
      node.removeEventListener('pointerdown', onDown);
      node.removeEventListener('pointermove', onMove);
      node.removeEventListener('pointerup', onUp);
      node.removeEventListener('pointercancel', onUp);
      window.removeEventListener('blur', onBlur);
    };
  }, []);

  // Native (Android & iOS): unified responder stream with per-touch ID demuxing
  const nativeResponderProps =
    Platform.OS === 'web'
      ? {}
      : {
          onStartShouldSetResponder: () => !disabledRef.current,
          onMoveShouldSetResponder: () => !disabledRef.current,
          onResponderTerminationRequest: () => false,
          onResponderGrant: (evt: GestureResponderEvent) => {
            if (disabledRef.current) return;
            refreshWindowOffset();
            const list = evt.nativeEvent.changedTouches?.length
              ? evt.nativeEvent.changedTouches
              : [evt.nativeEvent];
            for (const t of list) {
              const upd = routerRef.current.handleStart(toLocalNative(t));
              if (upd.joystickChanged.length > 0 || upd.fireStickChanged.length > 0) {
                tapHaptic('light');
              }
              emitUpdate(upd);
            }
          },
          onResponderMove: (evt: GestureResponderEvent) => {
            if (disabledRef.current) return;
            const changedList = evt.nativeEvent.changedTouches ?? [];
            const activeList = evt.nativeEvent.touches?.length
              ? evt.nativeEvent.touches
              : changedList;
            const liveIds = new Set<TouchId>(activeList.map((t) => t.identifier));

            for (const t of changedList) {
              if (!liveIds.has(t.identifier)) continue;
              const upd = routerRef.current.handleStart(toLocalNative(t));
              if (upd.joystickChanged.length > 0 || upd.fireStickChanged.length > 0) {
                tapHaptic('light');
              }
              emitUpdate(upd);
            }

            if (activeList.length > 0) {
              emitUpdate(routerRef.current.handleMove(activeList.map(toLocalNative)));
            }
            emitUpdate(routerRef.current.syncLiveTouches(liveIds));
          },
          onResponderRelease: (evt: GestureResponderEvent) => {
            const changed = evt.nativeEvent.changedTouches?.length
              ? evt.nativeEvent.changedTouches
              : [evt.nativeEvent];
            emitUpdate(routerRef.current.handleEnd(changed.map((t) => t.identifier)));

            const remaining = evt.nativeEvent.touches ?? [];
            if (remaining.length === 0) {
              resetAll();
            } else {
              const liveIds = new Set<TouchId>(remaining.map((t) => t.identifier));
              emitUpdate(routerRef.current.syncLiveTouches(liveIds));
            }
          },
          onResponderTerminate: () => {
            resetAll();
          },
        };

  const actionLabel = getActionLabel(scheme, gameId);
  const webTouchStyle =
    Platform.OS === 'web'
      ? ({ touchAction: 'none', userSelect: 'none', WebkitUserSelect: 'none' } as object)
      : undefined;

  return (
    <View
      ref={hostRef}
      onLayout={handleLayout}
      {...nativeResponderProps}
      style={[styles.overlay, webTouchStyle]}
    >
      {/* Non-interactive game arena behind floating controls */}
      <View pointerEvents="none" style={styles.contentLayer}>
        {children}
      </View>

      {/* Zone dividers & clear colored player badges for local multiplayer */}
      {humanPlayers.length === 2 && size.height > 0 && (
        <View pointerEvents="none" style={[styles.splitLineH, { top: size.height / 2 }]} />
      )}
      {humanPlayers.length >= 3 && size.width > 0 && size.height > 0 && (
        <View pointerEvents="none" style={StyleSheet.absoluteFill}>
          <View style={[styles.splitLineH, { top: size.height / 2 }]} />
          <View
            style={[
              styles.splitLineV,
              {
                left: size.width / 2,
                bottom: humanPlayers.includes(3) ? 12 : size.height / 2,
              },
            ]}
          />
        </View>
      )}

      {/* Corner color labels so every player immediately knows their control zone */}
      {layoutConfig.zones.map((z) => {
        const pal = PLAYERS[z.playerId];
        const rotated = layoutConfig.rotatedMap[z.playerId] ?? false;
        const isTop = z.y === 0 && z.height < size.height * 0.95;
        const isLeft = z.x === 0;
        return (
          <View
            key={`lbl-${z.playerId}`}
            pointerEvents="none"
            style={[
              styles.zoneLabel,
              {
                backgroundColor: pal.main,
                left: isLeft ? z.x + 10 : undefined,
                right: !isLeft ? size.width - (z.x + z.width) + 10 : undefined,
                top: isTop ? z.y + 8 : undefined,
                bottom: !isTop ? size.height - (z.y + z.height) + 8 : undefined,
                transform: [{ rotate: rotated ? '180deg' : '0deg' }],
              },
            ]}
          >
            <Text style={[styles.zoneLabelTxt, { color: pal.text }]}>
              {pal.short} {pal.name.toUpperCase()}
            </Text>
          </View>
        );
      })}

      {/* Dynamic Floating Movement Joysticks */}
      {humanPlayers.map((pid) => {
        const st = controlStates[pid];
        const pal = PLAYERS[pid];
        if (!st?.joystick.visible) return null;
        return (
          <View
            key={`joy-${pid}`}
            pointerEvents="none"
            style={[
              styles.joystickBase,
              {
                width: MOVE_STICK_SIZE,
                height: MOVE_STICK_SIZE,
                borderRadius: MOVE_STICK_RADIUS,
                left: st.joystick.baseX - MOVE_STICK_RADIUS,
                top: st.joystick.baseY - MOVE_STICK_RADIUS,
                borderColor: pal.main,
              },
            ]}
          >
            <View style={[styles.crossH, { width: MOVE_STICK_SIZE * 0.66 }]} />
            <View style={[styles.crossV, { height: MOVE_STICK_SIZE * 0.66 }]} />
            <View
              style={[
                styles.joystickKnob,
                {
                  width: MOVE_KNOB_SIZE,
                  height: MOVE_KNOB_SIZE,
                  borderRadius: MOVE_KNOB_RADIUS,
                  backgroundColor: pal.main,
                  borderBottomColor: pal.dark,
                  transform: [
                    { translateX: st.joystick.knobX },
                    { translateY: st.joystick.knobY },
                  ],
                },
              ]}
            >
              <Text style={styles.knobText}>{pal.short}</Text>
            </View>
          </View>
        );
      })}

      {/* Dedicated Fixed 360° Firing Joysticks (Tank Battle) */}
      {layoutConfig.fireSticks.map((fs) => {
        const pal = PLAYERS[fs.playerId];
        const st = controlStates[fs.playerId]?.fireStick;
        const active = st?.active ?? false;
        const knobX = st?.knobX ?? 0;
        const knobY = st?.knobY ?? 0;
        const baseDiam = fs.radius * 2;
        const knobSize = Math.round(fs.radius * 0.86);
        const knobR = knobSize / 2;
        const rotated = layoutConfig.rotatedMap[fs.playerId] ?? false;

        return (
          <View
            key={`fire-${fs.playerId}`}
            pointerEvents="none"
            style={[
              styles.fireStickBase,
              {
                width: baseDiam,
                height: baseDiam,
                borderRadius: fs.radius,
                left: fs.cx - fs.radius,
                top: fs.cy - fs.radius,
                borderColor: active ? pal.main : 'rgba(30,42,58,0.45)',
                backgroundColor: active
                  ? 'rgba(255,255,255,0.4)'
                  : 'rgba(255,255,255,0.22)',
              },
            ]}
          >
            <View style={[styles.crossH, { width: baseDiam * 0.68 }]} />
            <View style={[styles.crossV, { height: baseDiam * 0.68 }]} />
            <View
              style={[
                styles.fireStickKnob,
                {
                  width: knobSize,
                  height: knobSize,
                  borderRadius: knobR,
                  backgroundColor: pal.main,
                  borderBottomColor: pal.dark,
                  opacity: active ? 1 : 0.88,
                  transform: [
                    { translateX: knobX },
                    { translateY: knobY },
                    { rotate: rotated ? '180deg' : '0deg' },
                  ],
                },
              ]}
            >
              <Text
                style={[
                  styles.fireKnobTxt,
                  { color: pal.text },
                ]}
              >
                ⌖
              </Text>
              <Text
                style={[
                  styles.fireKnobSub,
                  { color: pal.text },
                ]}
              >
                AIM
              </Text>
            </View>
          </View>
        );
      })}

      {/* Floating Action Buttons (other games) */}
      {layoutConfig.buttons.map((btn) => {
        const pal = PLAYERS[btn.playerId];
        const pressed = controlStates[btn.playerId]?.actionPressed ?? false;
        const rotated = layoutConfig.rotatedMap[btn.playerId] ?? false;
        const diameter = btn.radius * 2;
        return (
          <View
            key={`act-${btn.playerId}`}
            pointerEvents="none"
            style={[
              styles.actionBtn,
              {
                width: diameter,
                height: diameter,
                borderRadius: btn.radius,
                left: btn.cx - btn.radius,
                top: btn.cy - btn.radius,
                backgroundColor: pal.main,
                opacity: pressed ? 1 : 0.92,
                borderColor: THEME.border,
                borderBottomColor: pal.dark,
                borderBottomWidth: pressed ? 2 : 5,
                transform: [
                  { rotate: rotated ? '180deg' : '0deg' },
                  { translateY: pressed ? 2 : 0 },
                ],
              },
            ]}
          >
            <Text
              style={[
                styles.actionLabel,
                {
                  color: pal.text,
                  fontSize: humanPlayers.length > 2 ? 11 : 13,
                },
              ]}
            >
              {actionLabel}
            </Text>
            <Text
              style={[
                styles.actionSub,
                { color: 'rgba(255,255,255,0.92)' },
              ]}
            >
              {pal.short}
            </Text>
          </View>
        );
      })}

      {/* First-time hint for single human player */}
      {humanPlayers.length === 1 && !controlStates[humanPlayers[0]]?.joystick.visible && (
        <View pointerEvents="none" style={styles.hintPill}>
          <Text style={styles.hintTxt}>
            {useFireStick
              ? 'TOUCH TO MOVE · DRAG ⌖ TO AIM & FIRE'
              : gameId === 'mini_football'
              ? 'TOUCH TO DRIBBLE · TAP SHOOT!'
              : scheme === 'move_only'
              ? 'TOUCH ANYWHERE TO MOVE'
              : scheme === 'paddle_lr'
              ? 'SLIDE TO MOVE · TAP SLAP!'
              : 'TOUCH ANYWHERE TO MOVE'}
          </Text>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    position: 'relative',
    overflow: 'hidden',
  },
  contentLayer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  splitLineH: {
    position: 'absolute',
    left: 12,
    right: 12,
    height: 1.5,
    backgroundColor: 'rgba(30,42,58,0.12)',
  },
  splitLineV: {
    position: 'absolute',
    top: 12,
    bottom: 12,
    width: 1.5,
    backgroundColor: 'rgba(30,42,58,0.12)',
  },
  zoneLabel: {
    position: 'absolute',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 99,
    borderWidth: 1.5,
    borderColor: THEME.border,
    opacity: 0.85,
  },
  zoneLabelTxt: {
    fontSize: 9,
    fontWeight: '900',
    letterSpacing: 0.5,
  },
  joystickBase: {
    position: 'absolute',
    backgroundColor: 'rgba(255,255,255,0.28)',
    borderWidth: 3,
    alignItems: 'center',
    justifyContent: 'center',
  },
  fireStickBase: {
    position: 'absolute',
    borderWidth: 3,
    alignItems: 'center',
    justifyContent: 'center',
  },
  fireStickKnob: {
    borderWidth: 2.5,
    borderColor: THEME.border,
    borderBottomWidth: 4,
    opacity: 0.94,
    alignItems: 'center',
    justifyContent: 'center',
  },
  fireKnobTxt: {
    fontSize: 16,
    fontWeight: '900',
    lineHeight: 17,
  },
  fireKnobSub: {
    fontSize: 7,
    fontWeight: '900',
    letterSpacing: 0.6,
    marginTop: -1,
  },
  crossH: {
    position: 'absolute',
    height: 2,
    backgroundColor: 'rgba(30,42,58,0.18)',
    borderRadius: 2,
  },
  crossV: {
    position: 'absolute',
    width: 2,
    backgroundColor: 'rgba(30,42,58,0.18)',
    borderRadius: 2,
  },
  joystickKnob: {
    borderWidth: 2.5,
    borderColor: THEME.border,
    borderBottomWidth: 4,
    opacity: 0.92,
    alignItems: 'center',
    justifyContent: 'center',
  },
  knobText: {
    fontSize: 10,
    fontWeight: '900',
    color: '#FFFFFF',
  },
  actionBtn: {
    position: 'absolute',
    borderWidth: 3,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionLabel: {
    fontWeight: '900',
    letterSpacing: 0.5,
  },
  actionSub: {
    fontSize: 9,
    fontWeight: '900',
    marginTop: -1,
  },
  hintPill: {
    position: 'absolute',
    left: 14,
    bottom: 20,
    backgroundColor: 'rgba(30,42,58,0.14)',
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 99,
  },
  hintTxt: {
    fontSize: 9,
    fontWeight: '900',
    color: 'rgba(30,42,58,0.65)',
    letterSpacing: 0.5,
  },
});
