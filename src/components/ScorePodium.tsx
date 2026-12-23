import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { PlayerSlot, RoundResult } from '../types';
import { PLAYERS, THEME } from '../theme';
import { ArcadeButton } from './ArcadeButton';

interface Props {
  result: RoundResult;
  players: PlayerSlot[];
  gameTitle: string;
  isOnlineGuest?: boolean;
  onPlayAgain: () => void;
  onHome: () => void;
}

export function ScorePodium({
  result,
  players,
  gameTitle,
  isOnlineGuest = false,
  onPlayAgain,
  onHome,
}: Props) {
  const winnersText =
    result.winnerIds.length === 1
      ? `${PLAYERS[result.winnerIds[0]].short} ${players[result.winnerIds[0]].name} Wins!`
      : `Tie! ${result.winnerIds.map((id) => PLAYERS[id].short).join(' & ')}`;

  const topColor =
    result.winnerIds.length === 1 ? PLAYERS[result.winnerIds[0]].main : THEME.gold;

  return (
    <View style={styles.overlay}>
      <View style={styles.card}>
        <View style={[styles.ribbon, { backgroundColor: topColor }]}>
          <Text style={styles.trophy}>🏆</Text>
          <Text style={styles.winnerTitle}>{winnersText}</Text>
          <Text style={styles.sub}>{gameTitle} · {result.summary}</Text>
        </View>

        <View style={styles.rows}>
          {result.rankings.map((id, idx) => {
            const pal = PLAYERS[id];
            const slot = players[id];
            const isWin = result.winnerIds.includes(id);
            return (
              <View
                key={id}
                style={[
                  styles.row,
                  { backgroundColor: isWin ? pal.light : '#F8FAFC', borderColor: isWin ? pal.main : '#E2E8F0' },
                ]}
              >
                <Text style={styles.rank}>
                  {idx === 0 ? '🥇' : idx === 1 ? '🥈' : idx === 2 ? '🥉' : `${idx + 1}.`}
                </Text>
                <View style={[styles.colorBadge, { backgroundColor: pal.main }]}>
                  <Text style={[styles.badgeTxt, { color: pal.text }]}>{pal.short}</Text>
                </View>
                <Text style={styles.name} numberOfLines={1}>
                  {slot.name}{slot.isBot ? ' (Bot)' : ''}
                </Text>
                <Text style={styles.stat}>{result.stats[id]}</Text>
                <View style={styles.cupPill}>
                  <Text style={styles.cupTxt}>★ {slot.tournamentScore}</Text>
                </View>
              </View>
            );
          })}
        </View>

        {!isOnlineGuest ? (
          <View style={{ gap: 8 }}>
            <ArcadeButton
              label="FINISH & GO HOME"
              onPress={onHome}
              color="#22C55E"
              darkColor="#158C41"
              textColor="#FFFFFF"
              style={{ width: '100%' }}
              textStyle={{ fontSize: 17 }}
            />
            <ArcadeButton
              label="REMATCH"
              onPress={onPlayAgain}
              color="#FFFFFF"
              darkColor="#CBD5E1"
              textColor={THEME.ink}
              small
              style={{ width: '100%' }}
            />
          </View>
        ) : (
          <View style={{ gap: 8 }}>
            <Text style={styles.waitingHost}>Match finished! Returning to hub or waiting for host...</Text>
            <ArcadeButton
              label="BACK TO HOME"
              onPress={onHome}
              color="#22C55E"
              darkColor="#158C41"
              textColor="#FFFFFF"
              style={{ width: '100%' }}
            />
          </View>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  overlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: 'rgba(30,42,58,0.62)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 18,
    zIndex: 50,
  },
  card: {
    width: '100%',
    maxWidth: 400,
    backgroundColor: '#FFFFFF',
    borderRadius: 26,
    borderWidth: 3.5,
    borderColor: THEME.border,
    padding: 16,
  },
  ribbon: {
    borderRadius: 18,
    borderWidth: 2.5,
    borderColor: THEME.border,
    paddingVertical: 14,
    paddingHorizontal: 12,
    alignItems: 'center',
    marginBottom: 14,
  },
  trophy: {
    fontSize: 34,
    marginBottom: 2,
  },
  winnerTitle: {
    fontSize: 22,
    fontWeight: '900',
    color: '#FFFFFF',
    textShadowColor: 'rgba(30,42,58,0.45)',
    textShadowOffset: { width: 0, height: 2 },
    textShadowRadius: 0,
  },
  sub: {
    fontSize: 13,
    fontWeight: '800',
    color: 'rgba(255,255,255,0.92)',
    marginTop: 2,
  },
  rows: {
    gap: 8,
    marginBottom: 14,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 2,
    borderRadius: 14,
    paddingVertical: 8,
    paddingHorizontal: 10,
    gap: 8,
  },
  rank: {
    fontSize: 18,
    width: 26,
    textAlign: 'center',
  },
  colorBadge: {
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 8,
    borderWidth: 1.5,
    borderColor: THEME.border,
  },
  badgeTxt: {
    fontSize: 11,
    fontWeight: '900',
  },
  name: {
    flex: 1,
    fontSize: 14,
    fontWeight: '800',
    color: THEME.ink,
  },
  stat: {
    fontSize: 12,
    fontWeight: '700',
    color: THEME.inkSoft,
  },
  cupPill: {
    backgroundColor: '#FFF3C4',
    borderRadius: 99,
    borderWidth: 1.5,
    borderColor: '#D97706',
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  cupTxt: {
    fontSize: 11,
    fontWeight: '900',
    color: '#92400E',
  },
  actions: {
    flexDirection: 'row',
    gap: 10,
  },
  flexBtn: {
    flex: 1,
  },
  waitingHost: {
    textAlign: 'center',
    fontWeight: '800',
    color: THEME.inkSoft,
    paddingVertical: 10,
  },
});
