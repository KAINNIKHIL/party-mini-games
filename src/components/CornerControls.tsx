import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  GestureResponderEvent,
  LayoutChangeEvent,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  ViewProps,
} from 'react-native';
import { ControlScheme, PlayerId } from '../types';
import { PLAYERS, THEME } from '../theme';
import { tapHaptic } from './SoundFeedback';
import {
  ActionButtonTouchTracker,
  JoystickTouchTracker,
} from './multitouch';

export interface ControlCallbacks {
  onJoystickChange: (
    playerId: PlayerId,
    steerX: number,
    steerY: number,
    active: boolean
  ) => void;
  onActionChange: (playerId: PlayerId, pressed: boolean) => void;
  onTap: (playerId: PlayerId) => void;
}

interface PadProps extends ControlCallbacks {
  playerId: PlayerId;
  scheme: ControlScheme;
  rotated?: boolean;
  compact?: boolean;
}

interface WebPointerEventLike {
  pointerId: number;
  clientX: number;
  clientY: number;
  pageX: number;
  pageY: number;
  preventDefault?: () => void;
  stopPropagation?: () => void;
  currentTarget?: {
    getBoundingClientRect?: () => {
      left: number;
      top: number;
      right: number;
      bottom: number;
      width: number;
      height: number;
    };
    setPointerCapture?: (pointerId: number) => void;
    releasePointerCapture?: (pointerId: number) => void;
  };
}

const WEB_TOUCH_NONE_STYLE =
  Platform.OS === 'web'
    ? ({ touchAction: 'none', userSelect: 'none', WebkitUserSelect: 'none' } as object)
    : undefined;

export function PlayerControlPad({
  playerId,
  scheme,
  rotated = false,
  compact = false,
  onJoystickChange,
  onActionChange,
  onTap,
}: PadProps) {
  const pal = PLAYERS[playerId];
  const zoneHeight = compact ? 92 : 108;
  const actionSize = compact ? 52 : 64;
  const actionLabel =
    scheme === 'turn_fire'
      ? 'FIRE'
      : scheme === 'paddle_lr'
      ? 'HIT'
      : scheme === 'turn_only'
      ? 'BOOST'
      : 'DASH';

  if (scheme === 'board_tap') {
    return null;
  }

  if (scheme === 'single_tap') {
    return (
      <View style={[styles.singleWrap, rotated && styles.rotated]}>
        <Pressable
          onPressIn={() => {
            tapHaptic('medium');
            onTap(playerId);
          }}
          style={({ pressed }) => [
            styles.bigTapBtn,
            {
              backgroundColor: pal.main,
              borderColor: THEME.border,
              borderBottomColor: pal.dark,
              borderBottomWidth: pressed ? 2 : 6,
              transform: [{ translateY: pressed ? 3 : 0 }],
            },
          ]}
        >
          <Text style={[styles.bigTapText, { color: pal.text }]}>
            {pal.short} TAP!
          </Text>
        </Pressable>
      </View>
    );
  }

  return (
    <View
      style={[
        styles.padContainer,
        compact && styles.padCompact,
        { backgroundColor: pal.light, borderColor: pal.main },
        rotated && styles.rotated,
      ]}
    >
      <View style={styles.row}>
        <FloatingJoystickZone
          height={zoneHeight}
          stickSize={compact ? 68 : 82}
          knobColor={pal.main}
          knobDark={pal.dark}
          rotated={rotated}
          label={pal.short}
          onChange={(x, y, active) => onJoystickChange(playerId, x, y, active)}
        />
        <View style={styles.rightCol}>
          <View style={styles.padBadge}>
            <View style={[styles.dot, { backgroundColor: pal.main }]} />
            <Text style={styles.badgeText}>{pal.short}</Text>
          </View>
          <ActionButton
            label={actionLabel}
            color={THEME.gold}
            dark={THEME.goldDark}
            textColor={THEME.ink}
            size={actionSize}
            onChange={(p) => onActionChange(playerId, p)}
          />
        </View>
      </View>
    </View>
  );
}

interface FloatingStickVisual {
  visible: boolean;
  baseX: number;
  baseY: number;
  knobX: number;
  knobY: number;
}

