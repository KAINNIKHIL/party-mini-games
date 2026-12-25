import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  GestureResponderEvent,
  Platform,
  StyleSheet,
  Text,
  View,
  ViewProps,
} from 'react-native';
import { THEME } from '../theme';
import { tapHaptic } from './SoundFeedback';

interface Props {
  color: string;
  darkColor: string;
  textColor?: string;
  label?: string;
  size?: number;
  disabled?: boolean;
  /** Called continuously on animation frames (dx, dy in -1..1, dt in seconds) while held */
  onDirection: (dx: number, dy: number, active: boolean) => void;
}

interface WebPointerEventLike {
  pointerId: number;
  clientX: number;
  clientY: number;
  preventDefault?: () => void;
  stopPropagation?: () => void;
  currentTarget?: {
    getBoundingClientRect?: () => { left: number; top: number; width: number; height: number };
    setPointerCapture?: (pointerId: number) => void;
    releasePointerCapture?: (pointerId: number) => void;
  };
}

const WEB_TOUCH_NONE_STYLE =
  Platform.OS === 'web'
    ? ({ touchAction: 'none', userSelect: 'none', WebkitUserSelect: 'none' } as object)
    : undefined;

/**
 * Fixed on-screen 360° directional joystick built with independent per-touch/pointer
 * tracking so the player can steer aim with one thumb while tapping SHOOT with the other.
 */
