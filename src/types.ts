export type PlayerId = 0 | 1 | 2 | 3;

export type GameId =
  | 'tank_battle'
  | 'sumo_push'
  | 'tron_cycles'
  | 'mini_racing'
  | 'reaction_tap'
  | 'air_hockey'
  | 'classic_board'
  | 'bomb_tag'
  | 'falling_floor'
  | 'sequence_master'
  | 'maze_escape'
  | 'territory_rush'
  | 'tug_masters'
  | 'laser_lab'
  | 'invisible_path'
  | 'penalty_panic'
  | 'mini_football'
  | 'mini_cricket'
  | 'bullseye_battle'
  | 'diamond_heist'
  | 'cops_vs_robbers'
  | 'mini_golf'
  | 'tower_trouble'
  | 'spin_clash'
  | 'target_frenzy'
  | 'stone_paper_scissors'
  | 'flappy_challenge';

export type BoardVariant = 'tictactoe' | 'memory';

export type ControlScheme =
  | 'turn_fire' // Floating move joystick + fixed 360° firing joystick (Tank Battle)
  | 'turn_dash' // Floating move joystick + Dash/Boost button
  | 'turn_only' // Floating move joystick + Boost button (Tron)
  | 'move_only' // Pure floating move joystick, no action button (Falling Floor)
  | 'single_tap' // One big tap pad (Reaction)
  | 'paddle_lr' // Floating slide joystick + SLAP button (Air Hockey)
  | 'board_tap'; // Direct board cell taps

export interface PlayerSlot {
  id: PlayerId;
  active: boolean;
  isBot: boolean;
  name: string;
  tournamentScore: number;
  onlineClientId?: string;
}

export interface GameInput {
  left: boolean;
  right: boolean;
  up: boolean;
  action: boolean;
  tap: boolean;
  /** Optional direct cell index for turn-based board games */
  gridTap: number | null;
  /** Optional analog paddle position -1..1 */
  axis: number;
  /** Analog joystick X deflection (-1..1) */
  steerX: number;
  /** Analog joystick Y deflection (-1..1) */
  steerY: number;
  /** True when the player is actively dragging the movement joystick */
  stickActive: boolean;
  /** Independent 360° firing joystick X deflection (-1..1) for Tank Battle */
  aimX: number;
  /** Independent 360° firing joystick Y deflection (-1..1) for Tank Battle */
  aimY: number;
  /** True when the player is holding/dragging the firing joystick */
  aimActive: boolean;
}

export const EMPTY_INPUT = (): GameInput => ({
  left: false,
  right: false,
  up: false,
  action: false,
  tap: false,
  gridTap: null,
  axis: 0,
  steerX: 0,
  steerY: 0,
  stickActive: false,
  aimX: 0,
  aimY: 0,
  aimActive: false,
});

export interface GameMeta {
  id: GameId;
  title: string;
  shortTitle: string;
  tagline: string;
  instructions: string;
  color: string;
  darkColor: string;
  bgTint: string;
  controls: ControlScheme;
  minPlayers: number;
  hasVariants?: boolean;
}

export interface RoundResult {
  winnerIds: PlayerId[];
  rankings: PlayerId[];
  summary: string;
  statLabel: string;
  stats: Record<number, string>;
}

export interface HudEntry {
  playerId: PlayerId;
  value: string;
  badge?: string;
  alive: boolean;
  highlight?: boolean;
}

export interface GameConfig {
  activePlayers: PlayerId[];
  variant?: BoardVariant;
  seed?: number;
}

export interface GameEngine<TState = unknown> {
  id: GameId;
  createInitialState: (config: GameConfig) => TState;
  step: (
    state: TState,
    dt: number,
    inputs: Record<PlayerId, GameInput>
  ) => TState;
  computeBotInput: (
    state: TState,
    playerId: PlayerId,
    time: number
  ) => GameInput;
  getHud: (state: TState) => {
    timerText: string;
    bannerText?: string;
    entries: HudEntry[];
  };
  getResult: (state: TState) => RoundResult | null;
}

export interface OnlineRoomPlayer {
  clientId: string;
  playerId: PlayerId;
  name: string;
  isHost: boolean;
  isBot?: boolean;
  grandTotal?: number;
  connected?: boolean;
}

export interface OnlineRoomState {
  roomCode: string;
  selfClientId: string;
  selfPlayerId: PlayerId | null;
  isHost: boolean;
  connected: boolean;
  players: OnlineRoomPlayer[];
  selectedGame: GameId | null;
  variant: BoardVariant;
  status: 'idle' | 'connecting' | 'waking' | 'lobby' | 'playing' | 'reconnecting' | 'error';
  error?: string;
  errorCode?: string;
  canRetry?: boolean;
  latencyMs?: number;
  hostDisconnected?: boolean;
  connectionMessage?: string;
  retryAttempt?: number;
  connectElapsedSec?: number;
}
