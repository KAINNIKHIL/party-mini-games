import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Platform, StyleSheet } from 'react-native';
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
import { PLAYERS, THEME } from './src/theme';
import { HomeScreen } from './src/screens/HomeScreen';
import { LobbyScreen } from './src/screens/LobbyScreen';
import { GameScreen } from './src/screens/GameScreen';
import { OnlineModal } from './src/components/OnlineModal';
import { OnlineClient, ServerMessage } from './src/net/onlineClient';
import { initAdMobOnce } from './src/services/adMobInit';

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

  const onlineClientRef = useRef<OnlineClient | null>(null);
  const lastMatchIdRef = useRef<string | null>(null);
  const selectedGameIdRef = useRef<GameId>(selectedGameId);
  selectedGameIdRef.current = selectedGameId;
  const routeRef = useRef<Route>(route);
  routeRef.current = route;
  const remoteInputsRef = useRef<Record<PlayerId, GameInput>>({
    0: EMPTY_INPUT(),
    1: EMPTY_INPUT(),
    2: EMPTY_INPUT(),
    3: EMPTY_INPUT(),
  });

  const handleServerMessage = useCallback((msg: ServerMessage) => {
    switch (msg.type) {
      case 'room_joined': {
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
          setSelectedGameId(ag.gameId);
          setVariant(safeVariant);
          setSeed(ag.seed);
          setRemoteState(null);
          setRemoteCountdown(null);
          setOnlineVisible(false);
          setRoute('game');
        }
        break;
      }
      case 'room_update':
        setOnlineRoom((prev) => {
          const me = msg.players.find((p) => p.clientId === prev.selfClientId);
          return {
            ...prev,
            players: msg.players,
            selfPlayerId: me ? me.playerId : prev.selfPlayerId,
            isHost: me ? me.isHost : prev.isHost,
            selectedGame: msg.selectedGame,
            variant: msg.variant,
            status: msg.status === 'playing' ? 'playing' : prev.status === 'playing' ? 'playing' : 'lobby',
          };
        });
        setSelectedGameId(msg.selectedGame);
        setVariant(msg.variant);
        break;
      case 'game_start': {
        if (msg.gameId === 'tug_masters' && msg.activePlayers.length === 3) {
          // Tug Masters requires equal teams (2P 1v1 or 4P 2v2); refuse 3P starts cleanly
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
        setRemoteState(null);
        setRemoteCountdown(null);
        setRoute('home');
        setOnlineRoom((prev) => ({ ...prev, status: 'lobby' }));
        break;
      case 'pong':
        setOnlineRoom((prev) => ({
          ...prev,
          latencyMs: Math.max(1, Date.now() - msg.ts),
        }));
        break;
      case 'error':
        setOnlineRoom((prev) => ({
          ...prev,
          status: 'error',
          error: msg.message,
        }));
        break;
    }
  }, []);

  const ensureClient = useCallback(async (serverUrl: string) => {
    if (!onlineClientRef.current) {
      onlineClientRef.current = new OnlineClient({
        onMessage: handleServerMessage,
        onClose: () => {
          setOnlineRoom(INITIAL_ROOM);
        },
        onError: (message) => {
          setOnlineRoom((prev) => ({ ...prev, status: 'error', error: message }));
        },
      });
    }
    setOnlineRoom((prev) => ({ ...prev, status: 'connecting', error: undefined }));
    await onlineClientRef.current.connect(serverUrl);
    return onlineClientRef.current;
  }, [handleServerMessage]);

  useEffect(() => {
    if (Platform.OS === 'android') {
      void initAdMobOnce();
    }
    return () => {
      onlineClientRef.current?.disconnect();
    };
  }, []);

  const handleCreateRoom = async (serverUrl: string, name: string) => {
    try {
      const client = await ensureClient(serverUrl);
      client.createRoom(name, selectedGameId);
    } catch {
      // handled by onError
    }
  };

  const handleJoinRoom = async (serverUrl: string, code: string, name: string) => {
    try {
      const client = await ensureClient(serverUrl);
      client.joinRoom(code, name);
    } catch {
      // handled by onError
    }
  };

  const handleLeaveRoom = () => {
    lastMatchIdRef.current = null;
    onlineClientRef.current?.disconnect();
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

  const onlinePlayerIdsKey = onlineRoom.players.map((p) => p.playerId).join(',');
  const activePlayers: PlayerId[] = useMemo(() => {
    if (onlineRoom.connected && onlinePlayerIdsKey.length > 0) {
      return onlinePlayerIdsKey.split(',').map((n) => Number(n) as PlayerId);
    }
    return Array.from({ length: playerCount }, (_, i) => i) as PlayerId[];
  }, [onlineRoom.connected, onlinePlayerIdsKey, playerCount]);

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
    // Hard guard: Tug Masters requires 2 (1v1) or 4 (2v2) players — never open in 3P mode
    if (gameId === 'tug_masters' && effectivePlayerCount === 3) {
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

  const startMatch = (gameId: GameId = selectedGameId, nextVariant: BoardVariant = variant) => {
    // Hard guard: never allow Tug Masters in 3P mode
    if (gameId === 'tug_masters' && effectivePlayerCount === 3) {
      return;
    }
    // Hard guard: never allow Tic-Tac-Toe to start in 3P or 4P modes
    const safeVariant = sanitizeVariant(gameId, nextVariant);
    const newSeed = Math.floor(Math.random() * 1_000_000);
    const matchId = `${onlineRoom.roomCode || 'local'}-${Date.now()}-${newSeed}`;
    lastMatchIdRef.current = matchId;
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
    if (onlineRoom.connected && onlineRoom.isHost) {
      setOnlineRoom((prev) => ({
        ...prev,
        selectedGame: gameId,
        variant: safeVariant,
        status: 'playing',
      }));
      onlineClientRef.current?.startGame(gameId, safeVariant, activePlayers, newSeed, matchId);
    }
    setRoute('game');
  };

  const handleRoundComplete = useCallback((result: RoundResult) => {
    setPlayers((prev) =>
      prev.map((slot) =>
        result.winnerIds.includes(slot.id)
          ? { ...slot, tournamentScore: slot.tournamentScore + 1 }
          : slot
      )
    );
  }, []);

  const handleRandomGame = () => {
    const eligible = GAMES.filter(
      (g) => !(g.id === 'tug_masters' && effectivePlayerCount === 3)
    );
    const pick = eligible[Math.floor(Math.random() * eligible.length)];
    handleSelectGame(pick.id);
  };

  const handleExitGame = () => {
    lastMatchIdRef.current = null;
    setRemoteState(null);
    setRemoteCountdown(null);
    if (onlineRoom.connected && onlineRoom.isHost) {
      onlineClientRef.current?.returnToLobby();
      setOnlineRoom((prev) => ({ ...prev, status: 'lobby' }));
    }
    setRoute('home');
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
          onClose={() => setOnlineVisible(false)}
          onCreateRoom={handleCreateRoom}
          onJoinRoom={handleJoinRoom}
          onLeaveRoom={handleLeaveRoom}
          onPickGameFromRoom={() => setRoute('home')}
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
