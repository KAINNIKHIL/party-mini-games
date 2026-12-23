import { Platform } from 'react-native';
import * as Haptics from 'expo-haptics';

export function tapHaptic(style: 'light' | 'medium' | 'heavy' = 'light'): void {
  if (Platform.OS === 'web') return;
  try {
    const map = {
      light: Haptics.ImpactFeedbackStyle.Light,
      medium: Haptics.ImpactFeedbackStyle.Medium,
      heavy: Haptics.ImpactFeedbackStyle.Heavy,
    };
    void Haptics.impactAsync(map[style]);
  } catch {
    // Ignore unsupported platforms
  }
}

export function successHaptic(): void {
  if (Platform.OS === 'web') return;
  try {
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
  } catch {
    // Ignore unsupported platforms
  }
}

export function errorHaptic(): void {
  if (Platform.OS === 'web') return;
  try {
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
  } catch {
    // Ignore unsupported platforms
  }
}

let sharedAudioCtx: AudioContext | null = null;

/**
 * Lightweight optional Web Audio tone synthesizer (zero extra dependencies).
 * Falls back cleanly to haptics on Android/iOS where AudioContext is unavailable.
 */
export function playCueTone(
  freqHz: number,
  durationMs = 170,
  type: 'sine' | 'triangle' | 'sawtooth' = 'sine'
): void {
  if (Platform.OS !== 'web') return;
  try {
    const AudioCtor =
      (globalThis as unknown as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext })
        .AudioContext ||
      (globalThis as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtor) return;
    if (!sharedAudioCtx) {
      sharedAudioCtx = new AudioCtor();
    }
    if (sharedAudioCtx.state === 'suspended') {
      void sharedAudioCtx.resume();
    }
    const now = sharedAudioCtx.currentTime;
    const osc = sharedAudioCtx.createOscillator();
    const gain = sharedAudioCtx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freqHz, now);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.exponentialRampToValueAtTime(0.14, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.001, now + durationMs / 1000);
    osc.connect(gain);
    gain.connect(sharedAudioCtx.destination);
    osc.start(now);
    osc.stop(now + durationMs / 1000 + 0.02);
  } catch {
    // Ignore audio errors when blocked by browser autoplay policy
  }
}
