import React from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { BoardVariant, GameMeta, OnlineRoomState, PlayerSlot } from '../types';
import {
  getPlayerCountRequirementLabel,
  isPlayerCountSupported,
  supportsOnlineBots,
} from '../games/playerRules';
import { PLAYERS, THEME } from '../theme';
import { GameIconSvg } from '../components/GameIconSvg';
import { ArcadeButton } from '../components/ArcadeButton';
import { HomeBannerAd } from '../components/HomeBannerAd';
import { tapHaptic } from '../components/SoundFeedback';

interface Props {
  game: GameMeta;
  playerCount: number;
  players: PlayerSlot[];
  variant: BoardVariant;
  onlineRoom: OnlineRoomState;
  onChangeVariant: (v: BoardVariant) => void;
  onToggleBot: (playerId: number) => void;
  onAddBot?: (count?: number) => void;
  onRemoveBot?: (clientId?: string) => void;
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
  onAddBot,
  onRemoveBot,
  onStart,
  onBack,
}: Props) {
  const inOnline = onlineRoom.connected && onlineRoom.roomCode.length > 0;
  const activeSlots = inOnline
    ? onlineRoom.players.map((p) => ({
        id: p.playerId,
        clientId: p.clientId,
        name: p.name,
        isBot: Boolean(p.isBot),
        grandTotal: p.grandTotal ?? 0,
      }))
    : players.slice(0, playerCount).map((p) => ({
        id: p.id,
        clientId: undefined,
        name: p.name,
        isBot: p.isBot,
        grandTotal: p.tournamentScore,
      }));
  const countInvalid = inOnline
    ? !isPlayerCountSupported(game.id, activeSlots.length)
    : (game.id === 'tug_masters' ||
        game.id === 'penalty_panic' ||
        game.id === 'mini_football' ||
        game.id === 'mini_cricket' ||
        game.id === 'cops_vs_robbers') &&
      activeSlots.length === 3;
  const botsAllowed = supportsOnlineBots(game.id);

  return (
    <View style={styles.screen}>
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
                <Text style={styles.pName} numberOfLines={1}>{slot.name}</Text>
                <View style={{ alignItems: 'flex-end', gap: 2 }}>
                  <Text style={styles.pType}>
                    {slot.isBot
                      ? 'BOT'
                      : inOnline
                      ? 'HUMAN'
                      : isLastHuman
                      ? 'HUMAN ★'
                      : 'HUMAN'}
                  </Text>
                  <Text style={styles.pScore}>★ {slot.grandTotal}</Text>
                </View>
              </Pressable>
            );
          })}
        </View>

        {!inOnline && (
          <Text style={styles.hint}>At least 1 player stays Human — tap others to toggle Human / AI Bot</Text>
        )}

        {inOnline && onlineRoom.isHost && onlineRoom.status === 'lobby' && (
          <View style={styles.onlineBotControls}>
            {botsAllowed ? (
              <>
                {[1, 2, 3]
                  .filter((n) => n <= 4 - activeSlots.length)
                  .map((n) => (
                    <ArcadeButton
                      key={n}
                      label={`+${n} BOT${n > 1 ? 'S' : ''}`}
                      onPress={() => onAddBot?.(n)}
                      color="#FFFFFF"
                      darkColor="#CBD5E1"
                      textColor="#158C41"
                      small
                    />
                  ))}
                {activeSlots.some((s) => s.isBot) && (
                  <ArcadeButton
                    label="− REMOVE BOT"
                    onPress={() => onRemoveBot?.()}
                    color="#FFE3E4"
                    darkColor="#DC2626"
                    textColor="#991B1B"
                    small
                  />
                )}
              </>
            ) : (
              <Text style={styles.hint}>Bots are unavailable for this game.</Text>
            )}
          </View>
        )}

        {countInvalid && (
          <Text style={[styles.tttNotice, { width: '100%', marginTop: 10 }]}>
            {inOnline
              ? `${game.title}: ${getPlayerCountRequirementLabel(game.id)}. Wait for friends to join or add optional bots.`
              : `${game.title} is disabled in 3-player mode. Switch to 2 players or 4 players for fair turns and teams.`}
          </Text>
        )}

        <ArcadeButton
          label={
            countInvalid
              ? inOnline
                ? `LOCKED · ${getPlayerCountRequirementLabel(game.id).toUpperCase()}`
                : 'UNAVAILABLE IN 3P'
              : inOnline && !onlineRoom.isHost
              ? 'WAITING FOR HOST...'
              : 'PLAY NOW ▶'
          }
          onPress={onStart}
          color={countInvalid ? '#94A3B8' : '#22C55E'}
          darkColor={countInvalid ? '#64748B' : '#158C41'}
          textColor="#FFFFFF"
          disabled={(inOnline && !onlineRoom.isHost) || countInvalid}
          style={{ width: '100%', marginTop: 14 }}
          textStyle={{ fontSize: countInvalid && inOnline ? 14 : 20 }}
        />
      </View>
      </ScrollView>
      {inOnline && <HomeBannerAd position="bottom" />}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: THEME.bg,
  },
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
    fontSize: 9.5,
    fontWeight: '900',
    color: THEME.inkSoft,
  },
  pScore: {
    fontSize: 10.5,
    fontWeight: '900',
    color: '#B45309',
  },
  onlineBotControls: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 10,
    justifyContent: 'center',
    flexWrap: 'wrap',
  },
  hint: {
    fontSize: 11,
    fontWeight: '700',
    color: THEME.inkMuted,
    marginTop: 8,
  },
});
