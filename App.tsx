import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, Platform, StyleSheet } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import {
  BoardVariant,
  EMPTY_INPUT,
  GameId,
  GameInput,
  OnlineRoomState,
  PlayerId,
  PlayerSlot,
  RoundResult,
} from './src/types';
import { GAMES, getGameMeta } from './src/games/registry';
import { isPlayerCountSupported } from './src/games/playerRules';
import { PLAYERS, THEME } from './src/theme';
import { HomeScreen } from './src/screens/HomeScreen';
import { LobbyScreen } from './src/screens/LobbyScreen';
import { GameScreen } from './src/screens/GameScreen';
import { OnlineModal } from './src/components/OnlineModal';
import { OnlineClient, ServerMessage } from './src/net/onlineClient';
import { createAppStateLifecycle } from './src/net/appStateLifecycle';
import {
  ActiveSession,
  PendingAction,
  RetryFormValues,
  clearDisconnectedRemoteInputs,
  resolveActivePlayers,
  resolveRetryPlan,
} from './src/net/sessionState';
import { initAdMobOnce } from './src/services/adMobInit';
import { showOnlineMatchInterstitial } from './src/services/interstitialAd';

const NO_3P_GAMES: ReadonlySet<GameId> = new Set([
  'tug_masters',
  'penalty_panic',
  'mini_football',
  'mini_cricket',
  'cops_vs_robbers',
]);

type Route = 'home' | 'lobby' | 'game';

const INITIAL_PLAYERS: PlayerSlot[] = [0, 1, 2, 3].map((id) => ({
  id: id as PlayerId,
  active: id < 2,
  // Keep P1 as Human by default; P2-P4 default to AI Bot (toggleable)
  isBot: id !== 0,
  name: PLAYERS[id].name,
  tournamentScore: 0,
}));

const INITIAL_ROOM: OnlineRoomState = {
  roomCode: '',
  selfClientId: '',
  selfPlayerId: null,
  isHost: false,
  connected: false,
  players: [],
  selectedGame: null,
  variant: 'tictactoe',
  status: 'idle',
};

