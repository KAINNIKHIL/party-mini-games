import { NativeModules, Platform } from 'react-native';

/**
 * Resolves the default WebSocket room server URL:
 * 1. EXPO_PUBLIC_WS_SERVER_URL when configured (e.g. wss://partybox-ws.onrender.com)
 * 2. Local LAN / localhost auto-detection for development testing.
 */
export function detectDefaultServerUrl(): string {
  const envUrl = process.env.EXPO_PUBLIC_WS_SERVER_URL?.trim();
  if (envUrl && envUrl.length > 0) {
    return envUrl;
  }
  try {
    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      const host = window.location.hostname || 'localhost';
      return `ws://${host}:8787`;
    }
    const scriptURL: string | undefined = NativeModules.SourceCode?.scriptURL;
    if (scriptURL) {
      const match = scriptURL.match(/^https?:\/\/([^/:]+)/i);
      if (match && match[1]) {
        return `ws://${match[1]}:8787`;
      }
    }
  } catch {
    // ignore fallback
  }
  return 'ws://localhost:8787';
}

export function isRemoteSecureUrl(wsUrl: string): boolean {
  return /^wss:\/\//i.test(wsUrl.trim());
}

/**
 * Derives the HTTP/HTTPS /health probe URL from a ws:// or wss:// server URL.
 * Returns null if the input URL is malformed.
 */
export function toHealthUrl(wsUrl: string): string | null {
  try {
    const trimmed = wsUrl.trim();
    if (!/^wss?:\/\//i.test(trimmed)) return null;
    const httpUrl = trimmed.replace(/^wss:/i, 'https:').replace(/^ws:/i, 'http:');
    const url = new URL(httpUrl);
    url.pathname = '/health';
    url.search = '';
    url.hash = '';
    return url.toString();
  } catch {
    return null;
  }
}
