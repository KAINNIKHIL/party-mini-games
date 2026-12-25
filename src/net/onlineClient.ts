import { BoardVariant, GameId, GameInput, OnlineRoomPlayer, PlayerId } from '../types';
import { isRemoteSecureUrl, toHealthUrl } from '../config/serverConfig';

export type ServerMessage =
  | {
      type: 'room_joined';
      roomCode: string;
      clientId: string;
      playerId: PlayerId;
      isHost: boolean;
      reconnectToken?: string;
      players: OnlineRoomPlayer[];
      selectedGame: GameId;
      variant: BoardVariant;
      status?: 'lobby' | 'playing';
      hostDisconnected?: boolean;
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
      hostDisconnected?: boolean;
    }
  | {
      type: 'host_changed';
      newHostId: string;
      newHostPlayerId: PlayerId;
      reason: string;
      returnToLobby: boolean;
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
      reset?: boolean;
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
      code?: string;
      message: string;
    };

export interface ConnectProgress {
  status: 'connecting' | 'waking' | 'reconnecting';
  attempt: number;
  elapsedSec: number;
  message: string;
}

export interface ConnectOptions {
  /** Total cold-start wait budget (ms). Defaults to 65_000. */
  maxBudgetMs?: number;
  /** Initial fast-path WS timeout (ms). Defaults to 4_500. */
  firstAttemptTimeoutMs?: number;
  /** Retry WS timeout (ms). Defaults to 6_000. */
  retryAttemptTimeoutMs?: number;
  /** Backoff delays between cold-start retries (ms). */
  backoffMs?: number[];
  onProgress?: (progress: ConnectProgress) => void;
}

export interface ReconnectOptions {
  /** Strictly below server's 20_000ms grace period. Defaults to 18_000. */
  maxBudgetMs?: number;
  /** Max per-attempt WS timeout (ms). Defaults to 3_500. */
  attemptTimeoutMs?: number;
  /** Minimum time needed to justify starting an attempt (ms). Defaults to 1_500. */
  minAttemptWindowMs?: number;
  /** Pre-attempt delays (ms). Worst case: 0.5+3.5 + 1+3.5 + 2+3.5 + 1+3 = 18.0s. */
  delaysMs?: number[];
  onProgress?: (progress: ConnectProgress) => void;
}

export interface OnlineCallbacks {
  onOpen?: () => void;
  onMessage?: (msg: ServerMessage) => void;
  onClose?: () => void;
  /** Fired only on unexpected drops (never on intentional disconnect / leave). */
  onUnexpectedDisconnect?: () => void;
  onError?: (message: string) => void;
}

export type HeartbeatMode = 'idle' | 'lobby' | 'playing';

export interface HeartbeatPolicyConfig {
  /** Active match: send a ping only after this much silence from server (ms). */
  playingPingAfterMs: number;
  /** Active match: declare connection dead after this much total silence (ms). */
  playingTimeoutMs: number;
  /** Idle lobby: ping interval after no inbound server message (ms). */
  lobbyPingAfterMs: number;
  /** Idle lobby: declare connection dead after this much total silence (ms). */
  lobbyTimeoutMs: number;
  /** Evaluation interval for silence checks (ms). */
  tickMs: number;
  /** One-shot ping timeout when returning to foreground on Android/iOS (ms). */
  foregroundProbeTimeoutMs: number;
}

/**
 * Adaptive, active-session-only heartbeat policy:
 * - Never runs in 'idle' (HomeScreen, before room_joined, or after disconnect).
 * - Uses ANY valid inbound server message as a liveness signal (lastInboundAt).
 * - Active match: snapshots suppress pings; pings only after 7s of silence,
 *   closes after 14s total silence (leaving ~6s margin inside 20s server grace).
 * - Idle lobby: 18s ping interval and 42s silence tolerance to save battery
 *   and avoid false reconnects on normal mobile jitter.
 * - Never sends background pings or artificial keep-awake traffic.
 */
export const DEFAULT_HEARTBEAT_POLICY: HeartbeatPolicyConfig = {
  playingPingAfterMs: 7_000,
  playingTimeoutMs: 14_000,
  lobbyPingAfterMs: 18_000,
  lobbyTimeoutMs: 42_000,
  tickMs: 1_000,
  foregroundProbeTimeoutMs: 2_800,
};