export default function App() {
  const [route, setRoute] = useState<Route>('home');
  const [playerCount, setPlayerCount] = useState(2);
  const [players, setPlayers] = useState<PlayerSlot[]>(INITIAL_PLAYERS);
  const [selectedGameId, setSelectedGameId] = useState<GameId>('tank_battle');
  const [variant, setVariant] = useState<BoardVariant>('tictactoe');
  const [seed, setSeed] = useState(101);
  const [onlineVisible, setOnlineVisible] = useState(false);
  const [onlineRoom, setOnlineRoom] = useState<OnlineRoomState>(INITIAL_ROOM);
  const [remoteState, setRemoteState] = useState<unknown>(null);
  const [remoteCountdown, setRemoteCountdown] = useState<number | null>(null);
  const [lockedActivePlayers, setLockedActivePlayers] = useState<PlayerId[] | null>(null);

  const onlineClientRef = useRef<OnlineClient | null>(null);
  /** Memory-only active session metadata (does not survive app termination). */
  const sessionRef = useRef<ActiveSession | null>(null);
  /** Preserves previous credentials for same-room rejoin score recovery after grace expiry. */
  const departedSessionRef = useRef<ActiveSession | null>(null);
  /** Tracks whether the current online match actually finished (for post-match interstitial only). */
  const completedOnlineMatchRef = useRef(false);
  /** Tracks pending match result on Host so a flaky drop right at game-over retries cleanly (server dedupes). */
  const pendingMatchResultRef = useRef<{ matchId: string; winnerIds: PlayerId[] } | null>(null);
  /** Single in-flight / retryable create-or-join action lock. */
  const pendingActionRef = useRef<PendingAction | null>(null);
  /** Tracks first disconnect timestamp so rapid socket flaps never reset the 18s budget. */
  const disconnectStartedAtRef = useRef<number | null>(null);
  const resumeInFlightRef = useRef(false);
  const triggerSessionResumeRef = useRef<() => void>(() => {});
  const actionInFlightRef = useRef(false);
  const lastMatchIdRef = useRef<string | null>(null);
  const selectedGameIdRef = useRef<GameId>(selectedGameId);
  selectedGameIdRef.current = selectedGameId;
  const routeRef = useRef<Route>(route);
  routeRef.current = route;
  const onlineRoomRef = useRef<OnlineRoomState>(onlineRoom);
  onlineRoomRef.current = onlineRoom;
  const remoteInputsRef = useRef<Record<PlayerId, GameInput>>({
    0: EMPTY_INPUT(),
    1: EMPTY_INPUT(),
    2: EMPTY_INPUT(),
    3: EMPTY_INPUT(),
  });

  const handleServerMessage = useCallback((msg: ServerMessage) => {
    switch (msg.type) {
      case 'room_joined': {
        // Store server-issued reconnectToken strictly in memory & immediately send room_ack
        const srvUrl = onlineClientRef.current?.getServerUrl() || '';
        if (msg.reconnectToken) {
          sessionRef.current = {
            serverUrl: srvUrl,
            roomCode: msg.roomCode,
            clientId: msg.clientId,
            reconnectToken: msg.reconnectToken,
          };
          departedSessionRef.current = sessionRef.current;
        }
        onlineClientRef.current?.acknowledgeRoom(msg.roomCode);
        onlineClientRef.current?.setHeartbeatMode(msg.activeGame ? 'playing' : 'lobby');
        pendingActionRef.current = null;
        disconnectStartedAtRef.current = null;
        resumeInFlightRef.current = false;
        actionInFlightRef.current = false;
        if (
          msg.isHost &&
          msg.activeGame &&
          pendingMatchResultRef.current &&
          pendingMatchResultRef.current.matchId === msg.activeGame.matchId
        ) {
          onlineClientRef.current?.reportMatchResult(
            pendingMatchResultRef.current.matchId,
            pendingMatchResultRef.current.winnerIds
          );
        }

        const joinedRoom: OnlineRoomState = {
          roomCode: msg.roomCode,
          selfClientId: msg.clientId,
          selfPlayerId: msg.playerId,
          isHost: msg.isHost,
          connected: true,
          players: msg.players,
          selectedGame: msg.selectedGame,
          variant: msg.variant,
          status: msg.status === 'playing' ? 'playing' : 'lobby',
          hostDisconnected: Boolean(msg.hostDisconnected),
          error: undefined,
          errorCode: undefined,
          canRetry: false,
          connectionMessage: undefined,
          retryAttempt: undefined,
          connectElapsedSec: undefined,
        };
        setOnlineRoom(joinedRoom);
        setSelectedGameId(msg.selectedGame);
        setVariant(msg.variant);
        // If reconnecting/joining while a match is already in progress, jump straight into it
        if (msg.activeGame) {
          const ag = msg.activeGame;
          const safeVariant: BoardVariant =
            ag.gameId === 'classic_board' && ag.activePlayers.length > 2
              ? 'memory'
              : ag.variant;
          lastMatchIdRef.current = ag.matchId;
          setLockedActivePlayers(ag.activePlayers);
          setSelectedGameId(ag.gameId);
          setVariant(safeVariant);
          setSeed(ag.seed);
          setRemoteState(null);
          setRemoteCountdown(null);
          setOnlineVisible(false);
          setRoute('game');
        } else if (msg.status === 'lobby') {
          setLockedActivePlayers(null);
          if (routeRef.current === 'game') {
            // Host returned to lobby while we were temporarily disconnected -> clear stale match
            lastMatchIdRef.current = null;
            setRemoteState(null);
            setRemoteCountdown(null);
            setRoute('home');
            setOnlineVisible(true);
          }
        }
        break;
      }
      case 'room_update':
        // Immediately zero remote inputs for any player who disconnected or left/expired
        clearDisconnectedRemoteInputs(
          remoteInputsRef.current,
          onlineRoomRef.current.players,
          msg.players,
          onlineRoomRef.current.selfPlayerId
        );
        setOnlineRoom((prev) => {
          const me = msg.players.find((p) => p.clientId === prev.selfClientId);
          return {
            ...prev,
            players: msg.players,
            selfPlayerId: me ? me.playerId : prev.selfPlayerId,
            isHost: me ? me.isHost : prev.isHost,
            selectedGame: msg.selectedGame,
            variant: msg.variant,
            hostDisconnected: Boolean(msg.hostDisconnected),
            status:
              prev.status === 'reconnecting'
                ? 'reconnecting'
                : msg.status === 'playing'
                ? 'playing'
                : msg.status === 'lobby'
                ? 'lobby'
                : prev.status,
          };
        });
        setSelectedGameId(msg.selectedGame);
        setVariant(msg.variant);
        break;
      case 'host_changed':
        if (msg.returnToLobby) {
          lastMatchIdRef.current = null;
          setLockedActivePlayers(null);
          setRemoteState(null);
          setRemoteCountdown(null);
          setRoute('home');
          setOnlineVisible(true);
          onlineClientRef.current?.setHeartbeatMode('lobby');
        }
        setOnlineRoom((prev) => ({
          ...prev,
          isHost: prev.selfClientId === msg.newHostId,
          hostDisconnected: false,
          status: msg.returnToLobby ? 'lobby' : prev.status,
        }));
        break;
      case 'game_start': {
        if (!isPlayerCountSupported(msg.gameId, msg.activePlayers.length)) {
          // Enforce exact supported player counts on online game starts
          break;
        }
        const matchKey = msg.matchId || `${msg.gameId}:${msg.seed}:${msg.activePlayers.join(',')}`;
        // Deduplicate echoed game_start events (e.g. host receiving its own broadcast)
        if (lastMatchIdRef.current === matchKey && routeRef.current === 'game') {
          setOnlineVisible(false);
          break;
        }
        lastMatchIdRef.current = matchKey;

        const safeVariant: BoardVariant =
          msg.gameId === 'classic_board' && msg.activePlayers.length > 2
            ? 'memory'
            : msg.variant;
        remoteInputsRef.current = {
          0: EMPTY_INPUT(),
          1: EMPTY_INPUT(),
          2: EMPTY_INPUT(),
          3: EMPTY_INPUT(),
        };
        setLockedActivePlayers(msg.activePlayers);
        setSelectedGameId(msg.gameId);
        setVariant(safeVariant);
        setSeed(msg.seed);
        setRemoteState(null);
        setRemoteCountdown(null);
        setOnlineRoom((prev) => ({
          ...prev,
          players: msg.players && msg.players.length > 0 ? msg.players : prev.players,
          selectedGame: msg.gameId,
          variant: safeVariant,
          status: 'playing',
        }));
        // CRITICAL: Close the Online Room modal on guests so they don't stay stuck behind it!
        onlineClientRef.current?.setHeartbeatMode('playing');
        setOnlineVisible(false);
        setRoute('game');
        break;
      }
      case 'state_snapshot':
        // Ignore stale snapshots belonging to a different mini-game
        if (msg.gameId && msg.gameId !== selectedGameIdRef.current) {
          break;
        }
        setRemoteState(msg.state);
        if (typeof msg.countdown === 'number') {
          setRemoteCountdown(Math.max(0, msg.countdown));
        }
        // Late-snapshot fallback: if guest somehow missed game_start, enter game view cleanly
        if (routeRef.current !== 'game') {
          setOnlineVisible(false);
          setRoute('game');
        }
        break;
      case 'remote_input': {
        if (msg.reset) {
          remoteInputsRef.current[msg.playerId] = EMPTY_INPUT();
          break;
        }
        const prev = remoteInputsRef.current[msg.playerId];
        remoteInputsRef.current[msg.playerId] = {
          ...prev,
          ...msg.input,
          tap: prev.tap || Boolean(msg.input.tap),
          gridTap: msg.input.gridTap ?? prev.gridTap,
        };
        break;
      }
      case 'return_lobby':
        lastMatchIdRef.current = null;
        pendingMatchResultRef.current = null;
        setLockedActivePlayers(null);
        setRemoteState(null);
        setRemoteCountdown(null);
        setRoute('home');
        onlineClientRef.current?.setHeartbeatMode('lobby');
        setOnlineRoom((prev) => ({ ...prev, status: 'lobby' }));
        break;
      case 'pong':
        setOnlineRoom((prev) => ({
          ...prev,
          latencyMs: Math.max(1, Date.now() - msg.ts),
        }));
        break;
      case 'error':
        actionInFlightRef.current = false;
        if (msg.code === 'RESUME_FAILED') {
          // Keep departedSessionRef so rejoining the SAME room can recover preserved grandTotal!
          if (sessionRef.current) {
            departedSessionRef.current = sessionRef.current;
          }
          sessionRef.current = null;
          pendingActionRef.current = null;
          disconnectStartedAtRef.current = null;
          resumeInFlightRef.current = false;
          lastMatchIdRef.current = null;
          pendingMatchResultRef.current = null;
          setLockedActivePlayers(null);
          onlineClientRef.current?.disconnect();
          setRemoteState(null);
          setRemoteCountdown(null);
          setRoute('home');
          setOnlineVisible(true);
          setOnlineRoom({
            ...INITIAL_ROOM,
            status: 'error',
            error: msg.message,
            errorCode: msg.code,
            canRetry: false,
          });
          break;
        }
        if (msg.code === 'ROOM_NOT_FOUND' || msg.code === 'ROOM_FULL') {
          // Close idle socket immediately so heartbeat pings do not keep Render awake
          sessionRef.current = null;
          pendingActionRef.current = null;
          disconnectStartedAtRef.current = null;
          resumeInFlightRef.current = false;
          setLockedActivePlayers(null);
          onlineClientRef.current?.disconnect();
          setOnlineRoom({
            ...INITIAL_ROOM,
            status: 'error',
            error: msg.message,
            errorCode: msg.code,
            canRetry: false,
          });
          break;
        }
        setOnlineRoom((prev) => ({
          ...prev,
          status:
            prev.connected && prev.roomCode.length > 0
              ? prev.status === 'playing'
                ? 'playing'
                : 'lobby'
              : 'error',
          error: msg.message,
          errorCode: msg.code,
          canRetry: prev.connected && prev.roomCode.length > 0
            ? false
            : Boolean(sessionRef.current || pendingActionRef.current),
          connectionMessage: undefined,
        }));
        break;
    }
  }, []);

  const getOrCreateClient = useCallback(() => {
    if (!onlineClientRef.current) {
      onlineClientRef.current = new OnlineClient({
        onMessage: handleServerMessage,
        onClose: () => {
          sessionRef.current = null;
          disconnectStartedAtRef.current = null;
          resumeInFlightRef.current = false;
          actionInFlightRef.current = false;
          setLockedActivePlayers(null);
          setOnlineRoom(INITIAL_ROOM);
        },
        onUnexpectedDisconnect: () => {
          triggerSessionResumeRef.current();
        },
        onError: (message) => {
          actionInFlightRef.current = false;
          setOnlineRoom((prev) => ({
            ...prev,
            status: 'error',
            error: message,
            canRetry: Boolean(sessionRef.current || pendingActionRef.current),
            connectionMessage: undefined,
          }));
        },
      });
    }
    return onlineClientRef.current;
  }, [handleServerMessage]);

  const executePendingAction = useCallback(async () => {
    const action = pendingActionRef.current;
    if (!action || actionInFlightRef.current) return;
    actionInFlightRef.current = true;

    const client = getOrCreateClient();
    setOnlineRoom((prev) => ({
      ...prev,
      status: 'connecting',
      error: undefined,
      errorCode: undefined,
      canRetry: false,
      connectionMessage: 'Connecting to server...',
      retryAttempt: 1,
      connectElapsedSec: 0,
    }));

    try {
      await client.connect(action.serverUrl, {
        onProgress: (prog) => {
          setOnlineRoom((prev) => ({
            ...prev,
            status: prog.status,
            connectionMessage: prog.message,
            retryAttempt: prog.attempt,
            connectElapsedSec: prog.elapsedSec,
          }));
        },
      });
      if (action.kind === 'create') {
        departedSessionRef.current = null;
        client.createRoom(action.name, selectedGameIdRef.current, action.requestId);
      } else if (action.roomCode) {
        const upperCode = action.roomCode.trim().toUpperCase();
        const prev = departedSessionRef.current;
        if (prev && prev.roomCode === upperCode) {
          client.joinRoom(upperCode, action.name, prev.clientId, prev.reconnectToken);
        } else {
          client.joinRoom(upperCode, action.name);
        }
      }
    } catch {
      actionInFlightRef.current = false;
      // CANCELLED is cleared by handleCancelConnect; errors handled via onError callback
    }
  }, [getOrCreateClient]);

  const executeResumeSession = useCallback(
    async (session: ActiveSession) => {
      if (actionInFlightRef.current) return;
      actionInFlightRef.current = true;

      const client = getOrCreateClient();
      setOnlineRoom((prev) => ({
        ...prev,
        status: 'connecting',
        error: undefined,
        errorCode: undefined,
        canRetry: false,
        connectionMessage: 'Resuming room session...',
        retryAttempt: 1,
        connectElapsedSec: 0,
      }));

      try {
        await client.connect(session.serverUrl, {
          onProgress: (prog) => {
            setOnlineRoom((prev) => ({
              ...prev,
              status: prog.status,
              connectionMessage: prog.message,
              retryAttempt: prog.attempt,
              connectElapsedSec: prog.elapsedSec,
            }));
          },
        });
        client.resumeSession(session.roomCode, session.clientId, session.reconnectToken);
      } catch {
        actionInFlightRef.current = false;
      }
    },
    [getOrCreateClient]
  );

  // Single bounded session-resume trigger shared by socket drops & foreground AppState recovery
  triggerSessionResumeRef.current = () => {
    const session = sessionRef.current;
    const client = onlineClientRef.current;
    if (!session || !client) {
      actionInFlightRef.current = false;
      resumeInFlightRef.current = false;
      setLockedActivePlayers(null);
      setOnlineRoom({
        ...INITIAL_ROOM,
        status: 'error',
        error: pendingActionRef.current
          ? 'Disconnected from server. Tap Retry to try again.'
          : 'Disconnected from server. Please create or join a room.',
        canRetry: Boolean(pendingActionRef.current),
      });
      return;
    }

    if (resumeInFlightRef.current) {
      return;
    }

    if (disconnectStartedAtRef.current === null) {
      disconnectStartedAtRef.current = Date.now();
    }
    const remainingBudgetMs = Math.max(
      0,
      18_000 - (Date.now() - disconnectStartedAtRef.current)
    );

    const failToRecoverableError = () => {
      resumeInFlightRef.current = false;
      // Keep sessionRef intact so manual Retry attempts resume_session;
      // server authoritatively returns RESUME_FAILED if the grace window expired.
      lastMatchIdRef.current = null;
      setLockedActivePlayers(null);
      setRemoteState(null);
      setRemoteCountdown(null);
      setRoute('home');
      setOnlineVisible(true);
      setOnlineRoom({
        ...INITIAL_ROOM,
        status: 'error',
        error: 'Lost connection to the room. Tap Retry Resume, or create/join a new room.',
        errorCode: 'RECONNECT_TIMEOUT',
        canRetry: true,
      });
    };

    if (remainingBudgetMs < 1_500) {
      failToRecoverableError();
      return;
    }

    resumeInFlightRef.current = true;
    // Keep connected=true during bounded reconnect so GameScreen never resets state
    setOnlineRoom((prev) => ({
      ...prev,
      status: 'reconnecting',
      connectionMessage: 'Reconnecting...',
    }));
    void client
      .reconnectForResume(session.serverUrl, {
        maxBudgetMs: remainingBudgetMs,
        onProgress: (prog) => {
          setOnlineRoom((prev) =>
            prev.status === 'reconnecting'
              ? {
                  ...prev,
                  connectionMessage: prog.message,
                  retryAttempt: prog.attempt,
                  connectElapsedSec: prog.elapsedSec,
                }
              : prev
          );
        },
      })
      .then(() => {
        // Socket re-opened inside remaining budget -> resume exact session with server token
        client.resumeSession(
          session.roomCode,
          session.clientId,
          session.reconnectToken
        );
      })
      .catch((err) => {
        if (err instanceof Error && err.message === 'CANCELLED') {
          resumeInFlightRef.current = false;
          return;
        }
        failToRecoverableError();
      })
      .finally(() => {
        resumeInFlightRef.current = false;
      });
  };

  useEffect(() => {
    if (Platform.OS === 'android') {
      void initAdMobOnce();
    }

    const lifecycle = createAppStateLifecycle({
      hasSession: () => Boolean(sessionRef.current),
      onEnterBackground: () => {
        // Never send leave_room when switching apps; pause heartbeat & in-flight retries only.
        resumeInFlightRef.current = false;
        onlineClientRef.current?.pauseForBackground();
      },
      onResumeForeground: async () => {
        const client = onlineClientRef.current;
        if (!client || !sessionRef.current) return;
        const probe = await client.resumeHeartbeatAndProbe();
        if (probe === 'healthy' || probe === 'cancelled') return;
        triggerSessionResumeRef.current();
      },
    });

    const subscription = AppState.addEventListener('change', (nextState) => {
      lifecycle.handleStateChange(nextState);
    });

    return () => {
      subscription.remove();
      sessionRef.current = null;
      pendingActionRef.current = null;
      disconnectStartedAtRef.current = null;
      resumeInFlightRef.current = false;
      actionInFlightRef.current = false;
      onlineClientRef.current?.disconnect();
    };
  }, []);

  const handleCreateRoom = async (serverUrl: string, name: string) => {
    if (actionInFlightRef.current) return;
    sessionRef.current = null;
    disconnectStartedAtRef.current = null;
    setLockedActivePlayers(null);
    const requestId = `cr-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    pendingActionRef.current = {
      kind: 'create',
      serverUrl,
      name,
      requestId,
    };
    await executePendingAction();
  };

  const handleJoinRoom = async (serverUrl: string, code: string, name: string) => {
    if (actionInFlightRef.current) return;
    sessionRef.current = null;
    disconnectStartedAtRef.current = null;
    setLockedActivePlayers(null);
    pendingActionRef.current = {
      kind: 'join',
      serverUrl,
      name,
      roomCode: code,
    };
    await executePendingAction();
  };

  const handleRetryConnect = async (edits?: RetryFormValues) => {
    if (actionInFlightRef.current) return;
    const plan = resolveRetryPlan(sessionRef.current, pendingActionRef.current, edits);
    if (plan.kind === 'none') {
      setOnlineRoom((prev) => ({ ...prev, canRetry: false }));
      return;
    }
    if (plan.kind === 'resume') {
      await executeResumeSession(plan.session);
      return;
    }
    pendingActionRef.current = plan.action;
    await executePendingAction();
  };

  const handleCancelConnect = () => {
    actionInFlightRef.current = false;
    resumeInFlightRef.current = false;
    pendingActionRef.current = null;
    sessionRef.current = null;
    disconnectStartedAtRef.current = null;
    setLockedActivePlayers(null);
    onlineClientRef.current?.setHeartbeatMode('idle');
    onlineClientRef.current?.cancelConnect();
    setOnlineRoom((prev) => ({
      ...prev,
      status: 'idle',
      error: undefined,
      errorCode: undefined,
      canRetry: false,
      connectionMessage: undefined,
      retryAttempt: undefined,
      connectElapsedSec: undefined,
    }));
  };

  const handleLeaveRoom = () => {
    lastMatchIdRef.current = null;
    pendingMatchResultRef.current = null;
    // Keep departedSessionRef so rejoining the SAME room code restores grandTotal;
    // creating a brand-new room or joining a different room clears it automatically.
    if (sessionRef.current) {
      departedSessionRef.current = sessionRef.current;
    }
    sessionRef.current = null;
    pendingActionRef.current = null;
    disconnectStartedAtRef.current = null;
    resumeInFlightRef.current = false;
    actionInFlightRef.current = false;
    setLockedActivePlayers(null);
    onlineClientRef.current?.leaveRoom();
    setOnlineRoom(INITIAL_ROOM);
    setRemoteState(null);
    setRemoteCountdown(null);
    setRoute('home');
  };

  const handleSetPlayerCount = (count: number) => {
    setPlayerCount(count);
    // Tic-Tac-Toe is strictly 2-player only — switch to Memory Match if 3P or 4P is chosen
    if (count > 2 && variant === 'tictactoe') {
      setVariant('memory');
    }
    setPlayers((prev) => {
      const updated = prev.map((slot) => ({
        ...slot,
        active: slot.id < count,
      }));
      // Ensure at least one active player remains Human
      const hasActiveHuman = updated.some((s) => s.active && !s.isBot);
      if (!hasActiveHuman) {
        updated[0] = { ...updated[0], isBot: false };
      }
      return updated;
    });
  };

  const handleToggleBot = (playerId: number) => {
    setPlayers((prev) => {
      const target = prev[playerId];
      if (!target) return prev;
      // Never allow all active players to become AI bots — at least 1 must stay Human
      if (!target.isBot) {
        const activeHumans = prev.filter((s) => s.id < playerCount && !s.isBot);
        if (activeHumans.length <= 1) {
          return prev;
        }
      }
      return prev.map((slot) =>
        slot.id === playerId ? { ...slot, isBot: !slot.isBot } : slot
      );
    });
  };

  const activePlayers: PlayerId[] = useMemo(
    () =>
      resolveActivePlayers(
        onlineRoom.connected,
        lockedActivePlayers,
        onlineRoom.players,
        playerCount
      ),
    [onlineRoom.connected, lockedActivePlayers, onlineRoom.players, playerCount]
  );

  const effectivePlayerCount = onlineRoom.connected && onlineRoom.players.length > 0
    ? onlineRoom.players.length
    : playerCount;

  const sanitizeVariant = (gameId: GameId, requested: BoardVariant): BoardVariant => {
    if (gameId === 'classic_board' && effectivePlayerCount > 2 && requested === 'tictactoe') {
      return 'memory';
    }
    return requested;
  };

  const handleSelectGame = (gameId: GameId) => {
    if (onlineRoom.connected && onlineRoom.roomCode.length > 0) {
      if (!isPlayerCountSupported(gameId, effectivePlayerCount)) {
        return;
      }
    } else if (NO_3P_GAMES.has(gameId) && effectivePlayerCount === 3) {
      // Offline mode guard preserved exactly as before
      return;
    }
    const safeVariant = sanitizeVariant(gameId, variant);
    setSelectedGameId(gameId);
    setVariant(safeVariant);
    if (onlineRoom.connected && onlineRoom.isHost) {
      onlineClientRef.current?.selectGame(gameId, safeVariant);
    }
    setRoute('lobby');
  };

  const handleAddOnlineBot = (count = 1) => {
    if (!onlineRoom.connected || !onlineRoom.isHost || onlineRoom.status !== 'lobby') return;
    if (onlineRoom.players.length >= 4) return;
    onlineClientRef.current?.addBot(count);
  };

  const handleRemoveOnlineBot = (clientId?: string) => {
    if (!onlineRoom.connected || !onlineRoom.isHost || onlineRoom.status !== 'lobby') return;
    onlineClientRef.current?.removeBot(clientId);
  };

  const startMatch = (gameId: GameId = selectedGameId, nextVariant: BoardVariant = variant) => {
    const inOnlineSession = onlineRoom.connected && onlineRoom.roomCode.length > 0;
    const matchActivePlayers: PlayerId[] =
      inOnlineSession && onlineRoom.isHost && onlineRoom.players.length > 0
        ? onlineRoom.players.map((p) => p.playerId)
        : activePlayers;
    if (inOnlineSession) {
      if (!isPlayerCountSupported(gameId, matchActivePlayers.length)) {
        return;
      }
    } else if (NO_3P_GAMES.has(gameId) && effectivePlayerCount === 3) {
      return;
    }
    // Hard guard: never allow Tic-Tac-Toe to start in 3P or 4P modes
    const safeVariant = sanitizeVariant(gameId, nextVariant);
    const newSeed = Math.floor(Math.random() * 1_000_000);
    const matchId = `${onlineRoom.roomCode || 'local'}-${Date.now()}-${newSeed}`;
    lastMatchIdRef.current = matchId;
    pendingMatchResultRef.current = null;
    completedOnlineMatchRef.current = false;
    remoteInputsRef.current = {
      0: EMPTY_INPUT(),
      1: EMPTY_INPUT(),
      2: EMPTY_INPUT(),
      3: EMPTY_INPUT(),
    };
    setSelectedGameId(gameId);
    setVariant(safeVariant);
    setSeed(newSeed);
    setRemoteState(null);
    setRemoteCountdown(null);
    setOnlineVisible(false);
    if (inOnlineSession && onlineRoom.isHost) {
      setLockedActivePlayers(matchActivePlayers);
      setOnlineRoom((prev) => ({
        ...prev,
        selectedGame: gameId,
        variant: safeVariant,
        status: 'playing',
      }));
      onlineClientRef.current?.setHeartbeatMode('playing');
      onlineClientRef.current?.startGame(gameId, safeVariant, matchActivePlayers, newSeed, matchId);
    }
    setRoute('game');
  };

  const handleRoundComplete = useCallback((result: RoundResult) => {
    const curRoom = onlineRoomRef.current;
    if (curRoom.connected && curRoom.roomCode.length > 0) {
      completedOnlineMatchRef.current = true;
      // Server-authoritative online grand total: Host reports exact matchId once; server broadcasts to all
      if (curRoom.isHost && lastMatchIdRef.current) {
        pendingMatchResultRef.current = {
          matchId: lastMatchIdRef.current,
          winnerIds: result.winnerIds,
        };
        onlineClientRef.current?.reportMatchResult(lastMatchIdRef.current, result.winnerIds);
      }
      return;
    }
    setPlayers((prev) =>
      prev.map((slot) =>
        result.winnerIds.includes(slot.id)
          ? { ...slot, tournamentScore: slot.tournamentScore + 1 }
          : slot
      )
    );
  }, []);

  const handleRandomGame = () => {
    const inOnlineSession = onlineRoom.connected && onlineRoom.roomCode.length > 0;
    const eligible = GAMES.filter((g) =>
      inOnlineSession
        ? isPlayerCountSupported(g.id, effectivePlayerCount)
        : !(NO_3P_GAMES.has(g.id) && effectivePlayerCount === 3)
    );
    if (eligible.length === 0) return;
    const pick = eligible[Math.floor(Math.random() * eligible.length)];
    handleSelectGame(pick.id);
  };

  const handleExitGame = () => {
    const shouldShowInterstitial =
      completedOnlineMatchRef.current &&
      onlineRoom.connected &&
      onlineRoom.roomCode.length > 0;
    completedOnlineMatchRef.current = false;
    lastMatchIdRef.current = null;
    pendingMatchResultRef.current = null;
    setLockedActivePlayers(null);
    setRemoteState(null);
    setRemoteCountdown(null);
    if (onlineRoom.connected && onlineRoom.isHost) {
      onlineClientRef.current?.returnToLobby();
      onlineClientRef.current?.setHeartbeatMode('lobby');
      setOnlineRoom((prev) => ({ ...prev, status: 'lobby' }));
    }
    setRoute('home');
    if (shouldShowInterstitial) {
      // Strictly non-blocking & only after a completed online match (never during play or offline)
      void showOnlineMatchInterstitial();
    }
  };

  const selectedGame = getGameMeta(selectedGameId);

  return (
    <SafeAreaProvider>
      <SafeAreaView style={styles.container} edges={['top', 'bottom', 'left', 'right']}>
        <StatusBar style="dark" />
        {route === 'home' && (
          <HomeScreen
            playerCount={playerCount}
            players={players}
            onlineRoom={onlineRoom}
            onSetPlayerCount={handleSetPlayerCount}
            onToggleBot={handleToggleBot}
            onSelectGame={handleSelectGame}
            onOpenOnline={() => setOnlineVisible(true)}
            onResetScores={() =>
              setPlayers((prev) => prev.map((s) => ({ ...s, tournamentScore: 0 })))
            }
            onRandomGame={handleRandomGame}
            onAddBot={handleAddOnlineBot}
            onRemoveBot={handleRemoveOnlineBot}
          />
        )}

        {route === 'lobby' && (
          <LobbyScreen
            game={selectedGame}
            playerCount={playerCount}
            players={players}
            variant={variant}
            onlineRoom={onlineRoom}
            onChangeVariant={(v) => {
              const safeVariant = sanitizeVariant(selectedGameId, v);
              setVariant(safeVariant);
              if (onlineRoom.connected && onlineRoom.isHost) {
                onlineClientRef.current?.selectGame(selectedGameId, safeVariant);
              }
            }}
            onToggleBot={handleToggleBot}
            onAddBot={handleAddOnlineBot}
            onRemoveBot={handleRemoveOnlineBot}
            onStart={() => startMatch(selectedGameId, variant)}
            onBack={() => setRoute('home')}
          />
        )}

        {route === 'game' && (
          <GameScreen
            game={selectedGame}
            variant={variant}
            players={players}
            activePlayers={activePlayers}
            seed={seed}
            onlineRoom={onlineRoom}
            onlineClient={onlineClientRef.current}
            remoteState={remoteState}
            remoteCountdown={remoteCountdown}
            remoteInputsRef={remoteInputsRef}
            onRoundComplete={handleRoundComplete}
            onPlayAgain={() => startMatch(selectedGameId, variant)}
            onExit={handleExitGame}
          />
        )}

        <OnlineModal
          visible={onlineVisible}
          room={onlineRoom}
          defaultName="Player 1"
          onClose={() => {
            if (onlineRoom.status === 'connecting' || onlineRoom.status === 'waking') {
              handleCancelConnect();
            }
            setOnlineVisible(false);
          }}
          onCreateRoom={handleCreateRoom}
          onJoinRoom={handleJoinRoom}
          onRetry={handleRetryConnect}
          onCancel={handleCancelConnect}
          onLeaveRoom={handleLeaveRoom}
          onPickGameFromRoom={() => setRoute('home')}
          onAddBot={handleAddOnlineBot}
          onRemoveBot={handleRemoveOnlineBot}
        />
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: THEME.bg,
  },
});
