import { EMPTY_INPUT, GameInput, OnlineRoomPlayer, PlayerId } from '../types';

export interface ActiveSession {
  serverUrl: string;
  roomCode: string;
  clientId: string;
  reconnectToken: string;
}

export interface PendingAction {
  kind: 'create' | 'join';
  serverUrl: string;
  name: string;
  roomCode?: string;
  requestId?: string;
}

export interface RetryFormValues {
  serverUrl: string;
  name: string;
  roomCode: string;
}

export type RetryPlan =
  | { kind: 'none' }
  | { kind: 'resume'; session: ActiveSession }
  | { kind: 'action'; action: PendingAction };

/**
 * Resolves what tapping Retry should actually do:
 * 1. If an established room session exists, attempt resume_session using its credentials.
 * 2. Otherwise, if a pending create/join action exists, re-run it with the user's
 *    latest edited form values (never reusing stale URL, name, or room code).
 * 3. Otherwise, Retry is unavailable.
 */
export function resolveRetryPlan(
  session: ActiveSession | null,
  pending: PendingAction | null,
  edits?: RetryFormValues,
  generateRequestId: () => string = () =>
    `cr-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
): RetryPlan {
  if (session) {
    return { kind: 'resume', session };
  }
  if (!pending) {
    return { kind: 'none' };
  }

  const nextUrl = edits ? edits.serverUrl.trim() : pending.serverUrl.trim();
  const rawName = edits ? edits.name.trim() : pending.name.trim();

  if (pending.kind === 'create') {
    const urlChanged = nextUrl !== pending.serverUrl.trim();
    return {
      kind: 'action',
      action: {
        kind: 'create',
        serverUrl: nextUrl,
        name: rawName || 'Host',
        requestId: urlChanged || !pending.requestId ? generateRequestId() : pending.requestId,
      },
    };
  }

  const nextCode = edits
    ? edits.roomCode.trim().toUpperCase()
    : (pending.roomCode || '').trim().toUpperCase();
  if (nextCode.length < 4) {
    return { kind: 'none' };
  }

  return {
    kind: 'action',
    action: {
      kind: 'join',
      serverUrl: nextUrl,
      name: rawName || 'Guest',
      roomCode: nextCode,
    },
  };
}

/**
 * Resolves active match players:
 * - While an online match is active (lockedPlayers is set), keep the roster locked
 *   so mid-match joins, disconnects, or 20s expiries never reset GameScreen.
 * - Outside an active online match, mirror live room players or local playerCount.
 */
export function resolveActivePlayers(
  onlineConnected: boolean,
  lockedPlayers: PlayerId[] | null,
  onlinePlayers: OnlineRoomPlayer[],
  localPlayerCount: number
): PlayerId[] {
  if (onlineConnected) {
    if (lockedPlayers && lockedPlayers.length > 0) {
      return lockedPlayers;
    }
    if (onlinePlayers.length > 0) {
      return onlinePlayers.map((p) => p.playerId);
    }
  }
  return Array.from({ length: localPlayerCount }, (_, i) => i) as PlayerId[];
}

/**
 * Immediately zeroes remoteInputs for any player who is disconnected
 * (connected === false) or has left/expired from the room roster.
 */
export function clearDisconnectedRemoteInputs(
  remoteInputs: Record<PlayerId, GameInput>,
  previousPlayers: OnlineRoomPlayer[],
  nextPlayers: OnlineRoomPlayer[],
  selfPlayerId: PlayerId | null
): PlayerId[] {
  const cleared: PlayerId[] = [];
  const nextById = new Map<PlayerId, OnlineRoomPlayer>();

  for (const p of nextPlayers) {
    nextById.set(p.playerId, p);
    if (p.connected === false && p.playerId !== selfPlayerId) {
      remoteInputs[p.playerId] = EMPTY_INPUT();
      cleared.push(p.playerId);
    }
  }

  for (const prev of previousPlayers) {
    if (!nextById.has(prev.playerId) && prev.playerId !== selfPlayerId) {
      remoteInputs[prev.playerId] = EMPTY_INPUT();
      cleared.push(prev.playerId);
    }
  }

  return cleared;
}
