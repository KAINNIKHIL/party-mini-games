import { EMPTY_INPUT, GameConfig, GameEngine, GameInput, PlayerId, RoundResult } from '../types';
import { clamp, mulberry32 } from './utils';

export type SequencePhase = 'countdown' | 'showing' | 'input' | 'round_clear' | 'wrong';
export type SequenceCueMode = 'color' | 'direction';

export interface SequenceStep {
  pad: number; // 0..3
  mode: SequenceCueMode;
}

export interface SequencePadMeta {
  index: number;
  label: string;
  arrow: string;
  color: string;
  dark: string;
  light: string;
  freqHz: number;
}

export const SEQUENCE_PADS: SequencePadMeta[] = [
  { index: 0, label: 'UP', arrow: '↑', color: '#FF5A5F', dark: '#C9363B', light: '#FFE3E4', freqHz: 329.63 },
  { index: 1, label: 'RIGHT', arrow: '→', color: '#2E86FF', dark: '#195FC2', light: '#E1EDFF', freqHz: 392.0 },
  { index: 2, label: 'DOWN', arrow: '↓', color: '#FFBE0B', dark: '#C99200', light: '#FFF4CC', freqHz: 261.63 },
  { index: 3, label: 'LEFT', arrow: '←', color: '#22C55E', dark: '#158C41', light: '#D9FBE5', freqHz: 493.88 },
];

export interface SequencePlayer {
  id: PlayerId;
  lives: number;
  eliminated: boolean;
  score: number;
  bestLength: number;
  roundsCleared: number;
}

export interface SequenceMasterState {
  activePlayers: PlayerId[];
  players: SequencePlayer[];
  currentTurnIdx: number;
  roundNumber: number; // global round index (1-based)
  sequence: SequenceStep[];
  targetWinLength: number;
  phase: SequencePhase;
  phaseTimer: number;
  /** Index of sequence step currently flashing during 'showing' */
  showIndex: number;
  showGap: boolean;
  /** Pad currently lit (0..3) or null when off */
  activePad: number | null;
  activeCueMode: SequenceCueMode;
  /** Player input progress during 'input' */
  inputIndex: number;
  feedbackPad: number | null;
  feedbackOk: boolean | null;
  feedbackTimer: number;
  expectedPad: number | null;
  statusText: string;
  /** Monotonically increasing counters for instant sync & audio cues */
  turnSeq: number;
  soundSeq: number;
  soundPad: number | null;
  soundKind: 'cue' | 'ok' | 'wrong' | 'clear' | null;
  /** Bot pacing state */
  botDelay: number;
  rngState: number;
  finished: boolean;
}

const START_LIVES = 3;
const START_LENGTH = 2;
const TARGET_WIN_LENGTH = 8;
const COUNTDOWN_DURATION = 1.25;
const ROUND_CLEAR_DURATION = 0.85;
const WRONG_DURATION = 0.95;

function nextRand(state: { rngState: number }): number {
  const fn = mulberry32(state.rngState);
  const val = fn();
  state.rngState = (state.rngState + 1013904223) >>> 0;
  return val;
}

function generateSequence(
  length: number,
  roundNumber: number,
  rng: { rngState: number }
): SequenceStep[] {
  const seq: SequenceStep[] = [];
  for (let i = 0; i < length; i++) {
    let pad = Math.floor(nextRand(rng) * 4);
    // Avoid 3 identical pads in a row so every sequence stays crisp and playable
    if (
      seq.length >= 2 &&
      seq[seq.length - 1].pad === pad &&
      seq[seq.length - 2].pad === pad
    ) {
      pad = (pad + 1 + Math.floor(nextRand(rng) * 3)) % 4;
    }

    let mode: SequenceCueMode = 'color';
    if (roundNumber >= 3 && roundNumber % 2 === 1) {
      mode = 'direction';
    } else if (roundNumber >= 4) {
      mode = nextRand(rng) < 0.45 ? 'direction' : 'color';
    }
    seq.push({ pad, mode });
  }
  return seq;
}