function FloatingJoystickZone({
  height,
  stickSize,
  knobColor,
  knobDark,
  rotated,
  label,
  onChange,
}: {
  height: number;
  stickSize: number;
  knobColor: string;
  knobDark: string;
  rotated: boolean;
  label: string;
  onChange: (steerX: number, steerY: number, active: boolean) => void;
}) {
  const radius = stickSize / 2;
  const maxTravel = stickSize * 0.36;
  const knobSize = stickSize * 0.44;
  const knobRadius = knobSize / 2;

  const [stick, setStick] = useState<FloatingStickVisual>({
    visible: false,
    baseX: 0,
    baseY: 0,
    knobX: 0,
    knobY: 0,
  });

  const trackerRef = useRef(new JoystickTouchTracker(0.14));
  const zoneSizeRef = useRef({ width: 120, height });
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const rotatedRef = useRef(rotated);
  rotatedRef.current = rotated;

  useEffect(() => {
    const tracker = trackerRef.current;
    return () => {
      const snap = tracker.reset();
      onChangeRef.current(snap.steerX, snap.steerY, snap.active);
    };
  }, []);

  const handleLayout = (e: LayoutChangeEvent) => {
    zoneSizeRef.current = {
      width: e.nativeEvent.layout.width,
      height: e.nativeEvent.layout.height,
    };
  };

  const applySnapshot = (
    snap: ReturnType<JoystickTouchTracker['start']>
  ) => {
    if (!snap) return;
    setStick({
      visible: snap.visible,
      baseX: snap.baseX,
      baseY: snap.baseY,
      knobX: snap.knobX,
      knobY: snap.knobY,
    });
    onChangeRef.current(snap.steerX, snap.steerY, snap.active);
  };

  // Raw multi-touch handlers for Android & iOS.
  // Unlike PanResponder, these do NOT lock the global single-responder system,
  // so another finger pressing FIRE works independently and simultaneously.
  const nativeHandlers: ViewProps = useMemo(
    () => ({
      onTouchStart: (evt: GestureResponderEvent) => {
        if (Platform.OS === 'web') return;
        const list = evt.nativeEvent.changedTouches?.length
          ? evt.nativeEvent.changedTouches
          : [evt.nativeEvent];
        for (const t of list) {
          const snap = trackerRef.current.start(
            t.identifier,
            t.locationX,
            t.locationY,
            t.pageX,
            t.pageY,
            zoneSizeRef.current.width,
            zoneSizeRef.current.height,
            radius
          );
          if (snap) {
            tapHaptic('light');
            applySnapshot(snap);
            break;
          }
        }
      },
      onTouchMove: (evt: GestureResponderEvent) => {
        if (Platform.OS === 'web') return;
        const activeId = trackerRef.current.getActiveId();
        if (activeId === null) return;
        const list = evt.nativeEvent.touches?.length
          ? evt.nativeEvent.touches
          : evt.nativeEvent.changedTouches?.length
          ? evt.nativeEvent.changedTouches
          : [evt.nativeEvent];
        const match = list.find((t) => t.identifier === activeId);
        if (!match) return;
        const snap = trackerRef.current.move(
          match.identifier,
          match.pageX,
          match.pageY,
          maxTravel,
          rotatedRef.current
        );
        applySnapshot(snap);
      },
      onTouchEnd: (evt: GestureResponderEvent) => {
        if (Platform.OS === 'web') return;
        const list = evt.nativeEvent.changedTouches?.length
          ? evt.nativeEvent.changedTouches
          : [evt.nativeEvent];
        for (const t of list) {
          const snap = trackerRef.current.end(t.identifier);
          if (snap) {
            applySnapshot(snap);
            break;
          }
        }
      },
      onTouchCancel: (evt: GestureResponderEvent) => {
        if (Platform.OS === 'web') return;
        const list = evt.nativeEvent.changedTouches?.length
          ? evt.nativeEvent.changedTouches
          : [evt.nativeEvent];
        for (const t of list) {
          const snap = trackerRef.current.end(t.identifier);
          if (snap) {
            applySnapshot(snap);
            break;
          }
        }
      },
    }),
    [maxTravel, radius]
  );

  // Per-pointer-ID handlers for Web (supports both mouse and multi-touch browsers).
  const webHandlers = useMemo(() => {
    if (Platform.OS !== 'web') return {};
    return {
      onPointerDown: (e: WebPointerEventLike) => {
        e.preventDefault?.();
        e.stopPropagation?.();
        const rect = e.currentTarget?.getBoundingClientRect?.();
        const width = rect?.width ?? zoneSizeRef.current.width;
        const heightLocal = rect?.height ?? zoneSizeRef.current.height;
        const localX = rect
          ? rotatedRef.current
            ? rect.right - e.clientX
            : e.clientX - rect.left
          : width / 2;
        const localY = rect
          ? rotatedRef.current
            ? rect.bottom - e.clientY
            : e.clientY - rect.top
          : heightLocal / 2;

        const snap = trackerRef.current.start(
          e.pointerId,
          localX,
          localY,
          e.clientX,
          e.clientY,
          width,
          heightLocal,
          radius
        );
        if (snap) {
          e.currentTarget?.setPointerCapture?.(e.pointerId);
          applySnapshot(snap);
        }
      },
      onPointerMove: (e: WebPointerEventLike) => {
        const snap = trackerRef.current.move(
          e.pointerId,
          e.clientX,
          e.clientY,
          maxTravel,
          rotatedRef.current
        );
        if (snap) {
          e.preventDefault?.();
          applySnapshot(snap);
        }
      },
      onPointerUp: (e: WebPointerEventLike) => {
        const snap = trackerRef.current.end(e.pointerId);
        if (snap) {
          e.currentTarget?.releasePointerCapture?.(e.pointerId);
          applySnapshot(snap);
        }
      },
      onPointerCancel: (e: WebPointerEventLike) => {
        const snap = trackerRef.current.end(e.pointerId);
        if (snap) {
          e.currentTarget?.releasePointerCapture?.(e.pointerId);
          applySnapshot(snap);
        }
      },
    };
  }, [maxTravel, radius]);

  return (
    <View
      onLayout={handleLayout}
      {...nativeHandlers}
      {...(webHandlers as object)}
      style={[
        styles.touchZone,
        WEB_TOUCH_NONE_STYLE,
        {
          height,
          borderColor: stick.visible ? knobColor : 'rgba(30,42,58,0.18)',
        },
      ]}
    >
      {!stick.visible && (
        <View pointerEvents="none" style={styles.idleHint}>
          <Text style={styles.idleHintTxt}>TOUCH &amp; DRAG</Text>
        </View>
      )}

      {stick.visible && (
        <View
          pointerEvents="none"
          style={[
            styles.floatingBase,
            {
              width: stickSize,
              height: stickSize,
              borderRadius: radius,
              borderColor: knobColor,
              left: stick.baseX - radius,
              top: stick.baseY - radius,
            },
          ]}
        >
          <View style={[styles.crossH, { width: stickSize * 0.7 }]} />
          <View style={[styles.crossV, { height: stickSize * 0.7 }]} />
          <View
            style={[
              styles.stickKnob,
              {
                width: knobSize,
                height: knobSize,
                borderRadius: knobRadius,
                backgroundColor: knobColor,
                borderBottomColor: knobDark,
                transform: [{ translateX: stick.knobX }, { translateY: stick.knobY }],
              },
            ]}
          >
            <Text style={styles.knobLabel}>{label}</Text>
          </View>
        </View>
      )}
    </View>
  );
}

