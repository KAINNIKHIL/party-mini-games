import { NativeModules, Platform } from 'react-native';

/** Default production Render WebSocket room server URL. */
export const PRODUCTION_WS_SERVER_URL = 'wss://party-mini-games-cixf.onrender.com';

/**
 * Preserved local development server auto-detection (port 8787).
 * Use by setting EXPO_PUBLIC_WS_SERVER_URL or entering ws://<LAN-IP>:8787 in OnlineModal.
 */
export function detectLocalDevServerUrl(): string {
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

/**
 * Normalizes an explicit ws://, wss://, http://, or https:// server URL to ws:// or wss://.
 * Returns null for empty or invalid values so they cannot unexpectedly override the default.
 */
function normalizeConfiguredWsUrl(raw: string | undefined): string | null {
  const trimmed = raw?.trim();
  if (!trimmed) return null;
  if (/^wss?:\/\//i.test(trimmed)) return trimmed;
  if (/^https:\/\//i.test(trimmed)) return trimmed.replace(/^https:/i, 'wss:');
  if (/^http:\/\//i.test(trimmed)) return trimmed.replace(/^http:/i, 'ws:');
  return null;
}

/**
 * Resolves the default WebSocket room server URL:
 * 1. Explicit valid EXPO_PUBLIC_WS_SERVER_URL override (normalized to ws:// / wss://).
 * 2. Production Render server URL (wss://party-mini-games-cixf.onrender.com).
 */
export function detectDefaultServerUrl(): string {
  const envUrl = normalizeConfiguredWsUrl(process.env.EXPO_PUBLIC_WS_SERVER_URL);
  if (envUrl) {
    return envUrl;
  }
  return PRODUCTION_WS_SERVER_URL;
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