function getStepDuration(roundNumber: number): number {
  return clamp(0.64 - (roundNumber - 1) * 0.045, 0.34, 0.64);
}

function getGapDuration(roundNumber: number): number {
  return clamp(0.2 - (roundNumber - 1) * 0.01, 0.12, 0.2);
}

function findNextAliveIdx(
  players: SequencePlayer[],
  fromIdx: number
): { idx: number; wrapped: boolean } {
  const n = players.length;
  for (let offset = 1; offset <= n; offset++) {
    const candidate = (fromIdx + offset) % n;
    if (!players[candidate].eliminated) {
      return { idx: candidate, wrapped: fromIdx + offset >= n };
    }
  }
  return { idx: fromIdx, wrapped: false };
}

function startTurnState(
  state: SequenceMasterState,
  players: SequencePlayer[],
  nextTurnIdx: number,
  nextRoundNumber: number,
  rng: { rngState: number },
  turnSeq: number
): SequenceMasterState {
  const seqLen = Math.min(TARGET_WIN_LENGTH, START_LENGTH + nextRoundNumber - 1);
  const sequence = generateSequence(seqLen, nextRoundNumber, rng);
  return {
    ...state,
    players,
    currentTurnIdx: nextTurnIdx,
    roundNumber: nextRoundNumber,
    sequence,
    phase: 'countdown',
    phaseTimer: COUNTDOWN_DURATION,
    showIndex: 0,
    showGap: false,
    activePad: null,
    activeCueMode: sequence[0]?.mode ?? 'color',
    inputIndex: 0,
    feedbackPad: null,
    feedbackOk: null,
    feedbackTimer: 0,
    expectedPad: null,
    statusText: 'GET READY...',
    turnSeq,
    botDelay: 0.42,
    rngState: rng.rngState,
  };
}

