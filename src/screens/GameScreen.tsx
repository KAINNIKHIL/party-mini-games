import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Platform,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import {
  BoardVariant,
  EMPTY_INPUT,
  GameId,
  GameInput,
  GameMeta,
  OnlineRoomState,
  PlayerId,
  PlayerSlot,
  RoundResult,
} from '../types';
import { GAME_ENGINES } from '../games/registry';
import { PLAYERS, THEME } from '../theme';
import { GameArenaView } from '../components/GameArenaSvg';
import { PlayerControlPad } from '../components/CornerControls';
import { FullScreenControlsOverlay } from '../components/FullScreenControlsOverlay';
import { ScorePodium } from '../components/ScorePodium';
import { ArcadeButton } from '../components/ArcadeButton';
import { HomeBannerAd } from '../components/HomeBannerAd';
import { areAdsEnabled } from '../config/adsConfig';
import { preloadOnlineInterstitial } from '../services/interstitialAd';
import { errorHaptic, playCueTone, successHaptic, tapHaptic } from '../components/SoundFeedback';
import {
  FlappyCountdownLabel,
  FlappyCountdownOverlay,
} from '../components/FlappyCountdownOverlay';
import { SEQUENCE_PADS } from '../games/sequenceMaster';
import { sanitizeInvisiblePathForViewer } from '../games/invisiblePath';
import { sanitizePenaltyPanicForViewer } from '../games/penaltyPanic';
import { sanitizeStonePaperScissorsForViewer } from '../games/stonePaperScissors';
import { OnlineClient } from '../net/onlineClient';

interface Props {
  game: GameMeta;
  variant: BoardVariant;
  players: PlayerSlot[];
  activePlayers: PlayerId[];
  seed: number;
  onlineRoom: OnlineRoomState;
  onlineClient: OnlineClient | null;
  remoteState?: unknown;
  remoteCountdown?: number | null;
  remoteInputsRef: React.MutableRefObject<Record<PlayerId, GameInput>>;
  onRoundComplete: (result: RoundResult) => void;
  onPlayAgain: () => void;
  onExit: () => void;
}

const ARENAS_WITH_OWN_HEADER_PILL: ReadonlySet<GameId> = new Set([
  'classic_board',
  'sequence_master',
  'laser_lab',
  'invisible_path',
  'penalty_panic',
  'mini_cricket',
  'bullseye_battle',
  'mini_golf',
  'tower_trouble',
  'target_frenzy',
  'stone_paper_scissors',
]);

const FLAPPY_COUNTDOWN_DURATION = 3.6;

function getFlappyCountdownLabel(cd: number): FlappyCountdownLabel | null {
  if (cd <= 0) return null;
  if (cd > 2.6) return '3';
  if (cd > 1.6) return '2';
  if (cd > 0.6) return '1';
  return 'GO!';
}

function getCountdownStage(gameId: GameId, cd: number): number {
  if (gameId === 'flappy_challenge') {
    if (cd > 2.6) return 4;
    if (cd > 1.6) return 3;
    if (cd > 0.6) return 2;
    if (cd > 0) return 1;
    return 0;
  }
  return cd > 1.4 ? 3 : cd > 0.7 ? 2 : cd > 0.15 ? 1 : 0;
}

function isRemoteMatchAlreadyLive(
  remoteCountdown: number | null | undefined,
  remoteState: unknown
): boolean {
  if (remoteCountdown === 0) return true;
  const elapsedVal = (remoteState as { elapsed?: number } | undefined)?.elapsed;
  return typeof elapsedVal === 'number' && elapsedVal > 0;
}

