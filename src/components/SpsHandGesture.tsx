import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  Animated,
  Easing,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import Svg, { Circle, Ellipse, G, Line, Path, Rect, Text as SvgText } from 'react-native-svg';
import { PlayerId } from '../types';
import { PLAYERS } from '../theme';
import {
  SPS_MOVES,
  SPS_PASS_READY_TAP,
  SPS_REVEAL_DURATION,
  SpsMove,
  StonePaperScissorsState,
  encodeSpsMove,
  spsMoveLabel,
} from '../games/stonePaperScissors';
import { tapHaptic } from './SoundFeedback';

const SKIN = '#FCD5B5';
const SKIN_SHADE = '#E9B58C';
const OUTLINE = '#1E2A3A';
const USE_NATIVE_DRIVER = Platform.OS !== 'web';

/**
 * Illustrated SVG hand gestures tinted with each player's cuff color.
 * Renders identically on Android and Web without relying on small emojis.
 */
export function SpsHandSvg({
  move,
  sleeveColor,
  sleeveDark,
  size = 76,
  showQuestionMark = false,
}: {
  move: SpsMove | 'mystery';
  sleeveColor: string;
  sleeveDark: string;
  size?: number;
  showQuestionMark?: boolean;
}) {
  return (
    <Svg width={size} height={size} viewBox="0 0 88 88">
      {/* Player-colored sleeve cuff at bottom */}
      <Rect
        x="24"
        y="66"
        width="40"
        height="16"
        rx="6"
        fill={sleeveColor}
        stroke={OUTLINE}
        strokeWidth="3"
      />
      <Rect x="26" y="74" width="36" height="6" rx="2" fill={sleeveDark} opacity="0.45" />

      {/* Wrist */}
      <Rect x="30" y="54" width="28" height="15" rx="4" fill={SKIN} stroke={OUTLINE} strokeWidth="2.8" />

      {(move === 'stone' || move === 'mystery') && (
        <G>
          {/* Clenched fist body */}
          <Rect x="18" y="24" width="52" height="36" rx="16" fill={SKIN} stroke={OUTLINE} strokeWidth="3.2" />
          {/* Four curled finger knuckles */}
          <Rect x="21" y="18" width="12" height="22" rx="6" fill={SKIN} stroke={OUTLINE} strokeWidth="2.8" />
          <Rect x="32" y="15" width="12" height="24" rx="6" fill={SKIN} stroke={OUTLINE} strokeWidth="2.8" />
          <Rect x="43" y="16" width="12" height="23" rx="6" fill={SKIN} stroke={OUTLINE} strokeWidth="2.8" />
          <Rect x="54" y="21" width="12" height="20" rx="6" fill={SKIN} stroke={OUTLINE} strokeWidth="2.8" />
          {/* Palm crease shading */}
          <Ellipse cx="44" cy="48" rx="19" ry="7" fill={SKIN_SHADE} opacity="0.55" />
          {/* Thumb tucked firmly across the front */}
          <Path
            d="M22 44 C26 35, 44 35, 49 41 C52 45, 49 52, 41 52 C32 52, 23 50, 22 44 Z"
            fill={SKIN}
            stroke={OUTLINE}
            strokeWidth="2.8"
          />
          {showQuestionMark && (
            <G>
              <Circle cx="44" cy="41" r="11" fill={sleeveColor} stroke={OUTLINE} strokeWidth="2.2" />
              <SvgText
                x="44"
                y="46"
                fontSize="14"
                fontWeight="900"
                fill="#FFFFFF"
                textAnchor="middle"
              >
                ?
              </SvgText>
            </G>
          )}
        </G>
      )}

      {move === 'paper' && (
        <G>
          {/* Five spread fingers */}
          <Rect x="21" y="14" width="10.5" height="32" rx="5.2" fill={SKIN} stroke={OUTLINE} strokeWidth="2.8" />
          <Rect x="32.5" y="7" width="11" height="37" rx="5.5" fill={SKIN} stroke={OUTLINE} strokeWidth="2.8" />
          <Rect x="44.5" y="9" width="11" height="36" rx="5.5" fill={SKIN} stroke={OUTLINE} strokeWidth="2.8" />
          <Rect x="56.5" y="16" width="10" height="30" rx="5" fill={SKIN} stroke={OUTLINE} strokeWidth="2.8" />
          {/* Thumb angled outward */}
          <G transform="translate(19 42) rotate(-38)">
            <Rect x="-6" y="-15" width="12" height="24" rx="6" fill={SKIN} stroke={OUTLINE} strokeWidth="2.8" />
          </G>
          {/* Open palm */}
          <Rect x="21" y="34" width="46" height="28" rx="13" fill={SKIN} stroke={OUTLINE} strokeWidth="3.2" />
          <Path d="M31 48 Q44 53 56 47" fill="none" stroke={SKIN_SHADE} strokeWidth="2.6" strokeLinecap="round" />
          <Path d="M35 41 Q45 43 52 40" fill="none" stroke={SKIN_SHADE} strokeWidth="2" strokeLinecap="round" />
        </G>
      )}

      {move === 'scissors' && (
        <G>
          {/* Two tall victory fingers angled apart */}
          <G transform="translate(34 32) rotate(-14)">
            <Rect x="-6" y="-26" width="12" height="34" rx="6" fill={SKIN} stroke={OUTLINE} strokeWidth="2.8" />
          </G>
          <G transform="translate(50 32) rotate(13)">
            <Rect x="-6" y="-27" width="12" height="35" rx="6" fill={SKIN} stroke={OUTLINE} strokeWidth="2.8" />
          </G>
          {/* Palm base */}
          <Rect x="21" y="31" width="46" height="30" rx="14" fill={SKIN} stroke={OUTLINE} strokeWidth="3.2" />
          {/* Curled ring & pinky fingers */}
          <Rect x="49" y="30" width="11" height="17" rx="5.5" fill={SKIN_SHADE} stroke={OUTLINE} strokeWidth="2.5" />
          <Rect x="58" y="33" width="10" height="15" rx="5" fill={SKIN_SHADE} stroke={OUTLINE} strokeWidth="2.5" />
          {/* Thumb tucked across curled fingers */}
          <Path
            d="M24 46 C31 38, 49 38, 52 45 C54 50, 48 55, 38 55 C29 55, 22 52, 24 46 Z"
            fill={SKIN}
            stroke={OUTLINE}
            strokeWidth="2.8"
          />
          {/* Subtle scissor glint */}
          <Line x1="40" y1="6" x2="42" y2="12" stroke={sleeveColor} strokeWidth="2.6" strokeLinecap="round" />
          <Line x1="25" y1="12" x2="29" y2="16" stroke={sleeveColor} strokeWidth="2.4" strokeLinecap="round" />
          <Line x1="59" y1="12" x2="55" y2="16" stroke={sleeveColor} strokeWidth="2.4" strokeLinecap="round" />
        </G>
      )}
    </Svg>
  );
}