function ActionButton({
  label,
  color,
  dark,
  textColor,
  size,
  onChange,
}: {
  label: string;
  color: string;
  dark: string;
  textColor: string;
  size: number;
  onChange: (pressed: boolean) => void;
}) {
  const [pressed, setPressed] = useState(false);
  const trackerRef = useRef(new ActionButtonTouchTracker());
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  useEffect(() => {
    const tracker = trackerRef.current;
    return () => {
      const res = tracker.reset();
      if (res.changed) {
        onChangeRef.current(false);
      }
    };
  }, []);

  const applyUpdate = (res: { pressed: boolean; changed: boolean }, playHaptic = false) => {
    if (!res.changed) return;
    if (playHaptic && res.pressed) tapHaptic('medium');
    setPressed(res.pressed);
    onChangeRef.current(res.pressed);
  };

  // Raw multi-touch handlers for Android & iOS (never cancelled by joystick touches)
  const nativeHandlers: ViewProps = useMemo(
    () => ({
      onTouchStart: (evt: GestureResponderEvent) => {
        if (Platform.OS === 'web') return;
        const list = evt.nativeEvent.changedTouches?.length
          ? evt.nativeEvent.changedTouches
          : [evt.nativeEvent];
        for (const t of list) {
          applyUpdate(trackerRef.current.press(t.identifier), true);
        }
      },
      onTouchEnd: (evt: GestureResponderEvent) => {
        if (Platform.OS === 'web') return;
        const list = evt.nativeEvent.changedTouches?.length
          ? evt.nativeEvent.changedTouches
          : [evt.nativeEvent];
        for (const t of list) {
          applyUpdate(trackerRef.current.release(t.identifier));
        }
      },
      onTouchCancel: (evt: GestureResponderEvent) => {
        if (Platform.OS === 'web') return;
        const list = evt.nativeEvent.changedTouches?.length
          ? evt.nativeEvent.changedTouches
          : [evt.nativeEvent];
        for (const t of list) {
          applyUpdate(trackerRef.current.release(t.identifier));
        }
      },
    }),
    []
  );

  // Per-pointer-ID handlers for Web (independent multi-touch & mouse support)
  const webHandlers = useMemo(() => {
    if (Platform.OS !== 'web') return {};
    return {
      onPointerDown: (e: WebPointerEventLike) => {
        e.preventDefault?.();
        e.stopPropagation?.();
        e.currentTarget?.setPointerCapture?.(e.pointerId);
        applyUpdate(trackerRef.current.press(e.pointerId), true);
      },
      onPointerUp: (e: WebPointerEventLike) => {
        e.currentTarget?.releasePointerCapture?.(e.pointerId);
        applyUpdate(trackerRef.current.release(e.pointerId));
      },
      onPointerCancel: (e: WebPointerEventLike) => {
        e.currentTarget?.releasePointerCapture?.(e.pointerId);
        applyUpdate(trackerRef.current.release(e.pointerId));
      },
    };
  }, []);

  return (
    <View
      accessible
      accessibilityRole="button"
      accessibilityLabel={label}
      {...nativeHandlers}
      {...(webHandlers as object)}
      style={[
        styles.actionBtn,
        WEB_TOUCH_NONE_STYLE,
        {
          width: size,
          height: size,
          borderRadius: size / 2,
          backgroundColor: color,
          borderColor: THEME.border,
          borderBottomColor: dark,
          borderBottomWidth: pressed ? 2 : 5,
          transform: [{ translateY: pressed ? 2 : 0 }],
        },
      ]}
    >
      <View pointerEvents="none">
        <Text
          style={[
            styles.actionText,
            { color: textColor, fontSize: size < 56 ? 10 : 12 },
          ]}
        >
          {label}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  padContainer: {
    flex: 1,
    borderWidth: 2.5,
    borderRadius: 22,
    paddingHorizontal: 8,
    paddingVertical: 6,
    minWidth: 150,
    maxWidth: 390,
  },
  padCompact: {
    paddingHorizontal: 5,
    paddingVertical: 4,
    borderRadius: 18,
    minWidth: 140,
  },
  rotated: {
    transform: [{ rotate: '180deg' }],
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  touchZone: {
    flex: 1,
    borderRadius: 16,
    borderWidth: 2,
    borderStyle: 'dashed',
    backgroundColor: 'rgba(255,255,255,0.58)',
    overflow: 'hidden',
    position: 'relative',
  },
  idleHint: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
  },
  idleHintTxt: {
    fontSize: 10,
    fontWeight: '900',
    color: 'rgba(30,42,58,0.42)',
    letterSpacing: 0.6,
    textAlign: 'center',
  },
  floatingBase: {
    position: 'absolute',
    backgroundColor: 'rgba(255,255,255,0.9)',
    borderWidth: 3,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rightCol: {
    alignItems: 'center',
    gap: 4,
  },
  padBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  dot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    borderWidth: 1.4,
    borderColor: THEME.border,
  },
  badgeText: {
    fontSize: 10,
    fontWeight: '900',
    color: THEME.ink,
  },
  crossH: {
    position: 'absolute',
    height: 2,
    backgroundColor: 'rgba(30,42,58,0.12)',
    borderRadius: 2,
  },
  crossV: {
    position: 'absolute',
    width: 2,
    backgroundColor: 'rgba(30,42,58,0.12)',
    borderRadius: 2,
  },
  stickKnob: {
    borderWidth: 2.5,
    borderColor: THEME.border,
    borderBottomWidth: 4.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  knobLabel: {
    fontSize: 10,
    fontWeight: '900',
    color: '#FFFFFF',
    textShadowColor: 'rgba(30,42,58,0.45)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 0,
  },
  actionBtn: {
    borderWidth: 2.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionText: {
    fontWeight: '900',
    letterSpacing: 0.4,
  },
  singleWrap: {
    flex: 1,
    paddingHorizontal: 4,
  },
  bigTapBtn: {
    width: '100%',
    height: 76,
    borderWidth: 3,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bigTapText: {
    fontSize: 22,
    fontWeight: '900',
    letterSpacing: 1,
  },
});