export function GameScreen({
  game,
  variant,
  players,
  activePlayers,
  seed,
  onlineRoom,
  onlineClient,
  remoteState,
  remoteCountdown = null,
  remoteInputsRef,
  onRoundComplete,
  onPlayAgain,
  onExit,
}: Props) {
  const { width, height } = useWindowDimensions();
  const engine = useMemo(() => GAME_ENGINES[game.id], [game.id]);

  const inOnline = onlineRoom.connected && onlineRoom.roomCode.length > 0;
  const isOnlineGuest = inOnline && !onlineRoom.isHost;
  const isOnlineHost = inOnline && onlineRoom.isHost;

  const playersRef = useRef(players);
  playersRef.current = players;
  const activePlayersRef = useRef(activePlayers);
  activePlayersRef.current = activePlayers;
  const onlineRoomPlayersRef = useRef(onlineRoom.players);
  onlineRoomPlayersRef.current = onlineRoom.players;
  const activeKey = activePlayers.join(',');
  const remoteCountdownRef = useRef(remoteCountdown);
  remoteCountdownRef.current = remoteCountdown;
  const remoteStateRef = useRef(remoteState);
  remoteStateRef.current = remoteState;

  const initialCountdown = useMemo(
    () =>
      game.id === 'flappy_challenge'
        ? FLAPPY_COUNTDOWN_DURATION
        : game.controls === 'board_tap' || game.controls === 'single_tap'
        ? 0
        : 2.2,
    [game.id, game.controls]
  );

  const [countdown, setCountdown] = useState(() =>
    isOnlineGuest && isRemoteMatchAlreadyLive(remoteCountdown, remoteState)
      ? 0
      : initialCountdown
  );
  const countdownRef = useRef(countdown);
  countdownRef.current = countdown;
  const localHumanCount = useMemo(
    () => activePlayers.filter((id) => !players[id]?.isBot).length,
    [activePlayers, players]
  );

  const initEngineState = useCallback(() => {
    const fresh: any = engine.createInitialState({
      activePlayers: activePlayersRef.current,
      variant,
      seed,
    });
    if (game.id === 'invisible_path') {
      // Enable turn-based privacy curtain when 2+ humans share one local device
      fresh.localPassMode = !inOnline && localHumanCount > 1;
    }
    if (game.id === 'stone_paper_scissors') {
      fresh.localPassMode = !inOnline && localHumanCount > 1;
      fresh.localPassHidden = fresh.localPassMode;
      fresh.localActiveHumanId = activePlayersRef.current.find((id) => !playersRef.current[id]?.isBot) ?? activePlayersRef.current[0] ?? 0;
    }
    return fresh;
  }, [engine, game.id, activeKey, inOnline, localHumanCount, seed, variant]);

  const [simState, setSimState] = useState<any>(() => initEngineState());
  const [result, setResult] = useState<RoundResult | null>(null);
  const [paused, setPaused] = useState(false);
  const [soundEnabled, setSoundEnabled] = useState(true);

  const stateRef = useRef<any>(simState);
  const inputsRef = useRef<Record<PlayerId, GameInput>>({
    0: EMPTY_INPUT(),
    1: EMPTY_INPUT(),
    2: EMPTY_INPUT(),
    3: EMPTY_INPUT(),
  });
  const reportedResultRef = useRef(false);
  const lastSnapshotSendRef = useRef(0);
  const lastKoSeqRef = useRef(0);
  const lastSyncSeqRef = useRef(0);
  const lastSoundSeqRef = useRef(0);
  const lastFlappyCountdownStageRef = useRef<FlappyCountdownLabel | null>(null);
  const countdownCompletedRef = useRef(
    initialCountdown === 0 ||
      (isOnlineGuest && isRemoteMatchAlreadyLive(remoteCountdown, remoteState))
  );
  const pausedRef = useRef(paused);
  pausedRef.current = paused;
  const onlineStatusRef = useRef(onlineRoom.status);
  onlineStatusRef.current = onlineRoom.status;
  const resultTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showFinalResult = useCallback(
    (res: RoundResult, delayMs = 0) => {
      if (reportedResultRef.current) return;
      reportedResultRef.current = true;
      successHaptic();
      // Report match result immediately so the server updates grand totals BEFORE the podium appears
      onRoundComplete(res);
      if (delayMs > 0) {
        resultTimerRef.current = setTimeout(() => {
          setResult(res);
        }, delayMs);
      } else {
        setResult(res);
      }
    },
    [onRoundComplete]
  );

  // Preload interstitial strictly for online matches (shown only AFTER completion on exit)
  useEffect(() => {
    if (inOnline) {
      preloadOnlineInterstitial();
    }
  }, [inOnline, seed]);

  // Reset cleanly ONLY when game/variant/seed/player-slot-ids actually change
  useEffect(() => {
    if (resultTimerRef.current) {
      clearTimeout(resultTimerRef.current);
      resultTimerRef.current = null;
    }
    const fresh = initEngineState();
    stateRef.current = fresh;
    setSimState(fresh);
    setResult(null);
    reportedResultRef.current = false;
    lastKoSeqRef.current = 0;
    lastSyncSeqRef.current = 0;
    lastSoundSeqRef.current = 0;
    lastFlappyCountdownStageRef.current = null;
    setPaused(false);
    const alreadyLiveOnGuest =
      isOnlineGuest &&
      isRemoteMatchAlreadyLive(remoteCountdownRef.current, remoteStateRef.current);
    const initialCd = alreadyLiveOnGuest ? 0 : initialCountdown;
    countdownCompletedRef.current = initialCd === 0;
    countdownRef.current = initialCd;
    setCountdown(initialCd);
    inputsRef.current = {
      0: EMPTY_INPUT(),
      1: EMPTY_INPUT(),
      2: EMPTY_INPUT(),
      3: EMPTY_INPUT(),
    };
    return () => {
      if (resultTimerRef.current) {
        clearTimeout(resultTimerRef.current);
        resultTimerRef.current = null;
      }
    };
  }, [initEngineState, initialCountdown, isOnlineGuest]);

  // Optional audio & haptic feedback for Sequence Master cues/hits/errors
  useEffect(() => {
    if (game.id !== 'sequence_master' || !simState) return;
    const seq = typeof simState.soundSeq === 'number' ? simState.soundSeq : 0;
    if (seq === lastSoundSeqRef.current) return;
    lastSoundSeqRef.current = seq;
    const padMeta =
      simState.soundPad !== null && simState.soundPad !== undefined
        ? SEQUENCE_PADS[simState.soundPad]
        : null;
    if (simState.soundKind === 'wrong') {
      errorHaptic();
      if (soundEnabled) playCueTone(155, 280, 'sawtooth');
    } else if (simState.soundKind === 'clear') {
      successHaptic();
      if (soundEnabled) playCueTone(587.33, 240, 'triangle');
    } else if (simState.soundKind === 'ok' && padMeta) {
      tapHaptic('light');
      if (soundEnabled) playCueTone(padMeta.freqHz, 130, 'sine');
    } else if (simState.soundKind === 'cue' && padMeta) {
      if (soundEnabled) playCueTone(padMeta.freqHz, 175, 'triangle');
    }
  }, [game.id, simState?.soundSeq, simState?.soundPad, simState?.soundKind, soundEnabled]);

  // Apply authoritative snapshots & host-driven countdown on online guests
  useEffect(() => {
    if (!isOnlineGuest) return;

    if (typeof remoteCountdown === 'number') {
      const nextCd = Math.max(0, remoteCountdown);
      // Never allow a late/stale snapshot with countdown > 0 to resurrect the overlay after completion
      if (countdownCompletedRef.current && nextCd > 0) {
        // ignore stale countdown
      } else {
        if (nextCd === 0) {
          countdownCompletedRef.current = true;
        }
        setCountdown(nextCd);
      }
    }

    if (remoteState) {
      stateRef.current = remoteState;
      setSimState(remoteState);

      // Safety fallback if an older snapshot/server omits countdown while gameplay is already ticking
      const elapsedVal = (remoteState as { elapsed?: number }).elapsed;
      if (
        !countdownCompletedRef.current &&
        typeof remoteCountdown !== 'number' &&
        typeof elapsedVal === 'number' &&
        elapsedVal > 0
      ) {
        countdownCompletedRef.current = true;
        setCountdown(0);
      }

      const res = engine.getResult(remoteState);
      if (res && !reportedResultRef.current) {
        const delay = game.id === 'classic_board' && variant === 'tictactoe' ? 850 : 250;
        showFinalResult(res, delay);
      }
    }
  }, [isOnlineGuest, remoteState, remoteCountdown, engine, game.id, variant, showFinalResult]);

  const flappyCountdownLabel =
    game.id === 'flappy_challenge' && countdown > 0
      ? getFlappyCountdownLabel(countdown)
      : null;

  // Subtle audio & haptic feedback for Flappy Challenge countdown (deduped per stage)
  useEffect(() => {
    if (game.id !== 'flappy_challenge' || !flappyCountdownLabel) return;
    if (lastFlappyCountdownStageRef.current === flappyCountdownLabel) return;
    lastFlappyCountdownStageRef.current = flappyCountdownLabel;
    if (flappyCountdownLabel === 'GO!') {
      successHaptic();
      if (soundEnabled) playCueTone(660, 220, 'triangle');
    } else {
      tapHaptic('light');
      if (soundEnabled) playCueTone(440, 120, 'triangle');
    }
  }, [game.id, flappyCountdownLabel, soundEnabled]);

  // Main fixed-timestep simulation loop (local & online host)
  useEffect(() => {
    if (isOnlineGuest) return;

    let rafId = 0;
    let lastTs = 0;
    let accum = 0;
    let elapsedTotal = 0;
    let countdownLeft = initialCountdown;
    let lastCountdownStage = getCountdownStage(game.id, countdownLeft);
    const fixedDt = 1 / 60;

    const sendSnapshot = (nowMs: number, cdValue: number) => {
      if (!isOnlineHost || !onlineClient) return;
      lastSnapshotSendRef.current = nowMs;
      if (game.id === 'invisible_path') {
        // Send strictly sanitized per-guest views so private paths & progress NEVER leak
        for (const member of onlineRoomPlayersRef.current) {
          if (member.isBot || member.clientId === onlineRoom.selfClientId) continue;
          onlineClient.sendPrivateSnapshot(
            member.clientId,
            game.id,
            sanitizeInvisiblePathForViewer(stateRef.current, member.playerId),
            cdValue
          );
        }
      } else if (game.id === 'penalty_panic') {
        // Hide the keeper's secret dive zone from the striker until kick resolution
        for (const member of onlineRoomPlayersRef.current) {
          if (member.isBot || member.clientId === onlineRoom.selfClientId) continue;
          onlineClient.sendPrivateSnapshot(
            member.clientId,
            game.id,
            sanitizePenaltyPanicForViewer(stateRef.current, member.playerId),
            cdValue
          );
        }
      } else if (game.id === 'stone_paper_scissors') {
        // Hide rivals' secret Stone/Paper/Scissors picks until everyone locks & reveals
        for (const member of onlineRoomPlayersRef.current) {
          if (member.isBot || member.clientId === onlineRoom.selfClientId) continue;
          onlineClient.sendPrivateSnapshot(
            member.clientId,
            game.id,
            sanitizeStonePaperScissorsForViewer(stateRef.current, member.playerId),
            cdValue
          );
        }
      } else {
        onlineClient.broadcastSnapshot(game.id, stateRef.current, cdValue);
      }
    };

    const tick = (now: number) => {
      rafId = requestAnimationFrame(tick);
      if (lastTs === 0) {
        lastTs = now;
        if (isOnlineHost && countdownLeft > 0) {
          sendSnapshot(now, countdownLeft);
        }
        return;
      }
      const dt = Math.min(0.05, (now - lastTs) / 1000);
      lastTs = now;

      if (
        pausedRef.current ||
        reportedResultRef.current ||
        (isOnlineHost && onlineStatusRef.current === 'reconnecting')
      ) {
        return;
      }

      if (countdownLeft > 0) {
        if (game.id === 'flappy_challenge') {
          // Discard any buffered taps during the Flappy Challenge countdown
          for (const pid of [0, 1, 2, 3] as PlayerId[]) {
            inputsRef.current[pid].tap = false;
            remoteInputsRef.current[pid].tap = false;
          }
        }
        countdownLeft = Math.max(0, countdownLeft - dt);
        countdownRef.current = countdownLeft;
        if (countdownLeft === 0) {
          countdownCompletedRef.current = true;
        }
        setCountdown(countdownLeft);

        // Broadcast authoritative countdown to all Guests (~20Hz + immediately on stage transitions)
        const stage = getCountdownStage(game.id, countdownLeft);
        if (
          isOnlineHost &&
          onlineClient &&
          (stage !== lastCountdownStage || countdownLeft === 0 || now - lastSnapshotSendRef.current > 48)
        ) {
          lastCountdownStage = stage;
          sendSnapshot(now, countdownLeft);
        }
        return;
      }

      elapsedTotal += dt;
      accum += dt;

      let stepped = false;
      while (accum >= fixedDt) {
        accum -= fixedDt;
        const stepInputs: Record<PlayerId, GameInput> = {
          0: EMPTY_INPUT(),
          1: EMPTY_INPUT(),
          2: EMPTY_INPUT(),
          3: EMPTY_INPUT(),
        };

        for (const id of activePlayersRef.current) {
          const slot = playersRef.current[id];
          const onlineMember = isOnlineHost
            ? onlineRoomPlayersRef.current.find((m) => m.playerId === id)
            : undefined;
          if (isOnlineHost && onlineMember?.isBot) {
            // Host authoritatively simulates optional online bots using real game AI
            stepInputs[id] = engine.computeBotInput(
              stateRef.current,
              id,
              elapsedTotal
            );
          } else if (isOnlineHost && id !== onlineRoom.selfPlayerId) {
            stepInputs[id] = { ...remoteInputsRef.current[id] };
            // Clear edge-triggered flags
            remoteInputsRef.current[id].tap = false;
            remoteInputsRef.current[id].gridTap = null;
          } else if (!inOnline && slot?.isBot) {
            stepInputs[id] = engine.computeBotInput(
              stateRef.current,
              id,
              elapsedTotal
            );
          } else {
            stepInputs[id] = { ...inputsRef.current[id] };
            inputsRef.current[id].tap = false;
            inputsRef.current[id].gridTap = null;
          }
        }

        stateRef.current = engine.step(stateRef.current, fixedDt, stepInputs);
        stepped = true;
      }

      if (stepped) {
        setSimState(stateRef.current);

        // Broadcast snapshots at ~20Hz AND immediately whenever a knockout, turn change, or tile capture batch occurs
        const curKoSeq = typeof stateRef.current?.koSeq === 'number' ? stateRef.current.koSeq : 0;
        const koHappened = curKoSeq !== lastKoSeqRef.current;
        if (koHappened) lastKoSeqRef.current = curKoSeq;

        const curSyncSeq =
          (typeof stateRef.current?.turnSeq === 'number' ? stateRef.current.turnSeq : 0) +
          (typeof stateRef.current?.soundSeq === 'number' ? stateRef.current.soundSeq : 0) +
          (typeof stateRef.current?.rotateSeq === 'number' ? stateRef.current.rotateSeq : 0);
        const syncEvent = curSyncSeq !== lastSyncSeqRef.current;
        if (syncEvent) lastSyncSeqRef.current = curSyncSeq;

        if (isOnlineHost && onlineClient && (koHappened || syncEvent || now - lastSnapshotSendRef.current > 48)) {
          sendSnapshot(now, 0);
        }

        const res = engine.getResult(stateRef.current);
        if (res && !reportedResultRef.current) {
          if (isOnlineHost && onlineClient) {
            sendSnapshot(now, 0);
          }
          const delay = game.id === 'classic_board' && variant === 'tictactoe' ? 850 : 300;
          showFinalResult(res, delay);
        }
      }
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [
    engine,
    game.id,
    initialCountdown,
    variant,
    activeKey,
    inOnline,
    isOnlineHost,
    isOnlineGuest,
    onlineClient,
    onlineRoom.selfPlayerId,
    remoteInputsRef,
    showFinalResult,
    seed,
  ]);

  const sendJoystick = useCallback(
    (playerId: PlayerId, steerX: number, steerY: number, active: boolean) => {
      inputsRef.current[playerId].steerX = steerX;
      inputsRef.current[playerId].steerY = steerY;
      inputsRef.current[playerId].stickActive = active;
      if (isOnlineGuest && onlineClient && onlineRoom.selfPlayerId !== null) {
        onlineClient.sendInput(onlineRoom.selfPlayerId, { ...inputsRef.current[playerId] });
      }
    },
    [isOnlineGuest, onlineClient, onlineRoom.selfPlayerId]
  );

  const sendAim = useCallback(
    (playerId: PlayerId, aimX: number, aimY: number, active: boolean) => {
      inputsRef.current[playerId].aimX = aimX;
      inputsRef.current[playerId].aimY = aimY;
      inputsRef.current[playerId].aimActive = active;
      if (isOnlineGuest && onlineClient && onlineRoom.selfPlayerId !== null) {
        onlineClient.sendInput(onlineRoom.selfPlayerId, { ...inputsRef.current[playerId] });
      }
    },
    [isOnlineGuest, onlineClient, onlineRoom.selfPlayerId]
  );

  const sendAction = useCallback(
    (playerId: PlayerId, pressed: boolean) => {
      inputsRef.current[playerId].action = pressed;
      if (isOnlineGuest && onlineClient && onlineRoom.selfPlayerId !== null) {
        onlineClient.sendInput(onlineRoom.selfPlayerId, { ...inputsRef.current[playerId] });
      }
    },
    [isOnlineGuest, onlineClient, onlineRoom.selfPlayerId]
  );

  const sendControl = useCallback(
    (playerId: PlayerId, field: 'left' | 'right' | 'up' | 'action', pressed: boolean) => {
      inputsRef.current[playerId][field] = pressed;
      if (isOnlineGuest && onlineClient && onlineRoom.selfPlayerId !== null) {
        onlineClient.sendInput(onlineRoom.selfPlayerId, { ...inputsRef.current[playerId] });
      }
    },
    [isOnlineGuest, onlineClient, onlineRoom.selfPlayerId]
  );

  const sendTap = useCallback(
    (playerId: PlayerId) => {
      if (game.id === 'flappy_challenge' && countdownRef.current > 0) {
        return;
      }
      inputsRef.current[playerId].tap = true;
      if (isOnlineGuest && onlineClient && onlineRoom.selfPlayerId !== null) {
        onlineClient.sendInput(onlineRoom.selfPlayerId, {
          ...inputsRef.current[playerId],
          tap: true,
        });
        inputsRef.current[playerId].tap = false;
      }
    },
    [game.id, isOnlineGuest, onlineClient, onlineRoom.selfPlayerId]
  );

  const handleGridTap = useCallback(
    (cellIndex: number) => {
      if (
        game.id !== 'classic_board' &&
        game.id !== 'sequence_master' &&
        game.id !== 'laser_lab' &&
        game.id !== 'invisible_path' &&
        game.id !== 'penalty_panic' &&
        game.id !== 'mini_cricket' &&
        game.id !== 'bullseye_battle' &&
        game.id !== 'mini_golf' &&
        game.id !== 'tower_trouble' &&
        game.id !== 'target_frenzy' &&
        game.id !== 'stone_paper_scissors'
      ) {
        return;
      }
      const curState = stateRef.current;
      if (!curState || curState.finished || reportedResultRef.current) return;

      // Reject stale/overlapping taps during Memory Match resolution or after 2 cards picked
      if (
        game.id === 'classic_board' &&
        curState.variant === 'memory' &&
        (curState.resolveTimer > 0 ||
          curState.turnCardCount >= 2 ||
          (curState.turnPhase !== 'pick_first' && curState.turnPhase !== 'pick_second'))
      ) {
        return;
      }

      // Reject taps in Sequence Master unless actively accepting input
      if (game.id === 'sequence_master' && curState.phase !== 'input') {
        return;
      }

      // Reject taps during Penalty Panic kick animation
      if (game.id === 'penalty_panic' && curState.phase === 'kick_anim') {
        return;
      }
      if (game.id === 'bullseye_battle' && curState.phase !== 'aim') {
        return;
      }
      if (game.id === 'mini_golf' && curState.phase !== 'aim') {
        return;
      }
      if (game.id === 'tower_trouble' && curState.phase !== 'aim') {
        return;
      }
      if (game.id === 'stone_paper_scissors' && curState.phase !== 'pick') {
        return;
      }
      if (
        game.id === 'mini_cricket' &&
        curState.phase !== 'bowl_pick' &&
        curState.phase !== 'ball_flight'
      ) {
        return;
      }

      // Reject taps during Invisible Path local pass curtain
      if (game.id === 'invisible_path' && curState.localPassMode && curState.turnPassTimer > 0) {
        return;
      }

      // Determine target player ID for this tap
      let targetPlayer: PlayerId;
      if (inOnline) {
        if (onlineRoom.selfPlayerId === null) return;
        targetPlayer = onlineRoom.selfPlayerId;
        if (
          (game.id === 'classic_board' ||
            game.id === 'sequence_master' ||
            game.id === 'penalty_panic' ||
            game.id === 'mini_cricket' ||
            game.id === 'bullseye_battle' ||
            game.id === 'mini_golf' ||
            game.id === 'tower_trouble') &&
          (curState?.activePlayers?.[curState.currentTurnIdx] ?? 0) !== onlineRoom.selfPlayerId
        ) {
          return;
        }
        if (isOnlineGuest && onlineClient) {
          onlineClient.sendInput(onlineRoom.selfPlayerId, {
            ...EMPTY_INPUT(),
            gridTap: cellIndex,
          });
          return;
        }
        inputsRef.current[targetPlayer].gridTap = cellIndex;
        return;
      }

      if (game.id === 'laser_lab' || game.id === 'target_frenzy') {
        const firstHuman = activePlayersRef.current.find((id) => !playersRef.current[id]?.isBot);
        if (firstHuman === undefined) return;
        targetPlayer = firstHuman;
      } else if (game.id === 'invisible_path') {
        if (curState.localPassMode) {
          targetPlayer = curState?.activePlayers?.[curState.currentTurnIdx] ?? 0;
          if (playersRef.current[targetPlayer]?.isBot) return;
        } else {
          const firstHuman = activePlayersRef.current.find((id) => !playersRef.current[id]?.isBot);
          if (firstHuman === undefined) return;
          targetPlayer = firstHuman;
        }
      } else if (game.id === 'stone_paper_scissors') {
        if (curState.localPassMode) {
          targetPlayer = curState.localActiveHumanId ?? activePlayersRef.current[0] ?? 0;
          if (playersRef.current[targetPlayer]?.isBot) return;
        } else {
          const firstHuman = activePlayersRef.current.find((id) => !playersRef.current[id]?.isBot);
          if (firstHuman === undefined) return;
          targetPlayer = firstHuman;
        }
      } else {
        targetPlayer = curState?.activePlayers?.[curState.currentTurnIdx] ?? 0;
        if (playersRef.current[targetPlayer]?.isBot) return;
      }

      inputsRef.current[targetPlayer].gridTap = cellIndex;
    },
    [game.id, inOnline, isOnlineGuest, onlineClient, onlineRoom.selfPlayerId]
  );

  // Web keyboard support for quick testing / desktop play!
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const keyMap: Record<
      string,
      { pid: PlayerId; field: 'left' | 'right' | 'up' | 'action' }
    > = {
      a: { pid: 0, field: 'left' },
      d: { pid: 0, field: 'right' },
      w: { pid: 0, field: 'up' },
      ' ': { pid: 0, field: 'action' },
      arrowleft: { pid: 1, field: 'left' },
      arrowright: { pid: 1, field: 'right' },
      arrowup: { pid: 1, field: 'up' },
      enter: { pid: 1, field: 'action' },
    };

    const down = (e: KeyboardEvent) => {
      const k = e.key.toLowerCase();
      const mapped = keyMap[k];
      if (!mapped) return;
      e.preventDefault();
      const targetPid = inOnline && onlineRoom.selfPlayerId !== null
        ? onlineRoom.selfPlayerId
        : mapped.pid;
      if (mapped.field === 'action' && game.controls === 'single_tap') {
        sendTap(targetPid);
      } else {
        sendControl(targetPid, mapped.field, true);
      }
    };
    const up = (e: KeyboardEvent) => {
      const k = e.key.toLowerCase();
      const mapped = keyMap[k];
      if (!mapped) return;
      const targetPid = inOnline && onlineRoom.selfPlayerId !== null
        ? onlineRoom.selfPlayerId
        : mapped.pid;
      sendControl(targetPid, mapped.field, false);
    };

    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
    };
  }, [game.controls, inOnline, onlineRoom.selfPlayerId, sendControl, sendTap]);

  const hud = engine.getHud(simState);
  const humanPlayers = inOnline
    ? onlineRoom.selfPlayerId !== null
      ? [onlineRoom.selfPlayerId]
      : []
    : activePlayers.filter((id) => !players[id].isBot);

  const usesFullScreenControls =
    game.controls !== 'board_tap' && game.controls !== 'single_tap';

  const topAdReserve = inOnline && areAdsEnabled() ? 56 : 0;
  const arenaSize = usesFullScreenControls
    ? Math.max(220, Math.min(width - 28, height - 110 - topAdReserve, 460))
    : Math.max(210, Math.min(width - 28, height - (humanPlayers.length > 2 ? 320 : 250) - topAdReserve, 420));

  // Split human pads for single_tap (Reaction Tap): top (P2/P3) vs bottom (P1/P4)
  const topPads = inOnline
    ? []
    : humanPlayers.length === 2
    ? [humanPlayers[1]]
    : humanPlayers.filter((id) => id === 1 || id === 2);
  const bottomPads = inOnline
    ? humanPlayers
    : humanPlayers.length === 2
    ? [humanPlayers[0]]
    : humanPlayers.filter((id) => id === 0 || id === 3);

  const compactPads = topPads.length > 1 || bottomPads.length > 1;

  const togglePause = useCallback(() => {
    setPaused((prev) => {
      const next = !prev;
      if (next) {
        for (const pid of [0, 1, 2, 3] as PlayerId[]) {
          inputsRef.current[pid].steerX = 0;
          inputsRef.current[pid].steerY = 0;
          inputsRef.current[pid].stickActive = false;
          inputsRef.current[pid].aimX = 0;
          inputsRef.current[pid].aimY = 0;
          inputsRef.current[pid].aimActive = false;
          inputsRef.current[pid].action = false;
          inputsRef.current[pid].left = false;
          inputsRef.current[pid].right = false;
          inputsRef.current[pid].up = false;
          if (isOnlineGuest && onlineClient && onlineRoom.selfPlayerId === pid) {
            onlineClient.sendInput(pid, { ...EMPTY_INPUT() });
          }
        }
      }
      return next;
    });
  }, [isOnlineGuest, onlineClient, onlineRoom.selfPlayerId]);

  const viewerPlayerId: PlayerId = inOnline
    ? onlineRoom.selfPlayerId ?? activePlayers[0] ?? 0
    : game.id === 'invisible_path' && simState?.localPassMode
    ? simState?.activePlayers?.[simState?.currentTurnIdx ?? 0] ?? activePlayers[0] ?? 0
    : humanPlayers[0] ?? activePlayers[0] ?? 0;

  const arenaNode = (
    <View style={[styles.arenaInner, game.id === 'target_frenzy' && { flex: 1, width: '100%' }]}>
      <GameArenaView
        gameId={game.id}
        state={simState}
        size={arenaSize}
        onGridTap={handleGridTap}
        soundEnabled={soundEnabled}
        onToggleSound={() => setSoundEnabled((v) => !v)}
        viewerPlayerId={viewerPlayerId}
      />

      {!ARENAS_WITH_OWN_HEADER_PILL.has(game.id) && hud.bannerText && !result && (() => {
        const m = hud.bannerText.match(/\bP([1-4])\b/);
        const pPal = m ? PLAYERS[Number(m[1]) - 1] : null;
        return (
          <View
            style={[
              styles.bannerPill,
              pPal ? { backgroundColor: pPal.main } : null,
            ]}
          >
            <Text style={[styles.bannerTxt, { color: pPal ? pPal.text : '#000000' }]}>
              {hud.bannerText}
            </Text>
          </View>
        );
      })()}

      {inOnline && (onlineRoom.status === 'reconnecting' || onlineRoom.hostDisconnected) && !result && (
        <View pointerEvents="none" style={[styles.bannerPill, { backgroundColor: '#FEF3C7', top: 44 }]}>
          <Text style={styles.bannerTxt}>
            {onlineRoom.status === 'reconnecting' ? 'Reconnecting...' : 'Host reconnecting...'}
          </Text>
        </View>
      )}

      {game.id !== 'flappy_challenge' && countdown > 0 && (
        <View pointerEvents="none" style={styles.countdownOverlay}>
          <Text style={styles.countdownTxt}>
            {countdown > 1.4 ? '3' : countdown > 0.7 ? '2' : countdown > 0.15 ? '1' : 'GO!'}
          </Text>
        </View>
      )}
    </View>
  );

  return (
    <View style={styles.root}>
      {/* Fixed top adaptive banner strictly in Online Gameplay (outside HUD & controls) */}
      {inOnline && <HomeBannerAd position="top" />}

      {/* Compact HUD Bar (kept strictly above the input surface so Pause never activates joystick) */}
      <View style={[styles.hudBar, { zIndex: 20 }]}>
        <ArcadeButton
          label={paused ? '▶' : '❚❚'}
          onPress={togglePause}
          small
          color="#FFFFFF"
          darkColor="#CBD5E1"
          style={{ paddingHorizontal: 10 }}
        />
        <View style={styles.hudScores}>
          {hud.entries.map((entry) => {
            const pal = PLAYERS[entry.playerId];
            return (
              <View
                key={entry.playerId}
                style={[
                  styles.scoreChip,
                  {
                    backgroundColor: entry.alive ? pal.light : '#E2E8F0',
                    borderColor: entry.highlight ? '#FFBE0B' : entry.alive ? pal.main : '#94A3B8',
                  },
                ]}
              >
                <View style={[styles.chipDot, { backgroundColor: pal.main }]} />
                <Text style={styles.chipTxt} numberOfLines={1}>
                  {entry.value}
                </Text>
              </View>
            );
          })}
        </View>
        <View style={styles.timerBadge}>
          <Text style={styles.timerTxt}>{hud.timerText}</Text>
        </View>
      </View>

      {/* Main Play Area */}
      {usesFullScreenControls ? (
        <FullScreenControlsOverlay
          humanPlayers={humanPlayers}
          scheme={game.controls}
          gameId={game.id}
          disabled={paused || Boolean(result)}
          onJoystickChange={sendJoystick}
          onAimChange={sendAim}
          onActionChange={sendAction}
        >
          {arenaNode}
        </FullScreenControlsOverlay>
      ) : (
        <>
          {game.controls === 'single_tap' && topPads.length > 0 && (
            <View style={styles.padStrip}>
              {topPads.map((pid) => (
                <PlayerControlPad
                  key={pid}
                  playerId={pid}
                  scheme={game.controls}
                  rotated
                  compact={compactPads}
                  onJoystickChange={sendJoystick}
                  onActionChange={sendAction}
                  onTap={sendTap}
                />
              ))}
            </View>
          )}

          <View style={[styles.arenaWrap, game.id === 'target_frenzy' && { width: '100%' }]}>
            {arenaNode}
          </View>

          {game.controls === 'single_tap' && bottomPads.length > 0 && (
            <View style={styles.padStrip}>
              {bottomPads.map((pid) => (
                <PlayerControlPad
                  key={pid}
                  playerId={pid}
                  scheme={game.controls}
                  compact={compactPads}
                  onJoystickChange={sendJoystick}
                  onActionChange={sendAction}
                  onTap={sendTap}
                />
              ))}
            </View>
          )}
        </>
      )}

      {/* Full-screen pre-game countdown strictly for Flappy Challenge */}
      {flappyCountdownLabel && !result && (
        <FlappyCountdownOverlay label={flappyCountdownLabel} />
      )}

      {/* Pause Modal */}
      {paused && !result && (
        <View style={styles.pauseOverlay}>
          <View style={styles.pauseCard}>
            <Text style={styles.pauseTitle}>PAUSED</Text>
            <ArcadeButton
              label="RESUME"
              onPress={() => setPaused(false)}
              color="#22C55E"
              darkColor="#158C41"
              textColor="#FFFFFF"
              style={{ width: '100%' }}
            />
            {!isOnlineGuest && (
              <ArcadeButton
                label="RESTART"
                onPress={() => {
                  setPaused(false);
                  onPlayAgain();
                }}
                color="#FFBE0B"
                darkColor="#C99200"
                textColor={THEME.ink}
                style={{ width: '100%' }}
              />
            )}
            <ArcadeButton
              label="EXIT TO HUB"
              onPress={onExit}
              color="#FFFFFF"
              darkColor="#CBD5E1"
              textColor={THEME.danger}
              style={{ width: '100%' }}
            />
          </View>
        </View>
      )}

      {/* Round Result Podium */}
      {result && (
        <ScorePodium
          result={result}
          players={
            inOnline
              ? ([0, 1, 2, 3].map((id) => {
                  const m = onlineRoom.players.find((pl) => pl.playerId === id);
                  if (!m) return players[id];
                  return {
                    id: id as PlayerId,
                    active: true,
                    isBot: Boolean(m.isBot),
                    name: m.name,
                    tournamentScore: m.grandTotal ?? 0,
                    onlineClientId: m.clientId,
                  };
                }) as PlayerSlot[])
              : players
          }
          gameTitle={game.title}
          isOnlineGuest={isOnlineGuest}
          onPlayAgain={onPlayAgain}
          onHome={onExit}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: THEME.bg,
    justifyContent: 'space-between',
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  hudBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingBottom: 4,
  },
  hudScores: {
    flex: 1,
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: 5,
  },
  scoreChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderWidth: 2,
    borderRadius: 99,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  chipDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    borderWidth: 1,
    borderColor: THEME.border,
  },
  chipTxt: {
    fontSize: 11,
    fontWeight: '900',
    color: THEME.ink,
  },
  timerBadge: {
    backgroundColor: THEME.ink,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 10,
  },
  timerTxt: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '900',
  },
  padStrip: {
    flexDirection: 'row',
    justifyContent: 'space-around',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 4,
  },
  arenaWrap: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  arenaInner: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  bannerPill: {
    position: 'absolute',
    top: 10,
    backgroundColor: THEME.gold,
    borderWidth: 2.5,
    borderColor: THEME.border,
    borderRadius: 99,
    paddingHorizontal: 14,
    paddingVertical: 4,
  },
  bannerTxt: {
    fontSize: 13,
    fontWeight: '900',
    color: THEME.ink,
  },
  countdownOverlay: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255,248,231,0.35)',
  },
  countdownTxt: {
    fontSize: 82,
    fontWeight: '900',
    color: THEME.ink,
    textShadowColor: '#FFFFFF',
    textShadowOffset: { width: 0, height: 4 },
    textShadowRadius: 0,
  },
  pauseOverlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(30,42,58,0.58)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
    zIndex: 40,
  },
  pauseCard: {
    width: '100%',
    maxWidth: 300,
    backgroundColor: '#FFFFFF',
    borderRadius: 24,
    borderWidth: 3.5,
    borderColor: THEME.border,
    padding: 20,
    gap: 10,
    alignItems: 'center',
  },
  pauseTitle: {
    fontSize: 26,
    fontWeight: '900',
    color: THEME.ink,
    marginBottom: 4,
  },
});
