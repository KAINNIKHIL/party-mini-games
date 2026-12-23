import React from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { BoardVariant, GameMeta, OnlineRoomState, PlayerSlot } from '../types';
import { PLAYERS, THEME } from '../theme';
import { GameIconSvg } from '../components/GameIconSvg';
import { ArcadeButton } from '../components/ArcadeButton';
import { tapHaptic } from '../components/SoundFeedback';

interface Props {
  game: GameMeta;
  playerCount: number;
  players: PlayerSlot[];
  variant: BoardVariant;
  onlineRoom: OnlineRoomState;
  onChangeVariant: (v: BoardVariant) => void;
  onToggleBot: (playerId: number) => void;
  onStart: () => void;
  onBack: () => void;
}

export function LobbyScreen({
  game,
  playerCount,
  players,
  variant,
  onlineRoom,
  onChangeVariant,
  onToggleBot,
  onStart,
  onBack,
}: Props) {
  const inOnline = onlineRoom.connected && onlineRoom.roomCode.length > 0;
  const activeSlots = inOnline
    ? onlineRoom.players.map((p) => ({
        id: p.playerId,
        name: p.name,
        isBot: false,
      }))
    : players.slice(0, playerCount);

  return (
    <ScrollView
      style={styles.root}
      contentContainerStyle={styles.content}
      showsVerticalScrollIndicator={false}
    >
      <View style={styles.topRow}>
        <ArcadeButton
          label="← HUB"
          onPress={onBack}
          color="#FFFFFF"
          darkColor="#CBD5E1"
          textColor={THEME.ink}
          small
        />
        {inOnline && (
          <View style={styles.roomPill}>
            <Text style={styles.roomPillTxt}>ROOM {onlineRoom.roomCode}</Text>
          </View>
        )}
      </View>

      <View style={[styles.card, { backgroundColor: game.bgTint }]}>
        <View style={[styles.iconBig, { borderColor: game.color }]}>
          <GameIconSvg id={game.id} size={96} />
        </View>
        <Text style={styles.title}>{game.title}</Text>
        <Text style={styles.tagline}>{game.tagline}</Text>

        <View style={styles.rulesBox}>
          <Text style={styles.rulesLabel}>HOW TO PLAY</Text>
          <Text style={styles.rulesText}>{game.instructions}</Text>
        </View>

        {game.hasVariants && (
          <View style={styles.variantWrap}>
            <View style={styles.variantRow}>
              {(['tictactoe', 'memory'] as BoardVariant[]).map((v) => {
                const tttDisabled = v === 'tictactoe' && activeSlots.length > 2;
                const active = !tttDisabled && variant === v;
                return (
                  <Pressable
                    key={v}
                    disabled={tttDisabled}
                    onPress={() => {
                      if (tttDisabled) return;
                      tapHaptic('light');
                      onChangeVariant(v);
                    }}
                    style={[
                      styles.variantBtn,
                      active && { backgroundColor: game.color, borderColor: THEME.border },
                      tttDisabled && styles.variantDisabled,
                    ]}
                  >
                    <Text
                      style={[
                        styles.variantTxt,
                        active && { color: '#FFFFFF' },
                        tttDisabled && styles.variantTxtDisabled,
                      ]}
                    >
                      {v === 'tictactoe' ? 'Tic-Tac-Toe' : 'Memory Match'}
                    </Text>
                    {tttDisabled && (
                      <Text style={styles.onlyTwoTxt}>2P ONLY</Text>
                    )}
                  </Pressable>
                );
              })}
            </View>
            {activeSlots.length > 2 && (
              <Text style={styles.tttNotice}>
                Tic-Tac-Toe is unavailable in {activeSlots.length}-player mode. Switch to 2P to play it!
              </Text>
            )}
          </View>
        )}

        <Text style={styles.playersHeading}>PLAYERS ({activeSlots.length})</Text>
        <View style={styles.playersGrid}>
          {activeSlots.map((slot) => {
            const pal = PLAYERS[slot.id];
            const humanCount = activeSlots.filter((s) => !s.isBot).length;
            const isLastHuman = !inOnline && !slot.isBot && humanCount <= 1;
            return (
              <Pressable
                key={slot.id}
                disabled={inOnline}
                onPress={() => {
                  tapHaptic('light');
                  onToggleBot(slot.id);
                }}
                style={[
                  styles.playerTile,
                  { backgroundColor: pal.light, borderColor: pal.main },
                ]}
              >
                <View style={[styles.pBadge, { backgroundColor: pal.main }]}>
                  <Text style={[styles.pBadgeTxt, { color: pal.text }]}>{pal.short}</Text>
                </View>
                <Text style={styles.pName}>{slot.name}</Text>
                <Text style={styles.pType}>
                  {inOnline ? 'ONLINE' : slot.isBot ? 'AI BOT' : isLastHuman ? 'HUMAN ★' : 'HUMAN'}
                </Text>
              </Pressable>
            );
          })}
        </View>

        {!inOnline && (
          <Text style={styles.hint}>At least 1 player stays Human — tap others to toggle Human / AI Bot</Text>
        )}

        {game.id === 'tug_masters' && activeSlots.length === 3 && (
          <Text style={[styles.tttNotice, { width: '100%', marginTop: 10 }]}>
            Tug Masters is disabled in 3-player mode because it requires equal teams: 2 players (1v1) or 4 players (2v2).
          </Text>
        )}

        <ArcadeButton
          label={
            game.id === 'tug_masters' && activeSlots.length === 3
              ? 'UNAVAILABLE IN 3P'
              : inOnline && !onlineRoom.isHost
              ? 'WAITING FOR HOST...'
              : 'PLAY NOW ▶'
          }
          onPress={onStart}
          color={game.id === 'tug_masters' && activeSlots.length === 3 ? '#94A3B8' : '#22C55E'}
          darkColor={game.id === 'tug_masters' && activeSlots.length === 3 ? '#64748B' : '#158C41'}
          textColor="#FFFFFF"
          disabled={(inOnline && !onlineRoom.isHost) || (game.id === 'tug_masters' && activeSlots.length === 3)}
          style={{ width: '100%', marginTop: 14 }}
          textStyle={{ fontSize: 20 }}
        />
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: THEME.bg,
  },
  content: {
    padding: 16,
    maxWidth: 520,
    width: '100%',
    alignSelf: 'center',
  },
  topRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 14,
  },
  roomPill: {
    backgroundColor: '#2E86FF',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 99,
    borderWidth: 2,
    borderColor: THEME.border,
  },
  roomPillTxt: {
    color: '#FFFFFF',
    fontWeight: '900',
    fontSize: 12,
    letterSpacing: 1,
  },
  card: {
    borderWidth: 3.5,
    borderColor: THEME.border,
    borderRadius: 28,
    padding: 20,
    alignItems: 'center',
  },
  iconBig: {
    width: 124,
    height: 124,
    borderRadius: 30,
    backgroundColor: '#FFFFFF',
    borderWidth: 3.5,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 12,
  },
  title: {
    fontSize: 28,
    fontWeight: '900',
    color: THEME.ink,
    textAlign: 'center',
  },
  tagline: {
    fontSize: 14,
    fontWeight: '700',
    color: THEME.inkSoft,
    marginTop: 2,
  },
  rulesBox: {
    width: '100%',
    backgroundColor: '#FFFFFF',
    borderWidth: 2.5,
    borderColor: THEME.border,
    borderRadius: 16,
    padding: 12,
    marginTop: 14,
  },
  rulesLabel: {
    fontSize: 11,
    fontWeight: '900',
    color: THEME.inkMuted,
    letterSpacing: 1,
    marginBottom: 3,
  },
  rulesText: {
    fontSize: 14,
    lineHeight: 20,
    fontWeight: '700',
    color: THEME.ink,
  },
  variantWrap: {
    width: '100%',
    marginTop: 12,
    gap: 6,
  },
  variantRow: {
    flexDirection: 'row',
    gap: 10,
    width: '100%',
  },
  variantBtn: {
    flex: 1,
    backgroundColor: '#FFFFFF',
    borderWidth: 2.5,
    borderColor: '#CBD5E1',
    borderRadius: 14,
    paddingVertical: 10,
    alignItems: 'center',
  },
  variantDisabled: {
    backgroundColor: '#E2E8F0',
    borderColor: '#94A3B8',
    opacity: 0.65,
  },
  variantTxt: {
    fontSize: 14,
    fontWeight: '900',
    color: THEME.ink,
  },
  variantTxtDisabled: {
    color: '#64748B',
    textDecorationLine: 'line-through',
  },
  onlyTwoTxt: {
    fontSize: 9,
    fontWeight: '900',
    color: '#475569',
    marginTop: 2,
    letterSpacing: 0.6,
  },
  tttNotice: {
    fontSize: 11,
    fontWeight: '800',
    color: '#9A3412',
    textAlign: 'center',
    backgroundColor: '#FFEDD5',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  playersHeading: {
    fontSize: 12,
    fontWeight: '900',
    color: THEME.inkSoft,
    letterSpacing: 1,
    alignSelf: 'flex-start',
    marginTop: 14,
    marginBottom: 8,
  },
  playersGrid: {
    width: '100%',
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    gap: 8,
  },
  playerTile: {
    width: '48.5%',
    borderWidth: 2.5,
    borderRadius: 14,
    paddingVertical: 9,
    paddingHorizontal: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  pBadge: {
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 7,
    borderWidth: 1.5,
    borderColor: THEME.border,
  },
  pBadgeTxt: {
    fontSize: 11,
    fontWeight: '900',
  },
  pName: {
    flex: 1,
    fontSize: 13,
    fontWeight: '900',
    color: THEME.ink,
  },
  pType: {
    fontSize: 10,
    fontWeight: '900',
    color: THEME.inkSoft,
  },
  hint: {
    fontSize: 11,
    fontWeight: '700',
    color: THEME.inkMuted,
    marginTop: 8,
  },
});
