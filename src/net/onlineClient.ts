import { BoardVariant, GameId, GameInput, OnlineRoomPlayer, PlayerId } from '../types';

export type ServerMessage =
  | {
      type: 'room_joined';
      roomCode: string;
      clientId: string;
      playerId: PlayerId;
      isHost: boolean;
      players: OnlineRoomPlayer[];
      selectedGame: GameId;
      variant: BoardVariant;
      status?: 'lobby' | 'playing';
      activeGame?: {
        matchId: string;
        gameId: GameId;
        variant: BoardVariant;
        activePlayers: PlayerId[];
        seed: number;
        players: OnlineRoomPlayer[];
      } | null;
    }
  | {
      type: 'room_update';
      players: OnlineRoomPlayer[];
      selectedGame: GameId;
      variant: BoardVariant;
      status?: 'lobby' | 'playing';
    }
  | {
      type: 'game_start';
      matchId?: string;
      gameId: GameId;
      variant: BoardVariant;
      activePlayers: PlayerId[];
      seed: number;
      players?: OnlineRoomPlayer[];
    }
  | {
      type: 'state_snapshot';
      gameId: GameId;
      state: unknown;
      countdown?: number;
    }
  | {
      type: 'remote_input';
      playerId: PlayerId;
      input: GameInput;
    }
  | {
      type: 'return_lobby';
    }
  | {
      type: 'pong';
      ts: number;
    }
  | {
      type: 'error';
      message: string;
    };

export interface OnlineCallbacks {
  onOpen?: () => void;
  onMessage?: (msg: ServerMessage) => void;
  onClose?: () => void;
  onError?: (message: string) => void;
}

export class OnlineClient {
  private ws: WebSocket | null = null;
  private callbacks: OnlineCallbacks;
  private pingTimer: ReturnType<typeof setInterval> | null = null;

  constructor(callbacks: OnlineCallbacks) {
    this.callbacks = callbacks;
  }

  connect(serverUrl: string): Promise<void> {
    this.disconnect();
    return new Promise((resolve, reject) => {
      let settled = false;
      const fail = (msg: string) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeoutId);
        this.callbacks.onError?.(msg);
        try {
          this.ws?.close();
        } catch {
          // ignore
        }
        this.ws = null;
        reject(new Error(msg));
      };

      const timeoutId = setTimeout(() => {
        fail(
          `Timed out connecting to ${serverUrl}. Start the server in a terminal: cd server && npm start`
        );
      }, 5000);

      try {
        const ws = new WebSocket(serverUrl);
        this.ws = ws;

        ws.onopen = () => {
          if (settled || this.ws !== ws) return;
          settled = true;
          clearTimeout(timeoutId);
          this.callbacks.onOpen?.();
          this.pingTimer = setInterval(() => {
            this.send({ type: 'ping', ts: Date.now() });
          }, 5000);
          resolve();
        };

        ws.onmessage = (event) => {
          if (this.ws !== ws) return;
          try {
            const parsed = JSON.parse(String(event.data)) as ServerMessage;
            this.callbacks.onMessage?.(parsed);
          } catch {
            // Ignore malformed packets
          }
        };

        ws.onerror = () => {
          if (this.ws !== ws) return;
          fail(
            `Could not connect to ${serverUrl}. Make sure the server is running (cd server && npm start) and both phones are on the same Wi-Fi.`
          );
        };

        ws.onclose = () => {
          if (this.ws !== ws) return;
          clearTimeout(timeoutId);
          if (this.pingTimer) {
            clearInterval(this.pingTimer);
            this.pingTimer = null;
          }
          if (settled) {
            this.callbacks.onClose?.();
          }
        };
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Connection failed';
        fail(msg);
      }
    });
  }

  send(payload: Record<string, unknown>): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(payload));
    }
  }

  createRoom(name: string, gameId: GameId = 'tank_battle'): void {
    this.send({ type: 'create_room', name, gameId });
  }

  joinRoom(roomCode: string, name: string): void {
    this.send({ type: 'join_room', roomCode: roomCode.trim().toUpperCase(), name });
  }

  selectGame(gameId: GameId, variant: BoardVariant = 'tictactoe'): void {
    this.send({ type: 'select_game', gameId, variant });
  }

  startGame(
    gameId: GameId,
    variant: BoardVariant,
    activePlayers: PlayerId[],
    seed: number,
    matchId?: string
  ): void {
    this.send({ type: 'start_game', gameId, variant, activePlayers, seed, matchId });
  }

  sendInput(playerId: PlayerId, input: GameInput): void {
    this.send({ type: 'input', playerId, input });
  }

  broadcastSnapshot(gameId: GameId, state: unknown, countdown?: number): void {
    this.send({ type: 'state_snapshot', gameId, state, countdown });
  }

  sendPrivateSnapshot(
    targetClientId: string,
    gameId: GameId,
    state: unknown,
    countdown?: number
  ): void {
    this.send({ type: 'state_snapshot_private', targetClientId, gameId, state, countdown });
  }

  returnToLobby(): void {
    this.send({ type: 'return_lobby' });
  }

  disconnect(): void {
    if (this.pingTimer) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // ignore
      }
      this.ws = null;
    }
  }
}
