import React, { useEffect, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  Animated,
  Easing,
  Platform,
  StyleSheet,
  Text,
  View,
} from 'react-native';

export type FlappyCountdownLabel = '3' | '2' | '1' | 'GO!';

interface Props {
  label: FlappyCountdownLabel;
}

const USE_NATIVE_DRIVER = Platform.OS !== 'web';

const STAGE_ACCENTS: Record<FlappyCountdownLabel, { ring: string; bg: string; text: string; sub: string }> = {
  '3': { ring: '#FF5A5F', bg: 'rgba(255, 90, 95, 0.92)', text: '#FFFFFF', sub: 'GET READY!' },
  '2': { ring: '#FFBE0B', bg: 'rgba(255, 190, 11, 0.95)', text: '#1E2A3A', sub: 'GET READY!' },
  '1': { ring: '#2E86FF', bg: 'rgba(46, 134, 255, 0.92)', text: '#FFFFFF', sub: 'ALMOST!' },
  'GO!': { ring: '#22C55E', bg: 'rgba(34, 197, 94, 0.96)', text: '#FFFFFF', sub: 'TAP TO FLY!' },
};

/**
 * Lightweight full-screen countdown overlay strictly for Flappy Challenge.
 * Uses built-in React Native Animated (no extra deps) and respects reduced motion.
 */
export function FlappyCountdownOverlay({ label }: Props) {
  const [reduceMotion, setReduceMotion] = useState(false);
  const scaleAnim = useRef(new Animated.Value(1)).current;
  const opacityAnim = useRef(new Animated.Value(1)).current;
  const ringScaleAnim = useRef(new Animated.Value(1)).current;
  const ringOpacityAnim = useRef(new Animated.Value(0)).current;
  const isGo = label === 'GO!';
  const accent = STAGE_ACCENTS[label];

  useEffect(() => {
    let mounted = true;
    AccessibilityInfo.isReduceMotionEnabled()
      .then((enabled) => {
        if (mounted) setReduceMotion(Boolean(enabled));
      })
      .catch(() => {});
    const sub = AccessibilityInfo.addEventListener?.('reduceMotionChanged', (enabled) => {
      if (mounted) setReduceMotion(Boolean(enabled));
    });
    return () => {
      mounted = false;
      sub?.remove?.();
    };
  }, []);

  useEffect(() => {
    if (reduceMotion) {
      scaleAnim.setValue(1);
      opacityAnim.setValue(1);
      ringScaleAnim.setValue(1);
      ringOpacityAnim.setValue(0);
      return;
    }

    scaleAnim.setValue(isGo ? 0.48 : 0.42);
    opacityAnim.setValue(0);
    ringScaleAnim.setValue(0.8);
    ringOpacityAnim.setValue(0.8);

    const anim = Animated.parallel([
      Animated.spring(scaleAnim, {
        toValue: 1,
        friction: isGo ? 5 : 5.5,
        tension: isGo ? 170 : 150,
        useNativeDriver: USE_NATIVE_DRIVER,
      }),
      Animated.timing(opacityAnim, {
        toValue: 1,
        duration: 130,
        easing: Easing.out(Easing.quad),
        useNativeDriver: USE_NATIVE_DRIVER,
      }),
      Animated.timing(ringScaleAnim, {
        toValue: isGo ? 1.65 : 1.48,
        duration: isGo ? 480 : 620,
        easing: Easing.out(Easing.quad),
        useNativeDriver: USE_NATIVE_DRIVER,
      }),
      Animated.timing(ringOpacityAnim, {
        toValue: 0,
        duration: isGo ? 480 : 620,
        easing: Easing.out(Easing.quad),
        useNativeDriver: USE_NATIVE_DRIVER,
      }),
    ]);

    anim.start();
    return () => {
      anim.stop();
    };
  }, [label, isGo, reduceMotion, scaleAnim, opacityAnim, ringScaleAnim, ringOpacityAnim]);

  return (
    <View
      pointerEvents="none"
      accessibilityRole="text"
      accessibilityLiveRegion="polite"
      accessibilityLabel={isGo ? 'Go' : label}
      style={styles.overlay}
    >
      <View style={styles.center}>
        <Animated.View
          style={[
            styles.pulseRing,
            {
              width: isGo ? 190 : 152,
              height: isGo ? 190 : 152,
              borderRadius: isGo ? 95 : 76,
              borderColor: accent.ring,
              opacity: ringOpacityAnim,
              transform: [{ scale: ringScaleAnim }],
            },
          ]}
        />
        <Animated.View
          style={[
            styles.badge,
            isGo && styles.badgeGo,
            {
              backgroundColor: accent.bg,
              opacity: opacityAnim,
              transform: [{ scale: scaleAnim }],
            },
          ]}
        >
          <Text
            style={[
              styles.label,
              isGo && styles.labelGo,
              { color: accent.text },
            ]}
          >
            {label}
          </Text>
        </Animated.View>
        <View style={styles.subPill}>
          <Text style={styles.subText}>{accent.sub}</Text>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  overlay: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 30,
    elevation: 20,
    backgroundColor: 'rgba(15, 23, 42, 0.44)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  center: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  pulseRing: {
    position: 'absolute',
    borderWidth: 6,
  },
  badge: {
    width: 146,
    height: 146,
    borderRadius: 73,
    borderWidth: 5,
    borderColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.3,
    shadowRadius: 12,
    elevation: 10,
  },
  badgeGo: {
    width: 210,
    height: 118,
    borderRadius: 34,
  },
  label: {
    fontSize: 82,
    fontWeight: '900',
    lineHeight: 92,
    includeFontPadding: false,
    textShadowColor: 'rgba(0,0,0,0.2)',
    textShadowOffset: { width: 0, height: 3 },
    textShadowRadius: 0,
  },
  labelGo: {
    fontSize: 64,
    lineHeight: 74,
    letterSpacing: 2,
  },
  subPill: {
    marginTop: 18,
    backgroundColor: '#FFFFFF',
    borderWidth: 3,
    borderColor: '#1E2A3A',
    borderRadius: 99,
    paddingHorizontal: 18,
    paddingVertical: 6,
  },
  subText: {
    fontSize: 14,
    fontWeight: '900',
    color: '#1E2A3A',
    letterSpacing: 1,
  },
});
