import { Platform } from 'react-native';

/**
 * Official Google AdMob TEST IDs (safe for development & automated tests).
 * Source: https://developers.google.com/admob/android/test-ads
 */
export const GOOGLE_TEST_ANDROID_APP_ID = 'ca-app-pub-3940256099942544~3347511713';
export const GOOGLE_TEST_ANDROID_BANNER_UNIT_ID = 'ca-app-pub-3940256099942544/9214589741';
export const GOOGLE_TEST_ANDROID_INTERSTITIAL_UNIT_ID = 'ca-app-pub-3940256099942544/1033173712';

/**
 * Master switch. Defaults to enabled on Android dev/prod builds unless
 * explicitly disabled via EXPO_PUBLIC_ADS_ENABLED=false.
 */
export function areAdsEnabled(): boolean {
  const flag = process.env.EXPO_PUBLIC_ADS_ENABLED;
  if (typeof flag === 'string' && flag.toLowerCase() === 'false') {
    return false;
  }
  return Platform.OS === 'android';
}

function isDevRuntime(): boolean {
  return typeof __DEV__ !== 'undefined' ? __DEV__ : process.env.NODE_ENV !== 'production';
}

/**
 * Returns the adaptive banner ad unit ID (Home, Online Lobby, Online Gameplay).
 *
 * SAFETY GUARANTEE:
 * - In development (__DEV__ === true), ALWAYS returns Google's official test unit ID,
 *   even if a production env var happens to be set locally.
 * - Outside __DEV__, uses EXPO_PUBLIC_ADMOB_ANDROID_BANNER_ID if configured; otherwise
 *   falls back to the test unit ID so accidental unconfigured builds never crash.
 */
export function getHomeBannerAdUnitId(): string {
  if (isDevRuntime()) {
    return GOOGLE_TEST_ANDROID_BANNER_UNIT_ID;
  }
  const prodId = process.env.EXPO_PUBLIC_ADMOB_ANDROID_BANNER_ID?.trim();
  return prodId && prodId.length > 0 ? prodId : GOOGLE_TEST_ANDROID_BANNER_UNIT_ID;
}

/**
 * Returns the post-match online interstitial ad unit ID.
 *
 * SAFETY GUARANTEE:
 * - In development (__DEV__ === true), ALWAYS returns Google's official test unit ID.
 * - Outside __DEV__, uses EXPO_PUBLIC_ADMOB_ANDROID_INTERSTITIAL_ID if configured;
 *   otherwise falls back safely to the test unit ID.
 */
export function getInterstitialAdUnitId(): string {
  if (isDevRuntime()) {
    return GOOGLE_TEST_ANDROID_INTERSTITIAL_UNIT_ID;
  }
  const prodId = process.env.EXPO_PUBLIC_ADMOB_ANDROID_INTERSTITIAL_ID?.trim();
  return prodId && prodId.length > 0 ? prodId : GOOGLE_TEST_ANDROID_INTERSTITIAL_UNIT_ID;
}
