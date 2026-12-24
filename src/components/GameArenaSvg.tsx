import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, {
  Circle,
  Ellipse,
  G,
  Line,
  Polyline,
  Rect,
  Text as SvgText,
} from 'react-native-svg';
import { GameId, PlayerId } from '../types';
import { PLAYERS, THEME } from '../theme';
import { TankBattleState } from '../games/tankBattle';
import { SumoPushState } from '../games/sumoPush';
import { TronState } from '../games/tronCycles';
import { RacingState, TRACK_RX, TRACK_RY } from '../games/miniRacing';
import { AirHockeyState, getPaddleCoords } from '../games/airHockey';
import { BombTagState } from '../games/bombTag';
import { FallingFloorState } from '../games/fallingFloor';
import { SEQUENCE_PADS, SequenceMasterState } from '../games/sequenceMaster';
import { MazeEscapeState } from '../games/mazeEscape';
import { TerritoryRushState } from '../games/territoryRush';
import {
  TUG_GOOD_MAX,
  TUG_GOOD_MIN,
  TugMastersState,
  getPerfectZoneBounds,
} from '../games/tugMasters';
import { LaserLabState } from '../games/laserLab';
import { InvisiblePathState, getAdjacentTiles } from '../games/invisiblePath';
import { ReactionState } from '../games/reactionTap';
import { ClassicBoardState } from '../games/classicBoard';
import { ARENA_HALF, ARENA_SIZE } from '../games/utils';
import { tapHaptic } from './SoundFeedback';

interface Props {
  gameId: GameId;
  state: any;
  size: number;
  onGridTap?: (cellIndex: number) => void;
  interactivePlayerIds?: PlayerId[];
  soundEnabled?: boolean;
  onToggleSound?: () => void;
  viewerPlayerId?: PlayerId;
}

export function GameArenaView({
  gameId,
  state,
  size,
  onGridTap,
  soundEnabled = true,
  onToggleSound,
  viewerPlayerId = 0,
}: Props) {
  if (!state) return null;

  if (gameId === 'reaction_tap') {
    return <ReactionArena state={state as ReactionState} size={size} />;
  }

  if (gameId === 'classic_board') {
    return (
      <ClassicBoardArena
        state={state as ClassicBoardState}
        size={size}
        onGridTap={onGridTap}
      />
    );
  }

  if (gameId === 'sequence_master') {
    return (
      <SequenceMasterArena
        state={state as SequenceMasterState}
        size={size}
        onGridTap={onGridTap}
        soundEnabled={soundEnabled}
        onToggleSound={onToggleSound}
      />
    );
  }

  if (gameId === 'maze_escape') {
    return <MazeEscapeView state={state as MazeEscapeState} size={size} />;
  }

  if (gameId === 'territory_rush') {
    return <TerritoryRushView state={state as TerritoryRushState} size={size} />;
  }

  if (gameId === 'tug_masters') {
    return <TugMastersView state={state as TugMastersState} size={size} />;
  }

  if (gameId === 'laser_lab') {
    return (
      <LaserLabArena
        state={state as LaserLabState}
        size={size}
        onGridTap={onGridTap}
      />
    );
  }

  if (gameId === 'invisible_path') {
    return (
      <InvisiblePathArena
        state={state as InvisiblePathState}
        size={size}
        viewerPlayerId={viewerPlayerId}
        onGridTap={onGridTap}
      />
    );
  }

  return (
    <View
      style={[
        styles.arenaFrame,
        { width: size, height: size, borderRadius: 22 },
      ]}
    >
      <Svg width={size} height={size} viewBox={`0 0 ${ARENA_SIZE} ${ARENA_SIZE}`}>
        {gameId === 'tank_battle' && <TankSvg state={state as TankBattleState} />}
        {gameId === 'sumo_push' && <SumoSvg state={state as SumoPushState} />}
        {gameId === 'tron_cycles' && <TronSvg state={state as TronState} />}
        {gameId === 'mini_racing' && <RacingSvg state={state as RacingState} />}
        {gameId === 'air_hockey' && <HockeySvg state={state as AirHockeyState} />}
        {gameId === 'bomb_tag' && <BombSvg state={state as BombTagState} />}
        {gameId === 'falling_floor' && <FallingFloorSvg state={state as FallingFloorState} />}
      </Svg>
    </View>
  );
}

function TankSvg({ state }: { state: TankBattleState }) {
  return (
    <G>
      <Rect x="0" y="0" width={ARENA_SIZE} height={ARENA_SIZE} fill="#EEF6EA" />
      {/* Subtle floor grid */}
      {[80, 160, 240, 320].map((v) => (
        <G key={v}>
          <Line x1={v} y1={0} x2={v} y2={ARENA_SIZE} stroke="#DCEAD5" strokeWidth="1.5" />
          <Line x1={0} y1={v} x2={ARENA_SIZE} y2={v} stroke="#DCEAD5" strokeWidth="1.5" />
        </G>
      ))}
      <Rect
        x="8"
        y="8"
        width={ARENA_SIZE - 16}
        height={ARENA_SIZE - 16}
        rx="12"
        fill="none"
        stroke="#1E2A3A"
        strokeWidth="6"
      />
      {/* Obstacles */}
      {state.obstacles.map((o, i) => (
        <G key={i}>
          <Rect x={o.x + 2} y={o.y + 4} width={o.w} height={o.h} rx="8" fill="#CBD5E1" />
          <Rect
            x={o.x}
            y={o.y}
            width={o.w}
            height={o.h}
            rx="8"
            fill="#F4A261"
            stroke="#1E2A3A"
            strokeWidth="3"
          />
        </G>
      ))}
      {/* Bullets */}
      {state.bullets.map((b) => (
        <Circle
          key={b.id}
          cx={b.x}
          cy={b.y}
          r={5}
          fill={PLAYERS[b.ownerId].main}
          stroke="#1E2A3A"
          strokeWidth="2"
        />
      ))}
      {/* Tanks */}
      {state.tanks.map((t) => {
        if (!t.alive) return null;
        const p = PLAYERS[t.id];
        const hullDeg = (t.angle * 180) / Math.PI;
        const turretDeg = ((t.turretAngle ?? t.angle) * 180) / Math.PI;
        const isProtected = t.invuln > 0;
        const blink = isProtected && Math.floor(t.invuln * 10) % 2 === 0;
        const hpRatio = Math.max(0, Math.min(1, t.hp / (t.maxHp || 100)));
        const hpColor = hpRatio > 0.5 ? '#22C55E' : hpRatio > 0.25 ? '#FFBE0B' : '#FF5A5F';
        const barW = 34;
        const barH = 5.5;
        return (
          <G key={t.id}>
            {/* Spawn protection shield bubble */}
            {isProtected && (
              <Circle
                cx={t.x}
                cy={t.y}
                r={t.radius + 7}
                fill="rgba(56,189,248,0.22)"
                stroke="#38BDF8"
                strokeWidth="2.5"
                strokeDasharray="6 4"
              />
            )}
            {/* Tank Hull rotated to movement angle */}
            <G
              transform={`translate(${t.x} ${t.y}) rotate(${hullDeg})`}
              opacity={blink ? 0.45 : 1}
            >
              <Rect
                x="-14"
                y="-13"
                width="28"
                height="26"
                rx="6"
                fill={t.damageFlash > 0 ? '#FFFFFF' : p.main}
                stroke="#1E2A3A"
                strokeWidth="2.5"
              />
              <Rect x="-11" y="-15" width="22" height="4" rx="2" fill="#1E2A3A" />
              <Rect x="-11" y="11" width="22" height="4" rx="2" fill="#1E2A3A" />
            </G>
            {/* Independent 360° Turret & Cannon Barrel rotated to firing joystick angle */}
            <G
              transform={`translate(${t.x} ${t.y}) rotate(${turretDeg})`}
              opacity={blink ? 0.45 : 1}
            >
              <Rect x="2" y="-3.5" width="19" height="7" rx="2.5" fill={p.dark} stroke="#1E2A3A" strokeWidth="2" />
              <Circle cx="0" cy="0" r="7.5" fill={p.light} stroke="#1E2A3A" strokeWidth="2" />
            </G>
            {/* Smooth Health Bar above tank (10 hits = 1 full bar) */}
            <G transform={`translate(${t.x - barW / 2} ${t.y - t.radius - 14})`}>
              <Rect
                x="0"
                y="0"
                width={barW}
                height={barH}
                rx="3"
                fill="#1E2A3A"
                stroke="#FFFFFF"
                strokeWidth="1.2"
              />
              <Rect
                x="1"
                y="1"
                width={Math.max(0, (barW - 2) * hpRatio)}
                height={barH - 2}
                rx="2"
                fill={hpColor}
              />
            </G>
          </G>
        );
      })}
      {/* Sparks */}
      {state.sparks.map((s, i) => (
        <Circle
          key={i}
          cx={s.x}
          cy={s.y}
          r={3.5 * (s.life / s.maxLife) + 1}
          fill={s.color}
          opacity={s.life / s.maxLife}
        />
      ))}
    </G>
  );
}