export type ForegroundProbeResult = 'healthy' | 'stale' | 'no_socket' | 'cancelled';

export class OnlineClient {
  private ws: WebSocket | null = null;
  private callbacks: OnlineCallbacks;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private sleepCancel: (() => void) | null = null;
  private socketCancel: (() => void) | null = null;
  private healthAbort: AbortController | null = null;
  private foregroundProbeTimer: ReturnType<typeof setTimeout> | null = null;
  private foregroundProbeResolve: ((res: ForegroundProbeResult) => void) | null = null;
  private connectionGen = 0;
  private intentionalClose = false;
  private heartbeatMode: HeartbeatMode = 'idle';
  private heartbeatPaused = false;
  private lastInboundAt = 0;
  private lastPingSentAt = 0;
  private policy: HeartbeatPolicyConfig;
  private lastServerUrl = '';

  constructor(
    callbacks: OnlineCallbacks,
    policyOverrides: Partial<HeartbeatPolicyConfig> = {}
  ) {
    this.callbacks = callbacks;
    this.policy = { ...DEFAULT_HEARTBEAT_POLICY, ...policyOverrides };
  }

  getServerUrl(): string {
    return this.lastServerUrl;
  }

  getHeartbeatMode(): HeartbeatMode {
    return this.heartbeatMode;
  }

  getLastInboundAt(): number {
    return this.lastInboundAt;
  }

  isHeartbeatRunning(): boolean {
    return this.heartbeatTimer !== null;
  }

  isOpen(): boolean {
    return Boolean(this.ws && this.ws.readyState === WebSocket.OPEN);
  }

  private clearForegroundProbe(settleAs?: ForegroundProbeResult): void {
    if (this.foregroundProbeTimer) {
      clearTimeout(this.foregroundProbeTimer);
      this.foregroundProbeTimer = null;
    }
    if (this.foregroundProbeResolve) {
      const resolve = this.foregroundProbeResolve;
      this.foregroundProbeResolve = null;
      if (settleAs) {
        resolve(settleAs);
      }
    }
  }

  private clearHeartbeat(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    this.lastPingSentAt = 0;
    this.clearForegroundProbe('cancelled');
  }

  private clearRetryArtifacts(): void {
    if (this.retryTimer) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
    if (this.sleepCancel) {
      const cancel = this.sleepCancel;
      this.sleepCancel = null;
      cancel();
    }
    if (this.socketCancel) {
      const cancel = this.socketCancel;
      this.socketCancel = null;
      cancel();
    }
    if (this.healthAbort) {
      this.healthAbort.abort();
      this.healthAbort = null;
    }
  }

  private getActiveThresholds(): { pingAfterMs: number; timeoutMs: number } | null {
    if (this.heartbeatMode === 'playing') {
      return {
        pingAfterMs: this.policy.playingPingAfterMs,
        timeoutMs: this.policy.playingTimeoutMs,
      };
    }
    if (this.heartbeatMode === 'lobby') {
      return {
        pingAfterMs: this.policy.lobbyPingAfterMs,
        timeoutMs: this.policy.lobbyTimeoutMs,
      };
    }
    return null;
  }

  private ensureHeartbeatTimer(ws: WebSocket, gen: number): void {
    if (this.heartbeatPaused || this.heartbeatMode === 'idle') {
      if (this.heartbeatTimer) {
        clearInterval(this.heartbeatTimer);
        this.heartbeatTimer = null;
      }
      return;
    }
    if (this.heartbeatTimer) return;
    this.heartbeatTimer = setInterval(() => {
      this.evaluateHeartbeat(ws, gen);
    }, this.policy.tickMs);
  }