export function FixedAimJoystick({
  color,
  darkColor,
  textColor = '#FFFFFF',
  label = 'AIM',
  size = 112,
  disabled = false,
  onDirection,
}: Props) {
  const radius = size / 2;
  const knobSize = Math.round(size * 0.42);
  const maxTravel = size * 0.32;

  const [knob, setKnob] = useState({ x: 0, y: 0, active: false });
  const activeIdRef = useRef<number | string | null>(null);
  const originRef = useRef({ x: 0, y: 0 });
  const onDirRef = useRef(onDirection);
  onDirRef.current = onDirection;
  const disabledRef = useRef(disabled);
  disabledRef.current = disabled;

  const resetStick = () => {
    activeIdRef.current = null;
    setKnob({ x: 0, y: 0, active: false });
    onDirRef.current(0, 0, false);
  };

  useEffect(() => {
    if (disabled && activeIdRef.current !== null) {
      resetStick();
    }
  }, [disabled]);

  useEffect(() => {
    return () => {
      activeIdRef.current = null;
      onDirRef.current(0, 0, false);
    };
  }, []);

  const applyDelta = (rawX: number, rawY: number) => {
    const dist = Math.hypot(rawX, rawY);
    const clamped = Math.min(maxTravel, dist);
    const nx = dist > 0.001 ? rawX / dist : 0;
    const ny = dist > 0.001 ? rawY / dist : 0;
    const kx = nx * clamped;
    const ky = ny * clamped;
    const mag = clamped / maxTravel;
    setKnob({ x: kx, y: ky, active: true });
    if (mag < 0.08) {
      onDirRef.current(0, 0, false);
    } else {
      onDirRef.current(nx * mag, ny * mag, true);
    }
  };

  const nativeHandlers: ViewProps = useMemo(
    () => ({
      onTouchStart: (evt: GestureResponderEvent) => {
        if (Platform.OS === 'web' || disabledRef.current) return;
        const list = evt.nativeEvent.changedTouches?.length
          ? evt.nativeEvent.changedTouches
          : [evt.nativeEvent];
        if (activeIdRef.current !== null) return;
        const t = list[0];
        if (!t) return;
        activeIdRef.current = t.identifier;
        originRef.current = { x: t.pageX, y: t.pageY };
        tapHaptic('light');
        setKnob({ x: 0, y: 0, active: true });
      },
      onTouchMove: (evt: GestureResponderEvent) => {
        if (Platform.OS === 'web' || disabledRef.current) return;
        if (activeIdRef.current === null) return;
        const list = evt.nativeEvent.touches?.length
          ? evt.nativeEvent.touches
          : evt.nativeEvent.changedTouches?.length
          ? evt.nativeEvent.changedTouches
          : [evt.nativeEvent];
        const match = list.find((t) => t.identifier === activeIdRef.current);
        if (!match) return;
        applyDelta(match.pageX - originRef.current.x, match.pageY - originRef.current.y);
      },
      onTouchEnd: (evt: GestureResponderEvent) => {
        if (Platform.OS === 'web') return;
        const list = evt.nativeEvent.changedTouches?.length
          ? evt.nativeEvent.changedTouches
          : [evt.nativeEvent];
        if (list.some((t) => t.identifier === activeIdRef.current)) {
          resetStick();
        }
      },
      onTouchCancel: () => {
        if (Platform.OS === 'web') return;
        resetStick();
      },
    }),
    [maxTravel]
  );

  const webHandlers = useMemo(() => {
    if (Platform.OS !== 'web') return {};
    return {
      onPointerDown: (e: WebPointerEventLike) => {
        if (disabledRef.current || activeIdRef.current !== null) return;
        e.preventDefault?.();
        e.stopPropagation?.();
        e.currentTarget?.setPointerCapture?.(e.pointerId);
        activeIdRef.current = e.pointerId;
        const rect = e.currentTarget?.getBoundingClientRect?.();
        if (rect) {
          originRef.current = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
          applyDelta(e.clientX - originRef.current.x, e.clientY - originRef.current.y);
        } else {
          originRef.current = { x: e.clientX, y: e.clientY };
          setKnob({ x: 0, y: 0, active: true });
        }
      },
      onPointerMove: (e: WebPointerEventLike) => {
        if (activeIdRef.current !== e.pointerId) return;
        e.preventDefault?.();
        applyDelta(e.clientX - originRef.current.x, e.clientY - originRef.current.y);
      },
      onPointerUp: (e: WebPointerEventLike) => {
        if (activeIdRef.current !== e.pointerId) return;
        e.currentTarget?.releasePointerCapture?.(e.pointerId);
        resetStick();
      },
      onPointerCancel: (e: WebPointerEventLike) => {
        if (activeIdRef.current !== e.pointerId) return;
        e.currentTarget?.releasePointerCapture?.(e.pointerId);
        resetStick();
      },
    };
  }, [maxTravel]);

  return (
    <View
      accessibilityLabel={`${label} joystick`}
      {...nativeHandlers}
      {...(webHandlers as object)}
      style={[
        styles.base,
        WEB_TOUCH_NONE_STYLE,
        {
          width: size,
          height: size,
          borderRadius: radius,
          borderColor: knob.active ? color : THEME.border,
          opacity: disabled ? 0.45 : 1,
        },
      ]}
    >
      <View pointerEvents="none" style={[styles.crossH, { width: size * 0.72 }]} />
      <View pointerEvents="none" style={[styles.crossV, { height: size * 0.72 }]} />
      <View pointerEvents="none" style={StyleSheet.absoluteFill}>
        <Text style={[styles.dirMark, styles.dirN]}>▲</Text>
        <Text style={[styles.dirMark, styles.dirS]}>▼</Text>
        <Text style={[styles.dirMark, styles.dirW]}>◀</Text>
        <Text style={[styles.dirMark, styles.dirE]}>▶</Text>
      </View>
      <View
        pointerEvents="none"
        style={[
          styles.knob,
          {
            width: knobSize,
            height: knobSize,
            borderRadius: knobSize / 2,
            backgroundColor: color,
            borderBottomColor: darkColor,
            transform: [{ translateX: knob.x }, { translateY: knob.y }],
          },
        ]}
      >
        <Text style={[styles.knobTxt, { color: textColor }]}>{label}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  base: {
    backgroundColor: 'rgba(255,255,255,0.88)',
    borderWidth: 3,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  crossH: {
    position: 'absolute',
    height: 2,
    backgroundColor: 'rgba(30,42,58,0.16)',
    borderRadius: 2,
  },
  crossV: {
    position: 'absolute',
    width: 2,
    backgroundColor: 'rgba(30,42,58,0.16)',
    borderRadius: 2,
  },
  dirMark: {
    position: 'absolute',
    fontSize: 8,
    fontWeight: '900',
    color: 'rgba(30,42,58,0.42)',
  },
  dirN: { top: 6, alignSelf: 'center', left: 0, right: 0, textAlign: 'center' },
  dirS: { bottom: 6, alignSelf: 'center', left: 0, right: 0, textAlign: 'center' },
  dirW: { left: 7, top: '50%', marginTop: -5 },
  dirE: { right: 7, top: '50%', marginTop: -5 },
  knob: {
    borderWidth: 2.5,
    borderColor: THEME.border,
    borderBottomWidth: 4,
    alignItems: 'center',
    justifyContent: 'center',
  },
  knobTxt: {
    fontSize: 9.5,
    fontWeight: '900',
    letterSpacing: 0.4,
  },
});