function SumoSvg({ state }: { state: SumoPushState }) {
  return (
    <G>
      <Rect x="0" y="0" width={ARENA_SIZE} height={ARENA_SIZE} fill="#4CC9F0" />
      <Circle cx={ARENA_HALF} cy={ARENA_HALF} r="185" fill="none" stroke="#80E1FF" strokeWidth="3" strokeDasharray="10 12" />
      {/* Ripples */}
      {state.ripples.map((r, i) => (
        <Circle
          key={i}
          cx={r.x}
          cy={r.y}
          r={r.r}
          fill="none"
          stroke="#FFFFFF"
          strokeWidth="3"
          opacity={Math.min(1, r.life * 2)}
        />
      ))}
      {/* Island */}
      <Circle
        cx={ARENA_HALF}
        cy={ARENA_HALF + 6}
        r={state.arenaRadius}
        fill="#008BB3"
      />
      <Circle
        cx={ARENA_HALF}
        cy={ARENA_HALF}
        r={state.arenaRadius}
        fill="#FFEFC2"
        stroke="#D97706"
        strokeWidth="8"
      />
      <Circle
        cx={ARENA_HALF}
        cy={ARENA_HALF}
        r={state.arenaRadius * 0.55}
        fill="none"
        stroke="#F5D08A"
        strokeWidth="3"
        strokeDasharray="8 8"
      />
      {/* Sumo fighters */}
      {state.players.map((p) => {
        if (!p.alive) return null;
        const pal = PLAYERS[p.id];
        const deg = (p.angle * 180) / Math.PI;
        return (
          <G key={p.id} transform={`translate(${p.x} ${p.y}) rotate(${deg})`}>
            {p.dashTimer > 0 && (
              <Circle cx="0" cy="0" r={p.radius + 7} fill="#FFBE0B" opacity={0.45} />
            )}
            <Circle cx="0" cy="0" r={p.radius} fill={pal.main} stroke="#1E2A3A" strokeWidth="3" />
            <Circle cx="8" cy="-6" r="3" fill="#FFFFFF" stroke="#1E2A3A" strokeWidth="1.2" />
            <Circle cx="8" cy="6" r="3" fill="#FFFFFF" stroke="#1E2A3A" strokeWidth="1.2" />
            <Circle cx="9" cy="-6" r="1.3" fill="#1E2A3A" />
            <Circle cx="9" cy="6" r="1.3" fill="#1E2A3A" />
            <Rect x="-14" y="-8" width="12" height="16" rx="4" fill={pal.light} opacity={0.35} />
          </G>
        );
      })}
    </G>
  );
}

function TronSvg({ state }: { state: TronState }) {
  return (
    <G>
      <Rect x="0" y="0" width={ARENA_SIZE} height={ARENA_SIZE} fill="#F0F9FF" />
      {[50, 100, 150, 200, 250, 300, 350].map((v) => (
        <G key={v}>
          <Line x1={v} y1={12} x2={v} y2={ARENA_SIZE - 12} stroke="#DBEAFE" strokeWidth="1.5" />
          <Line x1={12} y1={v} x2={ARENA_SIZE - 12} y2={v} stroke="#DBEAFE" strokeWidth="1.5" />
        </G>
      ))}
      <Rect
        x="10"
        y="10"
        width={ARENA_SIZE - 20}
        height={ARENA_SIZE - 20}
        rx="12"
        fill="none"
        stroke="#1E2A3A"
        strokeWidth="6"
      />
      {state.cycles.map((c) => {
        const pal = PLAYERS[c.id];
        const pts = c.trail.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
        const deg = (c.angle * 180) / Math.PI;
        return (
          <G key={c.id} opacity={c.alive ? 1 : 0.4}>
            {c.trail.length > 1 && (
              <Polyline
                points={pts}
                fill="none"
                stroke={pal.main}
                strokeWidth="7"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            )}
            {c.alive && (
              <G transform={`translate(${c.x} ${c.y}) rotate(${deg})`}>
                <Rect x="-9" y="-6" width="18" height="12" rx="4" fill={pal.main} stroke="#1E2A3A" strokeWidth="2.5" />
                <Circle cx="5" cy="0" r="2.5" fill="#FFFFFF" />
              </G>
            )}
          </G>
        );
      })}
    </G>
  );
}

function RacingSvg({ state }: { state: RacingState }) {
  return (
    <G>
      <Rect x="0" y="0" width={ARENA_SIZE} height={ARENA_SIZE} fill="#8BE08B" />
      {/* Outer asphalt */}
      <Ellipse
        cx={ARENA_HALF}
        cy={ARENA_HALF}
        rx={TRACK_RX + 46}
        ry={TRACK_RY + 46}
        fill="#FFFFFF"
        stroke="#1E2A3A"
        strokeWidth="3"
      />
      <Ellipse
        cx={ARENA_HALF}
        cy={ARENA_HALF}
        rx={TRACK_RX + 40}
        ry={TRACK_RY + 40}
        fill="#5C6B7C"
      />
      {/* Dashed center lane */}
      <Ellipse
        cx={ARENA_HALF}
        cy={ARENA_HALF}
        rx={TRACK_RX}
        ry={TRACK_RY}
        fill="none"
        stroke="#E2E8F0"
        strokeWidth="3"
        strokeDasharray="12 12"
      />
      {/* Inner grass */}
      <Ellipse
        cx={ARENA_HALF}
        cy={ARENA_HALF}
        rx={TRACK_RX - 40}
        ry={TRACK_RY - 40}
        fill="#FFFFFF"
      />
      <Ellipse
        cx={ARENA_HALF}
        cy={ARENA_HALF}
        rx={TRACK_RX - 45}
        ry={TRACK_RY - 45}
        fill="#72D172"
        stroke="#1E2A3A"
        strokeWidth="3"
      />
      {/* Finish line (bottom) */}
      {[0, 1, 2, 3, 4, 5, 6, 7].map((i) => (
        <G key={i}>
          <Rect
            x={ARENA_HALF - 4}
            y={ARENA_HALF + TRACK_RY - 38 + i * 9.5}
            width={8}
            height={9.5}
            fill={i % 2 === 0 ? '#FFFFFF' : '#1E2A3A'}
          />
          <Rect
            x={ARENA_HALF + 4}
            y={ARENA_HALF + TRACK_RY - 38 + i * 9.5}
            width={8}
            height={9.5}
            fill={i % 2 === 0 ? '#1E2A3A' : '#FFFFFF'}
          />
        </G>
      ))}
      {/* Boost pads */}
      {state.boostPads.map((pad, i) => (
        <G key={i}>
          <Circle cx={pad.x} cy={pad.y} r={pad.r} fill="#FFBE0B" stroke="#1E2A3A" strokeWidth="2" />
          <SvgText x={pad.x} y={pad.y + 5} fontSize="14" fontWeight="900" fill="#1E2A3A" textAnchor="middle">
            ⚡
          </SvgText>
        </G>
      ))}
      {/* Cars */}
      {state.cars.map((car) => {
        const pal = PLAYERS[car.id];
        const deg = (car.angle * 180) / Math.PI;
        return (
          <G key={car.id} transform={`translate(${car.x} ${car.y}) rotate(${deg})`}>
            {(car.boosting || (car.boostCharge ?? 0) > 0.08) && (
              <Circle
                cx={-13 - (car.boostCharge ?? 0) * 5}
                cy="0"
                r={5 + (car.boostCharge ?? 0) * 6}
                fill={(car.boostCharge ?? 0) > 0.6 ? '#FF5A5F' : '#FFBE0B'}
                opacity={0.85}
              />
            )}
            <Rect x="-12" y="-7.5" width="24" height="15" rx="5" fill={pal.main} stroke="#1E2A3A" strokeWidth="2.3" />
            <Rect x="1" y="-5" width="7" height="10" rx="2" fill="#E0F2FE" stroke="#1E2A3A" strokeWidth="1.2" />
            <Rect x="-9" y="-5" width="5" height="10" rx="1.5" fill={pal.dark} />
          </G>
        );
      })}
    </G>
  );
}

function HockeySvg({ state }: { state: AirHockeyState }) {
  const goalMin = 70;
  const goalMax = 330;
  return (
    <G>
      <Rect x="0" y="0" width={ARENA_SIZE} height={ARENA_SIZE} fill="#EFF6FF" />
      <Circle cx={ARENA_HALF} cy={ARENA_HALF} r="58" fill="none" stroke="#BFDBFE" strokeWidth="4" />
      <Line x1="16" y1={ARENA_HALF} x2={ARENA_SIZE - 16} y2={ARENA_HALF} stroke="#BFDBFE" strokeWidth="3" strokeDasharray="8 8" />
      <Line x1={ARENA_HALF} y1="16" x2={ARENA_HALF} y2={ARENA_SIZE - 16} stroke="#BFDBFE" strokeWidth="3" strokeDasharray="8 8" />

      {/* Outer frame */}
      <Rect x="10" y="10" width={ARENA_SIZE - 20} height={ARENA_SIZE - 20} rx="14" fill="none" stroke="#1E2A3A" strokeWidth="8" />

      {/* Colored Goal Zones for active alive players */}
      {state.paddles.map((p) => {
        if (!p.alive) return null;
        const pal = PLAYERS[p.id];
        const flash = state.flashSide === p.side && state.flashTimer > 0;
        const color = flash ? '#FF5D73' : pal.main;
        if (p.side === 'bottom') {
          return <Line key={p.id} x1={goalMin} y1={ARENA_SIZE - 10} x2={goalMax} y2={ARENA_SIZE - 10} stroke={color} strokeWidth="9" strokeLinecap="round" />;
        }
        if (p.side === 'top') {
          return <Line key={p.id} x1={goalMin} y1={10} x2={goalMax} y2={10} stroke={color} strokeWidth="9" strokeLinecap="round" />;
        }
        if (p.side === 'left') {
          return <Line key={p.id} x1={10} y1={goalMin} x2={10} y2={goalMax} stroke={color} strokeWidth="9" strokeLinecap="round" />;
        }
        return <Line key={p.id} x1={ARENA_SIZE - 10} y1={goalMin} x2={ARENA_SIZE - 10} y2={goalMax} stroke={color} strokeWidth="9" strokeLinecap="round" />;
      })}

      {/* Paddles */}
      {state.paddles.map((p) => {
        if (!p.alive) return null;
        const pal = PLAYERS[p.id];
        const r = getPaddleCoords(p);
        return (
          <Rect
            key={p.id}
            x={r.x}
            y={r.y}
            width={r.w}
            height={r.h}
            rx="7"
            fill={pal.main}
            stroke="#1E2A3A"
            strokeWidth="2.8"
          />
        );
      })}

      {/* Puck */}
      <Circle
        cx={state.puck.x}
        cy={state.puck.y}
        r={state.puck.radius}
        fill="#1E2A3A"
        stroke="#FFFFFF"
        strokeWidth="3"
      />
      <Circle cx={state.puck.x - 3} cy={state.puck.y - 3} r={3} fill="#64748B" />
    </G>
  );
}

