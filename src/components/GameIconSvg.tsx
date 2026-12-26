import React from 'react';
import Svg, { Circle, G, Line, Path, Rect, Text as SvgText } from 'react-native-svg';
import { GameId } from '../types';

export function GameIconSvg({ id, size = 64 }: { id: GameId; size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 64 64">
      {id === 'tank_battle' && (
        <G>
          <Rect x="6" y="42" width="16" height="14" rx="4" fill="#94A3B8" stroke="#1E2A3A" strokeWidth="2.5" />
          <G transform="translate(33 34) rotate(-25)">
            <Rect x="-14" y="-12" width="28" height="24" rx="6" fill="#FF5A5F" stroke="#1E2A3A" strokeWidth="2.5" />
            <Rect x="0" y="-4" width="22" height="8" rx="3" fill="#C9363B" stroke="#1E2A3A" strokeWidth="2" />
            <Circle cx="0" cy="0" r="8" fill="#FFE3E4" stroke="#1E2A3A" strokeWidth="2" />
          </G>
          <Circle cx="54" cy="18" r="4.5" fill="#FFBE0B" stroke="#1E2A3A" strokeWidth="2" />
        </G>
      )}
      {id === 'sumo_push' && (
        <G>
          <Circle cx="32" cy="32" r="26" fill="#4CC9F0" stroke="#1E2A3A" strokeWidth="2.5" />
          <Circle cx="32" cy="32" r="19" fill="#FFF3C4" stroke="#D97706" strokeWidth="3" />
          <Circle cx="24" cy="30" r="8.5" fill="#FF5A5F" stroke="#1E2A3A" strokeWidth="2" />
          <Circle cx="40" cy="35" r="8.5" fill="#2E86FF" stroke="#1E2A3A" strokeWidth="2" />
          <Path d="M18 14 L24 20 M46 49 L40 43" stroke="#1E2A3A" strokeWidth="2.5" strokeLinecap="round" />
        </G>
      )}
      {id === 'tron_cycles' && (
        <G>
          <Rect x="6" y="6" width="52" height="52" rx="12" fill="#E3F8FF" stroke="#1E2A3A" strokeWidth="2.5" />
          <Path d="M12 46 L12 24 L36 24 L36 16" fill="none" stroke="#FF5A5F" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" />
          <Circle cx="36" cy="16" r="4" fill="#FF5A5F" stroke="#1E2A3A" strokeWidth="1.5" />
          <Path d="M52 18 L52 40 L26 40 L26 48" fill="none" stroke="#2E86FF" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" />
          <Circle cx="26" cy="48" r="4" fill="#2E86FF" stroke="#1E2A3A" strokeWidth="1.5" />
        </G>
      )}
      {id === 'mini_racing' && (
        <G>
          <Rect x="6" y="10" width="52" height="44" rx="22" fill="#64748B" stroke="#1E2A3A" strokeWidth="2.5" />
          <Rect x="18" y="22" width="28" height="20" rx="10" fill="#8BE08B" stroke="#FFFFFF" strokeWidth="2" />
          <Line x1="32" y1="10" x2="32" y2="22" stroke="#FFFFFF" strokeWidth="4" strokeDasharray="3 3" />
          <G transform="translate(22 16) rotate(0)">
            <Rect x="-7" y="-4" width="14" height="8" rx="3" fill="#FF5A5F" stroke="#1E2A3A" strokeWidth="1.5" />
          </G>
          <G transform="translate(42 48) rotate(180)">
            <Rect x="-7" y="-4" width="14" height="8" rx="3" fill="#FFBE0B" stroke="#1E2A3A" strokeWidth="1.5" />
          </G>
        </G>
      )}
      {id === 'reaction_tap' && (
        <G>
          <Circle cx="32" cy="32" r="24" fill="#A855F7" stroke="#1E2A3A" strokeWidth="2.5" />
          <Circle cx="32" cy="32" r="17" fill="#E9D5FF" />
          <Path d="M35 12 L21 35 L31 35 L28 52 L44 27 L34 27 Z" fill="#FFBE0B" stroke="#1E2A3A" strokeWidth="2" strokeLinejoin="round" />
        </G>
      )}
      {id === 'air_hockey' && (
        <G>
          <Rect x="8" y="8" width="48" height="48" rx="10" fill="#EFF6FF" stroke="#1E2A3A" strokeWidth="2.5" />
          <Circle cx="32" cy="32" r="10" fill="none" stroke="#93C5FD" strokeWidth="2.5" />
          <Rect x="20" y="11" width="24" height="7" rx="3.5" fill="#2E86FF" stroke="#1E2A3A" strokeWidth="1.8" />
          <Rect x="20" y="46" width="24" height="7" rx="3.5" fill="#FF5A5F" stroke="#1E2A3A" strokeWidth="1.8" />
          <Circle cx="32" cy="32" r="6" fill="#1E2A3A" />
        </G>
      )}
      {id === 'classic_board' && (
        <G>
          <Rect x="8" y="8" width="48" height="48" rx="10" fill="#FFFFFF" stroke="#1E2A3A" strokeWidth="2.5" />
          <Line x1="24" y1="12" x2="24" y2="52" stroke="#1E2A3A" strokeWidth="2.5" />
          <Line x1="40" y1="12" x2="40" y2="52" stroke="#1E2A3A" strokeWidth="2.5" />
          <Line x1="12" y1="24" x2="52" y2="24" stroke="#1E2A3A" strokeWidth="2.5" />
          <Line x1="12" y1="40" x2="52" y2="40" stroke="#1E2A3A" strokeWidth="2.5" />
          <Path d="M13 13 L21 21 M21 13 L13 21" stroke="#FF5A5F" strokeWidth="3" strokeLinecap="round" />
          <Circle cx="32" cy="32" r="5" fill="none" stroke="#2E86FF" strokeWidth="3" />
          <SvgText x="48" y="51" fontSize="12" fontWeight="900" fill="#22C55E" textAnchor="middle">★</SvgText>
        </G>
      )}
      {id === 'bomb_tag' && (
        <G>
          <Circle cx="28" cy="37" r="17" fill="#1E2A3A" stroke="#1E2A3A" strokeWidth="2" />
          <Path d="M35 22 Q41 12 49 14" fill="none" stroke="#92400E" strokeWidth="3.5" strokeLinecap="round" />
          <Circle cx="50" cy="14" r="6" fill="#FFBE0B" stroke="#FF5A5F" strokeWidth="2.5" />
          <Circle cx="22" cy="32" r="4" fill="#475569" />
          <Circle cx="14" cy="18" r="6" fill="#FFBE0B" stroke="#1E2A3A" strokeWidth="2" />
        </G>
      )}
      {id === 'falling_floor' && (
        <G>
          <Rect x="6" y="6" width="52" height="52" rx="12" fill="#0F172A" stroke="#1E2A3A" strokeWidth="2.5" />
          <Rect x="11" y="11" width="18" height="18" rx="4" fill="#2DD4BF" stroke="#1E2A3A" strokeWidth="2" />
          <Rect x="35" y="11" width="18" height="18" rx="4" fill="#FFBE0B" stroke="#1E2A3A" strokeWidth="2" />
          <Rect x="11" y="35" width="18" height="18" rx="4" fill="#2DD4BF" stroke="#1E2A3A" strokeWidth="2" />
          <Rect x="38" y="38" width="12" height="12" rx="3" fill="#FF5A5F" opacity="0.55" />
          <Circle cx="20" cy="20" r="5" fill="#FF5A5F" stroke="#FFFFFF" strokeWidth="1.5" />
        </G>
      )}
      {id === 'sequence_master' && (
        <G>
          <Rect x="6" y="6" width="52" height="52" rx="14" fill="#1E2A3A" stroke="#1E2A3A" strokeWidth="2.5" />
          <Rect x="11" y="11" width="19" height="19" rx="5" fill="#FF5A5F" stroke="#FFFFFF" strokeWidth="1.5" />
          <Rect x="34" y="11" width="19" height="19" rx="5" fill="#2E86FF" stroke="#FFFFFF" strokeWidth="1.5" />
          <Rect x="11" y="34" width="19" height="19" rx="5" fill="#FFBE0B" stroke="#FFFFFF" strokeWidth="1.5" />
          <Rect x="34" y="34" width="19" height="19" rx="5" fill="#22C55E" stroke="#FFFFFF" strokeWidth="1.5" />
          <SvgText x="20.5" y="25" fontSize="13" fontWeight="900" fill="#FFFFFF" textAnchor="middle">↑</SvgText>
          <SvgText x="43.5" y="25" fontSize="13" fontWeight="900" fill="#FFFFFF" textAnchor="middle">→</SvgText>
          <SvgText x="20.5" y="48" fontSize="13" fontWeight="900" fill="#1E2A3A" textAnchor="middle">↓</SvgText>
          <SvgText x="43.5" y="48" fontSize="13" fontWeight="900" fill="#FFFFFF" textAnchor="middle">←</SvgText>
        </G>
      )}
      {id === 'maze_escape' && (
        <G>
          <Rect x="6" y="6" width="52" height="52" rx="12" fill="#E0F2FE" stroke="#1E2A3A" strokeWidth="2.5" />
          <Path
            d="M12 12 H52 V52 H12 Z M12 25 H28 M40 12 V38 M24 38 H52 M24 25 V38"
            fill="none"
            stroke="#0369A1"
            strokeWidth="4.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <Circle cx="32" cy="32" r="5" fill="#22C55E" stroke="#1E2A3A" strokeWidth="1.8" />
          <Circle cx="18" cy="18" r="3.5" fill="#FFBE0B" stroke="#1E2A3A" strokeWidth="1.4" />
          <Circle cx="46" cy="46" r="4" fill="#FF5A5F" stroke="#FFFFFF" strokeWidth="1.4" />
        </G>
      )}
      {id === 'territory_rush' && (
        <G>
          <Rect x="6" y="6" width="52" height="52" rx="12" fill="#FFFFFF" stroke="#1E2A3A" strokeWidth="2.5" />
          <Rect x="10" y="10" width="14" height="14" rx="3" fill="#FFBE0B" stroke="#1E2A3A" strokeWidth="1.5" />
          <Rect x="25" y="10" width="14" height="14" rx="3" fill="#E2E8F0" stroke="#CBD5E1" strokeWidth="1" />
          <Rect x="40" y="10" width="14" height="14" rx="3" fill="#2E86FF" stroke="#1E2A3A" strokeWidth="1.5" />
          <Rect x="10" y="25" width="14" height="14" rx="3" fill="#FF5A5F" stroke="#1E2A3A" strokeWidth="1.5" />
          <Rect x="25" y="25" width="14" height="14" rx="3" fill="#FF5A5F" stroke="#1E2A3A" strokeWidth="1.5" />
          <Rect x="40" y="25" width="14" height="14" rx="3" fill="#2E86FF" stroke="#1E2A3A" strokeWidth="1.5" />
          <Rect x="10" y="40" width="14" height="14" rx="3" fill="#FF5A5F" stroke="#1E2A3A" strokeWidth="1.5" />
          <Rect x="25" y="40" width="14" height="14" rx="3" fill="#22C55E" stroke="#1E2A3A" strokeWidth="1.5" />
          <Rect x="40" y="40" width="14" height="14" rx="3" fill="#22C55E" stroke="#1E2A3A" strokeWidth="1.5" />
        </G>
      )}
      {id === 'tug_masters' && (
        <G>
          <Rect x="6" y="10" width="52" height="44" rx="14" fill="#FFF7ED" stroke="#1E2A3A" strokeWidth="2.5" />
          <Line x1="32" y1="14" x2="32" y2="50" stroke="#CBD5E1" strokeWidth="2.5" strokeDasharray="3 3" />
          <Line x1="12" y1="32" x2="52" y2="32" stroke="#92400E" strokeWidth="6" strokeLinecap="round" />
          <Circle cx="32" cy="32" r="5" fill="#FF5A5F" stroke="#1E2A3A" strokeWidth="2" />
          <Circle cx="15" cy="32" r="6" fill="#FF5A5F" stroke="#1E2A3A" strokeWidth="2" />
          <Circle cx="49" cy="32" r="6" fill="#2E86FF" stroke="#1E2A3A" strokeWidth="2" />
        </G>
      )}
      {id === 'laser_lab' && (
        <G>
          <Rect x="6" y="6" width="52" height="52" rx="12" fill="#0F172A" stroke="#1E2A3A" strokeWidth="2.5" />
          <Path d="M14 50 L14 20 L48 20" fill="none" stroke="#FF5A5F" strokeWidth="4" strokeLinecap="round" />
          <Line x1="9" y1="25" x2="19" y2="15" stroke="#E2E8F0" strokeWidth="4" strokeLinecap="round" />
          <Circle cx="48" cy="20" r="6" fill="#FF5A5F" stroke="#FFFFFF" strokeWidth="2" />
          <Path d="M50 50 L36 36" fill="none" stroke="#22D3EE" strokeWidth="3.5" strokeLinecap="round" />
          <Circle cx="14" cy="50" r="4" fill="#FFBE0B" />
        </G>
      )}
      {id === 'invisible_path' && (
        <G>
          <Rect x="6" y="6" width="52" height="52" rx="12" fill="#F5F3FF" stroke="#1E2A3A" strokeWidth="2.5" />
          <Rect x="12" y="40" width="12" height="12" rx="3" fill="#22C55E" stroke="#1E2A3A" strokeWidth="1.8" />
          <Rect x="26" y="40" width="12" height="12" rx="3" fill="#DDD6FE" stroke="#8B5CF6" strokeWidth="1.5" strokeDasharray="2 2" />
          <Rect x="26" y="26" width="12" height="12" rx="3" fill="#7C3AED" stroke="#1E2A3A" strokeWidth="1.8" />
          <Rect x="40" y="26" width="12" height="12" rx="3" fill="#DDD6FE" stroke="#8B5CF6" strokeWidth="1.5" strokeDasharray="2 2" />
          <Rect x="40" y="12" width="12" height="12" rx="3" fill="#FFBE0B" stroke="#1E2A3A" strokeWidth="1.8" />
          <SvgText x="32" y="36" fontSize="11" fontWeight="900" fill="#FFFFFF" textAnchor="middle">?</SvgText>
        </G>
      )}
      {id === 'penalty_panic' && (
        <G>
          <Rect x="6" y="12" width="52" height="40" rx="10" fill="#ECFDF5" stroke="#1E2A3A" strokeWidth="2.5" />
          <Rect x="12" y="18" width="40" height="24" rx="4" fill="#FFFFFF" stroke="#1E2A3A" strokeWidth="2.5" />
          <Line x1="25" y1="18" x2="25" y2="42" stroke="#CBD5E1" strokeWidth="1.6" />
          <Line x1="39" y1="18" x2="39" y2="42" stroke="#CBD5E1" strokeWidth="1.6" />
          <Line x1="12" y1="30" x2="52" y2="30" stroke="#CBD5E1" strokeWidth="1.6" />
          <Circle cx="44" cy="24" r="6" fill="#FFFFFF" stroke="#1E2A3A" strokeWidth="2.2" />
          <Circle cx="44" cy="24" r="2.2" fill="#1E2A3A" />
          <Path d="M18 46 Q31 34 39 27" fill="none" stroke="#10B981" strokeWidth="3" strokeLinecap="round" strokeDasharray="4 3" />
        </G>
      )}
      {id === 'mini_football' && (
        <G>
          <Rect x="6" y="10" width="52" height="44" rx="12" fill="#22C55E" stroke="#1E2A3A" strokeWidth="2.5" />
          <Line x1="32" y1="10" x2="32" y2="54" stroke="#FFFFFF" strokeWidth="2" opacity="0.85" />
          <Circle cx="32" cy="32" r="9" fill="none" stroke="#FFFFFF" strokeWidth="2" opacity="0.85" />
          <Rect x="6" y="22" width="6" height="20" fill="none" stroke="#FFFFFF" strokeWidth="2" />
          <Rect x="52" y="22" width="6" height="20" fill="none" stroke="#FFFFFF" strokeWidth="2" />
          <Circle cx="32" cy="32" r="7" fill="#FFFFFF" stroke="#1E2A3A" strokeWidth="2.2" />
          <Circle cx="32" cy="32" r="2.6" fill="#1E2A3A" />
        </G>
      )}
      {id === 'mini_cricket' && (
        <G>
          <Rect x="6" y="8" width="52" height="48" rx="12" fill="#EFF6FF" stroke="#1E2A3A" strokeWidth="2.5" />
          <Line x1="22" y1="48" x2="22" y2="20" stroke="#92400E" strokeWidth="3.5" strokeLinecap="round" />
          <Line x1="30" y1="48" x2="30" y2="20" stroke="#92400E" strokeWidth="3.5" strokeLinecap="round" />
          <Line x1="38" y1="48" x2="38" y2="20" stroke="#92400E" strokeWidth="3.5" strokeLinecap="round" />
          <Line x1="20" y1="19" x2="40" y2="19" stroke="#F59E0B" strokeWidth="3.5" strokeLinecap="round" />
          <Circle cx="46" cy="40" r="6" fill="#DC2626" stroke="#1E2A3A" strokeWidth="2" />
          <Line x1="16" y1="46" x2="40" y2="26" stroke="#D97706" strokeWidth="5.5" strokeLinecap="round" opacity="0.25" />
        </G>
      )}
      {id === 'bullseye_battle' && (
        <G>
          <Circle cx="32" cy="32" r="24" fill="#FFFFFF" stroke="#1E2A3A" strokeWidth="2.5" />
          <Circle cx="32" cy="32" r="18" fill="#EF4444" stroke="#1E2A3A" strokeWidth="1.5" />
          <Circle cx="32" cy="32" r="12" fill="#FFFFFF" />
          <Circle cx="32" cy="32" r="6.5" fill="#FFBE0B" stroke="#1E2A3A" strokeWidth="1.5" />
          <Line x1="52" y1="12" x2="34" y2="30" stroke="#1E2A3A" strokeWidth="3.5" strokeLinecap="round" />
          <Circle cx="32" cy="32" r="2.2" fill="#1E2A3A" />
        </G>
      )}
      {id === 'diamond_heist' && (
        <G>
          <Rect x="6" y="8" width="52" height="48" rx="12" fill="#0F172A" stroke="#1E2A3A" strokeWidth="2.5" />
          <Path d="M32 15 L48 28 L32 49 L16 28 Z" fill="#22D3EE" stroke="#FFFFFF" strokeWidth="2.4" />
          <Path d="M16 28 L48 28" stroke="#FFFFFF" strokeWidth="1.8" opacity="0.8" />
          <Path d="M24 15 L32 49 L40 15" fill="none" stroke="#FFFFFF" strokeWidth="1.5" opacity="0.6" />
        </G>
      )}
      {id === 'cops_vs_robbers' && (
        <G>
          <Rect x="6" y="8" width="52" height="48" rx="12" fill="#0F172A" stroke="#1E2A3A" strokeWidth="2.5" />
          <Path d="M18 38 L46 14 L52 38 Z" fill="#FEF08A" opacity="0.65" />
          <Circle cx="18" cy="38" r="7" fill="#2E86FF" stroke="#FFFFFF" strokeWidth="2" />
          <Circle cx="44" cy="27" r="6" fill="#FF5A5F" stroke="#1E2A3A" strokeWidth="2" />
        </G>
      )}
      {id === 'mini_golf' && (
        <G>
          <Rect x="6" y="8" width="52" height="48" rx="12" fill="#65A30D" stroke="#1E2A3A" strokeWidth="2.5" />
          <Circle cx="36" cy="40" r="6.5" fill="#1E2A3A" />
          <Line x1="36" y1="40" x2="36" y2="14" stroke="#FFFFFF" strokeWidth="2.5" strokeLinecap="round" />
          <Path d="M36 14 L50 20 L36 26 Z" fill="#FF5A5F" stroke="#1E2A3A" strokeWidth="1.8" />
          <Circle cx="18" cy="42" r="5" fill="#FFFFFF" stroke="#1E2A3A" strokeWidth="2" />
        </G>
      )}
      {id === 'tower_trouble' && (
        <G>
          <Rect x="6" y="6" width="52" height="52" rx="12" fill="#FFFBEB" stroke="#1E2A3A" strokeWidth="2.5" />
          <Rect x="12" y="44" width="40" height="8" rx="3" fill="#475569" stroke="#1E2A3A" strokeWidth="2" />
          <Rect x="18" y="34" width="28" height="9" rx="2.5" fill="#FF5A5F" stroke="#1E2A3A" strokeWidth="2" />
          <Rect x="22" y="24" width="24" height="9" rx="2.5" fill="#2E86FF" stroke="#1E2A3A" strokeWidth="2" />
          <Rect x="20" y="14" width="22" height="9" rx="2.5" fill="#FFBE0B" stroke="#1E2A3A" strokeWidth="2" />
        </G>
      )}
      {id === 'spin_clash' && (
        <G>
          <Circle cx="32" cy="32" r="24" fill="#EDE9FE" stroke="#1E2A3A" strokeWidth="2.5" />
          <Circle cx="32" cy="32" r="18" fill="none" stroke="#7C3AED" strokeWidth="2" strokeDasharray="5 4" />
          <Circle cx="32" cy="32" r="11" fill="#FF5A5F" stroke="#1E2A3A" strokeWidth="2.2" />
          <Path d="M22 32 L42 32 M32 22 L32 42" stroke="#FFFFFF" strokeWidth="2.4" strokeLinecap="round" />
          <Circle cx="32" cy="32" r="3.5" fill="#FFBE0B" stroke="#1E2A3A" strokeWidth="1.5" />
        </G>
      )}
      {id === 'target_frenzy' && (
        <G>
          <Rect x="6" y="8" width="52" height="48" rx="12" fill="#FFF1F2" stroke="#1E2A3A" strokeWidth="2.5" />
          <Circle cx="24" cy="34" r="13" fill="#EF4444" stroke="#1E2A3A" strokeWidth="2" />
          <Circle cx="24" cy="34" r="7" fill="#FFFFFF" />
          <Circle cx="24" cy="34" r="3" fill="#EF4444" />
          <Circle cx="44" cy="21" r="8" fill="#FFBE0B" stroke="#1E2A3A" strokeWidth="2" />
          <SvgText x="44" y="25" fontSize="10" fontWeight="900" fill="#1E2A3A" textAnchor="middle">★</SvgText>
        </G>
      )}
      {id === 'stone_paper_scissors' && (
        <G>
          <Rect x="6" y="8" width="52" height="48" rx="12" fill="#FFF7ED" stroke="#1E2A3A" strokeWidth="2.5" />
          <Circle cx="20" cy="34" r="9.5" fill="#94A3B8" stroke="#1E2A3A" strokeWidth="2.2" />
          <Rect x="27" y="16" width="15" height="20" rx="3" fill="#FFFFFF" stroke="#1E2A3A" strokeWidth="2.2" />
          <Line x1="39" y1="36" x2="50" y2="25" stroke="#EF4444" strokeWidth="3" strokeLinecap="round" />
          <Line x1="39" y1="25" x2="50" y2="36" stroke="#EF4444" strokeWidth="3" strokeLinecap="round" />
          <Circle cx="40" cy="40" r="3.5" fill="#2E86FF" stroke="#1E2A3A" strokeWidth="1.5" />
          <Circle cx="48" cy="40" r="3.5" fill="#2E86FF" stroke="#1E2A3A" strokeWidth="1.5" />
        </G>
      )}
      {id === 'flappy_challenge' && (
        <G>
          <Rect x="6" y="8" width="52" height="48" rx="12" fill="#7DD3FC" stroke="#1E2A3A" strokeWidth="2.5" />
          <Rect x="38" y="8" width="12" height="16" fill="#22C55E" stroke="#1E2A3A" strokeWidth="2" />
          <Rect x="38" y="40" width="12" height="16" fill="#22C55E" stroke="#1E2A3A" strokeWidth="2" />
          <Circle cx="23" cy="32" r="9" fill="#FF5A5F" stroke="#1E2A3A" strokeWidth="2.2" />
          <Circle cx="27" cy="29" r="2.6" fill="#FFFFFF" />
          <Circle cx="28" cy="29" r="1.2" fill="#1E2A3A" />
          <Path d="M31 32 L36 34 L31 36 Z" fill="#FFBE0B" stroke="#1E2A3A" strokeWidth="1.2" />
        </G>
      )}
    </Svg>
  );
}