  private evaluateHeartbeat(ws: WebSocket, gen: number): void {
    if (
      this.heartbeatPaused ||
      this.heartbeatMode === 'idle' ||
      this.ws !== ws ||
      gen !== this.connectionGen ||
      ws.readyState !== WebSocket.OPEN
    ) {
      this.clearHeartbeat();
      return;
    }

    const thresholds = this.getActiveThresholds();
    if (!thresholds) {
      this.clearHeartbeat();
      return;
    }

    const now = Date.now();
    const silenceMs = now - this.lastInboundAt;
    if (silenceMs >= thresholds.timeoutMs) {
      // Total silence exceeded policy threshold — close to trigger reconnect flow
      this.clearHeartbeat();
      try {
        ws.close();
      } catch {
        // ignore
      }
      return;
    }

    if (silenceMs >= thresholds.pingAfterMs && now - this.lastPingSentAt >= thresholds.pingAfterMs) {
      this.lastPingSentAt = now;
      this.send({ type: 'ping', ts: now });
    }
  }

  /**
   * Sets heartbeat mode for the current room lifecycle:
   * - 'idle': stopped (no established room session)
   * - 'lobby': low-frequency idle lobby heartbeat
   * - 'playing': snapshot-driven liveness; pings only on silence
   */
  setHeartbeatMode(mode: HeartbeatMode): void {
    this.heartbeatMode = mode;
    if (mode === 'idle') {
      this.clearHeartbeat();
      return;
    }
    if (this.ws && this.ws.readyState === WebSocket.OPEN && !this.heartbeatPaused) {
      if (this.lastInboundAt === 0) {
        this.lastInboundAt = Date.now();
      }
      this.ensureHeartbeatTimer(this.ws, this.connectionGen);
    }
  }

  /**
   * Pauses heartbeat and cancels pending reconnect retries while genuinely backgrounded.
   * Does NOT send leave_room or close an already-open socket on short app switches.
   */
  pauseForBackground(): void {
    this.heartbeatPaused = true;
    this.clearForegroundProbe('cancelled');
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    // Only abort in-flight retry timers / connecting sockets; leave an open room socket alone
    if (this.sleepCancel || this.socketCancel || this.retryTimer || this.healthAbort) {
      this.connectionGen += 1;
      this.clearRetryArtifacts();
      if (this.ws && this.ws.readyState !== WebSocket.OPEN) {
        const oldWs = this.ws;
        this.ws = null;
        try {
          oldWs.close();
        } catch {
          // ignore
        }
      }
    }
  }

  /**
   * Checks socket health immediately upon foreground resume.
   * - If healthy (any server message arrives before timeout), resumes normal adaptive heartbeat.
   * - If stale (no response), safely detaches/closes the old socket and returns 'stale'
   *   so the caller can trigger a single bounded resume without duplicate disconnect events.
   */
  resumeHeartbeatAndProbe(): Promise<ForegroundProbeResult> {
    this.heartbeatPaused = false;
    this.clearForegroundProbe('cancelled');

    const ws = this.ws;
    const gen = this.connectionGen;
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      return Promise.resolve('no_socket');
    }

    if (this.heartbeatMode === 'idle') {
      return Promise.resolve('healthy');
    }

