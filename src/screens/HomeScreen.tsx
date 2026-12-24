import React from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { GAMES } from '../games/registry';
import { GameId, OnlineRoomState, PlayerSlot } from '../types';
import { PLAYERS, THEME } from '../theme';
import { GameIconSvg } from '../components/GameIconSvg';
import { ArcadeButton } from '../components/ArcadeButton';
import { HomeBannerAd } from '../components/HomeBannerAd';
import { tapHaptic } from '../components/SoundFeedback';

interface Props {
  playerCount: number;
  players: PlayerSlot[];
  onlineRoom: OnlineRoomState;
  onSetPlayerCount: (count: number) => void;
  onToggleBot: (playerId: number) => void;
  onSelectGame: (gameId: GameId) => void;
  onOpenOnline: () => void;
  onResetScores: () => void;
  onRandomGame: () => void;
}

export function HomeScreen({
  playerCount,
  players,
  onlineRoom,
  onSetPlayerCount,
  onToggleBot,
  onSelectGame,
  onOpenOnline,
  onResetScores,
  onRandomGame,
}: Props) {
  const hasScores = players.some((p) => p.tournamentScore > 0);
  const inOnlineRoom = onlineRoom.connected && onlineRoom.roomCode.length > 0;

  return (
    <View style={styles.screen}>
      <ScrollView
        style={styles.root}
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
      >
      {/* Hero Banner */}
      <View style={styles.hero}>
        <View style={styles.heroTopRow}>
          <View style={styles.logoWrap}>
            <View style={styles.logoBadgeRow}>
              {[0, 1, 2, 3].map((i) => (
                <View
                  key={i}
                  style={[styles.logoDot, { backgroundColor: PLAYERS[i].main }]}
                />
              ))}
            </View>
            <Text style={styles.brandTitle}>PartyBox</Text>
            <Text style={styles.brandSub}>2 · 3 · 4 PLAYER MINI-GAMES</Text>
          </View>
          <ArcadeButton
            label={inOnlineRoom ? `🌐 ${onlineRoom.roomCode}` : '🌐 ONLINE'}
            onPress={onOpenOnline}
            color={inOnlineRoom ? '#22C55E' : '#2E86FF'}
            darkColor={inOnlineRoom ? '#158C41' : '#195FC2'}
            textColor="#FFFFFF"
            small
          />
        </View>

        {/* Player count strip */}
        {!inOnlineRoom ? (
          <View style={styles.setupCard}>
            <View style={styles.countRow}>
              <Text style={styles.setupLabel}>PLAYERS</Text>
              <View style={styles.pills}>
                {[2, 3, 4].map((cnt) => {
                  const active = playerCount === cnt;
                  return (
                    <Pressable
                      key={cnt}
                      onPress={() => {
                        tapHaptic('light');
                        onSetPlayerCount(cnt);
                      }}
                      style={[
                        styles.countPill,
                        active && styles.countPillActive,
                      ]}
                    >
                      <Text
                        style={[
                          styles.countPillTxt,
                          active && styles.countPillTxtActive,
                        ]}
                      >
                        {cnt}P
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>

            <View style={styles.slotStrip}>
              {players.slice(0, playerCount).map((slot) => {
                const pal = PLAYERS[slot.id];
                const humanCount = players.slice(0, playerCount).filter((s) => !s.isBot).length;
                const isLastHuman = !slot.isBot && humanCount <= 1;
                return (
                  <Pressable
                    key={slot.id}
                    onPress={() => {
                      tapHaptic('light');
                      onToggleBot(slot.id);
                    }}
                    style={[
                      styles.slotChip,
                      {
                        backgroundColor: pal.light,
                        borderColor: pal.main,
                      },
                    ]}
                  >
                    <View style={[styles.slotNum, { backgroundColor: pal.main }]}>
                      <Text style={[styles.slotNumTxt, { color: pal.text }]}>
                        {pal.short}
                      </Text>
                    </View>
                    <Text style={styles.slotRole}>
                      {slot.isBot ? 'BOT' : isLastHuman ? 'YOU ★' : 'YOU'}
                    </Text>
                    {slot.tournamentScore > 0 && (
                      <Text style={styles.slotCup}>★{slot.tournamentScore}</Text>
                    )}
                  </Pressable>
                );
              })}
            </View>
            <Text style={styles.tipText}>
              At least 1 player stays Human — tap others to switch Human / AI Bot
            </Text>
          </View>
        ) : (
          <View style={styles.onlineBanner}>
            <Text style={styles.onlineBannerTxt}>
              {onlineRoom.isHost
                ? `Hosting Room ${onlineRoom.roomCode} (${onlineRoom.players.length}/4 joined) — Tap a game to play!`
                : `Joined Room ${onlineRoom.roomCode} — Waiting for host to pick a game`}
            </Text>
          </View>
        )}

        {/* Quick Tournament Actions */}
        <View style={styles.quickActions}>
          <ArcadeButton
            label="🎲 RANDOM GAME"
            onPress={onRandomGame}
            color="#FFBE0B"
            darkColor="#C99200"
            textColor={THEME.ink}
            small
            style={{ flex: 1 }}
            disabled={inOnlineRoom && !onlineRoom.isHost}
          />
          {hasScores && (
            <ArcadeButton
              label="RESET CUPS"
              onPress={onResetScores}
              color="#FFFFFF"
              darkColor="#CBD5E1"
              textColor={THEME.inkSoft}
              small
            />
          )}
        </View>
      </View>

      {/* Games Grid */}
      <Text style={styles.sectionTitle}>ALL {GAMES.length} MINI-GAMES</Text>
      <View style={styles.grid}>
        {GAMES.map((game) => {
          const activeCount = inOnlineRoom ? onlineRoom.players.length : playerCount;
          const tttUnavailable = game.id === 'classic_board' && activeCount > 2;
          const tugUnavailable = game.id === 'tug_masters' && activeCount === 3;
          const disabled = (inOnlineRoom && !onlineRoom.isHost) || tugUnavailable;
          return (
            <Pressable
              key={game.id}
              disabled={disabled}
              onPress={() => {
                if (tugUnavailable) return;
                tapHaptic('medium');
                onSelectGame(game.id);
              }}
              style={({ pressed }) => [
                styles.gameCard,
                {
                  backgroundColor: tugUnavailable ? '#F1F5F9' : game.bgTint,
                  borderColor: tugUnavailable ? '#94A3B8' : THEME.border,
                  borderBottomColor: tugUnavailable ? '#94A3B8' : game.darkColor,
                  borderBottomWidth: pressed ? 2 : 6,
                  transform: [{ translateY: pressed ? 3 : 0 }],
                  opacity: disabled ? 0.62 : 1,
                },
              ]}
            >
              <View style={[styles.iconFrame, { borderColor: tugUnavailable ? '#94A3B8' : game.color }]}>
                <GameIconSvg id={game.id} size={58} />
              </View>
              <Text style={styles.cardTitle} numberOfLines={1}>
                {game.title}
              </Text>
              <Text style={styles.cardDesc} numberOfLines={2}>
                {tugUnavailable
                  ? 'Needs equal teams: 2P (1v1) or 4P (2v2)'
                  : tttUnavailable
                  ? 'Memory Match only · TTT is 2P only'
                  : game.tagline}
              </Text>
              {tugUnavailable && (
                <View style={styles.tttDisabledPill}>
                  <Text style={styles.tttDisabledTxt}>NO 3P · 2P / 4P</Text>
                </View>
              )}
              {tttUnavailable && (
                <View style={styles.tttDisabledPill}>
                  <Text style={styles.tttDisabledTxt}>TTT OFF ({activeCount}P)</Text>
                </View>
              )}
              <View
                style={[
                  styles.playTag,
                  { backgroundColor: tugUnavailable ? '#94A3B8' : game.color },
                ]}
              >
                <Text style={styles.playTagTxt}>
                  {tugUnavailable ? '2P / 4P' : 'PLAY'}
                </Text>
              </View>
            </Pressable>
          );
        })}
      </View>
      </ScrollView>
      <HomeBannerAd />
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
    paddingBottom: 24,
    maxWidth: 680,
    width: '100%',
    alignSelf: 'center',
  },
  hero: {
    marginBottom: 18,
    gap: 12,
  },
  heroTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
  },
  logoWrap: {
    flex: 1,
  },
  logoBadgeRow: {
    flexDirection: 'row',
    gap: 5,
    marginBottom: 4,
  },
  logoDot: {
    width: 12,
    height: 12,
    borderRadius: 6,
    borderWidth: 2,
    borderColor: THEME.border,
  },
  brandTitle: {
    fontSize: 34,
    fontWeight: '900',
    color: THEME.ink,
    letterSpacing: -0.5,
  },
  brandSub: {
    fontSize: 11,
    fontWeight: '900',
    color: THEME.inkSoft,
    letterSpacing: 1.4,
    marginTop: 1,
  },
  setupCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 22,
    borderWidth: 3,
    borderColor: THEME.border,
    padding: 12,
    gap: 10,
  },
  countRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  setupLabel: {
    fontSize: 12,
    fontWeight: '900',
    color: THEME.inkMuted,
    letterSpacing: 1,
  },
  pills: {
    flexDirection: 'row',
    gap: 6,
  },
  countPill: {
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 99,
    borderWidth: 2.2,
    borderColor: '#CBD5E1',
    backgroundColor: '#F8FAFC',
  },
  countPillActive: {
    backgroundColor: THEME.ink,
    borderColor: THEME.ink,
  },
  countPillTxt: {
    fontWeight: '900',
    fontSize: 13,
    color: THEME.inkSoft,
  },
  countPillTxtActive: {
    color: '#FFFFFF',
  },
  slotStrip: {
    flexDirection: 'row',
    gap: 8,
    flexWrap: 'wrap',
  },
  slotChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderWidth: 2.2,
    borderRadius: 12,
    paddingVertical: 5,
    paddingHorizontal: 7,
    flex: 1,
    minWidth: 72,
    justifyContent: 'center',
  },
  slotNum: {
    paddingHorizontal: 5,
    paddingVertical: 2,
    borderRadius: 6,
    borderWidth: 1.2,
    borderColor: THEME.border,
  },
  slotNumTxt: {
    fontSize: 10,
    fontWeight: '900',
  },
  slotRole: {
    fontSize: 11,
    fontWeight: '900',
    color: THEME.ink,
  },
  slotCup: {
    fontSize: 11,
    fontWeight: '900',
    color: '#B45309',
  },
  tipText: {
    fontSize: 11,
    fontWeight: '700',
    color: THEME.inkMuted,
    textAlign: 'center',
  },
  onlineBanner: {
    backgroundColor: '#D9FBE5',
    borderWidth: 2.5,
    borderColor: '#158C41',
    borderRadius: 16,
    padding: 12,
  },
  onlineBannerTxt: {
    color: '#14532D',
    fontWeight: '900',
    fontSize: 13,
    textAlign: 'center',
  },
  quickActions: {
    flexDirection: 'row',
    gap: 8,
  },
  sectionTitle: {
    fontSize: 13,
    fontWeight: '900',
    color: THEME.inkSoft,
    letterSpacing: 1.2,
    marginBottom: 10,
    marginLeft: 2,
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    gap: 12,
  },
  gameCard: {
    width: '48%',
    borderWidth: 3,
    borderRadius: 22,
    padding: 12,
    alignItems: 'center',
  },
  iconFrame: {
    width: 74,
    height: 74,
    borderRadius: 20,
    backgroundColor: '#FFFFFF',
    borderWidth: 2.5,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 8,
  },
  cardTitle: {
    fontSize: 15,
    fontWeight: '900',
    color: THEME.ink,
    textAlign: 'center',
  },
  cardDesc: {
    fontSize: 11,
    fontWeight: '700',
    color: THEME.inkSoft,
    textAlign: 'center',
    marginTop: 2,
    minHeight: 30,
  },
  playTag: {
    marginTop: 8,
    paddingHorizontal: 18,
    paddingVertical: 5,
    borderRadius: 99,
    borderWidth: 2,
    borderColor: THEME.border,
  },
  playTagTxt: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '900',
    letterSpacing: 1,
  },
  tttDisabledPill: {
    marginTop: 4,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 99,
    backgroundColor: '#E2E8F0',
    borderWidth: 1.5,
    borderColor: '#94A3B8',
  },
  tttDisabledTxt: {
    fontSize: 9,
    fontWeight: '900',
    color: '#475569',
    letterSpacing: 0.5,
  },
});
