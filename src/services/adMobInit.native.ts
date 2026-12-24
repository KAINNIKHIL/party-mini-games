import { Platform } from 'react-native';
import { areAdsEnabled } from '../config/adsConfig';

let initPromise: Promise<boolean> | null = null;
let cachedModule: typeof import('react-native-google-mobile-ads') | null | undefined;

/**
 * Safely loads the native AdMob module only on Android native builds.
 * Returns null in Expo Go, iOS, or headless tests without throwing.
 */
export function loadAdMobModule(): typeof import('react-native-google-mobile-ads') | null {
  if (Platform.OS !== 'android') return null;
  if (cachedModule !== undefined) return cachedModule;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('react-native-google-mobile-ads') as typeof import('react-native-google-mobile-ads');
    if (mod && typeof mod.default === 'function' && mod.BannerAd && mod.BannerAdSize) {
      cachedModule = mod;
      return mod;
    }
    cachedModule = null;
    return null;
  } catch {
    cachedModule = null;
    return null;
  }
}

/**
 * Non-blocking one-time AdMob SDK initialization (Android native only).
 * Never throws, never blocks app startup, room creation, or multiplayer connections.
 */
export function initAdMobOnce(): Promise<boolean> {
  if (initPromise) return initPromise;

  initPromise = (async () => {
    try {
      if (!areAdsEnabled()) return false;
      const mod = loadAdMobModule();
      if (!mod) return false;
      const mobileAds = mod.default;
      await mobileAds().setRequestConfiguration({
        maxAdContentRating: mod.MaxAdContentRating.G,
        tagForChildDirectedTreatment: false,
        tagForUnderAgeOfConsent: false,
      });
      await mobileAds().initialize();
      return true;
    } catch {
      // Keep the entire app usable if SDK initialization fails or native binary lacks AdMob
      return false;
    }
  })();

  return initPromise;
}