export const sequenceMasterEngine: GameEngine<SequenceMasterState> = {
  id: 'sequence_master',

  createInitialState(config: GameConfig): SequenceMasterState {
    const rng = { rngState: (config.seed ?? Date.now()) >>> 0 };
    const players: SequencePlayer[] = config.activePlayers.map((id) => ({
      id,
      lives: START_LIVES,
      eliminated: false,
      score: 0,
      bestLength: 0,
      roundsCleared: 0,
    }));
    const sequence = generateSequence(START_LENGTH, 1, rng);

    return {
      activePlayers: [...config.activePlayers],
      players,
      currentTurnIdx: 0,
      roundNumber: 1,
      sequence,
      targetWinLength: TARGET_WIN_LENGTH,
      phase: 'countdown',
      phaseTimer: COUNTDOWN_DURATION,
      showIndex: 0,
      showGap: false,
      activePad: null,
      activeCueMode: sequence[0]?.mode ?? 'color',
      inputIndex: 0,
      feedbackPad: null,
      feedbackOk: null,
      feedbackTimer: 0,
      expectedPad: null,
      statusText: 'GET READY...',
      turnSeq: 1,
      soundSeq: 0,
      soundPad: null,
      soundKind: null,
      botDelay: 0.42,
      rngState: rng.rngState,
      finished: false,
    };
  },

  step(
    state: SequenceMasterState,
    dt: number,
    inputs: Record<PlayerId, GameInput>
  ): SequenceMasterState {
    if (state.finished) return state;

    const players = state.players.map((p) => ({ ...p }));
    const rng = { rngState: state.rngState };
    let next: SequenceMasterState = {
      ...state,
      players,
      feedbackTimer: Math.max(0, state.feedbackTimer - dt),
    };
    if (next.feedbackTimer <= 0 && next.phase === 'input') {
      next.feedbackPad = null;
      next.feedbackOk = null;
    }

    // Countdown before sequence playback
    if (next.phase === 'countdown') {
      next.phaseTimer -= dt;
      if (next.phaseTimer <= 0) {
        const firstStep = next.sequence[0];
        next.phase = 'showing';
        next.showIndex = 0;
        next.showGap = false;
        next.activePad = firstStep?.pad ?? 0;
        next.activeCueMode = firstStep?.mode ?? 'color';
        next.phaseTimer = getStepDuration(next.roundNumber);
        next.statusText = `WATCH (${next.sequence.length})`;
        next.soundSeq += 1;
        next.soundPad = next.activePad;
        next.soundKind = 'cue';
      }
      return next;
    }

    // Sequence playback one step at a time
    if (next.phase === 'showing') {
      next.phaseTimer -= dt;
      if (next.phaseTimer <= 0) {
        if (!next.showGap) {
          // Brief dark gap between steps so duplicate pads flash distinctly
          next.showGap = true;
          next.activePad = null;
          next.phaseTimer = getGapDuration(next.roundNumber);
        } else {
          const nextIdx = next.showIndex + 1;
          if (nextIdx >= next.sequence.length) {
            next.phase = 'input';
            next.showIndex = 0;
            next.showGap = false;
            next.activePad = null;
            next.inputIndex = 0;
            next.botDelay = 0.36;
            next.statusText = `YOUR TURN (0/${next.sequence.length})`;
          } else {
            const st = next.sequence[nextIdx];
            next.showIndex = nextIdx;
            next.showGap = false;
            next.activePad = st.pad;
            next.activeCueMode = st.mode;
            next.phaseTimer = getStepDuration(next.roundNumber);
            next.soundSeq += 1;
            next.soundPad = st.pad;
            next.soundKind = 'cue';
          }
        }
      }
      return next;
    }

    // Player input phase
    if (next.phase === 'input') {
      next.botDelay = Math.max(0, next.botDelay - dt);
      const curPlayer = players[next.currentTurnIdx];
      if (!curPlayer || curPlayer.eliminated) {
        const adv = findNextAliveIdx(players, next.currentTurnIdx);
        return startTurnState(
          next,
          players,
          adv.idx,
          adv.wrapped ? next.roundNumber + 1 : next.roundNumber,
          rng,
          next.turnSeq + 1
        );
      }

      const inp = inputs[curPlayer.id] ?? EMPTY_INPUT();
      const tap = inp.gridTap;
      if (tap !== null && tap >= 0 && tap <= 3) {
        const expected = next.sequence[next.inputIndex];
        if (expected && tap === expected.pad) {
          curPlayer.score += 1;
          next.inputIndex += 1;
          next.feedbackPad = tap;
          next.feedbackOk = true;
          next.feedbackTimer = 0.28;
          next.botDelay = 0.36;
          next.soundSeq += 1;
          next.soundPad = tap;
          next.soundKind = 'ok';

          if (next.inputIndex >= next.sequence.length) {
            curPlayer.roundsCleared += 1;
            curPlayer.score += next.sequence.length;
            curPlayer.bestLength = Math.max(curPlayer.bestLength, next.sequence.length);
            next.soundSeq += 1;
            next.soundKind = 'clear';

            if (curPlayer.bestLength >= next.targetWinLength) {
              next.statusText = `MASTERED ${next.sequence.length}!`;
              next.finished = true;
              return next;
            }
            next.phase = 'round_clear';
            next.phaseTimer = ROUND_CLEAR_DURATION;
            next.statusText = `CLEARED ${next.sequence.length}!`;
          } else {
            next.statusText = `YOUR TURN (${next.inputIndex}/${next.sequence.length})`;
          }
        } else {
          // Wrong pad -> lose 1 life
          curPlayer.lives = Math.max(0, curPlayer.lives - 1);
          if (curPlayer.lives <= 0) {
            curPlayer.eliminated = true;
          }
          next.phase = 'wrong';
          next.phaseTimer = WRONG_DURATION;
          next.feedbackPad = tap;
          next.feedbackOk = false;
          next.feedbackTimer = WRONG_DURATION;
          next.expectedPad = expected?.pad ?? null;
          next.soundSeq += 1;
          next.soundPad = tap;
          next.soundKind = 'wrong';
          next.statusText = curPlayer.eliminated ? 'OUT OF LIVES!' : 'MISS! -1 LIFE';
        }
      }
      return next;
    }

    // Round clear or wrong feedback -> advance to next alive player
    if (next.phase === 'round_clear' || next.phase === 'wrong') {
      next.phaseTimer -= dt;
      if (next.phaseTimer <= 0) {
        const alive = players.filter((p) => !p.eliminated);
        if (alive.length <= 1) {
          next.finished = true;
          next.activePad = null;
          return next;
        }
        const adv = findNextAliveIdx(players, next.currentTurnIdx);
        const nextRound = adv.wrapped ? next.roundNumber + 1 : next.roundNumber;
        return startTurnState(next, players, adv.idx, nextRound, rng, next.turnSeq + 1);
      }
      return next;
    }

    return next;
  },

  computeBotInput(state: SequenceMasterState, playerId: PlayerId): GameInput {
    if (state.finished || state.phase !== 'input') return EMPTY_INPUT();
    const curPlayer = state.players[state.currentTurnIdx];
    if (!curPlayer || curPlayer.id !== playerId || curPlayer.eliminated) return EMPTY_INPUT();
    if (state.botDelay > 0) return EMPTY_INPUT();

    const step = state.sequence[state.inputIndex];
    if (!step) return EMPTY_INPUT();

    // Realistic memory curve so bots are fun & beatable at higher lengths
    const acc = clamp(0.94 - Math.max(0, state.sequence.length - 3) * 0.045, 0.7, 0.94);
    const rng = mulberry32((state.rngState ^ (state.turnSeq * 997 + state.inputIndex * 31 + playerId * 13)) >>> 0);
    const roll = rng();
    const chosen = roll < acc ? step.pad : (step.pad + 1 + Math.floor(rng() * 3)) % 4;
    return {
      ...EMPTY_INPUT(),
      gridTap: chosen,
    };
  },

  getHud(state: SequenceMasterState) {
    const cur = state.players[state.currentTurnIdx];
    const modeLabel =
      state.sequence.some((s) => s.mode === 'direction') && state.sequence.some((s) => s.mode === 'color')
        ? 'MIX'
        : state.sequence[0]?.mode === 'direction'
        ? 'DIR'
        : 'CLR';
    return {
      timerText: `R${state.roundNumber} · ${state.sequence.length} ${modeLabel}`,
      bannerText:
        state.phase === 'countdown' && state.phaseTimer > 0
          ? `${Math.ceil(state.phaseTimer)}`
          : undefined,
      entries: state.players.map((p) => ({
        playerId: p.id,
        value: p.eliminated ? 'OUT' : `${p.score}pt ${'♥'.repeat(p.lives)}`,
        alive: !p.eliminated,
        highlight: !state.finished && cur?.id === p.id,
      })),
    };
  },

  getResult(state: SequenceMasterState): RoundResult | null {
    if (!state.finished) return null;
    const sorted = [...state.players].sort((a, b) => {
      if (a.eliminated !== b.eliminated) return a.eliminated ? 1 : -1;
      if (b.bestLength !== a.bestLength) return b.bestLength - a.bestLength;
      if (b.score !== a.score) return b.score - a.score;
      return b.lives - a.lives;
    });
    const top = sorted[0];
    const winners = sorted
      .filter(
        (p) =>
          p.eliminated === top.eliminated &&
          p.bestLength === top.bestLength &&
          p.score === top.score
      )
      .map((p) => p.id);

    const stats: Record<number, string> = {};
    for (const p of state.players) {
      stats[p.id] = `${p.score}pt · Max ${p.bestLength}`;
    }

    return {
      winnerIds: winners,
      rankings: sorted.map((p) => p.id),
      summary:
        winners.length > 1
          ? 'Sequence tie!'
          : top.bestLength >= state.targetWinLength
          ? `Mastered length ${top.bestLength}!`
          : 'Last memory standing!',
      statLabel: 'Best / Score',
      stats,
    };
  },
};