function BombSvg({ state }: { state: BombTagState }) {
  return (
    <G>
      <Rect x="0" y="0" width={ARENA_SIZE} height={ARENA_SIZE} fill="#FEF7DC" />
      <Rect
        x="10"
        y="10"
        width={ARENA_SIZE - 20}
        height={ARENA_SIZE - 20}
        rx="16"
        fill="none"
        stroke="#1E2A3A"
        strokeWidth="6"
      />
      {/* Blast effect */}
      {state.blastEffect && (
        <Circle
          cx={state.blastEffect.x}
          cy={state.blastEffect.y}
          r={24 + (0.65 - state.blastEffect.life) * 140}
          fill="#FF5A5F"
          opacity={Math.max(0, state.blastEffect.life)}
        />
      )}
      {/* Coins */}
      {state.coins.map((c) => (
        <G key={c.id}>
          <Circle
            cx={c.x}
            cy={c.y}
            r={c.value > 1 ? 12 : 9}
            fill={c.value > 1 ? '#FF9F1C' : '#FFD166'}
            stroke="#1E2A3A"
            strokeWidth="2.2"
          />
          <SvgText
            x={c.x}
            y={c.y + 4}
            fontSize={c.value > 1 ? '11' : '9'}
            fontWeight="900"
            fill="#1E2A3A"
            textAnchor="middle"
          >
            {c.value > 1 ? '3' : '$'}
          </SvgText>
        </G>
      ))}
      {/* Players */}
      {state.players.map((p) => {
        const pal = PLAYERS[p.id];
        const isBomb = state.bombHolder === p.id;
        const deg = (p.angle * 180) / Math.PI;
        const urgent = isBomb && state.bombTimer < 3 && Math.floor(state.bombTimer * 10) % 2 === 0;
        return (
          <G key={p.id} transform={`translate(${p.x} ${p.y})`}>
            {isBomb && (
              <Circle
                cx="0"
                cy="0"
                r={p.radius + (urgent ? 10 : 6)}
                fill={urgent ? '#FF5A5F' : '#1E2A3A'}
                opacity={urgent ? 0.5 : 0.18}
              />
            )}
            <G transform={`rotate(${deg})`}>
              <Circle cx="0" cy="0" r={p.radius} fill={pal.main} stroke="#1E2A3A" strokeWidth="2.8" />
              <Circle cx="6" cy="-5" r="2.6" fill="#FFFFFF" />
              <Circle cx="6" cy="5" r="2.6" fill="#FFFFFF" />
              <Circle cx="7" cy="-5" r="1.2" fill="#1E2A3A" />
              <Circle cx="7" cy="5" r="1.2" fill="#1E2A3A" />
            </G>
            {isBomb && (
              <G transform="translate(11 -16)">
                <Circle cx="0" cy="0" r="8.5" fill={urgent ? '#FF5A5F' : '#1E2A3A'} stroke="#FFFFFF" strokeWidth="1.5" />
                <SvgText x="0" y="3.5" fontSize="9" fontWeight="900" fill="#FFBE0B" textAnchor="middle">
                  {Math.max(0, Math.ceil(state.bombTimer))}
                </SvgText>
              </G>
            )}
          </G>
        );
      })}
    </G>
  );
}

function FallingFloorSvg({ state }: { state: FallingFloorState }) {
  const pad = 4;
  return (
    <G>
      {/* Deep pit water/void background */}
      <Rect x="0" y="0" width={ARENA_SIZE} height={ARENA_SIZE} fill="#0F172A" />
      <Rect
        x={state.boardOrigin - 6}
        y={state.boardOrigin - 6}
        width={state.gridSize * state.tileSize + 12}
        height={state.gridSize * state.tileSize + 12}
        rx="16"
        fill="#1E293B"
        stroke="#334155"
        strokeWidth="3"
      />

      {/* Platforms */}
      {state.tiles.map((tile) => {
        if (tile.status === 'gone') return null;
        const x = state.boardOrigin + tile.col * state.tileSize + pad;
        const y = state.boardOrigin + tile.row * state.tileSize + pad;
        const s = state.tileSize - pad * 2;
        const cx = x + s / 2;
        const cy = y + s / 2;

        if (tile.status === 'falling') {
          const progress = Math.max(0, Math.min(1, tile.timer / Math.max(0.01, tile.duration)));
          const scale = Math.max(0.12, progress);
          return (
            <G
              key={tile.id}
              transform={`translate(${cx} ${cy}) scale(${scale})`}
              opacity={progress}
            >
              <Rect
                x={-s / 2}
                y={-s / 2}
                width={s}
                height={s}
                rx="10"
                fill="#FF5A5F"
                stroke="#1E2A3A"
                strokeWidth="2.5"
              />
            </G>
          );
        }

        const isWarn = tile.status === 'warning';
        const warnRatio = isWarn
          ? Math.max(0, Math.min(1, tile.timer / Math.max(0.01, tile.duration)))
          : 1;
        const shakeX = isWarn ? Math.sin(state.elapsed * 42 + tile.id) * 2.2 : 0;
        const pulse = isWarn && Math.floor(state.elapsed * 12 + tile.id) % 2 === 0;
        const fill = isWarn
          ? pulse
            ? '#FF9F1C'
            : '#FFBE0B'
          : (tile.row + tile.col) % 2 === 0
          ? '#2DD4BF'
          : '#5EEAD4';

        return (
          <G key={tile.id} transform={`translate(${shakeX} 0)`}>
            {/* Platform bottom lip depth shadow */}
            <Rect x={x} y={y + 5} width={s} height={s} rx="10" fill={isWarn ? '#B45309' : '#0F766E'} />
            <Rect
              x={x}
              y={y}
              width={s}
              height={s}
              rx="10"
              fill={fill}
              stroke={isWarn ? '#DC2626' : '#1E2A3A'}
              strokeWidth={isWarn ? '3' : '2.2'}
            />
            {isWarn && (
              <>
                <Rect
                  x={x + 6}
                  y={y + s - 12}
                  width={Math.max(0, (s - 12) * warnRatio)}
                  height={5}
                  rx="2.5"
                  fill="#DC2626"
                />
                <SvgText
                  x={cx}
                  y={cy + 4}
                  fontSize="18"
                  fontWeight="900"
                  fill="#7C2D12"
                  textAnchor="middle"
                >
                  !
                </SvgText>
              </>
            )}
          </G>
        );
      })}

      {/* Players */}
      {state.players.map((p) => {
        if (!p.alive) return null;
        const pal = PLAYERS[p.id];
        return (
          <G key={p.id}>
            <Circle cx={p.x} cy={p.y + 4} r={p.radius} fill="rgba(15,23,42,0.45)" />
            <Circle
              cx={p.x}
              cy={p.y}
              r={p.radius}
              fill={pal.main}
              stroke="#FFFFFF"
              strokeWidth="3"
            />
            <SvgText
              x={p.x}
              y={p.y + 4}
              fontSize="10"
              fontWeight="900"
              fill={pal.text}
              textAnchor="middle"
            >
              {pal.short}
            </SvgText>
          </G>
        );
      })}
    </G>
  );
}

function ReactionArena({ state, size }: { state: ReactionState; size: number }) {
  const isGo = state.phase === 'go';
  const winner = state.roundWinner !== null ? PLAYERS[state.roundWinner] : null;
  return (
    <View
      style={[
        styles.arenaFrame,
        styles.reactionBox,
        {
          width: size,
          height: size,
          borderRadius: 28,
          backgroundColor: winner && state.phase === 'result' ? winner.main : state.promptColor,
        },
      ]}
    >
      <Text style={styles.reactionSub}>ROUND {state.round} · FIRST TO {state.targetScore}</Text>
      <Text
        style={[
          styles.reactionBig,
          { color: isGo || (winner && state.phase === 'result') ? '#FFFFFF' : THEME.ink },
        ]}
      >
        {state.promptLabel}
      </Text>
      <Text
        style={[
          styles.reactionHint,
          { color: isGo || (winner && state.phase === 'result') ? 'rgba(255,255,255,0.9)' : THEME.inkSoft },
        ]}
      >
        {isGo
          ? 'SLAM YOUR TAP BUTTON!'
          : state.phase === 'fake'
          ? 'HOLD ON... DECOY!'
          : state.phase === 'result' && winner
          ? `${winner.short} ${winner.name} wins round!`
          : 'Get ready...'}
      </Text>
    </View>
  );
}