    return new Promise((resolve) => {
      this.foregroundProbeResolve = resolve;
      const now = Date.now();
      this.lastPingSentAt = now;
      this.send({ type: 'ping', ts: now });

      this.foregroundProbeTimer = setTimeout(() => {
        if (this.ws !== ws || gen !== this.connectionGen) {
          this.clearForegroundProbe('cancelled');
          return;
        }
        // Detach and clear probe refs BEFORE clearHeartbeat so we resolve 'stale' (not 'cancelled'),
        // and bump generation so oldWs.onclose will NOT fire a duplicate disconnect.
        this.foregroundProbeTimer = null;
        this.foregroundProbeResolve = null;
        this.connectionGen += 1;
        this.ws = null;
        this.clearHeartbeat();
        try {
          ws.close();
        } catch {
          // ignore
        }
        resolve('stale');
      }, this.policy.foregroundProbeTimeoutMs);
    });
  }

  private formatConnectError(serverUrl: string): string {
    if (isRemoteSecureUrl(serverUrl)) {
      return `Could not reach the game server (${serverUrl}). It may still be starting up or your internet may be offline. Tap Retry to try again.`;
    }
    return `Could not connect to ${serverUrl}. Check that the server is running and both devices are on the same Wi-Fi.`;
  }

  private sleep(ms: number, gen: number): Promise<boolean> {
    return new Promise((resolve) => {
      if (gen !== this.connectionGen) {
        resolve(false);
        return;
      }
      let done = false;
      const finish = (val: boolean) => {
        if (done) return;
        done = true;
        if (this.sleepCancel === cancel) this.sleepCancel = null;
        if (this.retryTimer) {
          clearTimeout(this.retryTimer);
          this.retryTimer = null;
        }
        resolve(val);
      };
      const cancel = () => finish(false);
      this.sleepCancel = cancel;
      this.retryTimer = setTimeout(() => {
        finish(gen === this.connectionGen);
      }, ms);
    });
  }

  private triggerHealthWakeup(serverUrl: string, gen: number): void {
    const healthUrl = toHealthUrl(serverUrl);
    if (!healthUrl || typeof fetch !== 'function') return;
    if (this.healthAbort) this.healthAbort.abort();
    const controller = new AbortController();
    this.healthAbort = controller;
    fetch(healthUrl, { method: 'GET', signal: controller.signal })
      .catch(() => {
        // Best-effort wake probe; WS retries proceed even if CORS/503/network fails
      })
      .finally(() => {
        if (this.healthAbort === controller && gen === this.connectionGen) {
          this.healthAbort = null;
        }
      });
  }

  /**
   * Opens a single WebSocket attempt guarded by connectionGen so stale sockets
   * can never overwrite a newer connection's state.
   */
  private openSingleSocket(serverUrl: string, timeoutMs: number, gen: number): Promise<void> {
    this.clearHeartbeat();
    if (this.ws) {
      const oldWs = this.ws;
      this.ws = null;
      try {
        oldWs.close();
      } catch {
        // ignore
      }
    }

    return new Promise((resolve, reject) => {
      if (gen !== this.connectionGen) {
        reject(new Error('CANCELLED'));
        return;
      }

      let settled = false;
      const cancelSocket = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timeoutId);
        if (this.socketCancel === cancelSocket) this.socketCancel = null;
        reject(new Error('CANCELLED'));
      };
      this.socketCancel = cancelSocket;

      const timeoutId = setTimeout(() => {
        if (settled || gen !== this.connectionGen) return;
        settled = true;
        if (this.socketCancel === cancelSocket) this.socketCancel = null;
        if (this.ws === ws) {
          this.ws = null;
        }
        try {
          ws.close();
        } catch {
          // ignore
        }
        reject(new Error('TIMEOUT'));
      }, timeoutMs);

      let ws: WebSocket;
      try {
        ws = new WebSocket(serverUrl);
        this.ws = ws;
      } catch (err) {
        clearTimeout(timeoutId);
        if (this.socketCancel === cancelSocket) this.socketCancel = null;
        reject(err instanceof Error ? err : new Error('CONNECT_FAILED'));
        return;
      }

      ws.onopen = () => {
        if (this.ws !== ws || gen !== this.connectionGen) {
          try {
            ws.close();
          } catch {
            // ignore
          }
          return;
        }
        if (settled) return;
        settled = true;
        clearTimeout(timeoutId);
        if (this.socketCancel === cancelSocket) this.socketCancel = null;
        this.lastInboundAt = Date.now();
        this.lastPingSentAt = 0;
        if (this.heartbeatMode !== 'idle' && !this.heartbeatPaused) {
          this.ensureHeartbeatTimer(ws, gen);
        }
        this.callbacks.onOpen?.();
        resolve();
      };

      ws.onmessage = (event) => {
        if (this.ws !== ws || gen !== this.connectionGen) return;
        try {
          const parsed = JSON.parse(String(event.data)) as ServerMessage;
          // ANY valid server message proves liveness and resets silence detection
          this.lastInboundAt = Date.now();
          if (this.foregroundProbeResolve) {
            this.clearForegroundProbe('healthy');
            if (!this.heartbeatPaused && this.heartbeatMode !== 'idle') {
              this.ensureHeartbeatTimer(ws, gen);
            }
          }
          this.callbacks.onMessage?.(parsed);
        } catch {
          // Ignore malformed packets
        }
      };

      ws.onerror = () => {
        if (this.ws !== ws || gen !== this.connectionGen) return;
        if (!settled) {
          settled = true;
          clearTimeout(timeoutId);
          if (this.socketCancel === cancelSocket) this.socketCancel = null;
          this.clearHeartbeat();
          if (this.ws === ws) this.ws = null;
          reject(new Error('SOCKET_ERROR'));
        }
      };

      ws.onclose = () => {
        if (gen !== this.connectionGen) return;
        const wasCurrent = this.ws === ws;
        clearTimeout(timeoutId);
        if (this.socketCancel === cancelSocket) this.socketCancel = null;
        if (wasCurrent) {
          this.clearHeartbeat();
          this.ws = null;
        }
        if (!settled) {
          settled = true;
          reject(new Error('SOCKET_CLOSED'));
          return;
        }
        if (wasCurrent && !this.intentionalClose) {
          this.callbacks.onUnexpectedDisconnect?.();
        } else if (wasCurrent) {
          this.callbacks.onClose?.();
        }
      };
    });
  }

  /**
   * Smart connection with instant fast-path (when server is already awake)
   * and Render cold-start wake-up + backoff retries up to maxBudgetMs.
   */
  async connect(serverUrl: string, options: ConnectOptions = {}): Promise<void> {
    this.cancelConnect();
    const gen = ++this.connectionGen;
    this.intentionalClose = false;
    this.lastServerUrl = serverUrl.trim();

    const maxBudgetMs = options.maxBudgetMs ?? 65_000;
    const firstTimeoutMs = options.firstAttemptTimeoutMs ?? 4_500;
    const retryTimeoutMs = options.retryAttemptTimeoutMs ?? 6_000;
    const backoffMs = options.backoffMs ?? [1_500, 3_000, 5_000, 6_000];
    const startedAt = Date.now();

    // Fast path: attempt direct WebSocket immediately (no preflight delay if awake)
    options.onProgress?.({
      status: 'connecting',
      attempt: 1,
      elapsedSec: 0,
      message: 'Connecting to server...',
    });

    try {
      await this.openSingleSocket(
        this.lastServerUrl,
        Math.min(firstTimeoutMs, maxBudgetMs),
        gen
      );
      return;
    } catch {
      if (gen !== this.connectionGen) {
        throw new Error('CANCELLED');
      }
    }

    // Cold-start path: trigger /health wake-up probe & retry with bounded backoff
    this.triggerHealthWakeup(this.lastServerUrl, gen);

    let attempt = 1;
    while (gen === this.connectionGen) {
      const elapsedMs = Date.now() - startedAt;
      const remainingMs = maxBudgetMs - elapsedMs;
      const delay = backoffMs[Math.min(attempt - 1, backoffMs.length - 1)];
      if (remainingMs < delay + 1_500) {
        break;
      }

      options.onProgress?.({
        status: 'waking',
        attempt: attempt + 1,
        elapsedSec: Math.floor(elapsedMs / 1000),
        message: 'Server can take up to 60 seconds to start.',
      });

      const keepGoing = await this.sleep(delay, gen);
      if (!keepGoing || gen !== this.connectionGen) {
        throw new Error('CANCELLED');
      }

      attempt += 1;
      const timeoutNow = Math.min(retryTimeoutMs, maxBudgetMs - (Date.now() - startedAt));
      if (timeoutNow < 100) break;

      options.onProgress?.({
        status: 'waking',
        attempt,
        elapsedSec: Math.floor((Date.now() - startedAt) / 1000),
        message: 'Connecting to server...',
      });

      try {
        await this.openSingleSocket(this.lastServerUrl, timeoutNow, gen);
        return;
      } catch {
        if (gen !== this.connectionGen) {
          throw new Error('CANCELLED');
        }
        // Re-poke health every other attempt in case the previous probe dropped
        if (attempt % 2 === 1) {
          this.triggerHealthWakeup(this.lastServerUrl, gen);
        }
      }
    }

    if (gen !== this.connectionGen) {
      throw new Error('CANCELLED');
    }

    const msg = this.formatConnectError(this.lastServerUrl);
    this.callbacks.onError?.(msg);
    throw new Error(msg);
  }

  /**
   * Bounded reconnect strictly inside the server's 20_000ms grace period.
   * Refuses to start any attempt that cannot finish within maxBudgetMs (default 18_000ms).
   */
  async reconnectForResume(
    serverUrl: string,
    options: ReconnectOptions = {}
  ): Promise<void> {
    this.cancelConnect();
    const gen = ++this.connectionGen;
    this.intentionalClose = false;
    this.lastServerUrl = serverUrl.trim();

    const maxBudgetMs = options.maxBudgetMs ?? 18_000;
    const attemptTimeoutMs = options.attemptTimeoutMs ?? 3_500;
    const minAttemptWindowMs = options.minAttemptWindowMs ?? 1_500;
    const delaysMs = options.delaysMs ?? [500, 1_000, 2_000, 1_000];
    const dropStartedAt = Date.now();

    for (let i = 0; i < delaysMs.length; i++) {
      if (gen !== this.connectionGen) throw new Error('CANCELLED');
      const delay = delaysMs[i];
      const remainingBeforeDelay = maxBudgetMs - (Date.now() - dropStartedAt);
      if (remainingBeforeDelay < delay + minAttemptWindowMs) {
        break;
      }

      options.onProgress?.({
        status: 'reconnecting',
        attempt: i + 1,
        elapsedSec: Math.floor((Date.now() - dropStartedAt) / 1000),
        message: 'Reconnecting...',
      });

      const ok = await this.sleep(delay, gen);
      if (!ok || gen !== this.connectionGen) throw new Error('CANCELLED');

      const remainingAfterDelay = maxBudgetMs - (Date.now() - dropStartedAt);
      if (remainingAfterDelay < minAttemptWindowMs) {
        break;
      }
      const timeoutForAttempt = Math.min(attemptTimeoutMs, remainingAfterDelay);

      try {
        await this.openSingleSocket(this.lastServerUrl, timeoutForAttempt, gen);
        return;
      } catch {
        if (gen !== this.connectionGen) throw new Error('CANCELLED');
      }
    }

    if (gen !== this.connectionGen) throw new Error('CANCELLED');
    throw new Error('RECONNECT_TIMEOUT');
  }

  /** Cancels any pending retry timers, health probes, or connecting sockets. */
  cancelConnect(): void {
    this.connectionGen += 1;
    this.clearRetryArtifacts();
    this.clearHeartbeat();
    if (this.ws) {
      const oldWs = this.ws;
      this.ws = null;
      try {
        oldWs.close();
      } catch {
        // ignore
      }
    }
  }

  send(payload: Record<string, unknown>): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(payload));
    }
  }

  createRoom(name: string, gameId: GameId = 'tank_battle', requestId?: string): void {
    this.send({ type: 'create_room', name, gameId, requestId });
  }

  acknowledgeRoom(roomCode: string): void {
    this.send({ type: 'room_ack', roomCode });
  }

  joinRoom(
    roomCode: string,
    name: string,
    previousClientId?: string,
    previousReconnectToken?: string
  ): void {
    this.send({
      type: 'join_room',
      roomCode: roomCode.trim().toUpperCase(),
      name,
      ...(previousClientId && previousReconnectToken
        ? { previousClientId, previousReconnectToken }
        : {}),
    });
  }

  resumeSession(roomCode: string, clientId: string, reconnectToken: string): void {
    this.send({ type: 'resume_session', roomCode, clientId, reconnectToken });
  }

  leaveRoom(): void {
    this.send({ type: 'leave_room' });
    this.disconnect();
  }

  selectGame(gameId: GameId, variant: BoardVariant = 'tictactoe'): void {
    this.send({ type: 'select_game', gameId, variant });
  }

  addBot(count = 1): void {
    this.send({ type: 'add_bot', count });
  }

  removeBot(clientId?: string): void {
    this.send({ type: 'remove_bot', clientId });
  }

  reportMatchResult(matchId: string, winnerIds: PlayerId[]): void {
    this.send({ type: 'match_result', matchId, winnerIds });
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
    this.intentionalClose = true;
    this.heartbeatMode = 'idle';
    this.heartbeatPaused = false;
    this.lastInboundAt = 0;
    this.connectionGen += 1;
    this.clearRetryArtifacts();
    this.clearHeartbeat();
    if (this.ws) {
      const oldWs = this.ws;
      this.ws = null;
      try {
        oldWs.close();
      } catch {
        // ignore
      }
    }
  }
}
