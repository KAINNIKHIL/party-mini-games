import React, { useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { OnlineRoomState } from '../types';
import { detectDefaultServerUrl, isRemoteSecureUrl } from '../config/serverConfig';
import { getGameMeta } from '../games/registry';
import { PLAYERS, THEME } from '../theme';
import { ArcadeButton } from './ArcadeButton';

interface Props {
  visible: boolean;
  room: OnlineRoomState;
  defaultName: string;
  onClose: () => void;
  onCreateRoom: (serverUrl: string, name: string) => void;
  onJoinRoom: (serverUrl: string, code: string, name: string) => void;
  onRetry?: (edits: { serverUrl: string; name: string; roomCode: string }) => void;
  onCancel?: () => void;
  onLeaveRoom: () => void;
  onPickGameFromRoom: () => void;
}

const DEFAULT_URL = detectDefaultServerUrl();

export function OnlineModal({
  visible,
  room,
  defaultName,
  onClose,
  onCreateRoom,
  onJoinRoom,
  onRetry,
  onCancel,
  onLeaveRoom,
  onPickGameFromRoom,
}: Props) {
  const [serverUrl, setServerUrl] = useState(DEFAULT_URL);
  const [playerName, setPlayerName] = useState(defaultName);
  const [roomCodeInput, setRoomCodeInput] = useState('');

  const inLobby = room.connected && room.roomCode.length > 0;
  const isConnecting = room.status === 'connecting' || room.status === 'waking';
  const isRemote = isRemoteSecureUrl(serverUrl);

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View style={styles.sheet}>
          <View style={styles.header}>
            <Text style={styles.title}>🌐 Online Room</Text>
            <ArcadeButton
              label="✕"
              onPress={onClose}
              small
              color="#FFFFFF"
              darkColor="#CBD5E1"
            />
          </View>

          <ScrollView contentContainerStyle={{ gap: 12 }}>
            {!inLobby && isConnecting ? (
              <View style={styles.loadingCard}>
                <ActivityIndicator size="large" color="#2E86FF" />
                <Text style={styles.loadingTitle}>
                  {room.status === 'waking' ? 'Waking up server...' : 'Connecting to server...'}
                </Text>
                <Text style={styles.loadingSub}>
                  {room.connectionMessage || 'Please wait a moment.'}
                </Text>
                {typeof room.connectElapsedSec === 'number' && room.connectElapsedSec > 0 ? (
                  <Text style={styles.loadingMeta}>
                    {room.connectElapsedSec}s elapsed
                    {room.retryAttempt && room.retryAttempt > 1
                      ? ` · Attempt ${room.retryAttempt}`
                      : ''}
                  </Text>
                ) : null}
                {onCancel && (
                  <ArcadeButton
                    label="CANCEL"
                    onPress={onCancel}
                    color="#FFFFFF"
                    darkColor="#CBD5E1"
                    textColor={THEME.inkSoft}
                    small
                    style={{ marginTop: 6, minWidth: 120 }}
                  />
                )}
              </View>
            ) : !inLobby ? (
              <>
                <Text style={styles.helper}>
                  {isRemote
                    ? 'Connected over the internet. If the free server was sleeping, the first connection may take 30–50 seconds to wake up.'
                    : 'Local play: run `npm run server` on your PC and keep both devices on the same Wi-Fi using port 8787.'}
                </Text>

                <View>
                  <Text style={styles.label}>Your Name</Text>
                  <TextInput
                    value={playerName}
                    onChangeText={setPlayerName}
                    placeholder="Player"
                    maxLength={14}
                    style={styles.input}
                    placeholderTextColor="#94A3B8"
                  />
                </View>

                <View>
                  <Text style={styles.label}>Room Server URL</Text>
                  <TextInput
                    value={serverUrl}
                    onChangeText={setServerUrl}
                    autoCapitalize="none"
                    autoCorrect={false}
                    placeholder="wss://party-mini-games-cixf.onrender.com"
                    style={styles.input}
                    placeholderTextColor="#94A3B8"
                  />
                </View>

                {room.error ? (
                  <View style={styles.errorBox}>
                    <Text style={styles.errorTxt}>{room.error}</Text>
                    {onRetry &&
                      room.canRetry === true &&
                      room.errorCode !== 'ROOM_NOT_FOUND' &&
                      room.errorCode !== 'ROOM_FULL' &&
                      room.errorCode !== 'RESUME_FAILED' && (
                        <ArcadeButton
                          label={room.errorCode === 'RECONNECT_TIMEOUT' ? 'RETRY RESUME' : 'RETRY'}
                          onPress={() =>
                            onRetry({
                              serverUrl: serverUrl.trim(),
                              name: playerName.trim(),
                              roomCode: roomCodeInput.trim(),
                            })
                          }
                          color="#FF5A5F"
                          darkColor="#C9363B"
                          textColor="#FFFFFF"
                          small
                          style={{ marginTop: 8, alignSelf: 'flex-start' }}
                        />
                      )}
                  </View>
                ) : null}

                <ArcadeButton
                  label="CREATE NEW ROOM"
                  onPress={() => onCreateRoom(serverUrl.trim(), playerName.trim() || 'Host')}
                  color="#22C55E"
                  darkColor="#158C41"
                  textColor="#FFFFFF"
                  disabled={isConnecting}
                />

                <View style={styles.dividerRow}>
                  <View style={styles.divider} />
                  <Text style={styles.dividerTxt}>OR JOIN</Text>
                  <View style={styles.divider} />
                </View>

                <View style={styles.joinRow}>
                  <TextInput
                    value={roomCodeInput}
                    onChangeText={(t) => setRoomCodeInput(t.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4))}
                    placeholder="ABCD"
                    autoCapitalize="characters"
                    style={[styles.input, styles.codeInput]}
                    placeholderTextColor="#94A3B8"
                  />
                  <ArcadeButton
                    label="JOIN"
                    onPress={() =>
                      onJoinRoom(
                        serverUrl.trim(),
                        roomCodeInput.trim(),
                        playerName.trim() || 'Guest'
                      )
                    }
                    color="#2E86FF"
                    darkColor="#195FC2"
                    textColor="#FFFFFF"
                    disabled={roomCodeInput.trim().length < 4 || isConnecting}
                    style={{ minWidth: 100 }}
                  />
                </View>
              </>
            ) : (
              <>
                <View style={styles.codeBanner}>
                  <Text style={styles.codeCaption}>ROOM CODE</Text>
                  <Text style={styles.codeBig}>{room.roomCode}</Text>
                  <Text style={styles.codeSub}>
                    {room.players.length}/4 Players Connected
                    {room.latencyMs ? ` · ${room.latencyMs}ms` : ''}
                  </Text>
                </View>

                <View style={styles.memberList}>
                  {room.players.map((p) => {
                    const pal = PLAYERS[p.playerId];
                    return (
                      <View
                        key={p.clientId}
                        style={[styles.memberRow, { backgroundColor: pal.light, borderColor: pal.main }]}
                      >
                        <View style={[styles.memberBadge, { backgroundColor: pal.main }]}>
                          <Text style={[styles.memberBadgeTxt, { color: pal.text }]}>{pal.short}</Text>
                        </View>
                        <Text style={styles.memberName}>
                          {p.name}
                          {p.clientId === room.selfClientId ? ' (You)' : ''}
                          {p.connected === false ? ' · reconnecting' : ''}
                        </Text>
                        {p.isHost && (
                          <View style={styles.hostPill}>
                            <Text style={styles.hostTxt}>HOST</Text>
                          </View>
                        )}
                      </View>
                    );
                  })}
                </View>

                {room.isHost ? (
                  <ArcadeButton
                    label="PICK A MINI-GAME"
                    onPress={() => {
                      onPickGameFromRoom();
                      onClose();
                    }}
                    color="#FFBE0B"
                    darkColor="#C99200"
                    textColor={THEME.ink}
                  />
                ) : (
                  <View style={styles.waitBox}>
                    {room.selectedGame ? (
                      <Text style={styles.selectedTxt}>
                        Host selected: {getGameMeta(room.selectedGame).title}
                      </Text>
                    ) : null}
                    <Text style={styles.waitTxt}>
                      Waiting for host to start the mini-game...
                    </Text>
                  </View>
                )}

                <ArcadeButton
                  label="LEAVE ROOM"
                  onPress={onLeaveRoom}
                  color="#FFFFFF"
                  darkColor="#CBD5E1"
                  textColor={THEME.danger}
                  small
                />
              </>
            )}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(30,42,58,0.58)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 18,
  },
  sheet: {
    width: '100%',
    maxWidth: 420,
    maxHeight: '88%',
    backgroundColor: THEME.bg,
    borderRadius: 26,
    borderWidth: 3.5,
    borderColor: THEME.border,
    padding: 18,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  title: {
    fontSize: 22,
    fontWeight: '900',
    color: THEME.ink,
  },
  helper: {
    fontSize: 13,
    lineHeight: 19,
    color: THEME.inkSoft,
    fontWeight: '600',
  },
  label: {
    fontSize: 12,
    fontWeight: '900',
    color: THEME.ink,
    marginBottom: 4,
    textTransform: 'uppercase',
  },
  input: {
    backgroundColor: '#FFFFFF',
    borderWidth: 2.5,
    borderColor: THEME.border,
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
    fontWeight: '800',
    color: THEME.ink,
  },
  codeInput: {
    flex: 1,
    textAlign: 'center',
    letterSpacing: 6,
    fontSize: 20,
  },
  joinRow: {
    flexDirection: 'row',
    gap: 10,
    alignItems: 'center',
  },
  dividerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginVertical: 2,
  },
  divider: {
    flex: 1,
    height: 2,
    backgroundColor: '#CBD5E1',
  },
  dividerTxt: {
    fontSize: 11,
    fontWeight: '900',
    color: THEME.inkMuted,
  },
  errorBox: {
    backgroundColor: '#FFE3E4',
    borderWidth: 2,
    borderColor: '#FF5A5F',
    borderRadius: 12,
    padding: 10,
  },
  errorTxt: {
    fontSize: 12,
    fontWeight: '800',
    color: '#B91C1C',
  },
  codeBanner: {
    backgroundColor: '#FFFFFF',
    borderWidth: 3,
    borderColor: THEME.border,
    borderRadius: 18,
    paddingVertical: 14,
    alignItems: 'center',
  },
  codeCaption: {
    fontSize: 11,
    fontWeight: '900',
    color: THEME.inkMuted,
    letterSpacing: 1.5,
  },
  codeBig: {
    fontSize: 38,
    fontWeight: '900',
    color: '#2E86FF',
    letterSpacing: 8,
    marginVertical: 2,
  },
  codeSub: {
    fontSize: 13,
    fontWeight: '800',
    color: THEME.inkSoft,
  },
  memberList: {
    gap: 8,
  },
  memberRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 2.5,
    borderRadius: 14,
    paddingVertical: 8,
    paddingHorizontal: 10,
    gap: 10,
  },
  memberBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
    borderWidth: 1.5,
    borderColor: THEME.border,
  },
  memberBadgeTxt: {
    fontSize: 12,
    fontWeight: '900',
  },
  memberName: {
    flex: 1,
    fontSize: 15,
    fontWeight: '800',
    color: THEME.ink,
  },
  hostPill: {
    backgroundColor: '#FFBE0B',
    borderRadius: 8,
    borderWidth: 1.5,
    borderColor: THEME.border,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  hostTxt: {
    fontSize: 10,
    fontWeight: '900',
    color: THEME.ink,
  },
  waitBox: {
    alignItems: 'center',
    gap: 3,
    paddingVertical: 6,
  },
  selectedTxt: {
    textAlign: 'center',
    fontWeight: '900',
    fontSize: 13,
    color: '#195FC2',
  },
  waitTxt: {
    textAlign: 'center',
    fontWeight: '800',
    color: THEME.inkSoft,
    paddingVertical: 4,
  },
  loadingCard: {
    backgroundColor: '#FFFFFF',
    borderWidth: 3,
    borderColor: THEME.border,
    borderRadius: 18,
    paddingVertical: 24,
    paddingHorizontal: 18,
    alignItems: 'center',
    gap: 8,
  },
  loadingTitle: {
    fontSize: 18,
    fontWeight: '900',
    color: THEME.ink,
    marginTop: 4,
  },
  loadingSub: {
    fontSize: 13,
    lineHeight: 19,
    fontWeight: '700',
    color: THEME.inkSoft,
    textAlign: 'center',
  },
  loadingMeta: {
    fontSize: 11,
    fontWeight: '800',
    color: THEME.inkMuted,
  },
});