function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    let mounted = true;
    try {
      AccessibilityInfo?.isReduceMotionEnabled?.().then((val) => {
        if (mounted) setReduced(Boolean(val));
      });
      const sub = AccessibilityInfo?.addEventListener?.('reduceMotionChanged', (val) => {
        if (mounted) setReduced(Boolean(val));
      });
      return () => {
        mounted = false;
        sub?.remove?.();
      };
    } catch {
      return () => {
        mounted = false;
      };
    }
  }, []);
  return reduced;
}

export function StonePaperScissorsArena({
  state,
  size,
  viewerPlayerId,
  onGridTap,
}: {
  state: StonePaperScissorsState;
  size: number;
  viewerPlayerId: PlayerId;
  onGridTap?: (cellIndex: number) => void;
}) {
  const outerW = Math.min(size, 368);
  const reducedMotion = useReducedMotion();

  const viewerId =
    state.localPassMode && state.localActiveHumanId !== null
      ? state.localActiveHumanId
      : viewerPlayerId;
  const me = state.players.find((p) => p.id === viewerId) ?? state.players[0];
  const myPal = PLAYERS[me?.id ?? 0];

  const isRevealPhase = state.phase === 'reveal' || state.finished;
  const revealElapsed = state.finished
    ? SPS_REVEAL_DURATION
    : Math.max(0, SPS_REVEAL_DURATION - state.revealTimer);

  // Countdown inside reveal window: 3 -> 2 -> 1 -> REVEAL! (no engine timing changes needed)
  const countdownStep = !isRevealPhase
    ? null
    : state.finished || revealElapsed >= 0.84
    ? 'REVEAL'
    : revealElapsed >= 0.56
    ? '1'
    : revealElapsed >= 0.28
    ? '2'
    : '3';
  const showActualHands = countdownStep === 'REVEAL';
  const showPassCover = state.localPassMode && state.localPassHidden && !isRevealPhase;

  const [pendingPick, setPendingPick] = useState<SpsMove | null>(null);

  // Clear local spring preview when a new round starts
  useEffect(() => {
    if (state.phase === 'pick' && !me?.locked) {
      setPendingPick(null);
    }
  }, [state.roundNumber, state.phase, me?.locked]);

  // Lightweight built-in Animated values (Expo SDK 52 native + web compatible)
  const floatAnim = useRef(new Animated.Value(0)).current;
  const shakeAnim = useRef(new Animated.Value(0)).current;
  const lockCenterAnim = useRef(new Animated.Value(0)).current;
  const revealPopAnim = useRef(new Animated.Value(0.85)).current;
  const winPulseAnim = useRef(new Animated.Value(1)).current;
  const pickScales = useRef<Record<SpsMove, Animated.Value>>({
    stone: new Animated.Value(1),
    paper: new Animated.Value(1),
    scissors: new Animated.Value(1),
  }).current;

  // Idle subtle floating animation
  useEffect(() => {
    if (reducedMotion || isRevealPhase) {
      floatAnim.setValue(0);
      return;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(floatAnim, {
          toValue: -5,
          duration: 1050,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: USE_NATIVE_DRIVER,
        }),
        Animated.timing(floatAnim, {
          toValue: 3,
          duration: 1050,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: USE_NATIVE_DRIVER,
        }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [reducedMotion, isRevealPhase, floatAnim]);

  // Lock-in slide to center stage
  useEffect(() => {
    const locked = Boolean(me?.locked) && !isRevealPhase;
    if (reducedMotion) {
      lockCenterAnim.setValue(locked ? 1 : 0);
      return;
    }
    Animated.spring(lockCenterAnim, {
      toValue: locked ? 1 : 0,
      friction: 6,
      tension: 120,
      useNativeDriver: USE_NATIVE_DRIVER,
    }).start();
  }, [me?.locked, isRevealPhase, reducedMotion, lockCenterAnim]);

  // Reveal countdown pump/shake animation (3, 2, 1)
  useEffect(() => {
    if (!isRevealPhase || showActualHands || reducedMotion) {
      shakeAnim.setValue(0);
      return;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(shakeAnim, {
          toValue: -10,
          duration: 110,
          easing: Easing.out(Easing.quad),
          useNativeDriver: USE_NATIVE_DRIVER,
        }),
        Animated.timing(shakeAnim, {
          toValue: 4,
          duration: 110,
          easing: Easing.in(Easing.quad),
          useNativeDriver: USE_NATIVE_DRIVER,
        }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [isRevealPhase, showActualHands, reducedMotion, shakeAnim]);

  // Simultaneous reveal pop + winner celebration pulse
  useEffect(() => {
    if (!showActualHands) {
      revealPopAnim.setValue(0.85);
      winPulseAnim.setValue(1);
      return;
    }
    if (reducedMotion) {
      revealPopAnim.setValue(1);
      winPulseAnim.setValue(1);
      return;
    }
    Animated.spring(revealPopAnim, {
      toValue: 1,
      friction: 5,
      tension: 145,
      useNativeDriver: USE_NATIVE_DRIVER,
    }).start();

    const pulse = Animated.loop(
      Animated.sequence([
        Animated.timing(winPulseAnim, {
          toValue: 1.09,
          duration: 340,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: USE_NATIVE_DRIVER,
        }),
        Animated.timing(winPulseAnim, {
          toValue: 1.0,
          duration: 340,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: USE_NATIVE_DRIVER,
        }),
      ])
    );
    pulse.start();
    return () => pulse.stop();
  }, [showActualHands, reducedMotion, revealPopAnim, winPulseAnim]);

  const handleSelectMove = (mv: SpsMove) => {
    if (isRevealPhase || me?.locked) return;
    setPendingPick(mv);
    tapHaptic('heavy');
    if (!reducedMotion) {
      Animated.sequence([
        Animated.spring(pickScales[mv], {
          toValue: 1.18,
          friction: 4,
          tension: 200,
          useNativeDriver: USE_NATIVE_DRIVER,
        }),
        Animated.spring(pickScales[mv], {
          toValue: 1.04,
          friction: 5,
          tension: 140,
          useNativeDriver: USE_NATIVE_DRIVER,
        }),
      ]).start();
    }
    onGridTap?.(encodeSpsMove(mv));
  };

  // Clear viewer-relative round outcome banner: YOU WIN / YOU LOSE / DRAW
  const outcomeInfo = useMemo(() => {
    if (!showActualHands) return null;
    if (state.lastWinnerIds.length === 0) {
      return { text: 'DRAW', bg: '#FFFFFF', color: '#000000' };
    }
    if (state.lastWinnerIds.includes(viewerId)) {
      return { text: 'YOU WIN!', bg: '#22C55E', color: '#FFFFFF' };
    }
    return { text: 'YOU LOSE', bg: '#EF4444', color: '#FFFFFF' };
  }, [showActualHands, state.lastWinnerIds, viewerId]);

  const pillBg =
    showActualHands && outcomeInfo
      ? outcomeInfo.bg
      : isRevealPhase
      ? '#FFFFFF'
      : myPal.main;
  const pillColor =
    showActualHands && outcomeInfo
      ? outcomeInfo.color
      : isRevealPhase
      ? '#000000'
      : myPal.text;

  const lockScale = lockCenterAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [0.82, 1.08],
  });
  const lockTranslateY = lockCenterAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [26, 0],
  });

  const shownLockedMove = !state.localPassMode ? me?.choice ?? pendingPick : null;

  return (
    <View style={[styles.outer, { width: outerW }]}>
      {/* Top status / countdown / result banner */}
      <View style={[styles.bannerPill, { backgroundColor: pillBg }]}>
        <Text style={[styles.bannerTxt, { color: pillColor }]}>
          {showActualHands && outcomeInfo
            ? `${outcomeInfo.text} · ${state.lastBanner || ''}`
            : isRevealPhase
            ? `GET READY... ${countdownStep}!`
            : showPassCover
            ? `PASS TO ${myPal.short} ${myPal.name.toUpperCase()}`
            : me?.locked
            ? `${myPal.short} LOCKED IN · WAITING...`
            : `${myPal.short} · R${state.roundNumber} · PICK YOUR HAND`}
        </Text>
      </View>

      {/* Center countdown overlay badge during 3, 2, 1 */}
      {isRevealPhase && !showActualHands && (
        <View style={styles.countdownBadge}>
          <Text style={styles.countdownNum}>{countdownStep}</Text>
        </View>
      )}

      {/* Player hands grid (all hands remain strictly hidden before reveal!) */}
      <View style={[styles.handsGrid, { width: outerW }]}>
        {state.players.map((p) => {
          const pal = PLAYERS[p.id];
          const canSeeOwn = !state.localPassMode && p.id === viewerId && p.choice !== null;
          const handMove: SpsMove | 'mystery' =
            showActualHands && p.choice
              ? p.choice
              : canSeeOwn && p.choice
              ? p.choice
              : 'mystery';
          const isWinner = showActualHands && p.lastRoundWon;
          const showQ = handMove === 'mystery';

          const handTransform =
            isRevealPhase && !showActualHands
              ? [{ translateY: shakeAnim }]
              : showActualHands && isWinner
              ? [{ scale: Animated.multiply(revealPopAnim, winPulseAnim) }]
              : showActualHands
              ? [{ scale: revealPopAnim }]
              : [{ translateY: floatAnim }];

          return (
            <View
              key={p.id}
              style={[
                styles.playerCard,
                {
                  backgroundColor: isWinner ? pal.light : '#FFFFFF',
                  borderColor: isWinner ? '#FACC15' : pal.main,
                  borderWidth: isWinner ? 4 : 2.5,
                },
              ]}
            >
              <View style={[styles.playerBadge, { backgroundColor: pal.main }]}>
                <Text style={[styles.playerBadgeTxt, { color: pal.text }]}>
                  {pal.short} {pal.name.toUpperCase()} · {p.wins}/{state.winTarget}
                </Text>
              </View>

              <Animated.View style={{ transform: handTransform, marginVertical: 2 }}>
                <SpsHandSvg
                  move={handMove}
                  sleeveColor={pal.main}
                  sleeveDark={pal.dark}
                  size={state.players.length > 2 ? 64 : 78}
                  showQuestionMark={showQ}
                />
              </Animated.View>

              <Text style={[styles.cardStatus, isWinner && { color: '#15803D' }]}>
                {showActualHands
                  ? isWinner
                    ? '★ WINNER +1'
                    : state.lastWinnerIds.length === 0
                    ? 'DRAW'
                    : 'LOSE'
                  : p.locked
                  ? canSeeOwn && p.choice
                    ? spsMoveLabel(p.choice)
                    : 'LOCKED'
                  : 'CHOOSING...'}
              </Text>
            </View>
          );
        })}
      </View>

      {/* Center Lock-In Stage: glides locked choice cleanly into the center */}
      {!isRevealPhase && me?.locked && shownLockedMove && (
        <Animated.View
          style={[
            styles.lockStage,
            {
              width: outerW,
              borderColor: myPal.main,
              backgroundColor: myPal.light,
              transform: [{ translateY: lockTranslateY }, { scale: lockScale }],
            },
          ]}
        >
          <SpsHandSvg
            move={shownLockedMove}
            sleeveColor={myPal.main}
            sleeveDark={myPal.dark}
            size={64}
          />
          <View style={{ flex: 1 }}>
            <Text style={[styles.lockTitle, { color: myPal.dark }]}>
              {myPal.short} LOCKED: {spsMoveLabel(shownLockedMove)}
            </Text>
            <Text style={styles.lockSub}>Hidden from rivals until reveal!</Text>
          </View>
        </Animated.View>
      )}

      {/* Pass-the-phone curtain for local multi-human privacy */}
      {showPassCover ? (
        <Pressable
          accessibilityRole="button"
          onPress={() => {
            tapHaptic('medium');
            onGridTap?.(SPS_PASS_READY_TAP);
          }}
          style={[
            styles.passBtn,
            {
              width: outerW,
              backgroundColor: myPal.main,
              borderBottomColor: myPal.dark,
            },
          ]}
        >
          <SpsHandSvg move="mystery" sleeveColor={myPal.dark} sleeveDark={myPal.dark} size={44} showQuestionMark />
          <Text style={[styles.passTxt, { color: myPal.text }]}>
            {myPal.short} {myPal.name.toUpperCase()} — TAP TO PICK
          </Text>
        </Pressable>
      ) : !isRevealPhase && !me?.locked ? (
        /* Three large illustrated hand gesture choices */
        <View style={[styles.pickRow, { width: outerW }]}>
          {SPS_MOVES.map((mv) => (
            <Animated.View
              key={mv}
              style={{
                flex: 1,
                transform: [{ translateY: floatAnim }, { scale: pickScales[mv] }],
              }}
            >
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={spsMoveLabel(mv)}
                onPress={() => handleSelectMove(mv)}
                style={[
                  styles.pickBtn,
                  {
                    backgroundColor: '#FFFFFF',
                    borderColor: myPal.main,
                    borderBottomColor: myPal.dark,
                  },
                ]}
              >
                <SpsHandSvg
                  move={mv}
                  sleeveColor={myPal.main}
                  sleeveDark={myPal.dark}
                  size={66}
                />
                <Text style={styles.pickTxt}>{spsMoveLabel(mv)}</Text>
              </Pressable>
            </Animated.View>
          ))}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  outer: {
    alignItems: 'center',
    gap: 10,
  },
  bannerPill: {
    paddingHorizontal: 16,
    paddingVertical: 6,
    borderRadius: 99,
    borderWidth: 2.5,
    borderColor: OUTLINE,
  },
  bannerTxt: {
    fontWeight: '900',
    fontSize: 13,
    letterSpacing: 0.5,
  },
  countdownBadge: {
    width: 58,
    height: 58,
    borderRadius: 29,
    backgroundColor: '#FFBE0B',
    borderWidth: 3.5,
    borderColor: OUTLINE,
    alignItems: 'center',
    justifyContent: 'center',
    marginVertical: -4,
    zIndex: 10,
  },
  countdownNum: {
    fontSize: 30,
    fontWeight: '900',
    color: OUTLINE,
  },
  handsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    gap: 8,
  },
  playerCard: {
    width: '48.5%',
    borderRadius: 18,
    paddingVertical: 8,
    paddingHorizontal: 6,
    alignItems: 'center',
    gap: 2,
  },
  playerBadge: {
    paddingHorizontal: 9,
    paddingVertical: 2,
    borderRadius: 99,
    borderWidth: 1.5,
    borderColor: OUTLINE,
  },
  playerBadgeTxt: {
    fontSize: 9.5,
    fontWeight: '900',
    letterSpacing: 0.4,
  },
  cardStatus: {
    fontSize: 10.5,
    fontWeight: '900',
    color: '#334155',
    letterSpacing: 0.4,
  },
  lockStage: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderWidth: 3,
    borderRadius: 18,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  lockTitle: {
    fontSize: 14,
    fontWeight: '900',
  },
  lockSub: {
    fontSize: 11,
    fontWeight: '700',
    color: '#475569',
  },
  passBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    borderWidth: 3,
    borderColor: OUTLINE,
    borderBottomWidth: 6,
    borderRadius: 20,
    paddingVertical: 14,
    paddingHorizontal: 16,
  },
  passTxt: {
    fontSize: 14,
    fontWeight: '900',
    letterSpacing: 0.4,
  },
  pickRow: {
    flexDirection: 'row',
    gap: 8,
    paddingTop: 2,
  },
  pickBtn: {
    borderWidth: 3,
    borderBottomWidth: 6,
    borderRadius: 20,
    paddingVertical: 8,
    paddingHorizontal: 4,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
  },
  pickTxt: {
    fontSize: 10.5,
    fontWeight: '900',
    color: OUTLINE,
    letterSpacing: 0.5,
  },
});