function ClassicBoardArena({
  state,
  size,
  onGridTap,
}: {
  state: ClassicBoardState;
  size: number;
  onGridTap?: (idx: number) => void;
}) {
  const turnPlayer = PLAYERS[state.activePlayers[state.currentTurnIdx]];
  const padding = 14;
  const gap = 8;

  if (state.variant === 'tictactoe') {
    const borderW = 3.5;
    const outerSize = Math.min(size, 340);
    // Exact inner area inside the border so all 3x3 cells align perfectly and never clip row 3!
    const boardSize = outerSize - borderW * 2;
    const cell = boardSize / 3;
    const xPlayer = state.activePlayers[0];
    const turnSymbol = state.activePlayers[state.currentTurnIdx] === xPlayer ? 'X' : 'O';

    const winLineCoords =
      state.winningLine.length === 3
        ? {
            x1: ((state.winningLine[0] % 3) + 0.5) * cell,
            y1: (Math.floor(state.winningLine[0] / 3) + 0.5) * cell,
            x2: ((state.winningLine[2] % 3) + 0.5) * cell,
            y2: (Math.floor(state.winningLine[2] / 3) + 0.5) * cell,
          }
        : null;

    return (
      <View style={styles.boardOuter}>
        {/* Turn badge cleanly ABOVE the board — never overlaps cells! */}
        <View
          style={[
            styles.turnPillTop,
            { backgroundColor: state.finished ? THEME.ink : turnPlayer.main },
          ]}
        >
          <Text style={styles.turnPillText}>
            {state.isDraw
              ? 'DRAW GAME!'
              : state.winnerId !== null
              ? `${PLAYERS[state.winnerId].short} ${state.winnerId === xPlayer ? 'X' : 'O'} WINS!`
              : `${turnPlayer.short} (${turnSymbol}) TURN`}
          </Text>
        </View>

        <View
          style={[
            styles.arenaFrame,
            {
              width: outerSize,
              height: outerSize,
              borderRadius: 24,
              borderWidth: borderW,
              backgroundColor: '#FFFFFF',
            },
          ]}
        >
          {/* SVG drawn strictly non-interactive behind the 3x3 flex touch grid */}
          <View pointerEvents="none" style={StyleSheet.absoluteFill}>
            <Svg width={boardSize} height={boardSize} viewBox={`0 0 ${boardSize} ${boardSize}`}>
              {/* Winning cell highlight tint */}
              {state.winningLine.map((idx) => (
                <Rect
                  key={`w-${idx}`}
                  x={(idx % 3) * cell + 6}
                  y={Math.floor(idx / 3) * cell + 6}
                  width={cell - 12}
                  height={cell - 12}
                  rx="14"
                  fill="#FFF3C4"
                />
              ))}

              {/* Classic # Tic-Tac-Toe Grid Lines */}
              <Line x1={cell} y1={14} x2={cell} y2={boardSize - 14} stroke="#1E2A3A" strokeWidth="7" strokeLinecap="round" />
              <Line x1={cell * 2} y1={14} x2={cell * 2} y2={boardSize - 14} stroke="#1E2A3A" strokeWidth="7" strokeLinecap="round" />
              <Line x1={14} y1={cell} x2={boardSize - 14} y2={cell} stroke="#1E2A3A" strokeWidth="7" strokeLinecap="round" />
              <Line x1={14} y1={cell * 2} x2={boardSize - 14} y2={cell * 2} stroke="#1E2A3A" strokeWidth="7" strokeLinecap="round" />

              {/* Crisp vector X and O marks */}
              {state.board.map((owner, idx) => {
                if (owner === null) return null;
                const cx = ((idx % 3) + 0.5) * cell;
                const cy = (Math.floor(idx / 3) + 0.5) * cell;
                const r = cell * 0.27;
                if (owner === xPlayer) {
                  return (
                    <G key={idx}>
                      <Line x1={cx - r} y1={cy - r} x2={cx + r} y2={cy + r} stroke="#FF5A5F" strokeWidth="11" strokeLinecap="round" />
                      <Line x1={cx + r} y1={cy - r} x2={cx - r} y2={cy + r} stroke="#FF5A5F" strokeWidth="11" strokeLinecap="round" />
                    </G>
                  );
                }
                return (
                  <Circle
                    key={idx}
                    cx={cx}
                    cy={cy}
                    r={r}
                    fill="none"
                    stroke="#2E86FF"
                    strokeWidth="11"
                  />
                );
              })}

              {/* Bold strike-through winning line */}
              {winLineCoords && (
                <Line
                  x1={winLineCoords.x1}
                  y1={winLineCoords.y1}
                  x2={winLineCoords.x2}
                  y2={winLineCoords.y2}
                  stroke="#FFBE0B"
                  strokeWidth="11"
                  strokeLinecap="round"
                />
              )}
            </Svg>
          </View>

          {/* Explicit 3-row x 3-col flex grid guarantees ALL 9 cells (incl. last row) are clickable on Android & Web */}
          <View style={styles.tttTouchGrid}>
            {[0, 1, 2].map((row) => (
              <View key={row} style={styles.tttTouchRow}>
                {[0, 1, 2].map((col) => {
                  const idx = row * 3 + col;
                  const owner = state.board[idx];
                  return (
                    <Pressable
                      key={idx}
                      accessibilityRole="button"
                      accessibilityLabel={`Cell ${row + 1}, ${col + 1}`}
                      disabled={owner !== null || state.finished}
                      onPress={() => {
                        tapHaptic('light');
                        onGridTap?.(idx);
                      }}
                      style={({ pressed }) => [
                        styles.tttTouchCell,
                        pressed && owner === null && !state.finished
                          ? { backgroundColor: 'rgba(46,134,255,0.1)' }
                          : null,
                      ]}
                    />
                  );
                })}
              </View>
            ))}
          </View>
        </View>
      </View>
    );
  }

  // Memory Match 4x4 (explicit 4-row x 4-col flex grid + stable unique card.id keys)
  const boardSize = Math.min(size, 356);
  const canFlip =
    !state.finished &&
    state.turnCardCount < 2 &&
    state.resolveTimer <= 0 &&
    state.turnPhase !== 'resolving_match' &&
    state.turnPhase !== 'resolving_mismatch';
  const symbolFont = Math.max(20, Math.round(boardSize / 11.5));
  const pillText = state.finished
    ? 'ALL PAIRS FOUND!'
    : state.statusText
    ? state.statusText
    : `${turnPlayer.short} ${turnPlayer.name} (${state.turnCardCount}/2)`;

  return (
    <View style={styles.boardOuter}>
      <View
        style={[
          styles.turnPillTop,
          { backgroundColor: state.finished ? THEME.ink : turnPlayer.main },
        ]}
      >
        <Text style={styles.turnPillText}>{pillText}</Text>
      </View>
      <View
        style={[
          styles.arenaFrame,
          {
            width: boardSize,
            height: boardSize,
            borderRadius: 24,
            padding: 10,
            backgroundColor: '#FFF5F8',
          },
        ]}
      >
        <View style={{ flex: 1, gap: 7 }}>
          {[0, 1, 2, 3].map((row) => (
            <View key={row} style={{ flex: 1, flexDirection: 'row', gap: 7 }}>
              {[0, 1, 2, 3].map((col) => {
                const pos = row * 4 + col;
                const card = state.cards.find((c) => c.index === pos);
                if (!card) return <View key={`empty-${pos}`} style={{ flex: 1 }} />;
                const shown = card.revealed || card.matchedBy !== null;
                const matchPal = card.matchedBy !== null ? PLAYERS[card.matchedBy] : null;
                const disabled = !canFlip || shown;
                return (
                  <Pressable
                    key={card.id}
                    disabled={disabled}
                    accessibilityRole="button"
                    accessibilityLabel={shown ? card.symbol : `Card ${pos + 1}`}
                    onPress={() => {
                      tapHaptic('light');
                      onGridTap?.(card.index);
                    }}
                    style={[
                      styles.memCard,
                      {
                        flex: 1,
                        backgroundColor: matchPal
                          ? matchPal.light
                          : shown
                          ? '#FFFFFF'
                          : '#EC4899',
                        borderColor: matchPal ? matchPal.main : shown ? '#1E2A3A' : '#BE185D',
                      },
                    ]}
                  >
                    <Text
                      style={{
                        fontSize: shown ? symbolFont : Math.round(symbolFont * 0.78),
                        fontWeight: '900',
                        color: shown ? card.color : '#FFFFFF',
                      }}
                    >
                      {shown ? card.symbol : '?'}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          ))}
        </View>
      </View>
    </View>
  );
}

function SequenceMasterArena({
  state,
  size,
  onGridTap,
  soundEnabled,
  onToggleSound,
}: {
  state: SequenceMasterState;
  size: number;
  onGridTap?: (cellIndex: number) => void;
  soundEnabled: boolean;
  onToggleSound?: () => void;
}) {
  const curPlayer = state.players[state.currentTurnIdx] ?? state.players[0];
  const turnPal = PLAYERS[curPlayer?.id ?? 0];
  const boardSize = Math.min(size, 348);
  const canTap = !state.finished && state.phase === 'input';

  const isDirectionCue = state.phase === 'showing' && state.activePad !== null && state.activeCueMode === 'direction';
  const isColorCue = state.phase === 'showing' && state.activePad !== null && state.activeCueMode === 'color';
  const activeArrowMeta =
    state.activePad !== null ? SEQUENCE_PADS[state.activePad] : null;

  return (
    <View style={styles.boardOuter}>
      {/* Header row: active turn badge + optional audio toggle */}
      <View style={styles.seqTopRow}>
        <View
          style={[
            styles.turnPillTop,
            { backgroundColor: state.finished ? THEME.ink : turnPal.main, flexShrink: 1 },
          ]}
        >
          <Text style={styles.turnPillText} numberOfLines={1}>
            {state.finished
              ? 'SEQUENCE COMPLETE!'
              : `${turnPal.short} ${turnPal.name} · ${state.statusText}`}
          </Text>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={soundEnabled ? 'Mute sound' : 'Unmute sound'}
          onPress={onToggleSound}
          style={styles.soundToggleBtn}
        >
          <Text style={styles.soundToggleTxt}>{soundEnabled ? '🔊' : '🔇'}</Text>
        </Pressable>
      </View>

      {/* Sequence Progress Dots */}
      <View style={styles.seqDotsRow}>
        {state.sequence.map((_, i) => {
          let dotColor = '#CBD5E1';
          if (state.phase === 'showing') {
            if (i < state.showIndex) dotColor = '#6366F1';
            else if (i === state.showIndex && !state.showGap) dotColor = '#FFBE0B';
          } else if (state.phase === 'input' || state.phase === 'round_clear') {
            if (i < state.inputIndex || state.phase === 'round_clear') dotColor = '#22C55E';
            else if (i === state.inputIndex) dotColor = turnPal.main;
          } else if (state.phase === 'wrong') {
            dotColor = i < state.inputIndex ? '#22C55E' : i === state.inputIndex ? '#FF5A5F' : '#CBD5E1';
          }
          return (
            <View
              key={i}
              style={[
                styles.seqDot,
                { backgroundColor: dotColor, borderColor: THEME.border },
              ]}
            />
          );
        })}
      </View>

      {/* 2x2 Color & Direction Pad Grid */}
      <View
        style={[
          styles.arenaFrame,
          {
            width: boardSize,
            height: boardSize,
            borderRadius: 26,
            padding: 12,
            backgroundColor: '#0F172A',
            position: 'relative',
          },
        ]}
      >
        <View style={{ flex: 1, gap: 10 }}>
          {[0, 1].map((row) => (
            <View key={row} style={{ flex: 1, flexDirection: 'row', gap: 10 }}>
              {[0, 1].map((col) => {
                const padIdx = row * 2 + col;
                const meta = SEQUENCE_PADS[padIdx];
                const litByColorCue = isColorCue && state.activePad === padIdx;
                const litByFeedback =
                  state.feedbackTimer > 0 && state.feedbackPad === padIdx;
                const highlightExpected =
                  state.phase === 'wrong' && state.expectedPad === padIdx;
                const isLit = litByColorCue || litByFeedback || highlightExpected;
                const bg =
                  litByFeedback && state.feedbackOk === false
                    ? '#7F1D1D'
                    : isLit
                    ? meta.light
                    : meta.color;
                const borderCol =
                  highlightExpected
                    ? '#FFFFFF'
                    : litByColorCue
                    ? '#FFFFFF'
                    : litByFeedback && state.feedbackOk === false
                    ? '#FF5A5F'
                    : meta.dark;

                return (
                  <Pressable
                    key={padIdx}
                    disabled={!canTap}
                    accessibilityRole="button"
                    accessibilityLabel={`${meta.label} pad`}
                    onPress={() => {
                      tapHaptic('light');
                      onGridTap?.(padIdx);
                    }}
                    style={({ pressed }) => [
                      styles.seqPad,
                      {
                        flex: 1,
                        backgroundColor: bg,
                        borderColor: borderCol,
                        borderWidth: isLit ? 5 : 3,
                        opacity: state.phase === 'showing' && !litByColorCue ? 0.42 : 1,
                        transform: [
                          { scale: isLit || (pressed && canTap) ? 0.96 : 1 },
                        ],
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.seqArrow,
                        {
                          fontSize: Math.max(32, Math.round(boardSize / 7)),
                          color: isLit ? THEME.ink : meta.index === 2 ? THEME.ink : '#FFFFFF',
                        },
                      ]}
                    >
                      {meta.arrow}
                    </Text>
                    <Text
                      style={[
                        styles.seqPadLabel,
                        {
                          color: isLit ? THEME.ink : meta.index === 2 ? THEME.ink : 'rgba(255,255,255,0.9)',
                        },
                      ]}
                    >
                      {meta.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          ))}
        </View>

        {/* Center Challenge Hub: shows countdown, DIRECTION arrow cue, or phase status */}
        <View pointerEvents="none" style={styles.seqCenterWrap}>
          <View
            style={[
              styles.seqCenterBadge,
              {
                backgroundColor: isDirectionCue
                  ? '#1E293B'
                  : state.phase === 'wrong'
                  ? '#DC2626'
                  : state.phase === 'round_clear'
                  ? '#16A34A'
                  : '#FFFFFF',
              },
            ]}
          >
            {isDirectionCue && activeArrowMeta ? (
              <>
                <Text style={styles.seqCenterArrow}>{activeArrowMeta.arrow}</Text>
                <Text style={styles.seqCenterMiniLight}>DIR</Text>
              </>
            ) : state.phase === 'countdown' ? (
              <Text style={styles.seqCenterBig}>{Math.max(1, Math.ceil(state.phaseTimer))}</Text>
            ) : state.phase === 'wrong' ? (
              <Text style={styles.seqCenterBigLight}>✕</Text>
            ) : state.phase === 'round_clear' ? (
              <Text style={styles.seqCenterBigLight}>✓</Text>
            ) : (
              <Text style={styles.seqCenterMiniDark}>
                {state.phase === 'showing' ? 'COLOR' : 'TAP'}
              </Text>
            )}
          </View>
        </View>
      </View>

      {/* Player life & best-length summary strip */}
      <View style={styles.seqLivesRow}>
        {state.players.map((p) => {
          const pal = PLAYERS[p.id];
          return (
            <View
              key={p.id}
              style={[
                styles.seqLifeChip,
                {
                  backgroundColor: p.eliminated ? '#E2E8F0' : pal.light,
                  borderColor: curPlayer?.id === p.id ? THEME.ink : pal.main,
                },
              ]}
            >
              <Text style={styles.seqLifeTxt}>
                {pal.short} {p.eliminated ? 'OUT' : `${'♥'.repeat(p.lives)}`} · M{p.bestLength}
              </Text>
            </View>
          );
        })}
      </View>
    </View>
  );
}

function MazeEscapeView({
  state,
  size,
}: {
  state: MazeEscapeState;
  size: number;
}) {
  const miniSize = 68;
  const miniCell = miniSize / state.cols;
  const anyUnlocked = state.runners.some((r) => r.unlockedExit);

  return (
    <View style={styles.boardOuter}>
      {/* Compact top overview bar with live minimap radar so corridors stay 100% unobstructed */}
      <View style={styles.mazeTopStrip}>
        <View style={styles.mazeLegendCol}>
          <Text style={styles.mazeLegendTitle}>
            {anyUnlocked ? '🚪 EXIT UNLOCKED — RACE CENTER!' : `🔑 GRAB ${state.requiredKeys} KEYS TO UNLOCK EXIT`}
          </Text>
          <View style={styles.mazeKeyRow}>
            {state.runners.map((r) => {
              const pal = PLAYERS[r.id];
              return (
                <View key={r.id} style={[styles.mazePill, { backgroundColor: pal.light, borderColor: pal.main }]}>
                  <Text style={styles.mazePillTxt}>
                    {pal.short}: {r.unlockedExit ? 'EXIT' : `${r.keysCollected}/${state.requiredKeys}`}
                  </Text>
                </View>
              );
            })}
          </View>
        </View>

        <View style={[styles.miniMapBox, { width: miniSize, height: miniSize }]}>
          <Svg width={miniSize} height={miniSize} viewBox={`0 0 ${miniSize} ${miniSize}`}>
            <Rect x="0" y="0" width={miniSize} height={miniSize} fill="#0F172A" />
            {state.walls.map((row, r) =>
              row.map((cell, c) =>
                cell === 1 ? (
                  <Rect
                    key={`mw-${r}-${c}`}
                    x={c * miniCell}
                    y={r * miniCell}
                    width={miniCell + 0.4}
                    height={miniCell + 0.4}
                    fill="#334155"
                  />
                ) : null
              )
            )}
            <Circle
              cx={(state.exitCol + 0.5) * miniCell}
              cy={(state.exitRow + 0.5) * miniCell}
              r={miniCell * 0.55}
              fill={anyUnlocked ? '#22C55E' : '#F59E0B'}
            />
            {state.keys.map((k) => (
              <Circle
                key={`mk-${k.id}`}
                cx={(k.col + 0.5) * miniCell}
                cy={(k.row + 0.5) * miniCell}
                r={2.1}
                fill="#FFBE0B"
              />
            ))}
            {state.runners.map((runner) => (
              <Circle
                key={`mr-${runner.id}`}
                cx={((runner.x - state.margin) / state.cellSize) * miniCell}
                cy={((runner.y - state.margin) / state.cellSize) * miniCell}
                r={2.8}
                fill={PLAYERS[runner.id].main}
                stroke="#FFFFFF"
                strokeWidth="0.7"
              />
            ))}
          </Svg>
        </View>
      </View>

      <View
        style={[
          styles.arenaFrame,
          { width: Math.min(size, 360), height: Math.min(size, 360), borderRadius: 22 },
        ]}
      >
        <Svg
          width={Math.min(size, 360)}
          height={Math.min(size, 360)}
          viewBox={`0 0 ${ARENA_SIZE} ${ARENA_SIZE}`}
        >
          <Rect x="0" y="0" width={ARENA_SIZE} height={ARENA_SIZE} fill="#0F172A" />
          {/* Floor */}
          <Rect
            x={state.margin}
            y={state.margin}
            width={state.cols * state.cellSize}
            height={state.rows * state.cellSize}
            rx="6"
            fill="#F8FAFC"
          />
          {/* Subtle floor grid */}
          {state.walls.map((row, r) =>
            row.map((val, c) =>
              val === 1 ? (
                <G key={`w-${r}-${c}`}>
                  <Rect
                    x={state.margin + c * state.cellSize + 0.8}
                    y={state.margin + r * state.cellSize + 0.8}
                    width={state.cellSize - 1.6}
                    height={state.cellSize - 1.6}
                    rx="4"
                    fill="#1E3A5F"
                    stroke="#0F172A"
                    strokeWidth="1.2"
                  />
                  <Rect
                    x={state.margin + c * state.cellSize + 4}
                    y={state.margin + r * state.cellSize + 4}
                    width={state.cellSize - 8}
                    height={state.cellSize - 11}
                    rx="2"
                    fill="#2B5282"
                    opacity="0.55"
                  />
                </G>
              ) : null
            )
          )}

          {/* Center Exit Portal */}
          <G>
            <Circle
              cx={state.exitX}
              cy={state.exitY}
              r={state.cellSize * 0.44}
              fill={anyUnlocked ? '#22C55E' : '#FDE68A'}
              stroke={THEME.border}
              strokeWidth="2.5"
            />
            <Circle
              cx={state.exitX}
              cy={state.exitY}
              r={state.cellSize * 0.28}
              fill={anyUnlocked ? '#BBF7D0' : '#FEF3C7'}
            />
            <SvgText
              x={state.exitX}
              y={state.exitY + 4}
              fontSize="12"
              fontWeight="900"
              fill={THEME.ink}
              textAnchor="middle"
            >
              {anyUnlocked ? 'GO' : 'EXIT'}
            </SvgText>
          </G>

          {/* Collectible Golden Keys */}
          {state.keys.map((k) => {
            const uncollectedCount = state.runners.filter(
              (r) => !r.collectedKeyIds.includes(k.id)
            ).length;
            if (uncollectedCount === 0) return null;
            return (
              <G key={`key-${k.id}`} opacity={0.45 + 0.55 * (uncollectedCount / state.runners.length)}>
                <Circle
                  cx={k.x}
                  cy={k.y}
                  r={11}
                  fill="#FFFBEB"
                  stroke="#F59E0B"
                  strokeWidth="2"
                />
                <SvgText
                  x={k.x}
                  y={k.y + 4.5}
                  fontSize="12"
                  textAnchor="middle"
                >
                  🔑
                </SvgText>
              </G>
            );
          })}

          {/* Runners */}
          {state.runners.map((r) => {
            const pal = PLAYERS[r.id];
            return (
              <G key={`runner-${r.id}`}>
                {r.unlockedExit && (
                  <Circle
                    cx={r.x}
                    cy={r.y}
                    r={r.radius + 4}
                    fill="none"
                    stroke="#22C55E"
                    strokeWidth="2.5"
                  />
                )}
                <Circle
                  cx={r.x}
                  cy={r.y}
                  r={r.radius}
                  fill={pal.main}
                  stroke={THEME.border}
                  strokeWidth="2.2"
                />
                <SvgText
                  x={r.x}
                  y={r.y + 3.5}
                  fontSize="9"
                  fontWeight="900"
                  fill={pal.text}
                  textAnchor="middle"
                >
                  {pal.short}
                </SvgText>
              </G>
            );
          })}
        </Svg>
      </View>
    </View>
  );
}

function TerritoryRushView({
  state,
  size,
}: {
  state: TerritoryRushState;
  size: number;
}) {
  const boardSize = Math.min(size, 366);
  const totalTiles = state.tiles.length || 1;
  const neutralTiles = Math.max(
    0,
    totalTiles - state.players.reduce((sum, p) => sum + p.tilesOwned, 0)
  );

  return (
    <View style={styles.boardOuter}>
      <View
        style={[
          styles.arenaFrame,
          { width: boardSize, height: boardSize, borderRadius: 22 },
        ]}
      >
        <Svg
          width={boardSize}
          height={boardSize}
          viewBox={`0 0 ${ARENA_SIZE} ${ARENA_SIZE}`}
        >
          <Rect x="0" y="0" width={ARENA_SIZE} height={ARENA_SIZE} fill="#1E293B" />
          <Rect
            x={state.margin - 4}
            y={state.margin - 4}
            width={state.cols * state.tileSize + 8}
            height={state.rows * state.tileSize + 8}
            rx="10"
            fill="#0F172A"
          />

          {/* Shared 10x10 Territory Grid */}
          {state.tiles.map((t) => {
            const x = state.margin + t.col * state.tileSize;
            const y = state.margin + t.row * state.tileSize;
            const ownerPal = t.owner !== null ? PLAYERS[t.owner] : null;
            const pad = 1.6;
            const flashBoost = t.flashTimer > 0 ? t.flashTimer / 0.35 : 0;
            return (
              <G key={t.index}>
                <Rect
                  x={x + pad}
                  y={y + pad}
                  width={state.tileSize - pad * 2}
                  height={state.tileSize - pad * 2}
                  rx="5"
                  fill={ownerPal ? ownerPal.main : '#F1F5F9'}
                  stroke={flashBoost > 0.1 ? '#FFFFFF' : ownerPal ? ownerPal.dark : '#CBD5E1'}
                  strokeWidth={flashBoost > 0.1 ? 2.5 : 1}
                />
                {flashBoost > 0.05 && (
                  <Rect
                    x={x + pad}
                    y={y + pad}
                    width={state.tileSize - pad * 2}
                    height={state.tileSize - pad * 2}
                    rx="5"
                    fill="#FFFFFF"
                    opacity={flashBoost * 0.55}
                  />
                )}
                {t.isHomeCore && ownerPal && (
                  <Circle
                    cx={x + state.tileSize / 2}
                    cy={y + state.tileSize / 2}
                    r={4.5}
                    fill="#FFFFFF"
                    stroke={THEME.border}
                    strokeWidth="1.2"
                  />
                )}
              </G>
            );
          })}

          {/* Players */}
          {state.players.map((p) => {
            const pal = PLAYERS[p.id];
            const col = Math.floor((p.x - state.margin) / state.tileSize);
            const row = Math.floor((p.y - state.margin) / state.tileSize);
            const curTile = state.tiles[row * state.cols + col];
            const onHomeTurf = curTile && curTile.owner === p.id;
            return (
              <G key={p.id}>
                {onHomeTurf && (
                  <Circle
                    cx={p.x}
                    cy={p.y}
                    r={p.radius + 3.5}
                    fill="none"
                    stroke="#FFFFFF"
                    strokeWidth="2"
                    opacity="0.85"
                  />
                )}
                <Circle
                  cx={p.x}
                  cy={p.y}
                  r={p.radius}
                  fill={pal.main}
                  stroke="#FFFFFF"
                  strokeWidth="3"
                />
                <Circle
                  cx={p.x}
                  cy={p.y}
                  r={p.radius}
                  fill="none"
                  stroke={THEME.border}
                  strokeWidth="2"
                />
                <SvgText
                  x={p.x}
                  y={p.y + 3.5}
                  fontSize="9"
                  fontWeight="900"
                  fill={pal.text}
                  textAnchor="middle"
                >
                  {pal.short}
                </SvgText>
              </G>
            );
          })}
        </Svg>
      </View>

      {/* Stacked live Territory % Tug-of-War Bar */}
      <View style={[styles.terrBarWrap, { width: boardSize }]}>
        <View style={styles.terrBarTrack}>
          {state.players.map((p) =>
            p.tilesOwned > 0 ? (
              <View
                key={p.id}
                style={{
                  flex: p.tilesOwned,
                  backgroundColor: PLAYERS[p.id].main,
                }}
              />
            ) : null
          )}
          {neutralTiles > 0 && (
            <View style={{ flex: neutralTiles, backgroundColor: '#E2E8F0' }} />
          )}
        </View>
        <View style={styles.terrStatsRow}>
          {state.players.map((p) => (
            <Text key={p.id} style={[styles.terrStatTxt, { color: PLAYERS[p.id].dark }]}>
              {PLAYERS[p.id].short} {p.tilesOwned} ({p.percent}%)
            </Text>
          ))}
        </View>
      </View>
    </View>
  );
}

function TugMastersView({
  state,
  size,
}: {
  state: TugMastersState;
  size: number;
}) {
  const cardW = Math.min(size, 368);
  const cardH = Math.min(Math.round(cardW * 0.72), 255);
  const teamA = state.players.filter((p) => p.team === 'A');
  const teamB = state.players.filter((p) => p.team === 'B');
  // Flag slides from 12% to 88% across rope view
  const flagX = 200 + (state.ropePos / 100) * 140;
  const perfectBounds = getPerfectZoneBounds(state.perfectCenter);

  return (
    <View style={[styles.boardOuter, { width: cardW }]}>
      <View style={[styles.arenaFrame, { width: cardW, height: cardH, borderRadius: 24 }]}>
        <Svg width={cardW} height={cardH} viewBox="0 0 400 260">
          {/* Split arena ground */}
          <Rect x="0" y="0" width="200" height="260" fill="#FFF1F2" />
          <Rect x="200" y="0" width="200" height="260" fill="#EFF6FF" />
          {/* Win goal zones */}
          <Rect x="0" y="0" width="46" height="260" fill="#FF5A5F" opacity="0.22" />
          <Rect x="354" y="0" width="46" height="260" fill="#2E86FF" opacity="0.22" />
          {/* Center line */}
          <Line
            x1="200"
            y1="14"
            x2="200"
            y2="246"
            stroke="#1E2A3A"
            strokeWidth="4"
            strokeDasharray="8 6"
          />
          <SvgText x="80" y="28" fontSize="14" fontWeight="900" fill="#B91C1C" textAnchor="middle">
            TEAM A ({teamA.map((p) => PLAYERS[p.id].short).join('+')})
          </SvgText>
          <SvgText x="320" y="28" fontSize="14" fontWeight="900" fill="#1D4ED8" textAnchor="middle">
            TEAM B ({teamB.map((p) => PLAYERS[p.id].short).join('+')})
          </SvgText>

          {/* Rope */}
          <Line x1={flagX - 180} y1="128" x2={flagX + 180} y2="128" stroke="#78350F" strokeWidth="14" strokeLinecap="round" />
          <Line x1={flagX - 180} y1="128" x2={flagX + 180} y2="128" stroke="#B45309" strokeWidth="8" strokeDasharray="10 8" strokeLinecap="round" />

          {/* Team A pullers */}
          {teamA.map((p, idx) => {
            const x = flagX - 78 - idx * 42;
            const y = idx % 2 === 0 ? 128 : 128;
            return (
              <G key={p.id}>
                <Circle cx={x} cy={y} r="18" fill={PLAYERS[p.id].main} stroke="#1E2A3A" strokeWidth="3" />
                <SvgText x={x} y={y + 5} fontSize="11" fontWeight="900" fill={PLAYERS[p.id].text} textAnchor="middle">
                  {PLAYERS[p.id].short}
                </SvgText>
              </G>
            );
          })}

          {/* Team B pullers */}
          {teamB.map((p, idx) => {
            const x = flagX + 78 + idx * 42;
            const y = 128;
            return (
              <G key={p.id}>
                <Circle cx={x} cy={y} r="18" fill={PLAYERS[p.id].main} stroke="#1E2A3A" strokeWidth="3" />
                <SvgText x={x} y={y + 5} fontSize="11" fontWeight="900" fill={PLAYERS[p.id].text} textAnchor="middle">
                  {PLAYERS[p.id].short}
                </SvgText>
              </G>
            );
          })}

          {/* Center flag marker on rope */}
          <Rect x={flagX - 8} y="92" width="16" height="44" rx="4" fill="#FFBE0B" stroke="#1E2A3A" strokeWidth="3" />
          <Circle cx={flagX} cy="128" r="8" fill="#1E2A3A" />

          {/* Judge popups */}
          {state.players.map((p, i) => {
            if (!p.lastJudge || p.judgeTimer <= 0) return null;
            const bx = p.team === 'A' ? 95 : 305;
            const by = 185 + (i >= 2 ? 22 : 0);
            const col = p.lastJudge === 'PERFECT!' ? '#158C41' : p.lastJudge === 'GOOD' ? '#D97706' : '#DC2626';
            return (
              <SvgText key={`j-${p.id}`} x={bx} y={by} fontSize="15" fontWeight="900" fill={col} textAnchor="middle">
                {PLAYERS[p.id].short} {p.lastJudge}{p.combo >= 2 ? ` x${p.combo}` : ''}
              </SvgText>
            );
          })}

          <SvgText x="200" y="242" fontSize="11" fontWeight="900" fill="#475569" textAnchor="middle">
            TAP ON THE CENTER SWEET SPOT FOR PERFECT BONUS!
          </SvgText>
        </Svg>
      </View>

      {/* Live Timing Sweet-Spot Meter */}
      <View style={[styles.tugMeterBox, { width: cardW }]}>
        <View style={styles.tugMeterTrack}>
          <View
            style={[
              styles.tugGoodZone,
              {
                left: `${TUG_GOOD_MIN * 100}%`,
                width: `${(TUG_GOOD_MAX - TUG_GOOD_MIN) * 100}%`,
              },
            ]}
          />
          <View
            style={[
              styles.tugPerfectZone,
              {
                left: `${perfectBounds.min * 100}%`,
                width: `${(perfectBounds.max - perfectBounds.min) * 100}%`,
              },
            ]}
          />
          <View
            style={[
              styles.tugCursor,
              { left: `${state.beatPos * 100}%` },
            ]}
          />
        </View>
        <Text style={styles.tugMeterHint}>GOOD  ·  ★ PERFECT ★  ·  GOOD</Text>
      </View>
    </View>
  );
}

function LaserLabArena({
  state,
  size,
  onGridTap,
}: {
  state: LaserLabState;
  size: number;
  onGridTap?: (cellIndex: number) => void;
}) {
  const outerSize = Math.min(size, 360);
  const borderW = 3.5;
  const boardSize = outerSize - borderW * 2;
  const cell = boardSize / state.gridSize;

  return (
    <View style={styles.boardOuter}>
      <View style={styles.turnPillTop}>
        <Text style={styles.turnPillText}>TAP ANY MIRROR (/ ↔ \) TO ROUTE YOUR LASER</Text>
      </View>

      <View
        style={[
          styles.arenaFrame,
          {
            width: outerSize,
            height: outerSize,
            borderRadius: 22,
            borderWidth: borderW,
            backgroundColor: '#0F172A',
          },
        ]}
      >
        <View pointerEvents="none" style={StyleSheet.absoluteFill}>
          <Svg width={boardSize} height={boardSize} viewBox={`0 0 ${boardSize} ${boardSize}`}>
            {/* Subtle lab grid lines */}
            {Array.from({ length: state.gridSize + 1 }, (_, i) => (
              <G key={i}>
                <Line x1={i * cell} y1={0} x2={i * cell} y2={boardSize} stroke="#1E293B" strokeWidth="1.5" />
                <Line x1={0} y1={i * cell} x2={boardSize} y2={i * cell} stroke="#1E293B" strokeWidth="1.5" />
              </G>
            ))}

            {/* Reflected laser beams */}
            {state.beams.map((beam) => {
              const pal = PLAYERS[beam.playerId];
              const pts = beam.points
                .map((p) => `${(p.col + 0.5) * cell},${(p.row + 0.5) * cell}`)
                .join(' ');
              return (
                <G key={`beam-${beam.playerId}`}>
                  <Polyline
                    points={pts}
                    fill="none"
                    stroke={pal.main}
                    strokeWidth={beam.hitOwnTarget ? 9 : 6}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    opacity={beam.hitOwnTarget ? 0.5 : 0.35}
                  />
                  <Polyline
                    points={pts}
                    fill="none"
                    stroke={beam.hitOwnTarget ? '#FFFFFF' : pal.main}
                    strokeWidth={beam.hitOwnTarget ? 3.5 : 2.6}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </G>
              );
            })}

            {/* Emitters */}
            {state.emitters.map((em) => {
              const pal = PLAYERS[em.playerId];
              const cx = (em.col + 0.5) * cell;
              const cy = (em.row + 0.5) * cell;
              return (
                <G key={`em-${em.playerId}`}>
                  <Rect
                    x={cx - cell * 0.36}
                    y={cy - cell * 0.36}
                    width={cell * 0.72}
                    height={cell * 0.72}
                    rx="7"
                    fill={pal.main}
                    stroke="#FFFFFF"
                    strokeWidth="2.2"
                  />
                  <SvgText x={cx} y={cy + 4} fontSize="10" fontWeight="900" fill={pal.text} textAnchor="middle">
                    {pal.short}
                  </SvgText>
                </G>
              );
            })}

            {/* Targets */}
            {state.targets.map((tg) => {
              const pal = PLAYERS[tg.playerId];
              const player = state.players.find((p) => p.id === tg.playerId);
              const locked = Boolean(player?.hittingTarget);
              const cx = (tg.col + 0.5) * cell;
              const cy = (tg.row + 0.5) * cell;
              return (
                <G key={`tg-${tg.playerId}`}>
                  <Circle
                    cx={cx}
                    cy={cy}
                    r={cell * (locked ? 0.42 : 0.34)}
                    fill={locked ? pal.main : '#1E293B'}
                    stroke={pal.main}
                    strokeWidth={locked ? 3.5 : 2.5}
                  />
                  <Circle cx={cx} cy={cy} r={cell * 0.16} fill={locked ? '#FFFFFF' : pal.main} />
                </G>
              );
            })}

            {/* Rotatable Shared Mirrors */}
            {state.mirrors.map((m) => {
              const cx = (m.col + 0.5) * cell;
              const cy = (m.row + 0.5) * cell;
              const half = cell * 0.32;
              const x1 = cx - half;
              const y1 = m.kind === 'slash' ? cy + half : cy - half;
              const x2 = cx + half;
              const y2 = m.kind === 'slash' ? cy - half : cy + half;
              return (
                <G key={`mir-${m.id}`}>
                  <Circle
                    cx={cx}
                    cy={cy}
                    r={cell * 0.4}
                    fill={m.cooldown > 0 ? 'rgba(255,190,11,0.22)' : 'rgba(148,163,184,0.16)'}
                    stroke={m.cooldown > 0 ? '#FFBE0B' : '#475569'}
                    strokeWidth="1.5"
                  />
                  <Line
                    x1={x1}
                    y1={y1}
                    x2={x2}
                    y2={y2}
                    stroke="#E2E8F0"
                    strokeWidth="5.5"
                    strokeLinecap="round"
                  />
                </G>
              );
            })}
          </Svg>
        </View>

        {/* Explicit 7x7 Pressable mirror touch grid */}
        <View style={styles.tttTouchGrid}>
          {Array.from({ length: state.gridSize }, (_, row) => (
            <View key={row} style={styles.tttTouchRow}>
              {Array.from({ length: state.gridSize }, (_, col) => {
                const idx = row * state.gridSize + col;
                const isMirror = state.mirrors.some((m) => m.row === row && m.col === col);
                return (
                  <Pressable
                    key={idx}
                    disabled={!isMirror || state.finished}
                    accessibilityRole={isMirror ? 'button' : undefined}
                    accessibilityLabel={isMirror ? `Rotate mirror ${row + 1}, ${col + 1}` : undefined}
                    onPress={() => {
                      tapHaptic('light');
                      onGridTap?.(idx);
                    }}
                    style={({ pressed }) => [
                      styles.tttTouchCell,
                      pressed && isMirror ? { backgroundColor: 'rgba(255,255,255,0.14)' } : null,
                    ]}
                  />
                );
              })}
            </View>
          ))}
        </View>
      </View>
    </View>
  );
}

function InvisiblePathArena({
  state,
  size,
  viewerPlayerId,
  onGridTap,
}: {
  state: InvisiblePathState;
  size: number;
  viewerPlayerId: PlayerId;
  onGridTap?: (cellIndex: number) => void;
}) {
  const boardSize = Math.min(size, 348);
  const viewer = state.players.find((p) => p.id === viewerPlayerId) ?? state.players[0];
  const viewerPal = PLAYERS[viewer?.id ?? 0];
  const adjSet = new Set(viewer ? getAdjacentTiles(viewer.currentTile) : []);
  const waitingForPass = state.localPassMode && state.turnPassTimer > 0 && !state.finished;

  return (
    <View style={styles.boardOuter}>
      <View
        style={[
          styles.turnPillTop,
          { backgroundColor: state.finished ? THEME.ink : viewerPal.main },
        ]}
      >
        <Text style={styles.turnPillText}>
          {state.finished
            ? 'HIDDEN PATH SOLVED!'
            : waitingForPass
            ? `PASS TO ${viewerPal.short} ${viewerPal.name.toUpperCase()}!`
            : `${viewerPal.short} ${viewerPal.name} · PRIVATE VIEW (${viewer?.currentStep ?? 0}/${state.pathLength - 1})`}
        </Text>
      </View>

      <View
        style={[
          styles.arenaFrame,
          {
            width: boardSize,
            height: boardSize,
            borderRadius: 24,
            padding: 10,
            backgroundColor: '#F5F3FF',
            position: 'relative',
          },
        ]}
      >
        <View style={{ flex: 1, gap: 6 }}>
          {Array.from({ length: state.gridSize }, (_, row) => (
            <View key={row} style={{ flex: 1, flexDirection: 'row', gap: 6 }}>
              {Array.from({ length: state.gridSize }, (_, col) => {
                const idx = row * state.gridSize + col;
                const isStart = idx === state.startTile;
                const isFinish = idx === state.finishTile;
                const isDiscovered = viewer?.discoveredTiles.includes(idx) ?? false;
                const isCurrent = viewer?.currentTile === idx;
                const isWrong = viewer?.lastWrongTile === idx && (viewer?.wrongTimer ?? 0) > 0;
                const isTappable = !state.finished && !waitingForPass && adjSet.has(idx);

                let bg = '#EDE9FE';
                let borderCol = '#C4B5FD';
                let text = '';
                let txtCol = '#5B21B6';

                if (isWrong) {
                  bg = '#FEE2E2';
                  borderCol = '#DC2626';
                  text = '✕';
                  txtCol = '#DC2626';
                } else if (isFinish) {
                  bg = '#FEF08A';
                  borderCol = '#CA8A04';
                  text = '★';
                  txtCol = '#854D0E';
                } else if (isStart) {
                  bg = '#DCFCE7';
                  borderCol = '#16A34A';
                  text = isCurrent ? viewerPal.short : 'GO';
                  txtCol = '#166534';
                } else if (isDiscovered) {
                  bg = viewerPal.light;
                  borderCol = viewerPal.main;
                  text = isCurrent ? viewerPal.short : '✓';
                  txtCol = viewerPal.dark;
                } else if (isTappable) {
                  bg = '#DDD6FE';
                  borderCol = '#7C3AED';
                  text = '?';
                }

                return (
                  <Pressable
                    key={idx}
                    disabled={!isTappable}
                    accessibilityRole={isTappable ? 'button' : undefined}
                    accessibilityLabel={`Tile ${row + 1}, ${col + 1}`}
                    onPress={() => {
                      tapHaptic('light');
                      onGridTap?.(idx);
                    }}
                    style={[
                      styles.invisTile,
                      {
                        flex: 1,
                        backgroundColor: bg,
                        borderColor: borderCol,
                        borderWidth: isCurrent ? 3.5 : 2,
                      },
                    ]}
                  >
                    <Text
                      style={{
                        fontSize: isCurrent ? 14 : 13,
                        fontWeight: '900',
                        color: txtCol,
                      }}
                    >
                      {text}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          ))}
        </View>

        {waitingForPass && (
          <View style={styles.invisPrivacyCover}>
            <Text style={styles.invisPrivacyTxt}>
              MISS! RESET TO START{'\n'}PASS TO {viewerPal.short} {viewerPal.name.toUpperCase()}
            </Text>
          </View>
        )}
      </View>

      {/* Anonymous progress strip — NEVER reveals other players' discovered coordinates */}
      <View style={styles.seqLivesRow}>
        {state.players.map((p) => {
          const pal = PLAYERS[p.id];
          return (
            <View
              key={p.id}
              style={[
                styles.seqLifeChip,
                {
                  backgroundColor: p.finished ? '#DCFCE7' : pal.light,
                  borderColor: p.id === viewerPlayerId ? THEME.ink : pal.main,
                },
              ]}
            >
              <Text style={styles.seqLifeTxt}>
                {pal.short} {p.currentStep}/{state.pathLength - 1} · {p.mistakes}✕
              </Text>
            </View>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  arenaFrame: {
    borderWidth: 3.5,
    borderColor: THEME.border,
    overflow: 'hidden',
    backgroundColor: THEME.arenaBg,
  },
  boardOuter: {
    alignItems: 'center',
    gap: 10,
  },
  tttTouchGrid: {
    flex: 1,
    flexDirection: 'column',
  },
  tttTouchRow: {
    flex: 1,
    flexDirection: 'row',
  },
  tttTouchCell: {
    flex: 1,
  },
  reactionBox: {
    alignItems: 'center',
    justifyContent: 'center',
    padding: 20,
  },
  reactionSub: {
    fontSize: 13,
    fontWeight: '900',
    color: 'rgba(30,42,58,0.65)',
    letterSpacing: 1,
    marginBottom: 10,
  },
  reactionBig: {
    fontSize: 40,
    fontWeight: '900',
    textAlign: 'center',
    letterSpacing: 1,
  },
  reactionHint: {
    fontSize: 15,
    fontWeight: '800',
    marginTop: 12,
    textAlign: 'center',
  },
  gridWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  memCard: {
    borderWidth: 2.5,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
  },
  turnPillTop: {
    paddingHorizontal: 18,
    paddingVertical: 6,
    borderRadius: 99,
    borderWidth: 2.5,
    borderColor: THEME.border,
  },
  turnPillText: {
    color: '#FFFFFF',
    fontWeight: '900',
    fontSize: 13,
    letterSpacing: 0.5,
  },
  seqTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    maxWidth: 356,
  },
  soundToggleBtn: {
    backgroundColor: '#FFFFFF',
    borderWidth: 2.5,
    borderColor: THEME.border,
    borderRadius: 99,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  soundToggleTxt: {
    fontSize: 14,
  },
  seqDotsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: 6,
  },
  seqDot: {
    width: 14,
    height: 14,
    borderRadius: 7,
    borderWidth: 2,
  },
  seqPad: {
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    borderBottomWidth: 6,
  },
  seqArrow: {
    fontWeight: '900',
    lineHeight: 46,
  },
  seqPadLabel: {
    fontSize: 11,
    fontWeight: '900',
    letterSpacing: 1,
    marginTop: 2,
  },
  seqCenterWrap: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    justifyContent: 'center',
  },
  seqCenterBadge: {
    width: 66,
    height: 66,
    borderRadius: 33,
    borderWidth: 4,
    borderColor: '#0F172A',
    alignItems: 'center',
    justifyContent: 'center',
  },
  seqCenterArrow: {
    fontSize: 28,
    fontWeight: '900',
    color: '#FFFFFF',
    lineHeight: 30,
  },
  seqCenterMiniLight: {
    fontSize: 9,
    fontWeight: '900',
    color: '#FFBE0B',
    letterSpacing: 1,
  },
  seqCenterMiniDark: {
    fontSize: 11,
    fontWeight: '900',
    color: THEME.ink,
    letterSpacing: 0.8,
  },
  seqCenterBig: {
    fontSize: 28,
    fontWeight: '900',
    color: THEME.ink,
  },
  seqCenterBigLight: {
    fontSize: 28,
    fontWeight: '900',
    color: '#FFFFFF',
  },
  seqLivesRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: 6,
  },
  seqLifeChip: {
    borderWidth: 2,
    borderRadius: 99,
    paddingHorizontal: 9,
    paddingVertical: 3,
  },
  seqLifeTxt: {
    fontSize: 11,
    fontWeight: '900',
    color: THEME.ink,
  },
  mazeTopStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    maxWidth: 360,
    width: '100%',
    backgroundColor: '#FFFFFF',
    borderWidth: 2.5,
    borderColor: THEME.border,
    borderRadius: 16,
    padding: 8,
  },
  mazeLegendCol: {
    flex: 1,
    gap: 5,
  },
  mazeLegendTitle: {
    fontSize: 10,
    fontWeight: '900',
    color: THEME.ink,
    letterSpacing: 0.4,
  },
  mazeKeyRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 4,
  },
  mazePill: {
    borderWidth: 1.5,
    borderRadius: 99,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  mazePillTxt: {
    fontSize: 10,
    fontWeight: '900',
    color: THEME.ink,
  },
  miniMapBox: {
    borderRadius: 8,
    overflow: 'hidden',
    borderWidth: 2,
    borderColor: THEME.border,
  },
  terrBarWrap: {
    gap: 5,
  },
  terrBarTrack: {
    height: 14,
    borderRadius: 99,
    borderWidth: 2.5,
    borderColor: THEME.border,
    overflow: 'hidden',
    flexDirection: 'row',
    backgroundColor: '#E2E8F0',
  },
  terrStatsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-around',
    gap: 6,
  },
  terrStatTxt: {
    fontSize: 11,
    fontWeight: '900',
  },
  tugMeterBox: {
    alignItems: 'center',
    gap: 4,
  },
  tugMeterTrack: {
    width: '100%',
    height: 24,
    borderRadius: 99,
    borderWidth: 3,
    borderColor: THEME.border,
    backgroundColor: '#E2E8F0',
    position: 'relative',
    overflow: 'hidden',
  },
  tugGoodZone: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    backgroundColor: '#FDE68A',
  },
  tugPerfectZone: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    backgroundColor: '#22C55E',
  },
  tugCursor: {
    position: 'absolute',
    top: -2,
    bottom: -2,
    width: 8,
    marginLeft: -4,
    backgroundColor: '#0F172A',
    borderRadius: 4,
    borderWidth: 1.5,
    borderColor: '#FFFFFF',
  },
  tugMeterHint: {
    fontSize: 10,
    fontWeight: '900',
    color: THEME.inkSoft,
    letterSpacing: 0.7,
  },
  invisTile: {
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  invisPrivacyCover: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(15,23,42,0.88)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 18,
  },
  invisPrivacyTxt: {
    color: '#FFFFFF',
    fontWeight: '900',
    fontSize: 18,
    textAlign: 'center',
    lineHeight: 26,
  },
});
